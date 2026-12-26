// tpenv-v1: THE PROJECT'S LOOKS FILE. `global.tpenv` is an ordinary Explorer text item (the device's library,
// edited in the Code tab like any .json); this module reads it into `projectLooks` and hands its "look" to
// environment.js as the default a scene with no look of its own opens with (scene > project > built-in).
//
// LAZY: App.svelte loads it after boot (it imports explorer.js, which is not in boot). /play never loads it: a
// published game shows the scene's own look, and the project file is this device's library.
//
// MIGRATION: the presets saved before tpenv (IndexedDB `envpreset:<name>` records) move into global.tpenv's
// "looks" once, then the old records go. A .envpreset.json import lands in the file too.
import { writable, get } from 'svelte/store';
import { explorerItems, loadExplorer, addItemFromBytes, updateItemBytes, itemBlob } from './explorer.js';
import { idbKeys, idbGet, idbDelete } from './idb';
import { parseTpenv, serializeTpenv, migrateOldPresets, sanitizePayload, lookNameOf, sceneTpenvName, PROJECT_TPENV, MAX_LOOKS, MAX_TPENV_CHARS } from './tpenvCore.js';
import { registerSceneEntrySource, refreshSceneAssets } from './sceneAssets.js';
import { environment, setProjectDefaultLook, envPresets, environmentSnapshot, environmentRestore, registerProjectLooks, broadcastEnvPresets, setProjectLooks } from './environment';
import { peers, showToast } from '../stores/appStore';
import { safeStorage } from './safeStorage.js';

/** the project's named looks, validated @type {import('svelte/store').Writable<Record<string, any>>} */
export const projectLooks = writable({});
/** the project file's default look (null = none) */
export const projectLook = writable(/** @type {any} */ (null));
/** what the last read of global.tpenv could not use (shown in the Code tab's problems) */
export const projectProblems = writable(/** @type {string[]} */ ([]));

const OLD_PRESET_KEY = 'envpreset:';

/** the global.tpenv record in the library (top level or in a folder; the first one by name) */
export function projectRecord() {
	return get(explorerItems).find((/** @type {any} */ it) => String(it.name ?? '').toLowerCase() === PROJECT_TPENV) ?? null;
}

/** @param {any} rec */
async function readText(rec) {
	const blob = rec ? await itemBlob(rec.id) : null;
	return blob ? await blob.text() : '';
}

/** the presets list the Scene look picker shows (the store saved presets always fed), from the file's looks */
function publishPresetsList(/** @type {Record<string, any>} */ looks) {
	envPresets.set(Object.entries(looks).map(([name, payload]) => ({ name, payload: { label: name, ...payload } })));
}

let lastHash = '';
/** Read global.tpenv again (after an edit). A file that does not parse keeps the last good looks. */
export async function readProjectTpenv() {
	const rec = projectRecord();
	if (!rec) {
		lastHash = '';
		projectLooks.set({});
		setProjectLooks(null);
		projectLook.set(null);
		projectProblems.set([]);
		setProjectDefaultLook(null);
		publishPresetsList({});
		return null;
	}
	lastHash = String(rec.hash ?? '');
	const parsed = parseTpenv(await readText(rec));
	projectProblems.set(parsed.problems);
	if (!parsed.ok) return parsed;
	projectLooks.set(parsed.looks);
	setProjectLooks(parsed.looks);
	projectLook.set(parsed.look);
	setProjectDefaultLook(parsed.look);
	publishPresetsList(parsed.looks);
	broadcastEnvPresets(); // peers' "apply a peer's preset by name" list (86) follows the file
	return parsed;
}

/** what a write says while global.tpenv does not read (the file is kept as the person left it) */
export const BROKEN_FILE_MESSAGE = 'global.tpenv does not read as a looks file. Fix it in the Code tab first; nothing was saved.';

/** an Error a write refuses with; the UI shows its message as is */
function refusal(/** @type {string} */ message) {
	const err = new Error(message);
	/** @type {any} */ (err).projectFile = true;
	return err;
}

/**
 * Write the project file (made when missing). Only the parts given change. Refused (throws, file untouched) while the
 * file on disk does not parse: a hand-edited file with a typo is never overwritten by a save, an import or the migration.
 * @param {{look?: any, looks?: Record<string, any>}} parts
 */
export async function writeProjectTpenv(parts) {
	const rec = projectRecord();
	const now = rec ? parseTpenv(await readText(rec)) : { ok: true, look: null, looks: {} };
	if (!now.ok) throw refusal(BROKEN_FILE_MESSAGE);
	const look = parts.look !== undefined ? parts.look : now.look;
	const looks = parts.looks !== undefined ? parts.looks : now.looks;
	const text = serializeTpenv({ look, looks });
	if (text.length > MAX_TPENV_CHARS) throw refusal(`global.tpenv would pass ${MAX_TPENV_CHARS} characters; nothing was saved.`);
	if (rec) await updateItemBytes(rec.id, text);
	else await addItemFromBytes(new TextEncoder().encode(text).buffer, PROJECT_TPENV, null);
	return readProjectTpenv();
}

/** changes to the looks run one after another: each starts from what the one before it wrote @type {Promise<any>} */
let looksTurn = Promise.resolve();
/** @template T @param {() => Promise<T>} change @returns {Promise<T>} */
function inTurn(change) {
	const run = looksTurn.then(change);
	looksTurn = run.catch(() => {});
	return run;
}

/** Save the current look as a named project look (what "Save preset" did before) @param {string} name @param {any} payload */
export async function saveProjectLook(name, payload) {
	const n = lookNameOf(name);
	const p = sanitizePayload(payload);
	if (!n || !p) return null;
	return inTurn(async () => {
		const looks = { ...get(projectLooks) };
		if (!(n in looks) && Object.keys(looks).length >= MAX_LOOKS) throw new Error(`a look file holds at most ${MAX_LOOKS} looks`);
		looks[n] = p;
		return writeProjectTpenv({ looks });
	});
}

/** @param {string} name */
export async function deleteProjectLook(name) {
	return inTurn(async () => {
		const looks = { ...get(projectLooks) };
		delete looks[name];
		return writeProjectTpenv({ looks });
	});
}

const MIGRATE_TOLD_KEY = 'tp-envpreset-kept-told';

/**
 * Move the pre-tpenv saved presets into global.tpenv, once. Returns the names moved. An old record is deleted only
 * when the file, read back after the write, holds its look; a record the file could not take (no room, unreadable)
 * stays where it was, and the person is told once how many stayed. Nothing happens while the file does not parse.
 */
export async function migrateOldEnvPresets() {
	/** @type {string[]} */
	let keys = [];
	try {
		keys = (await idbKeys()).map(String).filter((/** @type {string} */ k) => k.startsWith(OLD_PRESET_KEY));
	} catch {
		return [];
	}
	if (!keys.length) return [];
	const old = [];
	for (const key of keys) old.push({ name: key.slice(OLD_PRESET_KEY.length), payload: await idbGet(key) });
	const { looks, moved, movedFrom, kept } = migrateOldPresets(old, get(projectLooks), get(projectLook));
	/** @type {any} */
	let back = null;
	if (moved.length) {
		try {
			back = await writeProjectTpenv({ looks });
		} catch {
			back = null; // the file is broken or full: every old record stays, the next start tries again
		}
	}
	const held = new Set(back?.ok ? Object.keys(back.looks ?? {}).map((k) => k.toLowerCase()) : []);
	/** @type {string[]} */
	const done = [];
	for (let i = 0; i < moved.length; i++) {
		if (!held.has(moved[i].toLowerCase())) continue;
		await idbDelete(OLD_PRESET_KEY + movedFrom[i]).catch(() => {});
		done.push(moved[i]);
	}
	// told only for records the file had no room for (or could not read); a broken file says so in the Code tab
	if (kept.length && (back?.ok || !moved.length)) tellKeptOnce(kept.length);
	return done;
}

/** @param {number} count */
function tellKeptOnce(count) {
	try {
		if (safeStorage.getItem(MIGRATE_TOLD_KEY)) return;
		safeStorage.setItem(MIGRATE_TOLD_KEY, String(count));
	} catch {
		/* no storage: tell anyway */
	}
	showToast(
		`${count} saved ${count === 1 ? 'preset' : 'presets'} did not fit in global.tpenv (at most ${MAX_LOOKS} looks) and ${count === 1 ? 'stays' : 'stay'} on this device. Delete a look to make room; ${count === 1 ? 'it moves' : 'they move'} on the next start.`
	);
}

/** no link to anyone: a joiner takes the host's look, never its own default (the autosave test) */
function alone() {
	/** @type {any} */
	const peer = get(peers);
	return !peer || (peer.openedPeers?.size ?? Object.keys(peer.connections ?? {}).length) === 0;
}

/** the Explorer row for the scene's looks file: a reading of scene data (no bytes of its own) */
export function sceneTpenvEntries() {
	const looks = get(environment)?.looks;
	if (!looks || !Object.keys(looks).length) return [];
	return [{ id: 'config:looks', group: 'config', name: sceneTpenvName(null), kind: 'text', looksFile: true, derived: true }];
}

let started = false;
/** Boot (after first paint, App.svelte): read the file, migrate old presets, follow edits */
export async function startProjectTpenv() {
	if (started || typeof indexedDB === 'undefined') return;
	started = true;
	registerProjectLooks({ save: saveProjectLook, remove: deleteProjectLook });
	await loadExplorer();
	await readProjectTpenv();
	await migrateOldEnvPresets();
	// a scene still at the stock look, alone, opens with the project's look now that it is known
	if (get(projectLook) && !environmentSnapshot() && alone()) environmentRestore(null);
	// Explorer Scene > config: the scene's own scene.tpenv, once it holds named looks (opens the Code tab's Looks tab)
	registerSceneEntrySource(sceneTpenvEntries);
	let lastLooks = '';
	environment.subscribe((s) => {
		const key = Object.keys(s?.looks ?? {}).join('\n');
		if (key !== lastLooks) {
			lastLooks = key;
			refreshSceneAssets();
		}
	});
	// the Code tab saves through updateItemBytes: the record's hash changes, the file is read again
	explorerItems.subscribe(() => {
		const rec = projectRecord();
		const hash = rec ? String(rec.hash ?? '') : '';
		if (hash !== lastHash) void readProjectTpenv();
	});
}
