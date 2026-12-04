// EDIT MESH SHEAR, the pure half (three only, no stores, no session). Lane mac-edit-mesh-shear.
//
// THE RULE
//   In a frame (an orthonormal set of axes, as a quaternion) about a pivot p, every picked point moves along
//   ONE axis of the frame by `amount` times its distance from the pivot along ANOTHER axis of the frame:
//       x' = x + k * (y - y0)      (axis x, along y, amount k, y0 = the pivot's y)
//   The third axis and the along axis itself never change, so a shear keeps volume and keeps every plane
//   of constant `along` flat. As one matrix: W = T(p) * R * S * R^-1 * T(-p), S = I with S[axis][along] = k.
//
//   The frame is the gizmo's (gizmo/gizmoFrames.js: World / Local / Face / Custom in object mode, World /
//   the pick's own frame in Edit Mesh), so "shear X along Y" means the gizmo's red arrow moves with the
//   height of the green one. Where the frame and pivot live in the WORLD, `shearLocalMatrix` turns W into
//   the object's own space (M^-1 * W * M) so the operator can write object-local positions directly.
import * as THREE from 'three';

export const SHEAR_AXES = /** @type {const} */ (['x', 'y', 'z']);
/** the largest |amount|: 10 = a 84 degree lean, past which a shear is a smear */
export const SHEAR_MAX = 10;

/**
 * What is wrong with a shear's numbers, or null.
 * @param {any} axis @param {any} along @param {any} amount
 * @returns {string | null}
 */
export function shearProblem(axis, along, amount) {
	if (!SHEAR_AXES.includes(axis)) return 'axis: the axis that moves, "x", "y" or "z"';
	if (!SHEAR_AXES.includes(along)) return 'along: the axis whose distance drives it, "x", "y" or "z"';
	if (axis === along) return 'along: must differ from axis (a point cannot lean along the axis it moves on)';
	if (typeof amount !== 'number' || !Number.isFinite(amount)) return 'amount: a number (how far it moves per unit of distance along "along"; 1 = 45 degrees)';
	if (Math.abs(amount) > SHEAR_MAX) return 'amount: at most ' + SHEAR_MAX + ' either way';
	if (amount === 0) return 'amount: 0 changes nothing';
	return null;
}

/**
 * The shear as one matrix, in the space the frame and the pivot are given in.
 * @param {{axis: 'x'|'y'|'z', along: 'x'|'y'|'z', amount: number, pivot?: any, quat?: any}} spec
 *   pivot a THREE.Vector3 (default the origin), quat the frame (default unturned)
 * @returns {THREE.Matrix4}
 */
export function shearMatrix(spec) {
	const r = SHEAR_AXES.indexOf(spec.axis);
	const c = SHEAR_AXES.indexOf(spec.along);
	const s = new THREE.Matrix4();
	// Matrix4.elements is column-major: row r, column c sits at c * 4 + r
	s.elements[c * 4 + r] = spec.amount;
	const rot = new THREE.Matrix4().makeRotationFromQuaternion(spec.quat ?? new THREE.Quaternion());
	const inv = rot.clone().transpose();
	const p = spec.pivot ?? new THREE.Vector3();
	return new THREE.Matrix4()
		.makeTranslation(p.x, p.y, p.z)
		.multiply(rot)
		.multiply(s)
		.multiply(inv)
		.multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z));
}

/**
 * A shear whose frame and pivot are in the WORLD, as a matrix on the object's OWN positions.
 * @param {Parameters<typeof shearMatrix>[0]} spec world frame + world pivot
 * @param {THREE.Matrix4} matrixWorld the object's world matrix
 */
export function shearLocalMatrix(spec, matrixWorld) {
	const inv = matrixWorld.clone().invert();
	return inv.multiply(shearMatrix(spec)).multiply(matrixWorld);
}

/**
 * The centre of the picked points (their bounding box's middle: what the gizmo's pivot reads for "the
 * selection", so a pick with many points on one side does not drag the pivot there).
 * @param {Iterable<THREE.Vector3>} points
 * @returns {THREE.Vector3 | null}
 */
export function shearCentre(points) {
	const box = new THREE.Box3();
	let n = 0;
	for (const p of points) {
		box.expandByPoint(p);
		n++;
	}
	return n ? box.getCenter(new THREE.Vector3()) : null;
}

/**
 * THE OPERATOR: triangles in, triangles out; every corner whose welded key is picked takes the matrix, the
 * rest are copied. Corners of one welded vertex share one position, so they land together (no tearing).
 * @param {THREE.Vector3[][]} tris @param {Set<string>} picked welded keys
 * @param {(v: THREE.Vector3) => string} keyOf the welded key of a corner
 * @param {THREE.Matrix4} matrix in the triangles' own space
 * @returns {{tris: THREE.Vector3[][], moved: number}} moved = distinct picked vertices found
 */
export function shearTris(tris, picked, keyOf, matrix) {
	const seen = new Set();
	const out = tris.map((t) =>
		t.map((v) => {
			const k = keyOf(v);
			if (!picked.has(k)) return v.clone();
			seen.add(k);
			return v.clone().applyMatrix4(matrix);
		})
	);
	return { tris: out, moved: seen.size };
}
