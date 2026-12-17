// LIGHT PROBES: a fixed light-probe grid baked ONCE (in the Bake light run), sampled per moving object.
// ZERO three.js imports (runs in a Worker and in node tests), built on the lightmap bake's tracer.
//
// WHAT IS BAKED: at each grid point, the RADIANCE arriving from every direction after ONE BOUNCE
// of the scene's direct lights (the same quantity the lightmap's LIGHT half holds, but for a point
// in the air, not a surface). A ray that hits a surface brings back that surface's Lambert exitant
// radiance albedo * E_direct / PI; a ray that escapes brings back 0, because the live sky, ambient
// and HDRI are already drawn in real time (nothing counted twice). The radiance is projected onto
// spherical harmonics L2 (9 coefficients x rgb = 27 floats) in three's SphericalHarmonics3 layout,
// so three's own shGetIrradianceAt() turns it into irradiance at a normal.
//
// Each probe has one FLAGS byte: VALID (a probe inside geometry, where most rays hit back faces, is
// not), and one BLOCKED bit per axis: something solid lies between it and its +x / +y / +z neighbour.
// Sampling skips invalid corners and corners it cannot reach from the nearest valid corner without
// crossing a blocked edge, then renormalises the weights: that stops dark leaks out of walls and
// light leaking through a thin wall into the room behind it.
//
// THE BLOB (Explorer content, rides the bake record as `probes.hash`): a 16-byte header
// ('TPLP', version, count), count * 27 float16 SH numbers, then count flag bytes. Little-endian.

import { traceFirst, hit, faceNormal } from './bakeTraceCore.js';
import { directAt } from './bakeKernelCore.js';

/** n directions spread evenly over the sphere (Fibonacci), xyz * n @param {number} n */
export function sphereDirs(n) {
	const out = new Float32Array(n * 3);
	const ga = Math.PI * (3 - Math.sqrt(5));
	for (let i = 0; i < n; i++) {
		const y = 1 - ((i + 0.5) / n) * 2;
		const r = Math.sqrt(Math.max(0, 1 - y * y));
		const phi = i * ga;
		out[i * 3] = Math.cos(phi) * r;
		out[i * 3 + 1] = y;
		out[i * 3 + 2] = Math.sin(phi) * r;
	}
	return out;
}

/** three's SphericalHarmonics3.getBasisAt, into `b` (9) @param {number} x @param {number} y @param {number} z @param {Float32Array} b */
export function shBasis(x, y, z, b) {
	b[0] = 0.282095;
	b[1] = 0.488603 * y;
	b[2] = 0.488603 * z;
	b[3] = 0.488603 * x;
	b[4] = 1.092548 * x * y;
	b[5] = 1.092548 * y * z;
	b[6] = 0.315392 * (3 * z * z - 1);
	b[7] = 1.092548 * x * z;
	b[8] = 0.546274 * (x * x - y * y);
	return b;
}

/**
 * three's shGetIrradianceAt (the GLSL), for tests: irradiance at unit normal n from sh (27, offset o)
 * @param {ArrayLike<number>} sh @param {number} o @param {number} x @param {number} y @param {number} z @param {number[]} out
 */
export function shIrradiance(sh, o, x, y, z, out) {
	const k = [
		0.886227,
		2 * 0.511664 * y,
		2 * 0.511664 * z,
		2 * 0.511664 * x,
		2 * 0.429043 * x * y,
		2 * 0.429043 * y * z,
		0.743125 * z * z - 0.247708,
		2 * 0.429043 * x * z,
		0.429043 * (x * x - y * y)
	];
	out[0] = out[1] = out[2] = 0;
	for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) out[c] += sh[o + i * 3 + c] * k[i];
	return out;
}

/**
 * A regular grid over the given bounds, `spacing` metres apart, shrunk (spacing grows) until it
 * holds at most `maxProbes`. Points sit `lift` above min.y so the bottom layer is not in the floor.
 * @param {{ min: number[], max: number[] }} bounds @param {number} spacing @param {number} maxProbes @param {number} [lift]
 * @returns {{ origin: number[], step: number[], dims: number[], count: number }}
 */
export function planProbeGrid(bounds, spacing, maxProbes, lift = 0.25) {
	const min = [bounds.min[0], bounds.min[1] + lift, bounds.min[2]];
	const size = [0, 1, 2].map((a) => Math.max(0, bounds.max[a] - min[a]));
	let s = Math.max(1e-3, spacing);
	for (;;) {
		const dims = size.map((v) => Math.max(2, Math.ceil(v / s) + 1));
		const count = dims[0] * dims[1] * dims[2];
		if (count <= maxProbes || s > 1e4) {
			const step = size.map((v, a) => (dims[a] > 1 ? v / (dims[a] - 1) : 0));
			return { origin: min, step, dims, count };
		}
		s *= 1.1;
	}
}

export const PROBE_VALID = 1;
/** BLOCKED bit for the edge to the +x (axis 0), +y (1), +z (2) neighbour */
export const PROBE_BLOCKED = /** @type {const} */ ([2, 4, 8]);

/**
 * Bake every probe of `grid` (or the range [from, to)). Returns per-probe SH (27 floats each) and
 * flags (PROBE_VALID, PROBE_BLOCKED per axis). Stops early past `deadline` (ms from now()), returning how many it did.
 * @param {{ bvh: import('./bakeTraceCore.js').Bvh, albedo: Float32Array, lights: import('./bakeKernelCore.js').BakeLight[],
 *   dirs: Float32Array, bias: number, far: number }} scene
 * @param {{ origin: number[], step: number[], dims: number[], count: number }} grid
 * @param {Float32Array} sh out, count*27 @param {Uint8Array} valid out, count: flags
 * @param {number} [from] @param {number} [to] @param {number} [deadline] @param {() => number} [now]
 */
export function bakeProbes(scene, grid, sh, valid, from = 0, to = grid.count, deadline = Infinity, now = () => 0) {
	const { bvh, albedo, lights, dirs, bias, far } = scene;
	const rays = dirs.length / 3;
	const direct = new Float64Array(3);
	const N = new Float32Array(3);
	const b = new Float32Array(9);
	const [nx, ny, nz] = grid.dims;
	const w = (4 * Math.PI) / rays; // Monte Carlo weight for a uniform sphere
	for (let p = from; p < to; p++) {
		if ((p & 15) === 0 && p > from && now() > deadline) return p - from;
		const ix = p % nx, iy = Math.floor(p / nx) % ny, iz = Math.floor(p / (nx * ny));
		const px = grid.origin[0] + ix * grid.step[0];
		const py = grid.origin[1] + iy * grid.step[1];
		const pz = grid.origin[2] + iz * grid.step[2];
		const o = p * 27;
		for (let k = 0; k < 27; k++) sh[o + k] = 0;
		let back = 0, hits = 0;
		for (let r = 0; r < rays; r++) {
			const dx = dirs[r * 3], dy = dirs[r * 3 + 1], dz = dirs[r * 3 + 2];
			if (!traceFirst(bvh, px, py, pz, dx, dy, dz, far)) continue;
			hits++;
			const t = hit.t, tri = hit.tri;
			faceNormal(bvh.tris, tri, N);
			let hnx = N[0], hny = N[1], hnz = N[2];
			if (hnx * dx + hny * dy + hnz * dz > 0) {
				// we see the back of this triangle: we are likely inside something closed
				back++;
				hnx = -hnx;
				hny = -hny;
				hnz = -hnz;
			}
			if (!lights.length) continue;
			directAt(bvh, lights, px + dx * t, py + dy * t, pz + dz * t, hnx, hny, hnz, bias, far, direct);
			const lr = (albedo[tri * 3] * direct[0]) / Math.PI;
			const lg = (albedo[tri * 3 + 1] * direct[1]) / Math.PI;
			const lb = (albedo[tri * 3 + 2] * direct[2]) / Math.PI;
			if (!(lr + lg + lb > 0)) continue;
			shBasis(dx, dy, dz, b);
			for (let k = 0; k < 9; k++) {
				const f = b[k] * w;
				sh[o + k * 3] += lr * f;
				sh[o + k * 3 + 1] += lg * f;
				sh[o + k * 3 + 2] += lb * f;
			}
		}
		// thin-sided pieces (single-sided planes) also give back hits, so only call a probe buried
		// when a clear share of ALL rays hit back faces
		let flags = back > rays * 0.25 ? 0 : PROBE_VALID;
		void hits;
		// thin walls: is the straight line to each + neighbour clear?
		const idx = [ix, iy, iz], n = [nx, ny, nz];
		for (let a = 0; a < 3; a++) {
			if (idx[a] + 1 >= n[a] || !(grid.step[a] > 0)) continue;
			const len = grid.step[a];
			const d = [0, 0, 0];
			d[a] = 1;
			// both ways: a ray starting on a surface could slip past it in one direction
			const qx = px + d[0] * len, qy = py + d[1] * len, qz = pz + d[2] * len;
			const reach = len - bias * 2;
			if (reach > 0 && (traceFirst(bvh, px, py, pz, d[0], d[1], d[2], reach, true) || traceFirst(bvh, qx, qy, qz, -d[0], -d[1], -d[2], reach, true))) flags |= PROBE_BLOCKED[a];
		}
		valid[p] = flags;
	}
	return to - from;
}

/**
 * Trilinear sample of the grid at a world point, into `out` (27). Invalid corners are skipped; so are
 * corners the NEAREST valid corner cannot reach along the cell's edges without crossing a blocked one
 * (a wall between them). The remaining weights are renormalised. With no usable corner `out` is zero.
 * Returns the weight that was used (0..1).
 * @param {{ origin: number[], step: number[], dims: number[] }} grid @param {Float32Array} sh @param {Uint8Array} flags
 * @param {number} x @param {number} y @param {number} z @param {Float32Array} out
 */
export function sampleProbes(grid, sh, flags, x, y, z, out) {
	for (let k = 0; k < 27; k++) out[k] = 0;
	const [nx, ny, nz] = grid.dims;
	const f = [x, y, z].map((v, a) => {
		const s = grid.step[a] > 0 ? (v - grid.origin[a]) / grid.step[a] : 0;
		return Math.min(grid.dims[a] - 1.0001, Math.max(0, s));
	});
	const i0 = f.map(Math.floor);
	const t = f.map((v, a) => v - i0[a]);
	const probe = new Int32Array(8);
	const wgt = new Float64Array(8);
	let anchor = -1;
	for (let c = 0; c < 8; c++) {
		const cx = Math.min(nx - 1, i0[0] + (c & 1)), cy = Math.min(ny - 1, i0[1] + ((c >> 1) & 1)), cz = Math.min(nz - 1, i0[2] + ((c >> 2) & 1));
		probe[c] = cx + cy * nx + cz * nx * ny;
		wgt[c] = (c & 1 ? t[0] : 1 - t[0]) * ((c >> 1) & 1 ? t[1] : 1 - t[1]) * ((c >> 2) & 1 ? t[2] : 1 - t[2]);
		if (flags[probe[c]] & PROBE_VALID && (anchor < 0 || wgt[c] > wgt[anchor])) anchor = c;
	}
	if (anchor < 0) return 0;
	// flood from the anchor over the cell's 12 edges, through valid corners only
	let reached = 1 << anchor;
	const stack = [anchor];
	while (stack.length) {
		const c = /** @type {number} */ (stack.pop());
		for (let a = 0; a < 3; a++) {
			const d = c ^ (1 << a);
			if (reached & (1 << d)) continue;
			if (probe[d] === probe[c]) continue; // clamped at the grid's edge: the same probe
			const lower = c & (1 << a) ? d : c;
			if (flags[probe[lower]] & PROBE_BLOCKED[a]) continue;
			if (!(flags[probe[d]] & PROBE_VALID)) continue;
			reached |= 1 << d;
			stack.push(d);
		}
	}
	let wsum = 0;
	for (let c = 0; c < 8; c++) {
		if (!(reached & (1 << c)) || !(wgt[c] > 0)) continue;
		wsum += wgt[c];
		const o = probe[c] * 27;
		for (let k = 0; k < 27; k++) out[k] += sh[o + k] * wgt[c];
	}
	if (wsum > 0 && wsum < 1) for (let k = 0; k < 27; k++) out[k] /= wsum;
	return wsum;
}

/** the grid bounds of a triangle soup (9 floats per triangle) @param {Float32Array} tris */
export function boundsOfTris(tris) {
	const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < tris.length; i += 3)
		for (let a = 0; a < 3; a++) {
			const v = tris[i + a];
			if (v < min[a]) min[a] = v;
			if (v > max[a]) max[a] = v;
		}
	return { min, max };
}

// ---- float16 + the blob -------------------------------------------------------------------------

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** float -> IEEE half bits (round to nearest, overflow to the largest finite, NaN to 0) @param {number} v */
export function toHalf(v) {
	if (!Number.isFinite(v)) return v > 0 ? 0x7bff : v < 0 ? 0xfbff : 0;
	f32[0] = v;
	const x = u32[0];
	const sign = (x >>> 16) & 0x8000;
	const e = (x >>> 23) & 0xff;
	let m = x & 0x7fffff;
	if (e < 103) return sign; // too small even for a subnormal half
	if (e > 142) return sign | 0x7bff; // past 65504: clamp
	if (e < 113) {
		// subnormal half
		m |= 0x800000;
		const shift = 126 - e;
		let h = m >> shift;
		if ((m >> (shift - 1)) & 1) h++;
		return sign | h;
	}
	let h = ((e - 112) << 10) | (m >> 13);
	if (m & 0x1000) h++; // round (may carry into the exponent, which is still right)
	return sign | Math.min(h, 0x7bff);
}
/** IEEE half bits -> float @param {number} h */
export function fromHalf(h) {
	const s = h & 0x8000 ? -1 : 1;
	const e = (h >> 10) & 0x1f;
	const m = h & 0x3ff;
	if (e === 0) return s * m * 2 ** -24;
	if (e === 31) return 0; // NaN / Infinity: never reaches the uniform
	return s * (1 + m / 1024) * 2 ** (e - 15);
}

const MAGIC = 0x504c5054; // 'TPLP' little-endian
export const PROBE_BLOB_VERSION = 1;

/** pack a baked grid into the blob @param {Float32Array} sh count*27 @param {Uint8Array} flags count @returns {ArrayBuffer} */
export function packProbeBlob(sh, flags) {
	const count = flags.length;
	const buf = new ArrayBuffer(16 + count * 27 * 2 + count);
	const dv = new DataView(buf);
	dv.setUint32(0, MAGIC, true);
	dv.setUint32(4, PROBE_BLOB_VERSION, true);
	dv.setUint32(8, count, true);
	for (let i = 0; i < count * 27; i++) dv.setUint16(16 + i * 2, toHalf(sh[i]), true);
	new Uint8Array(buf, 16 + count * 54, count).set(flags);
	return buf;
}

/**
 * read a blob back; null when it is not one, or its count is not `expect` (the record's dims)
 * @param {ArrayBuffer} buf @param {number} [expect] @returns {{ sh: Float32Array, flags: Uint8Array } | null}
 */
export function unpackProbeBlob(buf, expect) {
	if (!buf || buf.byteLength < 16) return null;
	const dv = new DataView(buf);
	if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) > PROBE_BLOB_VERSION) return null;
	const count = dv.getUint32(8, true);
	if ((expect !== undefined && count !== expect) || buf.byteLength < 16 + count * 55) return null;
	const sh = new Float32Array(count * 27);
	for (let i = 0; i < count * 27; i++) {
		const v = fromHalf(dv.getUint16(16 + i * 2, true));
		sh[i] = Number.isFinite(v) ? Math.max(-65504, Math.min(65504, v)) : 0;
	}
	const flags = new Uint8Array(buf.slice(16 + count * 54, 16 + count * 55));
	return { sh, flags };
}
