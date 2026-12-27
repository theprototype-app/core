// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

// Measuring a RIGGED model. three keeps the first `boundingBox` / `boundingSphere` a SkinnedMesh is
// asked for, and every later ray test and culling test starts with them. Both are worked out in the
// mesh's own space through `bindMatrixInverse` and the bones' world matrices, and a frame is what
// brings those up to date: `Box3.setFromObject` on a model that was just placed refreshes the mesh's
// own matrix and neither of the others. The box then came out shifted by the model's position, stayed
// so for good, and every click, tap and hover went through the model to whatever stood behind it.
//
// So the matrices are made current BEFORE the measuring. A box measured like that is in the mesh's own
// space and stays right wherever the model is moved, turned or scaled to: nothing has to be cleared.

const proto = /** @type {any} */ (THREE.SkinnedMesh.prototype);

/** Bring everything a skinned vertex is worked out from up to date @param {any} mesh */
export function freshSkinMatrices(mesh) {
	mesh.updateWorldMatrix(true, false);
	if (mesh.bindMode === THREE.DetachedBindMode) mesh.bindMatrixInverse.copy(mesh.bindMatrix).invert();
	else mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
	for (const bone of mesh.skeleton?.bones ?? []) bone?.updateWorldMatrix(true, false);
}

for (const name of ['computeBoundingBox', 'computeBoundingSphere']) {
	const measure = proto[name];
	proto[name] = function () {
		freshSkinMatrices(this);
		return measure.call(this);
	};
}

// THE RAY TEST. three works out every triangle of a rigged mesh with its bones, for every ray: 30,000
// triangles took 20 ms and more, and Play asks once a frame (the crosshair or the free cursor) and On
// Hover 15 times a second. A bounds tree does not help, the triangles move with every pose.
//
// So the triangles are cut into small neighbouring patches once, and each patch keeps one box PER BONE
// around the rest places of the points that bone moves. A skinned point is a weighted mean of where its
// bones would each put it, so it can never be outside the box around those boxes in today's pose: a ray
// that misses that box misses the patch, for certain. The few patches left are tested triangle by
// triangle, and the triangles that are met go to three's own test. The answer is three's answer, for a
// hover, a click, a brush or an edit alike: same hits, same faces, same distances. It also needs no
// measured sphere or box, so a limb that has swung out of the first pose is hit where it is drawn.

const PATCH = 32; // triangles
/** weights are meant to add up to 1; further off than this and the model gets the plain test */
const MAX_WEIGHT_ERROR = 0.02;

/**
 * @typedef {{tris: Uint32Array, bones: Uint16Array, boxes: Float32Array, from: Uint32Array, morphs: Float32Array | null,
 *   morphCount: number, error: number, whole: {bones: Uint16Array, boxes: Float32Array, morphs: Float32Array | null}}} Patches
 */
/** geometry -> its patches, null = plain test only @type {WeakMap<any, {stamp: any[], patches: Patches | null}>} */
const known = new WeakMap();
const stats = { built: 0, rays: 0, patches: 0, triangles: 0, plain: 0 };

/** what the patches were made from: a swapped or edited attribute makes them anew @param {any} g */
function stampOf(g) {
	const morphs = g.morphAttributes.position ?? [];
	const out = [g.morphTargetsRelative];
	for (const a of [g.index, g.attributes.position, g.attributes.skinIndex, g.attributes.skinWeight, ...morphs]) out.push(a, a ? (a.data ?? a).version : 0);
	return out;
}

/** spread 10 bits over 30, for the order along a space-filling curve @param {number} n */
function spread(n) {
	n = (n | (n << 16)) & 0x030000ff;
	n = (n | (n << 8)) & 0x0300f00f;
	n = (n | (n << 4)) & 0x030c30c3;
	return (n | (n << 2)) & 0x09249249;
}

/** @param {any} g @param {number} boneCount @returns {Patches | null} */
function buildPatches(g, boneCount) {
	const { position, skinIndex, skinWeight } = g.attributes;
	if (!position || !skinIndex || !skinWeight) return null;
	const index = g.index;
	const count = Math.floor((index ? index.count : position.count) / 3);
	const n = position.count;
	if (!count || count > 4194304) return null;
	if (g.groups.some((/** @type {any} */ part) => part.start % 3)) return null; // cut across triangles
	let error = 0;
	for (let v = 0; v < n; v++) {
		let sum = 0;
		for (let k = 0; k < 4; k++) {
			const w = skinWeight.getComponent(v, k);
			if (w < 0 || (w > 0 && skinIndex.getComponent(v, k) >= boneCount)) return null;
			sum += w;
		}
		error = Math.max(error, Math.abs(1 - sum));
	}
	if (!(error <= MAX_WEIGHT_ERROR)) return null;
	const corner = (/** @type {number} */ i) => (index ? index.getX(i) : i);

	// neighbours next to each other: triangle centres sorted along a Morton curve
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	const mids = new Float32Array(count * 3);
	for (let t = 0; t < count; t++)
		for (let c = 0; c < 3; c++) {
			let s = 0;
			for (let k = 0; k < 3; k++) s += position.getComponent(corner(t * 3 + k), c);
			mids[t * 3 + c] = s /= 3;
			if (s < lo[c]) lo[c] = s;
			if (s > hi[c]) hi[c] = s;
		}
	const size = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
	if (!Number.isFinite(size)) return null;
	const keys = new Float64Array(count);
	for (let t = 0; t < count; t++) {
		const at = (/** @type {number} */ c) => spread(Math.min(1023, Math.floor(((mids[t * 3 + c] - lo[c]) / size) * 1024)));
		keys[t] = (at(0) + at(1) * 2 + at(2) * 4) * 4194304 + t; // 30 bits of place, 22 of number
	}
	keys.sort();
	const tris = Uint32Array.from(keys, (k) => k % 4194304);

	const targets = g.morphAttributes.position ?? [];
	/** the points once each, read out of their attributes: a corner is asked for six times and more */
	const place = new Float32Array(n * 3);
	const bone4 = new Uint16Array(n * 4);
	const held = new Uint8Array(n * 4);
	const reach = new Float32Array(n * targets.length);
	for (let v = 0; v < n; v++) {
		for (let c = 0; c < 3; c++) place[v * 3 + c] = position.getComponent(v, c);
		for (let k = 0; k < 4; k++) {
			bone4[v * 4 + k] = skinIndex.getComponent(v, k);
			held[v * 4 + k] = skinWeight.getComponent(v, k) > 0 ? 1 : 0;
		}
		for (let m = 0; m < targets.length; m++) {
			let far = 0;
			for (let c = 0; c < 3; c++) far += (targets[m].getComponent(v, c) - (g.morphTargetsRelative ? 0 : place[v * 3 + c])) ** 2;
			reach[v * targets.length + m] = Math.sqrt(far);
		}
	}
	/** [low, high] per bone, grown by a point or by another box @param {Map<number, number[]>} into @param {number} bone @param {ArrayLike<number>} b @param {number} at @param {number} top */
	const grow = (into, bone, b, at, top) => {
		const box = into.get(bone);
		if (!box) {
			into.set(bone, [b[at], b[at + 1], b[at + 2], b[top], b[top + 1], b[top + 2]]);
			return;
		}
		for (let c = 0; c < 3; c++) {
			if (b[at + c] < box[c]) box[c] = b[at + c];
			if (b[top + c] > box[c + 3]) box[c + 3] = b[top + c];
		}
	};
	/** [centre, half size] per bone, the way the test wants them @param {Map<number, number[]>} from */
	const flat = (from) => [...from.values()].flatMap((b) => [0, 1, 2].map((c) => (b[c] + b[c + 3]) / 2).concat([0, 1, 2].map((c) => (b[c + 3] - b[c]) / 2)));

	/** @type {number[]} */ const bones = [];
	/** @type {number[]} */ const boxes = [];
	const parts = Math.ceil(count / PATCH);
	const morphs = new Float32Array(parts * targets.length);
	const from = new Uint32Array(parts + 1);
	/** @type {Map<number, number[]>} */ const all = new Map();
	const allReach = new Float32Array(targets.length);
	for (let p = 0; p < parts; p++) {
		/** @type {Map<number, number[]>} */
		const part = new Map();
		for (let i = p * PATCH, end = Math.min(count, i + PATCH); i < end; i++)
			for (let k = 0; k < 3; k++) {
				const v = corner(tris[i] * 3 + k);
				for (let j = v * 4; j < v * 4 + 4; j++) if (held[j]) grow(part, bone4[j], place, v * 3, v * 3);
				for (let m = 0; m < targets.length; m++) {
					const far = reach[v * targets.length + m];
					if (far > morphs[p * targets.length + m]) morphs[p * targets.length + m] = far;
					if (far > allReach[m]) allReach[m] = far;
				}
			}
		for (const [bone, box] of part) grow(all, bone, box, 0, 3);
		bones.push(...part.keys());
		boxes.push(...flat(part));
		from[p + 1] = bones.length;
	}
	stats.built++;
	return {
		tris,
		bones: Uint16Array.from(bones),
		boxes: Float32Array.from(boxes),
		from,
		morphs: targets.length ? morphs : null,
		morphCount: targets.length,
		error,
		whole: { bones: Uint16Array.from(all.keys()), boxes: Float32Array.from(flat(all)), morphs: targets.length ? allReach : null }
	};
}

/** @param {any} mesh @returns {Patches | null} */
function patchesOf(mesh) {
	const g = mesh.geometry;
	const stamp = stampOf(g);
	const had = known.get(g);
	if (had && had.stamp.length === stamp.length && had.stamp.every((x, i) => x === stamp[i])) return had.patches;
	const patches = buildPatches(g, mesh.skeleton.bones.length);
	known.set(g, { stamp, patches });
	return patches;
}

const toWorld = new THREE.Matrix4();
const oneBone = new THREE.Matrix4();
const localRay = new THREE.Ray();
const localInverse = new THREE.Matrix4();
const point = new THREE.Vector3();
/** 12 numbers a bone: its rows, rest place -> world */
let rows = new Float64Array(0);
const low = [0, 0, 0];
const high = [0, 0, 0];
const corners = new Float64Array(9);

/** the box around bones [a, b)'s boxes in today's pose, met by the ray?
 * @param {Uint16Array} bones @param {Float32Array} boxes @param {number} a @param {number} b
 * @param {number} swell how far morph targets carry a point @param {number} error of the weights
 * @param {number[]} o @param {number[]} d the ray @param {number} far */
function meets(bones, boxes, a, b, swell, error, o, d, far) {
	for (let r = 0; r < 3; r++) {
		let min = Infinity;
		let max = -Infinity;
		for (let i = a; i < b; i++) {
			const m = bones[i] * 12 + r * 4;
			const q = i * 6;
			const x = rows[m];
			const y = rows[m + 1];
			const z = rows[m + 2];
			const c = x * boxes[q] + y * boxes[q + 1] + z * boxes[q + 2] + rows[m + 3];
			const h = Math.abs(x) * (boxes[q + 3] + swell) + Math.abs(y) * (boxes[q + 4] + swell) + Math.abs(z) * (boxes[q + 5] + swell);
			if (c - h < min) min = c - h;
			if (c + h > max) max = c + h;
		}
		// a little room: rounding, and weights that do not add up to exactly 1
		const room = (Math.abs(min) + Math.abs(max)) * (error + 1e-6) + (max - min) * 1e-4;
		low[r] = min - room;
		high[r] = max + room;
	}
	let near = 0;
	let end = far;
	for (let r = 0; r < 3; r++) {
		if (d[r] === 0) {
			if (o[r] < low[r] || o[r] > high[r]) return false;
			continue;
		}
		const t1 = (low[r] - o[r]) / d[r];
		const t2 = (high[r] - o[r]) / d[r];
		near = Math.max(near, Math.min(t1, t2));
		end = Math.min(end, Math.max(t1, t2));
		if (!(near <= end)) return false;
	}
	return true;
}

/** does the ray's line meet the triangle in `corners`, from either side, with a hair of room? @param {number[]} o @param {number[]} d */
function meetsCorners(o, d) {
	const [ax, ay, az, bx, by, bz, cx, cy, cz] = corners;
	const ux = bx - ax, uy = by - ay, uz = bz - az;
	const vx = cx - ax, vy = cy - ay, vz = cz - az;
	const px = d[1] * vz - d[2] * vy, py = d[2] * vx - d[0] * vz, pz = d[0] * vy - d[1] * vx;
	const det = ux * px + uy * py + uz * pz;
	const flat = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz) * 1e-7;
	if (Math.abs(det) <= flat) return det !== 0; // edge-on: three decides
	const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az;
	const u = (sx * px + sy * py + sz * pz) / det;
	if (u < -1e-3 || u > 1.001) return false;
	const v = (d[0] * (sy * uz - sz * uy) + d[1] * (sz * ux - sx * uz) + d[2] * (sx * uy - sy * ux)) / det;
	return v >= -1e-3 && u + v <= 1.001;
}

/** @param {any} raycaster @param {any[]} intersects */
proto.raycast = function (raycaster, intersects) {
	const mesh = /** @type {any} */ (this);
	const geometry = mesh.geometry;
	if (mesh.material === undefined || !geometry.attributes.position) return;
	if (mesh.bindMode !== THREE.DetachedBindMode) mesh.bindMatrixInverse.copy(mesh.matrixWorld).invert();
	localRay.copy(raycaster.ray).applyMatrix4(localInverse.copy(mesh.matrixWorld).invert());
	const patches = mesh.skeleton && geometry.drawRange.start % 3 === 0 ? patchesOf(mesh) : null;
	stats.rays++;
	if (!patches) {
		// no patches for this one (weights that do not add up): every triangle, and no old sphere before it
		stats.plain++;
		mesh._computeIntersections(raycaster, intersects, localRay);
		return;
	}

	const { bones, boneInverses } = mesh.skeleton;
	if (rows.length < bones.length * 12) rows = new Float64Array(bones.length * 12);
	toWorld.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse);
	for (const b of patches.whole.bones) {
		const e = oneBone.multiplyMatrices(toWorld, bones[b].matrixWorld).multiply(boneInverses[b]).multiply(mesh.bindMatrix).elements;
		for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) rows[b * 12 + r * 4 + c] = e[c * 4 + r];
	}
	const o = raycaster.ray.origin.toArray();
	const d = raycaster.ray.direction.toArray();
	const { morphCount, error, whole, from, tris } = patches;
	const influences = mesh.morphTargetInfluences;
	const swell = (/** @type {Float32Array | null} */ reach, /** @type {number} */ at) => {
		let s = 0;
		if (reach && influences) for (let m = 0; m < morphCount; m++) s += Math.abs(influences[m] ?? 0) * reach[at + m];
		return s;
	};
	if (!meets(whole.bones, whole.boxes, 0, whole.bones.length, swell(whole.morphs, 0), error, o, d, raycaster.far)) return;

	const { index, drawRange } = geometry;
	const { skinIndex, skinWeight } = geometry.attributes;
	const { start, count } = drawRange;
	/** @type {number[]} */
	const met = [];
	for (let p = 0; p + 1 < from.length; p++) {
		if (!meets(patches.bones, patches.boxes, from[p], from[p + 1], swell(patches.morphs, p * morphCount), error, o, d, raycaster.far)) continue;
		stats.patches++;
		for (let i = p * PATCH, end = Math.min(tris.length, i + PATCH); i < end; i++) {
			const first = tris[i] * 3;
			if (first < start || first >= start + count) continue;
			stats.triangles++;
			for (let k = 0; k < 3; k++) {
				const v = index ? index.getX(first + k) : first + k;
				THREE.Mesh.prototype.getVertexPosition.call(mesh, v, point); // the rest place, morph targets in
				let x = 0, y = 0, z = 0;
				for (let j = 0; j < 4; j++) {
					const w = skinWeight.getComponent(v, j);
					if (w === 0) continue;
					const m = skinIndex.getComponent(v, j) * 12;
					x += w * (rows[m] * point.x + rows[m + 1] * point.y + rows[m + 2] * point.z + rows[m + 3]);
					y += w * (rows[m + 4] * point.x + rows[m + 5] * point.y + rows[m + 6] * point.z + rows[m + 7]);
					z += w * (rows[m + 8] * point.x + rows[m + 9] * point.y + rows[m + 10] * point.z + rows[m + 11]);
				}
				corners[k * 3] = x;
				corners[k * 3 + 1] = y;
				corners[k * 3 + 2] = z;
			}
			if (meetsCorners(o, d)) met.push(first);
		}
	}
	if (!met.length) return;
	met.sort((a, b) => a - b); // three's order, so equal distances keep their winner
	try {
		// three's own test for just these: sides, materials, uv, normals and face numbers are all its own
		drawRange.count = 3;
		for (const first of met) {
			drawRange.start = first;
			mesh._computeIntersections(raycaster, intersects, localRay);
		}
	} finally {
		drawRange.start = start;
		drawRange.count = count;
	}
};

/** the suites' view: how much work the rays were */
export function skinnedPickingDebug() {
	return { ...stats };
}
