// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

// CL-A: ONE source of truth for what an object's collider IS — consumed by BOTH
// the physics build path (physics.js) and the collider visualization
// (colliderHelpers.js), so the wireframe the user sees is what rapier gets by
// construction. Pure geometry: imports three ONLY.
//
// Frames convention (matches the physics hullDesc convention):
// - halfExtents / center: WORLD-scale dims from the object's LOCAL AABB (its
//   rotation stripped for the measure, restored after) — center is WORLD.
// - pieces[].verts: object-local verts with SCALE baked in but NOT rotation —
//   physics bakes `quat` into the verts at desc build (identity-start bodies),
//   viz applies `quat` live so the preview follows the object.

/** hull colliders bail out above this (matches physics) */
export const HULL_MAX_VERTS = 5000;
/** hard cap on stored custom-collider floats (~400 verts, replicated in userData) */
export const CUSTOM_MAX_FLOATS = 1200;
/** 36 X2: exact (trimesh) colliders fall back to a box above this many triangles */
export const TRIMESH_MAX_TRIS = 20000;

/** a per-part (compound) collider falls back to one box above this many parts */
export const COMPOUND_MAX_PARTS = 256;

/**
 * A piece with `indices` is a TRIMESH (36 X2) — same frame as a hull piece. A piece with `prim` is one
 * primitive of a per-part (compound) collider: `pos` and `quat` in the piece frame (object-local, scale baked,
 * rotation not), and its `verts` are the eight corners of its box, so a reader that knows only hulls still
 * gets a shape.
 * @typedef {{verts: Float32Array, indices?: Uint32Array,
 *   prim?: {kind: string, he: {x: number, y: number, z: number}, pos: number[], quat: number[]}}} ColliderPiece
 * @typedef {{ kind: 'box'|'sphere'|'capsule'|'cylinder'|'cone'|'hull'|'custom'|'trimesh'|'compound',
 *   halfExtents: any, center: any, quat: any,
 *   pieces: ColliderPiece[] | null, fallback: boolean,
 *   reason?: string, asked?: string }} ColliderSpec
 */

// 15-A3: type-based DEFAULT inference — when nothing explicit is stored, a
// primitive's stamped geometryParams.gtype picks its natural shape (spheres
// roll, ramps slide) instead of the universal box. Deterministic across peers:
// derives only from replicated object data.
/** @type {Record<string, string>} */
export const INFERRED_KINDS = {
	Sphere: 'sphere',
	Cylinder: 'cylinder',
	Capsule: 'capsule',
	Cone: 'cone',
	Torus: 'hull',
	TorusKnot: 'hull',
	Dodecahedron: 'hull',
	Icosahedron: 'hull',
	Octahedron: 'hull',
	Tetrahedron: 'hull',
	Lathe: 'hull',
	Tube: 'hull',
	Wedge: 'hull',
	Stairs: 'hull',
	Arch: 'hull',
	Corner: 'hull',
	// 37 R3 (the creation stamp says the same; these cover a mesh that lost its hint):
	// openings and steps are concave, a window is its slab. A door's frame collider is the
	// 33 behaviour's slabs once its leaf registers; until then its exact mesh.
	Wall: 'trimesh',
	Staircase: 'trimesh',
	Door: 'trimesh',
	Window: 'box'
};
/** kinds a userData.colliderHint stamp may request (never custom/object) */
export const HINT_KINDS = new Set(['box', 'sphere', 'capsule', 'cylinder', 'cone', 'hull', 'trimesh', 'compound']);
/** the primitive kinds (one shape from the half extents) */
const PRIMITIVE_KINDS = ['box', 'sphere', 'capsule', 'cylinder', 'cone'];
/**
 * The inferred default collider kind for an object, or null when there is
 * nothing to infer (caller falls back to 'box'). Signals, in order:
 * `userData.colliderHint` (stamped at creation for the building blocks, rides
 * toJSON/GLTF extras) and `userData.geometryParams.gtype` (stock primitives).
 * The object's NAME is never asked: a scene from before the hint gets it stamped
 * once when it is opened (format/sceneSteps.js, step U06), so a rename changes no collider.
 * @param {any} object @returns {string | null}
 */
export function inferredColliderKind(object) {
	if (!object) return null;
	const hint = object.userData?.colliderHint;
	if (typeof hint === 'string' && HINT_KINDS.has(hint)) return hint;
	const gtype = object.userData?.geometryParams?.gtype;
	if (gtype && INFERRED_KINDS[gtype]) return INFERRED_KINDS[gtype];
	return null;
}

const measureBox = new THREE.Box3();
const measureSize = new THREE.Vector3();

/**
 * Measure the object's LOCAL AABB (rotation stripped, restored after) — the
 * shared shape source for every primitive collider kind.
 * @param {any} object @returns {{halfExtents: any, center: any, quat: any} | null}
 */
function measureLocalAABB(object) {
	const savedQuat = object.quaternion.clone();
	object.quaternion.set(0, 0, 0, 1);
	object.updateMatrixWorld(true);
	measureBox.setFromObject(object);
	object.quaternion.copy(savedQuat);
	object.updateMatrixWorld(true);
	if (!isFinite(measureBox.min.x)) return null; // lights/empties
	measureBox.getSize(measureSize).multiplyScalar(0.5);
	const halfExtents = new THREE.Vector3(
		Math.max(measureSize.x, 0.02),
		Math.max(measureSize.y, 0.02),
		Math.max(measureSize.z, 0.02)
	);
	// the unrotated-frame box center, swung back into the real orientation
	const center = measureBox
		.getCenter(new THREE.Vector3())
		.sub(object.position)
		.applyQuaternion(savedQuat)
		.add(object.position);
	return { halfExtents, center, quat: savedQuat };
}

/**
 * Extract scale-baked (NOT rotated) hull verts from a single mesh, or null when
 * ineligible (Groups, huge meshes) so the caller falls back to a box.
 * @param {any} object @returns {Float32Array | null}
 */
function hullVerts(object) {
	if (!object.isMesh || !object.geometry?.attributes?.position) return null;
	const position = object.geometry.attributes.position;
	if (position.count > HULL_MAX_VERTS) return null;
	const scaled = new Float32Array(position.count * 3);
	const s = object.scale;
	for (let i = 0; i < position.count; i++) {
		scaled[i * 3] = position.getX(i) * s.x;
		scaled[i * 3 + 1] = position.getY(i) * s.y;
		scaled[i * 3 + 2] = position.getZ(i) * s.z;
	}
	return scaled;
}

/** an object inside a group that is its own trigger volume: never part of the group's solid shape
 * @param {any} node */
export function isNestedSensor(node) {
	return !!node?.userData?.physics?.sensor;
}

const trimeshInverse = new THREE.Matrix4();
const trimeshScale = new THREE.Matrix4();
const trimeshMatrix = new THREE.Matrix4();
const trimeshVertex = new THREE.Vector3();

/**
 * 36 X2: the object's render triangles as ONE trimesh piece — every visible
 * mesh under it (an imported tank is a Group) merged into the object frame with
 * scale baked and rotation NOT (the hull convention, so physics and viz place it
 * exactly like a hull piece). Instanced meshes are skipped: their per-instance
 * matrices are not geometry. Null + reason when there is nothing or too much.
 * @param {any} object @returns {{piece: {verts: Float32Array, indices: Uint32Array}} | {reason: string}}
 */
function trimeshPiece(object) {
	/** @type {any[]} */
	const meshes = [];
	/** @param {any} node @param {boolean} root */
	const walk = (node, root) => {
		if (!root && node.visible === false) return;
		if (!root && node.userData?.decal) return; // 102 M3: a sticker is not part of the shape
		if (!root && isNestedSensor(node)) return; // a trigger inside the group is its own pass-through shape
		if (node.isMesh && !node.isInstancedMesh && node.geometry?.attributes?.position) meshes.push(node);
		for (const child of node.children) walk(child, false);
	};
	walk(object, true);
	if (!meshes.length) return { reason: 'no mesh' };
	let vertCount = 0;
	let triCount = 0;
	for (const mesh of meshes) {
		const geometry = mesh.geometry;
		vertCount += geometry.attributes.position.count;
		triCount += Math.floor((geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3);
	}
	if (triCount === 0) return { reason: 'no triangles' };
	if (triCount > TRIMESH_MAX_TRIS) return { reason: triCount + ' triangles (max ' + TRIMESH_MAX_TRIS + ')' };
	object.updateMatrixWorld(true);
	trimeshInverse.copy(object.matrixWorld).invert();
	trimeshScale.makeScale(object.scale.x, object.scale.y, object.scale.z);
	const verts = new Float32Array(vertCount * 3);
	const indices = new Uint32Array(triCount * 3);
	let v = 0;
	let t = 0;
	for (const mesh of meshes) {
		// mesh -> object local (rotation AND scale undone) -> scale re-baked
		trimeshMatrix.multiplyMatrices(trimeshInverse, mesh.matrixWorld).premultiply(trimeshScale);
		const position = mesh.geometry.attributes.position;
		const base = v / 3;
		for (let i = 0; i < position.count; i++) {
			trimeshVertex.fromBufferAttribute(position, i).applyMatrix4(trimeshMatrix);
			verts[v++] = trimeshVertex.x;
			verts[v++] = trimeshVertex.y;
			verts[v++] = trimeshVertex.z;
		}
		const index = mesh.geometry.index;
		const count = Math.floor((index ? index.count : position.count) / 3) * 3;
		for (let i = 0; i < count; i++) indices[t++] = base + (index ? index.getX(i) : i);
	}
	return { piece: { verts, indices } };
}

const partBox = new THREE.Box3();
const partCenter = new THREE.Vector3();
const partHalf = new THREE.Vector3();
const partPos = new THREE.Vector3();
const partQuat = new THREE.Quaternion();
const partScale = new THREE.Vector3();
const partMatrix = new THREE.Matrix4();

/**
 * One mesh as a primitive piece in a frame: its own bounding box, turned and scaled by `matrix` (mesh local
 * -> piece frame). The box follows the mesh's own rotation, so a turned plank stays a thin plank.
 * @param {any} mesh @param {string} kind @param {THREE.Matrix4} matrix @returns {ColliderPiece | null}
 */
function primitivePiece(mesh, kind, matrix) {
	const geometry = mesh.geometry;
	if (!geometry.boundingBox) geometry.computeBoundingBox();
	if (!geometry.boundingBox || !isFinite(geometry.boundingBox.min.x)) return null;
	partBox.copy(geometry.boundingBox);
	partBox.getCenter(partCenter);
	partBox.getSize(partHalf).multiplyScalar(0.5);
	const verts = new Float32Array(24);
	for (let i = 0; i < 8; i++) {
		trimeshVertex
			.set(i & 1 ? partHalf.x : -partHalf.x, i & 2 ? partHalf.y : -partHalf.y, i & 4 ? partHalf.z : -partHalf.z)
			.add(partCenter)
			.applyMatrix4(matrix);
		verts[i * 3] = trimeshVertex.x;
		verts[i * 3 + 1] = trimeshVertex.y;
		verts[i * 3 + 2] = trimeshVertex.z;
	}
	matrix.decompose(partPos, partQuat, partScale);
	partCenter.applyMatrix4(matrix);
	return {
		verts,
		prim: {
			kind,
			he: {
				x: Math.max(partHalf.x * Math.abs(partScale.x), 0.02),
				y: Math.max(partHalf.y * Math.abs(partScale.y), 0.02),
				z: Math.max(partHalf.z * Math.abs(partScale.z), 0.02)
			},
			pos: [partCenter.x, partCenter.y, partCenter.z],
			quat: [partQuat.x, partQuat.y, partQuat.z, partQuat.w]
		}
	};
}

/**
 * A mesh's verts (and triangles when `indexed`) through `matrix`, as a hull or trimesh piece.
 * @param {any} mesh @param {THREE.Matrix4} matrix @param {boolean} indexed @returns {ColliderPiece}
 */
function meshPiece(mesh, matrix, indexed) {
	const position = mesh.geometry.attributes.position;
	const verts = new Float32Array(position.count * 3);
	for (let i = 0; i < position.count; i++) {
		trimeshVertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
		verts[i * 3] = trimeshVertex.x;
		verts[i * 3 + 1] = trimeshVertex.y;
		verts[i * 3 + 2] = trimeshVertex.z;
	}
	if (!indexed) return { verts };
	const index = mesh.geometry.index;
	const count = Math.floor((index ? index.count : position.count) / 3) * 3;
	const indices = new Uint32Array(count);
	for (let i = 0; i < count; i++) indices[i] = index ? index.getX(i) : i;
	return { verts, indices };
}

/**
 * The per-part (compound) collider of a group: every visible mesh under it is its own shape, by that
 * mesh's own collider pick or inferred kind (a sphere stays a ball, a wall keeps its doorway), in the
 * object frame with scale baked and rotation NOT (the hull convention). A trigger inside the group is
 * left out (it is its own pass-through shape), as are stickers and instanced meshes. `dynamic` turns an
 * exact mesh part into its hull. Too many parts, or none, is a `reason`.
 * @param {any} object @param {boolean} dynamic @returns {{pieces: ColliderPiece[]} | {reason: string}}
 */
function compoundPieces(object, dynamic) {
	/** @type {any[]} */
	const meshes = [];
	/** @param {any} node @param {boolean} root */
	const walk = (node, root) => {
		if (!root && node.visible === false) return;
		if (!root && node.userData?.decal) return;
		if (!root && isNestedSensor(node)) return;
		if (node.isMesh && !node.isInstancedMesh && node.geometry?.attributes?.position) meshes.push(node);
		for (const child of node.children) walk(child, false);
	};
	walk(object, true);
	if (!meshes.length) return { reason: 'no mesh' };
	if (meshes.length > COMPOUND_MAX_PARTS) return { reason: meshes.length + ' parts (max ' + COMPOUND_MAX_PARTS + ')' };
	object.updateMatrixWorld(true);
	trimeshInverse.copy(object.matrixWorld).invert();
	trimeshScale.makeScale(object.scale.x, object.scale.y, object.scale.z);
	/** @type {ColliderPiece[]} */
	const pieces = [];
	let tris = 0;
	for (const mesh of meshes) {
		partMatrix.multiplyMatrices(trimeshInverse, mesh.matrixWorld).premultiply(trimeshScale);
		let kind = (mesh === object ? null : mesh.userData?.physics?.collider) ?? inferredColliderKind(mesh) ?? 'box';
		const position = mesh.geometry.attributes.position;
		if (kind === 'trimesh' && dynamic) kind = 'hull';
		if (kind === 'trimesh') {
			tris += Math.floor((mesh.geometry.index ? mesh.geometry.index.count : position.count) / 3);
			if (tris > TRIMESH_MAX_TRIS) kind = 'box';
		}
		if (kind === 'hull' && position.count > HULL_MAX_VERTS) kind = 'box';
		/** @type {ColliderPiece | null} */
		let piece = null;
		if (kind === 'trimesh') piece = meshPiece(mesh, partMatrix, true);
		else if (kind === 'hull') piece = meshPiece(mesh, partMatrix, false);
		else piece = primitivePiece(mesh, PRIMITIVE_KINDS.includes(kind) ? kind : 'box', partMatrix);
		if (piece) pieces.push(piece);
	}
	return pieces.length ? { pieces } : { reason: 'no mesh' };
}

const nestedPos = new THREE.Vector3();
const nestedScale = new THREE.Vector3();

/**
 * The measure of an object INSIDE a group, in world space: the box of its meshes in its own frame, with
 * its world scale, centre and rotation. `measureLocalAABB` reads `position` and `quaternion` as world
 * values, which holds only at the top of the scene.
 * @param {any} object @returns {{halfExtents: any, center: any, quat: any} | null}
 */
function measureNested(object) {
	object.updateWorldMatrix(true, true);
	const inverse = new THREE.Matrix4().copy(object.matrixWorld).invert();
	const box = new THREE.Box3();
	const meshBox = new THREE.Box3();
	object.traverse((/** @type {any} */ node) => {
		if (!node.isMesh || !node.geometry?.attributes?.position) return;
		if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
		meshBox.copy(node.geometry.boundingBox).applyMatrix4(partMatrix.multiplyMatrices(inverse, node.matrixWorld));
		box.union(meshBox);
	});
	if (!isFinite(box.min.x)) return null;
	const quat = new THREE.Quaternion();
	object.matrixWorld.decompose(nestedPos, quat, nestedScale);
	box.getSize(measureSize).multiplyScalar(0.5);
	const halfExtents = new THREE.Vector3(
		Math.max(measureSize.x * Math.abs(nestedScale.x), 0.02),
		Math.max(measureSize.y * Math.abs(nestedScale.y), 0.02),
		Math.max(measureSize.z * Math.abs(nestedScale.z), 0.02)
	);
	const center = box.getCenter(new THREE.Vector3()).applyMatrix4(object.matrixWorld);
	return { halfExtents, center, quat };
}

/**
 * Custom compound pieces from userData.physics.colliderVerts (flat local xyz,
 * capped) + colliderPieces ([[start,count]] float ranges per SHELL). Scale is
 * baked per vert; rotation stays in `quat`. Null when absent/over cap.
 * @param {any} object @returns {{verts: Float32Array}[] | null}
 */
function customPieces(object) {
	const p = object.userData?.physics;
	const flat = p?.colliderVerts;
	if (!Array.isArray(flat) || flat.length < 9 || flat.length % 3 !== 0) return null;
	if (flat.length > CUSTOM_MAX_FLOATS) return null;
	const ranges =
		Array.isArray(p.colliderPieces) && p.colliderPieces.length
			? p.colliderPieces
			: [[0, flat.length]];
	const s = object.scale;
	const pieces = [];
	for (const [start, count] of ranges) {
		if (!(count >= 9) || start < 0 || start + count > flat.length) continue;
		const verts = new Float32Array(count);
		for (let i = 0; i < count; i += 3) {
			verts[i] = flat[start + i] * s.x;
			verts[i + 1] = flat[start + i + 1] * s.y;
			verts[i + 2] = flat[start + i + 2] * s.z;
		}
		pieces.push({ verts });
	}
	return pieces.length ? pieces : null;
}

/**
 * The collider spec for an object: shape kind + dims + compound pieces.
 * `kindOverride` (the collectParams pick — node wins over userData) falls back
 * to userData.physics.collider, then the type-INFERRED default (15-A3:
 * sphere→ball, wedge→hull …), then 'box'. Hull/custom degrade to 'box' with
 * `fallback: true` when ineligible. Returns null for unmeasurable objects.
 * CL-C options: `sourceObject` backs kind 'object' (hull ANOTHER object's
 * geometry onto this body); `scale` multiplies the final shape.
 * 36 X2: `dynamic` — kind 'trimesh' is static/kinematic only (rapier gives a
 * trimesh no mass and its contacts are one-sided), so a dynamic body gets the
 * convex hull instead, flagged `fallback` with a `reason`.
 * @param {any} object @param {string=} kindOverride
 * `nested`: the object sits inside a group (see `measureNested`).
 * @param {{sourceObject?: any, scale?: number, dynamic?: boolean, nested?: boolean}=} opts @returns {ColliderSpec | null}
 */
export function colliderSpecOf(object, kindOverride, opts = {}) {
	if (!object) return null;
	// an object inside a group (a trigger there) is measured in world space and is one primitive:
	// piece verts are baked for an object whose own pose is its world pose
	const nested = opts.nested ?? false;
	const measured = nested ? measureNested(object) : measureLocalAABB(object);
	if (!measured) return null;
	let kind = kindOverride ?? object.userData?.physics?.collider ?? inferredColliderKind(object) ?? 'box';
	if (nested && !PRIMITIVE_KINDS.includes(kind)) kind = 'box';
	/** @type {ColliderPiece[] | null} */
	let pieces = null;
	let fallback = false;
	/** @type {string | undefined} */
	let reason;
	if (kind === 'trimesh' && opts.dynamic) {
		kind = 'hull';
		fallback = true;
		reason = 'dynamic';
	}
	/** @type {string | undefined} */
	let asked;
	if (kind === 'compound') {
		const made = compoundPieces(object, !!opts.dynamic);
		if ('pieces' in made) pieces = made.pieces;
		else {
			kind = 'box';
			// an empty group is a box as before; too many parts is said
			if (made.reason !== 'no mesh') {
				fallback = true;
				reason = made.reason;
				asked = 'compound';
			}
		}
	} else if (kind === 'trimesh') {
		const made = trimeshPiece(object);
		if ('piece' in made) pieces = [made.piece];
		else {
			kind = 'box';
			fallback = true;
			reason = made.reason;
		}
	} else if (kind === 'hull') {
		const verts = hullVerts(object);
		if (verts) pieces = [{ verts }];
		else {
			kind = 'box';
			fallback = true;
		}
	} else if (kind === 'custom') {
		pieces = customPieces(object);
		if (!pieces) {
			kind = 'box';
			fallback = true;
		}
	} else if (kind === 'object') {
		// CL-C: the collider node's wired source — hull its geometry (its own
		// scale baked, hull convention); the shape rides THIS object's pose
		const verts = opts.sourceObject ? hullVerts(opts.sourceObject) : null;
		if (verts) {
			pieces = [{ verts }];
			kind = 'hull';
		} else {
			kind = 'box';
			fallback = true;
		}
	} else if (!PRIMITIVE_KINDS.includes(kind)) {
		kind = 'box';
	}
	// CL-C: uniform shape scale (node param) — primitives scale their extents,
	// piece verts scale about the object origin
	const s = opts.scale;
	if (typeof s === 'number' && s > 0 && s !== 1) {
		measured.halfExtents.multiplyScalar(s);
		if (pieces)
			for (const piece of pieces) {
				for (let i = 0; i < piece.verts.length; i++) piece.verts[i] *= s;
				if (piece.prim) {
					piece.prim.he = { x: piece.prim.he.x * s, y: piece.prim.he.y * s, z: piece.prim.he.z * s };
					piece.prim.pos = piece.prim.pos.map((/** @type {number} */ v) => v * s);
				}
			}
	}
	return { kind, ...measured, pieces, fallback, ...(reason ? { reason } : {}), ...(asked ? { asked } : {}) };
}
