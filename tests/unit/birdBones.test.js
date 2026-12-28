// @ts-nocheck
// A bird's landmarks (rig/bird.js): the bones they make, the refusals, and who holds the skin of a made-up bird: closed
// tubes for body, neck, head and legs, a thin flat sheet for each wing and for the tail.
import { headStiff } from '../../src/lib/rig/headStiff.js';
import { describe, expect, it } from 'vitest';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { BIRD_POINTS, birdBones, isBird } from '../../src/lib/rig/bird.js';
import { boneListOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';
import { halvesOf, laddersOf } from '../../src/lib/rig/halfBones.js';

/** a closed tube from a to b */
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
/** a thin flat sheet in a level plane: x0..x1 (front to back), z0..z1 (out), two sides */
function sheet(x0, x1, z0, z1, y, t = 0.004, nx = 9, nz = 25) {
	const P = [], I = [];
	for (const side of [1, -1]) for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) P.push(x0 + ((x1 - x0) * i) / (nx - 1), y + side * t, z0 + ((z1 - z0) * k) / (nz - 1));
	for (const [s, o] of [[0, 0], [1, nx * nz]]) for (let i = 0; i + 1 < nx; i++) for (let k = 0; k + 1 < nz; k++) { const a = o + i * nz + k, b = a + 1, c = a + nz, d = c + 1; I.push(...(s ? [a, c, b, b, c, d] : [a, b, c, b, d, c])); }
	return { index: new Uint32Array(I), attributes: { position: { array: new Float32Array(P), size: 3 } } };
}

// x forward, the bird's right = +z. Points of the right side
const BIRD = {
	nose: [0.262, 0.312, 0], skull: [0.165, 0.33, 0], neckBase: [0.075, 0.262, 0],
	wingShoulder: [0.05, 0.265, 0.045], wingElbow: [0.015, 0.277, 0.155], wingWrist: [0.065, 0.292, 0.3], wingHand: [0.04, 0.306, 0.44], wingTip: [-0.02, 0.32, 0.575],
	hip: [-0.04, 0.2, 0.028], knee: [0.012, 0.15, 0.036], hock: [-0.05, 0.085, 0.036], hindPaw: [-0.012, 0.02, 0.036], hindToe: [0.045, 0.011, 0.036],
	tail: [[-0.17, 0.225, 0], [-0.33, 0.205, 0]]
};
const body = () => [
	tube([-0.17, 0.225, 0], [0.09, 0.26, 0], 0.06, 33, 20), tube([0.075, 0.262, 0], [0.165, 0.33, 0], 0.03), tube([0.15, 0.332, 0], [0.262, 0.312, 0], 0.025),
	sheet(0.1, -0.11, 0.03, 0.6, 0.29), sheet(0.1, -0.11, -0.03, -0.6, 0.29), sheet(-0.14, -0.35, -0.05, 0.05, 0.215, 0.004, 9, 9),
	tube([0.012, 0.15, 0.036], [-0.05, 0.085, 0.036], 0.012), tube([-0.05, 0.085, 0.036], [-0.012, 0.02, 0.036], 0.008), tube([0.012, 0.15, -0.036], [-0.05, 0.085, -0.036], 0.012), tube([-0.05, 0.085, -0.036], [-0.012, 0.02, -0.036], 0.008)
];
const WING_R = 3, WING_L = 4, TAIL = 5;

function rig(p, parts) {
	const list = boneListOf({ landmarks: p });
	if (list.error) return list;
	const norm = normalizeBones(list.bones);
	if (norm.error) return norm;
	const bones = norm.bones.map((b) => ({ ...b, ...(list.extra?.[b.name] ?? {}) }));
	return { bones, parts: bodyJob({ parts, bones }).parts };
}
/** the share the named bones have of each point of one part */
const shares = (r, part, names) => {
	const on = new Set(r.bones.map((b, i) => (names.test(b.name) ? i : -1))), s = r.parts[part];
	return Array.from({ length: s.skinWeight.length / 4 }, (_, v) => [0, 1, 2, 3].reduce((x, e) => x + (on.has(s.skinIndex[v * 4 + e]) ? s.skinWeight[v * 4 + e] : 0), 0));
};

describe('a bird from landmarks', () => {
	it('makes the trunk, a neck of three, two wings of four bones, two legs and the tail', () => {
		const r = birdBones(BIRD);
		expect(r.error).toBeUndefined();
		const names = r.bones.map((b) => b.name);
		expect(names).toEqual(['Root', 'Hips', 'Spine', 'Chest', 'Neck', 'Neck2', 'Neck3', 'Head',
			'WingUpperL', 'WingLowerL', 'WingHandL', 'WingTipL', 'LegUpperL', 'LegLowerL', 'LegFootL', 'LegToeL',
			'WingUpperR', 'WingLowerR', 'WingHandR', 'WingTipR', 'LegUpperR', 'LegLowerR', 'LegFootR', 'LegToeR', 'Tail1']);
		const by = Object.fromEntries(r.bones.map((b) => [b.name, b]));
		expect(by.WingUpperR.parent).toBe('Chest');
		expect(by.LegUpperL.parent).toBe('Hips');
		expect(by.WingUpperR.head).toEqual(BIRD.wingShoulder);
		// the other side is the mirror: the bird's left is -z here
		expect(by.WingTipL.tail[2]).toBeCloseTo(-0.575, 9);
		expect(by.LegFootL.head).toEqual([-0.05, 0.085, -0.036]);
		expect(r.forward).toEqual([1, 0, 0]);
	});
	it('the hand still gets its two bones when the knuckle is not given, and a lower beak when the mouth is', () => {
		const { wingHand, ...rest } = BIRD;
		const r = birdBones({ ...rest, mouth: [0.2162, 0.3114, 0], jawTip: [0.248, 0.303, 0] });
		const names = r.bones.map((b) => b.name);
		expect(names.filter((n) => /^Wing.*R$/.test(n))).toEqual(['WingUpperR', 'WingLowerR', 'WingHandR', 'WingTipR']);
		expect(names).toContain('Jaw');
		expect(r.mouth.corner).toEqual([0.2162, 0.3114, 0]);
	});
	it('facing another way gives the same bird', () => {
		const turn = ([x, y, z]) => [-z, y, x]; // forward = -z... the bird's right = +x
		const p = Object.fromEntries(Object.entries(BIRD).map(([k, v]) => [k, k === 'tail' ? v.map(turn) : turn(v)]));
		const r = birdBones(p);
		expect(r.forward.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([-0, 0, 1].map((v) => v + 0));
		const tip = r.bones.find((b) => b.name === 'WingTipL').tail;
		expect(tip[0]).toBeCloseTo(0.575, 9); // its left is +x now
	});
	it('says what is missing, and refuses wings that lie along the body', () => {
		expect(birdBones({ ...BIRD, wingTip: undefined, hock: undefined }).error).toBe('landmarks: wingTip, hock = [x, y, z]');
		expect(birdBones({ ...BIRD, tail: [[0, 0, 0]] }).error).toMatch(/tail = 2 to 9 points/);
		expect(birdBones({ ...BIRD, hock: BIRD.knee }).error).toMatch(/knee and hock are the same point/);
		const shut = { ...BIRD, wingElbow: [-0.05, 0.25, 0.06], wingWrist: [0.04, 0.24, 0.07], wingHand: [-0.06, 0.23, 0.07], wingTip: [-0.2, 0.22, 0.06] };
		expect(birdBones(shut).error).toMatch(/wings lie along the body/);
		expect(BIRD_POINTS).toContain('wingWrist');
	});
	it('landmarks with wing points and no front legs are a bird, any other set stays four-legged', () => {
		expect(isBird(BIRD)).toBe(true);
		expect(isBird({ ...BIRD, shoulder: [0, 0, 0] })).toBe(false);
		expect(isBird({ nose: [0, 0, 0] })).toBe(false);
		expect(boneListOf({ landmarks: BIRD }).bones.some((b) => b.name === 'WingLowerL')).toBe(true);
		expect(boneListOf({ landmarks: { nose: [1, 1, 0] } }).error).toMatch(/earBase/); // the four-leg list of missing points
	});
});

describe("a bird's skin", () => {
	const r = rig(BIRD, body());
	it('a wing is held by its own bones from the body outwards, and by none of the other wing', () => {
		expect(r.error).toBeUndefined();
		const P = r.parts[WING_R].attributes.position.array, own = shares(r, WING_R, /^Wing\w+R$/), other = shares(r, WING_R, /^(Wing|Leg)\w+L$/);
		for (let v = 0; v < own.length; v++) {
			if (P[v * 3 + 2] > 0.12) expect(own[v]).toBeGreaterThan(0.95); // (the shoulder hands over in a wide band)
			expect(other[v]).toBeLessThan(0.02);
		}
		// along the wing the hand takes over from the arm
		const hand = shares(r, WING_R, /^Wing(Hand|Tip)R$/), arm = shares(r, WING_R, /^WingUpperR$/);
		for (let v = 0; v < own.length; v++) {
			if (P[v * 3 + 2] > 0.5) expect(hand[v]).toBeGreaterThan(0.9);
			if (P[v * 3 + 2] > 0.35) expect(arm[v]).toBeLessThan(0.05);
		}
		expect(Math.max(...shares(r, WING_L, /^Wing\w+L$/))).toBeGreaterThan(0.97);
	});
	it('the belly does not follow the leg: the drumstick comes out of the body as a tube', () => {
		const lower = birdBones(BIRD).bones.filter((b) => b.ring);
		expect(lower.map((b) => b.name)).toEqual(['LegLowerL', 'LegLowerR']);
		// the body's own skin stays the body's (here the legs are pieces of their own; on one closed skin the ring does the same round the leg)
		const leg = shares(r, 0, /^Leg/);
		expect(Math.max(...leg)).toBeLessThan(0.02);
	});
	it('the body keeps its own skin: no wing bone on the belly, the tail fan follows the tail', () => {
		const P = r.parts[0].attributes.position.array, wing = shares(r, 0, /^Wing/);
		for (let v = 0; v < wing.length; v++) if (P[v * 3 + 1] < 0.2) expect(wing[v]).toBeLessThan(0.15); // the flank under the wing gives a little, the belly none
		const T = r.parts[TAIL].attributes.position.array, tail = shares(r, TAIL, /^Tail/);
		for (let v = 0; v < tail.length; v++) if (T[v * 3] < -0.26) expect(tail[v]).toBeGreaterThan(0.9);
	});
	it('wings and legs are limbs of the bend test, and only knee and hock get a helper', () => {
		const bones = normalizeBones(boneListOf({ landmarks: BIRD }).bones).bones;
		const name = (l) => l.map((i) => bones[i].name);
		const ladders = laddersOf(bones).map(name);
		expect(ladders).toContainEqual(['WingUpperR', 'WingLowerR', 'WingHandR', 'WingTipR']);
		expect(ladders).toContainEqual(['LegUpperL', 'LegLowerL', 'LegFootL', 'LegToeL']);
		expect(name(halvesOf(bones)).sort()).toEqual(['LegFootL', 'LegFootR', 'LegLowerL', 'LegLowerR']);
	});
});

describe('a skull without ears (bone.ball)', () => {
	it('is held by the head all round, the neck takes over softly behind it, chest and wings keep their skin', () => {
		const bones = [{ name: 'Chest', head: [-1, -1, 0], tail: [-0.5, -0.6, 0] }, { name: 'Neck', parent: 'Chest', head: [-0.5, -0.6, 0], tail: [0, 0, 0] }, { name: 'Head', parent: 'Neck', head: [0, 0, 0], tail: [1, 0, 0], ball: true }];
		// crown (it gives the size: 0.5), back of the skull, a bit down the neck, far down the neck, chest skin at the same distance as the third
		const Q = Float32Array.from([0, 0.5, 0, -0.38, 0, 0, -0.55, -0.45, 0, -0.9, -0.8, 0, -0.71, 0, 0]), B = 3, cur = new Float32Array(15);
		for (const v of [0, 1, 2, 3]) cur[v * B + 1] = 1;
		cur[4 * B] = 1;
		const share = (list) => { const c = Float32Array.from(cur); headStiff({ Q, cur: c, B, bones: list, points: [0, 1, 2, 3, 4], lip: new Int8Array(5) }); for (let v = 0; v < 5; v++) expect(c[v * B] + c[v * B + 1] + c[v * B + 2]).toBeCloseTo(1, 5); return [0, 1, 2, 3, 4].map((v) => c[v * B + 2]); };
		const [crown, back, nape, low, chest] = share(bones);
		expect(crown).toBeGreaterThan(0.9);
		expect(back).toBeGreaterThan(0.95);
		expect(nape).toBeGreaterThan(0.2); expect(nape).toBeLessThan(0.9);
		expect(low).toBe(0);
		expect(chest).toBeLessThan(0.1);
		// over the neck's back a bone of the spine lets go over a long way: a head drawn back over a short hand-over folds the nape (a notch)
		const spine = share(bones.map((b, i) => ({ ...b, chain: i })));
		expect(spine[4]).toBeGreaterThan(0.5); expect(spine[4]).toBeLessThan(0.95);
		expect(spine.slice(0, 4)).toEqual([crown, back, nape, low]);
		// with ears to go by nothing changes: without the mark the head takes nothing it did not hold
		expect(share(bones.map(({ ball, ...b }) => b))).toEqual([0, 0, 0, 0, 0]);
	});
});
