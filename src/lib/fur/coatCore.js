// WHERE EACH HAIR STANDS (pure, lazy): roots spread over a mesh with a length, a way to lie and a tuft each.
import { scatterRoots } from '../hair/strandsCore.js';

/** places one point is compared with at most: whatever the numbers are, matching them takes no longer */
const STEPS = 64;
/** the last ones looked at: a coat asks five times for the same points @type {WeakMap<Float32Array, { id: Int32Array, count: number }>} */
const welded = new WeakMap();
/** Which points are at one place (to 1/100000), numbered in their order. @param {Float32Array} position @returns {{ id: Int32Array, count: number }} */
export function weld(position) {
	const known = welded.get(position);
	if (known) return known;
	const n = position.length / 3;
	const id = new Int32Array(n);
	const size = 2 ** Math.ceil(Math.log2(n * 2 + 2));
	const table = new Int32Array(size); // 1 + the first point of a place
	const place = new Float64Array(n * 3);
	for (let i = 0; i < n * 3; i++) place[i] = Math.round(position[i] * 1e5) + 0 || 0; // -0 and what is no number are 0
	const bits = new Uint32Array(place.buffer); // all of a number counts: huge ones differ only in their upper half
	let count = 0;
	for (let i = 0; i < n; i++) {
		const x = place[i * 3], y = place[i * 3 + 1], z = place[i * 3 + 2];
		let h = 0;
		for (let k = i * 6; k < i * 6 + 6; k++) {
			h = Math.imul(h ^ bits[k], 0x9e3779b1);
			h ^= h >>> 15;
		}
		h &= size - 1;
		for (let step = 0; ; step++) {
			if (step === STEPS) {
				id[i] = count++; // too crowded here: a place of its own
				break;
			}
			const j = table[h] - 1;
			if (j < 0) {
				table[h] = i + 1;
				id[i] = count++;
				break;
			}
			if (place[j * 3] === x && place[j * 3 + 1] === y && place[j * 3 + 2] === z) {
				id[i] = id[j];
				break;
			}
			h = (h + 1) & (size - 1);
		}
	}
	const out = { id, count };
	welded.set(position, out);
	return out;
}

/** Vertices at one place share a normal, or the coat splits open along every hard edge. A thin sheet's two sides stay apart.
 * @param {Float32Array} position @param {Float32Array} normal @param {number} [corner] a real corner (a box) keeps its sides above this, or a flat
 * ground whose corners lean out would comb its whole coat outwards @returns {Float32Array} */
export function weldNormals(position, normal, corner = 0.75) {
	const n = position.length / 3;
	const { id, count } = weld(position);
	const sum = new Float64Array(count * 3);
	for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) sum[id[i] * 3 + k] += normal[i * 3 + k];
	const out = new Float32Array(n * 3);
	out.set(normal.subarray(0, n * 3));
	for (let i = 0; i < n; i++) {
		const j = id[i] * 3, x = sum[j], y = sum[j + 1], z = sum[j + 2];
		const l = Math.hypot(x, y, z);
		if (!(l > 0.2 && (x * normal[i * 3] + y * normal[i * 3 + 1] + z * normal[i * 3 + 2]) / l > corner)) continue;
		out[i * 3] = x / l;
		out[i * 3 + 1] = y / l;
		out[i * 3 + 2] = z / l;
	}
	return out;
}

const CROWD = 24;
/** the 27 cells round one, the near ones first */
const ROUND = [...Array(27).keys()].map((i) => [(i % 3) - 1, (((i / 3) | 0) % 3) - 1, ((i / 9) | 0) - 1]).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
/** The nearest of `count` points to each of `many`, on a grid: a coat has too many hairs to ask every tuft. This is most of the work of
 * growing, so it is flat arrays, and a cell farther away than the best one so far is not opened.
 * @param {Float32Array} points @param {number} count @param {number} many @returns {Uint32Array} */
export function nearestTuft(points, count, many) {
	const out = new Uint32Array(many);
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < count * 3; i++) {
		lo[i % 3] = Math.min(lo[i % 3], points[i]);
		hi[i % 3] = Math.max(hi[i % 3], points[i]);
	}
	const wide = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	const cell = wide / Math.min(160, Math.max(1, Math.sqrt(count / 3))) || 1;
	const [nx, ny, nz] = [0, 1, 2].map((k) => Math.floor((hi[k] - lo[k]) / cell) + 1 || 1);
	const at = (/** @type {number} */ i, /** @type {number} */ k) => Math.floor((points[i * 3 + k] - lo[k]) / cell);
	const inside = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz;
	const have = new Uint8Array(nx * ny * nz);
	const from = new Uint32Array(nx * ny * nz + 1);
	const cells = new Int32Array(count);
	for (let i = 0; i < count; i++) {
		const [x, y, z] = [at(i, 0), at(i, 1), at(i, 2)];
		const c = inside(x, y, z) ? (z * ny + y) * nx + x : -1;
		// points all in one place: any of them will do
		cells[i] = c >= 0 && have[c] < CROWD ? c : -1;
		if (cells[i] >= 0) have[c]++;
	}
	for (let c = 0; c < have.length; c++) from[c + 1] = from[c] + have[c];
	const list = new Uint32Array(from[have.length]);
	have.fill(0);
	for (let i = 0; i < count; i++) if (cells[i] >= 0) list[from[cells[i]] + have[cells[i]]++] = i;
	for (let i = 0; i < many; i++) {
		const px = points[i * 3], py = points[i * 3 + 1], pz = points[i * 3 + 2];
		const x = at(i, 0), y = at(i, 1), z = at(i, 2);
		let best = Infinity;
		const look = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ c) => {
			if (!inside(a, b, c)) return;
			const ax = lo[0] + a * cell, by = lo[1] + b * cell, cz = lo[2] + c * cell;
			const dx = Math.max(ax - px, 0, px - ax - cell), dy = Math.max(by - py, 0, py - by - cell), dz = Math.max(cz - pz, 0, pz - cz - cell);
			if ((dx * dx + dy * dy + dz * dz) * 0.9999 > best) return;
			const k = (c * ny + b) * nx + a;
			for (let e = from[k]; e < from[k + 1]; e++) {
				const j = list[e];
				const d = (points[j * 3] - px) ** 2 + (points[j * 3 + 1] - py) ** 2 + (points[j * 3 + 2] - pz) ** 2;
				if (d < best) {
					best = d;
					out[i] = j;
				}
			}
		};
		for (let e = 0; e < 27; e++) look(x + ROUND[e][0], y + ROUND[e][1], z + ROUND[e][2]);
		for (let r = 2; r < 5 && best === Infinity; r++) for (let c = -r; c <= r; c++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) look(x + a, y + b, z + c);
		if (best === Infinity) out[i] = i % count;
	}
	return out;
}

/** the way fur lies at a point: along the skin, by the painted way or the comb @param {number[]} n the normal @param {number[]} way mesh space */
export function layOn(n, way) {
	const d = n[0] * way[0] + n[1] * way[1] + n[2] * way[2];
	const x = way[0] - n[0] * d, y = way[1] - n[1] * d, z = way[2] - n[2] * d;
	const l = Math.hypot(x, y, z);
	if (l > 0.05) return [x / l, y / l, z / l];
	// straight against the comb (a nose, a crown): any way along the skin
	const a = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
	const e = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
	const f = [a[0] - n[0] * e, a[1] - n[1] * e, a[2] - n[2] * e];
	const m = Math.hypot(f[0], f[1], f[2]) || 1;
	return [f[0] / m, f[1] / m, f[2] / m];
}

/** @param {number} a @param {number} b @param {number} x */
const smooth = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

/** Where the coat is short there are FEWER long hairs, never shorter ones: those would end in a hard edge round the eyes.
 * @param {number} length 0..1 */
export const share = (length) => smooth(0.06, 0.42, length) ** 1.5;
/** The same for a coat by body part: a shank and a cheek have a short coat of real hairs too, still fewer than a back. @param {number} length */
export const shareShort = (length) => smooth(0.02, 0.36, length) ** 0.9;

/** LOCKS, where a coat by body part says so (its chest, its flanks). loose = part of the hairs that leave their tuft | point = how much shorter a tuft's
 * outer hairs are than its middle ones | uneven = how different the tufts pull | down = part of the hairs that are underfur: shorter, in no tuft |
 * pull = how many times stronger a hair is drawn to its tuft than the coat's own setting says | same = how alike the hairs of a tuft are in colour.
 * Still ONE level of tufts: hairs are freed, nothing is split again. */
export const LOCK = Object.freeze({ loose: 0.16, point: 0.75, uneven: 0.35, down: 0.25, pull: 2.2, same: 0.7 });

/** the triangles that face `up` @param {{ position: Float32Array, index: ArrayLike<number> | null }} s @param {number[]} up */
export function facing({ position: p, index }, up) {
	/** @type {number[]} */
	const out = [];
	const many = index ? index.length : p.length / 3;
	for (let t = 0; t + 2 < many; t += 3) {
		const [i, j, k] = [0, 1, 2].map((e) => (index ? index[t + e] : t + e));
		const [ux, uy, uz, vx, vy, vz] = [p[j * 3] - p[i * 3], p[j * 3 + 1] - p[i * 3 + 1], p[j * 3 + 2] - p[i * 3 + 2], p[k * 3] - p[i * 3], p[k * 3 + 1] - p[i * 3 + 1], p[k * 3 + 2] - p[i * 3 + 2]];
		const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
		if (x * up[0] + y * up[1] + z * up[2] > 0.35 * Math.hypot(x, y, z)) out.push(i, j, k);
	}
	return out;
}

/** A map of a ground seen from above, for grass that is worked out blade by blade as it is drawn (furShader.js FIELD): height,
 * the two slopes and the length, the topmost surface where there are several.
 * @param {Float32Array} position @param {ArrayLike<number>} index what faces up @param {Float32Array | null} painted `_fur`
 * @param {{ along: number[], up: number[], across: number[] }} base @param {number} fine how small a texel should be */
export function groundMap(position, index, painted, base, fine) {
	const n = position.length / 3;
	const at = new Float32Array(n * 3);
	const lo = [Infinity, Infinity];
	const hi = [-Infinity, -Infinity];
	for (let i = 0; i < n; i++) for (const [k, axis] of [base.along, base.up, base.across].entries()) at[i * 3 + k] = position[i * 3] * axis[0] + position[i * 3 + 1] * axis[1] + position[i * 3 + 2] * axis[2];
	for (let e = 0; e < index.length; e++) for (const k of [0, 1]) {
		const x = at[index[e] * 3 + k * 2];
		lo[k] = Math.min(lo[k], x);
		hi[k] = Math.max(hi[k], x);
	}
	const span = [hi[0] - lo[0], hi[1] - lo[1]];
	if (!(span[0] > 0) || !(span[1] > 0) || !Number.isFinite(span[0] + span[1])) return null;
	const [w, h] = span.map((s) => Math.min(512, Math.max(16, Math.ceil(s / fine))));
	const data = new Float32Array(w * h * 4);
	const high = new Float32Array(w * h).fill(-Infinity);
	let work = 0; // a model can lay thousands of big triangles over each other: such a ground is no ground
	const most = Math.max(16 * w * h, 2e6);
	const long = (/** @type {number} */ i) => (painted ? Math.min(1, Math.max(0, painted[i * 4 + 3])) : 1);
	for (let t = 0; t + 2 < index.length; t += 3) {
		const v = [index[t], index[t + 1], index[t + 2]];
		const [x, y] = [0, 2].map((k) => v.map((i) => ((at[i * 3 + k] - lo[k / 2]) / span[k / 2]) * (k ? h : w) - 0.5));
		work += 1 + (Math.min(w, Math.max(...x) + 1) - Math.max(0, Math.min(...x) - 1)) * (Math.min(h, Math.max(...y) + 1) - Math.max(0, Math.min(...y) - 1));
		if (!(work < most)) return null;
		const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
		if (!(Math.abs(area) > 1e-9)) continue;
		const [a, b, c] = v.map((i) => at[i * 3 + 1]);
		// height over the two ways, in the coat's own units
		const slope = [((b - a) * (y[2] - y[0]) - (c - a) * (y[1] - y[0])) / area / (span[0] / w), ((c - a) * (x[1] - x[0]) - (b - a) * (x[2] - x[0])) / area / (span[1] / h)];
		const l = v.map(long);
		// half a texel over its edge, so that the middle of a border texel is inside
		for (let j = Math.max(0, Math.ceil(Math.min(...y) - 0.51)); j <= Math.min(h - 1, Math.floor(Math.max(...y) + 0.51)); j++)
			for (let i = Math.max(0, Math.ceil(Math.min(...x) - 0.51)); i <= Math.min(w - 1, Math.floor(Math.max(...x) + 0.51)); i++) {
				const q = ((i - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (j - y[0])) / area;
				const r = ((x[1] - x[0]) * (j - y[0]) - (i - x[0]) * (y[1] - y[0])) / area;
				const slack = 0.51 * (Math.abs(x[2] - x[0]) + Math.abs(y[2] - y[0]) + Math.abs(x[1] - x[0]) + Math.abs(y[1] - y[0])) / Math.abs(area);
				const edge = Math.min(1e-6 + slack, 0.02);
				if (q < -edge || r < -edge || q + r > 1 + edge) continue;
				const top = a + (b - a) * q + (c - a) * r;
				if (!(top > high[j * w + i])) continue;
				high[j * w + i] = top;
				data.set([top, slope[0], slope[1], l[0] + (l[1] - l[0]) * q + (l[2] - l[0]) * r], (j * w + i) * 4);
			}
	}
	return { data, w, h, lo, span };
}

/** @param {Float32Array} p @param {ArrayLike<number> | null} index @param {number} [every] measure only one triangle in so many, for a share */
export function areaOf(p, index, every = 1) {
	let sum = 0;
	const many = index ? index.length : p.length / 3;
	for (let t = 0; t + 2 < many; t += 3 * every) {
		const a = (index ? index[t] : t) * 3, b = (index ? index[t + 1] : t + 1) * 3, c = (index ? index[t + 2] : t + 2) * 3;
		const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
		const one = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
		if (Number.isFinite(one)) sum += one;
	}
	return sum * every;
}

/** most sharp edges looked at for every hair: a box has 12, a model with many corners closes by itself */
const EDGES = 64;
/** Hairs near a sharp edge lean out over it, or a box would have a bald line along each one.
 * @param {{ position: Float32Array, index?: ArrayLike<number> | null }} surface @param {number} reach how near
 * @returns {(n: number[], at: Float32Array) => number[]} the normal at a place */
function leaner({ position: p, index }, reach) {
	const count = index?.length ?? p.length / 3;
	const same = (/** @type {number[]} */ n) => n;
	if (!(reach > 0) || count > 3000) return same;
	/** @type {Map<string, { a: number, b: number, n: number[] }>} */
	const open = new Map();
	/** @type {{ a: number, b: number, n: number[] }[]} */
	const sharp = [];
	const key = (/** @type {number} */ v) => [0, 1, 2].map((k) => Math.round(p[v * 3 + k] * 1e4)).join();
	for (let t = 0; t + 2 < count; t += 3) {
		const v = [0, 1, 2].map((k) => index?.[t + k] ?? t + k);
		const [u, w] = [1, 2].map((k) => [0, 1, 2].map((c) => p[v[k] * 3 + c] - p[v[0] * 3 + c]));
		const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
		const l = Math.hypot(...n);
		if (!(l > 0)) continue;
		for (let k = 0; k < 3; k++) n[k] /= l;
		for (const [a, b] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]) {
			const id = [key(a), key(b)].sort().join('|');
			const other = open.get(id);
			if (!other) open.set(id, { a, b, n });
			else if (other.n[0] * n[0] + other.n[1] * n[1] + other.n[2] * n[2] < 0.5) {
				const m = other.n.map((x, k) => x + n[k]);
				const h = Math.hypot(...m);
				if (h > 1e-3) sharp.push({ a, b, n: m.map((x) => x / h) });
				if (sharp.length > EDGES) return same;
			}
		}
	}
	if (!sharp.length) return same;
	return (n, at) => {
		let best = reach;
		/** @type {number[] | null} */
		let to = null;
		for (const e of sharp) {
			let [along, whole] = [0, 0];
			for (let k = 0; k < 3; k++) {
				const d = p[e.b * 3 + k] - p[e.a * 3 + k];
				along += (at[k] - p[e.a * 3 + k]) * d;
				whole += d * d;
			}
			const s = Math.min(1, Math.max(0, along / whole));
			let d = 0;
			for (let k = 0; k < 3; k++) d += (at[k] - p[e.a * 3 + k] - s * (p[e.b * 3 + k] - p[e.a * 3 + k])) ** 2;
			d = Math.sqrt(d);
			// an edge of this side only: one of the far side leans the other way
			if (d < best && e.n[0] * n[0] + e.n[1] * n[1] + e.n[2] * n[2] > 0.3) [best, to] = [d, e.n];
		}
		if (!to) return n;
		const w = (1 - best / reach) ** 1.5;
		const m = n.map((x, k) => x * (1 - w) + /** @type {number[]} */ (to)[k] * w);
		const l = Math.hypot(...m) || 1;
		return m.map((x) => x / l);
	};
}

/** part of a coat's hairs that a mane and a tail get on top: they stand on a strip too narrow to get enough by its area */
const LONG = 0.16;
/** The roots of the long hair among the others, spread through the list: a shorter list is still both.
 * @param {{ position: Float32Array, normal: Float32Array, uv: Float32Array | null, index: ArrayLike<number> | null }} surface @param {import('../hair/strandsCore.js').Roots} r
 * @param {{ count: number, seed: number, up?: number[] | null, parts?: import('./coatRule.js').Parts | null }} o
 * @returns {{ r: import('../hair/strandsCore.js').Roots, many: (i: number) => boolean }} many = is this one of the coat's own */
function withLong(surface, r, o) {
	const hair = o.up ? null : o.parts?.hair;
	/** @type {number[]} */
	const index = [];
	if (hair) for (let t = 0, all = surface.index?.length ?? surface.position.length / 3; t + 2 < all; t += 3) {
		const v = [0, 1, 2].map((k) => surface.index?.[t + k] ?? t + k);
		if (v.some((i) => hair[i * 4 + 3] > 0)) index.push(...v);
	}
	if (!index.length) return { r, many: () => true };
	const b = scatterRoots({ ...surface, index }, Math.round(o.count * LONG), o.seed + 1, () => true);
	const n = r.count + b.count;
	const out = { count: n, at: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), vertex: new Uint32Array(n) };
	const own = new Uint8Array(n);
	for (let i = 0, j = 0, k = 0; i < n; i++) {
		const second = k < b.count && (j >= r.count || (k + 1) * r.count <= (j + 1) * b.count);
		const from = second ? b : r;
		const e = second ? k++ : j++;
		own[i] = second ? 0 : 1;
		for (let c = 0; c < 3; c++) {
			out.at[i * 3 + c] = from.at[e * 3 + c];
			out.normal[i * 3 + c] = from.normal[e * 3 + c];
			if (c < 2) out.uv[i * 2 + c] = from.uv[e * 2 + c];
		}
		out.vertex[i] = from.vertex[e];
	}
	return { r: out, many: (i) => own[i] === 1 };
}

/** @param {{ position: Float32Array, normal: Float32Array, uv: Float32Array | null, index: ArrayLike<number> | null }} surface
 * @param {{ count: number, seed: number, painted: Float32Array | null, way: number[], thin: boolean, tuft: number, lean?: number, up?: number[] | null, parts?: import('./coatRule.js').Parts | null, unit?: number }} o parts = what else a coat by body part says of each point | unit = how long a hair of length 1 is | painted = `_fur`, four a vertex | tuft = how far one reaches | lean = how near a sharp edge a hair leans out over it | up = grows only on what faces this way
 * @returns {{ count: number, area: number, root: Float32Array, normal: Float32Array, lay: Float32Array, tuft: Float32Array, rand: Float32Array, uv: Float32Array, vertex: Uint32Array, tone: Uint32Array }} tone = the corner whose colour it has */
export function growCoat(surface, o) {
	const up = o.up;
	if (up) surface = { ...surface, index: facing(surface, up) };
	const parts = up ? null : (o.parts ?? null);
	const { r, many: main } = withLong(surface, scatterRoots(surface, o.count, o.seed, () => true), o);
	const luck = (/** @type {number} */ i, /** @type {number} */ k) => {
		const x = 0.5 + (i + 1) * k;
		return x - Math.floor(x);
	};
	const root = new Float32Array(r.count * 4);
	const [normal, lay, uv, vertex] = [r.normal, new Float32Array(r.count * 3), r.uv, r.vertex];
	const tone = new Uint32Array(r.count);
	const lean = leaner(surface, o.lean ?? 0);
	let n = 0;
	for (let i = 0; i < r.count; i++) {
		const v = r.vertex[i] * 4;
		const said = o.painted ? o.painted[v + 3] : 1;
		const length = Number.isFinite(said) ? Math.min(1, Math.max(0, said)) : 0;
		const long = main(i) ? 0 : /** @type {Float32Array} */ (parts?.hair)[v + 3] / (o.unit || 1);
		const close = parts?.close[r.vertex[i]] ?? 0;
		if (main(i) ? length <= 0 || (parts && o.thin && length < 0.11 + 0.05 * luck(i, 0.2360679775)) /* a few single ones on a face are strays: there the undercoat is the coat */ || (o.thin && share(length) * (1 - close) + shareShort(length) * close < luck(i, 0.7548776662)) : !(long > 0)) continue;
		const nn = lean([normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], r.at.subarray(i * 3, i * 3 + 3));
		const p = long ? /** @type {Float32Array} */ (parts?.hair) : o.painted;
		const told = p && Math.hypot(p[v], p[v + 1], p[v + 2]) > 0.01;
		for (let c = 0; c < 3; c++) root[n * 4 + c] = r.at[i * 3 + c];
		root[n * 4 + 3] = long || length;
		const go = told ? [p[v], p[v + 1], p[v + 2]] : o.way;
		const on = layOn(nn, go);
		if (long) {
			// long hair is not held by the skin: half its own way, or a tail's would stand out behind
			const own = Math.hypot(go[0], go[1], go[2]) || 1;
			for (let c = 0; c < 3; c++) on[c] = on[c] * 0.4 + (go[c] / own) * 0.6;
			const size = Math.hypot(on[0], on[1], on[2]) || 1;
			for (let c = 0; c < 3; c++) on[c] /= size;
		}
		for (let c = 0; c < 3; c++) {
			lay[n * 3 + c] = on[c];
			normal[n * 3 + c] = nn[c];
		}
		uv[n * 2] = uv[i * 2];
		uv[n * 2 + 1] = uv[i * 2 + 1];
		vertex[n] = tone[n] = r.vertex[i];
		if (long) {
			tone[n] = parts?.tone ?? 0;
			if (surface.uv) uv.set([surface.uv[tone[n] * 2], surface.uv[tone[n] * 2 + 1]], n * 2);
		}
		n++;
	}
	const flat = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) flat[i * 3 + c] = root[i * 4 + c];
	const tufts = Math.max(1, Math.min(n, Math.round(areaOf(surface.position, surface.index) / (o.tuft * o.tuft))));
	const own = n ? nearestTuft(flat, tufts, n) : new Uint32Array(0);
	const tuft = new Float32Array(n * 3);
	const rand = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		for (let k = 0; k < 3; k++) tuft[i * 3 + k] = flat[own[i] * 3 + k] - flat[i * 3 + k];
		rand[i * 4] = luck(i, 0.8191725134);
		rand[i * 4 + 1] = luck(own[i], 0.6180339887);
		rand[i * 4 + 2] = luck(i, 0.5497004779);
		rand[i * 4 + 3] = luck(i, 0.4503);
		const w = root[i * 4 + 3] > 1 ? 0.5 : (parts?.lock[vertex[i]] ?? 0);
		if (!(w > 0)) continue;
		const out = Math.min(1, Math.hypot(tuft[i * 3], tuft[i * 3 + 1], tuft[i * 3 + 2]) / o.tuft);
		const [a, b] = [luck(i, 0.3247179572), luck(i, 0.7320508076)];
		const isDown = a < LOCK.down * w && root[i * 4 + 3] <= 1;
		// a tuft comes to a point because fewer hairs reach its end: the middle ones are the longest and the strongest
		const point = LOCK.point * w;
		rand[i * 4 + 2] = Math.min(1, Math.max(0, rand[i * 4 + 2] * (1 - point) + point * (1.05 - 0.85 * out + (b - 0.5) * 0.45)));
		rand[i * 4] += (luck(own[i], 0.4142135624) - rand[i * 4]) * LOCK.same * w;
		let pull = (1 + (LOCK.pull - 1) * w) * (1 + (luck(own[i], 0.2360679775) - 0.5) * 2 * LOCK.uneven * w);
		if (isDown) pull = 0.12;
		else if (b < LOCK.loose * w) pull *= 0.5 * luck(i, 0.6457513111);
		for (let k = 0; k < 3; k++) tuft[i * 3 + k] *= pull;
		if (isDown) root[i * 4 + 3] *= 0.5 + 0.28 * b;
	}
	// where a coat by body part or a painted one is thin the next tuft can be far off, or on another leg: it draws a hair less far than that is long
	if (parts || (o.painted && !up)) for (let i = 0; i < n; i++) {
		const [a, b] = [i * 3, own[i] * 3];
		const far = Math.hypot(tuft[a], tuft[a + 1], tuft[a + 2]);
		const most = normal[a] * normal[b] + normal[a + 1] * normal[b + 1] + normal[a + 2] * normal[b + 2] > 0 ? 0.8 * root[i * 4 + 3] * (o.unit || 1) : 0;
		if (far > most) for (let k = 0; k < 3; k++) tuft[a + k] *= most / far;
	}
	return { count: n, area: areaOf(surface.position, surface.index), root: root.slice(0, n * 4), normal: normal.slice(0, n * 3), lay: lay.slice(0, n * 3), tuft, rand, uv: uv.slice(0, n * 2), vertex: vertex.slice(0, n), tone: tone.slice(0, n) };
}
