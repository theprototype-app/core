// CAMERA MOVE, the Timeline's one-press shot: a camera of its own, its move as keys, and a shot at the playhead of
// the open sequence (or a new one). A lazy module: only CameraMoveDialog.svelte loads it. The geometry is
// cameraMoves.js (the shot lists use the same), the tracks are built by the tool's own trackFromSpec.
// A person's own saved move (cameraMoveFile.js) becomes a shot the same way: `addSavedMove`.
//
// Nothing here is a new kind of data: a camera object, two property tracks and a camera item, written by the setters
// the editor uses, in one history batch (one undo step) and with the messages those setters already send.
// EACH MOVE HAS ITS OWN CAMERA, so two moves that overlap, or one deleted later, never pull on each other's keys.

import { get } from 'svelte/store';
import * as THREE from 'three';
import { objectsGroup, globalCamera } from '../stores/sceneStore';
import { showToast } from '../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, recordObjectPresence } from './history';
import { selectionUuids } from './objectActions';
import { createGeometry, sendCreated } from './geometries.svelte.js';
import { isViewer, warnViewerReadOnly } from './objectPermissions';
import { sequences, activeSequence, sequenceSelection, createSequence, editSequence } from './sequences';
import { normalizeItem, normalizeTrack, uniqueName } from './sequenceCore';
import { loadSequenceSync } from './sequenceBoot';
import { sampleCurve } from './curveCore.js';
import { getProp } from './propTracks';
import { trackFromSpec, eulerDegToQuat } from './ai/timelineCore.js';
import { setConstraintsFor } from './rig/constraintEdit.js';
import { moveKeys, followKeys, startPosition, lookAtDeg } from './cameraMoves.js';
import { moveFrame, placeMove } from './cameraMoveFile.js';

const NAMES = /** @type {Record<string, string>} */ ({ 'push in': 'Push in', orbit: 'Orbit', 'pull out': 'Pull back', 'rise up': 'Rise up', follow: 'Follow' });

const isCamera = (/** @type {any} */ o) => !!o?.userData?.camera;

/** what the move frames: the selected objects (a camera is never its own subject), else everything */
export function moveSubjects() {
	const group = /** @type {any} */ (get(objectsGroup));
	const picked = selectionUuids().map((uuid) => group?.getObjectByProperty('uuid', uuid)).filter((o) => o && !isCamera(o));
	return { picked, objects: picked.length ? picked : [...(group?.children ?? [])].filter((o) => o.visible && !isCamera(o)) };
}

/** the one position track that moves `object` in this sequence (its own or a parent's), and how its values reach the world
 * @param {any} seq @param {any} object */
function motionOf(seq, object) {
	/** @type {any[]} */
	const hits = [];
	const root = get(objectsGroup);
	for (let o = object; o && o !== root; o = o.parent) {
		for (const track of seq?.tracks ?? []) if (track.kind === 'prop' && !track.muted && track.target === o.uuid && /^position/.test(track.path) && track.keys?.length > 1) hits.push({ track, o });
	}
	if (hits.length !== 1 || hits[0].track.path !== 'position') return null;
	const { track, o } = hits[0];
	const axes = new THREE.Matrix3().setFromMatrix4(o.parent.matrixWorld);
	return { track, now: getProp(o, 'position'), turn: (/** @type {number[]} */ d) => new THREE.Vector3().fromArray(d).applyMatrix3(axes).toArray() };
}

/**
 * Where these objects are and how big, at `t` of a sequence. The Timeline may show another moment (or none): when a
 * track moves `lead`, its place is the one it has then.
 * @param {any[]} objects @param {any} lead the object whose motion counts, or null @param {any} seq @param {number} t
 */
export function subjectAt(objects, lead, seq, t) {
	const box = new THREE.Box3();
	for (const obj of objects) box.expandByObject(obj);
	const empty = box.isEmpty();
	if (empty) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
	const center = box.getCenter(new THREE.Vector3()).toArray();
	const size = box.getSize(new THREE.Vector3());
	const motion = lead ? motionOf(seq, lead) : null;
	const v0 = motion && sampleCurve('vec3', motion.track.keys, t);
	if (motion) motion.turn(v0.map((/** @type {number} */ v, /** @type {number} */ i) => v - motion.now[i])).forEach((v, i) => (center[i] += v));
	return { center, radius: size.length() / 2, size: size.toArray(), empty, motion, v0 };
}

/** what a new move is made for: the open sequence, the shot's time, its subject and where the person looks from
 * @param {{t: number, duration: number}} o */
async function stage(o) {
	if (isViewer()) {
		warnViewerReadOnly('View-only. Ask an editor to add a camera move.');
		return null;
	}
	// the undo step below takes the sequence's entry too, so its history hook must be there first
	await loadSequenceSync();
	/** @type {any} */ (get(objectsGroup)).updateMatrixWorld(true);
	const { picked, objects } = moveSubjects();
	const active = get(activeSequence);
	const seq = active ? get(sequences)[active] : null;
	const t0 = seq ? Math.max(0, o.t) : 0;
	const t1 = Math.round((t0 + o.duration) * 1e4) / 1e4;
	const eye = /** @type {any} */ (get(globalCamera))?.position?.toArray() ?? [1, 1, 1];
	return { picked, seq, t0, t1, eye, subject: subjectAt(objects, picked[0] ?? null, seq, t0) };
}

/**
 * A new camera, its tracks and its shot, in one undo step.
 * @param {{seq: any, t0: number, t1: number, duration: number, label: string, position: number[], quaternion: number[],
 *   lens?: Record<string, number>, tracks: (cam: any) => any[]}} o
 * @returns {{sequence: string, item: string, end: number} | null}
 */
function makeShot(o) {
	const { seq, t0, t1 } = o;
	const group = /** @type {any} */ (get(objectsGroup));
	const uuid = crypto.randomUUID();
	/** @type {{sequence: string, item: string, end: number} | null} */
	let out = null;
	beginHistoryBatch();
	try {
		createGeometry('/create Camera', uuid);
		const cam = group.getObjectByProperty('uuid', uuid);
		if (!cam) {
			showToast('Could not make the camera');
			return null;
		}
		cam.name = uniqueName(group.children.map((/** @type {any} */ c) => String(c.name)), o.label + ' camera');
		cam.position.fromArray(o.position);
		cam.quaternion.fromArray(o.quaternion);
		if (o.lens) cam.userData.camera = { ...cam.userData.camera, ...o.lens };
		cam.updateMatrixWorld(true);
		recordObjectPresence('create', cam);
		sendCreated(uuid);
		const tracks = o.tracks(cam);
		const item = normalizeItem('camera', { t: t0, dur: o.duration, camera: uuid });
		if (seq) {
			editSequence(seq.id, (s) => {
				// a shot list's own tracks are replaced when it is applied again: never put a person's shot there
				const lane = s.tracks.find((/** @type {any} */ tr) => tr.kind === 'camera' && !tr.muted && !tr.story);
				if (lane) lane.items = [...lane.items, item];
				else s.tracks.unshift(normalizeTrack({ kind: 'camera', name: 'Camera', items: [item] }));
				return { ...s, tracks: [...s.tracks, ...tracks], duration: Math.max(s.duration, t1) };
			});
			out = { sequence: seq.id, item: item.id, end: t1 };
		} else {
			const id = createSequence(undefined, { duration: t1, tracks: [normalizeTrack({ kind: 'camera', name: 'Camera', items: [item] }), ...tracks] });
			out = { sequence: id, item: item.id, end: t1 };
		}
	} finally {
		endHistoryBatch('Camera move');
	}
	sequenceSelection.set([out.item]);
	showToast(o.label + ' added. Play the Timeline to see it');
	return out;
}

/**
 * Make the move at `t` of the open sequence.
 * @param {{move: string, duration: number, ease: string, angle?: number, t: number}} o
 * @returns {Promise<{sequence: string, item: string, end: number} | null>}
 */
export async function addCameraMove(o) {
	const s = await stage(o);
	if (!s) return null;
	const { picked, t0, t1 } = s;
	const { center, radius, motion, v0 } = s.subject;
	if (o.move === 'follow' && !picked.length) {
		showToast('Select an object to follow');
		return null;
	}
	const from = startPosition({ center, radius }, s.eye.map((/** @type {number} */ v, /** @type {number} */ i) => v - center[i]), o.move);
	const keys = moveKeys(o.move, { from, center, t0, t1, ease: o.ease, angle: o.angle, floor: Math.min(from[1], center[1] - radius + 0.15) });
	return makeShot({
		...s,
		duration: o.duration,
		label: NAMES[o.move] ?? 'Move',
		position: from,
		quaternion: eulerDegToQuat(lookAtDeg(from, center)),
		tracks: (cam) => {
			if (o.move === 'follow' && !motion) {
				// moved by something the sequence does not hold (physics, a clip, a node, a person): the camera is tied to it
				const at = picked[0].getWorldPosition(new THREE.Vector3());
				const offset = [from[0] - at.x, from[1] - at.y, from[2] - at.z, 0, 0, 0, 1, 1, 1, 1];
				setConstraintsFor(cam.uuid, [{ id: 'follow', kind: 'copy', target: { uuid: picked[0].uuid }, position: [true, true, true], rotation: false, scale: false, world: true, offset }]);
				return [];
			}
			const ctx = { object: () => ({ uuid: cam.uuid, name: cam.name, camera: true }), value: (/** @type {string} */ _u, /** @type {string} */ path) => getProp(cam, path) };
			const position = trackFromSpec({ kind: 'property', object: cam.uuid, path: 'position', name: cam.name + ' position', keys: o.move === 'follow' ? [{ t: t0, v: from }] : keys.position }, ctx, 'move');
			// the subject's whole curve, not only this shot's part: a cut curve would bend differently
			if (o.move === 'follow' && motion) position.keys = followKeys(motion.track.keys, v0, from, motion.turn).map(({ id, ...k }) => ({ ...k, h: 'free' }));
			return [position, trackFromSpec({ kind: 'property', object: cam.uuid, path: 'rotation', name: cam.name + ' turn', keys: keys.rotation }, ctx, 'move')];
		}
	});
}

/**
 * Make a saved move at `t` of the open sequence, round what is selected, from the side seen now.
 * @param {{name: string, move: import('./cameraMoveFile.js').CameraMove, duration: number, t: number}} o
 * @returns {Promise<{sequence: string, item: string, end: number} | null>}
 */
export async function addSavedMove(o) {
	const s = await stage(o);
	if (!s) return null;
	const facing = /** @type {any} */ (get(globalCamera))?.getWorldDirection?.(new THREE.Vector3()).toArray();
	const keys = placeMove(o.move, moveFrame(s.subject, s.eye, facing), s.t0, s.t1);
	/** @type {Record<string, number>} */
	const lens = {};
	for (const k of /** @type {const} */ (['fov', 'roll'])) {
		const v = keys[k];
		if (v !== undefined) lens[k] = Array.isArray(v) ? v[0].v : v;
	}
	return makeShot({
		...s,
		duration: o.duration,
		label: o.name,
		position: keys.position[0].v,
		quaternion: keys.quaternion[0].v,
		lens,
		tracks: (cam) => {
			const track = (/** @type {string} */ path, /** @type {string} */ type, /** @type {string} */ what, /** @type {any[]} */ list) => normalizeTrack({ kind: 'prop', name: cam.name + ' ' + what, target: cam.uuid, path, type, keys: list });
			return [
				track('position', 'vec3', 'position', keys.position),
				track('quaternion', 'quat', 'turn', keys.quaternion),
				...(Array.isArray(keys.fov) ? [track('camera.fov', 'number', 'field of view', keys.fov)] : []),
				...(Array.isArray(keys.roll) ? [track('camera.roll', 'number', 'roll', keys.roll)] : [])
			];
		}
	});
}
