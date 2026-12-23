// Roadmap 110 (110-data-eyes): the picture fallbacks of screenshot, the part with no renderer (screenshotCore.js).
import { describe, it, expect } from 'vitest';
import { planShot, planExtras, boxEdges, dimLines, dimLabel } from '../../src/lib/agent/screenshotCore.js';

/** @param {any} opts */
const extras = (opts) => {
	const plan = planShot(opts, 16 / 9);
	if (plan.problem !== null) throw new Error(plan.problem);
	return planExtras(opts, plan);
};

describe('planExtras', () => {
	it('nothing asked: a shaded perspective frame of everything', () => {
		expect(extras({ view: 'iso' })).toEqual({ problem: null, shading: 'shaded', ortho: false, dims: false, selection: false, only: null, compare: false, words: false });
	});

	it('shading wireframe, projection ortho (or orthographic), dims and selection', () => {
		expect(extras({ view: 'top', shading: 'Wireframe', projection: 'orthographic', dims: true, selection: true })).toMatchObject({ shading: 'wireframe', ortho: true, dims: true, selection: true });
		expect(extras({ view: 'top', projection: 'ortho' })).toMatchObject({ ortho: true });
	});

	it('only: true is the subject, an array is those objects', () => {
		expect(extras({ view: 'focus', uuid: 'a', only: true })).toMatchObject({ only: ['a'] });
		expect(extras({ view: 'iso', only: ['a', 'b', 'a'] })).toMatchObject({ only: ['a', 'b'] });
		expect(extras({ view: 'iso', only: false })).toMatchObject({ only: null });
	});

	it('refuses with what to send', () => {
		expect(extras({ view: 'iso', shading: 'xray' }).problem).toBe('shading is "shaded" (default), "studio" (neutral light, plain backdrop), "grey" (the form alone) or "wireframe"');
		expect(extras({ view: 'iso', projection: 'fisheye' }).problem).toBe('projection is "perspective" (default) or "ortho"');
		expect(extras({ view: 'iso', only: true }).problem).toContain('give uuid or uuids');
		expect(extras({ view: 'iso', only: 'a' }).problem).toBe('only is true (just the subject) or [uuids]');
		expect(extras({ view: 'camera', uuid: 'cam', projection: 'ortho' }).problem).toContain("that camera's own lens");
	});
});

describe('the drawing of dims', () => {
	it('a box has twelve edges', () => {
		const edges = boxEdges([0, 0, 0], [1, 2, 3]);
		expect(edges).toHaveLength(12);
		const lengths = edges.map(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).sort();
		expect(lengths).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
	});

	it('three lines from the bottom corner nearest the eye: width, height, depth', () => {
		const lines = dimLines([0, 0, 0], [1, 2, 3], [5, 4, 9]);
		expect(lines.map((l) => [l.name, l.axis, l.value])).toEqual([['width', 'x', 1], ['height', 'y', 2], ['depth', 'z', 3]]);
		// the eye is past max x and max z: the corner is [1, 0, 3]
		expect(lines.every((l) => l.from.join() === '1,0,3')).toBe(true);
		expect(lines.map((l) => l.to)).toEqual([[0, 0, 3], [1, 2, 3], [1, 0, 0]]);
	});

	it('labels read as on a drawing', () => {
		expect([dimLabel(1.1), dimLabel(2), dimLabel(0.35), dimLabel(0.02), dimLabel(0.004)]).toEqual(['1.1 m', '2 m', '35 cm', '2 cm', '4 mm']);
	});
});
