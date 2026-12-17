// SPIKE (light-probes-spike): a fixed light-probe grid baked ONCE, sampled per object.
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
// Probes inside geometry (most rays hit back faces) are marked invalid; sampling skips them and
// renormalises the trilinear weights, which is what stops dark leaks from inside walls.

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

/** three's SphericalHarmonics3.getBasisAt, into `b` (9) */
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

/** three's shGetIrradianceAt (the GLSL), for tests: irradiance at unit normal n from sh (27, offset o) */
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

/**
 * Bake every probe of `grid` (or the range [from, to)). Returns per-probe SH (27 floats each) and
 * validity (1 = usable). Stops early past `deadline` (ms from now()), returning how many it did.
 * @param {{ bvh: import('./bakeTraceCore.js').Bvh, albedo: Float32Array, lights: import('./bakeKernelCore.js').BakeLight[],
 *   dirs: Float32Array, bias: number, far: number }} scene
 * @param {{ origin: number[], step: number[], dims: number[], count: number }} grid
 * @param {Float32Array} sh out, count*27 @param {Uint8Array} valid out, count
 * @param {number} [from] @param {number} [to] @param {number} [deadline] @param {() => number} [now]
 */
export function bakeProbes(scene, grid, sh, valid, from = 0, to = grid.count, deadline = Infinity, now = () => 0) {
	const { bvh, albedo, lights, dirs, bias, far } = scene;
	const rays = dirs.length / 3;
	const direct = new Float64Array(3);
	const N = new Float32Array(3);
	const b = new Float32Array(9);
	const [nx, ny] = grid.dims;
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
		valid[p] = back > rays * 0.25 ? 0 : 1;
		void hits;
	}
	return to - from;
}

/**
 * Trilinear sample of the grid at a world point, into `out` (27). Invalid probes are skipped and
 * the remaining weights renormalised; with no valid corner the nearest valid probe of the cell
 * block is not searched (spike): `out` is zero. Returns the weight that was used (0..1).
 * @param {{ origin: number[], step: number[], dims: number[] }} grid @param {Float32Array} sh @param {Uint8Array} valid
 * @param {number} x @param {number} y @param {number} z @param {Float32Array} out
 */
export function sampleProbes(grid, sh, valid, x, y, z, out) {
	for (let k = 0; k < 27; k++) out[k] = 0;
	const [nx, ny, nz] = grid.dims;
	const f = [x, y, z].map((v, a) => {
		const s = grid.step[a] > 0 ? (v - grid.origin[a]) / grid.step[a] : 0;
		return Math.min(grid.dims[a] - 1.0001, Math.max(0, s));
	});
	const i0 = f.map(Math.floor);
	const t = f.map((v, a) => v - i0[a]);
	let wsum = 0;
	for (let c = 0; c < 8; c++) {
		const cx = Math.min(nx - 1, i0[0] + (c & 1)), cy = Math.min(ny - 1, i0[1] + ((c >> 1) & 1)), cz = Math.min(nz - 1, i0[2] + ((c >> 2) & 1));
		const p = cx + cy * nx + cz * nx * ny;
		if (!valid[p]) continue;
		const wgt = (c & 1 ? t[0] : 1 - t[0]) * ((c >> 1) & 1 ? t[1] : 1 - t[1]) * ((c >> 2) & 1 ? t[2] : 1 - t[2]);
		if (!(wgt > 0)) continue;
		wsum += wgt;
		const o = p * 27;
		for (let k = 0; k < 27; k++) out[k] += sh[o + k] * wgt;
	}
	if (wsum > 0 && wsum < 1) for (let k = 0; k < 27; k++) out[k] /= wsum;
	return wsum;
}
