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
import { explorerFolders, explorerItems, createFolder, addItemFromBytes, itemBlob, itemByHash, registerLandingFolder } from './explorer';
import { setShareScope, shareScope } from './shareScope';
import { sessionProjectRecord, setSessionProjectRecord, activeSessionProject } from './sessionProjectState';
import { projectRoot, projectHashSet, missingSceneHashes, projectNameForScene, projectName, shouldAskMakeProject, markAsked, resumesProject } from './sessionProjectCore.js';
import { currentLevel, levelItems } from './levels';
import { sceneAssets } from './sceneAssets';
import { REJOIN_WINDOW_MS } from './rejoin';

/** The hashes the open scene stands on: its own file and everything it references. */
export function sceneHashesNow() {
	/** @type {Set<string>} */
	const out = new Set();
	/** @type {any} */
	const at = get(currentLevel);
	if (at?.hash) out.add(String(at.hash));
	// a named scene's CURRENT file, found by name when the pointer is a loose/adopted one
	if (at?.name) {
		const file = levelItems().find((i) => String(i.name).replace(/\.tpscene$/i, '') === at.name);
		if (file) out.add(file.hash);
	}
	for (const entry of get(sceneAssets)) if (entry?.hash) out.add(String(entry.hash));
	return out;
}

/** our peer id: the room a session we host runs under */
function myRoom() {
	return String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
}

/** a guest's display name @param {string} peerId */
function guestName(peerId) {
	/** @type {any[]} */
	const list = get(userdata) ?? [];
	const row = list.find((u) => u?.peerId === peerId || u?.id === peerId);
	return String(row?.name || row?.username || 'Someone');
}

/** the active project's root folder id (the landing seam's answer) */
function rootIdOf(/** @type {string} */ id) {
	return projectRoot(get(explorerFolders), id)?.id ?? null;
}

let sweepOn = false;
/** @type {Promise<void>} */
let sweeping = Promise.resolve();

/** Copy the files the open scene uses and the project lacks into the project (serialised, quiet). */
function sweepScene() {
	sweeping = sweeping.then(async () => {
		const act = get(activeSessionProject);
		if (!act || get(shareScope) !== 'thisProject') return;
		const root = rootIdOf(act.id);
		if (!root) return;
		const have = projectHashSet({ folders: get(explorerFolders), items: get(explorerItems), projectId: act.id });
		for (const hash of missingSceneHashes(sceneHashesNow(), have)) {
			await copyIntoProject(hash, root);
		}
	});
	return sweeping;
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
	setShareScope('thisProject');
	const prev = get(sessionProjectRecord);
	setSessionProjectRecord({ ...(prev ?? {}), id: rec.id, name: rec.name, room: myRoom(), at: Date.now(), off: false });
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
	if (get(shareScope) === 'thisProject') setShareScope('scene');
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
	for (const hash of sceneHashesNow()) await copyIntoProject(hash, folder.id);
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

/** WORK IN the Library (today's behaviour): no project, the scope back to the default. */
export function workInLibrary() {
	const was = !!get(activeSessionProject);
	deactivateSessionProject();
	if (was || get(shareScope) === 'thisProject') setShareScope('scene');
	const rec = get(sessionProjectRecord);
	if (rec?.id) setSessionProjectRecord({ ...rec, off: true });
}

/** Not now: today's behaviour for this session, and no second question in this room. */
function notNow() {
	setSessionProjectRecord(markAsked(get(sessionProjectRecord), myRoom()));
}

/**
 * A guest's link opened while we host (sessionVolumes.volumePeerOpened). `guestsBefore` = guests we already
 * had a volume for. @param {string} peerId @param {number} guestsBefore
 */
export function sessionGuestJoined(peerId, guestsBefore) {
	if (get(sessionHost)) return;
	clearTimeout(endTimer);
	endTimer = null;
	const room = myRoom();
	const rec = get(sessionProjectRecord);
	// a reload inside the rejoin window (same room), or the next day: Connect's remembered project, mounted
	// again, no question (unless the host picked "Work in: Library")
	if (rec && !get(activeSessionProject) && resumesProject(rec, get(explorerFolders))) {
		activate(rec);
		return;
	}
	if (get(activeSessionProject)) return;
	// "This project" with no project working (a project from an older session): today's default until asked
	if (get(shareScope) === 'thisProject') setShareScope('scene');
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
