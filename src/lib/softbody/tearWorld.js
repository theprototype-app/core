// Tearing, the ENGINE half: a torn sheet becomes ONE soft body again. Rapier can tear by itself, but its pieces
// turn into bodies of their own, differ from device to device and grow without end; here the sheet is cut by the
// shared rips (tearCore.js), made anew, and every particle is put back where it was, moving as it moved. A leaf:
// it is handed RAPIER, so node can test it.

import { addCloth } from './softWorld.js';
import { normalsOf } from './softDraw.js';
import { tearSheet, dropLoose, layout, part, split, groups, threads, seamShare, seamsOf, wornRips, overloads, tearLimit, MAX_RIPS } from './tearCore.js';

/** particles a cloth may gain by tearing, as a share of its own; loose pieces at once */
export const MORE_PARTICLES = 0.35;
/** @type {Record<string, {pieces: number, threads: number}>} */
export const TEAR_BUDGET = { high: { pieces: 12, threads: 1400 }, low: { pieces: 5, threads: 260 } };

/**
 * What a cloth is before anything happens to it: the damage it is made with, and what it is judged by.
 * @param {{particles: Float32Array, triangles: Uint32Array, pins: number[], pinMode: string, scale: number[],
 *   cloth: {stretch: number}, tear: import('./tearCore.js').Tear}} o particles in object space
 */
export function prepareTear(o) {
	let made = [...wornRips(o.particles, o.tear.worn, o.pinMode), ...o.tear.cuts];
	let whole = tearSheet(o.particles, o.triangles, made);
	// a mesh with a great many faces round one corner comes apart into as many particles: it takes less damage then
	while (made.length && whole.particles.length > o.particles.length * 1.5 + 24) {
		made = made.slice(0, made.length >> 1);
		whole = tearSheet(o.particles, o.triangles, made);
	}
	const all = made.length ? dropLoose(whole, o.pins, o.triangles) : whole;
	const tris = all.triangles;
	/** the sheet in metres, for its threads' real length */
	const metres = all.particles.map((v, i) => v * o.scale[i % 3]);
	const local = threads(all.particles, tris);
	let cell = 0;
	for (const l of local.rest) cell += l / local.rest.length;
	const nt = o.triangles.length / 3;
	const kept = all.kept ?? Uint32Array.from({ length: nt }, (_, t) => t);
	return {
		tear: o.tear,
		scale: o.scale,
		pins: new Set(o.pins),
		/** the sheet it starts as */
		base: all,
		kept,
		metres,
		cell,
		lay: layout(all.particles, tris),
		/** the edges the first `n` rips let go: rips are only ever added */
		cut: /** @type {{n: number, parted: Uint8Array}} */ ({ n: 0, parted: new Uint8Array(tris.length) }),
		seams: seamsOf(o.particles, o.tear),
		limit: tearLimit(o.cloth.stretch, o.tear.strength),
		edges: (tris.length * 3) / 6,
		most: Math.ceil((all.particles.length / 3) * (1 + MORE_PARTICLES)) + 8
	};
}

/**
 * That sheet with these rips in it: particles in object space, the pins' numbers, all torn edges.
 * @param {ReturnType<typeof prepareTear>} prep @param {import('./tearCore.js').Rip[]} rips
 */
export function tornSheet(prep, rips) {
	const tris = prep.base.triangles;
	const from = prep.cut.n <= rips.length ? prep.cut : { n: 0, parted: new Uint8Array(tris.length) };
	const parted = part(tris, prep.lay, rips.slice(from.n), from.parted.slice());
	const s = split(prep.base.particles, tris, prep.lay.beside, parted);
	/** @type {number[]} */
	const pins = [];
	/** @type {number[]} the whole sheet's particle each of those pins is */
	const pinOf = [];
	s.from.forEach((b, i) => {
		const was = prep.base.from[b];
		if (!prep.pins.has(was)) return;
		pins.push(i);
		pinOf.push(was);
	});
	return { ...s, parted, count: rips.length, torn: new Uint32Array([...prep.base.torn, ...s.torn]), live: s.torn.length, pins, pinOf };
}
/** @typedef {ReturnType<typeof tornSheet>} Sheet */

/** this sheet is the one now: the next rips are cut into it @param {ReturnType<typeof prepareTear>} prep @param {Sheet} s */
export const keepCut = (prep, s) => void (prep.cut = { n: s.count, parted: s.parted });

/** may a sheet be made like this at all? What another peer sends keeps to it too (twice the pieces: its device may hold more)
 * @param {ReturnType<typeof prepareTear>} prep @param {Sheet} s @param {number} pieces */
const fits = (prep, s, pieces) => s.pieces <= pieces && s.scraps <= pieces * 2 && s.particles.length / 3 <= prep.most;
/** the sheet with as many of the rips as it can take, first ones first @param {ReturnType<typeof prepareTear>} prep @param {import('./tearCore.js').Rip[]} rips @returns {Sheet} */
export function received(prep, rips) {
	for (let n = rips.length; ; n = n >> 1) {
		const s = tornSheet(prep, rips.slice(0, n));
		if (!n || fits(prep, s, TEAR_BUDGET.high.pieces * 2)) return s;
	}
}

/** where the threads are and how loaded, for overloads(); made anew after each rip @param {ReturnType<typeof prepareTear>} prep @param {Sheet} s */
export function webOf(prep, s) {
	const metres = s.particles.map((v, i) => v * prep.scale[i % 3]);
	const web = threads(metres, s.triangles);
	return { web, share: seamShare(s.particles, web, prep.seams, prep.cell), normals: normalsOf(s.particles, s.triangles, new Float32Array(s.particles.length)) };
}

/** the ends of tears that have not gone on yet @param {import('./tearCore.js').Rip[]} rips */
export function tipsOf(rips) {
	/** @type {Map<string, {n: number, p: number[]}>} */
	const at = new Map();
	for (const r of rips)
		for (const p of [r.slice(0, 3), r.slice(3)]) {
			const had = at.get(p.join());
			if (had) had.n++;
			else at.set(p.join(), { n: 1, p });
		}
	return [...at.values()].filter((e) => e.n === 1).map((e) => e.p);
}

/**
 * The rips that may really be added: none past the caps, however hard it is pulled.
 * @param {ReturnType<typeof prepareTear>} prep @param {import('./tearCore.js').Rip[]} rips @param {import('./tearCore.js').Rip[]} more
 * @param {{pieces: number}} budget @returns {{rips: import('./tearCore.js').Rip[], sheet: Sheet | null, full: boolean}} rips = only the new ones
 */
export function admit(prep, rips, more, budget) {
	/** @type {import('./tearCore.js').Rip[]} */
	let take = more.slice(0, Math.max(0, MAX_RIPS - rips.length));
	while (take.length) {
		const sheet = tornSheet(prep, [...rips, ...take]);
		if (fits(prep, sheet, budget.pieces)) return { rips: take, sheet, full: false };
		take = take.slice(0, take.length >> 1);
	}
	return { rips: [], sheet: null, full: more.length > 0 };
}

/** the rips an overload asks for now @param {ReturnType<typeof prepareTear>} prep @param {Sheet} s @param {ReturnType<typeof webOf>} w
 * @param {ArrayLike<number>} pos @param {import('./tearCore.js').Rip[]} rips every rip there is */
export const givesAt = (prep, s, w, pos, rips) =>
	overloads(s, w.web, pos, { limit: prep.limit, share: w.share, seams: prep.seams, cell: prep.cell, tips: tipsOf(rips), most: 4, scale: prep.scale, normals: w.normals });

/**
 * The soft body of a sheet, carrying on from the one it was: same place, same speed, corner by corner.
 * @param {any} RAPIER @param {any} world @param {any} soft what addCloth gave for `was`
 * @param {Sheet} was @param {Sheet} next
 * @param {{matrix: ArrayLike<number>, cloth: any, radius: number}} o matrix = where the sheet lay when it was made (object to world)
 */
export function carryOn(RAPIER, world, soft, was, next, o) {
	const [p, v] = [soft.body.particlePositions(), soft.body.particleVelocities()];
	const m = o.matrix;
	const rest = new Float32Array(next.particles.length);
	for (let i = 0; i < rest.length; i += 3) {
		const [x, y, z] = [next.particles[i], next.particles[i + 1], next.particles[i + 2]];
		for (let q = 0; q < 3; q++) rest[i + q] = m[q] * x + m[4 + q] * y + m[8 + q] * z + m[12 + q];
	}
	const made = addCloth(RAPIER, world, { particles: rest, triangles: next.triangles, pins: next.pins, cloth: o.cloth, radius: o.radius });
	if (!made) return null;
	const n = next.particles.length / 3;
	const old = new Int32Array(n).fill(-1);
	for (let c = 0; c < next.triangles.length; c++) old[next.triangles[c]] = was.triangles[c];
	for (let i = 0; i < n; i++) {
		const k = old[i] * 3;
		if (k < 0) continue;
		made.body.setParticlePosition(i, { x: p[k], y: p[k + 1], z: p[k + 2] });
		made.body.setParticleVelocity(i, { x: v[k], y: v[k + 1], z: v[k + 2] });
	}
	made.wind = soft.wind;
	world.removeSoftBody(soft.body);
	return made;
}

/** the particles of each loose piece that has left for good (none when it hangs on a pin)
 * @param {Sheet} s @param {ArrayLike<number>} pos @param {number[]} centre @param {number} reach @returns {number[]} */
export function gonePieces(s, pos, centre, reach) {
	const n = s.particles.length / 3;
	const find = groups(s.triangles, n);
	const held = new Set(s.pins.map(find));
	/** @type {Set<number>} */
	const away = new Set();
	for (let i = 0; i < n; i++) {
		const r = find(i);
		if (held.has(r) || away.has(r)) continue;
		if (!(Math.hypot(pos[i * 3] - centre[0], pos[i * 3 + 1] - centre[1], pos[i * 3 + 2] - centre[2]) < reach)) away.add(r);
	}
	/** @type {number[]} */
	const out = [];
	if (away.size) for (let i = 0; i < n; i++) if (away.has(find(i))) out.push(i);
	return out;
}
