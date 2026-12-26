// A leg bends at its joints and stays straight between them (rig/jointRings.js + rig/shortBend.js): a coarse leg gets the points it lacks, a fine one
// is left alone, and only skin close to a joint is shared by its two bones. No three, no scene.
import { loosePiece } from '../../src/lib/rig/loosePiece.js';
import { describe, expect, it } from 'vitest';
import { bodyJob, MAX_BODY_VERTICES } from '../../src/lib/rig/bodyJob.js';
import { jointRings } from '../../src/lib/rig/jointRings.js';
import { normalizeBones } from '../../src/lib/rig/bonesCore.js';

const R = 0.1;
/** a closed round leg down -y, 3 long; `split` = each ring has its first point twice, as a texture seam does @param {number} rings @param {boolean} [split] */
function leg(rings, split = false) {
	const around = 12, w = around + (split ? 1 : 0), p = [], n = [], uv = [], ix = [];
	for (let i = 0; i < rings; i++) for (let a = 0; a < w; a++) { const t = ((a % around) / around) * Math.PI * 2; p.push(Math.cos(t) * R, -3 * (i / (rings - 1)), Math.sin(t) * R); n.push(Math.cos(t), 0, Math.sin(t)); uv.push(a / around, i / (rings - 1)); }
	for (let i = 0; i + 1 < rings; i++) for (let a = 0; a < around; a++) { const b = split ? a + 1 : (a + 1) % around, q = i * w; ix.push(q + a, q + b, q + w + a, q + b, q + w + b, q + w + a); }
	return { index: Uint32Array.from(ix), attributes: { position: { array: Float32Array.from(p), size: 3 }, normal: { array: Float32Array.from(n), size: 3 }, uv: { array: Float32Array.from(uv), size: 2 } } };
}
const made = normalizeBones([{ name: 'arm', parent: null, head: [0, 0, 0], tail: [0, -1, 0] }, { name: 'fore', parent: 'arm', head: [0, -1, 0], tail: [0, -2, 0] }, { name: 'hand', parent: 'fore', head: [0, -2, 0], tail: [0, -3, 0] }]);
const bones = 'error' in made ? [] : made.bones, JOINTS = [1, 2];
const count = (/** @type {any} */ p) => p.attributes.position.array.length / 3;
/** edges with one side only, by place */
const open = (/** @type {any} */ p) => {
	const P = p.attributes.position.array, at = (/** @type {number} */ v) => [0, 1, 2].map((e) => P[v * 3 + e].toFixed(5)).join(), E = new Map();
	for (let t = 0; t < p.index.length; t++) { const a = at(p.index[t]), b = at(p.index[t % 3 === 2 ? t - 2 : t + 1]), k = a < b ? a + '|' + b : b + '|' + a; E.set(k, (E.get(k) ?? 0) + 1); }
	return [...E.values()].filter((n) => n === 1).length;
};

describe('a leg that bends', () => {
	it('a coarse leg gets points near its joints, on its own round, and none elsewhere', () => {
		const was = leg(11), r = jointRings([was], bones, JOINTS), P = r.parts[0].attributes.position.array;
		expect(r.added).toBeGreaterThan(10);
		for (let v = count(was); v < P.length / 3; v++) {
			expect(Math.min(Math.abs(P[v * 3 + 1] + 1), Math.abs(P[v * 3 + 1] + 2))).toBeLessThan(0.3);
			expect(Math.hypot(P[v * 3], P[v * 3 + 2])).toBeGreaterThan(R * 0.95);
			expect(Math.hypot(P[v * 3], P[v * 3 + 2])).toBeLessThan(R * 1.05);
		}
	});
	it('a fine leg is given back as it came', () => {
		const was = leg(61), r = jointRings([was], bones, JOINTS);
		expect(r.added).toBe(0);
		expect(r.parts[0]).toBe(was);
	});
	it('both sides of a texture seam are cut alike, and the texture goes along', () => {
		const was = leg(11, true), r = jointRings([was], bones, JOINTS).parts[0];
		expect(count(r)).toBeGreaterThan(count(was));
		expect(open(r)).toBe(open(was));
		const P = r.attributes.position.array, T = r.attributes.uv.array, N = r.attributes.normal.array;
		for (let v = 0; v < count(r); v++) { expect(T[v * 2 + 1]).toBeCloseTo(-P[v * 3 + 1] / 3, 2); expect(Math.hypot(N[v * 3], N[v * 3 + 1], N[v * 3 + 2])).toBeCloseTo(1, 4); }
	});
	it('the bones share only skin close to a joint: the forearm is one bone', () => {
		for (const rings of [11, 61]) {
			const { parts, halves } = bodyJob({ parts: [leg(rings)], bones, halves: JOINTS }), s = parts[0], P = s.attributes.position.array;
			expect(halves).toEqual(JOINTS);
			let shared = 0;
			for (let v = 0; v < count(s); v++) {
				const y = -P[v * 3 + 1], own = [0, 1, 2, 3].reduce((a, e) => Math.max(a, s.skinWeight[v * 4 + e]), 0);
				if (Math.abs(y - 1) > R * 2 && Math.abs(y - 2) > R * 2) expect(own).toBeGreaterThan(0.95);
				else if (own < 0.9) shared++;
			}
			expect(shared).toBeGreaterThan(8);
		}
	});
	it('without helpers nothing is added, and neither is it to a body with no room for more', () => {
		expect(count(bodyJob({ parts: [leg(11)], bones }).parts[0])).toBe(count(leg(11)));
		expect(MAX_BODY_VERTICES).toBe(300000);
	});
	it('a scale over a joint bends with the skin, but less than the skin does', () => {
		// a flat card on the front of the leg, rooted above the elbow and reaching down to it
		const l = leg(61), z = R + 0.001, up = R + 0.006, card = { index: Uint32Array.from([0, 1, 2, 0, 2, 3]), attributes: { position: { array: Float32Array.from([-0.004, -0.91, z, 0.004, -0.91, z, 0.004, -0.99, up, -0.004, -0.99, up]), size: 3 } } };
		const s = bodyJob({ parts: [l, card], bones, halves: JOINTS }).parts[1];
		const held = (/** @type {number} */ v) => { const o = [0, 0, 0, 0, 0]; for (let e = v * 4; e < v * 4 + 4; e++) o[s.skinIndex[e]] += s.skinWeight[e]; return o; };
		// how far a point goes with the forearm: the skin under its root a tenth, under its tip a half
		const goes = (/** @type {number} */ v) => { const [arm, fore, , half] = held(v); expect(arm + fore + half).toBeGreaterThan(0.95); return fore + half / 2; };
		const root = goes(0), tip = goes(2);
		expect(goes(1)).toBeCloseTo(root, 2);
		expect(goes(3)).toBeCloseTo(tip, 2);
		expect(root).toBeGreaterThan(0.12);
		expect(tip).toBeGreaterThan(root + 0.05);
		expect(tip).toBeLessThan(0.46);
	});

	it('a piece bends less where it would be pulled out of shape, and not at all without skin under it', () => {
		// two bones: the second is thrown far off in the only pose
		const far = (/** @type {number} */ d) => { const M = new Float32Array(24); for (const o of [0, 12]) for (const k of [0, 4, 8]) M[o + k] = 1; M[21] = d; return M; };
		const Q = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0]), lie = (/** @type {number} */ d, /** @type {number[]} */ under) => {
			// points 0 and 1 are the piece, 2 and 3 the skin: one bone each
			const cur = Float32Array.from([0, 0, 0, 0, 1, 0, 0, 1]), done = loosePiece({ Q, B: 2, cur, poses: [far(d)], held: (v) => cur.subarray(v * 2, v * 2 + 2) })([0, 1], under);
			return { done, bend: cur[3] - cur[1] };
		};
		expect(lie(1, [2, 3]).bend).toBeCloseTo(0.5, 5);
		expect(lie(3, [2, 3]).bend).toBeCloseTo(0.2, 5);
		// pressed together is as bad as pulled apart
		expect(lie(-0.8, [2, 3]).bend).toBeCloseTo(0.5, 5);
		expect(lie(-2, [2, 3]).bend).toBeCloseTo(0.2, 5);
		expect(lie(20, [2, 3]).bend).toBeCloseTo(0, 5);
		expect(lie(1, [-1, -1])).toEqual({ done: false, bend: 0 });
	});
});
