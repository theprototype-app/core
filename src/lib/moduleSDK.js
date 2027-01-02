// Module SDK — the public face. 34 R4 (A1): the api object a module's register(api)
// receives is assembled in src/lib/sdk/ from ONE table (sdk/index.js), a file per namespace;
// this file keeps the module LIFECYCLE (init / deactivate / enable / disable) and the peer
// plumbing, and re-exports everything the app imported from here before the split — every
// importer of './moduleSDK' is unchanged.
//
// Module SDK v1 — in-repo modules under src/modules/<name>/ register through
// the api object passed to their register(api). See MODULES.md for the guide.
//
// Replication model: a module runs on EVERY peer. Deterministic effects
// (driven by node data + synced time) need no messages at all; discrete
// module events go through api.send()/api.onMessage() and full state through
// registerStateSync (late joiners receive it in the connection handshake).

import { get, writable } from 'svelte/store';
import { peers, showToast, modulesOpen } from '../stores/appStore';
import { APP_VERSION } from './version.js';
// 27-B: recovery paths report through the diagnostics ring (hardening audit H4)
import { log } from './diagnostics';
import { safeStorage } from './safeStorage';
import { makeApi } from './sdk/index.js';
import { readProvides, moduleSdkProblem, REMOVED_NODE_CALLS } from './sdk/nodes.js';
import { loadedModules, messageHandlers, stateSyncs, moduleAssets } from './sdk/registries.js';
import { disposeRegistrations, track } from './sdk/lifecycle.js';
import { moduleScopeOf } from './sdk/moduleScope.js';
import { registerPerfContext } from './perf/perfMarks.js';
import { retryUntilOpen } from './netBackoff.js';
import { sendToPeer } from './wire/send.js';
export {
	moduleNodeGroups,
	modulePrimitiveGroups,
	moduleMenuItems,
	moduleEffects,
	moduleNodeComponents,
	moduleClickHandlers,
	CLICK_MODES,
	DEFAULT_CLICK_MODES,
	normalizeClickModes,
	clickHandlerRunsIn,
	runClickHandlers,
	clickHandlerModesOf,
	moduleClickMissHandlers,
	fireClickMiss,
	moduleDropHandlers,
	moduleFrameTasks,
	moduleInteractiveGroups,
	systemGroupNames,
	registerSystemGroup,
	runSceneClearHandlers,
	loadedModules
} from './sdk/registries.js';
/** exported for tests (__stores.moduleSDK.pointerRayNow) */
export { pointerRayNow } from './sdk/pointer.js';
export { runtimeNow, runtimeClock, stampOnClock } from './sdk/core.js';
export { moduleContentDebug } from './moduleContent';
export { SDK_TABLE } from './sdk/index.js';
export { registrationsOf, allRegistrations, registrationCount } from './sdk/lifecycle.js';
export { moduleScopeDebug } from './sdk/moduleScope.js';

/** Used by the user-module loader to expose packaged files @param {string} id @param {Record<string, string>} assets */
export function registerModuleAssets(id, assets) {
	moduleAssets[id] = assets;
}

/**
 * Register modules. Re-callable: already-loaded ids are skipped, so the
 * manager can live-enable additional modules after boot, and a module
 * `unloadModule` took down registers again with fresh code.
 * @param {any[]} modules
 */
export function initModules(modules) {
	modules.forEach((mod) => {
		if (loadedModules.some((m) => m.id === mod.id)) return;
		try {
			// T2: an installed module's timers + window/document listeners (sdk/moduleScope.js)
			// join its registry now — at REGISTRATION, so a live update's new entry, evaluated
			// before the old one unloads, never has its timers taken down with the old one's
			// NODE-15: a 1.x module (no `sdk: 2`) is refused whole, with words its author can act on
			const problem = moduleSdkProblem(mod);
			if (problem) {
				log('warn', 'module', mod.id + ' ' + problem);
				showToast('Module "' + (mod.name || mod.id) + '" needs updating for this version', undefined, { play: 'triangle-alert' });
				return;
			}
			moduleScopeOf(mod)?.adopt((kind, undo) => track(mod.id, kind, undo));
			// the manifest first: its nodes exist before register() runs, and register() cannot add any
			readProvides(mod);
			// menu styles for the headset are data: listed and offered to the person, never switched on (vr/moduleStyles.js)
			if (mod.provides?.vrMenuStyles !== undefined) {
				/** @type {(() => void) | null} */ let release = null;
				let gone = false;
				track(mod.id, 'vrMenuStyles', () => {
					gone = true;
					release?.();
				});
				import('./vr/moduleStyles.js')
					.then((m) => {
						if (!gone) release = m.takeModuleStyles(mod.id, mod.name || mod.id, mod.provides.vrMenuStyles);
					})
					.catch((error) => log('warn', 'module', mod.id + ': its menu styles could not be read', String(error)));
			}
			mod.register?.(makeApi(mod.id, mod.name || mod.id));
			loadedModules.push({ id: mod.id, name: mod.name, version: mod.version, description: mod.description });
			log('info', 'module', 'loaded ' + mod.id + ' v' + mod.version);
		} catch (error) {
			// T2: whatever register() managed before it threw is still registered — take it
			// down, or a half-registered module keeps its handlers with no way to unload them
			disposeRegistrations(mod.id);
			const removed = REMOVED_NODE_CALLS.find((name) => String(error).includes(name));
			log('warn', 'module', mod.id + ' failed to register' + (removed ? ' (it calls ' + removed + ', removed in 2.0: list nodes under provides.nodes)' : ''), String(error));
			showToast('Module "' + mod.id + '" failed to load', undefined, { play: 'triangle-alert' });
		}
	});
	loadedModulesChanged.update((n) => n + 1);
}

/**
 * T2 (34 R6): a core subsystem acting FOR a module outside the api object (kit entities,
 * loaded models, …) records its undo in the module's lifecycle registry, so
 * `unloadModule` disposes it with everything else. Returns `release()`.
 * @param {string} moduleId @param {string} kind @param {() => void} undo @param {{key?: string}} [opts]
 */
export function trackModuleResource(moduleId, kind, undo, opts) {
	return track(moduleId, kind, undo, opts);
}

/**
 * T2 (34 R6): genuinely unload a module — every registration it made, newest first
 * (handlers, node types, effects, menus, toolboxes, input claims + bindings, timers,
 * listeners, music, spawn, game levels/settings/help, owned objects with their GPU
 * resources, module-owned scene-root groups, …: everything in its lifecycle registry,
 * sdk/lifecycle.js), then its assets and its loadedModules entry, so initModules can
 * register it again with fresh code. Scene objects the module CREATED inside objectsGroup
 * stay (replicated user content), and so does what it stored on this device
 * (`api.storage`). Works for core and user modules alike.
 * @param {string} id @returns {Record<string, number>} what was disposed, by kind
 */
export function unloadModule(id) {
	const disposed = disposeRegistrations(id);
	Object.values(moduleAssets[id] ?? {}).forEach((url) => {
		try {
			URL.revokeObjectURL(url);
		} catch {}
	});
	delete moduleAssets[id];
	const index = loadedModules.findIndex((m) => m.id === id);
	if (index >= 0) loadedModules.splice(index, 1);
	loadedModulesChanged.update((n) => n + 1);
	log('info', 'module', 'unloaded ' + id, JSON.stringify(disposed));
	return disposed;
}

/** 17-A2 / 33's name for {@link unloadModule}. @param {string} id */
export function deactivateModule(id) {
	return unloadModule(id);
}

/** bumps whenever loadedModules changes (loadedModules is a plain array) */
export const loadedModulesChanged = writable(0);

// 34 PF/R1: a performance recording (and a beacon report) names every loaded module's version
registerPerfContext('modules', () => Object.fromEntries(loadedModules.map((m) => [String(m.id), String(m.version ?? '')])));

/** @param {string} id */
export function isModuleLoaded(id) {
	return loadedModules.some((m) => m.id === id);
}

// --- enable/disable (persisted; disable applies on reload) ---

function readDisabled() {
	try {
		return JSON.parse(safeStorage.getItem('disabledModules') ?? '[]');
	} catch {
		return [];
	}
}

/** @type {import('svelte/store').Writable<string[]>} */
export const disabledModules = writable(
	typeof localStorage === 'undefined' ? [] : readDisabled()
);
disabledModules.subscribe((list) => {
	if (typeof localStorage !== 'undefined')
		safeStorage.setItem('disabledModules', JSON.stringify(list));
});

/**
 * Toggle a module. Both directions act LIVE (34 R6: every registration is tracked, so a
 * core module unloads as completely as a user one); the choice persists.
 * @param {any} mod @param {boolean} enabled
 */
export function setModuleEnabled(mod, enabled) {
	disabledModules.update((list) =>
		enabled ? list.filter((id) => id !== mod.id) : [...new Set([...list, mod.id])]
	);
	if (enabled) {
		if (!isModuleLoaded(mod.id)) initModules([mod]);
	} else if (isModuleLoaded(mod.id)) {
		unloadModule(mod.id);
		showToast('"' + mod.name + '" disabled');
	}
}

// --- peer plumbing (used by peerHandler) ---

/** Route an incoming {type:'module'} message to its module @param {any} data */
export function applyModuleMessage(data) {
	(messageHandlers[data.moduleId] ?? []).forEach((fn) => {
		try {
			fn(data);
		} catch (error) {
			log('warn', 'module', data.moduleId + ' message handler failed', String(error));
		}
	});
}

export function moduleVersions() {
	return loadedModules.map((m) => ({ id: m.id, version: m.version }));
}

/** 55 T6: the module set each peer advertised in the `modules` handshake (peerId -> [{id, version}]) —
 * what `tpAgent.status().missingModules` compares against. Kept per peer, read for OPEN peers only.
 * @type {import('svelte/store').Writable<Record<string, {id: string, version: string}[]>>} */
export const peerModuleVersions = writable({});

/** Toast when a peer runs different modules
 * @param {{id: string, version: string}[]} remote @param {string} [peerId] who sent it (55 T6, additive) */
export function checkModuleVersions(remote, peerId) {
	if (!Array.isArray(remote)) return;
	if (peerId) peerModuleVersions.update((all) => ({ ...all, [peerId]: remote.filter((r) => r && typeof r.id === 'string') }));
	const openManager = [{ label: 'Modules', action: () => modulesOpen.set(true) }];
	remote.forEach((r) => {
		const local = loadedModules.find((m) => m.id === r.id);
		if (!local)
			showToast('Peer uses module "' + r.id + '" you do not have. Things may look different', openManager);
		else if (local.version !== r.version)
			showToast(
				'Module "' + r.id + '" version differs (you ' + local.version + ', peer ' + r.version + ')',
				openManager
			);
	});
	loadedModules.forEach((m) => {
		if (!remote.find((r) => r.id === m.id))
			showToast('Peer does not have module "' + m.id + '". Things may look different', openManager);
	});
}

/** V3: app versions already warned about this session — showToast's U-3 dedupe only
 * collapses while the previous toast is visible, so reconnects would re-spam. */
const warnedAppVersions = new Set();

/** V3: toast ONCE per differing peer app version per session. @param {any} remote */
export function checkPeerAppVersion(remote) {
	if (!remote || typeof remote !== 'string') return; // pre-1.0 peers omit the field
	if (remote === APP_VERSION || warnedAppVersions.has(remote)) return;
	warnedAppVersions.add(remote);
	showToast('Peer runs app ' + remote + ' (you have ' + APP_VERSION + '). Features may behave differently.');
}

/** Send all module states to a peer (handshake reply) @param {string} peerId */
export function sendModuleStates(peerId, attempt = 0) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const states = {};
	Object.entries(stateSyncs).forEach(([id, sync]) => {
		try {
			const state = sync.getState();
			if (state != null) states[id] = state;
		} catch (error) {
			log('warn', 'module', id + ' getState failed', String(error));
		}
	});
	if (Object.keys(states).length === 0) return;
	const conn = peer.connections[peerId];
	if (!conn || !conn.open) {
		retryUntilOpen(attempt, 20, 500, (n) => sendModuleStates(peerId, n));
		return;
	}
	sendToPeer(conn, { type: 'modulestate', states: states });
}

/** @param {Record<string, any>} states */
export function applyModuleStates(states) {
	if (!states) return;
	Object.entries(states).forEach(([id, state]) => {
		try {
			stateSyncs[id]?.applyState(state);
		} catch (error) {
			log('warn', 'module', id + ' applyState failed', String(error));
		}
	});
}
