// Tearing, the PURE half (imports nothing). A tear is a list of RIPS: short straight segments in the
// sheet's own rest space, the space its pins are kept in. Every device cuts its own sheet along the same
// rips, so a phone's coarse sheet comes apart in the same place as a desktop's fine one, and somebody who
// joins later builds the torn sheet at once. The peer that steps the physics decides where a rip goes
// (tearRuntime.js); this file says what a rip does and where an overload asks for one.

/**
 * @typedef {number[]} Rip  ax, ay, az, bx, by, bz
 * @typedef {{on: boolean, strength: number, seam: string, lines: Rip[], worn: number, cuts: Rip[], fray: number, blades: string[]}} Tear
 * @typedef {{particles: Float32Array, triangles: Uint32Array, from: Uint32Array, torn: Uint32Array, pieces: number, scraps: number, kept?: Uint32Array}} TornSheet
 *   from[p] = the whole sheet's particle that p was; torn = the corners c whose edge (c to the next in its triangle) is torn;
 *   pieces = the big ones, scraps = those of a few triangles; kept[t] = the triangle t was, when some are gone (dropLoose)
 */

export const SEAMS = Object.freeze(['none', 'down', 'across', 'strips', 'lines']);
export const MAX_RIPS = 160;
export const MAX_LINES = 16;
export const MAX_CUTS = 48;
export const MAX_BLADES = 8;
/** a piece of fewer triangles is a scrap */
export const SCRAP = 8;
/** how much of its strength a sheet keeps along a weak seam */
export const SEAM_WEAK = 0.4;

/** ready-made ways to tear, over what a cloth has @type {Record<string, Partial<Tear>>} */
export const TEAR_PRESETS = {
	tough: { on: true, strength: 0.8, worn: 0, fray: 0.4 },
	everyday: { on: true, strength: 0.5, worn: 0, fray: 0.5 },
	weak: { on: true, strength: 0.2, worn: 0, fray: 0.6 },
	tattered: { on: true, strength: 0.35, worn: 0.55, fray: 0.85 }
};

const UUID = /^[\w-]{1,64}$/;
const REACH = 1e4;
/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** the rips in `raw` that are real, at most `max` (wire, save, tool) @param {any} raw @param {number} max @returns {Rip[]} */
export function ripsOf(raw, max) {
	/** @type {Rip[]} */
	const out = [];
	if (!Array.isArray(raw)) return out;
	for (const r of raw.slice(0, max)) {
		if (!Array.isArray(r) || r.length !== 6 || !r.every((k) => typeof k === 'number' && Number.isFinite(k) && Math.abs(k) <= REACH)) continue;
		if (Math.hypot(r[3] - r[0], r[4] - r[1], r[5] - r[2]) > 1e-5) out.push(r.map((k) => Math.round(k * 1e4) / 1e4));
	}
	return out;
}

/** The one normalizer of `cloth.tear`. @param {any} raw @returns {Tear | null} null = it does not tear and is whole */
export function tearOf(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	/** @type {string[]} */
	const blades = [];
	if (Array.isArray(raw.blades)) for (const b of raw.blades.slice(0, MAX_BLADES)) if (typeof b === 'string' && UUID.test(b) && !blades.includes(b)) blades.push(b);
	const t = {
		on: raw.on === true,
		strength: num(raw.strength, 0, 1, 0.5),
		seam: SEAMS.includes(raw.seam) ? raw.seam : 'none',
		lines: ripsOf(raw.lines, MAX_LINES),
		worn: num(raw.worn, 0, 1, 0),
		cuts: ripsOf(raw.cuts, MAX_CUTS),
		fray: num(raw.fray, 0, 1, 0.5),
		blades
	};
	return t.on || t.worn > 0 || t.cuts.length ? t : null;
}

/** the stretch at which a thread gives, 0.3 = a third longer than it was made
 * @param {number} stretch the fabric's own 0..1 @param {number} strength 0..1, a half = as the fabric is */
export const tearLimit = (stretch, strength) => (0.34 + 1.5 * stretch) * Math.pow(9, strength - 0.5);

/** a whole sheet's box and its up axis (a sheet lying flat has its top at -z) @param {ArrayLike<number>} p */
function frameOf(p) {
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < p.length; i++) {
		lo[i % 3] = Math.min(lo[i % 3], p[i]);
		hi[i % 3] = Math.max(hi[i % 3], p[i]);
	}
	const flat = hi[1] - lo[1] < 1e-4 * Math.max(hi[0] - lo[0], hi[2] - lo[2]);
	// an awning leans: how far back it is goes with how high
	const up = flat ? 2 : 1;
	const back = 3 - up;
	let [u, v, uu, uv] = [0, 0, 0, 0];
	const n = p.length / 3 || 1;
	for (let i = 0; i < p.length; i += 3) {
		u += p[i + up] / n;
		v += p[i + back] / n;
	}
	for (let i = 0; i < p.length; i += 3) {
		uu += (p[i + up] - u) ** 2;
		uv += (p[i + up] - u) * (p[i + back] - v);
	}
	const lean = uu > 0 ? uv / uu : 0;
	/** a place on it: s across, t down from the top, both 0..1 @param {number} s @param {number} t */
	const at = (s, t) => {
		const x = lo[0] + (hi[0] - lo[0]) * s;
		const h = flat ? lo[2] + (hi[2] - lo[2]) * t : hi[1] + (lo[1] - hi[1]) * t;
		const b = v + (h - u) * lean;
		return flat ? [x, b, h] : [x, h, b];
	};
	return { at, wide: hi[0] - lo[0], tall: flat ? hi[2] - lo[2] : hi[1] - lo[1] };
}

/** where it is sewn weakly @param {ArrayLike<number>} particles the whole sheet @param {Tear} tear @returns {Rip[]} */
export function seamsOf(particles, tear) {
	if (tear.seam === 'lines') return tear.lines;
	const { at } = frameOf(particles);
	if (tear.seam === 'down') return [[...at(0.5, 0), ...at(0.5, 1)]];
	if (tear.seam === 'across') return [[...at(0, 0.5), ...at(1, 0.5)]];
	if (tear.seam === 'strips') {
		// a tear runs along the yarn, near enough straight, and no strip is as wide as the next. The same bends on every device
		const bend = (/** @type {number} */ i, /** @type {number} */ k) => i / 5 + 0.035 * Math.sin(i * 12.9) + 0.006 * Math.sin(i * 5.3 + k * 4.1);
		return [1, 2, 3, 4].flatMap((i) => [0, 1, 2, 3].map((k) => /** @type {Rip} */ ([...at(bend(i, k), k / 4), ...at(bend(i, k + 1), (k + 1) / 4)])));
	}
	return [];
}

/**
 * Damage it is made with: rips running in from the edge that hangs loose, the same on every device.
 * @param {ArrayLike<number>} particles the whole sheet @param {number} worn 0..1 @param {string} pin the cloth's pin mode
 * @returns {Rip[]}
 */
export function wornRips(particles, worn, pin) {
	if (!(worn > 0)) return [];
	const { at, wide, tall } = frameOf(particles);
	// the edge across from the pins is the one that whips itself to pieces
	const side = pin === 'left' ? 1 : pin === 'right' ? -1 : 0;
	const long = side ? tall : wide;
	const deep = side ? wide : tall;
	const n = Math.min(14, Math.max(2, Math.round((long / Math.max(0.05, Math.min(long, deep))) * (2 + worn * 7))));
	/** @type {Rip[]} */
	const out = [];
	let seed = 7;
	const rnd = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	/** @param {number} u along the loose edge @param {number} d in from it */
	const on = (u, d) => (side > 0 ? at(1 - d, u) : side < 0 ? at(d, u) : pin === 'bottom' ? at(u, d) : at(u, 1 - d));
	for (let i = 0; i < n; i++) {
		let u = (i + 0.3 + rnd() * 0.4) / n;
		const reach = worn * (0.15 + 0.6 * rnd() * rnd());
		// a tear wanders: three bends
		for (let k = 0, d = -0.01; k < 3; k++) {
			const [u2, d2] = [u + ((rnd() - 0.5) * 0.7) / n, d + reach / 3];
			out.push([...on(u, d), ...on(u2, d2)]);
			[u, d] = [u2, d2];
		}
		// now and then a scrap is torn right off
		if (rnd() < worn * 0.4) out.push([...on(u, reach), ...on(u + 0.9 / n, reach * (0.7 + rnd() * 0.4))], [...on(u + 0.9 / n, reach), ...on(u + 0.8 / n, -0.01)]);
	}
	return out;
}

/** who shares each edge: for every corner of every triangle, the triangle over the edge from it to the next, or -1
 * @param {ArrayLike<number>} tris @param {number} count */
export function neighbours(tris, count) {
	const out = new Int32Array(tris.length).fill(-1);
	/** @type {Map<number, number>} */
	const seen = new Map();
	for (let c = 0; c < tris.length; c++) {
		const a = tris[c];
		const b = tris[c % 3 === 2 ? c - 2 : c + 1];
		const key = Math.min(a, b) * count + Math.max(a, b);
		const o = seen.get(key);
		if (o === undefined) seen.set(key, c);
		else if (out[o] < 0) {
			out[o] = (c / 3) | 0;
			out[c] = (o / 3) | 0;
		}
	}
	return out;
}

/**
 * What a sheet is cut by, worked out once: who is beside whom, each triangle's middle and normal.
 * @param {ArrayLike<number>} particles @param {Uint32Array} triangles
 */
export function layout(particles, triangles) {
	const nt = triangles.length / 3;
	const mid = new Float32Array(nt * 3);
	const nrm = new Float32Array(nt * 3);
	for (let t = 0; t < nt; t++) {
		const [a, b, c] = [triangles[t * 3] * 3, triangles[t * 3 + 1] * 3, triangles[t * 3 + 2] * 3];
		for (let q = 0; q < 3; q++) mid[t * 3 + q] = (particles[a + q] + particles[b + q] + particles[c + q]) / 3;
		const [ux, uy, uz] = [particles[b] - particles[a], particles[b + 1] - particles[a + 1], particles[b + 2] - particles[a + 2]];
		const [vx, vy, vz] = [particles[c] - particles[a], particles[c + 1] - particles[a + 1], particles[c + 2] - particles[a + 2]];
		const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
		const l = Math.hypot(x, y, z) || 1;
		nrm.set([x / l, y / l, z / l], t * 3);
	}
	return { beside: neighbours(triangles, particles.length / 3), mid, nrm };
}

/**
 * Marks the edges (by corner) that let go: two triangles part where a rip runs between their middles.
 * Adds to `parted`, so a cloth that is torn on and on is not cut from the start each time.
 * @param {Uint32Array} triangles @param {ReturnType<typeof layout>} lay @param {Rip[]} rips @param {Uint8Array} parted
 */
export function part(triangles, lay, rips, parted) {
	const { beside, mid, nrm } = lay;
	for (const r of rips) {
		const dx = r[3] - r[0];
		const dy = r[4] - r[1];
		const dz = r[5] - r[2];
		const [cx, cy, cz] = [(r[0] + r[3]) / 2, (r[1] + r[4]) / 2, (r[2] + r[5]) / 2];
		const half = Math.hypot(dx, dy, dz) / 2;
		for (let c = 0; c < triangles.length; c++) {
			const o = beside[c];
			const t = (c / 3) | 0;
			if (o <= t || parted[c]) continue;
			const [px, py, pz] = [mid[t * 3], mid[t * 3 + 1], mid[t * 3 + 2]];
			const [ex, ey, ez] = [mid[o * 3] - px, mid[o * 3 + 1] - py, mid[o * 3 + 2] - pz];
			const step = Math.hypot(ex, ey, ez);
			if (Math.hypot(px - cx, py - cy, pz - cz) > half + step * 2) continue;
			// across = in the sheet, square to the rip
			const [nx, ny, nz] = [nrm[t * 3], nrm[t * 3 + 1], nrm[t * 3 + 2]];
			const [ax, ay, az] = [dy * nz - dz * ny, dz * nx - dx * nz, dx * ny - dy * nx];
			const down = ax * ex + ay * ey + az * ez;
			if (Math.abs(down) < 1e-12) continue;
			const s = (ax * (r[0] - px) + ay * (r[1] - py) + az * (r[2] - pz)) / down;
			// a rip straight through a middle belongs to one side only
			if (!(s >= 0 && s < 1)) continue;
			const [hx, hy, hz] = [px + ex * s - r[0], py + ey * s - r[1], pz + ez * s - r[2]];
			const along = (hx * dx + hy * dy + hz * dz) / (4 * half * half);
			if (along < -0.02 || along > 1.02) continue;
			// on another layer of the same mesh?
			if (Math.abs(hx * nx + hy * ny + hz * nz) > step) continue;
			parted[c] = 1;
			for (let k = o * 3; k < o * 3 + 3; k++) if (beside[k] === t) parted[k] = 1;
		}
	}
	return parted;
}

/**
 * The sheet with those edges let go. Nothing is taken away; a corner splits when the triangles round it no longer
 * hold together. A corner no torn edge touches stays one, whatever its mesh looks like there (islands that meet in
 * a point, three faces on an edge).
 * @param {Float32Array} particles @param {Uint32Array} triangles @param {Int32Array} beside @param {Uint8Array} parted @returns {TornSheet}
 */
export function split(particles, triangles, beside, parted) {
	const count = particles.length / 3;
	const nt = triangles.length / 3;
	const touched = new Uint8Array(count);
	for (let c = 0; c < triangles.length; c++) if (parted[c]) touched[triangles[c]] = touched[triangles[c % 3 === 2 ? c - 2 : c + 1]] = 1;
	// corners that still hold together, joined over every edge that is whole
	const root = new Int32Array(triangles.length);
	for (let i = 0; i < root.length; i++) root[i] = i;
	/** @param {number} i */
	const find = (i) => {
		while (root[i] !== i) i = root[i] = root[root[i]];
		return i;
	};
	const body = new Int32Array(nt);
	for (let i = 0; i < nt; i++) body[i] = i;
	/** @param {number} i */
	const whole = (i) => {
		while (body[i] !== i) i = body[i] = body[body[i]];
		return i;
	};
	for (let c = 0; c < triangles.length; c++) {
		const o = beside[c];
		if (o <= ((c / 3) | 0) || parted[c]) continue;
		const d = c % 3 === 2 ? c - 2 : c + 1;
		for (const k of [c, d]) for (let q = o * 3; q < o * 3 + 3; q++) if (triangles[q] === triangles[k]) root[find(q)] = find(k);
		body[whole(o)] = whole((c / 3) | 0);
	}
	const out = new Uint32Array(triangles.length);
	const from = Array.from({ length: count }, (_, i) => i);
	/** @type {Map<number, number>} */
	const named = new Map();
	const taken = new Uint8Array(count);
	for (let c = 0; c < triangles.length; c++) {
		const v = triangles[c];
		if (!touched[v]) {
			taken[v] = 1;
			out[c] = v;
			continue;
		}
		const r = find(c);
		let p = named.get(r);
		if (p === undefined) {
			// the first keeps the old number, so pins and most of the sheet stay as they are
			if (!taken[v]) {
				taken[v] = 1;
				p = v;
			} else {
				p = from.length;
				from.push(v);
			}
			named.set(r, p);
		}
		out[c] = p;
	}
	/** @type {number[]} */
	const torn = [];
	for (let c = 0; c < triangles.length; c++) if (parted[c]) torn.push(c);
	const at = new Float32Array(from.length * 3);
	from.forEach((v, p) => {
		for (let q = 0; q < 3; q++) at[p * 3 + q] = particles[v * 3 + q];
	});
	const big = new Int32Array(nt);
	for (let i = 0; i < nt; i++) big[whole(i)]++;
	let pieces = 0;
	let scraps = 0;
	for (const k of big) if (k) k < SCRAP ? scraps++ : pieces++;
	return { particles: at, triangles: out, from: new Uint32Array(from), torn: new Uint32Array(torn), pieces, scraps };
}

/** the whole sheet cut along the rips, in one go @param {Float32Array} particles @param {Uint32Array} triangles @param {Rip[]} rips @returns {TornSheet} */
export function tearSheet(particles, triangles, rips) {
	const lay = layout(particles, triangles);
	return split(particles, triangles, lay.beside, part(triangles, lay, rips, new Uint8Array(triangles.length)));
}

/** which particles hold together: find(i) is the same for all of one piece @param {ArrayLike<number>} tris @param {number} n */
export function groups(tris, n) {
	const root = Int32Array.from({ length: n }, (_, i) => i);
	/** @param {number} i */
	const find = (i) => {
		while (root[i] !== i) i = root[i] = root[root[i]];
		return i;
	};
	for (let c = 0; c < tris.length; c += 3) for (const k of [1, 2]) root[find(tris[c + k])] = find(tris[c]);
	return find;
}

/**
 * Damage it is made with leaves holes: whatever was torn off its pins is gone, not lying on the floor. A part
 * that never had a pin (a mesh of several islands, a cloth nobody pinned) keeps its biggest piece.
 * @param {TornSheet} s @param {Iterable<number>} pins particles of the whole sheet @param {ArrayLike<number>} whole its triangles
 * @returns {TornSheet}
 */
export function dropLoose(s, pins, whole) {
	const n = s.particles.length / 3;
	const find = groups(s.triangles, n);
	const island = groups(whole, s.from.reduce((a, b) => Math.max(a, b), 0) + 1);
	const held = new Set(pins);
	/** @type {Map<number, number>} */
	const size = new Map();
	/** @type {Set<number>} */
	const stay = new Set();
	for (let i = 0; i < n; i++) {
		const r = find(i);
		size.set(r, (size.get(r) ?? 0) + 1);
		if (held.has(s.from[i])) stay.add(r);
	}
	// a pin that holds a corner and nothing else is no cloth
	for (const r of stay) if (/** @type {number} */ (size.get(r)) < 4) stay.delete(r);
	/** @type {Map<number, number>} island -> the piece of it that stays */
	const best = new Map();
	for (const [r, k] of size) {
		const land = island(s.from[r]);
		const had = best.get(land);
		if (had === undefined || (stay.has(r) ? 1e9 : k) > (stay.has(had) ? 1e9 : (size.get(had) ?? 0))) best.set(land, r);
	}
	for (const r of best.values()) stay.add(r);
	const to = new Int32Array(n).fill(-1);
	/** @type {number[]} */
	const from = [];
	/** @type {number[]} */
	const at = [];
	for (let i = 0; i < n; i++) {
		if (!stay.has(find(i))) continue;
		to[i] = from.length;
		from.push(s.from[i]);
		at.push(s.particles[i * 3], s.particles[i * 3 + 1], s.particles[i * 3 + 2]);
	}
	/** @type {number[]} */
	const tris = [];
	/** @type {number[]} */
	const kept = [];
	for (let c = 0; c < s.triangles.length; c += 3) {
		if (to[s.triangles[c]] < 0) continue;
		kept.push(c / 3);
		for (let k = 0; k < 3; k++) tris.push(to[s.triangles[c + k]]);
	}
	const was = new Set(s.torn);
	/** @type {number[]} */
	const torn = [];
	kept.forEach((t, i) => {
		for (let k = 0; k < 3; k++) if (was.has(t * 3 + k)) torn.push(i * 3 + k);
	});
	return { particles: new Float32Array(at), triangles: new Uint32Array(tris), from: new Uint32Array(from), torn: new Uint32Array(torn), pieces: stay.size, scraps: 0, kept: new Uint32Array(kept) };
}

/** the threads of a sheet: every edge once, with its length at rest @param {ArrayLike<number>} particles @param {ArrayLike<number>} tris */
export function threads(particles, tris) {
	const count = particles.length / 3;
	/** @type {Set<number>} */
	const seen = new Set();
	/** @type {number[]} */
	const pairs = [];
	/** @type {number[]} */
	const rest = [];
	for (let c = 0; c < tris.length; c++) {
		const a = tris[c];
		const b = tris[c % 3 === 2 ? c - 2 : c + 1];
		const key = Math.min(a, b) * count + Math.max(a, b);
		if (seen.has(key)) continue;
		seen.add(key);
		pairs.push(a, b);
		rest.push(Math.hypot(particles[a * 3] - particles[b * 3], particles[a * 3 + 1] - particles[b * 3 + 1], particles[a * 3 + 2] - particles[b * 3 + 2]));
	}
	return { pairs: new Uint32Array(pairs), rest: new Float32Array(rest), load: new Float32Array(rest.length) };
}

/** how far a point lies from a segment, and where on it @param {number[]} p @param {Rip} r */
function toRip(p, r) {
	const d = [r[3] - r[0], r[4] - r[1], r[5] - r[2]];
	const l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
	const t = Math.min(1, Math.max(0, ((p[0] - r[0]) * d[0] + (p[1] - r[1]) * d[1] + (p[2] - r[2]) * d[2]) / (l || 1)));
	return { off: Math.hypot(p[0] - r[0] - d[0] * t, p[1] - r[1] - d[1] * t, p[2] - r[2] - d[2] * t), t };
}

/** each thread's share of the sheet's strength: weak along a seam. `rest` positions in the sheet's rest space, SAME scale as `cell`
 * @param {ArrayLike<number>} particles @param {{pairs: Uint32Array}} web @param {Rip[]} seams @param {number} cell */
export function seamShare(particles, web, seams, cell) {
	const n = web.pairs.length / 2;
	const share = new Float32Array(n).fill(1);
	if (!seams.length) return share;
	for (let i = 0; i < n; i++) {
		const m = between(particles, web.pairs[i * 2], web.pairs[i * 2 + 1]);
		if (seams.some((s) => toRip(m, s).off <= cell * 0.75)) share[i] = SEAM_WEAK;
	}
	return share;
}
/** @param {ArrayLike<number>} p @param {number} a @param {number} b */
const between = (p, a, b) => [0, 1, 2].map((q) => (p[a * 3 + q] + p[b * 3 + q]) / 2);

/**
 * Where the sheet gives now: the most overloaded threads, each as a rip square to its pull. A load has to last a
 * few steps, so one bad step of the solver tears nothing. Near the end of a tear that is already there the rip
 * carries on from it, and on a seam it runs along the seam.
 * @param {{particles: Float32Array, triangles: Uint32Array}} rest the sheet as it is now, at rest
 * @param {{pairs: Uint32Array, rest: Float32Array, load: Float32Array}} web its threads (load is kept between calls)
 * @param {ArrayLike<number>} pos where its particles are, world
 * @param {{limit: number, share: Float32Array, seams: Rip[], cell: number, tips: number[][], most: number, scale: number[], normals: ArrayLike<number>}} o
 *   cell in rest space; scale = the object's, so a stretched plane still measures its threads in metres; normals = rest, per particle
 * @returns {Rip[]}
 */
export function overloads(rest, web, pos, o) {
	const n = web.rest.length;
	/** @type {{i: number, over: number}[]} */
	const bad = [];
	for (let i = 0; i < n; i++) {
		const a = web.pairs[i * 2] * 3;
		const b = web.pairs[i * 2 + 1] * 3;
		const long = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
		const strain = long / web.rest[i] - 1;
		web.load[i] += (strain - web.load[i]) * 0.4;
		const over = Math.min(web.load[i], strain) / (o.limit * o.share[i]);
		if (over > 1) bad.push({ i, over });
	}
	bad.sort((x, y) => y.over - x.over || x.i - y.i);
	/** @type {Rip[]} */
	const out = [];
	for (const { i } of bad) {
		if (out.length >= o.most) break;
		const [a, b] = [web.pairs[i * 2], web.pairs[i * 2 + 1]];
		const m = between(rest.particles, a, b);
		// one rip a neighbourhood: letting go here takes the load off the threads beside it
		if (out.some((r) => toRip(m, r).off < o.cell * 2)) continue;
		let along = null;
		if (o.share[i] < 1) {
			const seam = o.seams.reduce((best, s) => (toRip(m, s).off < toRip(m, best).off ? s : best));
			const { t } = toRip(m, seam);
			const d = [seam[3] - seam[0], seam[4] - seam[1], seam[5] - seam[2]];
			for (let q = 0; q < 3; q++) m[q] = seam[q] + d[q] * t;
			along = d;
		} else {
			const pull = [0, 1, 2].map((q) => (rest.particles[b * 3 + q] - rest.particles[a * 3 + q]) * o.scale[q]);
			const nr = [0, 1, 2].map((q) => o.normals[a * 3 + q] + o.normals[b * 3 + q]);
			along = [pull[1] * nr[2] - pull[2] * nr[1], pull[2] * nr[0] - pull[0] * nr[2], pull[0] * nr[1] - pull[1] * nr[0]];
		}
		const l = Math.hypot(along[0], along[1], along[2]);
		if (!(l > 1e-12)) continue;
		const reach = (o.cell * 1.25) / l;
		const r = [0, 1, 2, 0, 1, 2].map((q, k) => m[q] + along[q] * reach * (k < 3 ? -1 : 1));
		// carry on from the nearest end of a tear
		let near = o.cell * 1.6;
		let tip = null;
		for (const p of o.tips) {
			const d = Math.min(Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]), Math.hypot(p[0] - r[3], p[1] - r[4], p[2] - r[5]));
			if (d < near) [near, tip] = [d, p];
		}
		if (tip) {
			const first = Math.hypot(tip[0] - r[0], tip[1] - r[1], tip[2] - r[2]) < Math.hypot(tip[0] - r[3], tip[1] - r[4], tip[2] - r[5]);
			for (let q = 0; q < 3; q++) r[(first ? 0 : 3) + q] = tip[q];
		}
		if (Math.hypot(r[3] - r[0], r[4] - r[1], r[5] - r[2]) > o.cell * 0.5) out.push(r.map((k) => Math.round(k * 1e4) / 1e4));
	}
	return out;
}

/**
 * Where a blade went through the sheet: the blade's edge swept from where it was to where it is now, against
 * every triangle, given back in rest space. A slow blade meets less than a cell a step, so the last place it
 * was at comes back in, and the cut has no gaps.
 * @param {ArrayLike<number>} rest @param {ArrayLike<number>} tris @param {ArrayLike<number>} pos world
 * @param {number[][]} quad the edge then (2 ends), the edge now (2 ends)
 * @param {number[] | null} [last] @param {number} [near] how far `last` may be (rest space)
 * @param {ArrayLike<number>} [was] pos at the time of the edge then: cloth that swings through a still blade is cut too
 * @returns {{rip: Rip | null, last: number[] | null}}
 */
export function bladeRip(rest, tris, pos, quad, last = null, near = Infinity, was = pos) {
	/** in rest space, and how far each is from the edge as it is now (the last place it was at: the furthest)
	 * @type {number[][]} */
	const hits = [];
	/** @type {Map<number[], number>} */
	const behind = new Map();
	const [p, q, r, s] = quad;
	const lo = [0, 1, 2].map((k) => Math.min(p[k], q[k], r[k], s[k]));
	const hi = [0, 1, 2].map((k) => Math.max(p[k], q[k], r[k], s[k]));
	for (let c = 0; c < tris.length; c++) {
		const a = tris[c] * 3;
		const b = tris[c % 3 === 2 ? c - 2 : c + 1] * 3;
		if ([0, 1, 2].some((k) => Math.max(pos[a + k], pos[b + k], was[a + k], was[b + k]) < lo[k] || Math.min(pos[a + k], pos[b + k], was[a + k], was[b + k]) > hi[k])) continue;
		const t = meets(was, pos, a, b, quad);
		if (t === null) continue;
		const hit = [0, 1, 2].map((k) => rest[a + k] + (rest[b + k] - rest[a + k]) * t);
		hits.push(hit);
		behind.set(hit, offLine([0, 1, 2].map((k) => pos[a + k] + (pos[b + k] - pos[a + k]) * t), r, s));
	}
	if (!hits.length) return { rip: null, last };
	/** @param {number[]} a @param {number[]} b */
	const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
	if (last && Math.min(...hits.map((h) => apart(h, /** @type {number[]} */ (last)))) <= near) hits.push(last);
	const far = 1e-4;
	/** @type {number[][] | null} */
	let ends = null;
	// one stroke is nearly straight: the furthest from any of it is an end, and the furthest from that the other
	const from = hits.reduce((a, b) => (apart(b, hits[0]) > apart(a, hits[0]) ? b : a));
	const to = hits.reduce((a, b) => (apart(b, from) > apart(a, from) ? b : a));
	if (apart(from, to) > far) ends = [from, to];
	if (!ends) return { rip: null, last: hits[0] };
	// it goes on from the end the edge is at now
	const next = (behind.get(ends[0]) ?? Infinity) < (behind.get(ends[1]) ?? Infinity) ? ends[0] : ends[1];
	return { rip: [...ends[0], ...ends[1]].map((k) => Math.round(k * 1e4) / 1e4), last: next };
}
/** how far a point is from the line through two others @param {number[]} x @param {number[]} a @param {number[]} b */
function offLine(x, a, b) {
	const [d, e] = [[0, 1, 2].map((k) => b[k] - a[k]), [0, 1, 2].map((k) => x[k] - a[k])];
	const t = (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1);
	return Math.hypot(e[0] - d[0] * t, e[1] - d[1] * t, e[2] - d[2] * t);
}
/**
 * Where along the thread a-b the blade's edge meets it while both move, 0..1, or null. Each end goes its own way:
 * a thread that swings unevenly is met where it really is, so what one look leaves the next one takes.
 * @param {ArrayLike<number>} was @param {ArrayLike<number>} pos @param {number} a @param {number} b @param {number[][]} quad
 */
function meets(was, pos, a, b, [p, q, r, s]) {
	const e = [0, 0, 0];
	const d = [0, 0, 0];
	const w = [0, 0, 0];
	/** six times the room between the two lines at that time: none = they meet there @param {number} t */
	const room = (t) => {
		for (let k = 0; k < 3; k++) {
			const o = was[a + k] + (pos[a + k] - was[a + k]) * t;
			const from = p[k] + (r[k] - p[k]) * t;
			e[k] = was[b + k] + (pos[b + k] - was[b + k]) * t - o;
			d[k] = q[k] + (s[k] - q[k]) * t - from;
			w[k] = from - o;
		}
		return (e[1] * d[2] - e[2] * d[1]) * w[0] + (e[2] * d[0] - e[0] * d[2]) * w[1] + (e[0] * d[1] - e[1] * d[0]) * w[2];
	};
	const parts = 8;
	let had = room(0);
	for (let i = 1; i <= parts; i++) {
		const now = room(i / parts);
		if (had < 0 !== now < 0) {
			let [lo, hi] = [(i - 1) / parts, i / parts];
			for (let k = 0; k < 24; k++) {
				const mid = (lo + hi) / 2;
				if (room(mid) < 0 === had < 0) lo = mid;
				else hi = mid;
			}
			room(hi);
			const n = [e[1] * d[2] - e[2] * d[1], e[2] * d[0] - e[0] * d[2], e[0] * d[1] - e[1] * d[0]];
			const l = n[0] ** 2 + n[1] ** 2 + n[2] ** 2;
			/** how far along one line the other crosses it @param {number[]} v */
			const along = (v) => ((w[1] * v[2] - w[2] * v[1]) * n[0] + (w[2] * v[0] - w[0] * v[2]) * n[1] + (w[0] * v[1] - w[1] * v[0]) * n[2]) / l;
			if (l > 1e-20) {
				const [u, v] = [along(d), along(e)];
				if (u >= -1e-6 && u <= 1 + 1e-6 && v >= 0 && v <= 1) return Math.min(1, Math.max(0, u));
			}
		}
		had = now;
	}
	return null;
}
