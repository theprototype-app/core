// SESSION PROJECTS (P1), the host's runtime. Lazy: sessionVolumes (the first guest) and the Connect drawer's
// "Work in" load it.
//
//   · First guest of a session we host: the toast "<Name> joined. Turn this into a project so only its files
//     are shared?" [Make project] [Not now]. Asked once per room (the host peer id, which a reload inside the
//     rejoin window keeps). A project already working in this room is picked up again without a question.
//   · Make project: a project root folder at the Library root named after the scene, COPIES of the scene's file
//     and every file it uses (Library records are never moved), scope "This project", and it becomes active.
//   · Active: new files with no folder land in the project (explorer.registerLandingFolder); a file the open
//     scene starts using that the project lacks is copied in (the host's own edit, so the guests' scene keeps
//     drawing under the narrow scope); the Explorer draws the project at the top.
//   · The session ends (no guest for longer than the rejoin window, or we join somebody else): inactive, the
//     project is a normal project folder in the Library again. The record stays for next time.
//
// AI: no new tool. AI imports land through the same seam; making a project and Work in are sharing choices,
// which an AI never makes (the "never" tier).

import { get } from 'svelte/store';
import { peers, userdata, showToast } from '../stores/appStore';
import { sessionHost } from './connectionState';
import { explorerFolders, explorerItems, hiddenItems, createFolder, addItemFromBytes, itemBlob, itemByHash, registerLandingFolder } from './explorer';
import { setShareScope, shareScope } from './shareScope';
import { sessionProjectRecord, setSessionProjectRecord, activeSessionProject, clearOpenedRecords } from './sessionProjectState';
import { projectRoot, projectHashSet, projectNameForScene, projectName, shouldAskMakeProject, markAsked, resumesProject, fallbackShareScope, sweepPlan, vouchedHashes, sceneOwnFiles, createCopyQuestions, copyQuestionText, mergeBefore, cleanHeldRefs, addHeldRefs, dropHeldRefs, unvouchedNamed } from './sessionProjectCore.js';
import { recordShared } from './sessionVolumeCore.js';
import { safeStorage } from './safeStorage';
import { currentLevel, levelItems } from './levels';
import { sceneAssets } from './sceneAssets';
import { REJOIN_WINDOW_MS } from './rejoin';
import { sendAsset } from './assetShare';
import { sceneRefsStrict } from './sceneRefTrust';

/** The hashes the open scene stands on: its own file and everything it references. */
export function sceneHashesNow() {
	const out = sceneFileHashes();
	for (const entry of get(sceneAssets)) if (entry?.hash) out.add(String(entry.hash));
	return out;
}

/** The open scene's own file (the host's document, whoever edited it): the pointer and the named file's CURRENT
 * version, found by name when the pointer is a loose/adopted one. */
function sceneFileHashes(byName = true) {
	return sceneOwnFiles(get(currentLevel), levelItems(), byName);
}

/** our peer id: the room a session we host runs under */
function myRoom() {
	return String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
}

/** a guest's display name @param {string} peerId */
function guestName(peerId) {
	/** @type {any[]} */
	const list = get(userdata) ?? [];
	const row = list.find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(row[1]).slice(0, 60) : 'Someone';
}

/** the active project's root folder id (the landing seam's answer) */
function rootIdOf(/** @type {string} */ id) {
	return projectRoot(get(explorerFolders), id)?.id ?? null;
}

let sweepOn = false;
/** @type {Promise<void>} */
let sweeping = Promise.resolve();

/** this project's "copy into the project?" questions (frozen lists, one open at a time) @type {{id: string, q: ReturnType<typeof createCopyQuestions>}} */
let questions = { id: '', q: createCopyQuestions() };
/** a sweep queued for when the next question may open */
/** @type {any} */ let askLater = null;

/** Is any peer linked right now? */
function linkedNow() {
	/** @type {any} */
	const p = get(peers);
	return Object.values(p?.connections ?? {}).some((/** @type {any} */ c) => !!c?.open);
}

// ---- strict "My files in a scene": the files a scene named while we did not vouch for them ----------------
// Device-local and kept: the answer "Keep private" (or no answer, or a reference nobody asked about yet) holds
// after a reload, in a new room and on another day. Only the person's own Share takes a file off the list.
export const HELD_REFS_KEY = 'session:heldRefs';

function savedHeld() {
	try {
		return cleanHeldRefs(JSON.parse(safeStorage.getItem(HELD_REFS_KEY) ?? 'null'));
	} catch {
		return cleanHeldRefs(null);
	}
}
let heldRefs = typeof localStorage !== 'undefined' ? savedHeld() : cleanHeldRefs(null);
// another tab of this device added to the list: both lists count
if (typeof window !== 'undefined')
	window.addEventListener('storage', (e) => {
		if (e.key !== HELD_REFS_KEY) return;
		const theirs = savedHeld();
		heldRefs = { ...addHeldRefs(heldRefs, theirs.hashes), full: heldRefs.full || theirs.full };
	});

/** @param {{hashes: string[], full: boolean}} next */
function setHeld(next) {
	if (next === heldRefs) return;
	heldRefs = next;
	try {
		safeStorage.setItem(HELD_REFS_KEY, JSON.stringify(next));
	} catch {}
}

/** Is a record of ours that nobody shared holding these bytes (visible or on the hidden shelf)? A file somebody
 * sent us is theirs to have named. @param {string} hash */
function heldPrivately(hash) {
	const mine = (/** @type {any} */ i) => i?.hash === hash && i.share !== 'peer' && !i.sharedBy && !recordShared(i);
	return get(explorerItems).some(mine) || get(hiddenItems).some(mine);
}

/** The held list is kept under the strict setting and under "This project" (both copy or answer from `before`). */
export const holdingRefs = () => sceneRefsStrict() || get(shareScope) === 'thisProject';

/**
 * Strict setting: remember the files of ours the scene names that we do not vouch for (`named` = the scene's
 * files, and the ones its free text names). `everything`: the scene came from a file somebody handed us, so
 * nothing in it counts as "the scene as I left it". @param {Iterable<string>} named
 * @param {{allowed?: {has: (h: string) => boolean}, everything?: boolean}} [o] @returns {string[]} the files added
 */
export function holdUnvouched(named, o = {}) {
	if (!holdingRefs()) return [];
	const none = { has: () => false };
	const add = unvouchedNamed({ named, sceneFile: sceneFileHashes(false), vouched: o.everything ? none : hostVouched(), allowed: o.allowed ?? none, mine: heldPrivately });
	const before = heldRefs;
	setHeld(addHeldRefs(heldRefs, add));
	return before === heldRefs ? [] : add;
}

/** The person shared these files: off the held list. @param {Iterable<string>} hashes */
export function releaseHeld(hashes) {
	setHeld(dropHeldRefs(heldRefs, hashes));
}

/** debug + tests: the held list */
export function heldRefsDebug() {
	return { hashes: [...heldRefs.hashes], full: heldRefs.full };
}

/** The scene's files the host vouches for without a question: the scene's own file and the files from before
 * the guests came, or the whole scene while nobody is linked (every edit is the host's own then). The strict
 * setting never vouches for a file on the held list. */
export function hostVouched() {
	const strict = sceneRefsStrict();
	// the scene's files when this room's first guest arrived, kept with the session record (a reload keeps them)
	return vouchedHashes({ room: myRoom(), linked: linkedNow(), before: get(sessionProjectRecord)?.before, scene: sceneHashesNow(), sceneFile: sceneFileHashes(!strict), held: holdingRefs() ? heldRefs : null });
}

/**
 * Bring the files the open scene uses and the project lacks into the project (serialised). A file of the scene
 * from before the guests came is copied quietly; any other (a guest can point a sound or the music at any hash)
 * is copied only when the HOST says so: "The scene now uses ... Copy into the project?". Sharing stays the
 * host's choice.
 */
function sweepScene() {
	sweeping = sweeping.then(async () => {
		const act = get(activeSessionProject);
		if (!act || get(shareScope) !== 'thisProject') return;
		const root = rootIdOf(act.id);
		if (!root) return;
		if (questions.id !== act.id) questions = { id: act.id, q: createCopyQuestions() };
		const q = questions.q;
		const have = projectHashSet({ folders: get(explorerFolders), items: get(explorerItems), projectId: act.id });
		const covered = { has: (/** @type {string} */ h) => q.covered(h) };
		const plan = sweepPlan({ scene: sceneHashesNow(), have, vouched: hostVouched(), answered: covered, asking: covered, held: (h) => !!itemByHash(h) });
		for (const hash of plan.copy) if (await copyIntoProject(hash, root)) pushToGuests(hash);
		if (plan.ask.length) askToCopy(act, q, plan.ask);
	});
	return sweeping;
}

/** The host's question for files the scene started using during the session: it names exactly the files it
 * covers, and a press copies only those. Others wait for the next question.
 * @param {{id: string, name: string}} act @param {ReturnType<typeof createCopyQuestions>} q @param {string[]} hashes */
function askToCopy(act, q, hashes) {
	const open = q.offer(hashes);
	if (!open) {
		// one question at a time, and not too often: the sweep asks again when the next one may open
		if (!askLater) askLater = setTimeout(() => ((askLater = null), void sweepScene()), q.wait() + 50);
		return;
	}
	const names = open.hashes.map((h) => String(/** @type {any} */ (itemByHash(h))?.name ?? 'a file'));
	const settle = (/** @type {boolean} */ yes) => {
		const list = q.settle(open.id, yes);
		if (!list) return; // answered already, or too late (a button left in the notification history)
		if (!askLater) askLater = setTimeout(() => ((askLater = null), void sweepScene()), q.wait() + 50);
		if (!list.length) return;
		sweeping = sweeping.then(async () => {
			const now = get(activeSessionProject);
			const root = now?.id === act.id ? rootIdOf(act.id) : null;
			if (!root) return;
			const have = projectHashSet({ folders: get(explorerFolders), items: get(explorerItems), projectId: act.id });
			const scene = sceneHashesNow();
			for (const h of list) if (scene.has(h) && !have.has(h) && (await copyIntoProject(h, root))) pushToGuests(h);
		});
	};
	showToast(
		copyQuestionText(names, act.name),
		[
			{ label: 'Copy into project', action: () => settle(true) },
			{ label: 'Not now', action: () => settle(false) }
		],
		{ keep: true }
	);
}

/** A scene file that just joined the project goes to the guests now: its earlier push stopped at the project
 * scope (assetShare's push check), and the guests' scene is waiting for it. @param {string} hash */
function pushToGuests(hash) {
	void sendAsset(hash).catch(() => {});
}

/** One file, by hash, copied into a project folder (a new record, same bytes). @param {string} hash @param {string} folderId */
async function copyIntoProject(hash, folderId) {
	/** @type {any} */
	const rec = itemByHash(hash);
	if (!rec) return null;
	try {
		const blob = await itemBlob(rec.id);
		if (!blob) return null;
		return await addItemFromBytes(await blob.arrayBuffer(), rec.name, folderId, {
			allowDuplicate: true,
			...(rec.kind ? { kind: rec.kind } : {}),
			...(rec.type ? { type: rec.type } : {}),
			...(rec.thumbnail ? { thumbnail: rec.thumbnail } : {})
		});
	} catch (error) {
		console.log('session project copy failed', error);
		return null;
	}
}

/** Work in this project from now on. @param {{id: string, name: string}} rec */
function activate(rec) {
	if (!rootIdOf(rec.id)) return false;
	activeSessionProject.set({ id: rec.id, name: projectName(rec.name) });
	registerLandingFolder(() => {
		const act = get(activeSessionProject);
		return act ? rootIdOf(act.id) : null;
	});
	const prev = get(sessionProjectRecord);
	// the scope the host had chosen before, handed back when the project stops (fallbackShareScope)
	const was = get(shareScope);
	setShareScope('thisProject');
	setSessionProjectRecord({ ...(prev ?? {}), id: rec.id, name: rec.name, room: myRoom(), at: Date.now(), off: false, ...(was !== 'thisProject' ? { prev: was } : {}) });
	if (!sweepOn) {
		sweepOn = true;
		for (const s of [sceneAssets, currentLevel]) /** @type {any} */ (s).subscribe(() => void sweepScene());
		watchSession();
	}
	void sweepScene();
	return true;
}

/** Stop working in the project (the session ended). The folder stays a normal project in the Library. */
export function deactivateSessionProject() {
	if (!get(activeSessionProject)) return;
	activeSessionProject.set(null);
	registerLandingFolder(null);
	clearOpenedRecords();
	// never wider than the host chose: the scope from before the project, else nothing
	if (get(shareScope) === 'thisProject') setShareScope(fallbackShareScope(get(sessionProjectRecord)));
}

/**
 * MAKE PROJECT: a project from the open scene and its files. @param {string} [name] defaults to the scene's name
 * @returns {Promise<{id: string, name: string} | null>}
 */
export async function makeSessionProject(name) {
	/** @type {any} */
	const level = get(currentLevel);
	const label = projectName(name, projectNameForScene(level?.name || 'Project'));
	const id = crypto.randomUUID();
	const folder = createFolder(label, null, { project: id });
	if (!folder) {
		showToast('Could not make the project: that name is not allowed');
		return null;
	}
	// the scene's files from before the guests came (the scene's own file always); anything a guest pointed the
	// scene at since is asked about by the sweep, never copied on its own
	const vouched = hostVouched();
	for (const hash of sceneHashesNow()) if (vouched.has(hash)) await copyIntoProject(hash, folder.id);
	activate({ id, name: label });
	showToast('Working in "' + label + '". Guests see only its files');
	return { id, name: label };
}

/** WORK IN the remembered project (Connect's "open project"). */
export function useRememberedProject() {
	const rec = get(sessionProjectRecord);
	if (!rec?.id || !activate(rec)) return false;
	return true;
}

/** WORK IN the Library (today's behaviour): no project, the scope back to the one from before the project. */
export function workInLibrary() {
	const was = !!get(activeSessionProject);
	deactivateSessionProject();
	if (was || get(shareScope) === 'thisProject') setShareScope(fallbackShareScope(get(sessionProjectRecord)));
	const rec = get(sessionProjectRecord);
	if (rec?.id) setSessionProjectRecord({ ...rec, off: true });
}

/** Not now: today's behaviour for this session, and no second question in this room. */
function notNow() {
	setSessionProjectRecord(markAsked(get(sessionProjectRecord), myRoom()));
}

/** told the moment the "before the guests" list is taken for a room (sessionVolumes adds the files the scene
 * names in free text, read at that same moment) @type {((room: string) => void) | null} */
let beforeCaptured = null;
/** @param {(room: string) => void} fn */
export function onBeforeCaptured(fn) {
	beforeCaptured = fn;
}

/** More files of the scene from before this room's guests (the same list, never a new one: only while the
 * list for `room` is the current one). @param {string} room @param {Iterable<string>} hashes */
export function extendBefore(room, hashes) {
	const rec = get(sessionProjectRecord);
	if (!room || rec?.before?.room !== room) return;
	const merged = mergeBefore(rec.before.hashes, hashes);
	if (merged.length !== rec.before.hashes.length) setSessionProjectRecord({ ...rec, before: { room, hashes: merged } });
}

/** the scene's files before this PAGE's first guest (null until one came) @type {string[] | null} */
let pageBefore = null;

/**
 * A guest's link opened while we host (sessionVolumes.volumePeerOpened). `guestsBefore` = guests we already
 * had a volume for. @param {string} peerId @param {number} guestsBefore
 */
export function sessionGuestJoined(peerId, guestsBefore) {
	if (get(sessionHost)) return;
	clearTimeout(endTimer);
	endTimer = null;
	const room = myRoom();
	// the scene as the host left it before this room's first guest: what Make project and the sweep copy quietly
	if (!guestsBefore && room && get(sessionProjectRecord)?.before?.room !== room) {
		// strict "My files in a scene": once this page has had a guest, a new room (our id changed) keeps the list
		// from before that guest; the scene as it is now may carry what a guest wrote
		const hashes = holdingRefs() && pageBefore ? pageBefore : [...sceneHashesNow()];
		pageBefore = hashes;
		setSessionProjectRecord({ ...(get(sessionProjectRecord) ?? {}), before: { room, hashes } });
		try {
			beforeCaptured?.(room);
		} catch (e) {
			console.warn('session project', e);
		}
	}
	const rec = get(sessionProjectRecord);
	// a reload inside the rejoin window (same room), or the next day: Connect's remembered project, mounted
	// again, no question (unless the host picked "Work in: Library")
	if (rec && !get(activeSessionProject) && resumesProject(rec, get(explorerFolders))) {
		activate(rec);
		return;
	}
	if (get(activeSessionProject)) return;
	// "This project" with no project working (a project from an older session): the scope from before the
	// project, else nothing, until the host picks (never the wider default)
	if (get(shareScope) === 'thisProject') setShareScope(fallbackShareScope(rec));
	if (!shouldAskMakeProject({ room, guestsBefore, record: rec })) return;
	setSessionProjectRecord(markAsked(rec, room));
	showToast(
		guestName(peerId) + ' joined. Turn this into a project so only its files are shared?',
		[
			{ label: 'Make project', action: () => void makeSessionProject() },
			{ label: 'Not now', action: () => notNow() }
		],
		{ keep: true }
	);
}

/** @type {any} */ let endTimer = null;
let watchingSession = false;
/** The session ends when no guest is linked for longer than the rejoin window, or when we join somebody. */
function watchSession() {
	if (watchingSession) return;
	watchingSession = true;
	const check = () => {
		if (!get(activeSessionProject)) return;
		if (get(sessionHost)) {
			deactivateSessionProject();
			return;
		}
		/** @type {any} */
		const p = get(peers);
		const linked = Object.values(p?.connections ?? {}).some((/** @type {any} */ c) => !!c?.open);
		if (linked) {
			clearTimeout(endTimer);
			endTimer = null;
		} else if (!endTimer) endTimer = setTimeout(() => ((endTimer = null), deactivateSessionProject()), REJOIN_WINDOW_MS);
	};
	peers.subscribe(check);
	sessionHost.subscribe(check);
}

/** debug: the state the suites read */
export function sessionProjectDebug() {
	const act = get(activeSessionProject);
	return {
		active: act,
		record: get(sessionProjectRecord),
		rootId: act ? rootIdOf(act.id) : null,
		scope: get(shareScope),
		hashes: act ? [...projectHashSet({ folders: get(explorerFolders), items: get(explorerItems), projectId: act.id })] : []
	};
}
