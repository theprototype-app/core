// B1 SETTLE INTO THE GROUND, the pure half: no three.js, no DOM, no stores (unit-tested in tests/unit/settle).
// Metres, y up, world space. A thing is a flat list of world triangles; the ground is one too. The answer is one mesh,
// the PATCH: earth banked up against each thing, bare damp soil, a dark line where they meet, crumbs and blades of
// grass. Its rim sinks under the real ground and wears the ground's own colour there, so no edge shows.

export const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));
/** smoothstep */
export const ss = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ v) => {
	const t = clamp((v - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};
const hash = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ s) => {
	let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 974711)) | 0;
	n = Math.imul(n ^ (n >>> 13), 1274126177);
	return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
};
/** value noise, -1..1 @param {number} x @param {number} z @param {number} [s] */
export function noise2(x, z, s = 0) {
	const i = Math.floor(x);
	const j = Math.floor(z);
	const u = x - i;
	const v = z - j;
	const a = u * u * (3 - 2 * u);
	const b = v * v * (3 - 2 * v);
	return ((hash(i, j, s) * (1 - a) + hash(i + 1, j, s) * a) * (1 - b) + (hash(i, j + 1, s) * (1 - a) + hash(i + 1, j + 1, s) * a) * b) * 2 - 1;
}
/** three octaves of it @param {number} x @param {number} z @param {number} [s] */
export const fbm2 = (x, z, s = 0) => 0.57 * noise2(x, z, s) + 0.29 * noise2(x * 2.03 + 5.1, z * 2.03 - 3.7, s + 17) + 0.14 * noise2(x * 4.1 - 2.2, z * 4.1 + 1.3, s + 34);

/** a small repeatable random @param {number} seed */
export function random(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = Math.imul(a ^ (a >>> 15), a | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Squared distance transform of one row (Felzenszwalb + Huttenlocher).
 * @param {Float64Array} f @param {number} n @param {Float64Array} out @param {Int32Array} v @param {Float64Array} z
 */
function edt1(f, n, out, v, z) {
	let k = 0;
	v[0] = 0;
	z[0] = -1e20;
	z[1] = 1e20;
	for (let q = 1; q < n; q++) {
		let s;
		do {
			const p = v[k];
			s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p);
		} while (s <= z[k] && --k > -1);
		k++;
		v[k] = q;
		z[k] = s;
		z[k + 1] = 1e20;
	}
	k = 0;
	for (let q = 0; q < n; q++) {
		while (z[k + 1] < q) k++;
		const d = q - v[k];
		out[q] = d * d + f[v[k]];
	}
}

/** Distance (cells) to the nearest cell with `inside` 1. @param {Uint8Array} inside @param {number} w @param {number} h @returns {Float32Array} */
export function distance(inside, w, h) {
	const g = new Float64Array(w * h);
	for (let i = 0; i < g.length; i++) g[i] = inside[i] ? 0 : 1e9;
	const n = Math.max(w, h);
	const f = new Float64Array(n);
	const o = new Float64Array(n);
	const v = new Int32Array(n);
	const z = new Float64Array(n + 1);
	for (let i = 0; i < w; i++) {
		for (let j = 0; j < h; j++) f[j] = g[j * w + i];
		edt1(f, h, o, v, z);
		for (let j = 0; j < h; j++) g[j * w + i] = o[j];
	}
	const d = new Float32Array(w * h);
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) f[i] = g[j * w + i];
		edt1(f, w, o, v, z);
		for (let i = 0; i < w; i++) d[j * w + i] = Math.sqrt(o[i]);
	}
	return d;
}

/** @typedef {{x0: number, z0: number, cell: number, w: number, h: number}} Grid points at x0 + i * cell, z0 + j * cell */

/**
 * Walk the grid points one triangle covers, seen from above. `hit(index, a, b, c)` gets the corner weights.
 * @param {Grid} g @param {ArrayLike<number>} t @param {number} o @param {(k: number, a: number, b: number, c: number) => void} hit
 */
export function eachPoint(g, t, o, hit) {
	const ax = (t[o] - g.x0) / g.cell;
	const az = (t[o + 2] - g.z0) / g.cell;
	const bx = (t[o + 3] - g.x0) / g.cell;
	const bz = (t[o + 5] - g.z0) / g.cell;
	const cx = (t[o + 6] - g.x0) / g.cell;
	const cz = (t[o + 8] - g.z0) / g.cell;
	const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
	if (!(Math.abs(area) > 1e-9)) return;
	const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 1e-6));
	const i1 = Math.min(g.w - 1, Math.floor(Math.max(ax, bx, cx) + 1e-6));
	const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz) - 1e-6));
	const j1 = Math.min(g.h - 1, Math.floor(Math.max(az, bz, cz) + 1e-6));
	for (let j = j0; j <= j1; j++)
		for (let i = i0; i <= i1; i++) {
			const b = ((i - ax) * (cz - az) - (cx - ax) * (j - az)) / area;
			const c = ((bx - ax) * (j - az) - (i - ax) * (bz - az)) / area;
			const a = 1 - b - c;
			if (a < -1e-5 || b < -1e-5 || c < -1e-5) continue;
			hit(j * g.w + i, a, b, c);
		}
}

/**
 * The underside of a thing over the grid: the lowest point, and the lowest surface that faces up (the inside floor of a
 * tent or a pot: earth must stay under it). 1e9 = nothing there.
 * @param {Grid} g @param {ArrayLike<number>} tris @returns {{low: Float32Array, floor: Float32Array}}
 */
export function underside(g, tris) {
	const low = new Float32Array(g.w * g.h).fill(1e9);
	const floor = new Float32Array(g.w * g.h).fill(1e9);
	for (let o = 0; o < tris.length; o += 9) {
		// the up part of the normal: (b - a) x (c - a), its y
		const up = (tris[o + 5] - tris[o + 2]) * (tris[o + 6] - tris[o]) - (tris[o + 3] - tris[o]) * (tris[o + 8] - tris[o + 2]) > 0;
		eachPoint(g, tris, o, (k, a, b, c) => {
			const y = tris[o + 1] * a + tris[o + 4] * b + tris[o + 7] * c;
			if (y < low[k]) low[k] = y;
			if (up && y < floor[k]) floor[k] = y;
		});
		// a thin leg can fall between the points: its corners count too
		for (let c = 0; c < 9; c += 3) {
			const i = Math.round((tris[o + c] - g.x0) / g.cell);
			const j = Math.round((tris[o + c + 2] - g.z0) / g.cell);
			if (i < 0 || j < 0 || i >= g.w || j >= g.h) continue;
			const k = j * g.w + i;
			if (tris[o + c + 1] < low[k]) low[k] = tris[o + c + 1];
		}
	}
	return { low, floor };
}

/** How much of its box a thing fills, 0..1 (a stone about 0.5, a tent near 0). @param {ArrayLike<number>} t @param {number[]} min @param {number[]} max */
export function solidity(t, min, max) {
	let v = 0;
	for (let o = 0; o < t.length; o += 9) {
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = [t[o] - min[0], t[o + 1] - min[1], t[o + 2] - min[2], t[o + 3] - min[0], t[o + 4] - min[1], t[o + 5] - min[2], t[o + 6] - min[0], t[o + 7] - min[1], t[o + 8] - min[2]];
		v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
	}
	return Math.abs(v) / Math.max(1e-9, (max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2]));
}

/** @param {number[]} list @param {number} p 0..1 */
export function percentile(list, p) {
	if (!list.length) return 0;
	const s = list.slice().sort((a, b) => a - b);
	return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

/**
 * How a thing meets the ground, and how far down it goes. Heavy and round things bed in, light ones lie on top. The
 * depth is measured from the ground, so asking twice moves nothing the second time.
 * @param {Grid} g @param {ReturnType<typeof underside>} u @param {Float32Array} ground heights, NaN = no ground
 * @param {{height: number, volume: number, solid?: number, amount?: number}} o
 * @returns {{near: boolean, size: number, flat: number, move: number, sink: number}} move = metres to add to y (never up)
 */
export function bedding(g, u, ground, { height, volume, solid = 1, amount = 1 }) {
	let min = 1e9;
	for (let k = 0; k < u.low.length; k++) if (u.low[k] < min) min = u.low[k];
	const band = clamp(0.05 * height, 0.02, 0.045);
	/** @type {number[]} */
	const gaps = [];
	/** @type {number[]} */
	const thick = [];
	let over = 0;
	for (let k = 0; k < u.low.length; k++) {
		if (u.low[k] > 1e8) continue;
		over++;
		if (u.low[k] > min + band || Number.isNaN(ground[k])) continue;
		gaps.push(u.low[k] - ground[k]);
		if (u.floor[k] < 1e8) thick.push(u.floor[k] - u.low[k]);
	}
	const size = Math.sqrt(over) * g.cell;
	solid = Math.min(1, (solid * volume) / Math.max(1e-9, size * size * height)); // over its own footprint: a log that lies askew is as solid as one that lies straight
	const flat = over ? gaps.length / over : 0;
	const gap = percentile(gaps, solid < 0.08 ? 0.3 : 0.8); // a tent stands on its pegs, not on its cloth
	const near = gaps.length > 0 && gap < Math.max(0.12, 0.35 * height) && gap > -0.9 * height;
	const weight = 0.25 + 0.75 * ss(0.004, 0.35, volume);
	// a round SOLID thing beds deep; a tent or a bench touches with little too, but stands on its feet
	let sink = (0.018 + 0.1 * (1 - ss(0.15, 0.7, flat)) * ss(0.08, 0.35, solid)) * height * weight * amount;
	const open = ss(0.1, 0.45, solid); // 0 = tent, chair, guitar; 1 = rock, crate, log
	sink = Math.min(sink, solid < 0.08 ? 0.02 : 0.12, thick.length ? Math.max(0.001, 0.4 * percentile(thick, 0.1)) : 1);
	// on uneven ground the high side is buried more than the sink: never past a part of the height, nor of a bottom log
	const most = Math.min((0.02 + 0.13 * open) * height, thick.length ? Math.max(0.004, 0.3 * percentile(thick, 0.5)) : 1) * Math.max(1, amount);
	const down = Math.min(gap + sink, percentile(gaps, 0.03) + most);
	return { near, size, flat, solid, sink, move: near ? Math.min(0, -down) : 0 };
}

/** No cliffs: every point at most `step` a cell above its lowest neighbour (sign 1), or below its highest one (sign -1).
 * In place. @param {Float32Array} f @param {number} w @param {number} h @param {number} step @param {1 | -1} sign */
export function slopes(f, w, h, step, sign) {
	const across = step * Math.SQRT2;
	for (const dir of [1, -1])
		for (let n = 0, k = dir > 0 ? 0 : w * h - 1; n < w * h; n++, k += dir) {
			const i = k % w;
			const back = dir > 0 ? i > 0 : i < w - 1;
			const ahead = dir > 0 ? i < w - 1 : i > 0;
			const up = dir > 0 ? k >= w : k < w * (h - 1);
			let v = sign * f[k];
			if (back) v = Math.min(v, sign * f[k - dir] + step);
			if (up) v = Math.min(v, sign * f[k - dir * w] + step);
			if (up && back) v = Math.min(v, sign * f[k - dir * (w + 1)] + across);
			if (up && ahead) v = Math.min(v, sign * f[k - dir * (w - 1)] + across);
			f[k] = sign * v;
		}
	return f;
}
/** what the numbers of one thing's bank follow from its size @param {number} size @param {number} amount */
export function bankOf(size, amount = 1) {
	return { bank: clamp(0.075 * size, 0.006, 0.085) * amount, reach: clamp(0.5 * size, 0.07, 0.95) * (0.6 + 0.4 * amount) };
}

/**
 * As few triangles as the ground needs: halves right triangles only where the middle is off by more than allowed, so
 * there are never cracks (RTIN).
 * @param {number} n cells per side, a power of two
 * @param {(mid: number, a: number, b: number) => number} err how wrong the straight line a..b is at mid, 1 = just too much
 * @returns {(limit?: number) => number[]} grid indices, 3 per triangle; a higher limit = fewer triangles from the same table
 */
export function thinGrid(n, err) {
	const S = n + 1;
	const E = new Float32Array(S * S);
	const all = n * n * 2 - 2;
	const parents = all - n * n;
	/** @type {number[]} */
	let out = [];
	let limit = 1;
	for (let i = all - 1; i >= 0; i--) {
		let id = i + 2;
		let ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0; // prettier-ignore
		if (id & 1) bx = by = cx = n;
		else ax = ay = cy = n;
		while ((id >>= 1) > 1) {
			const mx = (ax + bx) >> 1;
			const my = (ay + by) >> 1;
			if (id & 1) {
				bx = ax;
				by = ay;
				ax = cx;
				ay = cy;
			} else {
				ax = bx;
				ay = by;
				bx = cx;
				by = cy;
			}
			cx = mx;
			cy = my;
		}
		const mx = (ax + bx) >> 1;
		const my = (ay + by) >> 1;
		const qx = mx + my - ay;
		const qy = my + ax - mx;
		const m = my * S + mx;
		let e = Math.max(E[m], err(m, ay * S + ax, by * S + bx));
		if (i < parents) e = Math.max(e, E[((ay + qy) >> 1) * S + ((ax + qx) >> 1)], E[((by + qy) >> 1) * S + ((bx + qx) >> 1)]);
		E[m] = e;
	}
	const go = (/** @type {number} */ ax, /** @type {number} */ ay, /** @type {number} */ bx, /** @type {number} */ by, /** @type {number} */ cx, /** @type {number} */ cy) => {
		const mx = (ax + bx) >> 1;
		const my = (ay + by) >> 1;
		if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && E[my * S + mx] > limit) {
			go(cx, cy, ax, ay, mx, my);
			go(bx, by, cx, cy, mx, my);
		} else out.push(ay * S + ax, by * S + bx, cy * S + cx);
	};
	return (at = 1) => {
		out = [];
		limit = at;
		go(0, 0, n, n, n, 0);
		go(n, n, 0, 0, 0, n);
		return out;
	};
}
