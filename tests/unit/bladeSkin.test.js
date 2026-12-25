// @ts-nocheck
// The skin over a shoulder blade goes with the front leg's first bone (bladeSkin.js).
import { describe, expect, it } from 'vitest';
import { bladeSkin } from '../../src/lib/rig/bladeSkin.js';
import { fourLegBones } from '../../src/lib/rig/fourLegs.js';

// x forward, y up: both sides of a flat trunk, 0.2 wide, its back at 0.45
const BONES = [
	{ name: 'Chest', parent: null, head: [-0.1, 0.38, 0], tail: [0.2, 0.38, 0] },
	{ name: 'FUpperL', parent: 'Chest', head: [0.15, 0.33, -0.05], tail: [0.12, 0.23, -0.05], blade: true },
	{ name: 'FUpperR', parent: 'Chest', head: [0.15, 0.33, 0.05], tail: [0.12, 0.23, 0.05], blade: true }
];
const PLACES = [];
for (let x = -0.3; x < 0.6; x += 0.02) for (let y = 0.2; y < 0.46; y += 0.02) for (const z of [-0.1, -0.02, 0, 0.1]) PLACES.push([x, y, z]);
/** the weights after the blades, every point the chest's before @param {(p: number[]) => number[]} [move] the whole scene moved */
function run(move = (p) => p, bones = BONES) {
	const n = PLACES.length, B = 3, cur = new Float32Array(n * B);
	for (let v = 0; v < n; v++) cur[v * B] = 1;
	const raised = bladeSkin({ Q: PLACES.flatMap(move), cur, B, bones: bones.map((b) => ({ ...b, head: move(b.head), tail: move(b.tail) })), points: PLACES.map((_, v) => v) });
	const at = (x, y, z, j) => { let best = 0; const d = (v) => Math.hypot(PLACES[v][0] - x, PLACES[v][1] - y, PLACES[v][2] - z); for (let v = 1; v < n; v++) if (d(v) < d(best)) best = v; return cur[best * B + j]; };
	return { cur, raised, at };
}

describe('the skin over the shoulder blades', () => {
	it('up to the back 60 % goes with the leg of that side, nothing with the other', () => {
		const { at } = run();
		for (const y of [0.34, 0.38, 0.42]) {
			expect(at(0.145, y, -0.1, 1)).toBeCloseTo(0.6, 2);
			expect(at(0.145, y, -0.1, 2)).toBe(0);
			expect(at(0.145, y, 0.1, 2)).toBeCloseTo(0.6, 2);
			expect(at(0.145, y, 0, 1)).toBe(0); // the spine between them
			expect(at(0.145, y, -0.02, 1)).toBeLessThan(0.2); // and it rises slowly from there
		}
	});

	it('it fades out, and the neck and the ribs keep what they had', () => {
		const { at, cur } = run(), row = Array.from({ length: 8 }, (_, i) => at(0.14 + i * 0.02, 0.38, -0.1, 1));
		row.forEach((w, i) => i && expect(row[i - 1] - w).toBeLessThan(0.3));
		expect(at(0.3, 0.38, -0.1, 1)).toBe(0);
		expect(at(0, 0.38, -0.1, 1)).toBe(0);
		for (let v = 0; v < cur.length; v += 3) expect(cur[v] + cur[v + 1] + cur[v + 2]).toBeCloseTo(1, 5);
	});

	it('the same in any space: turned, moved, larger', () => {
		const c = Math.cos(0.9), s = Math.sin(0.9), a = run(), b = run(([x, y, z]) => [5 + 3 * (x * c - y * s), 3 * z, -2 + 3 * (x * s + y * c)]);
		expect(b.raised).toBe(a.raised);
		a.cur.forEach((w, i) => expect(b.cur[i]).toBeCloseTo(w, 4));
	});

	it('a share that is higher already stays; without a pair nothing happens', () => {
		const cur = new Float32Array([0.1, 0.9, 0]);
		bladeSkin({ Q: [0.145, 0.38, -0.1], cur, B: 3, bones: BONES, points: [0] });
		expect([...cur]).toEqual([...new Float32Array([0.1, 0.9, 0])]);
		expect(run(undefined, BONES.map((b, i) => (i === 2 ? { ...b, blade: undefined } : b))).raised).toBe(0);
	});

	it('the preset marks the front legs, and not legs that stand out to the side', () => {
		const p = { nose: [0.48, 0.49, 0], skull: [0.32, 0.49, 0], earBase: [0.32, 0.54, 0.03], earTip: [0.31, 0.63, 0.05], neckBase: [0.19, 0.37, 0], shoulder: [0.15, 0.33, 0.04], elbow: [0.12, 0.23, 0.05], wrist: [0.14, 0.12, 0.05], frontPaw: [0.14, 0.05, 0.05], frontToe: [0.19, 0.01, 0.05], hip: [-0.18, 0.34, 0.04], knee: [-0.12, 0.24, 0.05], hock: [-0.21, 0.14, 0.05], hindPaw: [-0.2, 0.05, 0.05], hindToe: [-0.15, 0.01, 0.05], tail: [[-0.24, 0.39, 0], [-0.3, 0.38, 0], [-0.4, 0.35, 0]] };
		const marked = (q) => fourLegBones(q).bones.filter((b) => b.blade).map((b) => b.name);
		expect(marked(p)).toEqual(['FUpperL', 'FUpperR']);
		expect(marked({ ...p, elbow: [0.15, 0.31, 0.16], wrist: [0.17, 0.12, 0.2], frontPaw: [0.18, 0.05, 0.2], frontToe: [0.22, 0.01, 0.2] })).toEqual([]);
	});
});
