// @ts-nocheck
// An ear moves alone: its bone holds the ear and a short strip round its foot, never the brow, the crown or the other ear.
// Made-up heads: one closed skin, a ball with two ears drawn out of it, on the bones of a cat.
import { describe, expect, it } from 'vitest';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { boneListOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';

const C = [0.24, 0.4, 0], R = 0.05;
const unit = (v) => v.map((x) => x / Math.hypot(...v));
const EAR = unit([0, 0.9, 0.7]);
/** a point of the ball in this direction */
const on = (d, r = R) => unit(d).map((x, k) => C[k] + x * r);
/** landmarks with an ear this long @param {number} long */
const cat = (long) => ({
	nose: [0.309, 0.381, 0], skull: [0.205, 0.402, 0], earBase: on(EAR, R * 0.9), earTip: on(EAR, R + long), neckBase: [0.135, 0.318, 0],
	shoulder: [0.15, 0.262, 0.05], elbow: [0.116, 0.165, 0.05], wrist: [0.133, 0.066, 0.045], frontPaw: [0.143, 0.022, 0.046], frontToe: [0.1635, 0.01, 0.046],
	hip: [-0.138, 0.262, 0.046], knee: [-0.082, 0.172, 0.056], hock: [-0.16, 0.098, 0.048], hindPaw: [-0.142, 0.022, 0.05], hindToe: [-0.1235, 0.01, 0.05], tail: [[-0.172, 0.312, 0], [-0.203, 0.25, 0], [-0.214, 0.215, 0]]
});
/** a ball, with `bump(direction)` added to its radius */
function ball(c, bump, rows = 72, round = 96) {
	const P = [], I = [];
	for (let i = 0; i <= rows; i++) for (let k = 0; k < round; k++) {
		const a = (Math.PI * i) / rows, b = (2 * Math.PI * k) / round, d = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)], r = bump(d);
		P.push(...d.map((x, e) => c[e] + x * r));
	}
	for (let i = 0; i < rows; i++) for (let k = 0; k < round; k++) { const x = i * round + k, y = i * round + ((k + 1) % round); I.push(x, y, x + round, y, y + round, x + round); }
	return { index: new Uint32Array(I), attributes: { position: { array: new Float32Array(P), size: 3 } } };
}
/** the head with its ears in one skin */
const head = (long) => ball(C, (d) => { const a = Math.acos(Math.min(1, d[0] * EAR[0] + d[1] * EAR[1] + Math.abs(d[2]) * EAR[2])); return R + long * Math.max(0, 1 - a / 0.3) ** 0.8; });

function rig(p, parts) {
	// (a head without a body: the bones of the legs would ask for legs)
	const list = boneListOf({ landmarks: p }), { bones } = normalizeBones(list.bones.filter((b) => /^(Root|Hips|Spine|Chest|Neck2?|Head|Ear[LR])$/.test(b.name))), job = bodyJob({ parts, bones: bones.map((b) => ({ ...b, ...(list.extra?.[b.name] ?? {}) })) });
	/** the share of a bone at the point of a part nearest to `at` */
	return (name, at, part = 0) => {
		const P = job.parts[part].attributes.position.array, j = bones.findIndex((b) => b.name === name);
		let v = 0, d = Infinity, w = 0;
		for (let i = 0; i < P.length / 3; i++) { const e = Math.hypot(...at.map((x, k) => x - P[i * 3 + k])); if (e < d) { d = e; v = i; } }
		for (let e = 0; e < 4; e++) if (job.parts[part].skinIndex[v * 4 + e] === j) w += job.parts[part].skinWeight[v * 4 + e];
		return w;
	};
}
const SKULL = { brow: [0.75, 0.55, -0.35], forehead: [0.75, 0.66, 0], crown: [0, 1, 0], temple: [0.7, 0.25, -0.7], 'other side': [0.5, 0.7, 0.3] };

describe('an ear moves alone', () => {
	for (const [what, long] of [['a cat', 0.05], ['a hare, ears longer than its head', 0.13]]) it(what + ': the ear bone holds the ear and nothing of brow, crown and temple', () => {
		const w = rig(cat(long), [head(long)]), dir = [EAR[0], EAR[1], -EAR[2]];
		expect(w('EarL', on(dir, R + long))).toBeGreaterThan(0.99);
		expect(w('EarL', on(dir, R + long * 0.75))).toBeGreaterThan(0.9);
		for (const [name, d] of Object.entries(SKULL)) { expect(w('EarL', on(d)), name).toBeLessThan(0.005); expect(w('Head', on(d)), name).toBeGreaterThan(0.99); }
		expect(w('EarL', on(EAR, R + long)), 'the other ear').toBe(0);
	});
	it('an ear made apart, pushed into the skull, moves whole', () => {
		const p = cat(0.05), ear = (s) => { const at = [0.235, 0.452, s * 0.04]; const b = ball([0, 0, 0], () => 1, 20, 24), P = b.attributes.position.array; for (let i = 0; i < P.length; i += 3) { P[i] = at[0] + P[i] * 0.006; P[i + 2] = at[2] + P[i + 2] * 0.014 + P[i + 1] * s * 0.013; P[i + 1] = at[1] + P[i + 1] * 0.028; } return b; };
		const w = rig(p, [ball(C, () => R), ear(1), ear(-1)]);
		expect(w('EarL', [0.235, 0.48, -0.053], 2)).toBeGreaterThan(0.95);
		expect(w('EarL', [0.235, 0.48, 0.053], 1)).toBe(0);
		for (const [name, d] of Object.entries(SKULL)) expect(w('EarL', on(d)), name).toBeLessThan(0.005);
	});
});
