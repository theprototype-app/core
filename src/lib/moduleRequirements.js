import { get, writable } from 'svelte/store';
import { allNodes } from '../stores/flowStore';
import { objectsGroup } from '../stores/sceneStore';
import { deviceSpec } from './audioDevices';
import { moduleNodeGroups, loadedModules, disabledModules } from './moduleSDK';
import { versionNewer } from './moduleGallery'; // 31-integrate: the outdated check (pure)

// The ids of the core game modules that load with their scene instead of at boot (2.0 TEMP-19).
// Pure data so the boot path can name them without importing their code; a unit test keeps this
// list equal to games.js.
export const GAME_MODULE_IDS = ['towers', 'escape', 'marble', 'minigolf', 'skyrun', 'targettoss', 'race'];

// the marker object each game's module wakes on (its scene carries one object with this name)
export const GAME_MARKERS = {
	towers: 'Towers game',
	escape: 'Escape game',
	marble: 'Marble Maze game',
	minigolf: 'Mini golf game',
	skyrun: 'Sky Run game',
	targettoss: 'Target Toss game',
	race: 'Race game'
};

// A6.2: "which modules does this scene need?" — DERIVED from what the scene
// actually USES, never from what happens to be installed. Installing everything
// present would prompt a player for five modules to open a scene that needs one.
//
// The shape is `[{id, version}]`, IDENTICAL to the handshake's
// `{type:'modules', versions:[{id,version}]}`, so there is exactly one shape for
// "which modules" in the whole system.
//
// Two derivation signals, both riding data that already replicates and already
// saves:
//   1. a node TYPE registered by a module (moduleNodeGroups items carry moduleId)
//   2. a `customnode` whose def id is `mod-<moduleId>-<key>` — the H2
//      registerNodeDefs naming, which is how flow-toolkit-style modules ship
//      code-editable nodes
// Deliberately NOT a signal: scene-root viewport content. That lives at the scene
// root by golden rule 5, so it is never in the saved objects — a module that only
// draws is rebuilt from its own state, and a scene cannot observe it.
//
// A LEAF by construction (two stores + moduleSDK, nothing that reaches history),
// so sessions.js can import it without opening a cycle.

// `mod-<moduleId>-<key>` is the registerNodeDefs id format (H2/A1) — and it is
// AMBIGUOUS on its own, because module ids contain hyphens too ('flow-toolkit',
// 'dungeon-realms'): a regex split would read `mod-flow-toolkit-greet` as module
// "flow". It is resolved against the ids we actually know instead, longest first,
// and an unresolvable def contributes nothing rather than a wrong id.
const MODULE_DEF_PREFIX = 'mod-';

/** moduleId for a node type, or null when it is a core type. @param {string} type */
export function moduleOfNodeType(type) {
	if (!type) return null;
	for (const group of get(moduleNodeGroups)) {
		const item = (group.items ?? []).find((/** @type {any} */ i) => i.type === type);
		if (item) return item.moduleId ?? null;
	}
	return null;
}

/** Every module id this device knows about, longest first. */
function knownModuleIds() {
	const ids = new Set(loadedModules.map((m) => m.id));
	for (const group of get(moduleNodeGroups))
		for (const item of group.items ?? []) if (item.moduleId) ids.add(item.moduleId);
	return [...ids].sort((a, b) => b.length - a.length);
}

/** moduleId behind a device KIND (`mod-<moduleId>-<kind>`), or null for a core kind or an
 * unresolvable one. @param {any} kind */
export function moduleOfDeviceKind(kind) {
	if (typeof kind !== 'string' || !kind.startsWith(MODULE_DEF_PREFIX)) return null;
	const spec = deviceSpec(kind);
	if (spec?.moduleId) return spec.moduleId;
	for (const id of knownModuleIds()) if (kind.startsWith(MODULE_DEF_PREFIX + id + '-')) return id;
	return null;
}

/** moduleId behind a customnode instance's def, or null. @param {any} node */
function moduleOfCustomNode(node) {
	if (node?.type !== 'customnode') return null;
	const defId = node.data?.defId;
	if (typeof defId !== 'string' || !defId.startsWith(MODULE_DEF_PREFIX)) return null;
	for (const id of knownModuleIds()) if (defId.startsWith(MODULE_DEF_PREFIX + id + '-')) return id;
	return null;
}

/**
 * The modules this scene's flow needs, newest-known version each.
 * @returns {{id: string, version: string}[]} `[]` when the scene needs none, so
 * buildSessionPayload can save NULL and a default scene stays byte-identical.
 */
export function moduleRequirements() {
	/** @type {Set<string>} */
	const ids = new Set();
	for (const node of allNodes()) {
		const owner = moduleOfNodeType(node.type) ?? moduleOfCustomNode(node);
		if (owner) ids.add(owner);
	}
	// 23-D3 (finding 12): a music room is authored as OBJECTS - its devices are
	// userData.device on meshes and its cables a patch document, with maybe no module
	// node at all - so the flow signal alone asked for nothing and the room loaded as a
	// piano-shaped object that makes no sound. A device KIND is the second signal: the
	// registry says which module registered it, and an unregistered kind falls back to the
	// same longest-known-id parse a custom node def gets.
	get(objectsGroup)?.traverse?.((/** @type {any} */ object) => {
		const owner = moduleOfDeviceKind(object?.userData?.device?.kind);
		if (owner) ids.add(owner);
	});
	return [...ids].sort().map((id) => ({
		id,
		version: loadedModules.find((m) => m.id === id)?.version ?? ''
	}));
}

/**
 * Split a saved requirement list against this device: what is missing entirely,
 * what is installed but switched off, and what is ready.
 *
 * Advisory by design, and it must stay that way — `checkModuleVersions` is too.
 * Installing a module here installs it for THIS player only; every peer needs
 * their own copy, which is the one sentence the prompt has to say out loud.
 * @param {any} list a payload's `modules` field (absent/garbage = nothing needed)
 */
export function classifyRequirements(list) {
	/** @type {{id: string, version: string}[]} */
	const wanted = Array.isArray(list)
		? list
				.filter((entry) => entry && typeof entry.id === 'string' && entry.id)
				.map((entry) => ({ id: String(entry.id), version: String(entry.version ?? '') }))
		: [];
	const off = get(disabledModules);
	const missing = [];
	const disabled = [];
	const ready = [];
	// C5: installed, but NOT the version the scene was authored against. This matters
	// more than it looks: module code runs the simulation on every peer, so two players
	// on different versions of the same game module diverge with nothing to point at
	// (golden rule 4 — peers assume identical catalogs/builders/modules). The gallery
	// index deliberately floats on @main so new modules can be listed without a core
	// release, which means the delta has to be VISIBLE rather than prevented.
	const mismatched = [];
	// 31-integrate: installed but OLDER than the scene asks. A user module is installed ONCE
	// per device and never updates itself, so a headset that installed Waves 2.1.0 for the
	// 1.17 preview kept playing 2.1.0 on the 1.18 one — with the very bug 2.2.0 fixes ("as soon
	// as I hit an enemy, all enemies return to their start"). The load prompt offers the update.
	const outdated = [];
	for (const entry of wanted) {
		const local = loadedModules.find((m) => m.id === entry.id);
		if (off.includes(entry.id)) disabled.push(entry);
		// 2.0 TEMP-19: a core game module not loaded yet comes with the scene that names it
		else if (!local && GAME_MODULE_IDS.includes(entry.id)) ready.push(entry);
		else if (local) {
			ready.push(entry);
			if (entry.version && local.version && entry.version !== local.version) {
				mismatched.push({ id: entry.id, want: entry.version, have: local.version });
				if (versionNewer(entry.version, local.version)) outdated.push({ id: entry.id, version: entry.version, have: local.version });
			}
		} else missing.push(entry);
	}
	return {
		wanted,
		missing,
		disabled,
		ready,
		mismatched,
		outdated,
		satisfied: !missing.length && !disabled.length
	};
}

/**
 * A6.4: what the LAST loaded scene said it needs — remembered so an unknown-node
 * card can name its provider. The node itself cannot: an uninstalled module's node
 * types are, by definition, unknown to us, so the only source is the file's own
 * `modules` field.
 * @type {import('svelte/store').Writable<{id: string, version: string}[]>}
 */
export const sceneModules = writable([]);

/** Remember a loaded payload's declared requirements. @param {any} list */
export function rememberSceneModules(list) {
	sceneModules.set(classifyRequirements(list).wanted);
}

/**
 * The module an unknown node type most likely came from, or null.
 *
 * Deliberately only answers when it is UNAMBIGUOUS — one missing module means every
 * unknown node came from it. With two missing modules there is no honest way to
 * attribute a type we have never seen, and a wrong name is worse than none.
 * @param {string} type @returns {string|null}
 */
export function requiredModuleFor(type) {
	if (moduleOfNodeType(type)) return null; // we know it: not unknown at all
	const missing = classifyRequirements(get(sceneModules)).missing;
	return missing.length === 1 ? missing[0].id : null;
}
