// Roadmap 104 C3 — `scene {list, open, new}`: the assistant opens the person's other scenes for them
// ("the assistant should be able to do it for me", the owner's note). A lazy chunk.
//
// THE UNSAVED-CHANGES RULE, which is the whole design:
//   · the request said what to do with them  -> `unsaved: "save" | "discard"`, no dialog for that choice.
//     "save" goes through the person's own save path (sceneOpenGuard's "Save and open": a version of a
//     project scene, else a save into the Library) and the answer names what was saved; "discard" is
//     honoured only when the person's words in this turn said so (the tool description says that).
//   · nothing said -> the person's own dialog, on their screen: Save and open / Open without saving / Cancel
//     (a needsConfirm + confirmId answer, the confirmGate shape) -> {opened, saved} or {cancelled}.
//   · hosting with others -> the dialog ALWAYS shows, whatever the request said ("3 other people are here").
//   · a guest -> refused: the session's world is the host's (Explorer's C13 rule, without its Leave route).
// The switch is the person's Explorer Open (`travelToLevel`, a local replace: the page, and so the
// connector, stays up); the answer tells the agent to read the scene again, and history / checkpoints
// from before the switch end there (agentLogRecorder.sceneSwitched).
//
// 2.0 TEMP-02: `templates` lists the built-in starting scenes (the Templates window's Templates, Examples and
// Games tabs: sceneTemplates' index, never Community) and `open {template: slug}` files one in the Library as a
// NEW scene (the card's "Save to Library" write path, levels.addSceneFromBytes) and opens that, so the whole
// unsaved-changes rule above applies and the scene left behind is never overwritten. The file is made only once
// the person said yes (or nothing needed asking), as `new` does.

import { get } from 'svelte/store';
import { peers, showToastById } from '../../stores/appStore';
import { sessionHost } from '../connectionState';
import { isViewer } from '../objectPermissions';
import { askPerson, askKnown } from './personAsk.js';
import { createRateLimit, pathOfItem, sceneVersionRows, resolveVersionId, CHECKPOINT_PREFIX } from './filesCore.js';
import { armActions } from '../askArm.js';

/** switches a minute: a scene replace is the heaviest thing the tool can do */
export const SWITCHES_PER_MINUTE = 4;
const switches = createRateLimit(SWITCHES_PER_MINUTE);
const debug = { opened: 0, refused: 0, picker: 0, last: /** @type {any} */ (null) };

/** @param {string} msg @param {any} [extra] */
const fail = (msg, extra) => {
	debug.refused++;
	return { error: msg, ...(extra ?? {}) };
};

const others = () => {
	/** @type {any} */
	const p = get(peers);
	return p?.openedPeers?.size ?? 0;
};

/** the scenes in the person's Library, one row per scene name (the visible card) */
async function sceneRows() {
	const { explorerFolders, loadExplorer } = await import('../explorer');
	await loadExplorer();
	const { levelItems, levelSceneName, currentLevel } = await import('../levels');
	const at = /** @type {any} */ (get(currentLevel));
	const folders = /** @type {any[]} */ (get(explorerFolders));
	/** @type {Map<string, any>} */
	const byName = new Map();
	for (const item of levelItems()) {
		const name = levelSceneName(item.name);
		if (!byName.has(name.toLowerCase())) byName.set(name.toLowerCase(), { name, id: item.id, hash: item.hash, path: pathOfItem(item, folders), open: !!at && (at.hash === item.hash || (at.name === name && !at.unsaved)) });
	}
	return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** what is open now */
async function current() {
	const { currentLevel } = await import('../levels');
	const { sceneAtRisk } = await import('../sceneOpenGuard');
	const at = /** @type {any} */ (get(currentLevel));
	return { name: at?.name || null, hash: at?.hash || null, unsaved: sceneAtRisk(), ...(at?.private ? { private: true } : {}), ...(at?.unsaved ? { looseFile: true } : {}) };
}

/**
 * How the scene on screen is left once the person answered. Read NOW, not when they were asked: people here go on editing
 * while the question stands, and what is unsaved without a "save" goes into Sessions first (doSwitch).
 * @param {string} value the button @returns {Promise<'save' | 'discard' | 'none'>}
 */
const leaving = async (value) => (value === 'save' ? 'save' : (await current()).unsaved ? 'discard' : 'none');

/** the refusals every switch shares @returns {string | null} */
function switchRefusal() {
	if (isViewer()) return 'View only: the host gave the person view access, so the scene cannot be changed from here';
	if (get(sessionHost)) return 'only the host can change the scene here: the person is a guest in someone else\'s session. They can open their own scenes after leaving it (Disconnect).';
	return null;
}

/** one save at a time, then a pause, whoever calls: 5 s after a real save, 1 s after a failed one (`failed` = why) */
let saveRunning = false;
let lastSave = { at: 0, failed: '' };
const SAVE_GAP_MS = 5000;
const FAILED_GAP_MS = 1000;

/** why a save may not start now: the words say what is true, so a failed save never reads as one that ran @returns {string} */
function saveWait() {
	if (saveRunning) return 'a save is still running: wait a few seconds before saving again';
	const left = lastSave.at + (lastSave.failed ? FAILED_GAP_MS : SAVE_GAP_MS) - Date.now();
	if (left <= 0) return '';
	if (!lastSave.failed) return 'a save just ran: wait a few seconds before saving again';
	const s = Math.ceil(left / 1000);
	return `the last save failed: ${lastSave.failed}. Try again in ${s} second${s === 1 ? '' : 's'}`;
}

/**
 * 56 C12, 2.0 AGEN-14 (was the tool save_scene): save the scene on screen, on this machine when it hosts (or is alone),
 * else on the host through the session volume. A person tool skips agentCore's role check, so a viewer is refused
 * here; a guest's request is checked again by the host.
 * @param {any} args @param {string} by the fixed name a toast shows
 */
async function saveAction(args, by) {
	if (isViewer()) return fail('View-only: the host gave view access here, so the scene cannot be saved from this tab. Ask the host for edit access (Users, then role)', { refused: true, role: 'viewer' });
	const wait = saveWait();
	if (wait) return fail(wait);
	saveRunning = true;
	let failed = 'the save failed';
	try {
		const r = await runSave(args, by);
		failed = r?.saved ? '' : String(r?.error || failed);
		// 63-publish: the publish check rides a successful save as data (the same rows as the Publish
		// tab), so an agent can tell the person what a visitor would hit; it never publishes itself
		if (r?.saved) {
			try {
				const { publishCheckData } = await import('../export/publishCheckData.js');
				return { ...r, publishCheck: await publishCheckData() };
			} catch {
				/* a check that cannot run leaves the save's answer as it was */
			}
		}
		return r;
	} catch (e) {
		failed = String(/** @type {any} */ (e)?.message || failed);
		throw e;
	} finally {
		saveRunning = false;
		// the pause counts from the END of a save: a big scene's own save can take longer than the pause
		lastSave = { at: Date.now(), failed: failed.slice(0, 300).replace(/[.\s]+$/, '') };
	}
}

/** @param {any} args @param {string} by @returns {Promise<any>} */
async function runSave(args, by) {
	const host = get(sessionHost);
	if (!host) {
		const { saveSceneOnHost } = await import('../hostSave');
		const r = await saveSceneOnHost({ name: args?.name, folder: args?.folder }, { by, agent: true });
		if (!r.ok) return { error: r.error ?? 'the save failed' };
		// the file in numbers: an AI reads objectCount and bytes instead of trusting `saved`
		const { ok: _ok, hash: _hash, error: _error, name, file, ...facts } = r;
		return { saved: true, name, file, onHost: false, ...facts };
	}
	const { saveOnHost, sessionVolumes } = await import('../sessionVolumes');
	const volume = /** @type {any[]} */ (get(sessionVolumes) ?? []).find((v) => v.peerId === host);
	if (!volume) return { error: 'the host does not offer saving on it yet: the session is still connecting, or the host runs an older app' };
	const r = await saveOnHost(volume.id, { quiet: true });
	if (!r.ok) return { error: r.error ?? 'the save failed on the host' };
	const { ok: _ok, error: _error, name, ...facts } = r;
	return { saved: true, name, onHost: true, ...facts };
}

/** 104-int: a recording, Film on the phone or a sequence shot would be cut by a scene switch */
async function viewBusy() {
	const { busyCamera } = await import('./showTool.js');
	const why = await busyCamera();
	return why ? why.replace(/: wait/, ', so the scene is not switched: wait') : '';
}

/** @param {any} args */
async function list(args) {
	const rows = await sceneRows();
	const now = await current();
	const page = Math.max(1, Math.floor(Number(args.page) || 1));
	const slice = rows.slice((page - 1) * 100, page * 100);
	return {
		current: now,
		scenes: slice,
		total: rows.length,
		...(rows.length > page * 100 ? { nextPage: page + 1 } : {}),
		...(get(sessionHost) ? { note: 'The person is a guest in someone else\'s session: only the host can change the scene.' } : {})
	};
}

/**
 * The switch itself, after every question is answered.
 * @param {{hash: string, name: string}} target @param {'save' | 'discard' | 'none'} unsaved @param {string} by
 */
async function doSwitch(target, unsaved, by) {
	const { currentLevel, publishCurrentIfChanged, saveSceneAsLevel, travelToLevel, levelSceneName, keptPrivate } = await import('../levels');
	const { activeFolder } = await import('../explorer');
	const before = /** @type {any} */ (get(currentLevel));
	const here = before?.name || 'This scene';
	/** @type {string | null} */
	let saved = null;
	if (unsaved === 'save') {
		// the guard's own "Save and open", verbatim: a version of a project scene, else a Library save
		const published = await publishCurrentIfChanged({ force: true });
		if (published) saved = here;
		else {
			const item = await saveSceneAsLevel(here, get(activeFolder) ?? null);
			if (!item) return fail('the save did not go through, so nothing was opened (the scene on screen is as it was)');
			saved = levelSceneName(/** @type {any} */ (item).name);
		}
	}
	// 104-int (O5 review): "discard" is never a silent loss. The scene on screen goes into Sessions first, as the
	// "Backup before" stash an ordinary load writes, so the person can bring it back from Sessions.
	/** @type {string | null} */
	let kept = null;
	if (unsaved === 'discard') {
		try {
			const { saveSession } = await import('../sessions');
			const name = 'Backup before "' + target.name + '"';
			if (await saveSession(name, { listOnly: true })) kept = name;
		} catch {}
		if (!kept) return fail('the unsaved changes could not be kept in Sessions, so nothing was opened (the scene on screen is as it was)');
	}
	switches.note();
	const ok = await travelToLevel(target.hash, '', { private: keptPrivate(target.name), askModules: false, freshGame: true });
	if (!ok) return fail('"' + target.name + '" could not be opened (its file may not be on this device yet)', saved ? { saved } : undefined);
	debug.opened++;
	debug.last = { opened: target.name, saved, at: Date.now() };
	try {
		const rec = await import('../agentLogRecorder.js');
		rec.sceneSwitched();
	} catch {}
	// Back = the person's own guarded open of the scene left behind (its saved version), when it has a name
	const backName = saved || (before?.name && !before?.unsaved ? String(before.name) : null);
	const words = (saved ? by + ' saved ' + saved + ' and opened ' + target.name : by + ' opened ' + target.name) + '.' + (kept ? ' Your unsaved changes are in Sessions as ' + kept + '.' : '');
	showToastById('scene-line', words, backName ? [{ label: 'Back', action: () => void backTo(backName) }] : []);
	return {
		opened: target.name,
		...(saved ? { saved } : {}),
		...(unsaved === 'discard' ? { discarded: here, keptInSessions: kept } : {}),
		note: 'The scene changed: call list_scene before editing (every uuid from before is gone). Your undo steps and checkpoints (history) from before the switch end here.'
	};
}

/** the line's Back: the person's own guarded open of the scene they left @param {string} name */
async function backTo(name) {
	const { guardSceneReplace } = await import('../sceneOpenGuard');
	const { travelToScene, keptPrivate } = await import('../levels');
	if (!(await guardSceneReplace(name))) return;
	await travelToScene(name, { private: keptPrivate(name) });
}

/** @param {any} args */
async function resolveTarget(args) {
	const rows = await sceneRows();
	const want = String(args.name ?? args.path ?? '').trim().replace(/\.tpscene$/i, '');
	const id = String(args.id ?? '').trim();
	const hit = id ? rows.find((r) => r.id === id) : rows.find((r) => r.name.toLowerCase() === want.toLowerCase() || r.path.replace(/\.tpscene$/i, '').toLowerCase() === want.toLowerCase());
	if (hit) return hit;
	const near = rows.filter((r) => want && r.name.toLowerCase().includes(want.toLowerCase())).map((r) => r.name);
	return { error: 'no scene "' + (want || id) + '" in the person\'s Library' + (near.length ? ': did you mean ' + near.slice(0, 5).join(', ') + '?' : ' (scene {action: "list"} shows them)') };
}

/**
 * Open a scene (or a new one), with the unsaved-changes rule.
 * @param {any} args @param {string} by @param {() => Promise<{hash: string, name: string} | {error: string}>} target
 * @param {string} label what the person is told is coming
 */
/** @param {any} args @param {string} by @param {any} target @param {string} label @param {string} [owner] the call's own identity */
async function guardedOpen(args, by, target, label, owner) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const busy = await viewBusy();
	if (busy) return fail(busy, { refused: true, busy: true });
	const wantUnsaved = args.unsaved === 'save' || args.unsaved === 'discard' ? args.unsaved : null;
	if (args.unsaved !== undefined && args.unsaved !== null && !wantUnsaved) return fail('unsaved: "save" or "discard" (or leave it out and the person is asked)');
	const wait = askKnown('scene', args.confirmId, owner) ? 0 : switches.check();
	if (wait) return fail('a scene switch at a time: wait ' + wait + ' s', { retryAfter: wait });
	const now = await current();
	const crowd = others();
	if (!crowd && (!now.unsaved || wantUnsaved)) {
		const t = await target();
		if ('error' in t) return fail(t.error);
		if (now.hash && t.hash === now.hash) return { opened: t.name, already: true, note: 'That scene is already open.' };
		return doSwitch(t, now.unsaved ? /** @type {'save' | 'discard'} */ (wantUnsaved) : 'none', by);
	}
	// the person's own dialog. With others here it always shows, and the choice about unsaved work is theirs
	// on screen unless the request already made it.
	/** @type {{label: string, value: string, cancel?: boolean}[]} */
	const choices = now.unsaved
		? [
				{ label: 'Save and open', value: 'save' },
				{ label: 'Open without saving', value: 'discard' },
				{ label: 'Cancel', value: 'cancel', cancel: true }
			]
		: [
				{ label: 'Open', value: 'none' },
				{ label: 'Cancel', value: 'cancel', cancel: true }
			];
	const crowdWords = crowd ? ' ' + crowd + (crowd === 1 ? ' other person is' : ' other people are') + ' in this session: it opens for you, and they can join you there (Go to).' : '';
	const unsavedWords = now.unsaved ? ' "' + (now.name || 'The scene on screen') + '" has unsaved changes.' : '';
	if (args.confirmId === undefined) {
		// resolve the target before asking, so a wrong name never reaches the person's screen
		const probe = await target();
		if ('error' in probe) return fail(probe.error);
		if (now.hash && probe.hash === now.hash) return { opened: probe.name, already: true, note: 'That scene is already open.' };
	}
	return askPerson('scene', args, {
		owner,
		summary: 'open ' + label,
		prompt: by + ' wants to open ' + label + '.' + unsavedWords + crowdWords,
		choices,
		apply: async (value) => {
			const t = await target();
			if ('error' in t) return fail(t.error);
			return doSwitch(t, await leaving(value), by);
		}
	});
}

// ---------------------------------------------------------------- 107b F1: versions, rename, duplicate
// Two version surfaces, both listed: the project's SAVED versions (Explorer > File history: the manifest's history,
// labels and pins, which replicate) and this device's CHECKPOINTS (Checkpoints timeline: local). label / pin are their
// own writers (setVersionLabel / pinSceneVersion, renameCheckpoint / pinCheckpoint). RESTORE replaces what is on the
// person's screen, so it ALWAYS asks them first; then it is the hand's own restore: a saved version checkpoints the
// scene on screen, moves the pointer and loads it here (peers are told they can travel to it); a checkpoint is a
// session load, which with other people in the session is the room PROPOSAL everybody accepts.

const VERSIONS_SHOWN = 30;

/** the scene a version call is about: `name`, else the open one @param {any} args */
async function versionScene(args) {
	const now = await current();
	const asked = String(args.name ?? '').trim().replace(/\.tpscene$/i, '');
	if (!asked) return now.name && !now.looseFile ? { name: String(now.name), open: true } : { error: 'the scene on screen is not a saved project scene yet (scene {action: "save", name} saves it): or name a scene from scene {action: "list"}' };
	const t = await resolveTarget({ name: asked });
	if ('error' in t) return t;
	return { name: t.name, open: !!t.open };
}

/** @param {string} name */
async function checkpointRows(name) {
	const cp = await import('../checkpoints');
	await cp.loadCheckpoints();
	const low = name.toLowerCase();
	return /** @type {any[]} */ (get(cp.checkpoints))
		.filter((r) => String(r.scene ?? '').toLowerCase() === low)
		.map((r) => ({ id: CHECKPOINT_PREFIX + r.id, label: r.name, ...(r.note ? { note: r.note } : {}), at: new Date(r.createdAt).toISOString(), pinned: !!r.pinned, auto: !!r.auto, objects: r.count }));
}

/** @param {any} args */
async function versionsAction(args) {
	const sc = await versionScene(args);
	if ('error' in sc) return fail(sc.error);
	const [{ sceneEntry }, ex] = await Promise.all([import('../projectManifest'), import('../explorer')]);
	const held = new Map();
	for (const it of [.../** @type {any[]} */ (get(ex.explorerItems)), .../** @type {any[]} */ (get(ex.hiddenItems))]) if (!held.has(it.hash)) held.set(it.hash, it);
	const saved = sceneVersionRows(sceneEntry(sc.name), (h) => held.get(h) ?? null).map(({ hash: _h, ...r }) => r);
	const cps = await checkpointRows(sc.name);
	return {
		scene: sc.name,
		open: sc.open,
		saved: saved.slice(0, VERSIONS_SHOWN),
		...(saved.length > VERSIONS_SHOWN ? { savedTotal: saved.length } : {}),
		checkpoints: cps.slice(0, VERSIONS_SHOWN),
		...(cps.length > VERSIONS_SHOWN ? { checkpointsTotal: cps.length } : {}),
		note: 'saved = the project\'s versions (labels and pins are shared with the session; held: false = the bytes are not on this device, a restore pulls them). checkpoints = this device\'s own. label / pin / restore take an id.'
	};
}

/** the version an id names, for the scene of `args` @param {any} args */
async function pickVersion(args) {
	const sc = await versionScene(args);
	if ('error' in sc) return sc;
	const { sceneEntry } = await import('../projectManifest');
	const entry = sceneEntry(sc.name);
	const v = resolveVersionId(String(args.version ?? ''), entry?.history ?? []);
	if ('error' in v) return v;
	if (v.kind === 'checkpoint') {
		const cps = await checkpointRows(sc.name);
		const row = cps.find((r) => r.id === CHECKPOINT_PREFIX + v.id);
		if (!row) return { error: 'no checkpoint "' + args.version + '" of "' + sc.name + '" on this device (scene {action: "versions"})' };
		return { ...sc, kind: 'checkpoint', id: v.id, row };
	}
	return { ...sc, kind: 'saved', hash: v.hash, label: entry?.labels?.[v.hash] ?? null, current: entry?.history[entry.history.length - 1] === v.hash };
}

/** @param {any} args @param {string} by */
async function labelAction(args, by) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const label = String(args.label ?? '').trim().slice(0, 80);
	if (args.version === undefined || args.version === null || args.version === '') {
		// "save a version called client review": Version history's own Save version... on the open scene
		if (!label) return fail('label: the name for the new version (or version: an id to name an existing one)');
		const now = await current();
		if (args.name && String(args.name).trim().toLowerCase() !== String(now.name ?? '').toLowerCase()) return fail('a new version is a save of the scene on screen: open "' + args.name + '" first (scene {action: "open"}), or name an existing version with version');
		if (!now.name || now.looseFile) return fail('the scene on screen is not a saved project scene yet: scene {action: "save", name} saves it first');
		const { saveSceneVersion } = await import('../levels');
		const item = /** @type {any} */ (await saveSceneVersion(String(now.name), label));
		if (!item) return fail('the save did not go through (the scene on screen is as it was)');
		showToastById('scene-line', by + ' saved a version of ' + now.name + ' called "' + label + '".', []);
		return { saved: { scene: now.name, id: String(item.hash).slice(0, 12), label } };
	}
	const v = await pickVersion(args);
	if ('error' in v) return fail(v.error);
	if (v.kind === 'checkpoint') {
		if (!label) return fail('label: a checkpoint keeps a name (give one)');
		const { renameCheckpoint } = await import('../checkpoints');
		const was = v.row.label;
		if (!(await renameCheckpoint(v.id, label))) return fail('that checkpoint is gone from this device');
		return { labelled: CHECKPOINT_PREFIX + v.id, label, was, undo: { tool: 'scene', action: 'label', version: CHECKPOINT_PREFIX + v.id, label: was } };
	}
	const { setVersionLabel } = await import('../projectManifest');
	if (!setVersionLabel(v.name, v.hash, label)) return fail('could not name that version (view only, or it left the history)');
	return { labelled: v.hash.slice(0, 12), scene: v.name, label: label || null, was: v.label, undo: { tool: 'scene', action: 'label', name: v.name, version: v.hash.slice(0, 12), label: v.label ?? '' }, note: label ? 'The label is shared with the session.' : 'Label cleared ("Auto").' };
}

/** @param {any} args */
async function pinAction(args) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const v = await pickVersion(args);
	if ('error' in v) return fail(v.error);
	const on = args.on !== false;
	if (v.kind === 'checkpoint') {
		const { pinCheckpoint } = await import('../checkpoints');
		if (!(await pinCheckpoint(v.id, on))) return fail('that checkpoint is gone from this device');
		return { pinned: on, version: CHECKPOINT_PREFIX + v.id, note: on ? 'A pinned checkpoint is never dropped to make room.' : 'Unpinned: it can be dropped when the timeline is full.' };
	}
	const { pinSceneVersion } = await import('../projectManifest');
	if (!pinSceneVersion(v.name, v.hash, on)) return fail('could not pin that version (view only, or it left the history)');
	return { pinned: on, version: v.hash.slice(0, 12), scene: v.name, note: on ? 'A pinned version is never pruned (shared with the session).' : 'Unpinned: its bytes may be pruned here past the newest versions; the history keeps it.' };
}

/** @param {any} args @param {string} by @param {string} [owner] the call's own identity (1.88.1) */
async function restoreAction(args, by, owner) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const busy = await viewBusy();
	if (busy) return fail(busy, { refused: true, busy: true });
	const v = await pickVersion(args);
	if ('error' in v) return fail(v.error);
	const now = await current();
	if (v.kind === 'saved') {
		if (v.current && v.open && !now.unsaved) return { restored: false, note: 'That is the version open now, with no changes since.' };
		// a saved-version restore keeps the scene on screen as a version first, which needs it to be a named project scene
		if (now.unsaved && (!now.name || now.looseFile || now.private)) return fail('the scene on screen has unsaved changes a restore would not keep: save it first (scene {action: "save"}), or ask the person', { refused: true });
	}
	const wait = askKnown('scene', args.confirmId, owner) ? 0 : switches.check();
	if (wait) return fail('a scene switch at a time: wait ' + wait + ' s', { retryAfter: wait });
	// a version of a scene kept private is nobody else's to accept: over that scene, open privately, it is a restore on
	// this device; from anywhere else the whole session would receive it
	// (a checkpoint of it opens on this device alone, private: checkpoints.restoreCheckpoint)
	const secret = (await import('../levels')).keptPrivate(v.name);
	const crowd = secret && (v.kind === 'checkpoint' || (now.private && now.name === v.name)) ? 0 : others();
	if (secret && crowd) return fail('"' + v.name + '" is kept private: a restore here would send it to everyone in the session. The person can open it privately first', { refused: true });
	const what = v.kind === 'checkpoint' ? 'the checkpoint "' + v.row.label + '"' : (v.label ? 'the version "' + v.label + '"' : 'an earlier version') + ' of ' + v.name;
	const kept = v.kind === 'checkpoint' ? ' The scene on screen is kept as a checkpoint first.' : ' The scene on screen is kept as a version first.';
	const crowdWords = !crowd ? '' : ' ' + crowd + (crowd === 1 ? ' other person is' : ' other people are') + ' here: everyone is asked to accept it.';
	return askPerson('scene', args, {
		owner,
		summary: 'restore ' + what,
		prompt: by + ' wants to restore ' + what + '.' + kept + crowdWords,
		choices: [
			{ label: 'Restore', value: 'restore' },
			{ label: 'Cancel', value: 'cancel', cancel: true }
		],
		apply: async () => {
			switches.note();
			if (v.kind === 'checkpoint') {
				const { restoreCheckpoint } = await import('../checkpoints');
				const r = await restoreCheckpoint(v.id);
				if (r === 'missing') return fail('that checkpoint is gone from this device');
				if (r === 'cancelled') return { restored: false, cancelled: true, note: 'The load was cancelled on the person\'s screen: nothing changed.' };
				if (r === 'applied') await switched();
				return r === 'proposed'
					? { restored: 'proposed', version: CHECKPOINT_PREFIX + v.id, note: 'Everyone in the session is asked to accept it; the scene changes for all when they have. Call list_scene after it applied.' }
					: { restored: true, version: CHECKPOINT_PREFIX + v.id, note: 'The scene changed: call list_scene before editing (every uuid from before is gone). Your undo steps and checkpoints (history) from before the switch end here.' };
			}
			const lv = await import('../levels');
			if (!crowd) {
				// nobody is at a dialog for this call: unsaved work with no copy stops the restore
				const done = await (await import('../sceneOpenGuard')).restoreVersionGuarded(v.name, v.hash, { ask: false });
				if (done === 'unsaved') return fail('the scene on screen has unsaved changes that could not be kept as a version first: save it (scene {action: "save"}), or ask the person', { refused: true });
				if (!done) return fail('that version could not be opened (its file may not be on this device yet: try again once it has arrived)');
				await switched();
				return { restored: true, scene: v.name, version: v.hash.slice(0, 12), note: 'The scene changed: call list_scene before editing (every uuid from before is gone). Your undo steps and checkpoints (history) from before the switch end here.' };
			}
			// with others in the scene a local load does not hold (the room re-syncs its live objects back), so the row's
			// rule: the restore is the room's PROPOSAL, a session load everybody accepts; the pointer moves when it applies
			return proposeVersion(v, lv);
		}
	});
}

/**
 * 107b F1: a saved version as the room's proposal (sessions.requestLoadPayload, the load a checkpoint restore and a
 * session Load use): the scene on screen is kept as a version first (Version history's checkpoint), the version's
 * file is read, everybody in the scene is asked to accept, and when it applies the pointer moves to it (re-appended,
 * as Version history's restore does) and this tab stands on it.
 * @param {any} v @param {any} lv the levels module
 */
async function proposeVersion(v, lv) {
	const [{ requestLoadPayload, readSessionZip }, { publishSceneVersion }, ex] = await Promise.all([import('../sessions'), import('../projectManifest'), import('../explorer')]);
	try {
		await lv.publishCurrentIfChanged({ force: true });
	} catch {}
	// the copy above is skipped for a guest and can fail: a proposal never replaces work that has no copy
	if ((await import('../sceneOpenGuard')).sceneAtRisk()) return fail('the scene on screen has unsaved changes that could not be kept as a version first: save it (scene {action: "save"}), or ask the person', { refused: true });
	const item = await lv.resolveLevelItem(v.hash);
	const blob = item ? await ex.itemBlob(item.id) : null;
	/** @type {any} */
	let payload = null;
	try {
		payload = blob ? await readSessionZip(await blob.arrayBuffer()) : null;
	} catch {
		payload = null;
	}
	if (!payload) return fail('that version could not be read (its file may not be on this device yet: try again once it has arrived)');
	const secret = lv.keptPrivate(v.name);
	if (secret) return fail('"' + v.name + '" is kept private now: nothing was sent', { refused: true }); // since the person was asked
	const afterApply = () => {
		publishSceneVersion(v.name, v.hash);
		lv.currentLevel.set({ hash: v.hash, name: v.name, signature: lv.sceneSignature(payload), ...(secret ? { private: true } : {}) });
		lv.hideOldVersions(v.name);
	};
	const applied = await requestLoadPayload({ ...payload, name: v.name }, { backup: false, quiet: true, afterApply });
	if (applied) {
		await switched();
		return { restored: true, scene: v.name, version: v.hash.slice(0, 12), note: 'The scene changed: call list_scene before editing (every uuid from before is gone).' };
	}
	return { restored: 'proposed', scene: v.name, version: v.hash.slice(0, 12), note: 'Everyone in the scene is asked to accept it (a session load); it applies for all when they have, and the version becomes the current one. The scene on screen was kept as a version first.' };
}

/** the agent log's scene-switch line (history ends at a switch) */
async function switched() {
	debug.opened++;
	try {
		const rec = await import('../agentLogRecorder.js');
		rec.sceneSwitched();
	} catch {}
}

/** rename = the Explorer's own "Rename scene..." through files (one path: Travel nodes follow, never a taken name) @param {any} args @param {string} by */
async function renameAction(args, by) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	if (!args.name && !args.id) return fail('rename: name (the scene, as scene {action: "list"} gives it) and to (the new name)');
	const t = await resolveTarget(args);
	if ('error' in t) return fail(t.error);
	const { filesTool } = await import('./filesTool.js');
	const r = await filesTool({ action: 'rename', id: t.id, to: String(args.to ?? '').replace(/\.tpscene$/i, '') }, { by });
	if (r?.error) return r;
	return { renamed: { from: t.name, to: r?.scene?.to ?? args.to }, ...(r?.scene?.project ? { project: true } : {}), ...(r?.users ? { users: r.users, followed: r.followed } : {}), undo: { tool: 'scene', action: 'rename', name: r?.scene?.to ?? args.to, to: t.name }, note: r?.note };
}

/** duplicate = the Explorer's Duplicate on the scene card (a new project scene beside it, not opened) @param {any} args @param {string} by */
async function duplicateAction(args, by) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	if (!args.name && !args.id) return fail('duplicate: name (the scene to copy), and to (the copy\'s name; default "<name> copy")');
	const t = await resolveTarget(args);
	if ('error' in t) return fail(t.error);
	const [{ duplicateScene, sceneCopyName, sceneNameTaken, levelSceneName }, ex] = await Promise.all([import('../levels'), import('../explorer')]);
	const to = levelSceneName(String(args.to ?? '').trim()) || sceneCopyName(t.name);
	if (sceneNameTaken(to)) return fail('there is already a scene called "' + to + '": pick another name');
	const item = ex.itemById(t.id);
	if (!item) return fail('the file of "' + t.name + '" is not on this device');
	const made = /** @type {any} */ (await duplicateScene(item, to));
	if (!made) return fail('the copy could not be made (the file may not be readable here)');
	showToastById('scene-line', by + ' duplicated ' + t.name + ' as ' + to + '.', []);
	return { duplicated: t.name, as: levelSceneName(made.name), path: pathOfItem(made, /** @type {any[]} */ (get(ex.explorerFolders))), note: 'Not opened: scene {action: "open", name: "' + levelSceneName(made.name) + '"} opens it.' };
}

// ---------------------------------------------------------------- 2.0 TEMP-02: the built-in templates
/** the index sections, in the Templates window's tab order: [store, the row's kind] */
const TEMPLATE_KINDS = /** @type {const} */ ([
	['templates', 'template'],
	['examples', 'example'],
	['games', 'game']
]);
const TEMPLATE_INDEX_WAIT_MS = 15000;

/** the built-in scenes the Templates window lists, one row each (the index is fetched once and kept) */
async function templateRows() {
	const t = /** @type {any} */ (await import('../sceneTemplates'));
	await t.loadTemplatesIndex(get(t.templatesState) === 'error');
	if (get(t.templatesState) === 'loading') {
		// somebody else's fetch is in flight (the window was just opened): wait for its verdict
		await new Promise((done) => {
			let off = () => {};
			const timer = setTimeout(() => (off(), done(null)), TEMPLATE_INDEX_WAIT_MS);
			off = t.templatesState.subscribe((/** @type {string} */ v) => {
				if (v === 'loading') return;
				clearTimeout(timer);
				queueMicrotask(() => off());
				done(null);
			});
		});
	}
	/** @type {{entry: any, kind: string}[]} */
	const rows = [];
	for (const [store, kind] of TEMPLATE_KINDS) for (const entry of /** @type {any[]} */ (get(t[store]))) if (entry?.slug && entry.sceneUrl) rows.push({ entry, kind });
	return { state: String(get(t.templatesState)), rows };
}

const NO_TEMPLATES = 'the built-in templates could not be read (the device may be offline): nothing changed, try again later';

/** @param {any} args */
async function templatesAction(args) {
	const { state, rows } = await templateRows();
	if (!rows.length) return fail(NO_TEMPLATES);
	const page = Math.max(1, Math.floor(Number(args.page) || 1));
	const slice = rows.slice((page - 1) * 100, page * 100);
	return {
		templates: slice.map(({ entry, kind }) => ({
			slug: entry.slug,
			kind,
			title: entry.title,
			...(entry.description ? { description: String(entry.description).slice(0, 200) } : {}),
			...(entry.tags?.length ? { tags: entry.tags.slice(0, 8) } : {}),
			...(entry.modules?.length ? { modules: entry.modules.map((/** @type {any} */ m) => m.id) } : {})
		})),
		total: rows.length,
		...(rows.length > page * 100 ? { nextPage: page + 1 } : {}),
		...(state === 'fallback' ? { offline: true } : {}),
		note:
			'scene {action: "open", template: slug} files one in the person\'s Library as a new scene and opens it (name: the new scene\'s name, else the title).' +
			(state === 'fallback' ? ' Offline: these are the templates that ship with the app; examples and games need a connection.' : '')
	};
}

/** @param {{entry: any, kind: string}[]} rows @param {string} want */
function findTemplate(rows, want) {
	const low = want.toLowerCase();
	const hit = rows.find((r) => String(r.entry.slug).toLowerCase() === low) ?? rows.find((r) => String(r.entry.title).toLowerCase() === low);
	if (hit) return hit;
	const near = rows.filter((r) => low && (String(r.entry.slug).toLowerCase().includes(low) || String(r.entry.title).toLowerCase().includes(low))).map((r) => r.entry.slug);
	return { error: 'no built-in template "' + want.slice(0, 80) + '"' + (near.length ? ': did you mean ' + near.slice(0, 5).join(', ') + '?' : ' (scene {action: "templates"} lists them)') };
}

/**
 * Make a scene file and open it, with the unsaved-changes rule: `new` and `open {template}`. The file is made by
 * `target` only once the person said yes (or nothing needed asking), so a No leaves no scene behind.
 * @param {any} a @param {string} by @param {string | undefined} owner
 * @param {{summary: string, lead: string, go: string, target: () => Promise<any>, extra?: Record<string, any>, settle?: (t: any) => Promise<void>}} q
 *   `lead`: the question's first sentence; `go`: the yes button when nothing is unsaved; `extra`: added to the answer;
 *   `settle`: runs once the new scene is open
 */
async function makeAndOpen(a, by, owner, q) {
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const busy = await viewBusy();
	if (busy) return fail(busy, { refused: true, busy: true });
	const now = await current();
	/** @param {any} r @param {any} t */
	const answer = async (r, t) => {
		if ('error' in r) return r;
		if (q.settle) await q.settle(t);
		return { ...r, created: t.name, ...(q.extra ?? {}) };
	};
	const asks = others() > 0 || (now.unsaved && !(a.unsaved === 'save' || a.unsaved === 'discard'));
	if (asks)
		return askPerson('scene', a, {
			owner,
			summary: q.summary,
			prompt:
				q.lead +
				(now.unsaved ? ' "' + (now.name || 'The scene on screen') + '" has unsaved changes.' : '') +
				(others() ? ' ' + others() + (others() === 1 ? ' other person is' : ' other people are') + ' in this session: it opens for you.' : ''),
			choices: now.unsaved
				? [
						{ label: 'Save and open', value: 'save' },
						{ label: 'Open without saving', value: 'discard' },
						{ label: 'Cancel', value: 'cancel', cancel: true }
					]
				: [
						{ label: q.go, value: 'none' },
						{ label: 'Cancel', value: 'cancel', cancel: true }
					],
			apply: async (value) => {
				const t = await q.target();
				if ('error' in t) return fail(t.error);
				return answer(await doSwitch(t, await leaving(value), by), t);
			}
		});
	const wait = switches.check();
	if (wait) return fail('a scene switch at a time: wait ' + wait + ' s', { retryAfter: wait });
	const t = await q.target();
	if ('error' in t) return fail(t.error);
	return answer(await doSwitch(t, now.unsaved ? a.unsaved : 'none', by), t);
}

/**
 * A template's file was written by an older build, and the scene it loads to serializes differently today (measured
 * on the bundled Level Blockout: `objects` only, the newer writer's extra material fields). The dirty check would
 * read that as unsaved work the moment the template opened, and the next open would ask the person about changes
 * nobody made. Nothing of theirs is unsaved, so the signature is re-stamped from what is on screen
 * (applySceneRenames' rule: the signature is content identity). @param {{name: string}} t
 */
async function restampOpened(t) {
	const { currentLevel, liveSceneSignature } = await import('../levels');
	const at = /** @type {any} */ (get(currentLevel));
	if (at?.name !== t.name || typeof at.signature !== 'string') return;
	try {
		currentLevel.set({ ...at, signature: liveSceneSignature(at.name) });
	} catch {}
}

/** `open {template}`: the template becomes a new Library scene, then that scene opens @param {any} a @param {string} by @param {string} [owner] */
async function openTemplate(a, by, owner) {
	// the answer of a question already asked: the first call holds everything it needs
	if (a.confirmId !== undefined && a.confirmId !== null && a.confirmId !== '') return askPerson('scene', a, { owner, summary: '', prompt: '', choices: [], apply: () => null });
	if (a.id || a.path) return fail('open: template (a built-in one) OR id / path (a Library scene), not both');
	if (a.unsaved !== undefined && a.unsaved !== null && a.unsaved !== 'save' && a.unsaved !== 'discard') return fail('unsaved: "save" or "discard" (or leave it out and the person is asked)');
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	const { rows } = await templateRows();
	if (!rows.length) return fail(NO_TEMPLATES);
	const hit = findTemplate(rows, String(a.template ?? '').trim());
	if ('error' in hit) return fail(hit.error);
	const { entry, kind } = hit;
	const { sceneNameTaken, freeSceneName, addSceneFromBytes, levelSceneName } = await import('../levels');
	const asked = levelSceneName(String(a.name ?? '').trim());
	if (asked && sceneNameTaken(asked)) return fail('there is already a scene called "' + asked + '": pick another name (' + freeSceneName(asked) + ' is free), or leave name out');
	// a title is prose, a scene name is a file stem (saveRemoteSceneToLibrary's rule)
	const name = asked || freeSceneName(String(entry.title || entry.slug).replace(/[*\\/]+/g, '-'));
	let made = /** @type {any} */ (null);
	const target = async () => {
		if (made) return made;
		const no = switchRefusal();
		if (no) return { error: no };
		if (sceneNameTaken(name)) return { error: 'there is already a scene called "' + name + '" (' + freeSceneName(name) + ' is free)' };
		/** @type {ArrayBuffer | null} */
		let bytes = null;
		try {
			const res = await fetch(entry.sceneUrl);
			if (res.ok) bytes = await res.arrayBuffer();
		} catch {}
		if (!bytes) return { error: 'the template "' + entry.slug + '" could not be fetched (the device may be offline): nothing changed' };
		const item = /** @type {any} */ (await addSceneFromBytes(bytes, name, null));
		made = item ? { hash: item.hash, name: levelSceneName(item.name) } : { error: 'the template "' + entry.slug + '" could not be filed in the Library: nothing changed' };
		return made;
	};
	return makeAndOpen(a, by, owner, {
		summary: 'open the template "' + entry.title + '"',
		lead: by + ' wants to open the ' + kind + ' "' + entry.title + '" as a new scene "' + name + '".',
		go: 'Open',
		target,
		settle: restampOpened,
		extra: { template: entry.slug, kind, ...(entry.modules?.length ? { modules: entry.modules.map((/** @type {any} */ m) => m.id) } : {}) }
	});
}

/**
 * @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read)
 */
export async function sceneTool(args, ctx = {}) {
	const a = args && typeof args === 'object' ? args : {};
	const action = String(a.action ?? '');
	const by = String(ctx.by || 'The assistant');
	if (action === 'list') return list(a);
	if (action === 'templates') return templatesAction(a);
	if (action === 'open') {
		if (a.file !== undefined && a.file !== null && a.file !== false) return openFileAction(a, by, ctx.owner);
		if (a.template !== undefined && a.template !== null && a.template !== '') return openTemplate(a, by, ctx.owner);
		if (!a.name && !a.path && !a.id) return fail('open: name (a scene from scene {action: "list"}) or template (a slug from scene {action: "templates"})');
		let resolved = /** @type {any} */ (null);
		const target = async () => (resolved ??= await resolveTarget(a));
		const t = await target();
		return guardedOpen(a, by, target, 'error' in t ? 'a scene' : '"' + t.name + '"', ctx.owner);
	}
	if (action === 'new') {
		const { sceneNameTaken, freeSceneName, newLevel, levelSceneName } = await import('../levels');
		const name = String(a.name ?? '').trim().replace(/\.tpscene$/i, '') || freeSceneName('New scene');
		if (!a.confirmId && sceneNameTaken(name)) return fail('there is already a scene called "' + name + '": open it with scene {action: "open"}, or pick another name (' + freeSceneName(name) + ' is free)');
		let made = /** @type {any} */ (null);
		const target = async () => {
			if (made) return made;
			const refused = switchRefusal();
			if (refused) return { error: refused };
			// checked again right before the file is made: a name taken while the person was being asked is refused
			if (sceneNameTaken(name)) return { error: 'there is already a scene called "' + name + '" (' + freeSceneName(name) + ' is free)' };
			const { activeFolder } = await import('../explorer');
			const item = await newLevel(name, get(activeFolder) ?? null);
			made = item ? { hash: /** @type {any} */ (item).hash, name: levelSceneName(/** @type {any} */ (item).name) } : { error: 'the new scene could not be made' };
			return made;
		};
		return makeAndOpen(a, by, ctx.owner, { summary: 'a new scene "' + name + '"', lead: by + ' wants to make a new scene "' + name + '" and open it.', go: 'Make it', target });
	}
	// 107b F1
	if (action === 'versions') return versionsAction(a);
	if (action === 'label') return labelAction(a, by);
	if (action === 'pin') return pinAction(a);
	if (action === 'restore') return restoreAction(a, by, ctx.owner);
	if (action === 'rename') return renameAction(a, by);
	if (action === 'duplicate') return duplicateAction(a, by);
	if (action === 'save') return saveAction(a, by);
	if (action === 'export') return exportAction(a, by, ctx.owner);
	return fail('action: list, templates, open, new, save, export, versions, label, pin, restore, rename or duplicate');
}

/**
 * gaps-ai-build-tools: export = the project as a .tp file, PREPARE ONLY: the AI asks, the person's press on the card
 * runs the app's own Save project as file (a download on their device). Unsaved changes on screen are saved first
 * when the person picks that, as a scene open does. @param {any} args @param {string} by @param {string | undefined} owner
 */
async function exportAction(args, by, owner) {
	if (isViewer()) return fail('View-only: the host gave view access here, so the project cannot be exported from this tab.', { refused: true });
	const now = await current();
	const unsavedWords = now.unsaved ? ' "' + (now.name || 'The scene on screen') + '" has unsaved changes.' : '';
	return askPerson('scene', args, {
		owner,
		summary: 'save the project as a file',
		pressOnly: true, // the download starts only at the person's press, whatever level the app holds
		prompt: by + ' wants to save this project as a file (.tp) on this device.' + unsavedWords,
		choices: now.unsaved
			? [
					{ label: 'Save scene and download', value: 'save' },
					{ label: 'Download without it', value: 'go' },
					{ label: 'Cancel', value: 'cancel', cancel: true }
				]
			: [
					{ label: 'Download', value: 'go' },
					{ label: 'Cancel', value: 'cancel', cancel: true }
				],
		apply: async (value) => {
			if (value === 'save') {
				const saved = await runSave({}, by);
				if (!saved?.saved) return fail('the scene could not be saved first: ' + String(saved?.error ?? 'no answer'), { saved: false });
			}
			const pf = await import('../projectFile.js');
			const done = await pf.downloadProject();
			if (!done) return fail('nothing was exported (the app said why on screen: an empty Library, or the export failed)');
			return { exported: true, file: '.tp', note: 'The file went to the person\'s downloads on this device; nothing left the device.' };
		}
	});
}

/**
 * card-fixlists: open {file: true} = a project file (.tp) from the person's device, PREPARE ONLY. The AI asks; the
 * person's press on the card opens their own file picker (in that press: a browser opens a picker only for a click),
 * and the file they pick goes through the app's own Open project, whose confirm (replaces the project) is theirs too.
 * The AI never names, reads or sees the file: nothing opens without both presses. @param {any} args @param {string} by
 * @param {string | undefined} owner
 */
async function openFileAction(args, by, owner) {
	if (args.file !== true) return fail('file: true (the person picks a .tp project file on their device), or leave it out');
	if (args.name || args.id || args.path || args.template) return fail('open: file: true OR name / id / template, not both');
	const refused = switchRefusal();
	if (refused) return fail(refused, { refused: true });
	return askPerson('scene', args, {
		owner,
		// it replaces the person's whole project: kept a question under Allow everything (a removing-work question)
		destructive: true,
		summary: 'open a project file (.tp) from this device',
		prompt: by + ' wants to open a project file (.tp) from this device. You pick the file; it replaces your current project after one more check.',
		choices: [
			{ label: 'Choose file', value: 'go' },
			{ label: 'Cancel', value: 'cancel', cancel: true }
		],
		// the picker opens IN the press (onAnswer runs inside the click); a level's answer has no click, so it gets a button
		onAnswer: (value, how) => {
			if (value !== 'go') return;
			if (how?.byLevel) pickButton(by);
			else pickProjectFile();
		},
		apply: (_value, how) => ({
			picking: true,
			note: (how?.byLevel ? 'A Choose file button is on the person\'s screen (their file picker opens only for their own click).' : 'The person\'s file picker was offered on their device.') + ' Nothing opens until they pick a .tp file and press Open project; you never see the file. Call scene {action: "list"} later to see what opened.'
		})
	});
}

let pickToastAt = 0;
/** a level answered (no click): the person still presses to pick @param {string} by */
function pickButton(by) {
	// one button at a time: a repeated call does not fill the person's notification history
	if (Date.now() - pickToastAt < 15000) return;
	pickToastAt = Date.now();
	showToastById('scene-open-file', by + ' asked to open a project file (.tp).', armActions([
		{ label: 'Choose file', action: () => pickProjectFile() },
		{ label: 'Not now', action: () => {} }
	]));
}

/** the person's own file picker, .tp only; the pick goes through the app's Open project (its confirm included) */
function pickProjectFile() {
	if (typeof document === 'undefined') return;
	const input = document.createElement('input');
	input.type = 'file';
	input.accept = '.tp';
	input.style.display = 'none';
	// closed without a pick: no input left behind
	input.addEventListener('cancel', () => input.remove());
	input.onchange = async () => {
		const file = input.files?.[0];
		input.remove();
		if (!file) return;
		// the role may have changed while the picker was open (joined as a guest, made a viewer)
		const refused = switchRefusal();
		if (refused) {
			showToastById('scene-open-file', 'Nothing opened: ' + refused + '.', []);
			return;
		}
		if (!file.name.toLowerCase().endsWith('.tp')) {
			showToastById('scene-open-file', 'Not a project file (.tp): nothing opened.', []);
			return;
		}
		const { load } = await import('../fileHandler.svelte.js');
		await load(file);
	};
	document.body.appendChild(input);
	input.click();
	debug.picker++;
}

/** unit / e2e */
export function sceneToolResetForTest() {
	pickToastAt = 0;
	switches.reset();
}
export function sceneToolDebug() {
	return { ...debug };
}
