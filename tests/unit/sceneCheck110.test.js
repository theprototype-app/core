// 110-scene-check: the ranked scene check on the scout's courtyard (section 9, scenario 7), as plain boxes.
import { describe, expect, test } from 'vitest';
import { rankScene, namedSize } from '../../src/lib/loft/sceneCheckCore.js';

/** a box thing @param {string} name @param {number[]} c centre @param {number[]} s size @param {any} [extra] */
const B = (name, c, s, extra = {}) => ({
	uuid: name,
	name,
	prop: true,
	box: { min: c.map((v, k) => v - s[k] / 2), max: c.map((v, k) => v + s[k] / 2) },
	pivot: c,
	...extra
});

const courtyard = () => [
	B('Ground', [0, -0.05, 0], [16, 0.1, 16]),
	B('Wall', [0, 1.25, -6], [10, 2.5, 0.2]),
	B('Chest', [-3, 0.3, -2], [1, 0.6, 0.6]),
	B('Lid', [-3, 0.65, -2], [1, 0.1, 0.6]),
	B('Fountain base', [2, 0.25, 1], [2.6, 0.5, 2.6]),
	B('Fountain column', [2, 1, 1], [0.4, 1.2, 0.4]),
	B('Fountain ball', [2, 1.75, 1], [0.6, 0.6, 0.6]),
	B('Tree trunk', [-4, 0.75, 3], [0.4, 1.5, 0.4]),
	B('Tree crown', [-4, 2.4, 3], [2, 2, 2]),
	B('Lamp 1', [4.5, 0.75, -5.5], [0.36, 1.5, 0.36]),
	B('Lamp 2', [-4.5, 0.75, -5.5], [0.36, 1.5, 0.36]),
	// not props: a tour camera far up, a light, a text label floating over a lamp
	B('Tour cam 1', [16, 9, 19], [0.3, 0.2, 0.4], { prop: false }),
	{ uuid: 'light', name: 'Lamp light', prop: false, box: null },
	B('Text', [4.5, 2.1, -5.5], [1.44, 0.25, 0.01], { prop: false })
];
const faults = () => [
	B('Crate floating', [-1, 1.4, -3], [0.6, 0.6, 0.6]),
	B('Crate sunk', [0.5, 0.05, -3], [0.6, 0.6, 0.6]),
	B('Crate in wall', [2, 0.3, -5.75], [0.6, 0.6, 0.6]),
	B('Apple giant', [-6, 1.5, -4], [3, 3, 3]),
	B('Bench tiny', [5, 0.01, 3], [0.06, 0.02, 0.02])
];

/** the mesh confirm the app does by rays, here by shape: the apple is a sphere, the rest are boxes */
const inShape = (/** @type {any} */ u, /** @type {number[]} */ p) => {
	if (u.name === 'Apple giant') return Math.hypot(p[0] + 6, p[1] - 1.5, p[2] + 4) <= 1.5;
	return p.every((v, k) => v >= u.box.min[k] && v <= u.box.max[k]);
};
const solidOverlap = (/** @type {any} */ a, /** @type {any} */ b, /** @type {any} */ r) => {
	for (let i = 0; i < 4; i++)
		for (let j = 0; j < 4; j++)
			for (let k = 0; k < 4; k++) {
				const p = [i, j, k].map((t, n) => r.min[n] + ((t + 0.5) / 4) * (r.max[n] - r.min[n]));
				if (inShape(a, p) && inShape(b, p)) return true;
			}
	return false;
};

describe('110-scene-check: rankScene', () => {
	test('the clean courtyard has no findings: composites (a ball on a column, a crown on a trunk, a column set in its base) are not faults', () => {
		const r = rankScene(courtyard());
		expect(r.findings).toEqual([]);
		expect(r.judged).toBe(11);
		expect(r.skipped).toBe(3);
	});
	test('boxes alone: the 3 m apple\'s box clips Lamp 2 (its corner), which the sphere does not', () => {
		const r = rankScene([...courtyard(), ...faults()]);
		expect(r.findings.some((f) => f.kind === 'intersecting' && /Lamp 2|Apple/.test(f.name + f.withName))).toBe(true);
	});
	test('all five planted faults are found, and nothing else (with the mesh confirm)', () => {
		const r = rankScene([...courtyard(), ...faults()], { solidOverlap });
		const got = r.findings.map((f) => `${f.name}:${f.kind}`).sort();
		expect(got).toEqual(['Apple giant:off-scale', 'Bench tiny:off-scale', 'Crate floating:floating', 'Crate in wall:intersecting', 'Crate sunk:sunk']);
	});
	test('ranked by severity, worst first, each with a severity word', () => {
		const r = rankScene([...courtyard(), ...faults()]);
		const scores = r.findings.map((f) => f.score);
		expect([...scores].sort((a, b) => b - a)).toEqual(scores);
		for (const f of r.findings) expect(['high', 'medium', 'low']).toContain(f.severity);
		expect(r.findings[0].severity).toBe('high');
	});
	test('the floating crate drops 1.1 m onto the ground', () => {
		const f = rankScene([...courtyard(), ...faults()]).findings.find((x) => x.kind === 'floating');
		expect(f.gap).toBe(1.1);
		expect(f.fix.move).toEqual([0, -1.1, 0]);
		expect(f.on).toBe('"Ground"');
	});
	test('the sunk crate is 25 cm into the Ground slab (an OBJECT, not y 0) and is raised 25 cm', () => {
		const f = rankScene([...courtyard(), ...faults()]).findings.find((x) => x.kind === 'sunk');
		expect(f.depth).toBe(0.25);
		expect(f.into).toBe('"Ground"');
		expect(f.fix.move).toEqual([0, 0.25, 0]);
	});
	test('the crate half in the wall (centre outside it) is pulled out along +z, clear of the wall', () => {
		const f = rankScene([...courtyard(), ...faults()], { solidOverlap }).findings.find((x) => x.kind === 'intersecting');
		expect(f.withName).toBe('Wall');
		expect(f.depth).toBe(0.15);
		expect(f.fix.move[2]).toBeCloseTo(0.155, 3);
		expect(f.fix.move[0]).toBe(0);
	});
	test('the 3 m apple: against a named real size, scaled to 8 cm with its bottom kept on the ground', () => {
		const f = rankScene([...courtyard(), ...faults()]).findings.find((x) => x.name === 'Apple giant');
		expect(f.target).toBe(0.08);
		expect(f.fix.scaleBy).toBeCloseTo(0.0267, 3);
		// bottom at 0 before: the pivot (1.5) moves to 0.04 after scaling about it
		expect(1.5 + f.fix.move[1]).toBeCloseTo(0.04, 2);
	});
	test('the tiny bench is scaled up to a real bench and lifted so it still stands', () => {
		const f = rankScene([...courtyard(), ...faults()]).findings.find((x) => x.name === 'Bench tiny');
		expect(f.fix.scaleBy).toBeGreaterThan(20);
		expect(f.fix.move[1]).toBeGreaterThan(0.2);
	});
	test('a group is one thing: only = some uuids judges those, the rest still hold up and collide', () => {
		const r = rankScene([...courtyard(), ...faults()], { only: new Set(['Crate in wall', 'Chest']) });
		expect(r.findings.map((f) => f.name)).toEqual(['Crate in wall']);
		expect(r.judged).toBe(2);
	});
	test('a camera far up is never "floating", text over a lamp is never judged', () => {
		const r = rankScene([...courtyard(), ...faults()]);
		expect(r.findings.some((f) => /Tour|Text/.test(f.name))).toBe(false);
	});
	test('no floor object: sinking below the ground plane (y 0) is a finding; wholly under it is buried', () => {
		const r = rankScene([B('Box', [0, 0.1, 0], [1, 1, 1]), B('Rock', [3, -2, 0], [1, 1, 1]), B('Post', [6, 0.5, 0], [1, 1, 1])]);
		expect(r.findings.find((f) => f.name === 'Box').kind).toBe('sunk');
		expect(r.findings.find((f) => f.name === 'Rock' && f.kind === 'buried').fix.move).toEqual([0, 2.5, 0]);
	});
	test('names: a word picks a real size, a part word ("Fountain ball") does not, plurals count', () => {
		expect(namedSize('Apple giant')).toEqual({ word: 'apple', size: 0.08 });
		expect(namedSize('Fountain ball')).toBeNull();
		expect(namedSize('two Chairs')?.word).toBe('chair');
		expect(namedSize('Lamp 1')).toBeNull();
		expect(namedSize('Door')?.word).toBe('door');
	});
	test('the ground slab itself (top at y 0, floating-point top 1e-9) is never sunk into the ground plane, and needs no fix', () => {
		const g = B('Ground', [0, -0.05, 0], [16, 0.1, 16]);
		g.box.max[1] = 1e-9;
		const r = rankScene([g, B('Crate', [0, 0.3, 0], [0.6, 0.6, 0.6]), B('Chair', [2, 0.45, 0], [0.5, 0.9, 0.5])]);
		expect(r.findings).toEqual([]);
	});
	test('a small seat (2 cm into a slab) and a turned-to-touch neighbour are not findings', () => {
		const r = rankScene([B('Floor', [0, -0.05, 0], [10, 0.1, 10]), B('Crate', [0, 0.28, 0], [0.6, 0.6, 0.6]), B('Crate 2', [0.61, 0.28, 0], [0.6, 0.6, 0.6])]);
		expect(r.findings).toEqual([]);
	});
});
