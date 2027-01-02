// bake-ao-normal: the pure half of "Bake from a detailed mesh". Every texel a target triangle covers in UV space
// is found on the target's surface (position, normal, the tangent frame three's normal map reads), a ray along that
// normal finds the detailed mesh, and the detailed surface there gives the normal-map texel (in the target's tangent
// space) and the AO texel (how much of the sky the detailed mesh hides). Runs in a worker (meshBake.worker.js) and
// in plain Node for the unit tests: imports three, three-mesh-bvh and the import-free shaderBakeCore only.
import { Vector3, Ray, DoubleSide, Matrix3, BufferGeometry, BufferAttribute } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

/** the biggest side a mesh bake writes (the app's texture ceiling) and the smallest */
export const MESH_BAKE_SIZE = 1024;
export const MESH_BAKE_MIN_SIZE = 64;
/** AO rays per texel: the default and the most a bake may ask for */
export const AO_SAMPLES = 24;
export const AO_SAMPLES_MAX = 128;
/** how far the empty texels around an island take the island's value (shaderBakeCore BAKE_PAD) */
export const MESH_BAKE_PAD = 4;
/** the most triangles a detailed mesh may have (a bigger one is refused, not baked for minutes) */
export const MESH_BAKE_MAX_TRIS = 2_000_000;
/** a cloth with more points than this is not draped (drapeCore.js) */
export const DRAPE_MAX_POINTS = 20_000;

/** the limits, said once (shaderBakeCore: no imports, so the Inspector reads them without the BVH) */
export { MESH_BAKE_LIMITS } from './shaderBakeCore.js';

/**
 * The side to bake at: a power of two from 64 to 1024.
 * @param {number | undefined} asked @returns {number}
 */
export function meshBakeSizeFor(asked) {
	const want = Number.isFinite(asked) && /** @type {number} */ (asked) > 0 ? /** @type {number} */ (asked) : MESH_BAKE_SIZE;
	let size = MESH_BAKE_MIN_SIZE;
	while (size * 2 <= Math.min(want, MESH_BAKE_SIZE)) size *= 2;
	return size;
}

/**
 * Why this pair cannot be baked, or null when it can. In the order a person fixes them.
 * @param {{desktop?: boolean, targetMesh?: boolean, sourceMesh?: boolean, same?: boolean, hasUv?: boolean, hasMaps?: boolean, sourceTris?: number, tiled?: boolean, want?: string[]}} f
 * @returns {string | null}
 */
export function meshBakeRefusal(f) {
	if (!f.desktop) return 'Baking from a detailed mesh works on a desktop only';
	if (!f.targetMesh) return 'The target is not a mesh';
	if (!f.sourceMesh) return 'The detailed object is not a mesh';
	if (f.same && f.want?.includes('normal')) return 'A normal map needs a different detailed mesh; pick one, or bake AO only';
	if (!f.hasUv) return 'The target has no UVs to bake into; unwrap it first';
	if (!f.hasMaps) return 'This material cannot hold normal or AO maps';
	if ((f.sourceTris ?? 0) > MESH_BAKE_MAX_TRIS) return 'The detailed mesh has more than 2 million triangles; decimate it first';
	if (f.tiled) return 'This material has tiling, offset or rotation set; reset them before baking';
	return null;
}

/**
 * A mesh as plain arrays in WORLD space: what the worker gets (transferable, no three objects).
 * @typedef {{position: Float32Array, normal: Float32Array, index: Uint32Array | null, uv?: Float32Array, tangent?: Float32Array | null}} BakeMesh
 */

/**
 * Pull one geometry into world space. `matrix` = the object's matrixWorld (elements). Normals use the normal matrix;
 * a tangent's xyz is a direction (the world matrix's 3x3), its w the handedness (kept, flipped by a mirroring matrix).
 * Missing normals are made (smooth, from the triangles).
 * @param {any} geometry a BufferGeometry @param {ArrayLike<number>} matrix 16 elements
 * @param {{uv?: boolean, slotGroups?: number[] | null}} [opts] `slotGroups` keeps only the triangles of these group indices
 * @returns {BakeMesh}
 */
export function worldMeshOf(geometry, matrix, opts = {}) {
	const pos = geometry.attributes.position;
	const count = pos.count;
	const position = new Float32Array(count * 3);
	const m = matrix;
	for (let i = 0; i < count; i++) {
		const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
		position[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
		position[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
		position[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
	}
	const srcIndex = geometry.index;
	/** @type {number[] | Uint32Array} */
	let tris;
	if (opts.slotGroups && geometry.groups?.length) {
		const want = new Set(opts.slotGroups);
		const out = [];
		for (const g of geometry.groups) {
			if (!want.has(g.materialIndex ?? 0)) continue;
			const end = Math.min(g.start + g.count, srcIndex ? srcIndex.count : count);
			for (let k = g.start; k < end; k++) out.push(srcIndex ? srcIndex.getX(k) : k);
		}
		tris = out;
	} else if (srcIndex) {
		tris = new Uint32Array(srcIndex.count);
		for (let k = 0; k < srcIndex.count; k++) tris[k] = srcIndex.getX(k);
	} else {
		tris = new Uint32Array(count);
		for (let k = 0; k < count; k++) tris[k] = k;
	}
	const index = tris instanceof Uint32Array ? tris : Uint32Array.from(tris);
	const nm = new Matrix3().setFromMatrix4(/** @type {any} */ ({ elements: m })).invert().transpose().elements;
	const normal = new Float32Array(count * 3);
	const nrm = geometry.attributes.normal;
	if (nrm) {
		for (let i = 0; i < count; i++) {
			const x = nrm.getX(i), y = nrm.getY(i), z = nrm.getZ(i);
			setUnit(normal, i, nm[0] * x + nm[3] * y + nm[6] * z, nm[1] * x + nm[4] * y + nm[7] * z, nm[2] * x + nm[5] * y + nm[8] * z);
		}
	} else smoothNormals(position, index, normal);
	/** @type {BakeMesh} */
	const out = { position, normal, index };
	if (opts.uv && geometry.attributes.uv) {
		const uv = geometry.attributes.uv;
		out.uv = new Float32Array(count * 2);
		for (let i = 0; i < count; i++) (out.uv[i * 2] = uv.getX(i)), (out.uv[i * 2 + 1] = uv.getY(i));
		const tan = geometry.attributes.tangent;
		if (tan && tan.itemSize === 4) {
			// mirrored matrix (negative determinant) flips the handedness
			const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
			out.tangent = new Float32Array(count * 4);
			for (let i = 0; i < count; i++) {
				const x = tan.getX(i), y = tan.getY(i), z = tan.getZ(i);
				const tx = m[0] * x + m[4] * y + m[8] * z, ty = m[1] * x + m[5] * y + m[9] * z, tz = m[2] * x + m[6] * y + m[10] * z;
				const l = Math.hypot(tx, ty, tz) || 1;
				out.tangent.set([tx / l, ty / l, tz / l, (tan.getW(i) < 0 ? -1 : 1) * (det < 0 ? -1 : 1)], i * 4);
			}
		} else out.tangent = null;
	}
	return out;
}

/** @param {Float32Array} a @param {number} i @param {number} x @param {number} y @param {number} z */
function setUnit(a, i, x, y, z) {
	const l = Math.hypot(x, y, z) || 1;
	a[i * 3] = x / l;
	a[i * 3 + 1] = y / l;
	a[i * 3 + 2] = z / l;
}

/** area-weighted smooth normals @param {Float32Array} p @param {Uint32Array} index @param {Float32Array} out */
function smoothNormals(p, index, out) {
	out.fill(0);
	for (let t = 0; t + 2 < index.length; t += 3) {
		const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
		const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
		const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
		for (const k of [a, b, c]) (out[k] += nx), (out[k + 1] += ny), (out[k + 2] += nz);
	}
	for (let i = 0; i < out.length / 3; i++) setUnit(out, i, out[i * 3], out[i * 3 + 1], out[i * 3 + 2]);
}

/** a BVH over a BakeMesh @param {BakeMesh} mesh */
export function bvhOf(mesh) {
	return new MeshBVH(geometryOf(mesh));
}

/** a BakeMesh as a three geometry the BVH can index (positions shared, not copied) @param {BakeMesh} mesh */
function geometryOf(mesh) {
	const g = new BufferGeometry();
	g.setAttribute('position', new BufferAttribute(mesh.position, 3));
	g.setIndex(new BufferAttribute(mesh.index ?? Uint32Array.from({ length: mesh.position.length / 3 }, (_, i) => i), 1));
	return g;
}

/**
 * Fixed cosine-weighted directions over the +Z hemisphere (a Fibonacci spiral): the same set for every texel,
 * turned by a per-texel angle, so the result is the same on every run and shows no banding.
 * @param {number} n @returns {Float32Array} xyz triples
 */
export function hemisphereDirections(n) {
	const out = new Float32Array(n * 3);
	const golden = Math.PI * (3 - Math.sqrt(5));
	for (let i = 0; i < n; i++) {
		const r = Math.sqrt((i + 0.5) / n); // cosine weighting: uniform on the disc, lifted to the hemisphere
		const a = i * golden;
		out[i * 3] = r * Math.cos(a);
		out[i * 3 + 1] = r * Math.sin(a);
		out[i * 3 + 2] = Math.sqrt(Math.max(0, 1 - r * r));
	}
	return out;
}

/** a small integer hash -> [0, 1) @param {number} i */
function hash01(i) {
	let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}

/**
 * The texels a triangle covers in UV space: calls `visit(x, y, w0, w1, w2)` for every pixel whose CENTRE is inside
 * (barycentric weights of the three corners). Row 0 is the image's top row: with `flipY` (three's default texture)
 * that is v = 1, without it (a glTF map) v = 0.
 * @param {number[]} uv [u0, v0, u1, v1, u2, v2] @param {number} size @param {boolean} flipY
 * @param {(x: number, y: number, w0: number, w1: number, w2: number) => void} visit
 */
export function rasterUvTriangle(uv, size, flipY, visit) {
	const px = [uv[0] * size, uv[2] * size, uv[4] * size];
	const py = flipY ? [(1 - uv[1]) * size, (1 - uv[3]) * size, (1 - uv[5]) * size] : [uv[1] * size, uv[3] * size, uv[5] * size];
	const area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
	if (!area || !Number.isFinite(area)) return;
	const x0 = Math.max(0, Math.floor(Math.min(px[0], px[1], px[2])));
	const x1 = Math.min(size - 1, Math.ceil(Math.max(px[0], px[1], px[2])));
	const y0 = Math.max(0, Math.floor(Math.min(py[0], py[1], py[2])));
	const y1 = Math.min(size - 1, Math.ceil(Math.max(py[0], py[1], py[2])));
	const eps = -1e-7;
	for (let y = y0; y <= y1; y++) {
		const cy = y + 0.5;
		for (let x = x0; x <= x1; x++) {
			const cx = x + 0.5;
			const w0 = ((px[1] - cx) * (py[2] - cy) - (px[2] - cx) * (py[1] - cy)) / area;
			const w1 = ((px[2] - cx) * (py[0] - cy) - (px[0] - cx) * (py[2] - cy)) / area;
			const w2 = 1 - w0 - w1;
			if (w0 < eps || w1 < eps || w2 < eps) continue;
			visit(x, y, w0, w1, w2);
		}
	}
}

/**
 * World normal -> the texel three's normal map needs to show it, given the frame the shader builds at that point
 * (T, B, N: the shader draws normalize(T*x + B*y + N*z) from the map's xyz). Solved exactly (the frame need not be
 * orthonormal), then normalised, z kept towards the surface.
 * @param {Vector3} n world normal wanted @param {Vector3} T @param {Vector3} B @param {Vector3} N
 * @returns {[number, number, number]} tangent-space xyz in -1..1
 */
export function tangentSpaceOf(n, T, B, N) {
	// solve [T B N] m = n by Cramer's rule
	const det = T.x * (B.y * N.z - B.z * N.y) - B.x * (T.y * N.z - T.z * N.y) + N.x * (T.y * B.z - T.z * B.y);
	if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return [0, 0, 1];
	const x = (n.x * (B.y * N.z - B.z * N.y) - B.x * (n.y * N.z - n.z * N.y) + N.x * (n.y * B.z - n.z * B.y)) / det;
	const y = (T.x * (n.y * N.z - n.z * N.y) - n.x * (T.y * N.z - T.z * N.y) + N.x * (T.y * n.z - T.z * n.y)) / det;
	const z = (T.x * (B.y * n.z - B.z * n.y) - B.x * (T.y * n.z - T.z * n.y) + n.x * (T.y * B.z - T.z * B.y)) / det;
	const l = Math.hypot(x, y, z) || 1;
	return z < 0 ? [x / l, y / l, Math.max(0, z) / l] : [x / l, y / l, z / l];
}

/**
 * Bake normal and/or AO maps of `target` from `source`. Both in world space (worldMeshOf). Returns RGBA images, top
 * row first, with alpha 0 where no triangle drew (the caller pads: shaderBakeCore padIslands).
 * `distance` = how far along the target normal (both ways) a ray looks for the detailed surface;
 * `aoDistance` = how far an AO ray looks for something in the way.
 * `flipY` = the map will be shown flipped on upload (three's default); a glTF-style map (false) also stores its
 * green channel inverted, matching alignNormalScale's negative normalScale.y when the mesh has no tangents.
 * @param {{target: BakeMesh, source: BakeMesh, near?: BakeMesh | null, size: number, want: string[], distance?: number, aoDistance?: number,
 *   samples?: number, flipY?: boolean, rows?: [number, number], progress?: (done: number) => void}} job
 * `near` = the other objects around it: they shade it too (AO only).
 * A distance of 0 or less (or absent) is worked out: bakeReach.
 * @returns {Promise<{normal?: Uint8ClampedArray, ao?: Uint8ClampedArray, covered: number, hits: number, rays: number, distance: number, aoDistance: number, ms: number}>}
 */
export async function bakeMeshMaps(job) {
	const t0 = Date.now();
	const { target, source, size } = job;
	const flipY = job.flipY !== false;
	const wantNormal = job.want.includes('normal');
	const wantAo = job.want.includes('ao');
	const samples = Math.max(1, Math.min(AO_SAMPLES_MAX, Math.round(job.samples ?? AO_SAMPLES)));
	const bvh = bvhOf(source);
	const reach = bakeReach(bvh, source, job.target);
	const distance = (job.distance ?? 0) > 0 ? /** @type {number} */ (job.distance) : reach.distance;
	const aoDistance = (job.aoDistance ?? 0) > 0 ? /** @type {number} */ (job.aoDistance) : reach.aoDistance;
	const sp = source.position, sn = source.normal;
	const tp = target.position, tn = target.normal, tuv = /** @type {Float32Array} */ (target.uv), tt = target.tangent;
	const ti = target.index ?? Uint32Array.from({ length: tp.length / 3 }, (_, i) => i);
	const rowFrom = job.rows?.[0] ?? 0, rowTo = job.rows?.[1] ?? size;
	const normal = wantNormal ? new Uint8ClampedArray(size * size * 4) : undefined;
	const ao = wantAo ? new Uint8ClampedArray(size * size * 4) : undefined;
	const eps = Math.min(Math.max(aoDistance, distance), radiusOf(source.position)) * 1e-3 + 1e-6;
	const openShare = openSampler(job.near ? [bvh, bvhOf(job.near)] : [bvh], samples, aoDistance, eps);
	const done = new Uint8Array(size * size);
	const ray = new Ray();
	const P = new Vector3(), N = new Vector3(), T = new Vector3(), B = new Vector3(), H = new Vector3(), HN = new Vector3();
	const e1 = new Vector3(), e2 = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), d = new Vector3();
	const u1 = new Vector3(), v1 = new Vector3();
	let covered = 0, hits = 0, rays = 0;
	for (let t = 0; t + 2 < ti.length; t += 3) {
		const i0 = ti[t], i1 = ti[t + 1], i2 = ti[t + 2];
		const uv = [tuv[i0 * 2], tuv[i0 * 2 + 1], tuv[i1 * 2], tuv[i1 * 2 + 1], tuv[i2 * 2], tuv[i2 * 2 + 1]];
		// the triangle's frame as three's perturbNormal2Arb sees it: dp/du and dp/dv (no tangent attribute)
		a.fromArray(tp, i0 * 3);
		e1.fromArray(tp, i1 * 3).sub(a);
		e2.fromArray(tp, i2 * 3).sub(a);
		const du1 = uv[2] - uv[0], dv1 = uv[3] - uv[1], du2 = uv[4] - uv[0], dv2 = uv[5] - uv[1];
		const r = du1 * dv2 - du2 * dv1;
		if (!r) continue;
		u1.copy(e1).multiplyScalar(dv2).addScaledVector(e2, -dv1).divideScalar(r); // dp/du
		v1.copy(e2).multiplyScalar(du1).addScaledVector(e1, -du2).divideScalar(r); // dp/dv
		rasterUvTriangle(uv, size, flipY, (x, y, w0, w1, w2) => {
			if (y < rowFrom || y >= rowTo) return;
			// a texel on an edge two triangles share is baked once (the first triangle's)
			if (done[y * size + x]) return;
			done[y * size + x] = 1;
			const o = (y * size + x) * 4;
			P.set(0, 0, 0).addScaledVector(a.fromArray(tp, i0 * 3), w0).addScaledVector(b.fromArray(tp, i1 * 3), w1).addScaledVector(c.fromArray(tp, i2 * 3), w2);
			N.set(0, 0, 0).addScaledVector(a.fromArray(tn, i0 * 3), w0).addScaledVector(b.fromArray(tn, i1 * 3), w1).addScaledVector(c.fromArray(tn, i2 * 3), w2).normalize();
			covered++;
			// find the detailed surface: from outside the cage, inwards along the normal
			ray.origin.copy(P).addScaledVector(N, distance);
			ray.direction.copy(N).negate();
			rays++;
			const hit = bvh.raycastFirst(ray, DoubleSide, 0, distance * 2);
			if (hit && hit.face) {
				hits++;
				H.copy(hit.point);
				const f = hit.face;
				// the detailed normal, smooth: the hit's barycentric weights over its corners' normals
				a.fromArray(sp, f.a * 3);
				b.fromArray(sp, f.b * 3);
				c.fromArray(sp, f.c * 3);
				barycentric(H, a, b, c, d);
				HN.set(0, 0, 0)
					.addScaledVector(a.fromArray(sn, f.a * 3), d.x)
					.addScaledVector(b.fromArray(sn, f.b * 3), d.y)
					.addScaledVector(c.fromArray(sn, f.c * 3), d.z)
					.normalize();
				if (HN.dot(N) < 0 && f.normal && f.normal.dot(N) < 0) HN.negate(); // a flipped-winding detailed mesh
			} else {
				H.copy(P);
				HN.copy(N);
			}
			if (normal) {
				if (tt) {
					// the mesh has tangents: three reads them (USE_TANGENT) and normalScale is not flipped
					T.set(0, 0, 0).addScaledVector(a.fromArray(tt, i0 * 4), w0).addScaledVector(b.fromArray(tt, i1 * 4), w1).addScaledVector(c.fromArray(tt, i2 * 4), w2);
					T.addScaledVector(N, -T.dot(N)).normalize();
					B.crossVectors(N, T).multiplyScalar(tt[i0 * 4 + 3] < 0 ? -1 : 1);
				} else {
					// perturbNormal2Arb: T and B are dp/du and dp/dv made perpendicular to N, one shared scale
					T.copy(u1).addScaledVector(N, -u1.dot(N));
					B.copy(v1).addScaledVector(N, -v1.dot(N));
					const s = 1 / Math.sqrt(Math.max(T.lengthSq(), B.lengthSq()) || 1);
					T.multiplyScalar(s);
					B.multiplyScalar(s);
				}
				const [nx, ny, nz] = tangentSpaceOf(HN, T, B, N);
				// glTF-style map, no tangents: the app shows it with normalScale.y < 0 (alignNormalScale), so store -y
				const gy = !flipY && !tt ? -ny : ny;
				normal[o] = Math.round((nx * 0.5 + 0.5) * 255);
				normal[o + 1] = Math.round((gy * 0.5 + 0.5) * 255);
				normal[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
				normal[o + 3] = 255;
			}
			if (ao) {
				const v = Math.round(openShare(H, HN, y * size + x) * 255);
				// three reads AO from the red channel; grey keeps the image readable
				ao[o] = ao[o + 1] = ao[o + 2] = v;
				ao[o + 3] = 255;
				rays += samples;
			}
		});
		if (job.progress && (t / 3) % 256 === 0) job.progress(t / ti.length);
	}
	return { normal, ao, covered, hits, rays, distance, aoDistance, ms: Date.now() - t0 };
}

/**
 * How open the hemisphere over a surface point is (1 = nothing in the way within `far`), against every BVH given.
 * The directions are turned by `seed`, so the result is the same on every run and shows no banding.
 * @param {any[]} bvhs @param {number} samples @param {number} far @param {number} eps
 * @returns {(at: Vector3, n: Vector3, seed: number) => number}
 */
export function openSampler(bvhs, samples, far, eps) {
	const dirs = hemisphereDirections(samples);
	const ray = new Ray();
	const e1 = new Vector3(), e2 = new Vector3();
	return (at, n, seed) => {
		const ang = hash01(seed) * Math.PI * 2;
		const cs = Math.cos(ang), sn = Math.sin(ang);
		// an orthonormal basis around n
		if (Math.abs(n.x) > 0.9) e1.set(0, 1, 0);
		else e1.set(1, 0, 0);
		e1.addScaledVector(n, -e1.dot(n)).normalize();
		e2.crossVectors(n, e1);
		ray.origin.copy(at).addScaledVector(n, eps);
		let open = 0;
		for (let k = 0; k < samples; k++) {
			const lx = dirs[k * 3], ly = dirs[k * 3 + 1], lz = dirs[k * 3 + 2];
			ray.direction.set(0, 0, 0).addScaledVector(e1, lx * cs - ly * sn).addScaledVector(e2, lx * sn + ly * cs).addScaledVector(n, lz);
			if (!bvhs.some((b) => b.raycastFirst(ray, DoubleSide, 0, far))) open++;
		}
		return open / samples;
	};
}

/**
 * Soft shading at every vertex of a mesh (no UVs needed): how open each one is, 0..1. Vertices at one place with one
 * normal get one value, so a split seam does not show.
 * With `end` (a performance.now()) it stops there and gives `open: null`.
 * @template {number | undefined} [E=undefined]
 * @param {{target: BakeMesh, near?: BakeMesh | null, samples?: number, aoDistance?: number, end?: E}} job
 * @returns {{open: E extends number ? Float32Array | null : Float32Array, aoDistance: number}}
 */
export function bakeVertexAo(job) {
	const { target } = job;
	const bvh = bvhOf(target);
	const aoDistance = (job.aoDistance ?? 0) > 0 ? /** @type {number} */ (job.aoDistance) : aoReachOf(target.position);
	const samples = Math.max(1, Math.min(AO_SAMPLES_MAX, Math.round(job.samples ?? 64)));
	const openAt = openSampler(job.near ? [bvh, bvhOf(job.near)] : [bvh], samples, aoDistance, Math.min(aoDistance, radiusOf(target.position)) * 1e-3 + 1e-6);
	const p = target.position, n = target.normal;
	const open = new Float32Array(p.length / 3);
	const P = new Vector3(), N = new Vector3();
	/** @type {Map<string, number>} */
	const seen = new Map();
	const q = Math.min(aoDistance, radiusOf(p)) * 1e-3;
	for (let i = 0; i < open.length; i++) {
		if (job.end !== undefined && (i & 255) === 0 && performance.now() > job.end) return { open: /** @type {any} */ (null), aoDistance };
		P.fromArray(p, i * 3);
		N.fromArray(n, i * 3);
		const key = [P.x, P.y, P.z].map((v) => Math.round(v / q)).join() + '|' + [N.x, N.y, N.z].map((v) => Math.round(v * 50)).join();
		let v = seen.get(key);
		if (v === undefined) seen.set(key, (v = openAt(P, N, seen.size)));
		open[i] = v;
	}
	return { open: /** @type {any} */ (open), aoDistance };
}

/**
 * The share of a mesh's area in triangles too long to carry shading from corner to corner (an edge over twice the
 * reach): a plain box would turn grey all over instead of darkening at its foot.
 * @param {BakeMesh} mesh @param {number} reach
 */
export function coarseShare(mesh, reach) {
	const p = mesh.position, ix = mesh.index;
	if (!ix) return 0;
	const a = new Vector3(), b = new Vector3(), c = new Vector3(), u = new Vector3();
	let all = 0, coarse = 0;
	for (let t = 0; t + 2 < ix.length; t += 3) {
		a.fromArray(p, ix[t] * 3);
		b.fromArray(p, ix[t + 1] * 3);
		c.fromArray(p, ix[t + 2] * 3);
		const long = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
		const area = u.subVectors(b, a).cross(c.sub(a)).length();
		all += area;
		if (long > reach * 2) coarse += area;
	}
	return all ? coarse / all : 0;
}

/** half the diagonal of the box around the points @param {Float32Array} p */
function radiusOf(p) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < p.length; i += 3)
		for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], p[i + k])), (hi[k] = Math.max(hi[k], p[i + k]));
	return Math.max(1e-6, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2);
}

/** how far an AO ray looks when nobody says: a fifth of the radius @param {Float32Array} p */
export const aoReachOf = (p) => radiusOf(p) * 0.2;

/** barycentric weights of p in triangle (a, b, c), into out.xyz @param {Vector3} p @param {Vector3} a @param {Vector3} b @param {Vector3} c @param {Vector3} out */
function barycentric(p, a, b, c, out) {
	const v0x = b.x - a.x, v0y = b.y - a.y, v0z = b.z - a.z;
	const v1x = c.x - a.x, v1y = c.y - a.y, v1z = c.z - a.z;
	const v2x = p.x - a.x, v2y = p.y - a.y, v2z = p.z - a.z;
	const d00 = v0x * v0x + v0y * v0y + v0z * v0z, d01 = v0x * v1x + v0y * v1y + v0z * v1z, d11 = v1x * v1x + v1y * v1y + v1z * v1z;
	const d20 = v2x * v0x + v2y * v0y + v2z * v0z, d21 = v2x * v1x + v2y * v1y + v2z * v1z;
	const den = d00 * d11 - d01 * d01;
	if (!den) return out.set(1, 0, 0);
	const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
	return out.set(1 - v - w, v, w);
}

/**
 * The distances a bake needs when none is given. `distance`: the farthest any target corner is from the detailed
 * surface, plus a quarter (so a ray from outside the cage meets it), never under 0.1 % of the detailed mesh's size.
 * `aoDistance`: a fifth of the detailed mesh's radius (creases and contact, not the whole object's shadow).
 * Every worker works these out alike, so the bands agree.
 * @param {any} bvh @param {BakeMesh} source @param {BakeMesh} target @returns {{distance: number, aoDistance: number}}
 */
export function bakeReach(bvh, source, target) {
	const radius = radiusOf(source.position);
	const p = new Vector3();
	/** @type {any} */
	const hit = {};
	let far = 0;
	const tp = target.position;
	// at most ~20k corners: enough to find the gap, cheap on a dense target
	const step = Math.max(1, Math.floor(tp.length / 3 / 20000));
	for (let i = 0; i < tp.length / 3; i += step) {
		p.fromArray(tp, i * 3);
		if (bvh.closestPointToPoint(p, hit, 0, radius * 2)) far = Math.max(far, hit.distance);
		else far = Math.max(far, radius * 2);
	}
	return { distance: Math.max(far * 1.25, radius * 1e-3), aoDistance: radius * 0.2 };
}

/**
 * Merge row bands baked by several workers (each wrote only its rows) into one image. In place into the first.
 * @param {Uint8ClampedArray[]} parts @param {[number, number][]} rows @param {number} size
 */
export function mergeRowBands(parts, rows, size) {
	const out = parts[0];
	for (let p = 1; p < parts.length; p++) out.set(parts[p].subarray(rows[p][0] * size * 4, rows[p][1] * size * 4), rows[p][0] * size * 4);
	return out;
}

/**
 * Row bands for `n` workers: by covered texels would be fairer, but equal rows keep the merge trivial.
 * @param {number} size @param {number} n @returns {[number, number][]}
 */
export function rowBands(size, n) {
	const k = Math.max(1, Math.min(n, size));
	/** @type {[number, number][]} */
	const out = [];
	for (let i = 0; i < k; i++) out.push([Math.floor((i * size) / k), Math.floor(((i + 1) * size) / k)]);
	return out;
}
