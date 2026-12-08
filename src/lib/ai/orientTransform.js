// THE GIZMO'S FRAMES FOR AN APP (lane mac-gizmo-orientations; AI line, tier Free: scene editing).
// A person turns the gizmo's handles to World / Local / a Face and drags; an app needs no gizmo, it needs
// the same frames. update_objects takes `move`, `turn` and `resize` (relative, like a drag) with an
// `orientation`: "world" (default) | "local" | {face: {object, normal, point}}, and edit_mesh's vertex
// `move` takes the same word for its offset. The frames come from the one module the gizmo uses
// (gizmo/gizmoOrientation.js, gizmo/gizmoFrames.js), so "the +X face of the table" is the same frame
// whether a person clicked it or an app named it.
//
// The resize rule is the gizmo's (claude:9, 1 Dec 2026): an object's transform cannot hold a skew, so a
// per-axis resize is taken only when the frame's axes are the object's own; otherwise it is REFUSED with
// the sentence the Inspector shows, never moved onto the nearest own axis. An even resize always works.
import * as THREE from 'three';
import { noObject } from './objectRef.js';
import { faceFrameFromHit, framesAligned, SCALE_NEEDS_DEFORM } from '../gizmo/gizmoOrientation.js';
import { frameFromNormal } from '../gizmo/gizmoFrames.js';

/** @type {Record<string, number[]>} */
const WORDS = { up: [0, 1, 0], down: [0, -1, 0], right: [1, 0, 0], left: [-1, 0, 0], front: [0, 0, 1], back: [0, 0, -1] };
const FACE_ANGLE = Math.cos((30 * Math.PI) / 180);

/** @param {any} v @returns {number[] | null} three finite numbers */
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? v : null);

/** the mesh a uuid names: itself, or the first mesh inside it (an imported model is a group) @param {any} object */
function meshOf(object) {
	if (object?.isMesh && object.geometry?.attributes?.position) return object;
	/** @type {any} */
	let found = null;
	object?.traverse?.((/** @type {any} */ n) => {
		if (!found && n.isMesh && n.geometry?.attributes?.position) found = n;
	});
	return found;
}

/**
 * The triangle of a mesh that {normal, point} names, as the ray hit the gizmo's face pick would give:
 * the triangles facing within 30 degrees of `normal` (the mesh's own space), then the one nearest `point`
 * when given, else the best-facing one (the larger on a tie, then the lower index).
 * @param {any} mesh @param {number[]} normal @param {number[] | null} point
 * @returns {any} a hit {object, face, faceIndex}, or null
 */
export function faceHitOf(mesh, normal, point) {
	const pos = mesh.geometry.attributes.position;
	const index = mesh.geometry.index;
	const count = (index ? index.count : pos.count) / 3;
	const want = new THREE.Vector3(normal[0], normal[1], normal[2]);
	if (want.lengthSq() < 1e-12) return null;
	want.normalize();
	const near = point ? new THREE.Vector3(point[0], point[1], point[2]) : null;
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();
	const n = new THREE.Vector3();
	const mid = new THREE.Vector3();
	let best = null;
	let bestKey = -Infinity;
	let bestArea = 0;
	for (let t = 0; t < count; t++) {
		const ia = index ? index.getX(t * 3) : t * 3;
		const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
		const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
		a.fromBufferAttribute(pos, ia);
		b.fromBufferAttribute(pos, ib);
		c.fromBufferAttribute(pos, ic);
		n.crossVectors(b.clone().sub(a), c.clone().sub(a));
		const area = n.length() / 2;
		if (area < 1e-12) continue;
		n.normalize();
		const facing = n.dot(want);
		if (facing < FACE_ANGLE) continue;
		// nearest the point when one is given; else the best-facing, the larger on a tie
		const key = near ? -mid.copy(a).add(b).add(c).multiplyScalar(1 / 3).distanceToSquared(near) : facing;
		if (key > bestKey + 1e-9 || (Math.abs(key - bestKey) <= 1e-9 && area > bestArea + 1e-12)) {
			bestKey = key;
			bestArea = area;
			best = { object: mesh, face: { a: ia, b: ib, c: ic, normal: n.clone() }, faceIndex: t };
		}
	}
	return best;
}

/**
 * An orientation as a WORLD quaternion.
 * @param {any} value undefined | "world" | "local" | {face: {object?, normal, point?}}
 * @param {any} object the object being transformed (Local's frame, and a face's default owner)
 * @param {(uuid: string) => any} objectOf
 * @returns {{quat: any} | {error: string}}
 */
export function orientationOf(value, object, objectOf) {
	if (value === undefined || value === null || value === 'world') return { quat: new THREE.Quaternion() };
	if (value === 'local') {
		object.updateWorldMatrix(true, false);
		return { quat: object.getWorldQuaternion(new THREE.Quaternion()) };
	}
	const face = value && typeof value === 'object' ? value.face : null;
	if (!face || typeof face !== 'object') return { error: 'orientation: "world", "local" or {face: {object: uuid, normal: [x,y,z] or up|down|left|right|front|back, point: [x,y,z]}}' };
	const owner = face.object === undefined ? object : objectOf(String(face.object));
	if (!owner) return { error: 'orientation.face.object: ' + noObject(null, '') };
	const mesh = meshOf(owner);
	if (!mesh) return { error: 'orientation.face.object: that object has no mesh to take a face from' };
	const normal = typeof face.normal === 'string' ? WORDS[face.normal.toLowerCase()] : vec3(face.normal);
	if (!normal) return { error: 'orientation.face.normal: a direction in that object\'s own space, [x,y,z] or up|down|left|right|front|back' };
	const point = face.point === undefined ? null : vec3(face.point);
	if (face.point !== undefined && !point) return { error: 'orientation.face.point: [x,y,z] in that object\'s own space' };
	mesh.updateWorldMatrix(true, false);
	const hit = faceHitOf(mesh, normal, point);
	if (!hit) return { error: 'orientation.face: no face of that object faces within 30 degrees of that normal' };
	const frame = faceFrameFromHit(hit);
	if (!frame) return { error: 'orientation.face: that face has no frame (a degenerate triangle)' };
	return { quat: frame.world };
}

/** does a spec ask for a relative transform? @param {any} spec */
export const hasOriented = (spec) => spec?.move !== undefined || spec?.turn !== undefined || spec?.resize !== undefined;

/**
 * Apply `move` / `turn` / `resize` in the spec's orientation onto the object's own position, quaternion
 * and scale (the caller records, sends and re-anchors about a pivot as for any transform). All or
 * nothing: a wrong field changes nothing and comes back as an error.
 * @param {any} object @param {any} spec @param {(uuid: string) => any} objectOf
 * @returns {string[]} errors (empty = applied)
 */
export function applyOriented(object, spec, objectOf) {
	/** @type {string[]} */
	const errors = [];
	const move = spec.move === undefined ? null : vec3(spec.move);
	const turn = spec.turn === undefined ? null : vec3(spec.turn);
	const even = typeof spec.resize === 'number' && Number.isFinite(spec.resize) && spec.resize > 0 ? spec.resize : null;
	const perAxis = spec.resize === undefined || even !== null ? null : vec3(spec.resize);
	if (spec.move !== undefined && !move) errors.push('move: [x,y,z] metres along the orientation\'s axes');
	if (spec.turn !== undefined && !turn) errors.push('turn: [x,y,z] radians about the orientation\'s axes');
	if (spec.resize !== undefined && even === null && (!perAxis || perAxis.some((f) => !(f > 0)))) errors.push('resize: a factor above 0, or [x,y,z] factors along the orientation\'s axes');
	const frame = orientationOf(spec.orientation, object, objectOf);
	if ('error' in frame) errors.push(frame.error);
	if (errors.length || 'error' in frame) return errors;
	const Q = frame.quat;
	object.updateWorldMatrix(true, false);
	const worldQuat = object.getWorldQuaternion(new THREE.Quaternion());
	// a per-axis resize: only on the object's own axes (each frame axis lies along one of them)
	/** @type {number[] | null} */
	let factors = null;
	if (perAxis) {
		const uneven = Math.abs(perAxis[0] - perAxis[1]) > 1e-9 || Math.abs(perAxis[1] - perAxis[2]) > 1e-9;
		if (!uneven) factors = [perAxis[0], perAxis[0], perAxis[0]];
		else if (!framesAligned(Q, worldQuat)) return [SCALE_NEEDS_DEFORM + ': resize [x,y,z] works when the orientation\'s axes are the object\'s own (orientation "local", or a face of the object itself); a single number resizes it evenly in any orientation'];
		else {
			factors = [1, 1, 1];
			const own = [0, 1, 2].map((i) => new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(worldQuat));
			for (let i = 0; i < 3; i++) {
				const axis = new THREE.Vector3(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0).applyQuaternion(Q);
				let along = 0;
				for (let j = 1; j < 3; j++) if (Math.abs(axis.dot(own[j])) > Math.abs(axis.dot(own[along]))) along = j;
				factors[along] = perAxis[i];
			}
		}
	}
	const parent = object.parent;
	parent?.updateWorldMatrix(true, false);
	if (turn) {
		const local = new THREE.Quaternion().setFromEuler(new THREE.Euler(turn[0], turn[1], turn[2], 'XYZ'));
		// the turn in the world: Q * turn * Q^-1, in front of the object's own world rotation
		const world = Q.clone().multiply(local).multiply(Q.clone().invert()).multiply(worldQuat);
		const parentQuat = parent ? parent.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
		object.quaternion.copy(parentQuat.invert().multiply(world)).normalize();
	}
	if (even !== null) object.scale.multiplyScalar(even);
	else if (factors) object.scale.set(object.scale.x * factors[0], object.scale.y * factors[1], object.scale.z * factors[2]);
	if (move) {
		const offset = new THREE.Vector3(move[0], move[1], move[2]).applyQuaternion(Q);
		// a world displacement in the parent's space (its rotation and scale, never its position)
		if (parent) offset.applyMatrix3(new THREE.Matrix3().setFromMatrix4(parent.matrixWorld).invert());
		object.position.add(offset);
	}
	return errors;
}

/**
 * edit_mesh's vertex `move`: the offset, given in an orientation, as an OBJECT-LOCAL displacement.
 * "local" (default) = the object's own axes, "world", "normal" = the pick's own frame (Z = the mean normal
 * around the picked vertices, X / Y the object's axes laid into that plane: Edit Mesh's Local), or a face.
 * @param {number[]} offset @param {any} orientation @param {any} object
 * @param {(uuid: string) => any} objectOf @param {any} pickNormal the pick's mean normal, object-local, or null
 * @returns {{offset: number[]} | {error: string}}
 */
export function meshOffsetLocal(offset, orientation, object, objectOf, pickNormal) {
	if (orientation === undefined || orientation === null || orientation === 'local') return { offset };
	const v = new THREE.Vector3(offset[0], offset[1], offset[2]);
	if (orientation === 'normal') {
		if (!pickNormal) return { error: 'move: orientation "normal" needs a pick whose normals do not cancel (pick fewer vertices, or use "local")' };
		const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
		v.applyQuaternion(frameFromNormal(pickNormal, axes));
		return { offset: v.toArray() };
	}
	const frame = orientationOf(orientation, object, objectOf);
	if ('error' in frame) return { error: 'move: ' + frame.error.replace(/^orientation: /, 'orientation ') + ' (or "normal")' };
	object.updateWorldMatrix(true, false);
	v.applyQuaternion(frame.quat).applyMatrix3(new THREE.Matrix3().setFromMatrix4(object.matrixWorld).invert());
	return { offset: v.toArray() };
}
