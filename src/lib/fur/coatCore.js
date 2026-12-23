// WHERE EACH HAIR STANDS (pure, lazy): roots spread over a mesh with a length, a way to lie and a tuft each.
import { scatterRoots } from '../hair/strandsCore.js';

/** Vertices at one place share a normal, or the coat splits open along every hard edge. A thin sheet's two sides stay apart.
 * @param {Float32Array} position @param {Float32Array} normal @param {number} [corner] a real corner (a box) keeps its sides above this, or a flat
 * ground whose corners lean out would comb its whole coat outwards @returns {Float32Array} */
export function weldNormals(position, normal, corner = 0.75) {
	const n = position.length / 3;
	/** @type {Map<string, number>} */
	const seen = new Map();
	const id = new Int32Array(n);
	/** @type {number[]} */
	const sum = [];
	for (let i = 0; i < n; i++) {
		const key = position[i * 3].toFixed(5) + ',' + position[i * 3 + 1].toFixed(5) + ',' + position[i * 3 + 2].toFixed(5);
		let j = seen.get(key);
		if (j === undefined) {
			seen.set(key, (j = sum.length));
			sum.push(0, 0, 0);
		}
		id[i] = j;
		for (let k = 0; k < 3; k++) sum[j + k] += normal[i * 3 + k];
	}
	const out = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		const [x, y, z] = [sum[id[i]], sum[id[i] + 1], sum[id[i] + 2]];
		const own = normal.subarray(i * 3, i * 3 + 3);
		const l = Math.hypot(x, y, z);
		if (l > 0.2 && (x * own[0] + y * own[1] + z * own[2]) / l > corner) out.set([x / l, y / l, z / l], i * 3);
		else out.set(own, i * 3);
	}
	return out;
}

const CROWD = 24;
/** The nearest of `count` points to each of `many`, on a grid: a coat has too many hairs to ask every tuft.
 * @param {Float32Array} points @param {number} count @param {number} many @returns {Uint32Array} */
export function nearestTuft(points, count, many) {
	const out = new Uint32Array(many);
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < count * 3; i++) {
		lo[i % 3] = Math.min(lo[i % 3], points[i]);
		hi[i % 3] = Math.max(hi[i % 3], points[i]);
	}
	const cell = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / Math.max(1, Math.sqrt(count / 3)) || 1;
	/** @type {Map<number, number[]>} */
	const grid = new Map();
	const key = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => (x + 512) * 4194304 + (y + 512) * 2048 + z + 512;
	const at = (/** @type {number} */ i, /** @type {number} */ k) => Math.floor((points[i * 3 + k] - lo[k]) / cell);
	for (let i = 0; i < count; i++) {
		const k = key(at(i, 0), at(i, 1), at(i, 2));
		const list = grid.get(k);
		if (list) list.length < CROWD && list.push(i); // points all in one place: any of them will do
		else grid.set(k, [i]);
	}
	for (let i = 0; i < many; i++) {
		const [x, y, z] = [at(i, 0), at(i, 1), at(i, 2)];
		let best = Infinity;
		for (let r = 1; r < 5 && best === Infinity; r++)
			for (let a = -r; a <= r; a++)
				for (let b = -r; b <= r; b++)
					for (let c = -r; c <= r; c++)
						for (const j of grid.get(key(x + a, y + b, z + c)) ?? []) {
							const d = (points[j * 3] - points[i * 3]) ** 2 + (points[j * 3 + 1] - points[i * 3 + 1]) ** 2 + (points[j * 3 + 2] - points[i * 3 + 2]) ** 2;
							if (d < best) [best, out[i]] = [d, j];
						}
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

/** HOW HAIRS STAND TOGETHER. loose = part of the hairs that leave their tuft | point = how much shorter a tuft's outer hairs are than its middle ones |
 * uneven = how different the tufts pull | down = part of the hairs that are underfur: shorter, finer, in no tuft.
 * pull = how many times stronger a hair is drawn to its tuft than the coat's own setting says | same = how alike the hairs of a tuft are (colour, bend, sway): 0 each its own, 1 one lock.
 * Still ONE level of tufts: hairs are freed, nothing is split again.
 * @typedef {{ loose: number, point: number, uneven: number, down: number, pull: number, same: number }} Stand */
/** @type {Readonly<Stand>} */
export const PLAIN = Object.freeze({ loose: 0, point: 0, uneven: 0, down: 0, pull: 1, same: 0 });
/** @type {Readonly<Stand>} */
export const TUFTED = Object.freeze({ loose: 0.16, point: 0.75, uneven: 0.5, down: 0.34, pull: 1, same: 0 });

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

/** @param {Float32Array} p @param {ArrayLike<number> | null} index */
export function areaOf(p, index) {
	let sum = 0;
	const many = index ? index.length : p.length / 3;
	for (let t = 0; t + 2 < many; t += 3) {
		const [a, b, c] = [0, 1, 2].map((k) => (index ? index[t + k] : t + k) * 3);
		const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
		const one = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
		if (Number.isFinite(one)) sum += one;
	}
	return sum;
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

/** @param {{ position: Float32Array, normal: Float32Array, uv: Float32Array | null, index: ArrayLike<number> | null }} surface
 * @param {{ count: number, seed: number, painted: Float32Array | null, way: number[], thin: boolean, tuft: number, lean?: number, up?: number[] | null, stand?: Stand, short?: boolean }} o short = short places keep real hairs | painted = `_fur`, four a vertex | tuft = how far one reaches | lean = how near a sharp edge a hair leans out over it | up = grows only on what faces this way
 * @returns {{ count: number, area: number, root: Float32Array, normal: Float32Array, lay: Float32Array, tuft: Float32Array, rand: Float32Array, uv: Float32Array, vertex: Uint32Array }} */
export function growCoat(surface, o) {
	const up = o.up;
	if (up) surface = { ...surface, index: facing(surface, up) };
	const r = scatterRoots(surface, o.count, o.seed, () => true);
	const luck = (/** @type {number} */ i, /** @type {number} */ k) => (0.5 + (i + 1) * k) % 1;
	const root = new Float32Array(r.count * 4);
	const [normal, lay, uv, vertex] = [r.normal, new Float32Array(r.count * 3), r.uv, r.vertex];
	const lean = leaner(surface, o.lean ?? 0);
	let n = 0;
	for (let i = 0; i < r.count; i++) {
		const v = r.vertex[i] * 4;
		const said = o.painted ? o.painted[v + 3] : 1;
		const length = Number.isFinite(said) ? Math.min(1, Math.max(0, said)) : 0;
		if (length <= 0 || (o.thin && (o.short ? shareShort : share)(length) < luck(i, 0.7548776662))) continue;
		const nn = lean([normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], r.at.subarray(i * 3, i * 3 + 3));
		const p = o.painted;
		const told = p && Math.hypot(p[v], p[v + 1], p[v + 2]) > 0.01;
		root.set([r.at[i * 3], r.at[i * 3 + 1], r.at[i * 3 + 2], length], n * 4);
		lay.set(layOn(nn, told ? [p[v], p[v + 1], p[v + 2]] : o.way), n * 3);
		normal.set(nn, n * 3);
		uv.copyWithin(n * 2, i * 2, i * 2 + 2);
		vertex[n] = r.vertex[i];
		n++;
	}
	const flat = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) flat.set(root.subarray(i * 4, i * 4 + 3), i * 3);
	const tufts = Math.max(1, Math.min(n, Math.round(areaOf(surface.position, surface.index) / (o.tuft * o.tuft))));
	const own = n ? nearestTuft(flat, tufts, n) : new Uint32Array(0);
	const tuft = new Float32Array(n * 3);
	const rand = new Float32Array(n * 4);
	const stand = o.stand ?? PLAIN;
	for (let i = 0; i < n; i++) {
		for (let k = 0; k < 3; k++) tuft[i * 3 + k] = flat[own[i] * 3 + k] - flat[i * 3 + k];
		rand.set([luck(i, 0.8191725134), luck(own[i], 0.6180339887), luck(i, 0.5497004779), luck(i, 0.4503)], i * 4);
		if (up || !(stand.loose + stand.point + stand.uneven + stand.down)) continue;
		const out = Math.min(1, Math.hypot(tuft[i * 3], tuft[i * 3 + 1], tuft[i * 3 + 2]) / o.tuft);
		const [a, b] = [luck(i, 0.3247179572), luck(i, 0.7320508076)];
		const isDown = a < stand.down;
		// a tuft comes to a point because fewer hairs reach its end: the middle ones are the longest and the strongest
		rand[i * 4 + 2] = Math.min(1, Math.max(0, rand[i * 4 + 2] * (1 - stand.point) + stand.point * (1.05 - 0.85 * out + (b - 0.5) * 0.45)));
		rand[i * 4] += (luck(own[i], 0.4142135624) - rand[i * 4]) * stand.same;
		let pull = stand.pull * (1 + (luck(own[i], 0.2360679775) - 0.5) * 2 * stand.uneven);
		if (isDown) pull = 0.12;
		else if (b < stand.loose) pull *= 0.5 * luck(i, 0.6457513111);
		for (let k = 0; k < 3; k++) tuft[i * 3 + k] *= pull;
		if (isDown) root[i * 4 + 3] *= 0.5 + 0.28 * b;
	}
	return { count: n, area: areaOf(surface.position, surface.index), root: root.slice(0, n * 4), normal: normal.slice(0, n * 3), lay: lay.slice(0, n * 3), tuft, rand, uv: uv.slice(0, n * 2), vertex: vertex.slice(0, n) };
}
