// @ts-nocheck
// "Add skeleton" on a bird: the joints guessed from the shape alone, on a made-up bird of tubes and flat sheets whose joints are known.
import { describe, expect, it } from 'vitest';
import { BIRD_ORDER, NO_WINGS, guessBirdPoints, guessBody } from '../../src/lib/rig/guessBird.js';
import { UNSURE, landmarksOf } from '../../src/lib/rig/guessPoints.js';
import { boneListOf } from '../../src/lib/rig/bonesCore.js';

/** a closed tube from a to b, its radius from ra to rb */
function tube(a, b, ra, rb = ra, rings = 14, around = 12) {
	const d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), n = d.map((v) => v / l), t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
	const u0 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], ul = Math.hypot(...u0), u = u0.map((v) => v / ul), w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]], P = [], I = [];
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) { const s = i / (rings - 1), q = (k / around) * Math.PI * 2, R = (ra + (rb - ra) * s) * Math.max(0.05, Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 8))); for (let e = 0; e < 3; e++) P.push(a[e] + d[e] * s + (u[e] * Math.cos(q) + w[e] * Math.sin(q)) * R); }
	for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) { const x = i * around + k, y = i * around + ((k + 1) % around); I.push(x, y, x + around, y, y + around, x + around); }
	return { positions: new Float32Array(P), index: new Uint32Array(I) };
}
/** a thin flat sheet between a front edge and a back edge (feathers) */
function sheet(lead, trail, thick = 0.008) {
	const P = [], I = [];
	for (const dy of [thick / 2, -thick / 2]) for (let i = 0; i < lead.length; i++) P.push(lead[i][0], lead[i][1] + dy, lead[i][2], trail[i][0], trail[i][1] + dy, trail[i][2]);
	for (let l = 0; l < 2; l++) for (let i = 0; i + 1 < lead.length; i++) { const a = l * lead.length * 2 + i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
	return { positions: new Float32Array(P), index: new Uint32Array(I) };
}
const flip = (p) => [p[0], p[1], -p[2]];
/** x forward, standing on 0 */
const B = { nose: [0.32, 0.35, 0], skull: [0.2, 0.36, 0], neckBase: [0.1, 0.28, 0], wingShoulder: [0.06, 0.3, 0.06], wingWrist: [0.14, 0.3, 0.38], wingTip: [0, 0.3, 0.7], hip: [-0.03, 0.24, 0.04], knee: [0.02, 0.19, 0.04], hock: [-0.035, 0.11, 0.04], hindPaw: [0, 0.02, 0.04], hindToe: [0.06, 0.01, 0.04], tail0: [-0.15, 0.25, 0], tailEnd: [-0.38, 0.22, 0] };
function bird({ wings = true, web = false } = {}) {
	const side = (m) => [
		tube(m(B.hip), m(B.knee), 0.04, 0.03), tube(m(B.knee), m(B.hock), 0.028, 0.012), tube(m(B.hock), m(B.hindPaw), 0.011, 0.011), tube(m([-0.012, 0.012, 0.04]), m([0.065, 0.01, 0.04]), 0.011, 0.008),
		...(web ? [sheet([[-0.012, 0.008, 0.002], [0.07, 0.008, 0.002]].map(m), [[-0.012, 0.008, 0.08], [0.07, 0.008, 0.08]].map(m), 0.006)] : []),
		...(wings ? [sheet([[0.08, 0.3, 0.05], [0.11, 0.3, 0.2], B.wingWrist, [0.09, 0.3, 0.55], B.wingTip].map(m), [[-0.1, 0.3, 0.05], [-0.09, 0.3, 0.2], [-0.07, 0.3, 0.38], [-0.05, 0.3, 0.55], [-0.03, 0.3, 0.7]].map(m))] : [])
	];
	return [tube([-0.16, 0.25, 0], [0.13, 0.27, 0], 0.085), tube([0.09, 0.28, 0], [0.2, 0.36, 0], 0.035, 0.03), tube([0.17, 0.36, 0], [0.26, 0.36, 0], 0.05), tube([0.24, 0.36, 0], B.nose, 0.016, 0.005), sheet([[-0.14, 0.25, 0.03], B.tailEnd.map((v, i) => (i === 2 ? 0.06 : v))], [[-0.14, 0.25, -0.03], B.tailEnd.map((v, i) => (i === 2 ? -0.06 : v))]), ...side((p) => p), ...side(flip)];
}
const LONG = Math.hypot(0.47, 0.1);
const off = (a, b) => Math.min(Math.hypot(...a.map((v, i) => v - b[i])), Math.hypot(...a.map((v, i) => v - flip(b)[i]))) / LONG;
const moveAll = (parts, f) => parts.map((p) => { const q = new Float32Array(p.positions.length); for (let i = 0; i < q.length; i += 3) q.set(f(p.positions.subarray(i, i + 3)), i); return { positions: q, index: p.index }; });

describe('the joints of a bird with its wings spread, guessed', () => {
	const r = guessBirdPoints(bird());
	it('finds every point, and the ones the shape shows near their place', () => {
		expect(r.ok && r.kind).toBe('bird');
		expect(r.missing).toEqual([]);
		expect(r.forward[0]).toBeCloseTo(1);
		for (const k of BIRD_ORDER) expect(r.points[k], k).toBeTruthy();
		for (const [k, far] of [['nose', 0.04], ['wingTip', 0.06], ['wingWrist', 0.1], ['wingShoulder', 0.1], ['hindToe', 0.05], ['hindPaw', 0.07], ['hock', 0.07], ['knee', 0.1], ['hip', 0.1], ['skull', 0.1], ['neckBase', 0.1], ['tail0', 0.1]]) expect(off(r.points[k].at, B[k]), k).toBeLessThan(far);
		expect(off(r.points['tail' + (Object.keys(r.points).filter((k) => k.startsWith('tail')).length - 1)].at, B.tailEnd)).toBeLessThan(0.05);
	});
	it('is not misled by webbed feet that reach under the middle of the body', () => {
		const w = guessBirdPoints(bird({ web: true }));
		expect(w.ok && w.kind).toBe('bird');
		// read with the feet as belly, the body seems twice as deep: the head lands on the chest and the knee on the ground
		for (const [k, far] of [['skull', 0.1], ['neckBase', 0.1], ['hock', 0.07], ['knee', 0.1], ['hip', 0.1], ['tail0', 0.1], ['wingWrist', 0.1]]) expect(off(w.points[k].at, B[k]), k).toBeLessThan(far);
	});
	it('is sure of what shows and says so of what lies under feathers', () => {
		for (const k of ['nose', 'wingTip', 'wingWrist', 'hindToe']) expect(r.points[k].sure, k).toBeGreaterThanOrEqual(UNSURE);
		for (const k of ['wingElbow', 'knee', 'hip']) expect(r.points[k].sure, k).toBeLessThan(UNSURE);
	});
	it('gives points the bones take as they are', () => {
		const list = boneListOf({ landmarks: landmarksOf(r.points) });
		expect(list.error).toBeUndefined();
		expect(list.bones.map((b) => b.name)).toEqual(expect.arrayContaining(['WingUpperL', 'WingHandR', 'LegFootL', 'Neck3', 'Tail1']));
	});
	it('reads a bird that looks the other way, and one that stands elsewhere', () => {
		const back = guessBirdPoints(moveAll(bird(), (p) => [-p[0] + 3, p[1] + 2, p[2] - 1]));
		expect(back.ok && back.forward[0]).toBeCloseTo(-1);
		expect(Math.hypot(back.points.nose.at[0] - (3 - B.nose[0]), back.points.nose.at[1] - (2 + B.nose[1])) / LONG).toBeLessThan(0.04);
	});
	it('keeps what the person placed', () => {
		const at = [0.12, 0.31, 0.3], again = guessBirdPoints(bird(), { moved: { wingWrist: at } });
		expect(again.ok && again.points.wingWrist).toEqual({ at, sure: 1, why: 'moved' });
	});
	it('refuses a body without spread wings in plain words, and the shape says which kind it is', () => {
		expect(guessBirdPoints(bird({ wings: false }))).toEqual({ ok: false, error: NO_WINGS });
		expect(guessBody(bird()).kind).toBe('bird');
		const none = guessBody(bird({ wings: false }));
		expect(none.ok).toBe(false);
		expect(none.error).toMatch(/four legs or spread wings/);
		expect(guessBody(bird(), { kind: 'four-legs' }).ok).toBe(false);
	});
});
