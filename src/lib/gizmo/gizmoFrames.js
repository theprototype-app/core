// THE GIZMO'S FRAMES: the maths that turns "this face / edge / vertex" into the axes the handles draw on.
// PURE (three only, no stores, no session): Edit Mesh's three element modes and the object-mode
// orientation control (gizmoOrientation.js) all build their frame here, so "Local on a face" means one
// thing wherever it is asked.
//
// THE RULE
//   face      Z = the pick's normal. X / Y lie in the face: start from the OWNER'S axis least aligned with
//             the normal (so the frame turns with the object, never with the world or the camera), then
//             turn about the normal by the smallest angle that lines X or Y up with the pick's longest
//             border edge (so it turns with the face too).
//   edge      X = along the edge. Z = the mean normal of the faces that share it, squared up against X.
//   vertex    Z = the mean normal around the pick; X / Y = the owner's axes laid into that plane (the face
//             rule with no edge to line up with). Normals that cancel = the owner's own frame.
//   world     the identity: the caller seats its gizmo object unturned (three draws Resize handles in the
//             gizmo object's own frame whatever `space` says, so a flag alone is not enough).
import * as THREE from 'three';

const EPS = 1e-6;
const QUARTER = Math.PI / 2;

/** an object's own X / Y / Z as unit directions in the world @param {any} object */
export function objectAxesWorld(object) {
	object.updateWorldMatrix(true, false);
	const e = object.matrixWorld.elements;
	const axes = [new THREE.Vector3(e[0], e[1], e[2]), new THREE.Vector3(e[4], e[5], e[6]), new THREE.Vector3(e[8], e[9], e[10])];
	const fallback = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
	return axes.map((a, i) => (a.lengthSq() > 1e-18 ? a.normalize() : fallback[i]));
}

/** an object-local NORMAL in the world (the normal matrix: right under a stretched object too) @param {any} normal @param {any} object */
export function normalToWorld(normal, object) {
	object.updateWorldMatrix(true, false);
	const out = normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(object.matrixWorld));
	return out.lengthSq() > 1e-18 ? out.normalize() : normal.clone().transformDirection(object.matrixWorld);
}

/** an object-local DIRECTION (an edge) in the world @param {any} dir @param {any} object */
export function directionToWorld(dir, object) {
	object.updateWorldMatrix(true, false);
	return dir.clone().transformDirection(object.matrixWorld);
}

/** index of the axis least aligned with n: X, then Y, then Z when they tie (EPS: a tie must not flip on rounding) @param {any} n @param {any[]} axes */
function seedIndex(n, axes) {
	const ax = Math.abs(n.dot(axes[0]));
	const ay = Math.abs(n.dot(axes[1]));
	const az = Math.abs(n.dot(axes[2]));
	if (ax <= ay + EPS && ax <= az + EPS) return 0;
	if (ay <= az + EPS) return 1;
	return 2;
}

/**
 * FACE / VERTEX frame: Z = `normal`, X / Y from the owner's axes, turned to `along` when given.
 * With world axes for `axes` and no `along` this is the frame the face gizmo always had on an
 * unturned object (X = seed x normal, Y = the seed laid into the plane).
 * @param {any} normal world direction (any length)
 * @param {any[]} axes the owner's X / Y / Z in the world (objectAxesWorld)
 * @param {any} [along] a world direction in (or near) the plane: X or Y lines up with it, whichever is nearer
 * @returns {any} a world quaternion
 */
export function frameFromNormal(normal, axes, along = null) {
	const n = normal.clone().normalize();
	const seed = axes[seedIndex(n, axes)];
	const t = new THREE.Vector3().crossVectors(seed, n);
	if (t.lengthSq() < 1e-12) t.crossVectors(Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0), n);
	t.normalize();
	const b = new THREE.Vector3().crossVectors(n, t);
	if (along) {
		const x = along.dot(t);
		const y = along.dot(b);
		if (x * x + y * y > 1e-12) {
			const theta = Math.atan2(y, x);
			// the smallest turn that puts X or Y on the edge; an exact 45 degree tie always turns the same way
			const turn = theta - Math.round(theta / QUARTER - EPS) * QUARTER;
			if (Math.abs(turn) > 1e-9) {
				t.applyAxisAngle(n, turn);
				b.crossVectors(n, t);
			}
		}
	}
	return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, b, n));
}

/**
 * EDGE frame: X = `along`, Z = `normal` squared up against it.
 * @param {any} along world direction of the edge
 * @param {any} normal world normal of the surface the edge lies in
 * @param {any[]} axes the owner's axes (only for an edge that runs along its own normal)
 * @returns {any} a world quaternion
 */
export function frameAlongEdge(along, normal, axes) {
	const x = along.clone().normalize();
	const out = normal.clone().normalize();
	const side = new THREE.Vector3().crossVectors(out, x);
	if (side.lengthSq() < 1e-9) side.copy(axes[seedIndex(x, axes)]).addScaledVector(x, -axes[seedIndex(x, axes)].dot(x));
	side.normalize();
	const z = new THREE.Vector3().crossVectors(x, side).normalize();
	return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, side, z));
}

/**
 * The mean normal around a set of vertices, object-local, weighted by each triangle's CORNER ANGLE at the
 * vertex (a flat quad counts the same however it is cut into triangles). Null when there is none: no
 * triangle touches the set, or the normals cancel (every corner of a box).
 * @param {any} geometry a BufferGeometry (indexed or not)
 * @param {Set<number>} members position-attribute indices of the picked vertices (every welded copy)
 * @returns {any} a unit Vector3, or null
 */
export function vertexSetNormal(geometry, members) {
	const pos = geometry?.attributes?.position;
	if (!pos || !members.size) return null;
	const index = geometry.index;
	const count = index ? index.count : pos.count;
	const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	const e1 = new THREE.Vector3();
	const e2 = new THREE.Vector3();
	const tn = new THREE.Vector3();
	const sum = new THREE.Vector3();
	let weight = 0;
	for (let i = 0; i + 2 < count; i += 3) {
		const ids = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
		if (!members.has(ids[0]) && !members.has(ids[1]) && !members.has(ids[2])) continue;
		for (let c = 0; c < 3; c++) p[c].fromBufferAttribute(pos, ids[c]);
		tn.crossVectors(e1.subVectors(p[1], p[0]), e2.subVectors(p[2], p[0]));
		if (tn.lengthSq() < 1e-20) continue;
		tn.normalize();
		for (let c = 0; c < 3; c++) {
			if (!members.has(ids[c])) continue;
			e1.subVectors(p[(c + 1) % 3], p[c]);
			e2.subVectors(p[(c + 2) % 3], p[c]);
			const angle = e1.angleTo(e2);
			if (!(angle > 0)) continue;
			sum.addScaledVector(tn, angle);
			weight += angle;
		}
	}
	if (!(weight > 0) || sum.length() < 1e-4 * weight) return null;
	return sum.normalize();
}
