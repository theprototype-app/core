// Cloth, the PURE half (imports only tearCore.js): the normalizer every boundary uses, the fabrics, and how a
// flat sheet or any mesh becomes particles. Pins are kept as PLACES on the object, never as particle
// numbers, so a phone's coarser sheet hangs from the same points as a desktop's.

import { tearOf } from './tearCore.js';

/**
 * @typedef {{uuid: string, bone?: string, rel: number[]}} ClothAttach  rel = the cloth's matrix in the target's space
 * @typedef {{fabric: string, pin: string, points: number[][], to: ClothAttach | null, gather: number, detail: number, weight: number,
 *   stretch: number, stiff: number, damp: number, wind: number, collide: boolean, self: boolean, tear?: import('./tearCore.js').Tear}} Cloth
 */

/** weight kg/m2, stretch / stiff / damp 0..1, wind = how much of the wind it catches */
export const FABRICS = Object.freeze({
	silk: Object.freeze({ weight: 0.08, stretch: 0.12, stiff: 0.02, damp: 0.12, wind: 1.3 }),
	cotton: Object.freeze({ weight: 0.18, stretch: 0.08, stiff: 0.12, damp: 0.25, wind: 1 }),
	canvas: Object.freeze({ weight: 0.45, stretch: 0.02, stiff: 0.5, damp: 0.35, wind: 1 }),
	leather: Object.freeze({ weight: 0.9, stretch: 0.05, stiff: 0.75, damp: 0.55, wind: 0.7 }),
	rubber: Object.freeze({ weight: 1.1, stretch: 0.7, stiff: 0.3, damp: 0.2, wind: 0.6 })
});

export const PIN_MODES = Object.freeze(['top', 'bottom', 'left', 'right', 'corners', 'topcorners', 'points', 'none']);
export const MAX_PIN_POINTS = 64;
/** most particles one cloth may have, before the device's own lower limit */
export const MAX_CLOTH_PARTICLES = 1024;
/** air faster than this pushes no harder: a real sheet would have torn, ours would only stretch (m/s) */
export const MAX_AIR = 25;

const UUID = /^[\w-]{1,64}$/;
/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
/** @param {any} v @param {number} n @param {number} max */
const vec = (v, n, max) =>
	Array.isArray(v) && v.length === n && v.every((k) => typeof k === 'number' && Number.isFinite(k) && Math.abs(k) <= max) ? v.slice() : null;

/**
 * The one normalizer (wire, save, undo, tool): known keys only, finite and in range.
 * @param {any} raw @returns {Cloth | null} null = not a cloth
 */
export function clothOf(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const fabric = Object.hasOwn(FABRICS, raw.fabric) ? raw.fabric : 'cotton';
	const f = FABRICS[/** @type {keyof typeof FABRICS} */ (fabric)];
	/** @type {number[][]} */
	const points = [];
	if (Array.isArray(raw.points))
		for (const p of raw.points.slice(0, MAX_PIN_POINTS)) {
			const v = vec(p, 3, 1e4);
			if (v) points.push(v);
		}
	/** @type {ClothAttach | null} */
	let to = null;
	const rel = vec(raw.to?.rel, 16, 1e5);
	if (rel && typeof raw.to.uuid === 'string' && UUID.test(raw.to.uuid)) {
		to = { uuid: raw.to.uuid, rel };
		if (typeof raw.to.bone === 'string' && raw.to.bone.length > 0 && raw.to.bone.length <= 128) to.bone = raw.to.bone;
	}
	const tear = tearOf(raw.tear);
	return {
		...(tear ? { tear } : {}),
		fabric,
		pin: PIN_MODES.includes(raw.pin) ? raw.pin : 'top',
		points,
		to,
		gather: num(raw.gather, 0, 0.7, 0),
		detail: Math.round(num(raw.detail, 1, 3, 2)),
		weight: num(raw.weight, 0.02, 5, f.weight),
		stretch: num(raw.stretch, 0, 1, f.stretch),
		stiff: num(raw.stiff, 0, 1, f.stiff),
		damp: num(raw.damp, 0, 1, f.damp),
		wind: num(raw.wind, 0, 3, f.wind),
		collide: raw.collide !== false,
		self: raw.self === true
	};
}

/** metres: a longer side than this is no cloth */
export const MAX_SHEET = 1000;

/**
 * A sheet's grid: square cells, `detail` cells along the longer side, never over `cap` particles.
 * @param {number} width @param {number} height @param {number} detail 1..3 @param {number} cap
 * @returns {{nu: number, nv: number}} particles across and down (2 at least)
 */
export function gridFor(width, height, detail, cap) {
	// a size no scene has (a scale of 1e200, not a number) must not keep the search below going
	const side = (/** @type {number} */ v) => (Number.isFinite(v) ? Math.min(MAX_SHEET, Math.max(1e-3, Math.abs(v))) : MAX_SHEET);
	const w = side(width);
	const h = side(height);
	const long = [14, 24, 34][Math.min(3, Math.max(1, Math.round(detail))) - 1];
	// the coarse one also stops at six centimetres (six cells at least): a pennant does not need a sail's grid
	let cell = Math.max(w, h) / (long === 14 ? Math.min(14, Math.max(6, Math.max(w, h) / 0.06)) : long);
	for (;;) {
		const nu = Math.max(2, Math.round(w / cell) + 1);
		const nv = Math.max(2, Math.round(h / cell) + 1);
		if (nu * nv <= cap || (nu === 2 && nv === 2)) return { nu, nv };
		// a long thin ribbon keeps two rows, so only its length can give
		cell *= 1.06;
	}
}

/**
 * A flat sheet in the xy plane, y up, row 0 at the top (three's PlaneGeometry order).
 * @param {number} width @param {number} height @param {number} nu @param {number} nv
 */
export function sheet(width, height, nu, nv) {
	const positions = new Float32Array(nu * nv * 3);
	const uvs = new Float32Array(nu * nv * 2);
	for (let j = 0, k = 0; j < nv; j++)
		for (let i = 0; i < nu; i++, k++) {
			const u = i / (nu - 1);
			const v = j / (nv - 1);
			positions[k * 3] = (u - 0.5) * width;
			positions[k * 3 + 1] = (0.5 - v) * height;
			uvs[k * 2] = u;
			uvs[k * 2 + 1] = 1 - v;
		}
	const index = new Uint32Array((nu - 1) * (nv - 1) * 6);
	for (let j = 0, k = 0; j < nv - 1; j++)
		for (let i = 0; i < nu - 1; i++) {
			const a = j * nu + i;
			const b = a + nu;
			// the diagonal turns from cell to cell, or the cloth would stretch one way and not the other
			index.set((i + j) & 1 ? [a, b, b + 1, a, b + 1, a + 1] : [a, b, a + 1, b, b + 1, a + 1], k);
			k += 6;
		}
	return { positions, uvs, index };
}

/**
 * Any mesh as particles: corners at the same place (a uv or normal seam) become ONE particle, so the
 * cloth does not come apart at its seams. `of[v]` = the particle of drawn vertex v; `from[c]` = the drawn vertex of corner c.
 * @param {ArrayLike<number>} positions @param {ArrayLike<number> | null} index
 */
export function weld(positions, index) {
	const count = Math.floor(positions.length / 3);
	let reach = 0;
	for (let i = 0; i < count * 3; i++) reach = Math.max(reach, Math.abs(positions[i]));
	const grid = Math.max(reach * 1e-5, 1e-7);
	/** @type {Map<string, number>} */
	const seen = new Map();
	const of = new Uint32Array(count);
	/** @type {number[]} */
	const out = [];
	for (let v = 0; v < count; v++) {
		const x = positions[v * 3];
		const y = positions[v * 3 + 1];
		const z = positions[v * 3 + 2];
		const key = Math.round(x / grid) + ',' + Math.round(y / grid) + ',' + Math.round(z / grid);
		let p = seen.get(key);
		if (p === undefined) {
			p = out.length / 3;
			seen.set(key, p);
			out.push(x, y, z);
		}
		of[v] = p;
	}
	/** @type {number[]} */
	const tris = [];
	/** the drawn vertex of each of their corners @type {number[]} */
	const from = [];
	/** the same three corners again (a face named twice, a front and its back) are one face to the solver @type {Set<string>} */
	const faces = new Set();
	const n = index ? index.length : count;
	for (let t = 0; t + 2 < n; t += 3) {
		const a = of[index ? index[t] : t];
		const b = of[index ? index[t + 1] : t + 1];
		const c = of[index ? index[t + 2] : t + 2];
		if (a === b || b === c || a === c) continue;
		const [lo, hi] = [Math.min(a, b, c), Math.max(a, b, c)];
		const face = lo + ',' + (a + b + c - lo - hi) + ',' + hi;
		if (faces.has(face)) continue;
		faces.add(face);
		tris.push(a, b, c);
		for (let q = 0; q < 3; q++) from.push(index ? index[t + q] : t + q);
	}
	return { particles: new Float32Array(out), triangles: new Uint32Array(tris), of, from };
}

/**
 * Which particles hold still, from the pin mode and the sheet's own shape. Edges are read in the
 * object's own axes (top = the highest y; a sheet lying flat uses its far z edge).
 * @param {ArrayLike<number>} particles xyz, object space @param {string} pin @param {number[][]} points
 * @returns {number[]} sorted, no repeats
 */
export function pinned(particles, pin, points) {
	const count = Math.floor(particles.length / 3);
	if (pin === 'none' || count === 0) return [];
	/** @type {Set<number>} */
	const out = new Set();
	/** @param {number} x @param {number} y @param {number} z */
	const nearest = (x, y, z) => {
		let best = 0;
		let far = Infinity;
		for (let i = 0; i < count; i++) {
			const d = (particles[i * 3] - x) ** 2 + (particles[i * 3 + 1] - y) ** 2 + (particles[i * 3 + 2] - z) ** 2;
			if (d < far) {
				far = d;
				best = i;
			}
		}
		out.add(best);
	};
	// single points hold with an edge too (a sail: its mast side, and the corner out on the boom)
	for (const p of points) nearest(p[0], p[1], p[2]);
	if (pin === 'points') return [...out].sort((a, b) => a - b);
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < count * 3; i++) {
		lo[i % 3] = Math.min(lo[i % 3], particles[i]);
		hi[i % 3] = Math.max(hi[i % 3], particles[i]);
	}
	// up = y; a sheet with no height lies flat, and its far edge (-z) is its top
	const flat = hi[1] - lo[1] < 1e-4 * Math.max(hi[0] - lo[0], hi[2] - lo[2]);
	const up = flat ? 2 : 1;
	const top = flat ? lo[2] : hi[1];
	const bottom = flat ? hi[2] : lo[1];
	if (pin === 'corners' || pin === 'topcorners') {
		for (const x of [lo[0], hi[0]])
			for (const v of pin === 'corners' ? [top, bottom] : [top]) {
				// (the depth does not count: on a sheet that leans, the middle of its box is nowhere near a corner)
				let best = 0;
				let far = Infinity;
				for (let i = 0; i < count; i++) {
					const d = (particles[i * 3] - x) ** 2 + (particles[i * 3 + up] - v) ** 2;
					if (d < far) [best, far] = [i, d];
				}
				out.add(best);
			}
		return [...out].sort((a, b) => a - b);
	}
	const axis = pin === 'left' || pin === 'right' ? 0 : up;
	const at = pin === 'left' ? lo[0] : pin === 'right' ? hi[0] : pin === 'bottom' ? bottom : top;
	const near = Math.max(1e-6, (hi[axis] - lo[axis]) * 0.01);
	for (let i = 0; i < count; i++) if (Math.abs(particles[i * 3 + axis] - at) <= near) out.add(i);
	return [...out].sort((a, b) => a - b);
}

/**
 * A gathered edge, as a curtain on its rail: the pinned row drawn together to (1 - gather) of its width, in even
 * folds that keep its length. Changes `places` (the pins' own) in place.
 * @param {number[][]} places in object space, along one edge @param {number} gather
 */
export function gatherPins(places, gather) {
	const n = places.length;
	if (!(gather > 0) || n < 5) return places;
	const [a, b] = [places[0].slice(), places[n - 1].slice()];
	const long = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
	if (!(long > 0)) return places;
	const dir = [(b[0] - a[0]) / long, (b[1] - a[1]) / long, (b[2] - a[2]) / long];
	// folds stand out level, square to the rail
	let out = [-dir[2], 0, dir[0]];
	const l = Math.hypot(out[0], out[2]);
	out = l > 1e-6 ? [out[0] / l, 0, out[2] / l] : [0, 0, 1];
	const folds = Math.max(1, Math.min(Math.floor((n - 1) / 4), Math.round((long * (1 - gather)) / 0.13)));
	const deep = ((long * (1 - gather)) / (Math.PI * folds)) * Math.sqrt(1 / (1 - gather) ** 2 - 1) * 0.8;
	places.forEach((p, i) => {
		const s = i / (n - 1);
		const along = (s - 0.5) * long * (1 - gather);
		const fold = Math.sin(s * folds * Math.PI * 2) * deep;
		for (let q = 0; q < 3; q++) p[q] = (a[q] + b[q]) / 2 + dir[q] * along + out[q] * fold;
	});
	return places;
}

/**
 * The wind's push on every particle: each triangle catches the air that meets it square on, moving with
 * the cloth (so a flag streams instead of flying off). Adds into `force` (N).
 * @param {ArrayLike<number>} pos @param {ArrayLike<number>} vel @param {ArrayLike<number>} tris
 * @param {(x: number, y: number, z: number, out: number[]) => number[]} windAt m/s @param {number} amount
 * @param {Float32Array} force
 */
export function windForces(pos, vel, tris, windAt, amount, force) {
	const w = [0, 0, 0];
	for (let t = 0; t + 2 < tris.length; t += 3) {
		const a = tris[t] * 3;
		const b = tris[t + 1] * 3;
		const c = tris[t + 2] * 3;
		const ux = pos[b] - pos[a];
		const uy = pos[b + 1] - pos[a + 1];
		const uz = pos[b + 2] - pos[a + 2];
		const vx = pos[c] - pos[a];
		const vy = pos[c + 1] - pos[a + 1];
		const vz = pos[c + 2] - pos[a + 2];
		const nx = uy * vz - uz * vy;
		const ny = uz * vx - ux * vz;
		const nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz); // twice the area
		if (!(len > 1e-12)) continue;
		windAt((pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3, w);
		const rx = w[0] - (vel[a] + vel[b] + vel[c]) / 3;
		const ry = w[1] - (vel[a + 1] + vel[b + 1] + vel[c + 1]) / 3;
		const rz = w[2] - (vel[a + 2] + vel[b + 2] + vel[c + 2]) / 3;
		const speed = Math.min(MAX_AIR, Math.hypot(rx, ry, rz));
		const square = Math.min(MAX_AIR, Math.max(-MAX_AIR, (rx * nx + ry * ny + rz * nz) / len));
		// half rho v^2 A, along the normal, plus a little drag along the wind so an edge-on flag still trails
		const area = len / 2;
		const push = (0.6 * speed * square * area * amount) / 3 / len;
		const drag = (0.03 * speed * area * amount) / 3;
		const fx = push * nx + drag * rx;
		const fy = push * ny + drag * ry;
		const fz = push * nz + drag * rz;
		for (const k of [a, b, c]) {
			force[k] += fx;
			force[k + 1] += fy;
			force[k + 2] += fz;
		}
	}
}
