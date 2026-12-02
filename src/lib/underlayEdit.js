// 81 X4: THE MATHS OF EDITING A REFERENCE IMAGE — pure functions of a row (THREE only, no stores),
// so every rule here is unit-tested with no scene and the window, the gizmo and the layer cannot
// disagree about it. A row's frame: the plane's centre is `position`, its local +X is the image's
// right edge, +Y the image's top edge and +Z the side it faces (three's PlaneGeometry), all in the
// underlay root's frame (the world rig).
import * as THREE from 'three';
import { cropOf, underlayHeight } from './underlays';

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _e = new THREE.Euler();
const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;

/**
 * What part of the texture the plane shows, as three's `offset` / `repeat` (uv' = offset + uv *
 * repeat). A flip is a NEGATIVE repeat starting from the far edge of the same window, so crop and
 * flip compose. Textures load with flipY, so v = 0 is the image's BOTTOM: the top inset `t` ends
 * the window at 1 - t and the bottom inset `b` starts it at b.
 * @param {{crop?: number[], flipX?: boolean, flipY?: boolean}} u
 * @returns {{offset: [number, number], repeat: [number, number]}}
 */
export function textureWindow(u) {
	const [l, t, r, b] = cropOf(u);
	const w = 1 - l - r;
	const h = 1 - t - b;
	return {
		offset: [u.flipX ? 1 - r : l, u.flipY ? 1 - t : b],
		repeat: [u.flipX ? -w : w, u.flipY ? -h : h]
	};
}

/**
 * A new crop that leaves the picture where it lies in the world: the full image keeps its size
 * (`width` is the VISIBLE width, so it changes with the window) and the plane's centre moves to
 * the new window's centre, in the image's own frame — mirrored when the row is flipped.
 * @param {any} u the row @param {number[]} crop [l, t, r, b]
 * @returns {{crop: number[], width: number, position: number[]}}
 */
export function cropPatch(u, crop) {
	const [l, t, r, b] = cropOf(u);
	const fullW = u.width / (1 - l - r);
	const fullH = underlayHeight(u) / (1 - t - b);
	const [l2, t2, r2, b2] = crop;
	// window centres as fractions of the image, x rightwards and y DOWNWARDS (the image's rows)
	const cx = (l + 1 - r) / 2;
	const cy = (t + 1 - b) / 2;
	const cx2 = (l2 + 1 - r2) / 2;
	const cy2 = (t2 + 1 - b2) / 2;
	const dx = (cx2 - cx) * fullW * (u.flipX ? -1 : 1);
	const dy = -(cy2 - cy) * fullH * (u.flipY ? -1 : 1);
	_v.set(dx, dy, 0).applyQuaternion(_q.fromArray(u.quaternion));
	return {
		crop: [l2, t2, r2, b2],
		width: fullW * (1 - l2 - r2),
		position: [r6(u.position[0] + _v.x), r6(u.position[1] + _v.y), r6(u.position[2] + _v.z)]
	};
}

/**
 * The heading (radians about +Y, three's convention: 0 looks down -Z) a plane is turned to — the
 * way its TOP points when it lies flat, the way it faces AWAY from its front when it stands. Both
 * of `underlayPoseFromView`'s poses for one heading answer that heading.
 * @param {number[]} quaternion
 */
export function headingOfPlane(quaternion) {
	_q.fromArray(quaternion);
	const up = new THREE.Vector3(0, 1, 0).applyQuaternion(_q);
	let x = up.x;
	let z = up.z;
	if (Math.hypot(x, z) < 0.5) {
		// standing (or nearly): its top points up, so read the heading off its back
		const front = new THREE.Vector3(0, 0, 1).applyQuaternion(_q);
		x = -front.x;
		z = -front.z;
	}
	return Math.atan2(-x, -z);
}

/** Lay flat: face up, its top turned to the heading it had. @param {number[]} quaternion */
export function layFlatQuaternion(quaternion) {
	return _q.setFromEuler(_e.set(-Math.PI / 2, headingOfPlane(quaternion), 0, 'YXZ')).toArray().map(r6);
}

/** Stand up: upright, facing back along the heading it had. @param {number[]} quaternion */
export function standUpQuaternion(quaternion) {
	return _q.setFromEuler(_e.set(0, headingOfPlane(quaternion), 0, 'YXZ')).toArray().map(r6);
}

/** A quaternion as the X / Y / Z rotation in whole-ish degrees (XYZ order, the Inspector's). @param {number[]} quaternion */
export function rotationDegrees(quaternion) {
	_e.setFromQuaternion(_q.fromArray(quaternion), 'XYZ');
	return [_e.x, _e.y, _e.z].map((a) => Math.round(THREE.MathUtils.radToDeg(a) * 100) / 100 || 0);
}

/** @param {number[]} degrees X / Y / Z, XYZ order */
export function quaternionFromDegrees(degrees) {
	const [x, y, z] = degrees.map((d) => THREE.MathUtils.degToRad(Number(d) || 0));
	return _q.setFromEuler(_e.set(x, y, z, 'XYZ')).toArray().map(r6);
}

/**
 * Where a ray meets the plane of a row (front or back, the image is double-sided), in the root's
 * frame; null when it runs parallel or the plane is behind it.
 * @param {{position: number[], quaternion: number[]}} u
 * @param {{origin: {x: number, y: number, z: number}, direction: {x: number, y: number, z: number}}} ray
 * @returns {[number, number, number] | null}
 */
export function planeHit(u, ray) {
	const n = new THREE.Vector3(0, 0, 1).applyQuaternion(_q.fromArray(u.quaternion));
	const o = new THREE.Vector3(ray.origin.x, ray.origin.y, ray.origin.z);
	const d = new THREE.Vector3(ray.direction.x, ray.direction.y, ray.direction.z);
	const denom = n.dot(d);
	if (Math.abs(denom) < 1e-9) return null;
	const s = n.dot(new THREE.Vector3().fromArray(u.position).sub(o)) / denom;
	if (!(s >= 0)) return null;
	const p = o.addScaledVector(d, s);
	return [p.x, p.y, p.z];
}

/**
 * CALIBRATE SCALE BY TWO POINTS: the two picked points are `metres` apart in the real thing, so
 * the picture is scaled by real / measured ABOUT THE FIRST POINT — the spot you picked first stays
 * under your cursor and the second one lands at the true distance from it.
 * @param {{position: number[], width: number}} u @param {number[]} a @param {number[]} b @param {number} metres
 * @returns {{width: number, position: number[]} | null} null when the points coincide or the length is not positive
 */
export function calibratePatch(u, a, b, metres) {
	const measured = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
	const real = Number(metres);
	if (!(measured > 1e-6) || !(real > 0) || !Number.isFinite(real)) return null;
	const k = real / measured;
	return {
		width: u.width * k,
		position: [0, 1, 2].map((i) => r6(a[i] + (u.position[i] - a[i]) * k))
	};
}

/**
 * 81 X4 follow-up: what the row's Reset puts back — every field the window types, drags or toggles
 * into the picture's look and place (lock, show and share are one-click switches of their own).
 * A full patch: a field at its default is written as the default, so updateUnderlay drops it.
 * @param {any} u
 */
export function editSnapshot(u) {
	return {
		mode: u.mode === 'view' ? 'view' : 'ground',
		position: [...u.position],
		quaternion: [...u.quaternion],
		width: u.width,
		opacity: u.opacity,
		flipX: u.flipX === true,
		flipY: u.flipY === true,
		gray: u.gray === true,
		crop: [...cropOf(u)]
	};
}

/** does the row still look and lie as the snapshot says? @param {any} u @param {any} snap */
export function matchesSnapshot(u, snap) {
	return !!u && !!snap && JSON.stringify(editSnapshot(u)) === JSON.stringify(snap);
}
