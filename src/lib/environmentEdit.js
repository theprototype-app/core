// THE EDITOR HALF of environment.js: what only the Inspector (and suites, through the debug hook) calls. Its own file so
// that Play never loads it: the player's page draws an environment and takes a peer's, it never edits one.
// Every write goes through environment.js `commit`: persisted, applied, replicated, one stamp.
import { get } from 'svelte/store';
import { objectsGroup, TControls, pokeScene } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { createLight } from './geometries.svelte';
import { idbPut, idbDelete } from './idb';
import { sanitizePayload } from './tpenvCore.js';
import { stormOf } from './storm/stormState.js';
import { environment, commit, detachedPayload, presetPayload, PRESET_KEY, projectLooksApi, loadEnvPresets, broadcastEnvPresets, looksOf, lodBiasOf, shadowLevelOf } from './environment';

// one door for the suites and the scene author: `environment.*` in the debug hooks is this file
export * from './environment';
export { withStorm } from './storm/stormHook.js';

/** Apply a full custom payload (replicates the payload itself, not a key) @param {any} payload */
export function applyCustomPreset(payload) {
	commit({
		preset: 'custom',
		customPreset: payload,
		exposure: payload.exposure ?? 1,
		...(payload.lights ? { lights: payload.lights } : {})
	});
}

/**
 * 78-int PL12: put parts of the environment back to a preset's own values (the row reset). Unlike
 * the edit paths it REPLACES each part (a fog reset must not pick up `fit: false`, which a near/far
 * patch adds) and `undefined`/null removes it. One detach + ONE commit, so one message for peers.
 * @param {Partial<Record<'fog'|'background'|'gradient'|'hemi'|'sun', any>>} parts
 */
export function resetEnvParts(parts) {
	const payload = detachedPayload();
	for (const [part, value] of Object.entries(parts)) {
		if (value === undefined || value === null) {
			if (part === 'fog') payload.fog = null;
			else delete payload[part];
		} else payload[part] = typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
	}
	commit({ preset: 'custom', customPreset: payload });
}

/** Editing a rig component detaches into a live custom payload
 * @param {'hemi'|'sun'} part @param {any} patch */
export function editRigComponent(part, patch) {
	const payload = detachedPayload();
	payload[part] = { ...(payload[part] ?? {}), ...patch };
	commit({ preset: 'custom', customPreset: payload });
}

// ---- extra environment lights -------------------------------------------

/** @param {'hemisphere'|'directional'|'point'} kind */
export function addEnvLight(kind) {
	const def = {
		id: crypto.randomUUID().slice(0, 8),
		kind,
		color: '#ffffff',
		...(kind === 'hemisphere' ? { groundColor: '#444444' } : {}),
		intensity: 1,
		position: [4, 8, 2]
	};
	commit({ lights: [...(get(environment).lights ?? []), def] });
	return def.id;
}

/** @param {string} id @param {any} patch */
export function updateEnvLight(id, patch) {
	commit({
		lights: (get(environment).lights ?? []).map((/** @type {any} */ def) =>
			def.id === id ? { ...def, ...patch } : def
		)
	});
}

/** @param {string} id */
export function removeEnvLight(id) {
	commit({
		lights: (get(environment).lights ?? []).filter((/** @type {any} */ def) => def.id !== id)
	});
}

/** Move a normal replicated light INTO the environment: it leaves objectsGroup
 * (delete replicates) and its parameters fold into env state. @param {string} uuid */
export function convertToEnvironment(uuid) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || !object.isLight) return null;
	const kind = object.isHemisphereLight
		? 'hemisphere'
		: object.isPointLight
			? 'point'
			: 'directional';
	const def = {
		id: crypto.randomUUID().slice(0, 8),
		kind,
		color: '#' + object.color.getHexString(),
		...(object.groundColor ? { groundColor: '#' + object.groundColor.getHexString() } : {}),
		intensity: object.intensity ?? 1,
		position: object.position.toArray()
	};
	// explicit conversion — remove the replicated object (no undo entry)
	/** @type {any} */
	const controls = get(TControls);
	if (controls?.object?.uuid === uuid) controls.detach();
	object.parent?.remove(object);
	pokeScene();
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'delete', uuid, peerId: peer.peer.id });
	commit({ lights: [...(get(environment).lights ?? []), def] });
	return def.id;
}

/** Convert an environment light back into a normal replicated object. @param {string} id */
export function convertFromEnvironment(id) {
	const def = (get(environment).lights ?? []).find((/** @type {any} */ entry) => entry.id === id);
	if (!def) return null;
	const command = '/light ' + def.kind;
	const uuid = createLight(command);
	if (!uuid) return null;
	const group = get(objectsGroup);
	const light = group.getObjectByProperty('uuid', uuid);
	light.color.set(def.color ?? '#ffffff');
	if (def.groundColor && light.groundColor) light.groundColor.set(def.groundColor);
	light.intensity = def.intensity ?? 1;
	if (def.position) light.position.fromArray(def.position);
	pokeScene();
	/** @type {any} */
	const peer = get(peers);
	if (peer) {
		peer.send({ type: 'object', element: light.toJSON(), override: true });
	}
	removeEnvLight(id);
	return uuid;
}

// ---- saved presets -------------------------------------------------------

/** Snapshot the current environment as a named payload @param {string} name */
export function snapshotPreset(name) {
	const state = get(environment);
	const out = {
		...JSON.parse(JSON.stringify(presetPayload(state))),
		label: name,
		exposure: state.exposure ?? 1,
		lights: JSON.parse(JSON.stringify(state.lights ?? []))
	};
	// 78-int PL16: a NAMED preset of your own is its own origin — it must not read as "<built-in> · Modified"
	delete out.basedOn;
	return out;
}

/** @param {string} name */
export async function saveEnvPreset(name) {
	const payload = snapshotPreset(name);
	if (projectLooksApi) await projectLooksApi.save(name, payload);
	else {
		await idbPut(PRESET_KEY + name, payload);
		await loadEnvPresets();
	}
	broadcastEnvPresets();
	return payload;
}

/** @param {string} name */
export async function deleteEnvPreset(name) {
	if (projectLooksApi) await projectLooksApi.remove(name);
	await idbDelete(PRESET_KEY + name);
	await loadEnvPresets();
	broadcastEnvPresets();
}

/** JSON for a .envpreset.json download @param {any} payload */
export function exportEnvPreset(payload) {
	return JSON.stringify(payload, null, 2);
}

/** Import a payload JSON: saves it under its label and applies it @param {string} json */
export async function importEnvPreset(json) {
	const raw = JSON.parse(json);
	// tpenv-v1: a file from outside is data: known keys, finite numbers, short strings
	const payload = raw && typeof raw === 'object' && raw.background ? sanitizePayload(raw) : null;
	if (!payload || !payload.background) throw new Error('not an environment preset');
	payload.label = payload.label || 'Imported';
	if (projectLooksApi) await projectLooksApi.save(payload.label, payload);
	else {
		await idbPut(PRESET_KEY + payload.label, payload);
		await loadEnvPresets();
	}
	applyCustomPreset(payload);
	return payload;
}

/** Configure Scene: the scene's storm (null = none); one replicated change @param {any} storm */
export function setSceneStorm(storm) {
	const v = stormOf(storm);
	if (JSON.stringify(v) !== JSON.stringify(stormOf(get(environment).storm))) commit({ storm: v ?? undefined });
}

/** tpenv-v1: save, replace or (payload null) remove one named look of the scene, as a replicated write
 * @param {string} name @param {any} payload */
export function setSceneLook(name, payload) {
	const looks = { ...(get(environment).looks ?? {}) };
	if (payload == null) delete looks[name];
	else looks[name] = payload;
	commit({ looks: looksOf({ looks }) });
}

/** tpenv-v1: replace every named look of the scene at once (a Code tab save) @param {any} looks */
export function setSceneLooks(looks) {
	commit({ looks: looksOf({ looks }) });
}

/** Configure Scene ▸ Level of detail: set the scene's LOD distance (replicated).
 * @param {number} value */
export function setSceneLodBias(value) {
	const v = lodBiasOf({ lodBias: value });
	if (v === lodBiasOf(get(environment))) return;
	commit({ lodBias: v === 1 ? undefined : v });
}

/** 106 S1: Configure Scene ▸ Lights ▸ Shadow quality (replicated, saved; absent = Basic).
 * @param {any} level 'off' | 'basic' | 'soft' | 'far' */
export function setSceneShadowLevel(level) {
	const v = shadowLevelOf(level);
	if (v === shadowLevelOf(get(environment).shadowLevel)) return;
	commit({ shadowLevel: v === 'basic' ? undefined : v });
}
