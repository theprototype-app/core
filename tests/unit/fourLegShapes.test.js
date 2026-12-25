// @ts-nocheck
// Four-leg landmarks on animals that are not built like a dog: ears out to the side, legs out to the side, a head far
// above the body. Made-up bodies: one closed tube per part, laid along the points.
import { describe, expect, it } from 'vitest';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { boneListOf, mouthOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';

/** a closed tube from a to b, points on the caps too */
function tube(a, b, r, rings = 17, around = 14) {
	const d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), n = d.map((v) => v / l), t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
	const u0 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], ul = Math.hypot(...u0), u = u0.map((v) => v / ul), w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
	const P = [], I = [];
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) {
		const s = i / (rings - 1), q = (k / around) * Math.PI * 2, R = r * Math.max(0.05, Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 8)));
		for (let e = 0; e < 3; e++) P.push(a[e] + d[e] * s + (u[e] * Math.cos(q) + w[e] * Math.sin(q)) * R);
	}
	for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) { const x = i * around + k, y = i * around + ((k + 1) % around); I.push(x, y, x + around, y, y + around, x + around); }
	return { index: new Uint32Array(I), attributes: { position: { array: new Float32Array(P), size: 3 } } };
}
/** the whole way of a call with landmarks */
function rig(p, parts) {
	const list = boneListOf({ landmarks: p });
	if (list.error) return list;
	const norm = normalizeBones(list.bones);
	if (norm.error) return norm;
	const m = list.mouth ? mouthOf({ ...list.mouth }, norm.bones) : { bones: norm.bones };
	const bones = (m.bones ?? norm.bones).map((b) => ({ ...b, ...(list.extra?.[b.name] ?? {}) }));
	return { bones, parts: bodyJob({ parts, bones }).parts };
}
/** the largest share the named bones have anywhere on one part */
const most = (r, part, names) => {
	const on = new Set(r.bones.map((b, i) => (names.test(b.name) ? i : -1))), s = r.parts[part];
	let top = 0;
	for (let v = 0; v < s.skinWeight.length / 4; v++) top = Math.max(top, [0, 1, 2, 3].reduce((x, e) => x + (on.has(s.skinIndex[v * 4 + e]) ? s.skinWeight[v * 4 + e] : 0), 0));
	return top;
};

// a tall animal, wide in the body, x forward: the head stands high in front, the ears point out to the side and a little back
const TALL = {
	nose: [1.9, 4.24, 0], skull: [1.46, 4.48, 0], jaw: [1.5, 4.38, 0], jawTip: [1.86, 4.16, 0], mouth: [1.66, 4.3, 0], lip: [1.88, 4.2, 0], earBase: [1.42, 4.55, 0.1], earTip: [1.36, 4.6, 0.29], neckBase: [0.46, 2.62, 0],
	shoulder: [0.5, 2.1, 0.19], elbow: [0.3, 1.76, 0.2], wrist: [0.33, 0.92, 0.19], frontPaw: [0.33, 0.22, 0.19], frontToe: [0.42, 0.06, 0.19],
	hip: [-0.62, 2.02, 0.17], knee: [-0.42, 1.62, 0.2], hock: [-0.66, 0.92, 0.19], hindPaw: [-0.6, 0.22, 0.19], hindToe: [-0.51, 0.06, 0.19], tail: [[-0.82, 2.1, 0], [-0.93, 1.85, 0], [-0.97, 1.55, 0]]
};
const tallBody = [tube([-0.85, 2.25, 0], [0.75, 2.35, 0], 0.4, 33, 24), tube([0.46, 2.62, 0], [1.46, 4.48, 0], 0.14, 25), tube([1.4, 4.5, 0], [1.9, 4.24, 0], 0.11), tube([1.42, 4.55, 0.08], [1.36, 4.6, 0.3], 0.04), tube([1.42, 4.55, -0.08], [1.36, 4.6, -0.3], 0.04), tube([0.45, 2.3, 0.19], [0.33, 0.1, 0.19], 0.08, 25), tube([-0.55, 2.2, 0.19], [-0.6, 0.1, 0.19], 0.08, 25), tube([0.45, 2.3, -0.19], [0.33, 0.1, -0.19], 0.08, 25), tube([-0.55, 2.2, -0.19], [-0.6, 0.1, -0.19], 0.08, 25)];

describe('four legs from points: animals not built like a dog', () => {
	it('an ear that points to the side moves the ear and nothing of the body', () => {
		const r = rig(TALL, tallBody);
		expect(r.error).toBeUndefined();
		expect(most(r, 3, /^EarR$/)).toBeGreaterThan(0.9);
		expect(most(r, 4, /^EarL$/)).toBeGreaterThan(0.9);
		expect(most(r, 0, /^Ear/)).toBeLessThan(0.01);
		expect(most(r, 5, /^Ear/)).toBeLessThan(0.01);
	});
	it('the jaw of a head that hangs over the chest moves the chin and nothing of chest or legs', () => {
		const r = rig(TALL, tallBody);
		expect(most(r, 2, /^Jaw$/)).toBeGreaterThan(0.9);
		expect(most(r, 0, /^Jaw$/)).toBeLessThan(0.01);
		expect(most(r, 5, /^Jaw$/)).toBeLessThan(0.01);
	});

	// a lizard: the elbow is out to the side and higher than the shoulder
	const LOW = {
		nose: [0.54, 0.122, 0], skull: [0.4, 0.138, 0], earBase: [0.39, 0.16, 0.02], earTip: [0.38, 0.18, 0.025], neckBase: [0.24, 0.12, 0],
		shoulder: [0.2, 0.11, 0.06], elbow: [0.155, 0.125, 0.165], wrist: [0.205, 0.035, 0.19], frontPaw: [0.235, 0.022, 0.198], frontToe: [0.295, 0.017, 0.208],
		hip: [-0.17, 0.1, 0.052], knee: [-0.105, 0.12, 0.175], hock: [-0.205, 0.036, 0.195], hindPaw: [-0.175, 0.022, 0.205], hindToe: [-0.105, 0.017, 0.215], tail: [[-0.22, 0.108, 0], [-0.6, 0.07, 0], [-1, 0.04, 0]]
	};
	it('the skin over a shoulder blade goes with that leg (bladeSkin.js, through the whole way)', () => {
		const r = rig(TALL, tallBody), s = r.parts[0], P = tallBody[0].attributes.position.array, leg = { L: r.bones.findIndex((b) => b.name === 'FUpperL'), R: r.bones.findIndex((b) => b.name === 'FUpperR') };
		/** of the skin on one side, half way up from the joint to the back @param {number} side @param {number} bone */
		const share = (side, bone) => { let sum = 0, n = 0; for (let v = 0; v < P.length / 3; v++) { if (Math.abs(P[v * 3] - 0.47) > 0.12 || P[v * 3 + 1] < 2.3 || P[v * 3 + 1] > 2.55 || P[v * 3 + 2] * side < 0.15) continue; n++; for (let e = 0; e < 4; e++) if (s.skinIndex[v * 4 + e] === bone) sum += s.skinWeight[v * 4 + e]; } return sum / n; };
		const left = r.bones[leg.L].head[2] > 0 ? 1 : -1;
		expect(share(left, leg.L)).toBeGreaterThan(0.3);
		expect(share(-left, leg.R)).toBeGreaterThan(0.3);
		expect(share(left, leg.R)).toBeLessThan(0.02);
	});

	it('legs that stand out to the side make a skeleton, and each leg has its own skin', () => {
		const r = rig(LOW, [tube([-0.25, 0.11, 0], [0.42, 0.125, 0], 0.06, 33, 20), tube([0.2, 0.11, 0.03], [0.155, 0.125, 0.18], 0.02), tube([0.155, 0.13, 0.165], [0.205, 0.02, 0.19], 0.017), tube([-0.17, 0.1, 0.03], [-0.105, 0.12, 0.19], 0.022), tube([-0.105, 0.125, 0.175], [-0.205, 0.02, 0.195], 0.017), tube([-0.205, 0.036, 0.195], [-0.175, 0.01, 0.205], 0.014), tube([0.205, 0.04, 0.19], [0.235, 0.015, 0.198], 0.014), tube([-0.205, 0.036, -0.195], [-0.175, 0.01, -0.205], 0.014), tube([0.205, 0.04, -0.19], [0.235, 0.015, -0.198], 0.014)]);
		expect(r.error).toBeUndefined();
		expect(most(r, 1, /^FUpperR$/)).toBeGreaterThan(0.8);
		expect(most(r, 2, /^FLowerR$/)).toBeGreaterThan(0.8);
		expect(most(r, 3, /^HUpperR$/)).toBeGreaterThan(0.8);
		for (const b of r.bones) for (const l of b.limits ?? []) expect(l.soft).toBeGreaterThan(0);
	});
	it('two points of a leg in one place: the answer names them', () => {
		expect(rig({ ...LOW, elbow: LOW.shoulder }, []).error).toBe('landmarks: shoulder and elbow are the same point, move one of them');
	});

	describe('a model that cannot walk is refused, with a reason a person can use', () => {
		// a small dog: four legs, forward x
		const DOG = { nose: [0.48, 0.49, 0], skull: [0.32, 0.49, 0], earBase: [0.318, 0.541, 0.031], earTip: [0.308, 0.626, 0.053], neckBase: [0.185, 0.372, 0], shoulder: [0.15, 0.325, 0.05], elbow: [0.118, 0.228, 0.05], wrist: [0.137, 0.118, 0.05], frontPaw: [0.137, 0.03, 0.05], frontToe: [0.18, 0.012, 0.05], hip: [-0.18, 0.338, 0.05], knee: [-0.128, 0.246, 0.05], hock: [-0.226, 0.136, 0.05], hindPaw: [-0.2, 0.03, 0.05], hindToe: [-0.155, 0.012, 0.05], tail: [[-0.24, 0.36, 0], [-0.32, 0.3, 0], [-0.36, 0.22, 0]] };
		const body = tube([-0.26, 0.35, 0], [0.45, 0.42, 0], 0.09), side = (p, s) => [p[0], p[1], p[2] * s];
		const leg = (a, b, c, s) => [tube(side(DOG[a], s), side(DOG[b], s), 0.022), tube(side(DOG[b], s), side(DOG[c], s), 0.018)];
		const legs = [1, -1].flatMap((s) => [...leg('elbow', 'wrist', 'frontPaw', s), ...leg('knee', 'hock', 'hindPaw', s)]);
		const why = (parts) => { try { return rig(DOG, parts).error ?? ''; } catch (e) { return e.message; } };
		it('four free legs pass, also with the skin turned inside out, lying double, or open below', () => {
			expect(why([body, ...legs])).toBe('');
			const flip = (t) => ({ ...t, index: t.index.map((_, i, a) => a[i - (i % 3) + [0, 2, 1][i % 3]]) });
			expect(why([body, ...legs].map(flip))).toBe('');
			expect(why([body, ...legs, ...legs.map(flip)])).toBe('');
			expect(why([body, ...legs.map((t) => ({ ...t, index: t.index.slice(0, Math.floor(t.index.length / 6) * 3) }))])).toBe('');
		});
		it('a statue on its block: the legs are named, and what to do', () => {
			const block = tube([-0.4, 0.09, 0], [0.4, 0.09, 0], 0.13);
			expect(why([body, block])).toBe('Four-leg points do not fit this model: its front and hind legs are one solid block, with no air between left and right, so they cannot step. Shape it with its legs apart first. Or give your own bones for the parts that can move.');
		});
		it('a leg that is not there is named', () => {
			expect(why([body, ...legs.slice(0, 4), ...legs.slice(6)])).toMatch(/there is no left front leg where wrist, hock and paws were given/);
		});
		it('own bones are never checked for legs', () => {
			const n = normalizeBones([{ name: 'a', head: [-0.26, 0.35, 0], tail: [0.1, 0.4, 0] }, { name: 'b', parent: 'a', head: [0.1, 0.4, 0], tail: [0.45, 0.42, 0] }]);
			expect(bodyJob({ parts: [body], bones: n.bones }).parts).toHaveLength(1);
		});
	});
});
