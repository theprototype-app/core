// A BIRD'S CORRECTED SHAPES (LAZY: only when a bird gets its bones). Three stiff plates turned by bones cannot lie on a
// round body: they stand off it, cross and tear. So the skin gets a shape for the wing as it lies shut, an ordinary shape key
// (morph target) stored at rest, and one per leg for the thigh swung forward. The bird's clips carry their strength as tracks, so the file, the
// mixer, a save and a second person treat them like any other shape: nothing new runs per picture.
//
// How they are worked out: the body is unrolled about its long axis, a point = (x along it, angle from the back, radius). The wing
// keeps x and angle and gets its HEIGHT from the body's own smooth surface, in thin layers: hand, forearm, upper arm.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { HALF_OF } from './halfMark.js';
import { fitBird, birdClipsFor, HIP_SHAPES, SHUT_SHAPE } from '../tpanim/birdClips.js';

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
const LAYER = { base: 0.35, step: 0.22, left: 0.18, under: -1.3 };
/** how far up the inner edge of each part goes under the back's feathers: [share of the shut wing from its tip, degrees from the back] */
const INNER = {
	F: [[0, 90], [0.3, 30], [0.6, 20], [0.8, 14], [0.9, 24], [0.99, 60]],
	H: [[0, 2], [0.1, -8], [0.5, -8], [0.7, 30], [0.9, 60]]
};
/** and how low its lower edge may hang, the same way: joints a little off lay the arm inside the body, where the angles run away */
const LOWEST = [[0, 60], [0.3, 78], [0.5, 92], [0.65, 98], [0.9, 103], [1, 102]];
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
		const [px, t, R] = flat(held, i), // (stray weight of a wing or a leg pulls no dent into it)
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
 *   held = where a point would be if only the body's bones held it (a point with none of them: X), share = weight per kind of bone, side = -1 on the left wing's bones .. 1 on the right one's, up > 0 = the top side at rest
 */

/** the thigh swung forward: the flank lies smooth over it and the bare knee stays under the feathers, as in a real bird @param {Body} b @param {number} s -1 left, 1 right */
function layHip(b, s) {
	const { count: n, share: { T, L }, cm } = b;
	const { x, angle, r, surface, put } = unroll(b, (i) => T[i] + L[i] + b.share.U[i] + b.share.F[i] + b.share.H[i] > 0.1 || b.share.N[i] > 0.6, 200);
	const on = new Float32Array(n), R = r.slice(), px = x.slice(), t = angle.slice(), to = b.X.slice();
	const skin = (/** @type {number} */ i) => surface(x[i], angle[i]);
	// where the skin turns inward along the thigh there is a pit: its rim is drawn together at its middle, so it shuts
	const rim = (/** @type {number} */ i) => ramp(T[i] + L[i], 0.1, 0.38) * (1 - ramp(r[i] - skin(i), 1.5 * cm, 3.5 * cm));
	let mx = 0, mt = 0, m = 0;
	for (let i = 0; i < n; i++) {
		if (!(T[i] + L[i] > 0.01) || s * angle[i] < 0.2) continue;
		on[i] = 1;
		if (T[i] + L[i] > 0.75) continue;
		const w = rim(i);
		mx += w * x[i];
		mt += w * angle[i];
		m += w;
	}
	if (!(m > 0)) return { to, on };
	for (let i = 0; i < n; i++) {
		if (!on[i]) continue;
		const leg = T[i] + L[i], body = skin(i), free = ramp(r[i] - body, 1.5 * cm, 3.5 * cm), bare = ramp(leg, 0.2, 0.4), pull = 0.97 * rim(i) * (1 - ramp(leg, 0.8, 0.95));
		px[i] = mix(x[i], mx / m, pull);
		t[i] = mix(angle[i], mt / m, pull);
		// skin of the flank comes up to the surface, a little under it where the wing lies; the leg itself goes under it, up to where it leaves the body
		const flank = surface(px[i], t[i]) - 1.1 * cm * (1 - ramp(s * t[i], 104 * DEG, 126 * DEG));
		R[i] = mix(max(min(r[i], flank + 0.2 * cm), flank), mix(min(r[i], flank - 1.2 * cm), r[i], free), bare);
	}
	for (const V of [R, px, t]) relax(V, 4, on, b.near);
	for (let i = 0; i < n; i++) if (on[i]) put(to, i, px[i], t[i], R[i], ramp(T[i] + L[i], 0.01, 0.2), b.X);
	return { to, on };
}

/** the points of a shut wing laid on the body @param {Body} b */
function layWings(b) {
	const { X, count: n, near, share, side, up, cm } = b;
	const { U, F, H, L, N } = share;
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
					lies = min(O, line(LOWEST, along(i)) * DEG);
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
			over = v - line(LOWEST, along(i)) * DEG;
		if (over > 0) turn[i] -= s * over * 0.9 * smooth(wing[i] / 0.5);
	}
	// (counted from the wing's own side, or the smoothing would average 99 and -261 degrees)
	const T = angle.map((v, i) => (wing[i] > 0 && side[i] ? Math.sign(side[i]) * fromBack(Math.sign(side[i]), i) : v) + turn[i]),
		X2 = x.slice(),
		h = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const w = wing[i];
		if (!(w > 0)) continue;
		const u = along(i);
		const over = (LAYER.base + (LAYER.step * (F[i] + 2 * U[i])) / w + (side[i] < 0 ? LAYER.left : 0)) * smooth(w / 0.7);
		h[i] = up[i] > 0 ? over : LAYER.under * smooth(w / 0.2); // the under side is never seen on a shut wing: below the skin
		h[i] -= 3 * smooth(H[i] / 0.7) * ramp(u, 0.38, 0.5) * (1 - ramp(u, 0.66, 0.8)); // nor the part of the hand under the forearm
		h[i] -= 0.7 * ramp(x[i], x1 - 2 * cm, x1 - 0.4 * cm) * smooth(w / 0.5); // the breast lies a little over the front edge
		h[i] *= cm;
		X2[i] -= 3 * cm * smooth(H[i] / 0.8) * (1 - ramp(u, 0, 0.42)); // the tips reach further along the tail
	}
	relax(T, 24, wing, near);
	relax(X2, 14, wing, near);
	relax(h, 6, wing, near);
	const to = X.slice();
	for (let i = 0; i < n; i++) {
		if (wing[i] > 0.01) put(to, i, X2[i], T[i], surface(X2[i], T[i]) + h[i], ramp(wing[i], 0.15, 0.4) * smooth((2 * Math.abs(side[i])) / wing[i]), b.held); // (what is more body than wing goes where the body alone holds it)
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

/** @typedef {{name: string, parts: {moved: Uint32Array, position: Float32Array, normal: Float32Array}[]}} Shape moved = the points it moves, three numbers each */

/**
 * The shapes for a built rig (bonesRig.js buildRig): what to add to the skin AT REST so that the bones lay it right: the shut
 * wings, and each thigh swung forward. null = not a bird, or a body they do not fit. The rig stands at rest again afterwards.
 * @param {{parts: any[], skeleton: any}} rig @returns {Shape[] | null}
 */
export function birdShapes(rig) {
	const all = rig.skeleton.bones,
		bones = all.filter((/** @type {any} */ b) => !b.userData[HALF_OF]);
	const rows = bones.map((/** @type {any} */ b) => ({ name: b.name, parent: bones.indexOf(b.parent), t: b.position.toArray(), q: b.quaternion.toArray(), s: b.scale.toArray() }));
	const fit = fitBird(rows);
	if ('error' in fit || rig.parts.some((p) => p.morphTargetInfluences?.length)) return null; // (a model's own shapes keep their places)
	const [idle, run] = birdClipsFor(fit, 1, ['Idle', 'Run']).clips;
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
				const m = turned[skinIndex[e]].elements, body = !'UFHTL'.includes(kinds[skinIndex[e]]);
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
		const before = looks(X, tris), after = looks(to, tris);
		const bendM = new THREE.Matrix3(), back = new THREE.Matrix3(), turn = new THREE.Quaternion(), a = new THREE.Vector3(), b = new THREE.Vector3(), own = new THREE.Vector3();
		let first = 0;
		return rig.parts.map((p, part) => {
			const look = p.geometry.attributes.normal;
			/** @type {number[]} */
			const moved = [], position = [], normal = [];
			for (let k = 0; k < sizes[part]; k++) {
				const j = first + k, w = id[j] * 3;
				v.set(to[w] - X[w], to[w + 1] - X[w + 1], to[w + 2] - X[w + 2]);
				if (!(on[id[j]] > 0) || v.length() < 0.05 * cm) continue;
				bendM.set(.../** @type {[number, number, number, number, number, number, number, number, number]} */ (/** @type {unknown} */ (bend.subarray(j * 9, j * 9 + 9))));
				if (Math.abs(bendM.determinant()) < 0.02) continue; // folded flat by its bones: nothing at rest lifts it there
				back.copy(bendM).invert();
				v.applyMatrix3(back);
				own.set(0, 0, 0);
				if (look) {
					// its look turns as the skin around it does; short where it turns right over, so each number stays within -1 .. 1
					own.fromBufferAttribute(look, k);
					turn.setFromUnitVectors(a.fromArray(before, w).normalize(), b.fromArray(after, w).normalize());
					a.copy(own).applyMatrix3(bendM).applyQuaternion(turn).applyMatrix3(back).normalize();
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
	HIP_SHAPES.forEach((name, k) => {
		const most = /** @type {any} */ (run.shapes.find((/** @type {any} */ s) => s.name === name)).values, i = most.findIndex((/** @type {number} */ v) => v > 0.99); // where the thigh has just come far enough
		if (i < 0) return;
		const posed = pose(run, i);
		out.push({ name, parts: atRest(posed, layHip(posed.body, k ? 1 : -1)) });
	});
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
