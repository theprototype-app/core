// @ts-nocheck
// A dragon from points: four legs and two wings. A made-up body: one closed tube per part, a thin sheet per wing.
import { describe, expect, it } from 'vitest';
import { bodyJob } from '../../src/lib/rig/bodyJob.js';
import { bodyWeights } from '../../src/lib/rig/bodyWeights.js';
import { boneListOf, mouthOf, normalizeBones } from '../../src/lib/rig/bonesCore.js';
import { WINGS_FOLDED } from '../../src/lib/rig/wings.js';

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
/** a point on a line of points, t = 0..1 */
const along = (L, t) => { const x = Math.min(L.length - 1.000001, t * (L.length - 1)), i = Math.floor(x), k = x - i; return L[i].map((v, e) => v + (L[i + 1][e] - v) * k); };
/** a thin sheet between a front edge and a back edge, both from the body outwards */
function sheet(front, back, nu = 37, nv = 13) {
	const P = [], I = [];
	for (let i = 0; i < nu; i++) for (let k = 0; k < nv; k++) { const a = along(front, i / (nu - 1)), b = along(back, i / (nu - 1)); for (let e = 0; e < 3; e++) P.push(a[e] + ((b[e] - a[e]) * k) / (nv - 1)); }
	for (let i = 0; i + 1 < nu; i++) for (let k = 0; k + 1 < nv; k++) { const x = i * nv + k; I.push(x, x + 1, x + nv, x + 1, x + nv + 1, x + nv); }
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
/** what the named bones hold of point v of one part */
const share = (r, part, names, v) => {
	const s = r.parts[part];
	return [0, 1, 2, 3].reduce((x, e) => x + (names.test(r.bones[s.skinIndex[v * 4 + e]]?.name ?? '') ? s.skinWeight[v * 4 + e] : 0), 0);
};
const most = (r, part, names) => { let top = 0; for (let v = 0; v < r.parts[part].skinWeight.length / 4; v++) top = Math.max(top, share(r, part, names, v)); return top; };

// +x forward, the animal's right = +z
const mz = (q) => [q[0], q[1], -q[2]];
const DRAGON = {
	nose: [1.7, 1.9, 0], skull: [1.3, 2.0, 0], earBase: [1.3, 2.08, 0.06], earTip: [1.22, 2.2, 0.1], neckBase: [0.6, 1.4, 0],
	shoulder: [0.45, 1.15, 0.25], elbow: [0.35, 0.8, 0.26], wrist: [0.4, 0.4, 0.25], frontPaw: [0.4, 0.1, 0.25], frontToe: [0.5, 0.03, 0.25],
	hip: [-0.55, 1.15, 0.25], knee: [-0.4, 0.8, 0.26], hock: [-0.6, 0.4, 0.25], hindPaw: [-0.55, 0.1, 0.25], hindToe: [-0.45, 0.03, 0.25],
	tail: [[-0.8, 1.2, 0], [-1.2, 1.1, 0], [-1.6, 0.95, 0], [-2.0, 0.8, 0]],
	wingRoot: [0.3, 1.5, 0.2], wingElbow: [0.2, 1.75, 0.9], wingWrist: [0.5, 1.8, 1.6], wingTip: [0.1, 1.75, 2.8], wingFingers: [[-0.6, 1.65, 2.3], [-0.9, 1.55, 1.5]]
};
const W = DRAGON, FRONT = [W.wingRoot, W.wingElbow, W.wingWrist, W.wingTip], BACK = [[-0.6, 1.3, 0.3], W.wingFingers[1], W.wingFingers[0], W.wingTip];
const leg = (J, r) => tube(J[0], J[3], r, 25);
const FL = [W.shoulder, W.elbow, W.wrist, W.frontPaw], HL = [W.hip, W.knee, W.hock, W.hindPaw];
// 0 trunk, 1 neck, 2 head, 3 4 front legs (right, left), 5 6 hind legs, 7 tail, 8 9 wings (right, left)
const body = [
	tube([-0.8, 1.2, 0], [0.7, 1.25, 0], 0.32, 33, 24), tube([0.6, 1.35, 0], [1.3, 2.0, 0], 0.13, 25), tube([1.25, 2.0, 0], [1.7, 1.9, 0], 0.11),
	leg(FL, 0.09), leg(FL.map(mz), 0.09), leg(HL, 0.1), leg(HL.map(mz), 0.1), tube([-0.8, 1.2, 0], [-2.0, 0.8, 0], 0.1, 25),
	sheet(FRONT, BACK), sheet(FRONT.map(mz), BACK.map(mz))
];

/** the skin of one part with some bones turned: `turns` = {bone: [axis, degrees]} about the bone's own head, parents first */
function posed(r, part, turns) {
	const M = r.bones.map(() => null);
	const rot = ([ax, deg], at) => {
		const l = Math.hypot(...ax), [x, y, z] = ax.map((v) => v / l), a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c;
		const R = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
		return { R, T: [0, 1, 2].map((e) => at[e] - (R[e * 3] * at[0] + R[e * 3 + 1] * at[1] + R[e * 3 + 2] * at[2])) };
	};
	const ID = { R: [1, 0, 0, 0, 1, 0, 0, 0, 1], T: [0, 0, 0] };
	const mulM = (A, B2) => ({ R: [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => A.R[i * 3] * B2.R[j] + A.R[i * 3 + 1] * B2.R[3 + j] + A.R[i * 3 + 2] * B2.R[6 + j])), T: [0, 1, 2].map((i) => A.R[i * 3] * B2.T[0] + A.R[i * 3 + 1] * B2.T[1] + A.R[i * 3 + 2] * B2.T[2] + A.T[i]) });
	r.bones.forEach((b, j) => { const up = b.parent >= 0 ? M[b.parent] : ID; M[j] = turns[b.name] ? mulM(up, rot(turns[b.name], b.head)) : up; });
	const s = r.parts[part], P = body[part].attributes.position.array, out = new Float32Array(P.length);
	for (let v = 0; v < P.length / 3; v++) for (let e = 0; e < 4; e++) {
		const k = s.skinWeight[v * 4 + e], m = M[s.skinIndex[v * 4 + e]];
		if (k) for (let c = 0; c < 3; c++) out[v * 3 + c] += k * (m.R[c * 3] * P[v * 3] + m.R[c * 3 + 1] * P[v * 3 + 1] + m.R[c * 3 + 2] * P[v * 3 + 2] + m.T[c]);
	}
	return out;
}
/** the longest any edge of a part got, over its length at rest, and the shortest */
function stretch(part, Q) {
	const P = body[part].attributes.position.array, I = body[part].index;
	let top = 0, low = Infinity;
	const d = (A, a, b) => Math.hypot(A[a * 3] - A[b * 3], A[a * 3 + 1] - A[b * 3 + 1], A[a * 3 + 2] - A[b * 3 + 2]);
	for (let i = 0; i < I.length; i += 3) for (let e = 0; e < 3; e++) { const a = I[i + e], b = I[i + ((e + 1) % 3)], k = d(Q, a, b) / d(P, a, b); top = Math.max(top, k); low = Math.min(low, k); }
	return { top, low };
}

describe('a dragon from points: four legs and wings', () => {
	const r = rig(DRAGON, body);
	const WING = /^Wing/;
	it('makes the four-leg skeleton plus one chain a wing, fingers on the wrist', () => {
		expect(r.error).toBeUndefined();
		const names = r.bones.map((b) => b.name);
		for (const s of ['L', 'R']) for (const n of ['WingUpper', 'WingLower', 'WingHand', 'WingFinger1', 'WingFinger2']) expect(names).toContain(n + s);
		const by = (n) => r.bones.find((b) => b.name === n);
		expect(r.bones[by('WingUpperR').parent].name).toBe('Chest');
		expect(r.bones[by('WingFinger2L').parent].name).toBe('WingLowerL');
		// the animal's right is +z here
		expect(by('WingHandR').tail[2]).toBeCloseTo(2.8, 5);
		expect(by('WingHandL').tail[2]).toBeCloseTo(-2.8, 5);
		for (const n of ['FUpperL', 'HToeR', 'Head', 'Tail3']) expect(names).toContain(n);
	});
	it('a wing takes its own sheet: all of it from the elbow outwards, and each side only its own', () => {
		const P = body[8].attributes.position.array;
		let least = 1;
		for (let v = 0; v < P.length / 3; v++) if (P[v * 3 + 2] > 1.1) least = Math.min(least, share(r, 8, /^Wing\w+R$/, v));
		expect(least).toBeGreaterThan(0.97);
		expect(most(r, 8, /^Wing\w+L$/)).toBeLessThan(0.01);
		expect(most(r, 9, /^Wing\w+R$/)).toBeLessThan(0.01);
	});
	it('takes next to nothing of the legs, the head or the tail, and little of the back', () => {
		for (const part of [2, 3, 4, 5, 6, 7]) expect(most(r, part, WING)).toBeLessThan(0.03);
		expect(most(r, 1, WING)).toBeLessThan(0.05);
		const P = body[0].attributes.position.array;
		let held = 0;
		for (let v = 0; v < P.length / 3; v++) held += share(r, 0, WING, v);
		expect(held / (P.length / 3)).toBeLessThan(0.06);
		expect(most(r, 0, WING)).toBeLessThan(0.2);
	});
	it('the legs keep about the bones they have without wings', () => {
		const { wingRoot, wingElbow, wingWrist, wingTip, wingFingers, ...plain } = DRAGON;
		const q = rig(plain, body.slice(0, 8));
		for (const part of [3, 5]) {
			let off = 0;
			for (let v = 0; v < q.parts[part].skinWeight.length / 4; v++) off = Math.max(off, Math.abs(share(r, part, /^[FH](Upper|Lower|Foot|Toe)R$/, v) - share(q, part, /^[FH](Upper|Lower|Foot|Toe)R$/, v)));
			expect(off).toBeLessThan(0.15);
		}
	});
	it('a wing beat and a fold stretch no edge of the sheet over 3 times, and the edge at the flank stays', () => {
		const beats = [
			{ WingUpperR: [[1, 0, 0], -55], WingLowerR: [[1, 0, 0], -15] },
			{ WingUpperR: [[1, 0, 0], 45], WingLowerR: [[1, 0, 0], 25], WingHandR: [[1, 0, 0], 20] },
			{ WingUpperR: [[0, 1, 0], 35], WingLowerR: [[0, 1, 0], -70], WingHandR: [[0, 1, 0], 80], WingFinger1R: [[0, 1, 0], 60], WingFinger2R: [[0, 1, 0], 40] }
		];
		const P = body[8].attributes.position.array;
		for (const turns of beats) {
			const Q = posed(r, 8, turns), s = stretch(8, Q);
			expect(s.top).toBeLessThan(3);
			// where the sheet meets the flank (its first row, behind the arm) it moves with the body
			let moved = 0;
			for (let k = 6; k < 13; k++) moved = Math.max(moved, Math.hypot(Q[k * 3] - P[k * 3], Q[k * 3 + 1] - P[k * 3 + 1], Q[k * 3 + 2] - P[k * 3 + 2]));
			expect(moved).toBeLessThan(0.12);
		}
	});
	it('thick scales along the wing arm share its bones step by step, like the skin under them: no bare gap opens when it folds', () => {
		// small solid cones in a row from the root of the wing to its elbow, standing on the sheet
		const rows = Array.from({ length: 12 }, (_, i) => { const p = along(FRONT.slice(0, 2), i / 11); return tube(p, [p[0] - 0.02, p[1] + 0.08, p[2]], 0.01, 5, 6); });
		const r = rig(DRAGON, [...body, ...rows]), held = rows.map((_, i) => share(r, body.length + i, /^Wing/, 0));
		// each is as hard as before: all its points hold the same
		rows.forEach((q, i) => { for (let v = 1; v < q.attributes.position.array.length / 3; v++) expect(share(r, body.length + i, /^Wing/, v)).toBeCloseTo(held[i], 2); });
		expect(Math.max(...held.slice(1).map((w, i) => Math.abs(w - held[i])))).toBeLessThan(0.5);
		expect(held.some((w) => w > 0.15 && w < 0.85)).toBe(true);
	});

	it('says plainly what is wrong with the points', () => {
		const bad = (more) => boneListOf({ landmarks: { ...DRAGON, ...more } }).error;
		expect(bad({ wingTip: undefined })).toBe('landmarks: wingTip = [x, y, z]');
		expect(bad({ wingElbow: [0.3, 1.5, 0.2] })).toMatch(/wingRoot and wingElbow are the same point/);
		expect(bad({ wingFingers: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] })).toMatch(/up to 4 finger tips/);
		// laid back along the body
		expect(bad({ wingElbow: [0.0, 1.8, 0.3], wingWrist: [0.4, 1.7, 0.35], wingTip: [-1.0, 1.5, 0.4], wingFingers: undefined })).toBe(WINGS_FOLDED);
	});
});

describe('both sides of a wing skin follow alike', () => {
	// a thin sheet with a fine upper side and a coarse under side, 8 mm apart: the weights are spread along each side's own
	// edges, so without care the two sides end up apart and the rim between them tears when the wing folds
	const grid = (n, z) => {
		const positions = new Float32Array((n + 1) * (n + 1) * 3), index = [];
		for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) positions.set([x / n, y / n, z], (y * (n + 1) + x) * 3);
		for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
		return { positions, index: Uint32Array.from(index) };
	};
	const bones = [
		{ name: 'Body', parent: null, head: [-1, 0.5, 0], tail: [-0.2, 0.5, 0] },
		{ name: 'A', parent: 'Body', head: [0, 0.3, 0], tail: [1, 0.1, 0], wins: 30, sheet: 0.02 },
		{ name: 'B', parent: 'Body', head: [0, 0.7, 0], tail: [1, 0.9, 0], wins: 30, sheet: 0.02 }
	];
	const apart = (opts) => {
		const top = grid(24, 0.004), under = grid(8, -0.004), w = bodyWeights([top, under], bones, opts).parts;
		const of = (k, v, j) => { let s = 0; for (let e = 0; e < 4; e++) if (w[k].skinIndex[v * 4 + e] === j) s += w[k].skinWeight[v * 4 + e]; return s; };
		let worst = 0;
		for (let y = 0; y <= 8; y++) for (let x = 0; x <= 8; x++) worst = Math.max(worst, Math.abs(of(0, y * 3 * 25 + x * 3, 1) - of(1, y * 9 + x, 1)));
		return worst;
	};
	it('a point over another one holds the same bones as it', () => {
		expect(apart({ sheet: 0 })).toBeGreaterThan(0.025); // the fault this guards, seen without the pass
		expect(apart({})).toBeLessThan(0.008);
	});
});

