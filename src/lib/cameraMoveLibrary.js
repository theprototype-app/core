// MY MOVES, the part that knows the app: which files are moves, saving one from a shot, renaming, deleting. A lazy
// module (the Timeline's two camera move dialogs and a shot list load it). The geometry and the file are cameraMoveFile.js.
//
// A MOVE IS AN ORDINARY LIBRARY FILE, "Camera moves/Swoop.move.json", as style sheets and shot lists are. So it is
// shared, exported with a project, restored from Deleted and found in the Explorer by what already does that; there is
// no store of moves and no message of their own. The file's name IS the move's name.

import { get } from 'svelte/store';
import * as THREE from 'three';
import { explorerFolders, explorerItems, loadExplorer, createFolder, addItemFromBytes, renameItem, itemBlob, sessionLandingFolder } from './explorer';
import { deleteItemsToBin, restoreDeletedItem, recycleBinEnabled } from './sharedLibrary';
import { showConfirm } from './confirmDialog';
import { offerUndo } from './undoToast';
import { showToast } from '../stores/appStore';
import { objectsGroup } from '../stores/sceneStore';
import { isViewer, warnViewerReadOnly } from './objectPermissions';
import { sequences, findItem } from './sequences';
import { uniqueName } from './sequenceCore';
import { shotBlend } from './sequenceEval';
import { sampleCurve } from './curveCore.js';
import { setProp } from './propTracks';
import { cameraSpec, findCameraObject } from './cameraObjects';
import { moveSubjects, subjectAt } from './cameraMoveRun.js';
import { captureMove, lookedAt, isMoveFile, moveNameOf, moveNameProblem, moveText, readMove, MOVE_EXT, MOVE_MAX_BYTES } from './cameraMoveFile.js';

export const MOVES_FOLDER = 'Camera moves';

/** the moves among these Library items, by name @param {any[]} items @returns {{id: string, name: string}[]} */
export function movesIn(items) {
	return items
		.filter((it) => isMoveFile(it?.name))
		.map((it) => ({ id: it.id, name: moveNameOf(it.name) }))
		.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/** @param {string} id @returns {Promise<{move: import('./cameraMoveFile.js').CameraMove} | {error: string}>} */
export async function loadMove(id) {
	const blob = await itemBlob(id);
	if (!blob) return { error: 'This move is not on this device yet. Try again in a moment' };
	if (blob.size > MOVE_MAX_BYTES) return readMove(' '.repeat(MOVE_MAX_BYTES + 1));
	return readMove(await blob.text());
}

/** a move by its name, for a shot list @param {string} name */
export async function loadMoveNamed(name) {
	await loadExplorer();
	const key = name.trim().toLowerCase();
	const hit = movesIn(get(explorerItems)).find((m) => m.name.toLowerCase() === key || (m.name + MOVE_EXT).toLowerCase() === key);
	return hit ? loadMove(hit.id) : { error: 'no saved move with that name' };
}

// ---------------------------------------------------------------- a shot -> a move

/** the constraints that steer a camera now @param {any} o */
const steering = (o) => (Array.isArray(o?.userData?.constraints) ? o.userData.constraints : []).some((/** @type {any} */ c) => c && !c.mute && c.weight !== 0);

/**
 * How a camera stands at any moment of a sequence, from its keys: the camera and what it hangs in, as bare copies, posed
 * by the tracks the player would play. The scene is not touched. @param {any} seq @param {any} cam
 */
function poser(seq, cam) {
	const root = get(objectsGroup);
	/** @type {any[]} */
	const chain = [];
	for (let o = cam; o && o !== root; o = o.parent) chain.unshift(o);
	let above = /** @type {any} */ (null);
	const rows = chain.map((o) => {
		const copy = new THREE.Object3D();
		copy.position.copy(o.position);
		copy.quaternion.copy(o.quaternion);
		copy.scale.copy(o.scale);
		if (o.userData?.camera) copy.userData.camera = { ...cameraSpec(o) };
		above?.add(copy);
		above = copy;
		return { copy, tracks: seq.tracks.filter((/** @type {any} */ tr) => tr.kind === 'prop' && !tr.muted && tr.target === o.uuid && tr.keys?.length) };
	});
	const p = new THREE.Vector3();
	const q = new THREE.Quaternion();
	const s = new THREE.Vector3();
	return (/** @type {number} */ t) => {
		for (const { copy, tracks } of rows) for (const tr of tracks) setProp(copy, tr.path, sampleCurve(tr.type, tr.keys, t));
		rows[0].copy.updateMatrixWorld(true);
		above.matrixWorld.decompose(p, q, s);
		const lens = above.userData.camera;
		return { p: p.toArray(), q: q.toArray(), fov: Number(lens.fov) || 50, roll: Number(lens.roll) || 0 };
	};
}

/**
 * Read a shot of the Timeline as a move, without saving it.
 * WHAT IT IS KEPT AROUND: the selected object (never a camera), else the object the shot's camera looks at.
 * @param {string} seqId @param {string} itemId
 * @returns {{move: import('./cameraMoveFile.js').CameraMove, about: string, picked: boolean} | {error: string}}
 */
export function readShot(seqId, itemId) {
	const seq = get(sequences)[seqId];
	const item = seq && findItem(seq, itemId)?.item;
	if (!item) return { error: 'This shot is gone.' };
	if (!item.camera) return { error: 'This shot has no camera yet. Pick one first.' };
	const cam = findCameraObject(item.camera);
	const to = item.to ? findCameraObject(item.to) : null;
	if (!cam || (item.to && !to)) return { error: 'The camera of this shot is not in the scene.' };
	if (cameraSpec(cam).kind === 'orthographic') return { error: 'This camera has no perspective, so its move would not fit another object.' };
	for (let o = /** @type {any} */ (cam), root = get(objectsGroup); o && o !== root; o = o.parent)
		if (steering(o)) return { error: 'A constraint moves this camera, not keys on the Timeline. Only keys can be saved.' };

	const group = /** @type {any} */ (get(objectsGroup));
	group.updateMatrixWorld(true);
	const own = poser(seq, cam);
	const other = to && poser(seq, to);
	const poseAt = (/** @type {number} */ t) => {
		const a = own(t);
		if (!other) return a;
		const b = other(t);
		const k = shotBlend(item, t);
		return {
			p: a.p.map((v, i) => v + (b.p[i] - v) * k),
			q: new THREE.Quaternion().fromArray(a.q).slerp(new THREE.Quaternion().fromArray(b.q), k).toArray(),
			fov: a.fov + (b.fov - a.fov) * k,
			roll: a.roll
		};
	};

	const { picked, objects } = moveSubjects();
	let subjects = picked;
	if (!picked.length) {
		const views = [0.001, 0.25, 0.5, 0.75, 0.999].map((k) => {
			const t = item.t + item.dur * k;
			const pose = poseAt(t);
			const boxes = objects.flatMap((/** @type {any} */ of) => {
				const s = subjectAt([of], of, seq, t);
				return s.empty ? [] : [{ min: s.center.map((v, i) => v - s.size[i] / 2), max: s.center.map((v, i) => v + s.size[i] / 2), of }];
			});
			return { eye: pose.p, dir: new THREE.Vector3(0, 0, -1).applyQuaternion(new THREE.Quaternion().fromArray(pose.q)).toArray(), boxes };
		});
		const hit = lookedAt(views);
		if (!hit) return { error: 'The camera does not look at an object in this shot. Select the object it is about first.' };
		subjects = [hit];
	}

	// plain keys on the camera itself are kept as they are; anything else is read off the poses
	const tracks = seq.tracks.filter((/** @type {any} */ tr) => tr.kind === 'prop' && !tr.muted && tr.target === cam.uuid && tr.keys?.length);
	const keysOf = (/** @type {string} */ path) => tracks.filter((/** @type {any} */ tr) => tr.path === path).pop()?.keys ?? null;
	const plain = !to && cam.parent === group && !tracks.some((/** @type {any} */ tr) => /^(position|rotation)\./.test(tr.path));
	const curves = plain ? { position: keysOf('position'), quaternion: keysOf('quaternion'), fov: keysOf('camera.fov'), roll: keysOf('camera.roll') } : null;
	const r = captureMove({ t0: item.t, dur: item.dur, subject: subjectAt(subjects, subjects[0], seq, item.t), poseAt, curves });
	if ('error' in r) return r;
	return { move: r.move, about: subjects.length > 1 ? subjects.length + ' objects' : subjects[0].name || 'the object', picked: picked.length > 0 };
}

// ---------------------------------------------------------------- the files

function mayEdit() {
	if (!isViewer()) return true;
	warnViewerReadOnly('View-only. Ask an editor to change camera moves.');
	return false;
}

/** a name nobody uses yet, offered in the name field @param {string} base */
export const freeMoveName = (base) => uniqueName(movesIn(get(explorerItems)).map((m) => m.name), base);

/**
 * @param {import('./cameraMoveFile.js').CameraMove} move @param {string} name
 * @returns {Promise<{ok: boolean, reason?: string}>} `reason` = shown beside the name field
 */
export async function saveMove(move, name) {
	if (!mayEdit()) return { ok: false };
	await loadExplorer();
	const typed = name.trim();
	const reason = moveNameProblem(typed, movesIn(get(explorerItems)).map((m) => m.name));
	if (reason) return { ok: false, reason };
	// a working project keeps its own files together
	const parent = sessionLandingFolder();
	const folder = get(explorerFolders).find((/** @type {any} */ f) => f.name === MOVES_FOLDER && (f.parentId ?? null) === parent) ?? createFolder(MOVES_FOLDER, parent);
	const bytes = /** @type {ArrayBuffer} */ (new TextEncoder().encode(moveText(move)).buffer);
	// a record of its own even when the same shot was saved before under another name
	const item = await addItemFromBytes(bytes, typed + MOVE_EXT, folder?.id ?? null, { allowDuplicate: true });
	if (!item) return { ok: false, reason: 'Could not save the move' };
	offerUndo({ id: 'camera-moves', text: 'Saved ' + typed + '. Use it from Camera move, under My moves', undo: () => deleteItemsToBin([item.id]) > 0 });
	return { ok: true };
}

/** @param {string} id @param {string} name @returns {{ok: boolean, reason?: string}} */
export function renameMove(id, name) {
	if (!mayEdit()) return { ok: false };
	const item = get(explorerItems).find((/** @type {any} */ it) => it.id === id);
	if (!item) return { ok: false, reason: 'That move is gone' };
	const typed = name.trim();
	const before = item.name;
	if (typed === moveNameOf(before)) return { ok: true };
	const reason = moveNameProblem(typed, movesIn(get(explorerItems)).filter((m) => m.id !== id).map((m) => m.name));
	if (reason) return { ok: false, reason };
	renameItem(id, typed + MOVE_EXT);
	offerUndo({ id: 'camera-moves', text: 'Renamed ' + moveNameOf(before) + ' to ' + typed, undo: () => renameItem(id, before) });
	return { ok: true };
}

/** to Deleted, like every Library file: the toast's Undo and Restore bring it back @param {string} id @param {string} name */
export async function deleteMove(id, name) {
	if (!mayEdit()) return;
	const undoable = get(recycleBinEnabled);
	if (!undoable && !(await showConfirm({ title: 'Delete camera move?', message: name + ' cannot be brought back: the recycle bin is off. Shots made with it stay.', confirmLabel: 'Delete' }))) return;
	if (!deleteItemsToBin([id])) return;
	if (undoable) offerUndo({ id: 'camera-moves', text: 'Deleted ' + name + '. Shots made with it stay', undo: () => restoreDeletedItem(id) });
	else showToast('Deleted ' + name);
}
