// A BIRD'S CORRECTED SHAPE (LAZY: only when a bird gets its bones). Three stiff plates turned by bones cannot lie on a
// round body: they stand off it, cross and tear. So the skin gets a shape for the wing as it lies shut, an ordinary shape key
// (morph target) stored at rest. The bird's clips carry its strength as a track, so the file, the
// mixer, a save and a second person treat it like any other shape: nothing new runs per picture.
//
// It leaves the legs alone: a shape for the thigh swung forward was tried too, and tore the skin at the hip whenever the leg bent.
//
// How it is worked out: the body is unrolled about its long axis, a point = (x along it, angle from the back, radius). The wing
// keeps x and angle and gets its HEIGHT from the body's own smooth surface, in thin layers: hand, forearm, upper arm.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { HALF_OF } from './halfMark.js';
import { fitBird, birdClipsFor, SHUT_SHAPE } from '../tpanim/birdClips.js';

const { PI, atan2, cos, sin, hypot, min, max, floor, round } = Math;
const clamp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => min(b, max(a, x));
const smooth = (/** @type {number} */ t) => ((t = clamp(t, 0, 1)), t * t * (3 - 2 * t));
const ramp = (/** @type {number} */ x, /** @type {number} */ a, /** @type {number} */ b) => smooth((x - a) / (b - a));
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ k) => a + (b - a) * k;
/** a curve through [place, value] points @param {number[][]} e @param {number} v */
const line = (e, v) => {
	if (v <= e[0][0]) return e[0][1];
	for (let k = 1; k < e.length; k++) if (v <= e[k][0]) return mix(e[k - 1][1], e[k][1], smooth((v - e[k - 1][0]) / (e[k][0] - e[k - 1][0])));
	return e[e.length - 1][1];
};

const DEG = PI / 180;
/** cells along and around the body */
const NX = 140,
	NA = 72;
/** the span of the gull the lengths below were tuned on, in cm: another bird's are as long for its size */
const SPAN = 150;
/** cm over the body's surface */
const LAYER = { base: 0.35, step: 0.22, left: 0.18, under: -1.3, tips: 1.3 };
/** in cm along the body: how far the hand's base goes forward under the forearm, the forearm's rear end back over it, the tips on over the tail */
const ALONG = { base: 2.5, over: [8, 3], tips: 5 };
/** how far up the inner edge of each part goes under the back's feathers: [share of the shut wing from its tip, degrees from the back] */
const INNER = {
	F: [[0, 90], [0.3, 30], [0.6, 20], [0.8, 14], [0.9, 24], [0.99, 60]],
	H: [[0, -30], [0.1, -40], [0.35, -30], [0.5, -8], [0.7, 30], [0.9, 60]]
};
/** and how low its lower edge may hang, the same way: joints a little off lay the arm inside the body, where the angles run away */
const LOWEST = [[0, 60], [0.3, 78], [0.5, 92], [0.65, 98], [0.9, 103], [1, 102]];
/** the hand's own: its front end stays above the forearm's edge, so grey and black have one lower edge that runs from shoulder to tip */
const HAND_LOWEST = [[0, 56], [0.12, 51], [0.25, 43], [0.4, 56], [0.55, 74], [0.65, 98], [1, 102]];
/** a shut wing's outline: how many cm in from it count, how far under the skin it goes, how often it is evened out */
const EDGE = { wide: 2.4, under: 0.7, even: 30 };
/** over how many cm the light on the body's skin is evened out, and from which share of a leg to which its own bones have it again */
const SOFT = 3.8,
	LEG_LIGHT = [0.85, 1];
/** what a bone's points belong to */
const kindOf = (/** @type {string} */ n) => (/^WingUpper/.test(n) ? 'U' : /^WingLower/.test(n) ? 'F' : /^Wing(Hand|Tip)/.test(n) ? 'H' : /^LegUpper/.test(n) ? 'T' : /^Leg/.test(n) ? 'L' : /^(Neck|Head|Jaw)/.test(n) ? 'N' : 'B');

/**
 * The body unrolled about its long axis: every point as (x, angle, r), and the body's own smooth surface = its radius at any (x, angle).
 * @param {Body} b @param {(i: number) => boolean} skip points that are not the body's skin @param {number} rounds how far holes are filled from around
 */
function unroll({ X, held, count: n, axis, middle, cm }, skip, rounds) {
	const [[bx, by], [cx, cy]] = axis;
	const long = hypot(cx - bx, cy - by),
		ax = (cx - bx) / long,
		ay = (cy - by) / long;
	// the axis lies low in the belly: higher up, points sunk under the skin get wild angles
	const ox = (bx + cx) / 2,
		oy = (by + cy) / 2 - 5 * cm;
	const x = new Float32Array(n),
		angle = new Float32Array(n),
		r = new Float32Array(n);
	let lo = Infinity,
		hi = -Infinity;
	const flat = (/** @type {Float32Array} */ P, /** @type {number} */ i) => {
		const dx = P[i * 3] - ox,
			dy = P[i * 3 + 1] - oy,
			z = P[i * 3 + 2] - middle,
			y = dy * ax - dx * ay;
		return [dx * ax + dy * ay, atan2(z, y), hypot(z, y)];
	};
	for (let i = 0; i < n; i++) {
		[x[i], angle[i], r[i]] = flat(X, i);
		lo = min(lo, x[i]);
		hi = max(hi, x[i]);
	}
	const gx = (/** @type {number} */ v) => ((v - lo) / (hi - lo)) * (NX - 1);
	const ga = (/** @type {number} */ v) => ((v / PI + 1) / 2) * NA;
	// the outermost skin of each cell, holes filled from around, then smoothed
	const f = new Float32Array(NX * NA),
		full = new Uint8Array(NX * NA);
	for (let i = 0; i < n; i++) {
		if (skip(i)) continue;
		const [px, t, R] = flat(held, i), // (stray weight of a wing pulls no dent into it)
			k = round(clamp(gx(px), 0, NX - 1)) * NA + (round(ga(t)) % NA);
		f[k] = full[k] ? max(f[k], R) : R;
		full[k] = 1;
	}
	const pass = (/** @type {boolean} */ fill) => {
		const g = f.slice();
		for (let a = 0; a < NX; a++)
			for (let b = 0; b < NA; b++) {
				const k = a * NA + b;
				if (fill && full[k]) continue;
				let s = 0,
					m = 0;
				for (const j of [min(a + 1, NX - 1) * NA + b, max(a - 1, 0) * NA + b, a * NA + ((b + 1) % NA), a * NA + ((b + NA - 1) % NA)]) if (!fill || f[j] > 0) (s += f[j]), m++;
				if (m) g[k] = fill ? s / m : (f[k] + s) / (m + 1);
			}
		f.set(g);
	};
	for (let k = 0; k < rounds; k++) pass(true);
	for (let k = 0; k < 6; k++) pass(false);
	const surface = (/** @type {number} */ a, /** @type {number} */ b) => {
		const u = clamp(gx(a), 0, NX - 1.001),
			w = ((ga(b) % NA) + NA) % NA,
			i = floor(u),
			j = floor(w),
			q = (j + 1) % NA;
		return mix(mix(f[i * NA + j], f[i * NA + q], w - j), mix(f[i * NA + NA + j], f[i * NA + NA + q], w - j), u - i);
	};
	/** point i goes to (x, angle, r) as far as it is wing or leg (k), and stays at `from` for the rest @param {Float32Array} to @param {number} i @param {number} px @param {number} t @param {number} R @param {number} k @param {Float32Array} from */
	const put = (to, i, px, t, R, k, from) => {
		const y = R * cos(t);
		to[i * 3] = mix(from[i * 3], ox + px * ax - y * ay, k);
		to[i * 3 + 1] = mix(from[i * 3 + 1], oy + px * ay + y * ax, k);
		to[i * 3 + 2] = mix(from[i * 3 + 2], middle + R * sin(t), k);
	};
	return { x, angle, r, gx, surface, put };
}

/** neighbours agree: no steps in the folds @param {Float32Array} V @param {number} times @param {Float32Array} on the points it is about @param {ReturnType<typeof neighbours>} near */
function relax(V, times, on, near) {
	for (let m = 0; m < times; m++) {
		const g = V.slice();
		for (let i = 0; i < V.length; i++) {
			const a = near.start[i],
				b = near.start[i + 1];
			if (!(on[i] > 0.02) || a === b) continue;
			let s = 0;
			for (let k = a; k < b; k++) s += on[near.list[k]] > 0 ? V[near.list[k]] : V[i];
			g[i] = (V[i] + s / (b - a)) / 2;
		}
		V.set(g);
	}
}

/**
 * A bird in one pose, points at the same place counted once: x forward, y up, z to its right.
 * @typedef {{X: Float32Array, held: Float32Array, count: number, near: ReturnType<typeof neighbours>, share: Record<string, Float32Array>, side: Float32Array, up: Float32Array, axis: number[][], middle: number, cm: number}} Body
 *   held = where a point would be if the wing's bones did not hold it (a point with no others: X), share = weight per kind of bone, side = -1 on the left wing's bones .. 1 on the right one's, up > 0 = the top side at rest
 */

/** 1 at the outline of forearm and upper arm (where its top meets its under side), 0 from EDGE.wide on, on the hand and by the shoulder @param {Body} b @param {Float32Array} wing @param {(i: number) => number} along 0 at the wing's rear end .. 1 at its front */
function rimOf(b, wing, along) {
	const { X, count: n, near, up, cm, share } = b,
		far = new Float32Array(n).fill(9);
	/** @type {number[]} */
	let line = [];
	for (let i = 0; i < n; i++) {
		if (!(wing[i] > 0.5)) continue;
		for (let k = near.start[i]; k < near.start[i + 1]; k++) if (up[i] > 0 !== up[near.list[k]] > 0) far[i] = 0;
		if (!far[i]) line.push(i);
	}
	while (line.length) {
		/** @type {number[]} */
		const next = [];
		for (const i of line)
			for (let k = near.start[i]; k < near.start[i + 1]; k++) {
				const j = near.list[k],
					d = far[i] + Math.hypot(X[i * 3] - X[j * 3], X[i * 3 + 1] - X[j * 3 + 1], X[i * 3 + 2] - X[j * 3 + 2]) / cm;
				if (wing[j] > 0.5 && d < EDGE.wide && d < far[j] - 1e-4) (far[j] = d), next.push(j);
			}
		line = next;
	}
	return far.map((d, i) => (1 - ramp(d, 0, EDGE.wide)) * ramp((share.F[i] + share.U[i] * (1 - ramp(along(i), 0.45, 0.6))) / max(wing[i], 1e-6), 0.5, 0.9));
}

/** the points of a shut wing laid on the body @param {Body} b */
function layWings(b) {
	const { X, count: n, near, share, side, up, cm } = b;
	const { U, F, H, L, N, T: thigh } = share;
	const wing = U.map((u, i) => u + F[i] + H[i]);
	const { x, angle, gx, surface, put } = unroll(b, (i) => wing[i] + L[i] > 0.3 || N[i] > 0.6, 400);
	const xs = x.filter((_, i) => wing[i] > 0.8).sort();
	if (xs.length < 12) return { to: X.slice(), on: wing };
	const x0 = xs[0],
		x1 = xs[xs.length - 1],
		along = (/** @type {number} */ i) => (x[i] - x0) / (x1 - x0);
	// forearm and hand reach up under the feathers of the back, so no body shows between: each part is measured by itself
	const turn = new Float32Array(n);
	/** the angle from the back towards side s: inner feathers cross the middle of the back (a little under 0), and a wing inside the body its underside (over 180) @param {number} s @param {number} i */
	const fromBack = (s, i) => (s * angle[i] < -2 ? s * angle[i] + 2 * PI : s * angle[i]);
	/** @param {number} i @param {number} hand its share of the hand */
	const lowest = (i, hand) => mix(line(LOWEST, along(i)), min(line(LOWEST, along(i)), line(HAND_LOWEST, along(i))), hand) * DEG;
	for (const s of [-1, 1])
		for (const [part, inner] of /** @type {[Float32Array, number[][]][]} */ ([[F, INNER.F], [H, INNER.H]])) {
			const own = (/** @type {number} */ i) => fromBack(s, i);
			const top = new Float32Array(NX).fill(9),
				low = new Float32Array(NX);
			for (let i = 0; i < n; i++) {
				if (!(side[i] * s > 0 && part[i] > 0.6 && up[i] > 0)) continue;
				const a = round(gx(x[i])),
					d = own(i);
				for (let k = max(0, a - 2); k <= min(NX - 1, a + 2); k++) (top[k] = min(top[k], d)), (low[k] = max(low[k], d));
			}
			for (const edge of [top, low])
				for (let k = 0; k < 6; k++) {
					const g = edge.slice();
					for (let a = 0; a < NX; a++) {
						if (!(low[a] > 0)) continue;
						let sum = g[a],
							m = 1;
						for (const b of [a - 1, a + 1]) if (low[b] > 0) (sum += g[b]), m++;
						edge[a] = sum / m;
					}
				}
			for (let i = 0; i < n; i++) {
				if (!(part[i] > 0) || !(side[i] * s > 0)) continue;
				const u = clamp(gx(x[i]), 0, NX - 1.001),
					a = floor(u),
					I = mix(top[a], top[a + 1], u - a),
					O = mix(low[a], low[a + 1], u - a),
					want = (I < 0.05 ? max : min)(I, line(inner, along(i)) * DEG),
					lies = min(O, lowest(i, part === H ? 1 : 0));
				if (O - I < 0.1) continue;
				const v = own(i),
					to = v < O ? lies - (O - v) * clamp((lies - want) / (O - I), 0.4, 2.6) : lies + (v - O) * (lies < O ? 0.2 : 1);
				turn[i] += part[i] * s * (to - v);
			}
		}
	// where forearm and hand share a point neither edge counts it: the limit holds for every point of the wing
	for (let i = 0; i < n; i++) {
		if (!(wing[i] > 0) || !side[i]) continue;
		const s = Math.sign(side[i]),
			v = fromBack(s, i) + s * turn[i],
			over = v - lowest(i, H[i] / wing[i]);
		if (over > 0) turn[i] -= s * over * 0.9 * smooth(wing[i] / 0.5);
	}
	// (counted from the wing's own side, or the smoothing would average 99 and -261 degrees)
	const T = angle.map((v, i) => (wing[i] > 0 && side[i] ? Math.sign(side[i]) * fromBack(Math.sign(side[i]), i) : v) + turn[i]),
		X2 = x.slice(),
		h = new Float32Array(n),
		rim = rimOf(b, wing, along);
	for (let i = 0; i < n; i++) {
		const w = wing[i];
		if (!(w > 0)) continue;
		const u = along(i);
		const over = (LAYER.base + (LAYER.step * (F[i] + 2 * U[i])) / w + (side[i] < 0 ? LAYER.left : 0)) * smooth(w / 0.7);
		const shoulder = (U[i] / w) * ramp(u, 0.68, 0.84);
		const thin = smooth(H[i] / w / 0.7) * (1 - ramp(u, 0.4, 0.5)); // behind the body, where the tail begins, the hand's under side lies close below its top: deeper it comes out on the far side
		h[i] = up[i] > 0 ? over : mix(LAYER.under, -0.3, thin) * smooth(w / 0.2) * (1 - shoulder); // the under side is never seen on a shut wing: below the skin, but for the shoulder, where nothing lies over it
		h[i] -= 3 * smooth(H[i] / 0.7) * ramp(u, 0.38, 0.5) * (1 - ramp(u, 0.74, 0.88)); // nor the part of the hand under the forearm, up to the wrist, or it comes through as the wing folds
		h[i] -= 1.9 * ramp(x[i], x1 - 6 * cm, x1 - 0.3 * cm) * smooth((F[i] + H[i]) / 0.5); // the wing goes in under the feathers of the breast
		if (up[i] > 0) h[i] += (LAYER.tips + (side[i] < 0 ? LAYER.tips : 0)) * smooth(H[i] / 0.7) * (1 - ramp(u, 0.2, 0.45)); // the tips cross over the tail, one on the other
		h[i] -= max(0, h[i] + EDGE.under) * rim[i]; // the ragged ends of its feathers go in just under the body's skin
		if (up[i] > 0) h[i] *= 1 - 0.5 * shoulder; // nearly flush where the wing grows out of the breast
		h[i] -= 3.5 * smooth(U[i] / w / 0.5) * (1 - ramp(u, 0.35, 0.6)); // the upper arm ends under the forearm's feathers: at the rear corner it would show its white side
		h[i] *= cm;
		X2[i] += cm * smooth(H[i] / 0.8) * (ALONG.base * ramp(u, 0.1, 0.35) * (1 - ramp(u, 0.45, 0.65)) - ALONG.tips * (1 - ramp(u, 0, 0.42)));
		X2[i] -= cm * smooth(F[i] / 0.8) * mix(ALONG.over[0], ALONG.over[1], ramp(Math.abs(T[i]) / DEG, 25, 85)) * (1 - ramp(u, 0.35, 0.6)); // its end runs down and forward over the hand
	}
	relax(T, 24, wing, near);
	relax(X2, 14, wing, near);
	relax(h, 6, wing, near);
	for (const V of [T, X2, h]) relax(V, EDGE.even, rim, near);
	const to = X.slice(),
		from = X.slice();
	for (let i = 0; i < n; i++) {
		const w = wing[i],
			free = 1 - ramp(L[i] + thigh[i], 0.02, 0.2); // (skin of a leg is never moved: it would tear as the leg bends)
		if (!(w > 0.01) || !free) continue;
		// skin of flank and breast that is more body than wing stays where the bones put it; only where the wing pulls it far out of form it goes back to where the other bones hold it
		const pull = Math.hypot(b.held[i * 3] - X[i * 3], b.held[i * 3 + 1] - X[i * 3 + 1], b.held[i * 3 + 2] - X[i * 3 + 2]) * (1 - ramp(w, 0.15, 0.4)),
			far = max(ramp(pull, 2.5 * cm, 5 * cm), (1 - ramp(Math.abs(angle[i]), 60 * DEG, 85 * DEG)) * (1 - ramp(along(i), 0.6, 0.92))); // (always on the rump: the wing lifts it)
		for (let e = i * 3; e < i * 3 + 3; e++) from[e] = mix(X[e], b.held[e], far * free);
		const deep = surface(X2[i], T[i]); // (never deeper than the body is thick there: at the root of the tail the arm's end came out on the far side)
		put(to, i, X2[i], T[i], deep + max(h[i], -mix(0.1, 1, ramp(along(i), 0.45, 0.6)) * deep), ramp(w, 0.15, 0.4) * smooth((2 * Math.abs(side[i])) / w) * free, from);
	}
	return { to, on: wing };
}

/** who shares an edge with whom, as one list @param {Uint32Array} tris @param {number} n */
function neighbours(tris, n) {
	/** @type {Set<number>[]} */
	const sets = Array.from({ length: n }, () => new Set());
	for (let t = 0; t < tris.length; t += 3)
		for (let e = 0; e < 3; e++) {
			const a = tris[t + e],
				b = tris[t + ((e + 1) % 3)];
			if (a !== b) sets[a].add(b), sets[b].add(a);
		}
	const start = new Uint32Array(n + 1);
	sets.forEach((s, i) => (start[i + 1] = start[i] + s.size));
	const list = new Uint32Array(start[n]);
	sets.forEach((s, i) => list.set([...s], start[i]));
	return { start, list };
}

/** the way each welded point looks, not of length 1 @param {Float32Array} P @param {Uint32Array} tris */
function looks(P, tris) {
	const out = new Float32Array(P.length);
	for (let t = 0; t < tris.length; t += 3) {
		const [a, b, c] = [tris[t] * 3, tris[t + 1] * 3, tris[t + 2] * 3];
		const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
		const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
		for (const i of [a, b, c]) (out[i] += x), (out[i + 1] += y), (out[i + 2] += z);
	}
	return out;
}

/** how the light sees it: a wing as it lies, the body's skin without the small creases its bones leave in it @param {Float32Array} look @param {Float32Array} on share of the wing @param {ReturnType<typeof neighbours>} near @param {Float32Array} P @param {number} cm */
function soft(look, on, near, P, cm) {
	const n = on.length,
		one = new Float32Array(n);
	let long = 0,
		many = 0;
	for (let i = 0; i < n; i++) {
		const l = hypot(look[i * 3], look[i * 3 + 1], look[i * 3 + 2]) || 1;
		for (let c = 0; c < 3; c++) look[i * 3 + c] /= l;
		one[i] = on[i] < 0.3 ? 1 : 0;
		const j = near.list[near.start[i]];
		if (one[i] && near.start[i + 1] > near.start[i]) (long += hypot(P[i * 3] - P[j * 3], P[i * 3 + 1] - P[j * 3 + 1], P[i * 3 + 2] - P[j * 3 + 2])), many++;
	}
	const edge = long / max(1, many),
		times = round(clamp(1.5 * ((SOFT * cm) / max(1e-9, edge)) ** 2, 0, 120)); // as wide on a fine mesh as on a coarse one
	for (let c = 0; c < 3; c++) {
		const V = Float32Array.from({ length: n }, (_, i) => look[i * 3 + c]);
		relax(V, times, one, near);
		for (let i = 0; i < n; i++) look[i * 3 + c] = V[i];
	}
	return look;
}

/** @typedef {{name: string, parts: {moved: Uint32Array, position: Float32Array, normal: Float32Array}[]}} Shape moved = the points it moves, three numbers each */

/**
 * The shapes for a built rig (bonesRig.js buildRig): what to add to the skin AT REST so that the bones lay it right: the shut
 * wings. null = not a bird, or a body they do not fit. The rig stands at rest again afterwards.
 * @param {{parts: any[], skeleton: any}} rig @returns {Shape[] | null}
 */
export function birdShapes(rig) {
	const all = rig.skeleton.bones,
		bones = all.filter((/** @type {any} */ b) => !b.userData[HALF_OF]);
	const rows = bones.map((/** @type {any} */ b) => ({ name: b.name, parent: bones.indexOf(b.parent), t: b.position.toArray(), q: b.quaternion.toArray(), s: b.scale.toArray() }));
	const fit = fitBird(rows);
	if ('error' in fit || rig.parts.some((p) => p.morphTargetInfluences?.length)) return null; // (a model's own shapes keep their places)
	const [idle] = birdClipsFor(fit, 1, ['Idle']).clips;
	const names = all.map((/** @type {any} */ b) => b.userData[HALF_OF] ?? b.name),
		kinds = names.map(kindOf);

	// all parts as one body, points at the same place counted once
	const sizes = rig.parts.map((p) => p.geometry.attributes.position.count),
		total = sizes.reduce((a, b) => a + b, 0),
		grain = fit.M.span / 1.5e5;
	const id = new Int32Array(total),
		at = new Float32Array(total * 3),
		skinIndex = new Uint16Array(total * 4),
		skinWeight = new Float32Array(total * 4),
		/** @type {Map<string, number>} */ weld = new Map(),
		/** @type {number[]} */ tri = [];
	const v = new THREE.Vector3();
	rig.parts.reduce((first, p, part) => {
		const g = p.geometry,
			ix = g.index?.array;
		for (let k = 0; k < sizes[part]; k++) {
			v.fromBufferAttribute(g.attributes.position, k).toArray(at, (first + k) * 3);
			const key = round(v.x / grain) + ',' + round(v.y / grain) + ',' + round(v.z / grain);
			if (!weld.has(key)) weld.set(key, weld.size);
			id[first + k] = /** @type {number} */ (weld.get(key));
		}
		skinIndex.set(g.attributes.skinIndex.array, first * 4);
		skinWeight.set(g.attributes.skinWeight.array, first * 4);
		for (let k = 0, n = ix?.length ?? sizes[part]; k < n; k++) tri.push(id[first + (ix ? ix[k] : k)]);
		return first + sizes[part];
	}, 0);
	const n = weld.size,
		tris = Uint32Array.from(tri),
		share = Object.fromEntries([...'UFHTLNB'].map((k) => [k, new Float32Array(n)])),
		side = new Float32Array(n),
		rest = new Float32Array(n * 3);
	let left = Infinity,
		right = -Infinity;
	for (let j = 0; j < total; j++) {
		const w = id[j];
		v.fromArray(at, j * 3).applyMatrix4(fit.frame).toArray(rest, w * 3);
		left = min(left, v.z);
		right = max(right, v.z);
		for (const k in share) share[k][w] = 0;
		side[w] = 0;
		for (let e = j * 4; e < j * 4 + 4; e++) {
			const b = skinIndex[e];
			share[kinds[b]][w] += skinWeight[e];
			if (/^Wing/.test(names[b])) side[w] += names[b].endsWith('L') ? -skinWeight[e] : skinWeight[e];
		}
	}
	const cm = (right - left) / SPAN, // (from the skin: the last bones end well short of the feathers)
		near = neighbours(tris, n),
		up = looks(rest, tris).filter((_, i) => i % 3 === 1);
	// which side of a wing is its top: faces turned inside out (a mirrored half often is) make its volume come out below zero, and
	// a wing of loose sheets that all face one way has no under side at all
	for (const s of [-1, 1]) {
		const mine = [...side.keys()].filter((i) => side[i] * s > 0.5),
			mean = mine.reduce((sum, i) => sum + rest[i * 3 + 1], 0) / mine.length,
			facing = mine.reduce((sum, i) => sum + up[i], 0) / mine.reduce((sum, i) => sum + Math.abs(up[i]), 1e-12),
			turned = mine.reduce((sum, i) => sum + up[i] * (rest[i * 3 + 1] - mean), 0) < 0;
		for (const i of up.keys()) if (side[i] * s > 0) up[i] = Math.abs(facing) > 0.7 ? Math.abs(up[i]) : turned ? -up[i] : up[i];
	}

	/** the body as the bones leave it at key i of a clip, and how each point's surroundings are bent there @param {any} clip @param {number} i */
	const pose = (clip, i) => {
		for (const t of clip.tracks) bones[t.row][t.path === 'rotation' ? 'quaternion' : t.path === 'scale' ? 'scale' : 'position'].fromArray(t.values, i * (t.path === 'rotation' ? 4 : 3));
		const top = bones[0].parent ?? bones[0];
		top.updateMatrixWorld(true);
		const turned = all.map((/** @type {any} */ b, /** @type {number} */ k) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, rig.skeleton.boneInverses[k]).premultiply(fit.frame));
		const heads = Object.fromEntries(bones.map((/** @type {any} */ b) => [b.name, new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(fit.frame)]));
		rows.forEach((/** @type {any} */ r, /** @type {number} */ k) => (bones[k].position.fromArray(r.t), bones[k].quaternion.fromArray(r.q), bones[k].scale.fromArray(r.s)));
		top.updateMatrixWorld(true);
		const X = new Float32Array(n * 3),
			held = new Float32Array(n * 3),
			bend = new Float32Array(total * 9);
		for (let j = 0; j < total; j++) {
			const p = [0, 0, 0], own = [0, 0, 0], [x, y, z] = at.subarray(j * 3, j * 3 + 3);
			let bodily = 0;
			for (let e = j * 4; e < j * 4 + 4; e++) {
				const much = skinWeight[e];
				if (!(much > 0)) continue;
				const m = turned[skinIndex[e]].elements, body = !'UFH'.includes(kinds[skinIndex[e]]);
				if (body) bodily += much;
				for (let c = 0; c < 3; c++) {
					const q = much * (m[c] * x + m[c + 4] * y + m[c + 8] * z + m[c + 12]);
					p[c] += q;
					if (body) own[c] += q;
					for (let d = 0; d < 3; d++) bend[j * 9 + c * 3 + d] += much * m[c + d * 4];
				}
			}
			X.set(p, id[j] * 3);
			held.set(bodily > 0.02 ? own.map((v) => v / bodily) : p, id[j] * 3);
		}
		/** @type {Body} */
		const body = { X, held, count: n, near, share, side, up, cm, axis: [heads.Tail1 ?? heads.Hips, heads.Chest].map((h) => [h.x, h.y]), middle: (heads.WingUpperL.z + heads.WingUpperR.z) / 2 };
		return { body, bend };
	};

	/** what to add at rest so that the bones bring each point to `to` @param {{body: Body, bend: Float32Array}} posed @param {{to: Float32Array, on: Float32Array}} laid */
	const atRest = ({ body: { X }, bend }, { to, on }) => {
		const before = looks(rest, tris), after = soft(looks(to, tris), on, near, to, cm);
		const bendM = new THREE.Matrix3(), back = new THREE.Matrix3(), turn = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), own = new THREE.Vector3();
		let first = 0;
		return rig.parts.map((p, part) => {
			const look = p.geometry.attributes.normal;
			/** @type {number[]} */
			const moved = [], position = [], normal = [];
			for (let k = 0; k < sizes[part]; k++) {
				const j = first + k, w = id[j] * 3;
				v.set(to[w] - X[w], to[w + 1] - X[w + 1], to[w + 2] - X[w + 2]);
				const still = !(on[id[j]] > 0) || v.length() < 0.05 * cm;
				if (still && !look) continue;
				if (still) v.set(0, 0, 0);
				bendM.set(.../** @type {[number, number, number, number, number, number, number, number, number]} */ (/** @type {unknown} */ (bend.subarray(j * 9, j * 9 + 9))));
				if (Math.abs(bendM.determinant()) < 0.02) continue; // folded flat by its bones: nothing at rest lifts it there
				back.copy(bendM).invert();
				v.applyMatrix3(back);
				own.set(0, 0, 0);
				if (look) {
					// its look turns from the skin's at rest to the skin's as it lies now: bones that bend it do not get that right by themselves,
					// and light shows it as dents. Short where it turns right over, so each number stays within -1 .. 1
					own.fromBufferAttribute(look, k);
					turn.setFromUnitVectors(a.fromArray(before, w).normalize(), b.fromArray(after, w).normalize());
					a.copy(own).transformDirection(fit.frame).applyQuaternion(turn);
					// (a leg swings: what is right as it stands is wrong a moment later, so the further down the leg the more the bones have it)
					b.copy(own).applyMatrix3(bendM).normalize();
					a.lerp(b, ramp(share.L[id[j]] + share.T[id[j]], LEG_LIGHT[0], LEG_LIGHT[1]));
					if (still && a.angleTo(b) < 4 * DEG) continue;
					a.applyMatrix3(back).normalize();
					let s = 1;
					for (const c of /** @type {const} */ (['x', 'y', 'z'])) if (a[c] * own[c] < 0) s = min(s, (1 - Math.abs(own[c])) / max(1e-6, Math.abs(a[c])));
					own.subVectors(a.multiplyScalar(max(0.15, s)), own);
				}
				moved.push(k);
				position.push(v.x, v.y, v.z);
				normal.push(own.x, own.y, own.z);
			}
			first += sizes[part];
			return { moved: Uint32Array.from(moved), position: Float32Array.from(position), normal: Float32Array.from(normal) };
		});
	};

	const shut = pose(idle, 0);
	/** @type {Shape[]} */
	const out = [{ name: SHUT_SHAPE, parts: atRest(shut, layWings(shut.body)) }];
	const fine = out.filter((s) => s.parts.some((p) => p.moved.length) && s.parts.every((p) => p.position.every((q) => Math.abs(q) < fit.M.span / 2))); // (also false for NaN)
	return fine.length ? fine : null;
}

/**
 * The shapes written into the model's own .glb: only the points each one moves, as whole numbers (11 bytes each instead of 24 for every point).
 * @param {ArrayBuffer} glb @param {{name: string}[]} parts the rig's meshes, in the shape's order @param {Shape[]} shapes
 * @returns {ArrayBuffer}
 */
export function withShapes(glb, parts, shapes) {
	const view = new DataView(glb), jsonSize = view.getUint32(12, true);
	const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonSize)));
	const bin = new Uint8Array(glb, 28 + jsonSize, doc.buffers[0].byteLength);
	/** @type {{at: number, data: Uint8Array}[]} */
	const added = [];
	let size = (bin.length + 3) & ~3;
	const put = (/** @type {any} */ data) => {
		const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
		added.push({ at: size, data: bytes });
		doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
		size = (size + bytes.length + 3) & ~3;
		return doc.bufferViews.length - 1;
	};
	// whole numbers stand for -1 .. 1: a shape that moves further than that keeps plain numbers
	const small = shapes.every((s) => s.parts.every((p) => p.position.every((v) => Math.abs(v) <= 1)));
	parts.forEach((p, i) => {
		const mesh = doc.meshes[doc.nodes.find((/** @type {any} */ n) => n.name === p.name && n.mesh !== undefined)?.mesh],
			mine = shapes.filter((s) => s.parts[i].moved.length);
		if (!mine.length || mesh?.primitives.length !== 1) return;
		const prim = mesh.primitives[0], count = doc.accessors[prim.attributes.POSITION].count, wide = count > 65535;
		prim.targets = mine.map((shape) => {
			const { moved, position, normal } = shape.parts[i];
			const indices = { bufferView: put(wide ? moved : Uint16Array.from(moved)), componentType: wide ? 5125 : 5123 };
			const accessor = (/** @type {any} */ data, /** @type {number} */ componentType) => {
				const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
				for (let k = 0; k < data.length; k++) (lo[k % 3] = min(lo[k % 3], data[k])), (hi[k % 3] = max(hi[k % 3], data[k]));
				if (moved.length < count) for (let k = 0; k < 3; k++) (lo[k] = min(lo[k], 0)), (hi[k] = max(hi[k], 0));
				doc.accessors.push({ componentType, ...(componentType === 5126 ? {} : { normalized: true }), count, type: 'VEC3', min: lo, max: hi, sparse: { count: moved.length, indices, values: { bufferView: put(data) } } });
				return doc.accessors.length - 1;
			};
			const whole = (/** @type {any} */ Type, /** @type {Float32Array} */ data, /** @type {number} */ unit) => Type.from(data, (/** @type {number} */ v) => round(clamp(v, -1, 1) * unit));
			return { POSITION: small ? accessor(whole(Int16Array, position, 32767), 5122) : accessor(position, 5126), ...(prim.attributes.NORMAL === undefined ? {} : { NORMAL: accessor(whole(Int8Array, normal, 127), 5120) }) };
		});
		mesh.weights = mine.map(() => 0);
		mesh.extras = { ...mesh.extras, targetNames: mine.map((s) => s.name) };
	});
	if (!added.length) return glb;
	for (const key of ['extensionsUsed', 'extensionsRequired']) doc[key] = [...new Set([...(doc[key] ?? []), 'KHR_mesh_quantization'])];
	doc.buffers[0].byteLength = size;
	const text = new TextEncoder().encode(JSON.stringify(doc)), room = (text.length + 3) & ~3;
	const out = new Uint8Array(28 + room + size), head = new DataView(out.buffer);
	[0x46546c67, 2, out.length, room, 0x4e4f534a].forEach((v, i) => head.setUint32(i * 4, v, true));
	out.fill(32, 20, 20 + room);
	out.set(text, 20);
	head.setUint32(20 + room, size, true);
	head.setUint32(24 + room, 0x004e4942, true);
	out.set(bin, 28 + room);
	for (const a of added) out.set(a.data, 28 + room + a.at);
	return out.buffer;
}
