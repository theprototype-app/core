// HOW MUCH HAIR IS IN THE WAY (lazy, with hairStrands.js): a coarse grid round the head that knows, for each place, about how many
// hairs a ray crosses on its way out, in six directions. Any direction is a mix of three of them, so one lookup serves every light
// and the sky. A shadow map cannot: it knows the first hair, not how many follow.
//
// After "Strand Hair in Indiana Jones and the Great Circle" (SIGGRAPH 2025, Advances), which keeps such counts on each vertex as
// a mean and a slope. Those four numbers cannot be right for a coat: the long way along it leaks into the short way out of it.
// @ts-ignore - no bundled three type declarations (project-wide)
import { DataUtils } from 'three';
import { POINTS } from './strandsCore.js';

/** what a head counts as, whichever way through it: blond hair lets most of the red on, so eight hairs' worth let light shine through a skull */
export const HEAD = { hits: 40 };
const MOST = 60;
/** DataUtils.toHalfFloat, the same bits, for a count (0 to MOST), from the bits it has as a float: there are some hundred thousand of them.
 * @param {number} b */
const half16 = (b) => (b === 0 ? 0 : b < 0x38800000 ? small(b) : ((b > 0x42700000 ? 0x42700000 : b) >>> 13) - 114688);
const U32 = new Uint32Array(1);
const F32 = new Float32Array(U32.buffer);
/** under 2^-14 a half float is counted differently @param {number} b */
const small = (b) => ((U32[0] = b), (F32[0] * 16777216) | 0);
/** @param {Float32Array} a */
const bitsOf = (a) => new Uint32Array(a.buffer, a.byteOffset, a.length);

/** @param {number} size cells a side */
export const countGrid = (size) => ({
	size,
	min: [0, 0, 0],
	cell: [1, 1, 1],
	/** hair in each cell, length times width */
	hair: new Float32Array(size ** 3),
	/** 1 inside the head */
	head: new Uint8Array(size ** 3),
	/** hairs on the way out along +x -x +y -y +z -z */
	ways: new Float32Array(size ** 3 * 6),
	/** hairs on the way to each of the two strongest lights: six directions mixed are too dark where light comes in at a slant */
	lights: [new Float32Array(size ** 3), new Float32Array(size ** 3)],
	/** half floats, as the texture wants them: first all cells with +x +y +z, then all with -x -y -z; the fourth number is the light's */
	data: new Uint16Array(size ** 3 * 8),
	ready: false,
	/** the box the packed counts were made in: the next one may be under way */
	shown: { min: [0, 0, 0], cell: [1, 1, 1] }
});
/** @typedef {ReturnType<typeof countGrid>} CountGrid */

/** The box of the grid, kept while the hair still fits it well: a new box costs a new look at the head.
 * @param {CountGrid} g @param {ArrayLike<number>} lo @param {ArrayLike<number>} hi what it has to hold
 * @param {(x: number, y: number, z: number, cell: number) => boolean} inHead `cell` = its longest side */
export function fitCount(g, lo, hi, inHead) {
	const n = g.size;
	let fits = g.ready;
	for (let a = 0; a < 3 && fits; a++) {
		const [from, to] = [g.min[a] + g.cell[a], g.min[a] + g.cell[a] * (n - 1)];
		fits = lo[a] >= from && hi[a] <= to && hi[a] - lo[a] > (to - from) * 0.6;
	}
	if (fits) return false;
	for (let a = 0; a < 3; a++) {
		// room to swing, and an empty cell all round
		const wide = Math.max(hi[a] - lo[a], 1e-6) * 1.12;
		g.cell[a] = wide / (n - 2);
		g.min[a] = (lo[a] + hi[a]) / 2 - wide / 2 - g.cell[a];
	}
	const longest = Math.max(...g.cell);
	for (let k = 0, o = 0; k < n; k++)
		for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, o++) g.head[o] = inHead(g.min[0] + (i + 0.5) * g.cell[0], g.min[1] + (j + 0.5) * g.cell[1], g.min[2] + (k + 0.5) * g.cell[2], longest) ? 1 : 0;
	g.ready = true;
	return true;
}

/** Hair at a place, shared between the eight cells round it. @param {CountGrid} g @param {number} x @param {number} y @param {number} z @param {number} much length times width */
export function addHair(g, x, y, z, much) {
	const n = g.size;
	const hair = g.hair;
	const u = (x - g.min[0]) / g.cell[0] - 0.5;
	const v = (y - g.min[1]) / g.cell[1] - 0.5;
	const w = (z - g.min[2]) / g.cell[2] - 0.5;
	if (!(u >= 0 && v >= 0 && w >= 0 && u < n - 1 && v < n - 1 && w < n - 1)) return;
	const i = u | 0;
	const j = v | 0;
	const k = w | 0;
	const a = u - i;
	const b = v - j;
	const c = w - k;
	const o = i + n * (j + n * k);
	const up = o + n * n;
	const q = much * a;
	const p = much - q;
	hair[o] += p * (1 - b) * (1 - c);
	hair[o + 1] += q * (1 - b) * (1 - c);
	hair[o + n] += p * b * (1 - c);
	hair[o + n + 1] += q * b * (1 - c);
	hair[up] += p * (1 - b) * c;
	hair[up + 1] += q * (1 - b) * c;
	hair[up + n] += p * b * c;
	hair[up + n + 1] += q * b * c;
}

/** the wide dark hairs close to the head (`bed` in hsStrand) @param {ArrayLike<number>} rand @param {ArrayLike<number>} blend @param {number} i */
export const isBed = (rand, blend, i) => rand[i * 4 + 3] < 0.3 && blend[i * 3 + 2] > 0.85;

/** how much two guides belong together (hsTogether in hairShader.js) @param {ArrayLike<number>} P @param {number} a @param {number} b @param {ArrayLike<number>} [sides] sidesOf */
function together(P, a, b, sides) {
	const i = a * POINTS * 3;
	const j = b * POINTS * 3;
	const e = (POINTS - 1) * 3;
	const root = Math.hypot(P[j] - P[i], P[j + 1] - P[i + 1], P[j + 2] - P[i + 2]);
	const size = Math.hypot(P[i + 3] - P[i], P[i + 4] - P[i + 1], P[i + 5] - P[i + 2]) * (POINTS - 1);
	const x = Math.min(1, Math.max(0, Math.hypot(P[j + e] - P[i + e], P[j + e + 1] - P[i + e + 1], P[j + e + 2] - P[i + e + 2]) / (root + 0.06 * size + 1e-9) - 1.4));
	const y = sides ? Math.min(1, Math.max(0, -2 * sides[a] * sides[b])) : 0;
	return (1 - x * x * (3 - 2 * x)) * (1 - y * y * (3 - 2 * y));
}

/** Where the hair is now, from `some` hairs that each stand for many: bent as hsStrand() does it, without the curls. In the head's own
 * space, with the box that holds them.
 * @param {Float32Array} out @param {{ some: number, n: number, sides?: ArrayLike<number>, points: Float32Array, to: Float32Array, back: Float32Array, aRoot: Float32Array, aLock: Float32Array, aGuide: Float32Array, aBlend: Float32Array, aRand: Float32Array, normal: ArrayLike<number>, pull: number, puff: number, wet: number, short?: number }} h
 * @param {number[]} lo @param {number[]} hi */
export function placeHairs(out, h, lo, hi) {
	const { points: P, to, back, aRoot, aLock, aGuide, aBlend, aRand, normal, wet } = h;
	const [start, off, whole, belly, side, up] = Array.from({ length: 6 }, () => [0, 0, 0]);
	const size = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => Math.sqrt(x * x + y * y + z * z); // Math.hypot is many times slower
	const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	// numbers a hair in each list: some carry a fourth of their own
	const [R, L, G] = [aRoot, aLock, aGuide].map((v) => v.length / (aRand.length / 4));
	lo.fill(Infinity);
	hi.fill(-Infinity);
	for (let s = 0; s < h.some; s++) {
		const i = Math.floor((s * h.n) / h.some);
		const ga = aGuide[i * G];
		const B = aBlend[i * 3] * together(P, ga, aGuide[i * G + 1], h.sides);
		const C = aBlend[i * 3 + 1] * together(P, ga, aGuide[i * G + 2], h.sides);
		const A = 1 - B - C;
		const [pa, pb, pc] = [ga * POINTS * 3, aGuide[i * G + 1] * POINTS * 3, aGuide[i * G + 2] * POINTS * 3];
		const e = ga * 16;
		const [nx, ny, nz] = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
		const l = size(to[e] * nx + to[e + 4] * ny + to[e + 8] * nz, to[e + 1] * nx + to[e + 5] * ny + to[e + 9] * nz, to[e + 2] * nx + to[e + 6] * ny + to[e + 10] * nz) || 1;
		const high = isBed(aRand, aBlend, i) ? 0.05 : 0.4 + 0.35 * (0.12 + 0.6 * aRand[i * 4 + 1] + 0.3 * aRand[i * 4 + 3]);
		// a lock's shorter hairs stop earlier: past its end a hair stays where it is and counts for nothing
		const end = R > 3 ? 1 - (1 - (h.short ?? 1)) * aRoot[i * R + 3] : 1;
		const follow = L > 3 ? h.pull * (1 - wet) * aLock[i * L + 3] + wet * (0.4 + 0.6 * aLock[i * L + 3]) : h.pull * (1 - wet) + wet;
		// its place beside its guide: once off the scalp only what lies to the side of the plane the hair bends in (`aside` in hsStrand)
		for (let a = 0; a < 3; a++) {
			const [last, half] = [(POINTS - 1) * 3 + a, (POINTS >> 1) * 3 + a];
			start[a] = P[pa + a] * A + P[pb + a] * B + P[pc + a] * C;
			off[a] = P[pa + a] - start[a] + to[e + a] * aRoot[i * R] + to[e + 4 + a] * aRoot[i * R + 1] + to[e + 8 + a] * aRoot[i * R + 2];
			up[a] = (to[e + a] * nx + to[e + 4 + a] * ny + to[e + 8 + a] * nz) / l;
			whole[a] = P[pa + last] * A + P[pb + last] * B + P[pc + last] * C - start[a];
			belly[a] = P[pa + half] * A + P[pb + half] * B + P[pc + half] * C - start[a];
		}
		const far = size(whole[0], whole[1], whole[2]) || 1;
		const along = dot(belly, whole) / far / far;
		for (let a = 0; a < 3; a++) belly[a] -= whole[a] * along;
		const lean = 2 / (size(belly[0], belly[1], belly[2]) + 0.03 * far);
		for (let a = 0; a < 3; a++) up[a] += belly[a] * lean;
		for (let a = 0; a < 3; a++) side[a] = whole[(a + 1) % 3] * up[(a + 2) % 3] - whole[(a + 2) % 3] * up[(a + 1) % 3];
		const wide = dot(side, side) || 1;
		const beside = dot(off, side) / wide;
		const place = 3 * size(off[0], off[1], off[2]) + 1e-5;
		const e0 = to[e], e1 = to[e + 1], e2 = to[e + 2], e4 = to[e + 4], e5 = to[e + 5], e6 = to[e + 6], e8 = to[e + 8], e9 = to[e + 9], e10 = to[e + 10];
		const sx = start[0], sy = start[1], sz = start[2];
		const ox = off[0], oy = off[1], oz = off[2];
		const ax = side[0] * beside, ay = side[1] * beside, az = side[2] * beside;
		const lx = aLock[i * L], ly = aLock[i * L + 1], lz = aLock[i * L + 2];
		for (let k = 0; k < POINTS; k++) {
			const t = Math.min(k / (POINTS - 1), end);
			const near = Math.min(POINTS - 2, Math.floor(t * (POINTS - 1)));
			const f = t * (POINTS - 1) - near;
			const pull = follow * Math.min(1, t / 0.7);
			const puff = (h.puff * (1 - 0.93 * wet) * high * (1 - Math.exp(-5 * t)) * (1 - 0.35 * t)) / l;
			// what the hair adds to its guides, in the head's space
			const x = lx * pull + nx * puff;
			const y = ly * pull + ny * puff;
			const z = lz * pull + nz * puff;
			const ja = pa + near * 3, jb = pb + near * 3, jc = pc + near * 3;
			const xa = P[ja], xb = P[jb], xc = P[jc], ya = P[ja + 1], yb = P[jb + 1], yc = P[jc + 1], za = P[ja + 2], zb = P[jb + 2], zc = P[jc + 2];
			const Xa = P[ja + 3], Xb = P[jb + 3], Xc = P[jc + 3], Ya = P[ja + 4], Yb = P[jb + 4], Yc = P[jc + 4], Za = P[ja + 5], Zb = P[jb + 5], Zc = P[jc + 5];
			const tx = (Xa - xa) * A + (Xb - xb) * B + (Xc - xc) * C;
			const ty = (Ya - ya) * A + (Yb - yb) * B + (Yc - yc) * C;
			const tz = (Za - za) * A + (Zb - zb) * B + (Zc - zc) * C;
			const gx = (xa * A + xb * B + xc * C) * (1 - f) + (Xa * A + Xb * B + Xc * C) * f;
			const gy = (ya * A + yb * B + yc * C) * (1 - f) + (Ya * A + Yb * B + Yc * C) * f;
			const gz = (za * A + zb * B + zc * C) * (1 - f) + (Za * A + Zb * B + Zc * C) * f;
			const wx = gx - sx, wy = gy - sy, wz = gz - sz;
			const step = (wx * tx + wy * ty + wz * tz) / (tx * tx + ty * ty + tz * tz || 1);
			const left = Math.min(1, size(wx - tx * step, wy - ty * step, wz - tz * step) / place);
			const give = 0.85 * left * left * (3 - 2 * left);
			const px = gx + e0 * x + e4 * y + e8 * z + (ox + (ax - ox) * give);
			const py = gy + e1 * x + e5 * y + e9 * z + (oy + (ay - oy) * give);
			const pz = gz + e2 * x + e6 * y + e10 * z + (oz + (az - oz) * give);
			const o = (s * POINTS + k) * 3;
			for (let a = 0; a < 3; a++) {
				const v = back[a] * px + back[4 + a] * py + back[8 + a] * pz + back[12 + a];
				out[o + a] = v;
				if (!(v >= lo[a])) lo[a] = v;
				if (!(v <= hi[a])) hi[a] = v;
			}
		}
	}
}

/** Those hairs into the grid. @param {CountGrid} g @param {Float32Array} places @param {number} some @param {number[]} cols how long one step of the head's space is in the world, per axis
 * @param {(s: number) => number} wide how wide all the hairs are together that this one stands for */
export function layHairs(g, places, some, cols, wide) {
	g.hair.fill(0);
	for (let s = 0; s < some; s++) {
		const each = wide(s) / 2;
		for (let k = 1, o = (s * POINTS + 1) * 3; k < POINTS; k++, o += 3) {
			const x = places[o - 3] - places[o];
			const y = places[o - 2] - places[o + 1];
			const z = places[o - 1] - places[o + 2];
			const much = Math.hypot(x * cols[0], y * cols[1], z * cols[2]) * each;
			// two places a piece: one alone leaves empty cells between them in long hair
			addHair(g, places[o] + x * 0.25, places[o + 1] + y * 0.25, places[o + 2] + z * 0.25, much);
			addHair(g, places[o] + x * 0.75, places[o + 1] + y * 0.75, places[o + 2] + z * 0.75, much);
		}
	}
}

/** From hair in cells to hairs on the way out. @param {CountGrid} g @param {number[]} wide a cell's sides in the world
 * @param {number} share how much of it counts (soaked locks leave gaps) */
export function sumCount(g, wide, share) {
	const { size: n, hair, head, ways } = g;
	const volume = wide[0] * wide[1] * wide[2];
	const step = [1, n, n * n];
	const hits = HEAD.hits;
	const sums = new Float64Array(n * n);
	for (let a = 0; a < 3; a++) {
		// 0.8: hairs lie every way, and one seen from its end hides little
		const each = (0.8 * share * wide[a]) / volume;
		// slice by slice, all lines at once: the cells in the order they lie in memory
		const [s, t] = a === 0 ? [n, n * n] : a === 1 ? [1, n * n] : [1, n];
		for (const way of [0, 1]) {
			const to = a * 2 + way;
			sums.fill(0);
			for (let i = 0; i < n; i++) {
				const slice = (way ? i : n - 1 - i) * step[a];
				for (let q = 0, c = 0; q < n; q++) for (let p = 0, o = slice + q * t; p < n; p++, c++, o += s) {
					const sum = sums[c];
					// the outermost cell of a head says what is outside it: hair on the skin reads it too, and is not in the head
					if (head[o]) {
						ways[o * 6 + to] = sum;
						if (sum < hits) sums[c] = hits;
					} else {
						const here = hair[o] * each;
						ways[o * 6 + to] = sum + here / 2;
						sums[c] = sum + here;
					}
				}
			}
		}
	}
}

/** The same toward one light, exactly: slice by slice away from it, each place asks the one before it on its own way.
 * @param {Pick<CountGrid, 'size' | 'hair' | 'head' | 'lights'>} g @param {number[]} wide @param {number} share @param {number[]} to the way to the light, of length 1, along the grid's axes @param {0 | 1} which */
export function sumLight(g, wide, share, to, which) {
	const { size: n, hair, head } = g;
	const out = g.lights[which];
	const step = [1, n, n * n];
	const pace = to.map((v, a) => v / wide[a]);
	const d = Math.abs(pace[0]) > Math.abs(pace[1]) ? (Math.abs(pace[0]) > Math.abs(pace[2]) ? 0 : 2) : Math.abs(pace[1]) > Math.abs(pace[2]) ? 1 : 2;
	const [p, q] = [(d + 1) % 3, (d + 2) % 3];
	const [sd, sp, sq] = [step[d], step[p], step[q]];
	const long = 1 / Math.abs(pace[d]); // of one slice, in the world
	const [mp, mq] = [pace[p] * long, pace[q] * long];
	const each = (0.8 * share * long) / (wide[0] * wide[1] * wide[2]);
	const toward = pace[d] > 0 ? 1 : -1;
	const hits = HEAD.hits;
	// every place asks the same four neighbours in the slice before, with the same four shares: the way there is the same for all
	const [jx, jy] = [Math.floor(mp), Math.floor(mq)];
	const [fx, fy] = [mp - jx, mq - jy];
	const [w0, w1, w2, w3] = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
	const rim = n + 3; // a rim of nothing round it: nobody has to ask whether a neighbour is there
	/** what each place of the slice before lets on */
	let before = new Float32Array(rim * rim);
	let after = new Float32Array(rim * rim);
	const jump = jy * rim + jx;
	for (let i = 0; i < n; i++) {
		const base = (toward > 0 ? n - 1 - i : i) * sd;
		for (let k = 0; k < n; k++) {
			let o = base + k * sq;
			const first = (k + 1) * rim + 1;
			for (let c = first; c < first + n; c++, o += sp) {
				const b = c + jump;
				const sum = before[b] * w0 + before[b + 1] * w1 + before[b + rim] * w2 + before[b + rim + 1] * w3;
				if (head[o]) {
					out[o] = sum;
					after[c] = sum > hits ? sum : hits;
				} else {
					const here = hair[o] * each;
					out[o] = sum + here / 2;
					after[c] = sum + here;
				}
			}
		}
		[before, after] = [after, before];
	}
}

/** @type {WeakMap<any, { lights: any[], at: number }>} */
const known = new WeakMap();
/** The two lights that matter most at a place, and the way to each (in the world, of length 1; length 0 = none).
 * @param {any} scene @param {{ x: number, y: number, z: number }} at @param {number} time ms @param {number[][]} out */
export function strongLights(scene, at, time, out) {
	let k = known.get(scene);
	if (!k || time - k.at > 1000 || time < k.at) {
		/** @type {any[]} */
		const lights = [];
		scene.traverseVisible((/** @type {any} */ o) => {
			if (o.isDirectionalLight || o.isPointLight || o.isSpotLight) lights.push(o);
		});
		known.set(scene, (k = { lights, at: time }));
	}
	const best = [0, 0];
	for (const o of out) o.fill(0);
	for (const l of k.lights) {
		const e = l.matrixWorld.elements;
		const t = l.isDirectionalLight ? l.target?.matrixWorld.elements : null;
		const way = [e[12] - (t ? t[12] : l.isDirectionalLight ? 0 : at.x), e[13] - (t ? t[13] : l.isDirectionalLight ? 0 : at.y), e[14] - (t ? t[14] : l.isDirectionalLight ? 0 : at.z)];
		const far = Math.hypot(way[0], way[1], way[2]);
		const much = l.intensity * (0.3 * l.color.r + 0.6 * l.color.g + 0.1 * l.color.b) / (l.isDirectionalLight ? 1 : Math.max(far * far, 0.01));
		if (!(far > 1e-6) || !(much > best[1])) continue;
		const i = much > best[0] ? 0 : 1;
		if (!i) [best[1], out[1]] = [best[0], out[0]];
		best[i] = much;
		out[i] = way.map((v) => v / far);
	}
	return out;
}

/** Is there a sun at a place, 0..2: up to 1 no light worth the name, from 1 on ever more of one, 2 = clearly. It runs through, so that nothing jumps as a sun sets.
 * After strongLights, which knows the lights. @param {any} scene @param {{ x: number, y: number, z: number }} at */
export function sunnyAt(scene, at) {
	let most = 0;
	for (const l of known.get(scene)?.lights ?? []) {
		const e = l.matrixWorld.elements;
		const far = l.isDirectionalLight ? 1 : Math.max((e[12] - at.x) ** 2 + (e[13] - at.y) ** 2 + (e[14] - at.z) ** 2, 0.01);
		most = Math.max(most, (l.intensity * (0.3 * l.color.r + 0.6 * l.color.g + 0.1 * l.color.b)) / far);
	}
	return Math.min(2, most / 0.12); // the moon of the night scene (0.24) is one
}

/** The counts as the shader reads them. @param {CountGrid} g @param {Uint16Array} [data] where to */
export function packCount(g, data = g.data) {
	const { head } = g;
	const ways = bitsOf(g.ways);
	const [one, two] = g.lights.map(bitsOf);
	for (let o = 0, p = 0, q = head.length * 4, w = 0; o < head.length; o++, p += 4, q += 4, w += 6) {
		data[p] = half16(ways[w]);
		data[q] = half16(ways[w + 1]);
		data[p + 1] = half16(ways[w + 2]);
		data[q + 1] = half16(ways[w + 3]);
		data[p + 2] = half16(ways[w + 4]);
		data[q + 2] = half16(ways[w + 5]);
		data[p + 3] = half16(one[o]);
		data[q + 3] = half16(two[o]);
	}
	g.shown = { min: [...g.min], cell: [...g.cell] };
}

/** What the lights need of the finished counts, kept while the next one is being made. The hair goes over from one count to the next (`now`), so the
 * light flows: read from the counts alone it stood still for eight frames and then jumped.
 * @param {number} size */
export const keptCount = (size) => ({
	size,
	/** the hair as the lights see it now, on its way from one count to the next */
	hair: new Float32Array(size ** 3),
	from: new Float32Array(size ** 3),
	next: new Float32Array(size ** 3),
	head: new Uint8Array(size ** 3),
	lights: [new Float32Array(size ** 3), new Float32Array(size ** 3)],
	cell: [1, 1, 1],
	min: [NaN, 0, 0],
	/** the same for the six ways out, packed */
	was: new Uint16Array(size ** 3 * 8),
	packed: new Uint16Array(size ** 3 * 8),
	/** which numbers of `was` are others in `packed`, and which cells of `from` in `next`: only those go anywhere */
	list: new Uint32Array(size ** 3 * 6),
	many: 0,
	cells: new Uint32Array(size ** 3),
	some: 0,
	/** how far it is on that way, 1 = there */
	way: 1
});

/** @typedef {ReturnType<typeof keptCount>} KeptCount */

/** Numbers of one box read at the cells of another, between their eight neighbours. @param {number} n cells a side @param {{ min: number[], cell: number[] }} a
 * @param {{ min: number[], cell: number[] }} b @param {Float32Array | Uint16Array} from @param {Float32Array | Uint16Array} to @param {number} wide numbers a cell
 * @param {1 | 3} many of them to read @param {number} start @param {number} by */
export function reread(n, a, b, from, to, wide, many, start, by) {
	// along each side: the cell before the place, and how far past it
	const at = [0, 1, 2].map((d) => Float64Array.from({ length: n }, (_, i) => Math.min(n - 1.001, Math.max(0, (b.min[d] + (i + 0.5) * b.cell[d] - a.min[d]) / a.cell[d] - 0.5))));
	const [ax, ay, az] = at.map((l) => Int32Array.from(l));
	const [sx, sy, sz] = at.map((l) => l.map((v) => v - Math.floor(v)));
	const row = n * many;
	const lines = new Float64Array(n * row);
	/** a slice of the old box read at the new places along x, then along y: the new slices between the same two ask for the same @param {number} k @param {Float64Array} out */
	const slice = (k, out) => {
		for (let j = 0, l = 0; j < n; j++) for (let i = 0, base = start + (j + k * n) * n * wide; i < n; i++) {
			const fx = sx[i];
			const gx = 1 - fx;
			const q = base + ax[i] * wide;
			lines[l++] = from[q] * gx + from[q + wide] * fx;
			if (many === 1) continue;
			lines[l++] = from[q + 1] * gx + from[q + 1 + wide] * fx;
			lines[l++] = from[q + 2] * gx + from[q + 2 + wide] * fx;
		}
		for (let j = 0, o = 0; j < n; j++) {
			const fy = sy[j];
			const gy = 1 - fy;
			for (let l = ay[j] * row, e = l + row; l < e; l++) out[o++] = lines[l] * gy + lines[l + row] * fy;
		}
	};
	let [low, high] = [new Float64Array(n * row), new Float64Array(n * row)];
	for (let k = 0, o = start, has = -9; k < n; k++) {
		if (az[k] === has + 1) [low, high] = [high, low];
		else if (az[k] !== has) slice(az[k], low);
		if (az[k] !== has) slice(az[k] + 1, high);
		has = az[k];
		const fz = sz[k];
		const gz = 1 - fz;
		if (many === 1) for (let l = 0; l < low.length; l++, o += wide) to[o] = (low[l] * gz + high[l] * fz) * by;
		else for (let l = 0; l < low.length; l += 3, o += wide) {
			to[o] = low[l] * gz + high[l] * fz;
			to[o + 1] = low[l + 1] * gz + high[l + 1] * fz;
			to[o + 2] = low[l + 2] * gz + high[l + 2] * fz;
		}
	}
}

/** @param {KeptCount} k */
function differs(k) {
	const { was, packed, list, cells, from, next } = k;
	let [many, some] = [0, 0];
	for (let o = 0; o < was.length; o += 4) {
		if (was[o] !== packed[o]) list[many++] = o;
		if (was[o + 1] !== packed[o + 1]) list[many++] = o + 1;
		if (was[o + 2] !== packed[o + 2]) list[many++] = o + 2;
	}
	for (let o = 0; o < from.length; o++) if (from[o] !== next[o]) cells[some++] = o;
	[k.many, k.some] = [many, some];
}

/** A count is finished: packs it. @param {KeptCount} k @param {CountGrid} g @returns {boolean} whether the hair hangs otherwise now */
export function keepCount(k, g) {
	packCount(g, k.packed);
	const same = k.min.every((v, a) => v === g.min[a]) && k.cell.every((v, a) => v === g.cell[a]);
	let [off, all] = [0, 0];
	if (same) for (let o = 0; o < g.hair.length; o++) {
		off += Math.abs(g.hair[o] - k.hair[o]);
		all += g.hair[o];
	}
	// hair at rest: nothing to do
	if (same && off < 0.02 * all) {
		if (k.way < 1) differs(k);
		return false;
	}
	k.next.set(g.hair);
	k.head.set(g.head);
	k.way = 0;
	if (same) {
		k.from.set(k.hair);
		k.was.set(g.data);
		differs(k);
		return true;
	}
	if (k.min[0] === k.min[0]) {
		// another box: what stood in the last one, at the places of this one
		const volume = g.cell.reduce((v, c, a) => (v * c) / k.cell[a], 1);
		reread(k.size, k, g, k.hair, k.from, 1, 1, 0, volume);
		for (const half of [0, g.hair.length * 4]) reread(k.size, k, g, g.data, k.was, 4, 3, half, 1);
	} else {
		k.from.set(g.hair);
		k.was.set(k.packed);
	}
	k.cell = [...g.cell];
	k.min = [...g.min];
	k.hair.set(k.from);
	g.data.set(k.was);
	differs(k);
	return true;
}

/** On toward the last count. @param {KeptCount} k @param {CountGrid} g @param {number} by share of the way @returns {boolean} whether the hair is another now */
export function goOver(k, g, by) {
	if (k.way >= 1) return false;
	const t = (k.way = Math.min(1, k.way + by));
	const { was, packed, list, many, cells, some, hair, from, next } = k;
	const data = g.data;
	for (let i = 0; i < some; i++) {
		const o = cells[i];
		hair[o] = from[o] + (next[o] - from[o]) * t;
	}
	// a half float's bits grow with its number, so they can be mixed as they are; the fourth is the light's own
	for (let i = 0; i < many; i++) {
		const o = list[i];
		data[o] = was[o] + (packed[o] - was[o]) * t;
	}
	return true;
}

/** One light's numbers alone. @param {Float32Array} light @param {Uint16Array} data @param {0 | 1} which */
export function packLight(light, data, which) {
	const bits = bitsOf(light);
	for (let o = 0, to = which * light.length * 4 + 3; o < bits.length; o++, to += 4) data[to] = half16(bits[o]);
}

/** Both lights' numbers side by side, for a texture of their own @param {Float32Array[]} lights @param {Uint16Array} data */
export function packPair(lights, data) {
	const [one, two] = lights.map(bitsOf);
	for (let o = 0, to = 0; o < one.length; o++, to += 2) {
		data[to] = half16(one[o]);
		data[to + 1] = half16(two[o]);
	}
}

/** The shader's own read, for tests: hairs from a place toward a direction (of length 1, in the grid's axes), or toward a light that was summed.
 * @param {CountGrid} g @param {number[]} at @param {number[]} to @param {0 | 1} [light] */
export function countAt(g, at, to, light) {
	const n = g.size;
	const f = at.map((v, a) => Math.min(n - 1.001, Math.max(0, (v - g.min[a]) / g.cell[a] - 0.5)));
	const [i, j, k] = f.map(Math.floor);
	let sum = 0;
	for (let e = 0; e < 8; e++) {
		const [p, q, r] = [e & 1, (e >> 1) & 1, e >> 2];
		const o = (i + p + n * (j + q + n * (k + r))) * 4;
		let here = 0;
		if (light !== undefined) here = DataUtils.fromHalfFloat(g.data[o + 3 + light * n ** 3 * 4]);
		else for (let a = 0; a < 3; a++) here += to[a] * to[a] * DataUtils.fromHalfFloat(g.data[o + a + (to[a] < 0 ? n ** 3 * 4 : 0)]);
		sum += here * (p ? f[0] - i : 1 - f[0] + i) * (q ? f[1] - j : 1 - f[1] + j) * (r ? f[2] - k : 1 - f[2] + k);
	}
	return sum;
}
