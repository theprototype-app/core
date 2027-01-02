// LONG HAIR, THE NUMBERS (pure, lazy). A mesh grows about a hundred GUIDE hairs that are simulated (gravity, wind, their own
// spring, the head they lie on); the thousands that are drawn are blends of the three nearest guides (hairStrands.js).
// Everything a hair hangs on is in the mesh's own space, so a scaled, turned or skinned head needs nothing extra: a guide
// is carried by one matrix, mesh space to world.

import { DataUtils } from 'three';

/** Math.hypot takes several times as long, and this runs for every point of every hair @param {number} x @param {number} y */
const len = (x, y, z = 0) => Math.sqrt(x * x + y * y + z * z);
/** points along one guide */
export const POINTS = 12;
/** The wind's numbers from two dials, 0..1, 0.5 = as it comes. moves = calm .. wild: with a calm wind hair only leans and lies to the head on the side it blows from, a wild one throws
 * it out with every gust and lets it fall back. over = how much of it the wind lays over the face and the head: 0 a clear face .. 1 whole locks wrap over. Long hair and curls swing as they
 * come, a bob falls back in the lulls, and swings out with the gusts only towards the wild end.
 * surge = how much more it feels a gust than the steady wind, bend = how far a lock bends before it holds, windward = how close what is combed towards the wind is pressed to the head
 * (0.8 it lies, 0 it may cross the face, below that it is blown over), peak = the most of a gust it takes, late = s a gust needs from the root to the tip, apart = s from the first lock it
 * reaches to the last, light = how much more of the wind it is told when wet, flutter = m/s^2 at the tip for each of the wind's, across it. @param {number} [moves] @param {number} [over] @param {string} [cut] */
export function windOf(moves = 0.5, over = 0.5, cut = 'bob') {
	const between = (/** @type {number} */ x, /** @type {number[]} */ [a, b, c]) => (x < 0.5 ? a + (b - a) * 2 * x : b + (c - b) * (2 * x - 1));
	const calm = Math.max(0, 1 - 2 * moves);
	const wild = Math.max(0, 2 * moves - 1);
	const asBefore = { peak: 9, late: 0, apart: 0, light: 0.5, flutter: 0 };
	// a steady wind held a bob up in one pose. It feels the lulls between the gusts, never more than the steady wind: it falls back softly, lock after lock, and its ends shiver
	const loose = cut !== 'bob' ? {} : { surge: between(moves, [0, 1.3, 1.6]), peak: between(moves, [1, 1, 9]), late: between(moves, [0.25, 0.25, 0]), apart: between(moves, [0.4, 0.4, 0]), flutter: between(moves, [0.5, 0.5, 0]) };
	if (cut !== 'long' && cut !== 'curly')
		return { surge: between(moves, [0, 0, 1.6]), bend: between(moves, [1.2, 1.2, 1.8]), windward: Math.min(0.8, 0.8 * calm + between(over, [0.8, 0.8 * wild, -0.8])), ...asBefore, ...loose };
	const swings = { surge: between(moves, [0, 1.6, 2.4]), bend: between(moves, [1.2, 1.8, 2.2]), windward: between(over, [0.8, 0.8, -0.8]) };
	// curls swing too short for a gust to run down them: told so, they only moved less
	return cut === 'curly' ? { ...swings, ...asBefore } : { ...swings, peak: between(moves, [1, 1.5, 2.2]), late: 0.25, apart: 0.25, light: 0.45, flutter: 0 };
}
/** How far the wet slider gathers a cut into clumps. A bob is one layer over the nape: gathered all the way, bare skin showed between its clumps, so it
 * goes on slower from the middle of the slider. Long hair and curls have hair behind their clumps. @param {number} soaked 0..1 @param {string} cut */
export const soakedMost = (soaked, cut) => (cut === 'bob' ? Math.min(soaked, 0.5 + 0.2 * (soaked - 0.5)) : soaked);
/** cells along one side of the distance grid of a head */
const HEAD_GRID = 24;
/** how many other guides a guide rubs along */
export const NEAR = 4;

/** where the rows of a smooth line lie along its guide, by rows and crowd: every guide asks in every frame, and it never changes @type {Map<string, Float64Array>} */
const spaced = new Map();
/** @param {number} rows @param {number} crowd */
function spacing(rows, crowd) {
	const key = `${rows} ${crowd}`;
	let x = spaced.get(key);
	if (!x) spaced.set(key, (x = Float64Array.from({ length: rows }, (_, r) => (r / (rows - 1)) ** crowd * (POINTS - 1))));
	return x;
}

/** One guide as a smooth line of `rows` points (Catmull-Rom through its own), four numbers each: a curl needs more corners than the
 * simulation does. @param {ArrayLike<number>} from @param {number} o @param {Float32Array} out @param {number} at @param {number} rows @param {number} [crowd] over 1 = closer together at the root */
export function smoothGuide(from, o, out, at, rows, crowd = 1) {
	const places = spacing(rows, crowd);
	for (let r = 0; r < rows; r++) {
		const x = places[r];
		const k = Math.min(POINTS - 2, Math.floor(x));
		const t = x - k;
		for (let c = 0; c < 3; c++) {
			const p1 = from[o + k * 3 + c];
			const p2 = from[o + k * 3 + 3 + c];
			const p0 = k ? from[o + k * 3 - 3 + c] : 2 * p1 - p2;
			const p3 = k < POINTS - 2 ? from[o + k * 3 + 6 + c] : 2 * p2 - p1;
			out[at + r * 4 + c] = p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
		}
	}
}

/** @param {number} seed @returns {() => number} 0..1, the same on every device */
export function randomOf(seed) {
	let s = (seed >>> 0) || 1;
	return () => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		s >>>= 0;
		return s / 4294967296;
	};
}

/** @typedef {{ position: ArrayLike<number>, normal: ArrayLike<number>, uv: ArrayLike<number> | null, index: ArrayLike<number> | null }} Surface plain arrays, three (uv: two) numbers a vertex
 * @typedef {{ count: number, at: Float32Array, normal: Float32Array, uv: Float32Array, vertex: Uint32Array }} Roots vertex = the nearest corner (a skinned root moves with its bones) */

/** Points spread over the surface where `grows` says so; any first part of the list is spread as well as the whole, so a level
 * of detail is just a shorter list. @param {Surface} s @param {number} count @param {number} seed
 * @param {(x: number, y: number, z: number) => boolean} grows @returns {Roots} */
export function scatterRoots(s, count, seed, grows, patience = 12) {
	const tris = Math.floor((s.index ? s.index.length : s.position.length / 3) / 3);
	const at = (/** @type {number} */ k) => (s.index ? s.index[k] : k);
	const p = s.position;
	const sums = new Float64Array(tris);
	let sum = 0;
	for (let t = 0; t < tris; t++) {
		const [a, b, c] = [at(t * 3) * 3, at(t * 3 + 1) * 3, at(t * 3 + 2) * 3];
		const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
		const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
		const area = len(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
		if (Number.isFinite(area)) sum += area;
		sums[t] = sum;
	}
	const out = { count: 0, at: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(count * 2), vertex: new Uint32Array(count) };
	if (!(sum > 0)) return out;
	const random = randomOf(seed);
	const start = random();
	const tries = count * patience; // more for a narrow strip: few tries hit it
	// where to begin looking for a share of the area: the first triangle past each of `tris` even steps
	const guide = new Uint32Array(tris + 1);
	for (let g = 0, t = 0; g <= tris; g++) {
		while (t < tris - 1 && sums[t] <= (g / tris) * sum) t++;
		guide[g] = t;
	}
	for (let i = 0; i < tries && out.count < count; i++) {
		const want = ((start + i * 0.6180339887498949) % 1) * sum;
		let lo = guide[Math.floor((want / sum) * tris)];
		while (lo > 0 && sums[lo - 1] > want) lo--;
		while (lo < tris - 1 && sums[lo] <= want) lo++;
		let u = random();
		let v = random();
		if (u + v > 1) {
			u = 1 - u;
			v = 1 - v;
		}
		const w = 1 - u - v;
		const a = at(lo * 3), b = at(lo * 3 + 1), c = at(lo * 3 + 2);
		const x = p[a * 3] * w + p[b * 3] * u + p[c * 3] * v;
		const y = p[a * 3 + 1] * w + p[b * 3 + 1] * u + p[c * 3 + 1] * v;
		const z = p[a * 3 + 2] * w + p[b * 3 + 2] * u + p[c * 3 + 2] * v;
		if (!grows(x, y, z)) continue;
		const n = out.count++;
		const m = s.normal;
		const nx = m[a * 3] * w + m[b * 3] * u + m[c * 3] * v;
		const ny = m[a * 3 + 1] * w + m[b * 3 + 1] * u + m[c * 3 + 1] * v;
		const nz = m[a * 3 + 2] * w + m[b * 3 + 2] * u + m[c * 3 + 2] * v;
		const l = len(nx, ny, nz) || 1;
		out.at[n * 3] = x;
		out.at[n * 3 + 1] = y;
		out.at[n * 3 + 2] = z;
		out.normal[n * 3] = nx / l;
		out.normal[n * 3 + 1] = ny / l;
		out.normal[n * 3 + 2] = nz / l;
		if (s.uv) for (let k = 0; k < 2; k++) out.uv[n * 2 + k] = s.uv[a * 2 + k] * w + s.uv[b * 2 + k] * u + s.uv[c * 2 + k] * v;
		out.vertex[n] = w >= u && w >= v ? a : u >= v ? b : c;
	}
	return out;
}

/** `count` of the roots, each as far from the others as it can be: the guides. @param {Roots} r @param {number} count @returns {number[]} */
export function pickGuides(r, count) {
	const n = Math.min(r.count, 3000);
	if (!n) return [];
	const far = new Float32Array(n).fill(Infinity);
	const out = [0];
	while (out.length < Math.min(count, n)) {
		const g = out[out.length - 1] * 3;
		let best = -1;
		let most = 0;
		for (let i = 0; i < n; i++) {
			const d = (r.at[i * 3] - r.at[g]) ** 2 + (r.at[i * 3 + 1] - r.at[g + 1]) ** 2 + (r.at[i * 3 + 2] - r.at[g + 2]) ** 2;
			if (d < far[i]) far[i] = d;
			if (far[i] > most) [most, best] = [far[i], i];
		}
		if (best < 0) break;
		out.push(best);
	}
	return out;
}

/** The three nearest of `points` to a place and how much each counts (they sum to 1; the nearest first).
 * @param {ArrayLike<number>} points @param {number} count @param {number} x @param {number} y @param {number} z @param {number[]} out [i, j, k, wi, wj, wk] */
export function nearestThree(points, count, x, y, z, out) {
	let [a, b, c] = [0, 0, 0];
	let [da, db, dc] = [Infinity, Infinity, Infinity];
	for (let i = 0; i < count; i++) {
		const d = (points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2;
		if (d < da) [a, b, c, da, db, dc] = [i, a, b, d, da, db];
		else if (d < db) [b, c, db, dc] = [i, b, d, db];
		else if (d < dc) [c, dc] = [i, d];
	}
	if (count < 2) [b, db] = [a, Infinity];
	if (count < 3) [c, dc] = [a, Infinity];
	const [wa, wb, wc] = [1 / (da + 1e-9), 1 / (db + 1e-9), 1 / (dc + 1e-9)];
	const sum = wa + wb + wc;
	[out[0], out[1], out[2], out[3], out[4], out[5]] = [a, b, c, wa / sum, wb / sum, wc / sum];
	return out;
}

/** @typedef {{ min: number[], cell: number[], data: Float32Array, size: number }} Field how far outside the surface (below 0 = inside), on a grid round the mesh */

/** The mesh as a distance field, from points on it: good to about a cell, which a hair's thickness covers.
 * @param {Roots} on roots over the WHOLE surface @param {number[]} lo @param {number[]} hi its box
 * @param {number} [GRID] cells a side @returns {Field} */
export function fieldOf(on, lo, hi, GRID = HEAD_GRID) {
	const pad = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.12 + 1e-6;
	const min = lo.map((v) => v - pad);
	const cell = hi.map((v, i) => (v + pad - min[i]) / (GRID - 1));
	const data = new Float32Array(GRID ** 3);
	// close to the surface the nearest point's own plane says it better than the way to the point
	const close = (Math.max(...cell) * 2) ** 2;
	for (let k = 0, o = 0; k < GRID; k++)
		for (let j = 0; j < GRID; j++)
			for (let i = 0; i < GRID; i++, o++) {
				const [x, y, z] = [min[0] + i * cell[0], min[1] + j * cell[1], min[2] + k * cell[2]];
				let best = Infinity;
				let side = 1;
				for (let n = 0; n < on.count * 3; n += 3) {
					const [dx, dy, dz] = [x - on.at[n], y - on.at[n + 1], z - on.at[n + 2]];
					const d = dx * dx + dy * dy + dz * dz;
					if (d < best) {
						best = d;
						side = dx * on.normal[n] + dy * on.normal[n + 1] + dz * on.normal[n + 2];
					}
				}
				data[o] = best < close ? side : side < 0 ? -Math.sqrt(best) : Math.sqrt(best);
			}
	return { min, cell, data, size: GRID };
}

/** @param {number} p @param {number} q @param {number} t */
const lerp = (p, q, t) => p + (q - p) * t;

/** Distance and the way out at a point: writes [d, nx, ny, nz]; past the grid it is simply outside.
 * @param {Field} f @param {number} x @param {number} y @param {number} z @param {number[]} out */
export function fieldAt(f, x, y, z, out) {
	const u = (x - f.min[0]) / f.cell[0], v = (y - f.min[1]) / f.cell[1], w = (z - f.min[2]) / f.cell[2];
	out[0] = 1e9;
	const GRID = f.size;
	if (!(u >= 0 && v >= 0 && w >= 0 && u < GRID - 1 && v < GRID - 1 && w < GRID - 1)) return out;
	const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
	const a = u - i, b = v - j, c = w - k;
	const o = i + GRID * (j + GRID * k);
	const D = f.data;
	const G2 = GRID * GRID;
	const p000 = D[o], p100 = D[o + 1], p010 = D[o + GRID], p110 = D[o + GRID + 1];
	const p001 = D[o + G2], p101 = D[o + G2 + 1], p011 = D[o + G2 + GRID], p111 = D[o + G2 + GRID + 1];
	const y0 = lerp(lerp(p000, p100, a), lerp(p010, p110, a), b);
	const y1 = lerp(lerp(p001, p101, a), lerp(p011, p111, a), b);
	out[0] = lerp(y0, y1, c);
	const gx = lerp(lerp(p100 - p000, p110 - p010, b), lerp(p101 - p001, p111 - p011, b), c) / f.cell[0];
	const gy = lerp(lerp(p010 - p000, p110 - p100, a), lerp(p011 - p001, p111 - p101, a), c) / f.cell[1];
	const gz = (y1 - y0) / f.cell[2];
	const l = len(gx, gy, gz) || 1;
	out[1] = gx / l;
	out[2] = gy / l;
	out[3] = gz / l;
	return out;
}

/** The same field for the shaders: at each point of its grid the way out and how far off the skin, four half floats. @param {Field} f @returns {Uint16Array} */
export function skullOf(f) {
	const n = f.size, out = new Uint16Array(n ** 3 * 4), D = f.data;
	/** the change across a point, from both sides where there are two @param {number} o @param {number} i @param {number} step @param {number} cell */
	const slope = (o, i, step, cell) => (D[o + (i < n - 1 ? step : 0)] - D[o - (i ? step : 0)]) / (cell * (i && i < n - 1 ? 2 : 1));
	for (let k = 0, o = 0; k < n; k++)
		for (let j = 0; j < n; j++)
			for (let i = 0; i < n; i++, o++) {
				const [x, y, z] = [slope(o, i, 1, f.cell[0]), slope(o, j, n, f.cell[1]), slope(o, k, n * n, f.cell[2])], l = len(x, y, z) || 1;
				[x / l, y / l, z / l, D[o]].forEach((v, c) => (out[o * 4 + c] = DataUtils.toHalfFloat(v)));
			}
	return out;
}

/** fieldAt's first number alone @param {Field} f @param {number} x @param {number} y @param {number} z */
export function depthAt(f, x, y, z) {
	const u = (x - f.min[0]) / f.cell[0], v = (y - f.min[1]) / f.cell[1], w = (z - f.min[2]) / f.cell[2];
	const n = f.size;
	if (!(u >= 0 && v >= 0 && w >= 0 && u < n - 1 && v < n - 1 && w < n - 1)) return 1e9;
	const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
	const a = u - i, b = v - j;
	const D = f.data;
	const o = i + n * (j + n * k), p = o + n * n;
	return lerp(lerp(lerp(D[o], D[o + 1], a), lerp(D[o + n], D[o + n + 1], a), b), lerp(lerp(D[p], D[p + 1], a), lerp(D[p + n], D[p + n + 1], a), b), w - k);
}

/** how much of a parting there is this far forward: all of it over the face, none behind the crown @param {number} z */
export const partedAt = (z) => Math.min(1, Math.max(0, 0.75 + z * 3));

/** The parting this far forward: where its middle lies and half its width, in head heights. It wanders and is not equally wide
 * (hairShader.js hrLine paints the skin under it). @param {number} fore in head heights @returns {[number, number]} */
export const partingAt = (fore) => [-0.003 * Math.sin(fore * 31) - 0.006 * Math.sin(fore * 12 + 1), 0.0065 * (1 + 0.35 * Math.sin(fore * 27 + 2))];

/** How hair is rooted beside a parting, dry and soaked: the one place for it. `apart` = how far from its middle, in its own half widths; `luck` = a
 * number 0..1 of this place, another one for each k. The shaders take `near` from aBlend.z (over 1) and lift those roots off the skin. */
export const PARTING = Object.freeze({
	/** does a long hair start here: at uneven distances, never quite in the middle @param {number} apart @param {(k: number) => number} luck */
	grows: (apart, luck) => apart > 0.25 && apart > 1.3 * luck(1.7) ** 1.5,
	/** or a short one: most right at the line @param {number} apart @param {(k: number) => number} luck */
	short: (apart, luck) => apart < 3 * luck(2.3),
	/** a parting is no cut: some hairs come up well on its other side and lie across it (not in its middle, that would close it). How far they are moved over, in head heights @param {number} apart @param {(k: number) => number} luck */
	over: (apart, luck) => (apart < 2.4 && luck(3.1) < 0.3 ? 0.0065 * (apart + 0.95 + 0.9 * luck(4.3)) : 0),
	/** 1 = at the line, 0 = four half widths away: there a hair has its full width at once @param {number} apart */
	near: (apart) => Math.max(0, Math.min(1, 1 - (apart - 0.25) / 4))
});

/** Finds the lock a hair belongs to: the nearest of the first `count` points, where some locks reach further than others: the same size
 * everywhere looks like feathers. Looks only in the boxes around a hair: a head has tens of thousands.
 * @param {ArrayLike<number>} points @param {number} count @returns {(x: number, y: number, z: number) => number} */
export function locksOf(points, count) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < count * 3; i++) [lo[i % 3], hi[i % 3]] = [Math.min(lo[i % 3], points[i]), Math.max(hi[i % 3], points[i])];
	const side = Math.max(1, Math.min(24, Math.round(Math.sqrt(count) / 2)));
	const cell = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-9) / side;
	const box = (/** @type {number} */ v, /** @type {number} */ k) => Math.min(side - 1, Math.max(0, Math.floor((v - lo[k]) / cell)));
	const least = 0.4; // of what a distance counts, for the lock that reaches furthest
	const weight = Float64Array.from({ length: count }, (_, i) => least + 1.8 * ((i * 0.7548776662) % 1));
	// the locks of each box, one chain a box
	const first = new Int32Array(side ** 3).fill(-1);
	const next = new Int32Array(count);
	for (let i = count - 1; i >= 0; i--) {
		const at = box(points[i * 3], 0) + side * (box(points[i * 3 + 1], 1) + side * box(points[i * 3 + 2], 2));
		next[i] = first[at];
		first[at] = i;
	}
	return (x, y, z) => {
		const [cx, cy, cz] = [box(x, 0), box(y, 1), box(z, 2)];
		let best = 0;
		let d = Infinity;
		for (let ring = 0; ring < side; ring++) {
			// what lies in this ring of boxes is at least so far off
			if (ring > 1 && ((ring - 1) * cell) ** 2 * least > d) break;
			for (let k = Math.max(0, cz - ring); k <= Math.min(side - 1, cz + ring); k++)
				for (let j = Math.max(0, cy - ring); j <= Math.min(side - 1, cy + ring); j++) {
					const shell = Math.abs(k - cz) === ring || Math.abs(j - cy) === ring;
					for (let h = cx - ring; h <= cx + ring; h += shell || !ring ? 1 : 2 * ring) {
						if (h < 0 || h >= side) continue;
						for (let i = first[h + side * (j + side * k)]; i >= 0; i = next[i]) {
							const far = ((points[i * 3] - x) ** 2 + (points[i * 3 + 1] - y) ** 2 + (points[i * 3 + 2] - z) ** 2) * weight[i];
							if (far < d || (far === d && i < best)) [d, best] = [far, i];
						}
					}
				}
		}
		return best;
	};
}

/** How the hairs of a lock differ, by kind of cut: `lock` = hairs in one, `short` = the length of its shortest, `loose` = how many hardly
 * follow it, `taper` = how much of its end thins out. `lock` and `loose` are grown in, the other two are only told to the shader: styles that
 * a length slider goes between have the same first two, or dragging it would grow the head again and again. @type {Record<string, { lock: number, short: number, loose: number, taper: number, wave: number }>} */
export const CUTS = Object.freeze({
	crop: { lock: 36, short: 0.72, loose: 0.22, taper: 0.18, wave: 0 },
	swept: { lock: 36, short: 0.8, loose: 0.22, taper: 0.2, wave: 0 },
	bob: { lock: 150, short: 0.84, loose: 0.08, taper: 0.18, wave: 0 },
	long: { lock: 150, short: 0.8, loose: 0.08, taper: 0.25, wave: 1.8 },
	curly: { lock: 70, short: 0.86, loose: 0.06, taper: 0.14, wave: 0 },
	spiky: { lock: 120, short: 0.55, loose: 0.1, taper: 0.35, wave: 0 }
});
/** @param {{ length: number, curl: number, hold: number, comb: string }} h */
export const cutOf = (h) => (h.hold > 0.8 ? 'spiky' : h.curl > 0.5 ? 'curly' : h.comb === 'back' ? (h.length < 0.5 ? 'crop' : 'swept') : h.length < 1.5 ? 'bob' : 'long');

/** the cut under its curls @param {{ length: number, curl: number, hold: number, comb: string }} h */
export const straightCutOf = (h) => cutOf({ ...h, curl: 0 });
/** How far hair is on its way from its straight cut to a head of curls: the curl slider goes from one to the other without a jump, and what a style brings (0.05, 0.22, 0.75)
 * is all the one or all the other. A crop and spikes are as they are until they are cut anew. @param {{ length: number, curl: number, hold: number, comb: string }} h @returns {number} 0..1 */
export function curledAt(h) {
	if (['crop', 'spiky'].includes(straightCutOf(h))) return +(cutOf(h) === 'curly');
	const t = Math.min(1, Math.max(0, (h.curl - 0.25) / 0.5));
	return t * t * (3 - 2 * t);
}
/** a number of a cut, between its straight one's and the curls' @param {Parameters<typeof curledAt>[0]} h @param {(cut: string) => number} of */
export function asCurled(h, of) {
	const k = curledAt(h);
	return k <= 0 ? of(straightCutOf(h)) : k >= 1 ? of('curly') : of(straightCutOf(h)) * (1 - k) + of('curly') * k;
}

/** One hair of a lock: how far it falls short (0 = as long as the lock, 1 = its shortest) and its share of the lock's pull. The hairs in the middle are the longest, so a point is made of ever
 * fewer hairs; the further out, the more of them go their own way.
 * @param {{ loose: number }} cut @param {number} out 0 = the lock's middle, 1 = its rim @param {number} a @param {number} b @param {number} c chances, 0..1
 * @returns {[number, number]} */
export function hairOfLock(cut, out, a, b, c) {
	return [Math.min(1, 0.5 * out * out + 0.65 * a * a), b < cut.loose * (0.5 + out) ? 0.5 * c : 1 - 0.2 * out * c];
}

/** Does the under-layer gather into the locks when it is soaked? By where the ROOT is and nothing else: 1 on the crown and the top, where
 * scalp shows between wet locks, 0 lower down, where it stays as it hangs and covers the nape. The one place that decides it.
 * @param {number} below how far under the top of the head, in head heights */
export const crownAt = (below) => {
	const s = Math.min(1, Math.max(0, (0.35 - below) / 0.15));
	return s * s * (3 - 2 * s);
};

/** A crop is cut short at the sides and the nape and left long on top, or it stands out over the neck like an umbrella: the part of its
 * length a hair is left with. Spikes are cut unevenly too. @param {number} below the top, in head heights @param {number} front -0.5..0.5, the face
 * @param {number} hold @param {number} luck 0..1 */
export function fadeAt(below, front, hold, luck) {
	const low = Math.min(1, Math.max(0, (below - 0.2) / 0.28)) * (1 - 0.8 * Math.min(1, Math.max(0, front * 4 - 0.4)));
	const last = 1 - 0.6 * Math.min(1, Math.max(0, (below - 0.44) / 0.2)); // clipped, right at the end
	return last * (hold > 0.8 ? (1 - 0.4 * low) * (0.7 + 0.45 * luck) : 1 - 0.7 * low);
}

/** Where a crop lies soaked: away from its crown on every side, over the forehead too, each lock a little its own way, so that they lie over each other.
 * @param {number} x @param {number} z from the middle, in head widths @param {number} luck 0..1 @returns {[number, number, number]} */
export function cropFalls(x, z, luck) {
	const [a, b] = [x, z + 0.2], r = len(a, b) || 1;
	// (a whorl at the crown: straight away from it on every side, its middle was bare)
	const turn = 0.12 + 0.16 * Math.sin(x * 17 + 2) * Math.cos(z * 13) + 0.35 * (luck - 0.5) + 1.3 * Math.max(0, 1 - r / 0.22);
	const [c, s] = [Math.cos(turn), Math.sin(turn)];
	return [(0.6 * (a * c + b * s)) / r, -1, (0.6 * (b * c - a * s)) / r];
}

/** the stubble of a clipped nape leaves with distance as if it stood in this first part of all hairs */
export const NAPE_FIRST = 0.6;
/** The order hairs are sent in, so that the last ones can be left out: by when each leaves with distance. The stubble is grown last but stays longer
 * than that. @param {number} count @param {(i: number) => boolean} isNape @returns {{ order: Uint32Array, nape: number }} nape = how many of them (hairShader.js hsRank) */
export function sendOrder(count, isNape, first = Array.from({ length: count }, (_, i) => i)) {
	/** @type {number[]} */
	const rest = [];
	/** @type {number[]} */
	const nape = [];
	for (const i of first) (isNape(i) ? nape : rest).push(i);
	const order = new Uint32Array(count);
	for (let o = 0, r = 0, s = 0; o < count; o++) order[o] = s < nape.length && (r >= rest.length || (NAPE_FIRST * (s + 0.5)) / nape.length <= r / count) ? nape[s++] : rest[r++];
	return { order, nape: nape.length };
}
/** how many of them to send when a share `keep` stays @param {number} keep @param {number} count @param {number} nape */
export const sentAt = (keep, count, nape) => Math.min(count, Math.ceil(keep * count + Math.min(1, keep / NAPE_FIRST) * nape));

/** A phone grows twice the hairs it is sure to draw: the first part is a head as it always was, the rest makes it fine. @param {number} n long hairs @param {number} drawn how many of them are drawn dry
 * @param {number} count with the short ones after them @param {number} part which share is the first @returns {{ first: number[], long: number }} long = long hairs in the first part */
export function fineOrder(n, drawn, count, part) {
	const long = Math.ceil(drawn * part), short = Array.from({ length: count - n }, (_, i) => n + i), early = (/** @type {number} */ i) => Math.floor((i - n + 1) * part) > Math.floor((i - n) * part);
	const range = (/** @type {number} */ a, /** @type {number} */ b) => Array.from({ length: b - a }, (_, i) => a + i);
	return { first: [...range(0, long), ...short.filter(early), ...range(long, drawn), ...short.filter((i) => !early(i)), ...range(drawn, n)], long };
}

/** When a phone may draw its closest head fine: only after its frames came on time for a while and the picture's resolution stood still, and back as soon as they do not. A try that failed is not
 * made again soon, and each one later than the last: no flicker to and fro. */
export function fineWatch() {
	const START_FINE = 3500; // ms: a first try comes soon, from near too: there the few hairs are seen most. One that failed is not made again for 30 s
	/** @type {{ ms: number, at: number }[]} */
	let frames = [];
	const GIVE_WAY = 4000; // ms: so long late frames wait for a lower picture, before the hair gives way
	let [fine, since, pause, calm, sharp, sharpAt, lateAt] = [false, NaN, START_FINE, NaN, 0, NaN, NaN];
	let usual = 1000 / 60;
	return {
		/** @param {number} ms @param {number} now */
		frame(ms, now) {
			if (!(ms > 0) || ms > 500) return void (frames = []); // it was not looked at
			frames.push({ ms, at: now });
			while (frames[0].at < now - 2000) frames.shift();
		},
		/** @param {number} now ms @param {number} pixels the picture's resolution
		 * @param {{ canGive: boolean, gave: boolean }} [picture] (closeHair.js) can the picture still be lowered for this hair, and was it just now: then the hair stays fine @returns {boolean} */
		decide(now, pixels, picture) {
			if (Number.isNaN(since)) since = now;
			const fell = pixels < sharp - 0.01;
			if (Math.abs(pixels - sharp) > 0.01) [sharp, sharpAt] = [pixels, sharp ? now + 12000 - START_FINE : now]; // (a resolution that moves is let settle for longer)
			if (fine && fell && picture?.gave) {
				[frames, lateAt] = [[], NaN]; // the frames of the higher picture say nothing about this one
				return true;
			}
			if (frames.length < 20 || now - frames[0].at < 1000) {
				calm = NaN;
				return fine;
			}
			const sorted = frames.map((f) => f.ms).sort((a, b) => a - b);
			usual = Math.min(usual, Math.max(1000 / 144, sorted[sorted.length >> 1]));
			const late = frames.filter((f) => f.ms > usual * 1.35).length / frames.length;
			if (fine) {
				if (late <= 0.1) lateAt = NaN;
				else if (Number.isNaN(lateAt)) lateAt = now;
				if (!fell && (late <= 0.1 || (picture?.canGive && now - lateAt < GIVE_WAY))) return true;
				[fine, since, calm, lateAt, frames] = [false, now, NaN, NaN, []];
				pause = Math.min(600000, pause < 30000 ? 30000 : pause * 3);
				return false;
			}
			if (late > 0.03) calm = NaN;
			else if (Number.isNaN(calm)) calm = now;
			if (!(now - calm >= (pause > START_FINE ? 6000 : 2000)) || now - sharpAt < START_FINE || now - since < pause) return false;
			[fine, since, frames] = [true, now, []];
			return true;
		}
	};
}

/** from this wet on a phone's crop is drawn from its shorter list */
export const SOAKED = 0.9;
/** and until it is drier than this: rain that comes and goes would change the list again and again */
export const SOAKED_UNTIL = 0.86;
/** the lists are made for this wet: they leave out nothing that is drawn from there on */
const LISTED = 0.85;
/** Which hairs of a soaked crop may be drawn at all on a phone, in the order they are sent: never fewer than hairShader.js hsStrand draws (HS_FEW `none`, and what it leaves out
 * at hsThread > 2.5). How far behind the face a hair grows is only known there, so here each counts as if it were behind, where the most stay.
 * Dry, all but its nape's. @param {number} count @param {ArrayLike<number>} root @param {ArrayLike<number>} guide @param {ArrayLike<number>} blend @param {ArrayLike<number>} rand @param {boolean} [soaked] @returns {number[]} */
export function seenSoaked(count, root, guide, blend, rand, soaked = true) {
	const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
	const out = [];
	for (let i = 0; i < count; i++) {
		const low = root[i * 4 + 3];
		if (blend[i * 3 + 2] < -0.5) {
			if (low > 0 || soaked) continue; // the nape's are painted
		} else if (soaked) {
			const luck = (rand[i * 4] * 13.7 + rand[i * 4 + 2] * 5.3) % 1;
			const stays = Math.max(smooth(0.05, 0.35, low), 0.6 * Math.sin(3.14159 * guide[i * 4 + 3]));
			// (0.55: some of the bed's would go up to 0.6. And a little room, a phone counts less finely)
			if (luck > 0.001 && luck < 0.55 * LISTED * (1 - stays) - 0.001) continue;
		}
		out.push(i);
	}
	return out;
}

/** The same for a phone's soaked bob, long cut and curls: those that hairShader.js FEWER does not throw away at once. Sent all the same, half of them were only read and dropped.
 * @param {number} count @param {ArrayLike<number>} lock @param {ArrayLike<number>} blend @param {ArrayLike<number>} rand @param {boolean} curled @param {number} [curls] how far they are thinned out as tight curls are (hairShader.js hsTight) @param {number} [wet] from how wet on they are to be right @returns {number[]} */
export function seenClumped(count, lock, blend, rand, curled, curls = 0, wet = LISTED) {
	const x = (wet - 0.4) / 0.6, soaked = x * x * (3 - 2 * x), out = [];
	for (let i = 0; i < count; i++) {
		const bed = rand[i * 4 + 3] < 0.3, line = lock[i * 4] ** 2 + lock[i * 4 + 1] ** 2 + lock[i * 4 + 2] ** 2 < 2e-12;
		if (blend[i * 3 + 2] >= -0.5 && !line) {
			const much = soaked * (curled ? (bed ? (blend[i * 3 + 2] > 0.85 ? 0.45 : 0.84) * curls : 0.78 + 0.06 * curls) : bed ? 0.45 : 0.79), luck = (rand[i * 4] * 13.7 + rand[i * 4 + 2] * 5.3 + rand[i * 4 + 1] * 3.1) % 1;
			// (a little room, a phone counts less finely)
			if (luck > 0.001 && luck < 0.999 && (luck - much * 1.15) / 0.1 + 1 + 0.5 * much < -0.02) continue;
		}
		out.push(i);
	}
	return out;
}

/** The ends of a bob: the hair stands out a little over the jaw and turns in under itself at its end. How far out (under 0 = in) and up
 * a guide goes there, in head heights. @param {number} t 0..1 along it @returns {[number, number]} */
export function turnIn(t) {
	const end = Math.max(0, (t - 0.68) / 0.32);
	return [0.05 * Math.sin(Math.PI * Math.min(1, t * 1.15)) ** 2 - 0.21 * end * end, 0.05 * end ** 3];
}

/** Cut to one line: how much longer or shorter each guide has to be to end level with the others, once they hang. The line is where most
 * end already; `bow` lifts it for a guide (long hair ends in a shallow U). Nothing is made more than twice or under half as long.
 * @param {number[]} tips how high each ends @param {number[]} lengths @param {number[]} bow @returns {number[]} factors */
export function levelCut(tips, lengths, bow) {
	const line = tips.map((y, i) => y - bow[i]).sort((a, b) => a - b)[tips.length >> 1];
	return tips.map((y, i) => Math.min(2, Math.max(0.5, 1 + (y - bow[i] - line) / Math.max(lengths[i], 1e-6))));
}

/** Which way the hair is combed where it leaves the head, in the head's frame (y up, z the face). Unit length is not needed.
 * `temple` = how much a parted head's hair falls straight down at the temples: swept back there, it lies across the hair that hangs.
 * @param {'down' | 'back' | 'parted'} comb @param {number} x @param {number} z from the middle @param {number} [temple] 0..1 @returns {[number, number, number]} */
export function combAt(comb, x, z, temple = 0) {
	if (comb === 'back') {
		// all of it runs to the crown, and from there out and down like the spokes of a wheel
		const b = Math.min(1, Math.max(0, (-0.08 - z) * 5));
		return [x * (0.4 + 1.8 * b) + 0.06 * b, -0.35 - 0.5 * b, -1 + 0.4 * b];
	}
	if (comb === 'parted') {
		// the parting ends at the crown: behind it the hair falls back and down, closed
		const front = partedAt(z);
		const side = (x < 0 ? -1.05 : 1.05) * front + Math.max(-0.7, Math.min(0.7, x * 2)) * (1 - front);
		// at the hairline it goes up and back before it falls: hair does not start flat across a forehead
		const edge = Math.min(1, Math.max(0, (z - 0.05) * 2.5));
		const low = temple * front * Math.min(1, Math.max(0, (Math.abs(x) - 0.12) * 3.5));
		return [side * (1 - 0.3 * edge), (-0.3 + 0.55 * edge) * (1 - low) - 0.9 * low, (-0.45 - 0.55 * (1 - front) - 0.2 * edge) * (1 - 0.8 * low)];
	}
	const r = len(x, z) || 1;
	return [(0.5 * x) / r, -1, (0.5 * z) / r];
}

/** How far down the head hair grows, on this side of it: `front` -1 back .. 1 face. A combed-back or parted head keeps its face free.
 * @param {number} cover @param {string} comb @param {number} front */
export const hairline = (cover, comb, front) => (comb === 'down' ? cover : cover * (1 - 0.6 * Math.min(1, Math.max(0, front * 1.4))) + (comb === 'back' ? 0.14 * napeAt(front) : 0));

/** Hair combed back goes on down the nape, ever thinner and shorter (hairShader.js hrRoom too): how much of the nape it is here.
 * @param {number} front 1 = the face, -1 = the back of the head */
export const napeAt = (front) => Math.min(1, Math.max(0, 0.3 - front * 1.4));

/** @typedef {{ count: number, points: Float32Array, before: Float32Array, rest: Float32Array, grip: Float32Array, cut: Float32Array, near: Int32Array, apart: Float32Array, room: Float32Array, outer: Float32Array, gust: Float32Array, gusts?: { list: Float64Array, at: number }, from: number[], step: number, h: number, ready: boolean, settled?: boolean, lay?: Float32Array }} Guides lay = where soaked spikes lie, in place of rest
 * points / before = world, now and one step ago; rest = the combed shape in mesh space; grip = how firmly the comb holds a guide there (0..1: hair swept off a face); step = the length of one link, world;
 * cut = the part of it each guide is left with; near = the guides beside each one (-1 = none), apart = how far their roots are from its own, mesh units; h = how long the last step was;
 * room = how far each of them is from its own along the combed hair, mesh units; outer = 0 it hangs under all the others .. 1 on top of them; gust = m/s^2, how much of the wind has reached it, from = the way it blows */

/** @param {number} count @returns {Guides} */
export const guidesOf = (count) => ({ count, points: new Float32Array(count * POINTS * 3), before: new Float32Array(count * POINTS * 3), rest: new Float32Array(count * POINTS * 3), grip: new Float32Array(count), cut: new Float32Array(count).fill(1), near: new Int32Array(count * NEAR).fill(-1), apart: new Float32Array(count * NEAR), room: new Float32Array(count * NEAR * POINTS), outer: new Float32Array(count), gust: new Float32Array(count), from: [0, 0, 0].fill(1), step: 0, h: 0, ready: false });

/** Who hangs beside whom. @param {Guides} g @param {ArrayLike<number>} at where the guides grow; the two sides of a parting stand apart in it */
export function findNear(g, at) {
	for (let i = 0; i < g.count; i++) {
		const list = [];
		for (let j = 0; j < g.count; j++) if (j !== i) list.push([len(at[i * 3] - at[j * 3], at[i * 3 + 1] - at[j * 3 + 1], at[i * 3 + 2] - at[j * 3 + 2]), j]);
		list.sort((a, b) => a[0] - b[0]);
		// one that is much further away than the nearest is on the other side of a gap
		for (let n = 0; n < NEAR; n++) {
			const ok = n < list.length && list[n][0] < list[0][0] * 2.5;
			g.near[i * NEAR + n] = ok ? list[n][1] : -1;
			g.apart[i * NEAR + n] = ok ? list[n][0] : 0;
		}
	}
}

/** What hair lies on besides its own head. A thing with a field is carried by one matrix; a cone runs between two bones. `was` = one step ago.
 * @typedef {{ field: Field, to: Float32Array, back: Float32Array, was: Float32Array, scale: number, middle: number[], reach: number }} Solid
 * @typedef {{ a: number[], b: number[], wasA: number[], wasB: number[], ra: number, rb: number }} Cone */

const hit = [0, 0, 0, 0];
/** mesh space to world (and back) for one guide: three.js column order, 16 numbers @param {ArrayLike<number>} m @param {number} o @param {number} x @param {number} y @param {number} z @param {number[]} out */
function carry(m, o, x, y, z, out) {
	out[0] = m[o] * x + m[o + 4] * y + m[o + 8] * z + m[o + 12];
	out[1] = m[o + 1] * x + m[o + 5] * y + m[o + 9] * z + m[o + 13];
	out[2] = m[o + 2] * x + m[o + 6] * y + m[o + 10] * z + m[o + 14];
}
const a3 = [0, 0, 0];
const b3 = [0, 0, 0];
const c3 = [0, 0, 0];
const link = new Float64Array((POINTS - 1) * 3);
const [error, upper, pull] = [new Float64Array(POINTS - 1), new Float64Array(POINTS - 1), new Float64Array(POINTS - 1)];
let mean = new Float32Array(0);
const combs = new Float64Array(POINTS);
/** @type {Solid[]} */
const close = [];

/** Every link of one guide back to its length, all of them at once: solved one after the other, a hair whips and swings twice as fast as it should
 * (Han and Harada 2013). The root stays. @param {Float32Array} P @param {number} o @param {number} step */
export function keepLength(P, o, step) {
	const n = POINTS - 1;
	for (let j = 0; j < n; j++) {
		const q = o + j * 3;
		const x = P[q + 3] - P[q], y = P[q + 4] - P[q + 1], z = P[q + 5] - P[q + 2];
		const l = len(x, y, z) || 1e-9;
		link[j * 3] = x / l;
		link[j * 3 + 1] = y / l;
		link[j * 3 + 2] = z / l;
		error[j] = l - step;
	}
	// one line down, one line up: each link pulls only on the two beside it
	for (let j = 0; j < n; j++) {
		const side = j ? -(link[j * 3] * link[j * 3 - 3] + link[j * 3 + 1] * link[j * 3 - 2] + link[j * 3 + 2] * link[j * 3 - 1]) : 0;
		const d = (j ? 2 : 1) - (j ? side * upper[j - 1] : 0);
		const next = j < n - 1 ? -(link[j * 3] * link[j * 3 + 3] + link[j * 3 + 1] * link[j * 3 + 4] + link[j * 3 + 2] * link[j * 3 + 5]) : 0;
		const safe = d > 0.02 ? d : 0.02;
		upper[j] = next / safe;
		pull[j] = (error[j] - (j ? side * pull[j - 1] : 0)) / safe;
	}
	for (let j = n - 2; j >= 0; j--) pull[j] -= upper[j] * pull[j + 1];
	for (let j = 0; j < n; j++) {
		const q = o + j * 3;
		for (let c = 0; c < 3; c++) {
			const by = link[j * 3 + c] * pull[j];
			P[q + 3 + c] -= by;
			if (j) P[q + c] += by;
		}
	}
}

/** A point put on a surface keeps only a part of its sliding over it, and none of its way in. @param {Float32Array} P @param {Float32Array} B @param {number} q @param {number[]} on where it was put @param {number[]} was where that place of the surface was
 * @param {number} nx @param {number} ny @param {number} nz the way out @param {number} rub 0..1 */
function rest(P, B, q, on, was, nx, ny, nz, rub) {
	const mx = on[0] - was[0], my = on[1] - was[1], mz = on[2] - was[2];
	let vx = P[q] - B[q] - mx, vy = P[q + 1] - B[q + 1] - my, vz = P[q + 2] - B[q + 2] - mz;
	const l = len(nx, ny, nz) || 1;
	const out = (vx * nx + vy * ny + vz * nz) / (l * l);
	vx -= nx * out;
	vy -= ny * out;
	vz -= nz * out;
	const away = Math.max(0, out);
	P[q] = on[0];
	P[q + 1] = on[1];
	P[q + 2] = on[2];
	B[q] = on[0] - mx - vx * (1 - rub) - nx * away;
	B[q + 1] = on[1] - my - vy * (1 - rub) - ny * away;
	B[q + 2] = on[2] - mz - vz * (1 - rub) - nz * away;
}

/** what a head's guides aim at while its spikes are on their way down @type {WeakMap<Float32Array, { lies: number, rest: Float32Array, room: Float32Array }>} */
const falling = new WeakMap();
/** how far a guide's neighbours are from it all along `rest` @param {Guides} g @param {Float32Array} rest @param {Float32Array} room */
export function roomOf(g, rest, room) {
	for (let e = 0; e < g.near.length; e++)
		for (let k = 0; k < POINTS && g.near[e] >= 0; k++) {
			const q = (Math.floor(e / NEAR) * POINTS + k) * 3, r = (g.near[e] * POINTS + k) * 3;
			room[e * POINTS + k] = len(rest[q] - rest[r], rest[q + 1] - rest[r + 1], rest[q + 2] - rest[r + 2]);
		}
}
/** A dry crop over its clipped back: from the head's widest part down its locks bend in to the skull, the further down and the nearer the tip the more.
 * Standing off it, their ends were a ledge in the outline. Only what is drawn is bent: how they move, and how they lie soaked, stays as it is.
 * @param {ArrayLike<number>} points the guides at rest, in the mesh's own space @param {Field} field @param {number} gap how near the skull they come
 * @param {(x: number, y: number, z: number) => number} much 0..1, by the place @returns {Float32Array} what to add to each point */
export function tuckIn(points, field, gap, much) {
	const out = new Float32Array(points.length), at = [0, 0, 0, 0];
	for (let q = 0; q < points.length; q += 3) {
		const [x, y, z] = [points[q], points[q + 1], points[q + 2]];
		const over = fieldAt(field, x, y, z, at)[0] - gap;
		if (!(over > 0 && over < 1e6)) continue;
		const by = over * much(x, y, z) * Math.min(1, ((q / 3) % POINTS) / 3);
		for (let c = 0; c < 3; c++) out[q + c] = -at[c + 1] * by;
	}
	return out;
}
/** Where a soaked crop's short back lies: from its roots straight down the skull and close to it, link by link as long as each is. By their guides' own ways the short
 * hairs there fanned out and stood off the skin like dry fuzz. @param {ArrayLike<number>} points the guides, in the mesh's own space @param {Field} field
 * @param {number} gap how near the skull @param {number[]} down in that space @param {(guide: number) => number} much 0 = leave this one out @returns {Float32Array} */
export function lieDown(points, field, gap, down, much) {
	const out = Float32Array.from(points), at = [0, 0, 0, 0];
	for (let i = 0; i * POINTS * 3 < points.length; i++) {
		if (!much(i)) continue;
		for (let k = 1; k < POINTS; k++) {
			const q = (i * POINTS + k) * 3, l = Math.hypot(points[q] - points[q - 3], points[q + 1] - points[q - 2], points[q + 2] - points[q - 1]);
			const n = fieldAt(field, out[q - 3], out[q - 2], out[q - 1], at)[0] < 1e6 ? at.slice(1) : [0, 0, 0], into = n[0] * down[0] + n[1] * down[1] + n[2] * down[2];
			const way = down.map((v, c) => v - n[c] * into), by = l / (Math.hypot(...way) || 1);
			for (let c = 0; c < 3; c++) out[q + c] = out[q - 3 + c] + way[c] * by;
			const off = fieldAt(field, out[q], out[q + 1], out[q + 2], at)[0] - gap;
			if (Math.abs(off) < 1e6) for (let c = 0; c < 3; c++) out[q + c] -= at[c + 1] * off * Math.min(1, k / 3);
		}
	}
	return out;
}
/** the combed shape, `lies` of the way to where it lies soaked, and how far neighbours are apart there @param {Guides} g @param {number} lies 0..1 */
export function laid(g, lies, turn = false) {
	const lay = /** @type {Float32Array} */ (g.lay);
	const was = falling.get(lay);
	if (was?.lies === lies) return was;
	const rest = was?.rest ?? new Float32Array(lay.length);
	for (let i = 0; i < g.count * POINTS; i++) {
		const q = i * 3, k = i % POINTS;
		// link by link and each as long as it is: halfway between up and down, the points alone would lie in a heap
		const d = [0, 1, 2].map((c) => (k ? g.rest[q + c] - g.rest[q + c - 3] : 0)), e = [0, 1, 2].map((c) => (k ? lay[q + c] - lay[q + c - 3] : 0));
		let way = d.map((v, c) => v + (e[c] - v) * lies);
		if (turn && k) {
			// a crop turns over from combed back to fallen forward, the same angle for the same water: straight across, it snapped over half way
			const [m, n] = [Math.hypot(...d) || 1, Math.hypot(...e) || 1];
			const angle = Math.acos(Math.min(1, Math.max(-1, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / (m * n))));
			if (angle > 0.01 && angle < 3.1) way = d.map((v, c) => (v / m) * Math.sin((1 - lies) * angle) + (e[c] / n) * Math.sin(lies * angle));
		}
		const by = k ? Math.hypot(...d) / (Math.hypot(...way) || 1) : 0;
		for (let c = 0; c < 3; c++) rest[q + c] = k ? rest[q + c - 3] + way[c] * by : g.rest[q + c] + (lay[q + c] - g.rest[q + c]) * lies;
	}
	const now = { lies, rest, room: was?.room ?? new Float32Array(g.room.length) };
	roomOf(g, rest, now.room);
	falling.set(lay, now);
	return now;
}

/**
 * One step of `h` seconds. Position based: move, rub along the neighbours, bend back toward the combed shape, keep the links' length, stay out of the head and the body.
 * @param {Guides} g @param {ArrayLike<number>} to @param {ArrayLike<number>} back per guide: mesh space to world at the end of this step, and its inverse
 * @param {Field} field @param {{ hold: number, gravity: number, damping: number, wind: number[], gap: number, was?: ArrayLike<number>, fastest?: number, cling?: number, join?: number, limp?: number, rub?: number,
 *   head?: number[], solids?: Solid[], cones?: Cone[], bodyGap?: number, time?: number, bulk?: number, bond?: number, home?: number, snug?: number, along?: number, sway?: number, surge?: number, peak?: number, late?: number, apart?: number, flutter?: number, windward?: number, fallen?: number, crop?: boolean }} p
 * wind = m/s^2, surge = how much harder than that it blows just now, for all locks at once, peak = the most of that, late = s until it has run down a lock, apart = s between the first lock and the last, windward = see windOf, gap = how far off the head hair lies, mesh units, was = `to` one step ago, fastest = m/s, cling = how wet it sticks, join = how much neighbours move as one, limp = how much of its own bend it lost,
 * rub = how it brakes on what it lies on, head = middle x y z and radius, world: what is behind it is out of the wind; bodyGap = metres,
 * bulk = how much of its combed room hair keeps (curls: nearly all), bond = how hard neighbours hold on to each other when they are pulled apart, home = m/s^2 at most, back to where it was combed, snug = the same, only back in to the head when it is thrown out, along = how much of the head's own way it goes with it while it turns, sway = how far the wind bends a lock, in its own lengths, fallen = 0..1, how far water has beaten spikes down @param {number} h
 */
export function stepGuides(g, to, back, field, p, h) {
	const { points: P, before: B, near } = g;
	// soaked spikes: held where lying hair would be, or each comes straight up out of the skin and breaks over at its first joint
	const lies = g.lay ? (p.fallen ?? 0) : 0;
	const { rest: R, room: gaps } = lies > 0 ? laid(g, lies, !!p.crop) : g;
	const cling = (p.cling ?? 0) * (g.lay && !p.crop ? lies ** 4 : 1); // a damp spike that still stands does not stick: it would curl down to the skin
	const was = p.was ?? to;
	const most = (p.fastest ?? Infinity) * h;
	const keep = 1 / (1 + p.damping * h);
	const long = g.h > 0 ? h / g.h : 1; // steps are not all as long
	g.h = h;
	/** a share per step, whatever the step @param {number} x of 1/90 s */
	const per = (x) => 1 - (1 - Math.min(x, 0.999)) ** (h * 90);
	/** what a set haircut holds against the weight, in a step of any length (its numbers were found at 120 steps a second) @param {number} x */
	const comb = (x) => 1 - (1 - Math.min(x, 0.999)) ** (h * 120);
	// the same for every guide, point by point
	for (let k = 1; k < POINTS; k++) combs[k] = comb(p.hold ** 6 * 0.3 * (1 - 0.85 * (k / (POINTS - 1)) ** 0.5));
	const stiff = per((0.02 + 0.9 * p.hold ** 2.2) * (1 - 0.6 * (p.limp ?? 0)));
	const join = per(p.join ?? 0);
	const rub = per(p.rub ?? 0.3);
	const part = per(0.1);
	const bond = per(p.bond ?? 0);
	const bulk = p.bulk ?? 0;
	const firm = per(0.22);
	const home = p.home ?? 0;
	const snug = p.head ? p.snug ?? 0 : 0;
	const along = per(p.along ?? 0);
	const ease = p.head ? p.head[3] * 0.25 : 0.03; // this far off is still at home
	// how hard the comb holds is nearly the same share for a step of any length
	const often = h * 90;
	const windy = len(p.wind[0], p.wind[1], p.wind[2]);
	const now = Math.min(p.peak ?? 9, p.surge ?? 1);
	// the gusts of the last half second: they run down a lock from its root to its tip, and reach each lock in its own time
	const past = (g.gusts ??= { list: new Float64Array(64).fill(1), at: 0 });
	past.at = (past.at + 1) & 63;
	past.list[past.at] = now;
	const surgeAt = (/** @type {number} */ ago) => {
		const n = Math.min(62, Math.max(0, ago) / h), k = Math.floor(n), f = n - k;
		return past.list[(past.at - k) & 63] * (1 - f) + past.list[(past.at - k - 1) & 63] * f;
	};
	const [late, apart] = [p.late ?? 0, p.apart ?? 0];
	const time = p.time ?? 0;
	const flutter = p.flutter ?? 0;
	if (windy > 1e-6) g.from = p.wind.map((v) => v / windy); // a gust that is over still leaves the hair on its way
	const [wx, wy, wz] = g.from;
	// the air behind a head swings from side to side (Strouhal), slower round a bigger one
	const beat = p.head ? Math.min(6, (0.2 * windy * 0.5) / Math.max(p.head[3] * 2, 1e-3)) * time * 6.2832 : 0;
	const size = g.count * POINTS * 3;
	if (join > 0) {
		// what the hair beside it does, from before anyone moved
		if (mean.length < size) mean = new Float32Array(size);
		for (let i = 0; i < g.count; i++)
			for (let k = 3; k < POINTS * 3; k++) {
				let sum = 0;
				let n = 0;
				for (let e = i * NEAR; e < i * NEAR + NEAR; e++) if (near[e] >= 0) {
					const o = near[e] * POINTS * 3 + k;
					sum += P[o] - B[o];
					n++;
				}
				const o = i * POINTS * 3 + k;
				mean[o] = n ? sum / n - (P[o] - B[o]) : 0;
			}
	}
	if (join > 0)
		// hair takes room and hair holds hair: two guides that run into each other, or are pulled apart, share it out. Before they move: what they lie on has the last word
		for (let i = 0; i < g.count; i++)
			for (let e = i * NEAR; e < i * NEAR + NEAR; e++) {
				const j = near[e];
				if (j < 0) continue;
				const scale = len(to[i * 16], to[i * 16 + 1], to[i * 16 + 2]);
				const roots = g.apart[e] * scale;
				const least = roots * 0.5 * (1 - 0.4 * (p.limp ?? 0));
				// only hair much longer than its roots are apart hangs together: a crop would be pulled up into balls
				const holds = bond * Math.min(1, Math.max(0, ((g.step * (POINTS - 1) * Math.min(g.cut[i], g.cut[j])) / roots - 3) / 2));
				for (let k = 2; k < POINTS; k++) {
					const q = (i * POINTS + k) * 3, r = (j * POINTS + k) * 3;
					const x = P[q] - P[r], y = P[q + 1] - P[r + 1], z = P[q + 2] - P[r + 2];
					const d = len(x, y, z);
					if (d < 1e-7) continue;
					const combed = gaps[e * POINTS + k] * scale;
					const some = p.hold > 0.8 ? Math.min(least, combed * 0.85) : least; // hair set in spikes ends in points: no room there
					const room = some + (combed * 0.85 - some) * bulk;
					// pulled apart, they hold on, up to where a lock comes loose
					const far = Math.max(combed, roots) * 1.25;
					let by = 0;
					if (d < room) by = ((room - d) / d) * (part + (firm - part) * bulk);
					else if (d > far) by = ((far - d) / d) * holds * Math.max(0, 1 - (d - far) / (far * 2));
					if (!by) continue;
					push(P, B, q, x * by, y * by, z * by);
					push(P, B, r, -x * by, -y * by, -z * by);
				}
			}
	for (let i = 0; i < g.count; i++) {
		const o = i * POINTS * 3;
		const m = i * 16;
		const step = g.step * g.cut[i];
		const phase = i * 2.399;
		// its own weight hardly bends short hair, and a step may not drop it by more than a tenth of a link, or it buckles and never comes to rest
		const weight = Math.min(1, (0.1 * step) / (9.81 * p.gravity * h * h + 1e-9));
		const gap = Math.min(p.gap, step / len(to[m], to[m + 1], to[m + 2])); // nor may it stand further off the skin than that
		const pace = 2.2 + 2.6 * ((i * 0.618034) % 1);
		const under = 0.4 + 0.6 * g.outer[i];
		// a gust takes hold of the outer locks first, of each in its own time and with its own strength
		const own = (i * 0.7548777) % 1;
		g.gust[i] += (windy - g.gust[i]) * (1 - Math.exp(-h / (0.05 + 0.45 * (1 - g.outer[i]) + 0.3 * own)));
		// what goes round with the head does so while it turns: with a head held still, or stopped, it hangs free
		let round = 0;
		for (let c = 0; c < 12; c += 8) round = Math.max(round, len(to[m + c] - was[m + c], to[m + c + 1] - was[m + c + 1], to[m + c + 2] - was[m + c + 2]) / (len(to[m + c], to[m + c + 1], to[m + c + 2]) || 1));
		const turns = Math.min(1, round / h / 3);
		carry(was, m, R[o], R[o + 1], R[o + 2], b3);
		carry(to, m, R[o], R[o + 1], R[o + 2], a3);
		for (let c = 0; c < 3; c++) [P[o + c], B[o + c]] = [a3[c], b3[c]];
		// hair combed to the side the wind comes from is pressed to the head: free to bend as far as the rest, a lock of it would fly over the crown
		let upwind = 0;
		if (p.head && p.sway) {
			const tip = o + (POINTS - 1) * 3;
			carry(to, m, R[tip], R[tip + 1], R[tip + 2], a3);
			upwind = Math.min(1, Math.max(0, -((a3[0] - p.head[0]) * wx + (a3[1] - p.head[1]) * wy + (a3[2] - p.head[2]) * wz) / p.head[3] / 0.6));
		}
		const wait = apart * own;
		const swayIn = (0.7 + 0.6 * ((i * 0.5698403) % 1)) * (1 - (p.windward ?? 0) * upwind);
		const over = 1 + 2 * Math.max(0, -(p.windward ?? 0)) * upwind; // and what is to wrap over the head is blown there harder
		for (let k = 1; k < POINTS; k++) {
			const q = o + k * 3;
			const x = P[q], y = P[q + 1], z = P[q + 2];
			let vx = (x - B[q]) * long, vy = (y - B[q + 1]) * long, vz = (z - B[q + 2]) * long;
			if (join > 0) {
				vx += mean[q] * join * long;
				vy += mean[q + 1] * join * long;
				vz += mean[q + 2] * join * long;
			}
			let ax = 0, ay = -9.81 * p.gravity * weight, az = 0;
			if (home > 0 || snug > 0 || along > 0 || p.sway) carry(to, m, R[q], R[q + 1], R[q + 2], a3);
			if (g.gust[i] > 1e-3) {
				// the head shelters the roots and what hangs behind it, and a gust travels through the hair
				// what hangs under other hair is out of it: the outer locks go first
				let w = Math.min(1, (k / (POINTS - 1)) * 2) * under;
				let side = 0;
				if (p.head) {
					const dx = x - p.head[0], dy = y - p.head[1], dz = z - p.head[2];
					const lee = dx * wx + dy * wy + dz * wz;
					const off = len(dx - lee * wx, dy - lee * wy, dz - lee * wz) / p.head[3];
					const behind = Math.min(1, Math.max(0, lee / p.head[3] + 0.3)) * Math.min(1, Math.max(0, 1.6 - off));
					w *= 1 - 0.6 * behind;
					side = 0.3 * windy * w * Math.sin(beat - lee * 6 + phase * 0.12);
				}
				const down = (x * wx + y * wy + z * wz) * 3;
				// every lock has its own gusts, at its own pace
				const blown = Math.max(0, 1 + 0.8 * Math.sin(down - time * pace + phase) + 0.4 * Math.sin(down * 2 - time * pace * 2.3 + phase * 1.7));
				// it bends so far and no further, and with every gust a little more or less
				const surge = surgeAt(wait + (late * k) / (POINTS - 1));
				const sway = (p.sway ?? Infinity) * surge * swayIn;
				const gone = p.sway && sway > 0 ? ((x - a3[0]) * wx + (y - a3[1]) * wy + (z - a3[2]) * wz) / (k * step * sway * (0.1 + 0.9 * blown)) : 0;
				const gust = g.gust[i] * surge * over * w * blown * (1 - Math.min(1, Math.max(0, gone)) ** 3);
				ax += wx * gust - wz * side;
				ay += wy * gust + 0.25 * side;
				az += wz * gust + wx * side;
				if (flutter) {
					// the free end of a lock is never held still by the wind, however steady it blows: it shivers across it, each at its own pace
					const t = time * (8 + 5 * own) + phase - k * 0.35;
					const by = flutter * g.gust[i] * under * (k / (POINTS - 1)) ** 2;
					const across = by * Math.sin(t);
					ax -= wz * across;
					ay += by * 0.6 * Math.sin(t * 1.37 + phase);
					az += wx * across;
				}
			}
			if (along > 0) {
				// it sticks to the head and to the hair on it, and goes round with them: less so towards its end
				carry(was, m, R[q], R[q + 1], R[q + 2], b3);
				const by = along * turns * (1 - (0.6 * k) / (POINTS - 1));
				vx += (a3[0] - b3[0] - vx) * by;
				vy += (a3[1] - b3[1] - vy) * by;
				vz += (a3[2] - b3[2] - vz) * by;
			}
			if (snug > 0 && p.head) {
				// thrown further out from the head than it was combed: it sticks to what it hangs with, and that holds it back
				const dx = x - p.head[0], dz = z - p.head[2];
				const out = len(dx, dz);
				const more = out - len(a3[0] - p.head[0], a3[2] - p.head[2]) - ease * 0.3;
				if (more > 0) {
					const by = (snug * turns * more) / ((more + ease * 0.5) * (out + 1e-9));
					ax -= dx * by;
					az -= dz * by;
				}
			}
			if (home > 0) {
				const hx = a3[0] - x, hy = a3[1] - y, hz = a3[2] - z;
				const off = len(hx, hy, hz);
				const by = (home * Math.max(0, off - ease)) / (off * (off + ease) + 1e-9);
				ax += hx * by;
				ay += hy * by;
				az += hz * by;
			}
			vx = (vx + ax * h * h) * keep;
			vy = (vy + ay * h * h) * keep;
			vz = (vz + az * h * h) * keep;
			const v = len(vx, vy, vz);
			const go = v > most ? most / v : 1; // the head pulled it along: that is not a throw
			B[q] = x;
			B[q + 1] = y;
			B[q + 2] = z;
			P[q] = x + vx * go;
			P[q + 1] = y + vy * go;
			P[q + 2] = z + vz * go;
			// where it leaves the head it stands as combed; swept off a face or stiff as a spike, further out too
			const held = k === 1 ? 0.6 : lies * 0.05 * (1 - (0.7 * k) / (POINTS - 1)) + combs[k] + g.grip[i] * 0.12 * Math.max(0, 1 - (k / (POINTS - 1)) * 2.2) + (g.settled ? 0.08 : 0.01) * (1 - weight);
			if (held > 0.001) {
				carry(to, m, R[q], R[q + 1], R[q + 2], a3);
				const by = Math.min(1, held * often);
				for (let c = 0; c < 3; c++) P[q + c] += (a3[c] - P[q + c]) * by;
			}
		}
		// its own bend: each link wants to stand to the one before it as combed
		for (let k = 1; k < POINTS - 1; k++) {
			const q = o + k * 3;
			const s = stiff * (1 - (0.7 * k) / (POINTS - 2)) * 0.5;
			const ux = R[q] - R[q - 3], uy = R[q + 1] - R[q - 2], uz = R[q + 2] - R[q - 1];
			const sx = R[q + 3] - R[q], sy = R[q + 4] - R[q + 1], sz = R[q + 5] - R[q + 2];
			let fx = to[m] * ux + to[m + 4] * uy + to[m + 8] * uz, fy = to[m + 1] * ux + to[m + 5] * uy + to[m + 9] * uz, fz = to[m + 2] * ux + to[m + 6] * uy + to[m + 10] * uz;
			let tx = P[q] - P[q - 3], ty = P[q + 1] - P[q - 2], tz = P[q + 2] - P[q - 1];
			const fl = len(fx, fy, fz) || 1, tl = len(tx, ty, tz) || 1;
			fx /= fl;
			fy /= fl;
			fz /= fl;
			tx /= tl;
			ty /= tl;
			tz /= tl;
			const cos = fx * tx + fy * ty + fz * tz;
			if (cos < -0.95) continue;
			const rx = fy * tz - fz * ty, ry = fz * tx - fx * tz, rz = fx * ty - fy * tx;
			const lx = to[m] * sx + to[m + 4] * sy + to[m + 8] * sz, ly = to[m + 1] * sx + to[m + 5] * sy + to[m + 9] * sz, lz = to[m + 2] * sx + to[m + 6] * sy + to[m + 10] * sz;
			const ex = ry * lz - rz * ly, ey = rz * lx - rx * lz, ez = rx * ly - ry * lx;
			const f = 1 / (1 + cos);
			const dx = (P[q] + lx + ex + (ry * ez - rz * ey) * f - P[q + 3]) * s;
			const dy = (P[q + 1] + ly + ey + (rz * ex - rx * ez) * f - P[q + 4]) * s;
			const dz = (P[q + 2] + lz + ez + (rx * ey - ry * ex) * f - P[q + 5]) * s;
			P[q] -= dx;
			P[q + 1] -= dy;
			P[q + 2] -= dz;
			P[q + 3] += dx;
			P[q + 4] += dy;
			P[q + 5] += dz;
		}
		// which things this one can touch at all
		let solids = 0;
		if (p.solids) {
			const e = o + (POINTS - 1) * 3, mid = o + (POINTS >> 1) * 3;
			const cx = (P[o] + P[e]) / 2, cy = (P[o + 1] + P[e + 1]) / 2, cz = (P[o + 2] + P[e + 2]) / 2;
			const wide = Math.max(len(P[o] - cx, P[o + 1] - cy, P[o + 2] - cz), len(P[mid] - cx, P[mid + 1] - cy, P[mid + 2] - cz)) + step * 2;
			for (const s of p.solids) if (len(s.middle[0] - cx, s.middle[1] - cy, s.middle[2] - cz) < s.reach + wide) close[solids++] = s;
		}
		for (let round = 0; round < 2; round++) {
			keepLength(P, o, step);
			if (round === 0) keepLength(P, o, step);
			for (let k = 1; k < POINTS; k++) {
				const q = o + k * 3;
				carry(back, m, P[q], P[q + 1], P[q + 2], a3);
				fieldAt(field, a3[0], a3[1], a3[2], hit);
				const deep = gap * (0.4 + 0.6 * Math.min(1, k / 3)) - hit[0];
				if (deep <= 0) {
					// soaked hair sticks to what it lies near
					const near = cling ? 1 + deep / (p.gap * 14) : 0;
					if (near > 0) {
						const by = deep * near * cling;
						carry(to, m, a3[0] + hit[1] * by, a3[1] + hit[2] * by, a3[2] + hit[3] * by, b3);
						// not up under a chin: there it hangs free
						const cx = b3[0] - P[q], cy = b3[1] - P[q + 1], cz = b3[2] - P[q + 2];
						const held = Math.min(1, Math.max(0, 1 - (1.6 * cy) / (len(cx, cy, cz) || 1)));
						P[q] += cx * held;
						P[q + 1] += cy * held;
						P[q + 2] += cz * held;
					}
				} else {
					const x = a3[0] + hit[1] * deep, y = a3[1] + hit[2] * deep, z = a3[2] + hit[3] * deep;
					carry(to, m, x, y, z, b3);
					carry(was, m, x, y, z, c3);
					rest(P, B, q, b3, c3, b3[0] - P[q], b3[1] - P[q + 1], b3[2] - P[q + 2], rub);
				}
				if (solids || p.cones) offBody(P, B, q, p, solids, rub);
			}
		}
	}
}

/** a push that is no throw @param {Float32Array} P @param {Float32Array} B @param {number} q @param {number} x @param {number} y @param {number} z */
function push(P, B, q, x, y, z) {
	P[q] += x;
	P[q + 1] += y;
	P[q + 2] += z;
	B[q] += x;
	B[q + 1] += y;
	B[q + 2] += z;
}

/** One point off the neck, the shoulders and whatever else is near. @param {Float32Array} P @param {Float32Array} B @param {number} q @param {{ solids?: Solid[], cones?: Cone[], bodyGap?: number }} p
 * @param {number} solids how many of `close` count @param {number} rub */
function offBody(P, B, q, p, solids, rub) {
	const gap = p.bodyGap ?? 0;
	for (let i = 0; i < solids; i++) {
		const s = close[i];
		const x = P[q] - s.middle[0], y = P[q + 1] - s.middle[1], z = P[q + 2] - s.middle[2];
		if (x * x + y * y + z * z > s.reach * s.reach) continue;
		carry(s.back, 0, P[q], P[q + 1], P[q + 2], a3);
		const f = s.field, last = f.size - 1;
		if (a3[0] < f.min[0] || a3[1] < f.min[1] || a3[2] < f.min[2] || a3[0] > f.min[0] + f.cell[0] * last || a3[1] > f.min[1] + f.cell[1] * last || a3[2] > f.min[2] + f.cell[2] * last) continue;
		fieldAt(f, a3[0], a3[1], a3[2], hit);
		const deep = gap / s.scale - hit[0];
		if (deep <= 0) continue;
		const ax = a3[0] + hit[1] * deep, ay = a3[1] + hit[2] * deep, az = a3[2] + hit[3] * deep;
		carry(s.to, 0, ax, ay, az, b3);
		carry(s.was, 0, ax, ay, az, c3);
		rest(P, B, q, b3, c3, b3[0] - P[q], b3[1] - P[q + 1], b3[2] - P[q + 2], rub);
	}
	if (p.cones) for (const c of p.cones) {
		const ux = c.b[0] - c.a[0], uy = c.b[1] - c.a[1], uz = c.b[2] - c.a[2];
		const t = Math.min(1, Math.max(0, ((P[q] - c.a[0]) * ux + (P[q + 1] - c.a[1]) * uy + (P[q + 2] - c.a[2]) * uz) / (ux * ux + uy * uy + uz * uz || 1)));
		const mx = c.a[0] + ux * t, my = c.a[1] + uy * t, mz = c.a[2] + uz * t;
		const x = P[q] - mx, y = P[q + 1] - my, z = P[q + 2] - mz;
		const d = len(x, y, z);
		const r = c.ra + (c.rb - c.ra) * t + gap;
		if (d >= r || d < 1e-7) continue;
		const f = r / d;
		b3[0] = mx + x * f;
		b3[1] = my + y * f;
		b3[2] = mz + z * f;
		for (let e = 0; e < 3; e++) c3[e] = b3[e] - (c.a[e] - c.wasA[e]) * (1 - t) - (c.b[e] - c.wasB[e]) * t;
		rest(P, B, q, b3, c3, x, y, z, rub);
	}
}

/** On which side of what it lies on each guide falls: -1 behind it, 1 in front, 0 where it touches nothing. Guides on two sides of a shoulder
 * share no hair (hsTogether in hairShader.js), it would go through it. Goes over in time, or a hair would jump.
 * @param {Guides} g @param {Float32Array} sides @param {{ solids?: Solid[], cones?: Cone[], bodyGap?: number }} p @param {ArrayLike<number>} front the way the face looks, world
 * @param {number} near metres @param {number} by how much of the way there, 0..1 */
export function sidesOf(g, sides, p, front, near, by) {
	const reach = near + (p.bodyGap ?? 0);
	for (let i = 0; i < g.count; i++) {
		let best = 0;
		/** @param {number} x @param {number} y @param {number} z the way out of the thing here @param {number} d metres to it */
		const lies = (x, y, z, d) => {
			const v = ((x * front[0] + y * front[1] + z * front[2]) / (len(x, y, z) || 1)) * Math.min(1, 2 - (2 * d) / reach);
			if (Math.abs(v) > Math.abs(best)) best = v;
		};
		for (let k = POINTS >> 2; k < POINTS; k++) {
			const q = (i * POINTS + k) * 3;
			const x = g.points[q], y = g.points[q + 1], z = g.points[q + 2];
			for (const s of p.solids ?? []) {
				if (len(x - s.middle[0], y - s.middle[1], z - s.middle[2]) > s.reach + reach) continue;
				carry(s.back, 0, x, y, z, a3);
				const f = s.field, last = f.size - 1;
				if (a3.some((v, e) => v < f.min[e] || v > f.min[e] + f.cell[e] * last)) continue;
				fieldAt(f, a3[0], a3[1], a3[2], hit);
				if (hit[0] * s.scale > reach) continue;
				const t = s.to;
				lies(t[0] * hit[1] + t[4] * hit[2] + t[8] * hit[3], t[1] * hit[1] + t[5] * hit[2] + t[9] * hit[3], t[2] * hit[1] + t[6] * hit[2] + t[10] * hit[3], hit[0] * s.scale);
			}
			for (const c of p.cones ?? []) {
				const ux = c.b[0] - c.a[0], uy = c.b[1] - c.a[1], uz = c.b[2] - c.a[2];
				const t = Math.min(1, Math.max(0, ((x - c.a[0]) * ux + (y - c.a[1]) * uy + (z - c.a[2]) * uz) / (ux * ux + uy * uy + uz * uz || 1)));
				const nx = x - c.a[0] - ux * t, ny = y - c.a[1] - uy * t, nz = z - c.a[2] - uz * t;
				const d = len(nx, ny, nz) - c.ra - (c.rb - c.ra) * t;
				if (d <= reach) lies(nx, ny, nz, d);
			}
		}
		sides[i] += (best - sides[i]) * by;
	}
}

/** How much of a hair's hold is left when it is wet: what a comb laid back stays about there, but spikes stand by themselves, and soaked they
 * are too heavy for that and fall. @param {number} hold 0..1 @param {number} wet 0..1 */
export const holdWhenWet = (hold, wet) => hold * (1 - 0.7 * wet * (1 - 0.75 * hold ** 4)) * (1 - 0.8 * wet * Math.max(0, hold * 10 - 9));

/** Comb the guides: from each root along the comb, bending over to hang, round the head; then let them settle.
 * @param {Guides} g @param {Roots} roots @param {number[]} ids the roots that are guides @param {ArrayLike<number>} to @param {ArrayLike<number>} back
 * @param {Field} field @param {{ length: number, hold: number, keep?: boolean, comb: (x: number, y: number, z: number) => number[], grip?: (x: number, y: number, z: number) => number, cut?: (x: number, y: number, z: number) => number, down: number[], gap: number, height: number }} p mesh units, mesh space; height = the head's
 * @param {number} worldStep one link in metres */
export function combGuides(g, roots, ids, to, back, field, p, worldStep) {
	g.step = worldStep;
	for (let i = 0; i < g.count; i++) {
		const r = ids[i] * 3;
		g.cut[i] = p.cut?.(roots.at[r], roots.at[r + 1], roots.at[r + 2]) ?? 1;
		const link = (p.length * g.cut[i]) / (POINTS - 1);
		const o = i * POINTS * 3;
		const n = [roots.normal[r], roots.normal[r + 1], roots.normal[r + 2]];
		const c = p.comb(roots.at[r], roots.at[r + 1], roots.at[r + 2]);
		const cl = len(c[0], c[1], c[2]) || 1;
		const at = [roots.at[r], roots.at[r + 1], roots.at[r + 2]];
		g.rest.set(at, o);
		let far = 0;
		const grip = (g.grip[i] = p.grip?.(at[0], at[1], at[2]) ?? 0);
		for (let k = 1; k < POINTS; k++) {
			const t = k / (POINTS - 1);
			// limp hair lies down on the head and turns down within a third of it, however long it is; firm hair stands and keeps its way
			const firm = p.hold * p.hold;
			const out = (1 - t * (1 - 0.7 * firm)) * (0.1 + 1.6 * firm + 0.35 * p.hold * Math.max(0, 1 - k / 2));
			const gone = (k * link) / p.height;
			const limp = Math.max(0, gone - 0.06 - 0.12 * grip) * 3.2;
			const fall = Math.min(1, limp + (Math.max(0, t - 0.3 * grip) * 0.4 * (1 - 0.8 * firm) - limp) * Math.min(1, firm * 1.6));
			const d = [0, 1, 2].map((q) => n[q] * out + (c[q] / cl) * (1 - fall) * (1 - 0.75 * firm) + p.down[q] * (fall - 0.3 * firm * firm));
			// along the head, not into it
			fieldAt(field, at[0], at[1], at[2], hit);
			const into = d[0] * hit[1] + d[1] * hit[2] + d[2] * hit[3];
			if (hit[0] < p.height * 0.12 && into < 0) for (let q = 0; q < 3; q++) d[q] -= hit[q + 1] * into;
			const l = len(d[0], d[1], d[2]) || 1;
			for (let q = 0; q < 3; q++) at[q] += (d[q] / l) * link;
			// how long this link is in the world: a head squeezed from the side has shorter hair there
			const m = i * 16;
			far += Math.hypot(...[0, 1, 2].map((q) => (to[m + q] * d[0] + to[m + 4 + q] * d[1] + to[m + 8 + q] * d[2]) / l)) * link;
			fieldAt(field, at[0], at[1], at[2], hit);
			const deep = p.gap - hit[0];
			if (deep > 0) for (let q = 0; q < 3; q++) at[q] += hit[q + 1] * deep;
			// limp hair lies on the top of a head: a long link leaves a round one straight ahead, and a lock would stand over it as a loop
			const high = (hit[0] - p.gap - p.height * 0.005) * Math.max(0, 1 - 10 * firm) * Math.min(1, Math.max(0, -2.5 * (hit[1] * p.down[0] + hit[2] * p.down[1] + hit[3] * p.down[2])));
			if (high > 0 && hit[0] < p.height * 0.25) for (let q = 0; q < 3; q++) at[q] -= hit[q + 1] * Math.min(high, link * 0.5);
			g.rest.set(at, o + k * 3);
		}
		if (far > 0) g.cut[i] = far / (worldStep * (POINTS - 1));
		// a slider moved: the hair in the air finds its new length and shape by itself
		for (let k = 0; k < POINTS && !(p.keep && g.ready); k++) {
			carry(to, i * 16, g.rest[o + k * 3], g.rest[o + k * 3 + 1], g.rest[o + k * 3 + 2], a3);
			g.points.set(a3, o + k * 3);
			g.before.set(a3, o + k * 3);
		}
	}
	// how far neighbours are apart along the way, and what hangs over what: hair from higher up lies on top
	const high = Array.from(ids, (id) => -(roots.at[id * 3] * p.down[0] + roots.at[id * 3 + 1] * p.down[1] + roots.at[id * 3 + 2] * p.down[2]));
	const order = high.slice(0, g.count).sort((a, b) => a - b);
	for (let i = 0; i < g.count; i++) {
		g.outer[i] = order.indexOf(high[i]) / Math.max(1, g.count - 1);
	}
	roomOf(g, g.rest, g.room);
	g.ready = true;
}

/** The places half way down the head that hang furthest in front, up to eight on either side of a face: where they stand in `at`.
 * @param {ArrayLike<number>} at guides in the world, `per` places each @param {number} per @param {{ x: number, y: number, z: number }} top of the head @param {{ x: number, y: number, z: number }} face
 * @param {{ x: number, y: number, z: number }} down through the head, divided by its height @returns {[number[], number[]]} */
export function hangsBeside(at, per, top, face, down) {
	const tall = 1 / Math.hypot(down.x, down.y, down.z);
	const side = [(face.y * down.z - face.z * down.y) * tall, (face.z * down.x - face.x * down.z) * tall, (face.x * down.y - face.y * down.x) * tall];
	/** @type {[number, number][][]} */
	const found = [[], []];
	for (let g = 0; g < at.length / 3 / per; g++) {
		let [near, most, i] = [0.12, 0, -1];
		for (let k = 1; k < per; k++) {
			const o = (g * per + k) * 3, off = Math.abs((at[o] - top.x) * down.x + (at[o + 1] - top.y) * down.y + (at[o + 2] - top.z) * down.z - 0.5);
			if (off < near) [near, i] = [off, o];
		}
		if (i < 0) continue;
		const [x, y, z] = [at[i] - top.x, at[i + 1] - top.y, at[i + 2] - top.z], across = x * side[0] + y * side[1] + z * side[2];
		most = (x * face.x + y * face.y + z * face.z) / Math.max(Math.abs(across), 1e-6);
		if (most > 0) found[across > 0 ? 1 : 0].push([most, i]);
	}
	return /** @type {[number[], number[]]} */ (found.map((f) => f.sort((a, b) => b[0] - a[0]).slice(0, 8).map((x) => x[1])));
}
