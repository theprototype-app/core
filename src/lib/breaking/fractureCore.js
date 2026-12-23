// Cutting a mesh into pieces that fit together. Pure numbers in, pure numbers out: it runs in a worker, and the same
// mesh, pattern and seed give the same pieces on every device (a piece is known by its cell's number).
//
// Every pattern is a set of CONVEX CELLS that fill space. A piece is the mesh cut by the planes of its cell, one
// after the other, each cut closed again with a lid. A lid remembers the cell behind it: that is what a piece holds
// on to (breakCore.js) and the area it holds by.

import { ShapeUtils, Vector2 } from 'three';

export const PATTERNS = ['stone', 'glass', 'wood', 'brick'];
export const MAX_PIECES = 200;
export const MAX_TRIANGLES = 20000;
/** and all its pieces together have no more than this */
const MAX_MADE = 400000;

/** numbers a corner carries: position, normal, uv */
const W = 8;

/** @param {number} seed */
export function random(seed) {
	let a = (seed * 2654435761) >>> 0 || 1;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * @typedef {{corners: Float64Array | number[], mats: number[]}} Soup corners: W numbers each, three to a triangle;
 *   mats: the material of each triangle, or -1 - cell for a lid
 * @typedef {{n: number[], d: number, to: number, part?: number}} Plane keeps n.x <= d; `to` = the cell behind it, along `part` of it
 * @typedef {{id: number, corners: Float64Array, mats: Int32Array, center: number[], volume: number, touches: {to: number, area: number}[], open: boolean, faces?: Map<number, number>}} Piece
 *   faces: for a piece of many cells, the piece each of its lids looks at
 */

/** corners in the same place become the same numbers, so a cut meets them alike @param {number} step */
function snapper(step) {
	/** @type {Map<number, number[][]>} (places that share a number by chance are told apart by how far they are) */
	const grid = new Map();
	const keyOf = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ k) => Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791);
	return (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => {
		const [i, j, l] = [Math.floor(x / step - 0.5), Math.floor(y / step - 0.5), Math.floor(z / step - 0.5)];
		if (grid.size)
			for (let k = 0; k < 8; k++) {
				const row = grid.get(keyOf(i + (k & 1), j + ((k >> 1) & 1), l + (k >> 2)));
				if (row) for (const p of row) if (Math.abs(p[0] - x) < step && Math.abs(p[1] - y) < step && Math.abs(p[2] - z) < step) return p;
			}
		const p = [x, y, z];
		const key = keyOf(Math.floor(x / step), Math.floor(y / step), Math.floor(z / step));
		const row = grid.get(key);
		if (row) row.push(p);
		else grid.set(key, [p]);
		return p;
	};
}

/** @param {ArrayLike<number>} c @returns {{min: number[], max: number[], size: number}} */
export function boundsOf(c) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < c.length; i += W)
		for (let k = 0; k < 3; k++) {
			if (c[i + k] < min[k]) min[k] = c[i + k];
			if (c[i + k] > max[k]) max[k] = c[i + k];
		}
	return { min, max, size: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1 };
}

/** @param {number[]} out @param {ArrayLike<number>} c @param {number} i @param {number} j @param {number[]} s the distances of the three @param {number} a @param {number} b */
function cross(out, c, i, j, s, a, b) {
	// from the same end whichever triangle asks, or two neighbours would disagree in the last digit
	let flip = false;
	for (let k = 0; k < 3; k++)
		if (c[i + k] !== c[j + k]) {
			flip = c[i + k] > c[j + k];
			break;
		}
	if (flip) [i, j, a, b] = [j, i, b, a];
	const t = s[a] / (s[a] - s[b]);
	const at = out.length;
	for (let k = 0; k < W; k++) out.push(c[i + k] + (c[j + k] - c[i + k]) * t);
	return at;
}

/**
 * What of a mesh lies behind a plane, closed again.
 * @param {Soup} soup @param {Plane} plane @param {number} size the whole mesh's, for the tolerances
 * @returns {Soup & {open: boolean}}
 */
export function cut(soup, plane, size) {
	const { n } = plane;
	const c = soup.corners;
	const count = c.length / W;
	const s = new Float64Array(count);
	let d = plane.d;
	let [some, all] = [false, true];
	// a corner exactly on the plane would leave the lid's outline open: step aside
	for (let turn = 0; turn < 8; turn++) {
		let on = false;
		[some, all] = [false, true];
		for (let i = 0; i < count; i++) {
			s[i] = n[0] * c[i * W] + n[1] * c[i * W + 1] + n[2] * c[i * W + 2] - d;
			if (Math.abs(s[i]) < size * 2e-6) on = true;
			if (s[i] <= 0) some = true;
			else all = false;
		}
		if (!on) break;
		d += size * 5.3e-6;
	}
	if (all) return { ...soup, open: false };
	if (!some) return { corners: [], mats: [], open: false };
	/** @type {number[]} */
	const out = [];
	/** @type {number[]} */
	const mats = [];
	/** @type {number[][]} pairs of corners along the cut */
	const edges = [];
	const node = snapper(size * 1e-6);
	const copy = (/** @type {number} */ i) => {
		const at = out.length;
		for (let k = 0; k < W; k++) out.push(c[i + k]);
		return at;
	};
	for (let t = 0; t * 3 < count; t++) {
		const v = [t * 3, t * 3 + 1, t * 3 + 2];
		const inside = v.map((i) => s[i] <= 0);
		const kept = +inside[0] + +inside[1] + +inside[2];
		if (!kept) continue;
		if (kept === 3) {
			for (const i of v) copy(i * W);
			mats.push(soup.mats[t]);
			continue;
		}
		const near = v.map((i) => s[i]);
		// turn it until the odd one out is first
		const odd = inside.findIndex((on) => on === (kept === 1));
		const [a, b, e] = [odd, (odd + 1) % 3, (odd + 2) % 3];
		/** @type {number} */
		let from;
		/** @type {number} */
		let to;
		if (kept === 1) {
			copy(v[a] * W);
			from = cross(out, c, v[a] * W, v[b] * W, near, a, b);
			to = cross(out, c, v[a] * W, v[e] * W, near, a, e);
			mats.push(soup.mats[t]);
		} else {
			to = cross(out, c, v[a] * W, v[b] * W, near, a, b);
			copy(v[b] * W);
			copy(v[e] * W);
			const again = out.slice(to, to + W);
			copy(v[e] * W);
			from = cross(out, c, v[a] * W, v[e] * W, near, a, e);
			out.push(...again);
			// (a-b), b, e  and  e, (a-e), (a-b)
			mats.push(soup.mats[t], soup.mats[t]);
			// the outline runs from (a-e) to (a-b) along this face
			edges.push([from, to]);
			continue;
		}
		edges.push([from, to]);
	}
	const open = lid(out, mats, edges, plane, node, size);
	return { corners: out, mats, open };
}

/** close the cut: loops out of its edges, holes put in what they are holes of
 * @param {number[]} out @param {number[]} mats @param {number[][]} edges @param {Plane} plane
 * @param {(x: number, y: number, z: number) => number[]} node @param {number} size @param {boolean} [straight] leave out corners that lie on a straight run @returns {boolean} part of it could not be closed */
function lid(out, mats, edges, plane, node, size, straight = false) {
	const { n } = plane;
	/** @type {Map<number[], number[][]>} the face runs from -> to, so the lid runs to -> from */
	const next = new Map();
	for (const [i, j] of edges) {
		const a = node(out[j], out[j + 1], out[j + 2]);
		const b = node(out[i], out[i + 1], out[i + 2]);
		if (a === b) continue;
		const back = next.get(b);
		const twin = back?.indexOf(a) ?? -1;
		if (twin >= 0) {
			// there and back again: two faces that touch along the cut
			back?.splice(twin, 1);
			continue;
		}
		const row = next.get(a);
		if (row) row.push(b);
		else next.set(a, [b]);
	}
	const k = Math.abs(n[0]) > Math.abs(n[1]) ? (Math.abs(n[0]) > Math.abs(n[2]) ? 0 : 2) : Math.abs(n[1]) > Math.abs(n[2]) ? 1 : 2;
	const help = [0, 0, 0];
	help[(k + 1) % 3] = 1;
	const u = unit(crossed(help, n));
	const v = crossed(n, u);
	/** @type {{at: number[][], flat: any[], area: number}[]} */
	const loops = [];
	let open = false;
	/** an outline that stops short goes on at the nearest corner, if that is next to it @param {number[]} here @param {number[]} start */
	const bridge = (here, start) => {
		let best = null;
		let near = size * 2e-4;
		for (const [p, row] of [...next, /** @type {[number[], number[][]]} */ ([start, [start]])]) {
			if (!row.length) continue;
			const far = Math.hypot(p[0] - here[0], p[1] - here[1], p[2] - here[2]);
			if (far < near) [best, near] = [p, far];
		}
		return best;
	};
	for (const start of next.keys()) {
		while (next.get(start)?.length) {
			const at = [start];
			let here = start;
			for (;;) {
				const to = next.get(here)?.pop() ?? bridge(here, start);
				if (!to) {
					open = true;
					at.length = 0;
					break;
				}
				if (to === start) break;
				at.push(to);
				here = to;
			}
			if (straight)
				for (let i = at.length - 1; i >= 0 && at.length > 3; i--) {
					const [p, q, r] = [at[(i + at.length - 1) % at.length], at[i], at[(i + 1) % at.length]];
					const x = crossed(q.map((v, k) => v - p[k]), r.map((v, k) => v - p[k]));
					if (Math.hypot(x[0], x[1], x[2]) < size * 1e-5 * Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2])) at.splice(i, 1);
				}
			if (at.length < 3) continue;
			const flat = at.map((p) => new Vector2(dot(p, u), dot(p, v)));
			loops.push({ at, flat, area: ShapeUtils.area(flat) });
		}
	}
	const rims = loops.filter((l) => l.area > 0);
	for (const rim of rims) {
		const holes = loops.filter((l) => {
			if (l.area >= 0 || -l.area > rim.area || !within(l.flat[0], rim.flat)) return false;
			return !rims.some((r) => r !== rim && r.area < rim.area && r.area > -l.area && within(l.flat[0], r.flat));
		});
		const places = [rim.at, ...holes.map((h) => h.at)].flat();
		for (const f of ShapeUtils.triangulateShape(rim.flat, holes.map((h) => h.flat))) {
			const [a, b, c] = f.map((i) => places[i]);
			if (!a || !b || !c) continue;
			for (const p of [a, b, c]) out.push(p[0], p[1], p[2], n[0], n[1], n[2], dot(p, u), dot(p, v));
			mats.push(-1 - plane.to);
		}
	}
	return open;
}

/**
 * Every cut splits the lids of the cuts before it, so they end up in slivers. Each is closed again here in as few
 * triangles as its outline needs. One that would not come out the same size stays as it was.
 * @param {Soup} soup @param {number} size @returns {Soup}
 */
function tidy(soup, size) {
	/** @type {number[]} */
	const out = [];
	/** @type {number[]} */
	const mats = [];
	/** @type {Map<number, number[]>} */
	const lids = new Map();
	const c = soup.corners;
	const keep = (/** @type {number} */ t) => {
		for (let k = t * W * 3; k < (t + 1) * W * 3; k++) out.push(c[k]);
		mats.push(soup.mats[t]);
	};
	for (let t = 0; t < soup.mats.length; t++) {
		if (soup.mats[t] >= 0) keep(t);
		else if (lids.has(soup.mats[t])) lids.get(soup.mats[t])?.push(t);
		else lids.set(soup.mats[t], [t]);
	}
	for (const [m, list] of lids) {
		const at = list[0] * W * 3;
		const n = [c[at + 3], c[at + 4], c[at + 5]];
		const node = snapper(size * 1e-6);
		/** @type {number[][]} */
		const edges = [];
		for (let i = 0; i < list.length; i++)
			for (let q = 0; q < 3; q++) edges.push([(i * 3 + ((q + 1) % 3)) * W, (i * 3 + q) * W]);
		// `lid` reads its corners from what it writes to
		/** @type {number[]} */
		const made = [];
		for (const t of list) for (let k = t * W * 3; k < (t + 1) * W * 3; k++) made.push(c[k]);
		const from = made.length;
		/** @type {number[]} */
		const kinds = [];
		const open = lid(made, kinds, edges, { n, d: 0, to: -1 - m }, node, size, true);
		const was = areaOf(c, list);
		const now = areaOf(made, kinds.map((_, i) => from / W / 3 + i));
		if (open || kinds.length >= list.length || Math.abs(now - was) > was * 1e-3) list.forEach(keep);
		else {
			for (let k = from; k < made.length; k++) out.push(made[k]);
			mats.push(...kinds);
		}
	}
	return { corners: out, mats };
}
/** @param {ArrayLike<number>} c @param {number[]} tris */
function areaOf(c, tris) {
	let sum = 0;
	for (const t of tris) {
		const i = t * W * 3;
		const x = crossed([0, 1, 2].map((k) => c[i + W + k] - c[i + k]), [0, 1, 2].map((k) => c[i + W * 2 + k] - c[i + k]));
		sum += Math.hypot(x[0], x[1], x[2]) / 2;
	}
	return sum;
}

const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossed = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (/** @type {number[]} */ a) => a.map((x) => x / (Math.hypot(a[0], a[1], a[2]) || 1));
/** @param {{x: number, y: number}} p @param {{x: number, y: number}[]} poly */
function within(p, poly) {
	let on = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [a, b] = [poly[i], poly[j]];
		if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) on = !on;
	}
	return on;
}

/** volume and middle of a closed soup; an open one gets the middle of its corners @param {ArrayLike<number>} c */
export function massOf(c) {
	let volume = 0;
	const m = [0, 0, 0];
	const mean = [0, 0, 0];
	const o = [c[0], c[1], c[2]]; // near it, or a far mesh loses the digits
	for (let i = 0; i < c.length; i += W * 3) {
		const p = [0, W, W * 2].map((q) => [c[i + q] - o[0], c[i + q + 1] - o[1], c[i + q + 2] - o[2]]);
		const v = dot(p[0], crossed(p[1], p[2])) / 6;
		volume += v;
		for (let k = 0; k < 3; k++) {
			m[k] += (v * (p[0][k] + p[1][k] + p[2][k])) / 4;
			mean[k] += p[0][k] + p[1][k] + p[2][k];
		}
	}
	const safe = volume > 1e-12;
	const b = boundsOf(c);
	const center = m.map((x, k) => o[k] + (safe ? x / volume : mean[k] / (c.length / W)));
	const good = center.every((x, k) => x >= b.min[k] && x <= b.max[k]);
	return { volume: Math.max(0, volume), center: good ? center : b.min.map((x, k) => (x + b.max[k]) / 2) };
}

// ---- patterns ---------------------------------------------------------------------------------------------------

/** is a place inside the mesh (a ray's crossings) @param {ArrayLike<number>} c @param {number[]} p */
function insideMesh(c, p) {
	let hits = 0;
	for (let i = 0; i < c.length; i += W * 3) {
		// along +x: the triangle seen from the side
		const [ay, az, by, bz, cy, cz] = [c[i + 1], c[i + 2], c[i + W + 1], c[i + W + 2], c[i + W * 2 + 1], c[i + W * 2 + 2]].map((v, k) => v - p[1 + (k & 1)]);
		const [w0, w1, w2] = [by * cz - bz * cy, cy * az - cz * ay, ay * bz - az * by];
		if (!((w0 > 0 && w1 > 0 && w2 > 0) || (w0 < 0 && w1 < 0 && w2 < 0))) continue;
		const x = (w0 * c[i] + w1 * c[i + W] + w2 * c[i + W * 2]) / (w0 + w1 + w2);
		if (x > p[0]) hits++;
	}
	return (hits & 1) === 1;
}

/** places in the mesh, kept apart from each other by `apart` tries @param {ArrayLike<number>} c @param {number} count @param {() => number} rnd @param {number[]} w @param {number} apart */
function scatter(c, count, rnd, w, apart) {
	const { min, max } = boundsOf(c);
	/** @type {number[][]} */
	const seeds = [];
	const tris = c.length / (W * 3);
	const one = () => {
		for (let i = 0; i < 24; i++) {
			const p = min.map((a, k) => a + (max[k] - a) * rnd());
			if (insideMesh(c, p)) return p;
		}
		// a shell with no inside to hit: a place on it
		const t = Math.min(tris - 1, Math.floor(rnd() * tris)) * W * 3;
		let [a, b] = [rnd(), rnd()];
		if (a + b > 1) [a, b] = [1 - a, 1 - b];
		return [0, 1, 2].map((k) => c[t + k] + (c[t + W + k] - c[t + k]) * a + (c[t + W * 2 + k] - c[t + k]) * b);
	};
	while (seeds.length < count) {
		let best = one();
		let far = -1;
		for (let i = 0; i < apart; i++) {
			const p = i ? one() : best;
			let near = Infinity;
			for (const q of seeds) near = Math.min(near, ((p[0] - q[0]) * w[0]) ** 2 + ((p[1] - q[1]) * w[1]) ** 2 + ((p[2] - q[2]) * w[2]) ** 2);
			if (near > far) [best, far] = [p, near];
		}
		seeds.push(best);
	}
	return seeds;
}

/** the axis along which it is smallest / largest @param {number[]} size @param {boolean} long */
const axisOf = (size, long) => [0, 1, 2].reduce((a, k) => (long ? size[k] > size[a] + 1e-9 : size[k] < size[a] - 1e-9) ? k : a, 0);

/**
 * The cells of a pattern, as planes. `voronoi` = seeds with a weight per axis (0 = that axis does not count).
 * @param {Soup} soup @param {{pattern: string, pieces: number, seed: number, grain?: string, at?: number[] | null}} how
 * @returns {{seeds?: number[][], weight?: number[], owner?: number[], boxes?: Plane[][]}} owner = which piece a cell is part of
 */
export function cellsFor(soup, how) {
	const b = boundsOf(soup.corners);
	const size = b.max.map((v, k) => v - b.min[k]);
	const rnd = random(how.seed + 1);
	const count = Math.max(2, Math.min(MAX_PIECES, Math.round(how.pieces)));
	if (how.pattern === 'glass') {
		const thin = axisOf(size, false);
		return { boxes: cracks(b, size, thin, [0, 1, 2].map((k) => Math.min(b.max[k], Math.max(b.min[k], how.at?.[k] ?? (b.min[k] + b.max[k]) / 2))), count, rnd) };
	}
	if (how.pattern === 'brick') return { boxes: bricks(b, size, count, rnd) };
	const weight = [1, 1, 1];
	if (how.pattern === 'wood') weight[how.grain && 'xyz'.includes(how.grain) ? 'xyz'.indexOf(how.grain) : axisOf(size, true)] = 0.16;
	if (how.pattern === 'wood') return finer(soup, scatter(soup.corners, count, rnd, weight, 4), weight, how, rnd);
	// stone: a few boulders, and nests of smaller pieces between them
	const seeds = scatter(soup.corners, Math.ceil(count * 0.42), rnd, weight, 3);
	const big = seeds.length;
	while (seeds.length < count) {
		const q = seeds[Math.floor(rnd() * big)];
		const far = Math.sqrt(seeds.reduce((n, s) => (s === q ? n : Math.min(n, (s[0] - q[0]) ** 2 + (s[1] - q[1]) ** 2 + (s[2] - q[2]) ** 2)), Infinity));
		let p = q;
		for (let i = 0; i < 12 && p === q; i++) {
			const near = q.map((v) => v + (rnd() - 0.5) * 0.95 * far);
			if (insideMesh(soup.corners, near)) p = near;
		}
		seeds.push(p === q ? scatter(soup.corners, 1, rnd, weight, 1)[0] : p);
	}
	return finer(soup, seeds, weight, how, rnd);
}

/** cells in one piece, and in one thing */
const CELLS = /** @type {Record<string, number>} */ ({ stone: 5, wood: 6 });
const MAX_CELLS = 900;
/** triangles times cells: what the first cuts of all cells may cost */
const MAX_WORK = 1.5e6;
/**
 * A piece is a handful of smaller cells, those nearest to its seed: it breaks along a ragged line and not along a flat
 * plane, and a splinter ends in fibres.
 * @param {Soup} soup @param {number[][]} seeds one a piece @param {number[]} weight @param {{pattern: string}} how @param {() => number} rnd
 */
function finer(soup, seeds, weight, how, rnd) {
	const each = Math.min(CELLS[how.pattern] ?? 1, Math.floor(MAX_CELLS / seeds.length), Math.floor(MAX_WORK / (soup.mats.length * seeds.length)));
	if (each < 2) return { seeds, weight };
	const all = [...seeds, ...scatter(soup.corners, seeds.length * (each - 1), rnd, weight, 1)];
	const owner = all.map((p, i) => {
		if (i < seeds.length) return i;
		let best = 0;
		let near = Infinity;
		seeds.forEach((q, k) => {
			const far = ((p[0] - q[0]) * weight[0]) ** 2 + ((p[1] - q[1]) * weight[1]) ** 2 + ((p[2] - q[2]) * weight[2]) ** 2;
			if (far < near) [best, near] = [k, far];
		});
		return best;
	});
	return { seeds: all, weight, owner };
}

/**
 * Glass: cracks run out from the hit, fork, and are joined by short ones across. A flat cell is split in two again and
 * again, the big ones for their distance first, so they are dust at the hit and daggers further out.
 * @param {{min: number[], max: number[]}} b @param {number[]} size @param {number} thin @param {number[]} at @param {number} count @param {() => number} rnd @returns {Plane[][]}
 */
function cracks(b, size, thin, at, count, rnd) {
	const [u, v] = [(thin + 1) % 3, (thin + 2) % 3];
	const more = Math.max(size[u], size[v]) * 1e-3 || 1;
	const [lu, hu, lv, hv] = [b.min[u] - at[u] - more, b.max[u] - at[u] + more, b.min[v] - at[v] - more, b.max[v] - at[v] + more];
	/** a corner and the line that leaves it: `side` of a crack, or -1 for the outside. The hit is at 0, 0
	 * @typedef {{x: number, y: number, line: number, side: number}} Corner */
	/** @type {{n: number[], d: number}[]} */
	const lines = [];
	/** the half of a cell on one side of a line @param {Corner[]} cell @param {number} line @param {number} side @returns {Corner[]} */
	const half = (cell, line, side) => {
		const { n, d } = lines[line];
		const far = cell.map((c) => (c.x * n[0] + c.y * n[1] - d) * side);
		/** @type {Corner[]} */
		const out = [];
		cell.forEach((c, i) => {
			const j = (i + 1) % cell.length;
			if (far[i] <= 0) out.push(c);
			if (far[i] <= 0 === far[j] <= 0) return;
			const t = far[i] / (far[i] - far[j]);
			const p = { x: c.x + (cell[j].x - c.x) * t, y: c.y + (cell[j].y - c.y) * t };
			// going out: from here along the new line; coming in: on along the old one
			out.push(far[i] <= 0 ? { ...p, line, side } : { ...p, line: c.line, side: c.side });
		});
		return out;
	};
	const areaOf = (/** @type {Corner[]} */ c) => Math.abs(c.reduce((n, p, i) => n + p.x * c[(i + 1) % c.length].y - p.y * c[(i + 1) % c.length].x, 0)) / 2;
	const around = [[lu, lv], [hu, lv], [hu, hv], [lu, hv]].map(([x, y]) => ({ x, y, line: -1, side: 0 }));
	const spokes = Math.min(count, 7 + Math.floor(rnd() * 3));
	const first = rnd() * Math.PI * 2;
	for (let i = 0; i < spokes; i++) {
		const a = first + ((i + (rnd() - 0.5) * 0.6) / spokes) * Math.PI * 2;
		lines.push({ n: [-Math.sin(a), Math.cos(a)], d: 0 });
	}
	const reach = Math.hypot(size[u], size[v]);
	/** @param {Corner[]} cell */
	const rated = (cell) => {
		const [x, y] = [cell.reduce((n, c) => n + c.x, 0) / cell.length, cell.reduce((n, c) => n + c.y, 0) / cell.length];
		return { cell, x, y, score: areaOf(cell) / (Math.hypot(x, y) + reach * 0.006) ** 1.95 };
	};
	const cells = Array.from({ length: spokes }, (_, i) => rated(half(half(around, i, -1), (i + 1) % spokes, 1)));
	for (let tries = 0; cells.length < count && tries < count * 4; tries++) {
		const k = cells.reduce((a, c, i) => (c.score > cells[a].score ? i : a), 0);
		const { cell, x, y } = cells[k];
		const r = Math.hypot(x, y) || 1;
		const out = [x / r, y / r];
		const [far, wide] = [cell.map((c) => c.x * out[0] + c.y * out[1]), cell.map((c) => c.y * out[0] - c.x * out[1])];
		const [near, long] = [Math.min(...far), Math.max(...far) - Math.min(...far)];
		const across = long > (Math.max(...wide) - Math.min(...wide)) * (1.7 + rnd() * 1.8);
		const tilt = (rnd() - 0.5) * (across ? 0.9 : 0.24);
		const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
		const way = [out[0] * c - out[1] * s, out[0] * s + out[1] * c];
		const n = across ? way : [-way[1], way[0]];
		const q = across ? out.map((v) => v * (near + long * (0.28 + rnd() * 0.3))) : [x, y];
		const line = lines.push({ n, d: q[0] * n[0] + q[1] * n[1] }) - 1;
		const two = [half(cell, line, 1), half(cell, line, -1)];
		if (two.some((h) => h.length < 3 || areaOf(h) < reach * reach * 1e-7)) {
			cells[k].score *= 0.5;
			continue;
		}
		cells.splice(k, 1, ...two.map(rated));
	}
	// who lies along the other side of each crack, and along how much of it
	/** @type {Map<number, {id: number, side: number, from: number, to: number}[]>} */
	const along = new Map();
	const edges = cells.map(({ cell }, id) => {
		/** @type {{line: number, side: number, from: number, to: number}[]} */
		const list = [];
		cell.forEach((c, i) => {
			if (c.line < 0) return;
			const { n } = lines[c.line];
			const to = cell[(i + 1) % cell.length];
			const [p, q] = [c.y * n[0] - c.x * n[1], to.y * n[0] - to.x * n[1]];
			const e = { line: c.line, side: c.side, from: Math.min(p, q), to: Math.max(p, q) };
			list.push(e);
			along.set(c.line, [...(along.get(c.line) ?? []), { id, ...e }]);
		});
		return list;
	});
	return edges.map((list) =>
		list.flatMap((e) => {
			const n = [0, 0, 0];
			[n[u], n[v]] = [lines[e.line].n[0] * e.side, lines[e.line].n[1] * e.side];
			const d = lines[e.line].d * e.side + n[u] * at[u] + n[v] * at[v];
			return (along.get(e.line) ?? [])
				.map((o) => ({ n, d, to: o.id, part: o.side === e.side ? 0 : (Math.min(o.to, e.to) - Math.max(o.from, e.from)) / (e.to - e.from || 1) }))
				.filter((p) => p.part > 1e-6);
		})
	);
}

/** how many courses, bricks in one, and layers @param {number[]} size @param {number} count */
export function brickGrid(size, count) {
	const [along, deep] = size[0] >= size[2] ? [0, 2] : [2, 0];
	const layers = (/** @type {number} */ h) => Math.max(1, Math.round(size[deep] / (h * 1.6)));
	let h = Math.sqrt((size[along] * size[1]) / (2.6 * count)) || 1;
	const shape = () => [Math.max(1, Math.round(size[1] / h)), Math.max(1, Math.round(size[along] / (h * 2.6))), layers(h)];
	while (shape()[0] * (shape()[1] + 0.5) * shape()[2] > count * 0.8 && h < size[1] + size[along]) h *= 1.06;
	const [rows, cols, deepN] = shape();
	return { along, deep, rows, cols, deepN };
}

/** courses of bricks, every other one half a brick along @param {{min: number[], max: number[]}} b @param {number[]} size @param {number} count @param {() => number} rnd @returns {Plane[][]} */
function bricks(b, size, count, rnd) {
	const { along, deep, rows, cols, deepN } = brickGrid(size, count);
	const wide = size[along] / cols;
	const tall = size[1] / rows;
	const thick = size[deep] / deepN;
	/** no more pieces than were asked for */
	let spare = count - Math.ceil(rows * (cols + 0.5)) * deepN - deepN;
	/** @type {{row: number, layer: number, from: number, to: number}[]} */
	const list = [];
	for (let layer = 0; layer < deepN; layer++)
		for (let row = 0; row < rows; row++) {
			const half = (row + layer) % 2 === 1;
			for (let i = 0; i < cols + (half ? 1 : 0); i++) {
				const from = half ? Math.max(0, i - 0.5) * wide : i * wide;
				const to = half ? Math.min(cols, i + 0.5) * wide : (i + 1) * wide;
				// some bricks snap: two pieces, a long and a short one
				const snaps = rnd() < 0.45 && to - from > wide * 0.8 && spare > 0;
				if (snaps) spare--;
				const mid = snaps ? from + (to - from) * (rnd() < 0.5 ? 0.3 + rnd() * 0.12 : 0.58 + rnd() * 0.12) : to;
				list.push({ row, layer, from, to: mid });
				if (snaps) list.push({ row, layer, from: mid, to });
			}
		}
	return list.map((me) => {
		/** @type {Plane[]} */
		const planes = [];
		const add = (/** @type {number} */ axis, /** @type {number} */ sign, /** @type {number} */ at, /** @type {number} */ to) => {
			const n = [0, 0, 0];
			n[axis] = sign;
			planes.push({ n, d: sign * at, to });
		};
		list.forEach((o, to) => {
			if (o === me) return;
			const over = Math.min(o.to, me.to) - Math.max(o.from, me.from);
			if (o.row === me.row && o.layer === me.layer && Math.abs(o.from - me.to) < 1e-9) add(along, 1, b.min[along] + me.to, to);
			else if (o.row === me.row && o.layer === me.layer && Math.abs(o.to - me.from) < 1e-9) add(along, -1, b.min[along] + me.from, to);
			// two may lie above: one plane, the lid belongs to the one it shares more with (touchesOf adds the other)
			else if (over > 1e-9 && o.layer === me.layer && o.row === me.row + 1) add(1, 1, b.min[1] + (me.row + 1) * tall, to);
			else if (over > 1e-9 && o.layer === me.layer && o.row === me.row - 1) add(1, -1, b.min[1] + me.row * tall, to);
			else if (over > 1e-9 && o.row === me.row && o.layer === me.layer + 1) add(deep, 1, b.min[deep] + (me.layer + 1) * thick, to);
			else if (over > 1e-9 && o.row === me.row && o.layer === me.layer - 1) add(deep, -1, b.min[deep] + me.layer * thick, to);
		});
		return planes;
	});
}

/**
 * The closed skins a mesh is made of, each cut on its own: where two of them overlap (a tower and its crown) one outline
 * lies inside the other, and a lid over both would take the inner one for a hole. A skin turned inside out is a real
 * hollow and stays with the rest.
 * @param {Soup} soup @param {number} size @returns {Soup[]}
 */
export function shellsOf(soup, size) {
	const n = soup.mats.length;
	/** @type {number[]} */
	const up = Array.from({ length: n }, (_, i) => i);
	const root = (/** @type {number} */ i) => {
		while (up[i] !== i) i = up[i] = up[up[i]];
		return i;
	};
	/** @type {Map<string, number>} */
	const at = new Map();
	const c = soup.corners;
	for (let t = 0; t < n; t++)
		for (let q = 0; q < 3; q++) {
			const i = (t * 3 + q) * W;
			const key = Math.round((c[i] / size) * 1e5) + ',' + Math.round((c[i + 1] / size) * 1e5) + ',' + Math.round((c[i + 2] / size) * 1e5);
			const had = at.get(key);
			if (had === undefined) at.set(key, t);
			else up[root(t)] = root(had);
		}
	/** @type {Map<number, number[]>} */
	const lists = new Map();
	for (let t = 0; t < n; t++) {
		const r = root(t);
		const l = lists.get(r);
		if (l) l.push(t);
		else lists.set(r, [t]);
	}
	if (lists.size < 2 || lists.size > 64) return [soup];
	const out = [...lists.values()].map((list) => ({ corners: Float64Array.from(list.flatMap((t) => Array.from(c.slice(t * 3 * W, (t + 1) * 3 * W)))), mats: list.map((t) => soup.mats[t]) }));
	return out.some((s) => signedVolume(s.corners) < 0) ? [soup] : out;
}
/** @param {ArrayLike<number>} c */
function signedVolume(c) {
	let v = 0;
	for (let i = 0; i < c.length; i += W * 3) {
		const [a, b, d] = [i, i + W, i + W * 2];
		v += c[a] * (c[b + 1] * c[d + 2] - c[b + 2] * c[d + 1]) + c[a + 1] * (c[b + 2] * c[d] - c[b] * c[d + 2]) + c[a + 2] * (c[b] * c[d + 1] - c[b + 1] * c[d]);
	}
	return v / 6;
}

/**
 * The pieces. A cell with nothing of the mesh in it gives none, so ids can have gaps.
 * @param {Soup} soup @param {{pattern: string, pieces: number, seed: number, grain?: string, at?: number[] | null}} how
 * @param {boolean} [one] it is one skin: do not look for more
 * @returns {Piece[]}
 */
export function fracture(soup, how, one = false) {
	const size = boundsOf(soup.corners).size;
	const snap = snapper(size * 1e-6);
	const corners = Float64Array.from(soup.corners);
	for (let i = 0; i < corners.length; i += W) corners.set(snap(corners[i], corners[i + 1], corners[i + 2]), i);
	const whole = { corners, mats: soup.mats };
	const { seeds, weight = [1, 1, 1], owner, boxes } = cellsFor(whole, how);
	const n = (seeds ?? boxes ?? []).length;
	const shells = one ? [whole] : shellsOf(whole, size);
	if (how.pattern === 'wood' && shells.length > 1) return boards(shells, how, size);
	/** one shell cut to one cell @param {Soup} shell @param {number} id */
	const cell = (shell, id) => {
		/** @type {Soup & {open?: boolean}} */
		let part = shell;
		let open = false;
		/** @type {Map<number, {with: number, part: number}>} planes met twice (two bricks above one): all of them share the lid */
		const shared = new Map();
		if (seeds) {
			const me = seeds[id].map((v, k) => v * weight[k]);
			const others = seeds
				.map((s, to) => ({ to, at: s.map((v, k) => v * weight[k]) }))
				.filter((o) => o.to !== id)
				.map((o) => ({ ...o, far: Math.hypot(o.at[0] - me[0], o.at[1] - me[1], o.at[2] - me[2]) }))
				.sort((p, q) => p.far - q.far);
			let reach = Infinity;
			/** @type {any} */
			let felt = shell.corners;
			for (const o of others) {
				if (!part.corners.length) break;
				if (part.corners !== felt) {
					// nothing of it is nearer to that seed than to its own
					felt = part.corners;
					reach = 0;
					for (let i = 0; i < part.corners.length; i += W)
						reach = Math.max(reach, Math.hypot(part.corners[i] * weight[0] - me[0], part.corners[i + 1] * weight[1] - me[1], part.corners[i + 2] * weight[2] - me[2]));
				}
				if (o.far > reach * 2) break;
				if (o.far < 1e-9) continue;
				const raw = o.at.map((v, k) => (v - me[k]) * weight[k]);
				const len = Math.hypot(raw[0], raw[1], raw[2]);
				const got = cut(part, { n: raw.map((v) => v / len), d: (dot(o.at, o.at) - dot(me, me)) / 2 / len, to: o.to }, size);
				open ||= got.open;
				part = got;
			}
		} else {
			/** @type {Map<string, number>} */
			const done = new Map();
			for (const p of boxes?.[id] ?? []) {
				if (!part.corners.length) break;
				const key = p.n.join() + p.d;
				const had = done.get(key);
				if (had !== undefined || p.part !== undefined) shared.set(p.to, { with: had ?? p.to, part: p.part ?? 0.5 });
				if (had !== undefined) {
					continue;
				}
				done.set(key, p.to);
				const got = cut(part, p, size);
				open ||= got.open;
				part = got;
			}
		}
		return { part, open, shared };
	};
	/** @type {Piece[]} */
	const pieces = [];
	let total = 0;
	for (let id = 0; id < n; id++) {
		const got = shells.map((shell) => cell(shell, id)).filter((c) => c.part.corners.length >= W * 3);
		if (!got.length) continue;
		const open = got.some((c) => c.open);
		const shared = new Map(got.flatMap((c) => [...c.shared]));
		const neat = got.map((c) => tidy(c.part, size));
		const part = neat.length === 1 ? neat[0] : { corners: Float64Array.from(neat.flatMap((c) => Array.from(c.corners))), mats: neat.flatMap((c) => Array.from(c.mats)) };
		const mass = massOf(part.corners);
		if (!open && mass.volume < size ** 3 * 1e-9) continue;
		/** @type {Map<number, number>} */
		const areas = new Map();
		for (let t = 0; t < part.mats.length; t++) {
			if (part.mats[t] >= 0) continue;
			const i = t * 3 * W;
			const [p, q, r] = [0, W, W * 2].map((k) => [part.corners[i + k], part.corners[i + k + 1], part.corners[i + k + 2]]);
			const x = crossed(q.map((v, k) => v - p[k]), r.map((v, k) => v - p[k]));
			const to = -1 - part.mats[t];
			areas.set(to, (areas.get(to) ?? 0) + Math.hypot(x[0], x[1], x[2]) / 2);
		}
		const lids = new Map(areas);
		for (const [to, lid] of shared) if (lids.has(lid.with)) areas.set(to, /** @type {number} */ (lids.get(lid.with)) * lid.part);
		total += part.mats.length;
		if (total > MAX_MADE) throw new Error('too many triangles');
		pieces.push({
			id,
			corners: Float64Array.from(part.corners),
			mats: Int32Array.from(part.mats),
			center: mass.center,
			volume: mass.volume,
			touches: [...areas].map(([to, area]) => ({ to, area })),
			open
		});
	}
	return owner ? joined(pieces, owner) : pieces;
}

/** which cell a lid belongs to and which it faces, in one number */
const FACES = 4096;
/** the cells of one piece made one: the lids between them go @param {Piece[]} cells @param {number[]} owner @returns {Piece[]} */
function joined(cells, owner) {
	const have = new Set(cells.map((c) => c.id));
	/** @type {Map<number, Piece[]>} */
	const by = new Map();
	for (const c of cells) {
		const row = by.get(owner[c.id]);
		if (row) row.push(c);
		else by.set(owner[c.id], [c]);
	}
	return [...by].sort((a, b) => a[0] - b[0]).map(([id, list]) => {
		/** @type {number[]} */
		const corners = [];
		/** @type {number[]} */
		const mats = [];
		/** @type {Map<number, number>} */
		const areas = new Map();
		/** @type {Map<number, number>} */
		const faces = new Map();
		for (const c of list) {
			for (let t = 0; t < c.mats.length; t++) {
				const to = -1 - c.mats[t];
				if (to >= 0 && owner[to] === id && have.has(to)) continue;
				for (let k = t * 3 * W; k < (t + 1) * 3 * W; k++) corners.push(c.corners[k]);
				if (to >= 0) faces.set(-1 - (c.id * FACES + to), owner[to]);
				mats.push(to < 0 ? c.mats[t] : -1 - (c.id * FACES + to));
			}
			for (const { to, area } of c.touches) if (owner[to] !== id) areas.set(owner[to], (areas.get(owner[to]) ?? 0) + area);
		}
		const volume = list.reduce((n, c) => n + c.volume, 0);
		const center = [0, 1, 2].map((k) => (volume > 0 ? list.reduce((n, c) => n + c.center[k] * c.volume, 0) / volume : list[0].center[k]));
		return { id, corners: Float64Array.from(corners), mats: Int32Array.from(mats), center, volume, touches: [...areas].map(([to, area]) => ({ to, area })), faces, open: list.some((c) => c.open) };
	});
}

/** Something nailed together: every board splits on its own, along its own length @param {Soup[]} shells @param {{pattern: string, pieces: number, seed: number, grain?: string}} how @param {number} size @returns {Piece[]} */
function boards(shells, how, size) {
	// (a plain root: every browser gives the same digits)
	const long = shells.map((s) => {
		const { min, max } = boundsOf(s.corners);
		return Math.sqrt((max[0] - min[0]) ** 2 + (max[1] - min[1]) ** 2 + (max[2] - min[2]) ** 2);
	});
	const all = long.reduce((a, b) => a + b, 0);
	const spare = Math.max(0, Math.min(MAX_PIECES, how.pieces) - shells.length);
	let next = 0;
	let total = 0;
	const pieces = shells.flatMap((shell, i) => {
		const count = 1 + Math.floor((spare * long[i]) / all + 1e-6);
		const from = next;
		next += count;
		if (next > MAX_PIECES) throw new Error('too many pieces');
		/** @type {Piece[]} */
		let got;
		if (count > 1) got = fracture(shell, { ...how, pieces: count, seed: how.seed + i * 17 }, true);
		else {
			const mass = massOf(shell.corners);
			got = [{ id: 0, corners: Float64Array.from(shell.corners), mats: Int32Array.from(shell.mats), center: mass.center, volume: mass.volume, touches: [], open: false }];
		}
		total += got.reduce((n, p) => n + p.mats.length, 0);
		if (total > MAX_MADE) throw new Error('too many triangles');
		return got.map((p) => ({ ...p, id: p.id + from, board: i, box: boundsOf(p.corners), faces: p.faces && new Map([...p.faces].map(([m, to]) => [m, to + from])), touches: p.touches.map((t) => ({ ...t, to: t.to + from })) }));
	});
	// nailed where they lie against each other
	const near = size * 0.008;
	for (const p of pieces)
		for (const q of pieces) {
			if (p.board === q.board) continue;
			const over = [0, 1, 2].map((k) => Math.min(p.box.max[k], q.box.max[k]) - Math.max(p.box.min[k], q.box.min[k]) + near).sort((a, b) => b - a);
			if (over[2] > 0) p.touches.push({ to: q.id, area: over[0] * over[1] });
		}
	return pieces.map(({ board, box, ...p }) => p);
}

// ---- how a broken face looks ------------------------------------------------------------------------------------

/** a smooth bump in space, the same for both sides of a crack @param {number} x @param {number} y @param {number} z */
const bump = (x, y, z) => Math.sin(x * 1.7 + Math.sin(y * 2.3 + z)) * 0.5 + Math.sin(y * 3.1 + Math.sin(z * 2.9 - x)) * 0.3 + Math.sin(z * 5.3 + x * 4.1 + Math.sin(y * 4.7)) * 0.2;

/**
 * Lids made rough: cut finer, and moved in and out where they do not meet an edge. Two pieces that shared a crack
 * still fit, because both are moved by the same bump.
 * @param {Piece} piece @param {{amount: number, times: number, scale: number}} how amount and scale in metres of the mesh
 * @returns {Piece & {rim?: Uint8Array}} rim = 1 for a corner on the edge of a broken face
 */
export function roughen(piece, how) {
	if (!how.times || !how.amount) return piece;
	/** @type {number[]} */
	const edge = [];
	/** @type {number[]} */
	const out = [];
	/** @type {number[]} */
	const mats = [];
	/** @type {Map<number, number[][]>} lid -> its triangles, 9 numbers */
	const lids = new Map();
	/** @type {Map<number, number[]>} */
	const normals = new Map();
	for (let t = 0; t < piece.mats.length; t++) {
		const i = t * 3 * W;
		const m = piece.mats[t];
		if (m >= 0) {
			for (let k = 0; k < W * 3; k++) out.push(piece.corners[i + k]);
			mats.push(m);
			edge.push(0, 0, 0);
			continue;
		}
		const tri = [0, W, W * 2].flatMap((q) => [piece.corners[i + q], piece.corners[i + q + 1], piece.corners[i + q + 2]]);
		const row = lids.get(m);
		if (row) row.push(tri);
		else lids.set(m, [tri]);
		normals.set(m, [piece.corners[i + 3], piece.corners[i + 4], piece.corners[i + 5]]);
	}
	for (const [m, list] of lids) {
		const n = /** @type {number[]} */ (normals.get(m));
		// the two sides of a crack look opposite ways: count from the one that points up the axes
		const side = n[0] + n[1] * 1.0001 + n[2] * 1.0002 > 0 ? 1 : -1;
		let tris = list;
		for (let turn = 0; turn < how.times; turn++)
			tris = tris.flatMap((t) => {
				const mid = (/** @type {number} */ a, /** @type {number} */ b) => [0, 1, 2].map((k) => (t[a * 3 + k] + t[b * 3 + k]) / 2);
				const [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)];
				const [ab, bc, ca] = [mid(0, 1), mid(1, 2), mid(2, 0)];
				return [[...a, ...ab, ...ca], [...ab, ...b, ...bc], [...ca, ...bc, ...c], [...ab, ...bc, ...ca]];
			});
		const keyOf = (/** @type {number[]} */ t, /** @type {number} */ q) => [0, 1, 2].map((k) => Math.round((t[q * 3 + k] / how.scale) * 2e4)).join();
		/** @type {Map<string, number>} an edge only one of them has is the rim */
		const seen = new Map();
		for (const t of tris)
			for (let q = 0; q < 3; q++) {
				const e = [keyOf(t, q), keyOf(t, (q + 1) % 3)].sort().join('/');
				seen.set(e, (seen.get(e) ?? 0) + 1);
			}
		/** @type {Set<string>} */
		const rim = new Set();
		for (const [e, k] of seen) if (k === 1) for (const p of e.split('/')) rim.add(p);
		for (const t of tris) {
			for (let q = 0; q < 3; q++) {
				const on = rim.has(keyOf(t, q));
				edge.push(on ? 1 : 0);
				if (on) continue;
				const f = 1 / how.scale;
				const h = bump(t[q * 3] * f, t[q * 3 + 1] * f, t[q * 3 + 2] * f) * how.amount * side;
				for (let k = 0; k < 3; k++) t[q * 3 + k] += n[k] * h;
			}
			const [a, b, c] = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)];
			let f = unit(crossed(b.map((v, k) => v - a[k]), c.map((v, k) => v - a[k])));
			if (!f[0] && !f[1] && !f[2]) f = n;
			const [u, v] = Math.abs(n[1]) > 0.7 ? [0, 2] : Math.abs(n[0]) > 0.7 ? [2, 1] : [0, 1];
			for (const p of [a, b, c]) out.push(p[0], p[1], p[2], f[0], f[1], f[2], p[u], p[v]);
			mats.push(m);
		}
	}
	return { ...piece, corners: Float64Array.from(out), mats: Int32Array.from(mats), rim: Uint8Array.from(edge) };
}

/** how far a place is from a line's nearest point @param {number[]} p @param {number[][]} line */
function awayFrom(p, [a, b]) {
	const run = b.map((v, k) => v - a[k]);
	const t = Math.min(1, Math.max(0, dot(p.map((v, k) => v - a[k]), run) / (dot(run, run) || 1)));
	return Math.hypot(...p.map((v, k) => v - a[k] - run[k] * t));
}
/**
 * Where a broken face meets the skin the skin has chipped off: a ragged strip along the edge, a hair above the skin, in
 * the inside's material. Wood tears along its grain, glass only shows a bright line.
 * @param {Piece} piece as it was cut @param {{wide: number, step: number, lift: number, scale: number, even?: boolean, along?: number}} how metres; even = the same width all along; along = the axis of the grain
 * @returns {{to: number, corners: number[]}[]} by the piece on the other side, 6 numbers a corner: place and normal
 */
export function chipsOf(piece, how) {
	const c = piece.corners;
	/** @type {Map<number, {n: number[], d: number, to: number, lines: number[][][]}>} lines = the sides of its triangles */
	const faces = new Map();
	/** @type {Map<string, number[]>} edges of the skin only one triangle has: [corner, next, the third] */
	const free = new Map();
	const key = (/** @type {number} */ i) => Math.round(c[i] * 2e5) + ',' + Math.round(c[i + 1] * 2e5) + ',' + Math.round(c[i + 2] * 2e5);
	for (let t = 0; t < piece.mats.length; t++) {
		const m = piece.mats[t];
		const i = t * 3 * W;
		if (m < 0) {
			if (!faces.has(m)) {
				const n = [c[i + 3], c[i + 4], c[i + 5]];
				faces.set(m, { n, d: n[0] * c[i] + n[1] * c[i + 1] + n[2] * c[i + 2], to: piece.faces?.get(m) ?? -1 - m, lines: [] });
			}
			const at = [0, W, W * 2].map((q) => [c[i + q], c[i + q + 1], c[i + q + 2]]);
			for (let q = 0; q < 3; q++) faces.get(m)?.lines.push([at[q], at[(q + 1) % 3]]);
			continue;
		}
		const keys = [key(i), key(i + W), key(i + W * 2)];
		for (let q = 0; q < 3; q++) {
			const [a, b] = [keys[q], keys[(q + 1) % 3]];
			if (a === b) continue;
			if (!free.delete(b + '/' + a)) free.set(a + '/' + b, [i + q * W, i + ((q + 1) % 3) * W, i + ((q + 2) % 3) * W]);
		}
	}
	/** @type {Map<number, number[]>} */
	const out = new Map();
	const near = how.wide * 0.02;
	const { min, max } = boundsOf(c);
	for (const [i, j, k] of free.values()) {
		const [a, b, e] = [i, j, k].map((q) => [c[q], c[q + 1], c[q + 2]]);
		const mid = a.map((v, q) => (v + b[q]) / 2);
		const face = [...faces.values()].find((f) => Math.abs(dot(f.n, a) - f.d) < near && Math.abs(dot(f.n, b) - f.d) < near && f.lines.some((l) => awayFrom(mid, l) < near));
		// (an edge of the mesh itself that never had a neighbour, or a seam between two cells of one piece)
		if (!face) continue;
		const run = b.map((v, q) => v - a[q]);
		const long = Math.hypot(run[0], run[1], run[2]);
		const flat = unit(crossed(run, e.map((v, q) => v - a[q])));
		if (long < near || (!flat[0] && !flat[1] && !flat[2])) continue;
		let into = unit(crossed(flat, run));
		if (how.along !== undefined) {
			// fibres pull out along the grain, hardly across it
			const way = into[how.along];
			into = into.map((v, q) => (q === how.along ? v : v * 0.12));
			into[how.along] = way;
		}
		const steps = Math.max(1, Math.min(24, Math.round(long / how.step)));
		const row = Array.from({ length: steps + 1 }, (_, s) => {
			const p = a.map((v, q) => v + (run[q] * s) / steps);
			const f = 1 / how.scale;
			const w = how.even ? 1 : how.along === undefined ? Math.max(0, 0.42 + bump(p[0] * f, p[1] * f, p[2] * f) * 0.75) : 0.08 + 0.92 * Math.abs(bump(p[0] * f * 3.1, p[1] * f * 3.1, p[2] * f * 3.1)) * (s % 2 ? 1 : 0.25);
			const base = p.map((v, q) => v + flat[q] * how.lift);
			// (not out over the end of the piece)
			return [base, base.map((v, q) => Math.min(Math.max(v + into[q] * how.wide * Math.min(1, w), min[q] - how.lift), max[q] + how.lift))];
		});
		const list = out.get(face.to) ?? [];
		out.set(face.to, list);
		for (let s = 0; s < steps; s++) {
			const [[p, p2], [r, r2]] = [row[s], row[s + 1]];
			for (const t of [[p, r, r2], [p, r2, p2]]) for (const v of t) list.push(v[0], v[1], v[2], flat[0], flat[1], flat[2]);
		}
	}
	return [...out].map(([to, corners]) => ({ to, corners }));
}

/** the places a collider is made from: no doubles, and no more than it needs @param {Piece} piece @param {number} [most] @returns {Float32Array} */
export function hullPoints(piece, most = 28) {
	/** @type {Map<string, number[]>} */
	const all = new Map();
	const { size } = boundsOf(piece.corners);
	for (let i = 0; i < piece.corners.length; i += W) {
		const p = [piece.corners[i], piece.corners[i + 1], piece.corners[i + 2]];
		all.set(p.map((v) => Math.round((v / size) * 500)).join(), p);
	}
	let list = [...all.values()];
	if (list.length > most) {
		/** @type {Set<number[]>} the ones that lie furthest out, in directions spread over a ball */
		const keep = new Set();
		for (let i = 0; i < most; i++) {
			const y = 1 - (2 * (i + 0.5)) / most;
			const r = Math.sqrt(1 - y * y);
			const dir = [Math.cos(i * 2.399963) * r, y, Math.sin(i * 2.399963) * r];
			keep.add(list.reduce((a, p) => (dot(p, dir) > dot(a, dir) ? p : a)));
		}
		list = [...keep];
	}
	// a sliver with no thickness has no hull: a thin box does for it
	const [a] = list;
	const from = (/** @type {number[]} */ p) => p.map((v, k) => v - a[k]);
	const far = (/** @type {(p: number[]) => number} */ f) => list.reduce((m, p) => (f(p) > f(m) ? p : m), a);
	const b = from(far((p) => Math.hypot(...from(p))));
	const n = crossed(b, from(far((p) => Math.hypot(...crossed(b, from(p))))));
	const wide = Math.hypot(...b);
	if (list.length < 4 || Math.hypot(...n) < wide * wide * 1e-3 || !(Math.max(...list.map((p) => Math.abs(dot(from(p), n)))) > Math.hypot(...n) * wide * 1e-3)) {
		const { min, max } = boundsOf(piece.corners);
		const pad = Math.max(0.001, size * 0.004);
		list = Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((k) => ((i >> k) & 1 ? max[k] + pad : min[k] - pad)));
	}
	return Float32Array.from(list.flat());
}
