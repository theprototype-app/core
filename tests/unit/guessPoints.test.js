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
