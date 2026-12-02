import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects, lockedObjects, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { recordTransformSet } from './history';
import { withWireBatch } from './wireBatch';
import { suspendAnimation, resumeAnimation } from './flowRuntime';
import { dropToSurface } from './snapping';
import { canEditObject } from './objectPermissions';
import { reseatPivot } from './multiTransform';
import { alignDeltas, distributeDeltas, axisIndex, alongTargets, sideOf } from './alignCore';
export { sideOf };

// 47 M2: Align / Distribute / Drop to ground over the SELECTION — the multi-select Inspector's
// Arrange section and the object menu's Transform ▸ rows. Each op is ONE undo entry (a
// `transformSet`, the kind multi-transform already undoes with) and replicates through the
// ordinary `move` path inside one wire batch, so a peer needs nothing new. The arithmetic is
// the `alignCore` leaf; this half measures world boxes, moves objects and records.

/** @typedef {{uuid: string, before: any, after: any}} TransformItem */

const AXIS_NAME = ['X', 'Y', 'Z'];

/** the editable objects named by `uuids` (default: the selection SET), in selection order —
 * an object another peer has locked or a viewer cannot edit is left where it is
 * @param {string[]} [uuids] @returns {any[]} */
export function arrangeTargets(uuids) {
	const group = get(objectsGroup);
	if (!group) return [];
	const locks = /** @type {any[]} */ (get(lockedObjects));
	const ids = uuids ?? /** @type {string[]} */ (get(selectedObjects));
	return ids
		.map((uuid) => group.getObjectByProperty('uuid', uuid))
		.filter((/** @type {any} */ o) => o && canEditObject(o) && !locks.some((lock) => lock[1] === o.uuid));
}

/** @param {any} object */
function poseOf(object) {
	return { pos: object.position.toArray(), rot: object.rotation.toArray(), scale: object.scale.toArray() };
}

/** @param {any} object @returns {{min: number[], max: number[]} | null} */
function worldBox(object) {
	object.updateMatrixWorld(true);
	const box = new THREE.Box3().setFromObject(object);
	return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
}

/**
 * The shared tail of every op: park animated targets at their base, let `plan` measure (after
 * the park, so a mid-swing pose is never what gets aligned) and hand back the mover, move, then
 * record + replicate the whole set as ONE entry.
 * @param {any[]} objects @param {() => (object: any, i: number) => boolean} plan
 * @param {string} what for the toast
 * @param {boolean} [drop] 110-arrange: then rest each one on the surface below it, in the same entry
 * @returns {number} how many objects moved
 */
function commitArrange(objects, plan, what, drop = false) {
	objects.forEach((object) => suspendAnimation(object.uuid));
	/** @type {TransformItem[]} */
	const items = [];
	try {
		const move = plan();
		const group = drop ? get(objectsGroup) : null;
		const befores = objects.map((object) => poseOf(object));
		const moved = objects.map((object, i) => move(object, i));
		// 110-arrange: drop only once EVERY object stands in its new place (one still in a slot another is moving
		// into would catch it), lowest first so a stack settles onto itself
		const dropped = new Set();
		if (group)
			objects
				.map((object) => ({ object, y: worldBox(object)?.min[1] ?? Infinity }))
				.sort((p, q) => p.y - q.y)
				.forEach(({ object }) => {
					if (dropToSurface(object, group)) dropped.add(object);
					object.updateMatrixWorld(true);
				});
		objects.forEach((object, i) => {
			if (moved[i] || dropped.has(object)) items.push({ uuid: object.uuid, before: befores[i], after: poseOf(object) });
		});
	} finally {
		objects.forEach((object) => resumeAnimation(object.uuid)); // the new spot is the new base
	}
	if (!items.length) {
		showToast(`${what}: already in place`);
		return 0;
	}
	recordTransformSet(items);
	/** @type {any} */
	const peer = get(peers);
	if (peer)
		withWireBatch(() => {
			for (const item of items)
				peer.send({ type: 'move', uuid: item.uuid, pos: item.after.pos, rot: item.after.rot, scale: item.after.scale });
		});
	if (get(selectedObjects).length > 1) reseatPivot(); // the gizmo follows the set it just moved
	pokeScene();
	showToast(`${what}: ${items.length} object${items.length === 1 ? '' : 's'} moved`);
	return items.length;
}

/** shift an object's WORLD position by `delta` on `axis` (parent-frame corrected)
 * @param {any} object @param {number} axis @param {number} delta */
function shiftWorld(object, axis, delta) {
	if (Math.abs(delta) < 1e-9) return false;
	const world = object.getWorldPosition(new THREE.Vector3());
	world.setComponent(axis, world.getComponent(axis) + delta);
	object.parent.updateMatrixWorld(true);
	object.position.copy(object.parent.worldToLocal(world));
	object.updateMatrixWorld(true);
	return true;
}

/**
 * Align the selection on one axis.
 * @param {'x'|'y'|'z'} axis @param {'min'|'center'|'max'} edge
 * @param {{to?: 'selection'|'active', uuids?: string[], label?: string, box?: Function, shift?: Function, drop?: boolean}} [opts] `to: 'active'`
 *   lines everything up with the ACTIVE (last picked) object, which stays; default = the selection's bounds.
 *   64-vector-edit: `box(object)` / `shift(object, axis, delta)` measure and move in another frame (a shape's plane)
 * @returns {number} objects moved
 */
export function alignSelection(axis, edge, opts = {}) {
	const objects = arrangeTargets(opts.uuids);
	if (objects.length < 2) {
		showToast('Align: select two or more objects');
		return 0;
	}
	const a = axisIndex(axis);
	const toActive = opts.to === 'active';
	const label = opts.label ?? `Align ${AXIS_NAME[a]} ${edge === 'center' ? 'centre' : edge}${toActive ? ' to active' : ''}`;
	const { box = worldBox, shift = shiftWorld } = opts;
	return commitArrange(
		objects,
		() => {
			const boxes = objects.map((o) => box(o));
			const keep = boxes.map((b) => !!b); // an empty group has no box: it stays put
			const deltas = alignDeltas(/** @type {any} */ (boxes.filter(Boolean)), a, edge, toActive ? keep.filter(Boolean).length - 1 : -1);
			const deltaOf = indexMap(keep, deltas);
			return (object, i) => shift(object, a, deltaOf[i]);
		},
		label,
		!!opts.drop
	);
}

/** spread deltas computed over the boxed subset back onto every object (0 for the unboxed)
 * @param {boolean[]} keep @param {number[]} deltas */
function indexMap(keep, deltas) {
	let k = 0;
	return keep.map((has) => (has ? deltas[k++] : 0));
}

/**
 * Distribute 3+ selected objects on one axis (the two outermost stay).
 * @param {'x'|'y'|'z'} axis @param {'centers'|'gaps'} mode
 * @param {{uuids?: string[], label?: string, box?: Function, shift?: Function, drop?: boolean}} [opts] (box / shift: as alignSelection) @returns {number} objects moved
 */
export function distributeSelection(axis, mode, opts = {}) {
	const objects = arrangeTargets(opts.uuids);
	if (objects.length < 3) {
		showToast('Distribute: select three or more objects');
		return 0;
	}
	const a = axisIndex(axis);
	const { box = worldBox, shift = shiftWorld } = opts;
	return commitArrange(
		objects,
		() => {
			const boxes = objects.map((o) => box(o));
			const keep = boxes.map((b) => !!b);
			const deltaOf = indexMap(keep, distributeDeltas(/** @type {any} */ (boxes.filter(Boolean)), a, mode));
			return (object, i) => shift(object, a, deltaOf[i]);
		},
		opts.label ?? `Distribute ${AXIS_NAME[a]} ${mode === 'gaps' ? 'gaps' : 'centres'}`,
		!!opts.drop
	);
}

/**
 * Drop to ground: each object rests its bounding-box bottom on the nearest surface below it, or
 * on y = 0. Lowest first, so a stack of selected objects settles onto itself instead of every
 * piece passing through the one under it.
 * @param {{uuids?: string[]}} [opts] @returns {number} objects moved
 */
export function dropSelection(opts = {}) {
	const group = get(objectsGroup);
	const objects = arrangeTargets(opts.uuids);
	if (!objects.length || !group) {
		showToast('Drop to ground: nothing selected');
		return 0;
	}
	const order = objects
		.map((object) => ({ object, y: worldBox(object)?.min[1] ?? Infinity }))
		.sort((p, q) => p.y - q.y)
		.map((p) => p.object);
	return commitArrange(
		order,
		() => (object) => {
			const moved = dropToSurface(object, group);
			object.updateMatrixWorld(true); // the next one down-casts onto THIS pose, not the old
			return moved;
		},
		'Drop to ground'
	);
}

/** a unit [x, z] from a world vector, or null when it points (nearly) straight up or down @param {any} v */
function flat(v) {
	const len = Math.hypot(v.x, v.z);
	return len < 1e-6 ? null : [v.x / len, v.z / len];
}

/**
 * 110-arrange: an object as a LINE on the ground — its longer horizontal side (a wall's length), measured
 * in its own turned frame with its size (so a wall turned 30 degrees gives a line turned 30 degrees).
 * Its front is the side its own +Z faces (+X for one that is longer in Z).
 * @param {any} object @returns {{c: number[], d: number[], n: number[], half: number, face: number} | null}
 */
export function lineOfObject(object) {
	object.updateMatrixWorld(true);
	const pos = new THREE.Vector3();
	const quat = new THREE.Quaternion();
	object.matrixWorld.decompose(pos, quat, new THREE.Vector3());
	const inv = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)).invert();
	const box = new THREE.Box3();
	const m = new THREE.Matrix4();
	object.traverse((/** @type {any} */ node) => {
		const g = node.geometry;
		if (!g?.attributes?.position) return;
		if (!g.boundingBox) g.computeBoundingBox();
		box.union(g.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inv, node.matrixWorld)));
	});
	if (box.isEmpty()) return null;
	const ax = flat(new THREE.Vector3(1, 0, 0).applyQuaternion(quat));
	const az = flat(new THREE.Vector3(0, 0, 1).applyQuaternion(quat));
	const size = box.getSize(new THREE.Vector3());
	const longX = size.x >= size.z;
	const d = longX ? ax : az;
	const other = longX ? az : ax;
	if (!d) return null;
	// the normal is square to the line on the ground, signed like the object's own other axis
	let n = [d[1], -d[0]];
	if (other && n[0] * other[0] + n[1] * other[1] < 0) n = [-n[0], -n[1]];
	const centre = box.getCenter(new THREE.Vector3()).applyQuaternion(quat).add(pos);
	return { c: [centre.x, centre.z], d, n, half: (longX ? size.x : size.z) / 2, face: (longX ? size.z : size.x) / 2 };
}

/** a line from two points [x, z] or [x, y, z] (front = the left hand walking from -> to)
 * @param {number[]} from @param {number[]} to */
export function lineOfPoints(from, to) {
	const a = from.length === 3 ? [from[0], from[2]] : from;
	const b = to.length === 3 ? [to[0], to[2]] : to;
	const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
	if (len < 1e-6) return null;
	const d = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
	return { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d, n: [d[1], -d[0]], half: len / 2, face: 0 };
}

/**
 * 110-arrange: line objects up ALONG a line (a wall, or from -> to) on a side of it, spaced, and
 * optionally dropped to the ground — ONE undo entry, the ordinary `move` on the wire.
 * @param {{line: {c: number[], d: number[], n: number[], half: number, face: number}, side: number | 'auto',
 *   gap: number, spread: 'even'|'keep'|number, drop?: boolean, uuids: string[]}} spec
 * @returns {{moved: number, side: number, ts: number[], us: number[], uuids: string[]}}
 */
export function alongSelection(spec) {
	const objects = arrangeTargets(spec.uuids);
	/** @type {{side: number, ts: number[], us: number[]}} */
	const out = { side: 0, ts: [], us: [] };
	if (!objects.length) return { moved: 0, ...out, uuids: [] };
	const moved = commitArrange(
		objects,
		() => {
			const { line } = spec;
			const items = objects.map((o) => {
				const b = worldBox(o);
				if (!b) {
					const w = o.getWorldPosition(new THREE.Vector3());
					return { c: [w.x, w.z], ext: 0 };
				}
				// half the box across the line: the box's corners read on the normal
				const half = (Math.abs(line.n[0]) * (b.max[0] - b.min[0]) + Math.abs(line.n[1]) * (b.max[2] - b.min[2])) / 2;
				return { c: [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2], ext: half };
			});
			let side = spec.side;
			if (side === 'auto') {
				// the side the objects stand on now (their middle); a plain line puts them ON it
				const mid = items.reduce((acc, it) => [acc[0] + it.c[0] / items.length, acc[1] + it.c[1] / items.length], [0, 0]);
				side = line.face > 0 ? sideOf(line, mid) || 1 : 0;
			}
			const plan = alongTargets(line, items, /** @type {number} */ (side), spec.gap, spec.spread);
			Object.assign(out, { side, ts: plan.ts, us: plan.us });
			return (object, i) => {
				const dx = shiftWorld(object, 0, plan.targets[i][0] - items[i].c[0]);
				const dz = shiftWorld(object, 2, plan.targets[i][1] - items[i].c[1]);
				return dx || dz;
			};
		},
		'Arrange along',
		!!spec.drop
	);
	return { moved, ...out, uuids: objects.map((o) => o.uuid) };
}
