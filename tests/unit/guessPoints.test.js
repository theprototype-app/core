// @ts-nocheck
// "Add skeleton": the joints guessed from the shape alone, on made-up animals of tubes whose joints are known.
import { describe, expect, it } from 'vitest';
import { UNSURE, POINT_ORDER, guessPoints, landmarksOf } from '../../src/lib/rig/guessPoints.js';
import { boneListOf } from '../../src/lib/rig/bonesCore.js';

/** a closed tube from a to b, its radius from ra to rb */
function tube(a, b, ra, rb = ra, rings = 16, around = 14) {
	const d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), n = d.map((v) => v / l), t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
	const u0 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], ul = Math.hypot(...u0), u = u0.map((v) => v / ul), w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], P = [], I = [];
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) { const s = i / (rings - 1), q = (k / around) * Math.PI * 2, R = (ra + (rb - ra) * s) * Math.max(0.05, Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 8))); for (let e = 0; e < 3; e++) P.push(a[e] + d[e] * s + (u[e] * Math.cos(q) + w[e] * Math.sin(q)) * R); }
	for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) { const x = i * around + k, y = i * around + ((k + 1) % around); I.push(x, y, x + around, y, y + around, x + around); }
	return { positions: new Float32Array(P), index: new Uint32Array(I) };
}
const flip = (p) => [p[0], p[1], -p[2]];
/** x forward, standing on 0 */
const DOG = { nose: [0.95, 0.88, 0], skull: [0.68, 0.92, 0], earBase: [0.66, 1, 0.07], earTip: [0.65, 1.16, 0.09], neckBase: [0.42, 0.7, 0], shoulder: [0.36, 0.58, 0.1], elbow: [0.3, 0.42, 0.1], wrist: [0.32, 0.2, 0.1], frontPaw: [0.32, 0.05, 0.1], frontToe: [0.42, 0.025, 0.1], hip: [-0.36, 0.6, 0.1], knee: [-0.26, 0.42, 0.1], hock: [-0.42, 0.24, 0.1], hindPaw: [-0.38, 0.05, 0.1], hindToe: [-0.28, 0.025, 0.1] };
function dog({ ears = true, tail = true } = {}) {
	const D = DOG, legs = (m) => [['shoulder', 'elbow', 0.08, 0.05], ['elbow', 'wrist', 0.045, 0.03], ['wrist', 'frontPaw', 0.03, 0.03], ['frontPaw', 'frontToe', 0.035, 0.025], ['hip', 'knee', 0.1, 0.065], ['knee', 'hock', 0.06, 0.03], ['hock', 'hindPaw', 0.03, 0.03], ['hindPaw', 'hindToe', 0.035, 0.025], ...(ears ? [['earBase', 'earTip', 0.035, 0.012]] : [])].map(([a, b, r, q]) => tube(m(D[a]), m(D[b]), r, q));
	return [tube([-0.5, 0.62, 0], [0.5, 0.62, 0], 0.17), tube([0.4, 0.66, 0], [0.7, 0.92, 0], 0.13, 0.09), tube([0.6, 0.92, 0], [0.97, 0.88, 0], 0.12, 0.05), ...legs((p) => p), ...legs(flip), ...(tail ? [tube([-0.48, 0.7, 0], [-1, 0.5, 0], 0.045, 0.03)] : [])];
}
const LONG = Math.hypot(1.31, 0.28);
const off = (a, b) => Math.min(Math.hypot(...a.map((v, i) => v - b[i])), Math.hypot(...a.map((v, i) => v - flip(b)[i]))) / LONG;
const moveAll = (parts, f) => parts.map((p) => { const q = new Float32Array(p.positions.length); for (let i = 0; i < q.length; i += 3) q.set(f(p.positions.subarray(i, i + 3)), i); return { positions: q, index: p.index }; });

describe('the joints of a four-legged model, guessed', () => {
	const r = guessPoints(dog());
	it('finds every point near its place, and knows which it is not sure of', () => {
		expect(r.ok && r.missing).toEqual([]);
		expect(r.forward[0]).toBeCloseTo(1);
		const wrong = POINT_ORDER.filter((k) => off(r.points[k].at, DOG[k]) > 0.08 && r.points[k].sure >= UNSURE);
		expect(wrong).toEqual([]);
		for (const k of ['nose', 'earTip', 'frontPaw', 'frontToe', 'hock', 'hindPaw', 'hindToe']) { expect(off(r.points[k].at, DOG[k]), k).toBeLessThan(0.05); expect(r.points[k].sure, k).toBeGreaterThan(UNSURE); }
		for (const k of ['shoulder', 'hip']) expect(r.points[k].sure, k).toBeLessThan(UNSURE);
	});
	it('gives a tail from root to tip', () => {
		const t = Object.keys(r.points).filter((k) => k.startsWith('tail')).map((k) => r.points[k].at);
		expect(t.length).toBeGreaterThan(2);
		expect(t.every((p, i) => !i || p[0] < t[i - 1][0])).toBe(true);
		expect(off(t[t.length - 1], [-1, 0.5, 0])).toBeLessThan(0.05);
	});
	it('makes bones as it is', () => expect(boneListOf({ landmarks: landmarksOf(r.points) }).error).toBeUndefined());
	it('the same for a model that is turned, far from the zero, and a hundred times as large', () => {
		const c = Math.cos(0.65), s = Math.sin(0.65), f = (p) => [(p[0] * c + p[2] * s) * 100 + 400, p[1] * 100 + 50, (-p[0] * s + p[2] * c) * 100 - 900], q = guessPoints(moveAll(dog(), f));
		expect(q.ok).toBe(true);
		for (const k of ['nose', 'frontToe', 'hindToe', 'hock']) expect(Math.min(...[DOG[k], flip(DOG[k])].map((v) => Math.hypot(...f(v).map((x, i) => x - q.points[k].at[i])))) / 100 / LONG, k).toBeLessThan(0.06);
		const L = boneListOf({ landmarks: landmarksOf(q.points) }).bones, l = L.find((b) => b.name === 'FUpperL').head, t = L.find((b) => b.name === 'FUpperR').head;
		expect(Math.hypot(...l.map((v, i) => v - t[i])) / 100).toBeLessThan(0.35); // the two sides beside each other, not across the zero
	});
	it('without ears and tail it still answers, unsure there', () => {
		const q = guessPoints(dog({ ears: false, tail: false }));
		expect(q.ok && q.missing).toEqual([]);
		for (const k of ['earBase', 'earTip', 'skull', 'tail0', 'tail1']) expect(q.points[k].sure, k).toBeLessThan(UNSURE);
	});
	it('keeps what the person placed, takes an unsure neighbour along and leaves a sure one', () => {
		const at = r.points.shoulder.at.map((v, i) => v + [0.1, 0.05, 0][i]), q = guessPoints(dog(), { moved: { shoulder: at } });
		expect(q.points.shoulder).toEqual({ at, sure: 1, why: 'moved' });
		expect(q.points.elbow.at[0]).toBeGreaterThan(r.points.elbow.at[0] + 0.02);
		expect(q.points.frontToe.at).toEqual(r.points.frontToe.at);
	});
	it('the person may turn it round', () => expect(guessPoints(dog(), { forward: [-1, 0, 0] }).forward[0]).toBeCloseTo(-1));
	it('says plainly when there are no four legs, or nothing at all', () => {
		expect(guessPoints([tube([0, 0, 0], [0, 1, 0], 0.2)]).error).toMatch(/four legs/);
		expect(guessPoints([{ positions: new Float32Array(0), index: null }]).error).toMatch(/no surface/);
	});
	it('answers the same through the weights worker', async () => {
		const said = [];
		globalThis.self = globalThis.self ?? globalThis;
		const [post, on] = [self.postMessage, self.onmessage];
		try {
			self.postMessage = (m) => said.push(m);
			await import('../../src/lib/rig/weightsWorker.js');
			self.onmessage({ data: { op: 'guess', id: 7, parts: dog() } });
		} finally {
			self.postMessage = post;
			self.onmessage = on;
		}
		expect(said[0].id).toBe(7);
		expect(said[0].guess.points.nose).toEqual(r.points.nose);
	});
});

/** one open wing as a thin sheet: a fan about the wrist, its edge dipping between the finger tips */
const WING = { wingRoot: [0.2, 0.75, 0.1], wingWrist: [0.35, 1.3, 0.5], wingTip: [-0.6, 1.6, 1.3], f1: [-0.9, 1.1, 1.1], f2: [-0.75, 0.8, 0.7] };
function wing(m) {
	const W = WING, w = W.wingWrist, dip = (a, b) => a.map((v, k) => w[k] + ((v + b[k]) / 2 - w[k]) * 0.7), edge = [W.wingTip, dip(W.wingTip, W.f1), W.f1, dip(W.f1, W.f2), W.f2, dip(W.f2, W.wingRoot), W.wingRoot], P = [], N = 10;
	for (let e = 0; e + 1 < edge.length; e++) for (let i = 0; i < N; i++) for (let j = 0; i + j < N; j++) for (const [u, v] of [[i, j], [i + 1, j], [i, j + 1]]) P.push(...m(w.map((x, k) => x + ((edge[e][k] - x) * u + (edge[e + 1][k] - x) * v) / N)));
	return { positions: new Float32Array(P), index: null };
}
const winged = () => [...dog(), wing((p) => p), wing(flip)];

describe('wings held open, guessed with the body', () => {
	const r = guessPoints(winged()), plain = guessPoints(dog());
	it('finds the tip, the wrist and the finger tips on the wing', () => {
		expect(r.ok).toBe(true);
		for (const [k, at] of [['wingTip', WING.wingTip], ['wingWrist', WING.wingWrist], ['wingFinger1', WING.f1], ['wingFinger2', WING.f2]]) expect(off(r.points[k].at, at), k).toBeLessThan(0.03);
		expect(r.points.wingFinger3).toBeUndefined();
		expect(off(r.points.wingRoot.at, WING.wingRoot)).toBeLessThan(0.2);
		for (const k of ['wingRoot', 'wingElbow']) expect(r.points[k].sure, k).toBeLessThan(UNSURE);
		expect(r.points.wingTip.sure).toBeGreaterThan(UNSURE);
	});
	it('reads the body as if it had no wings', () => {
		for (const k of POINT_ORDER) expect(off(r.points[k].at, plain.points[k].at), k).toBeLessThan(0.03);
		expect(Object.keys(r.points).filter((k) => k.startsWith('tail'))).toEqual(Object.keys(plain.points).filter((k) => k.startsWith('tail')));
	});
	it('makes bones as it is, wings and fingers too', () => {
		const L = landmarksOf(r.points), made = boneListOf({ landmarks: L });
		expect(L.wingFingers).toHaveLength(2);
		expect(L.wingFinger1).toBeUndefined();
		expect(made.error).toBeUndefined();
		expect(made.bones.map((b) => b.name)).toEqual(expect.arrayContaining(['WingUpperL', 'WingHandR', 'WingFinger2L']));
	});
	it('keeps a wing point the person placed', () => {
		const at = [0.1, 1.1, 0.3], again = guessPoints(winged(), { moved: { wingElbow: at } });
		expect(again.points.wingElbow).toEqual({ at, sure: 1, why: 'moved' });
	});
	it('a model without wings gets no wing points, and horns are not wings', () => {
		expect(Object.keys(plain.points).some((k) => k.startsWith('wing'))).toBe(false);
		const horn = (m) => tube(m([0.68, 0.95, 0.05]), m([0.8, 1.3, 0.9]), 0.04, 0.015, 30, 14), horned = guessPoints([...dog(), horn((p) => p), horn(flip)]);
		expect(horned.ok).toBe(true);
		expect(Object.keys(horned.points).some((k) => k.startsWith('wing'))).toBe(false);
	});
});

describe('horns swept back over a long neck', () => {
	it('the head is measured from the nose, not from the foot of the horns; a short neck keeps its points', () => {
		const D = DOG, up = [0.62, 0.9, 0], far = [1.15, 1.5, 0], nose = [1.55, 1.45, 0];
		const body = dog({ ears: false }).filter((_, i) => i !== 1 && i !== 2), horn = (z) => tube([0.98, 1.4, z], [0.75, 1.85, z * 2], 0.035, 0.015);
		const r = guessPoints([...body, tube([0.4, 0.66, 0], up, 0.13, 0.11), tube(up, far, 0.11, 0.09), tube(far, nose, 0.09, 0.05), horn(0.07), horn(-0.07)]);
		expect(r.ok).toBe(true);
		const { skull, nose: n, earBase, neckBase } = r.points;
		expect(n.at[0] - skull.at[0]).toBeLessThan(D.shoulder[1] * 0.85);
		expect(skull.at[0]).toBeGreaterThan(neckBase.at[0] + 0.3);
		expect(earBase.at[0]).toBeLessThan(skull.at[0]);
	});
});
