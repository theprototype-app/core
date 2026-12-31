import { describe, expect, it } from 'vitest';
import { dragTo, figureOf, pointName, takenBy, unsureOf } from '../../src/lib/rig/addSkeletonCore.js';
import { ADD_SKELETON } from '../../src/lib/rig/addSkeletonDefaults.js';

describe('Add skeleton: the points', () => {
	it('starts the way it was picked', () => {
		expect(ADD_SKELETON).toMatchObject({ points: 'guess', move: 'drag', magnifier: true, names: 'unsure', unsureColour: 'orange', after: ['bones', 'movement', 'keep'] });
	});
	it('lists only the unsure points, in walking order', () => {
		const points = { hip: { sure: 0.4 }, nose: { sure: 0.95 }, shoulder: { sure: 0.59 }, wrist: { sure: 0.6 } };
		expect(unsureOf(points, ['nose', 'shoulder', 'wrist', 'hip'], 0.6)).toEqual(['shoulder', 'hip']);
	});
	it('has a plain name for every point', () => {
		for (const n of ['nose', 'skull', 'earBase', 'earTip', 'neckBase', 'shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe', 'hip', 'knee', 'hock', 'hindPaw', 'hindToe', 'mouth', 'jawTip', 'tail0', 'tail3']) expect(pointName(n)).toMatch(/^[A-Z]/);
	});
	it('joins only points that are there', () => {
		expect(figureOf({ nose: 1, skull: 1, tail0: 1, tail1: 1, neckBase: 1 })).toEqual([['nose', 'skull'], ['skull', 'neckBase'], ['neckBase', 'tail0'], ['tail0', 'tail1']]);
	});
	it('takes the nearest point within reach, never one behind the camera', () => {
		const dots = [{ name: 'a', x: 0, y: 0, seen: true }, { name: 'b', x: 10, y: 0, seen: true }, { name: 'c', x: 12, y: 0, seen: false }];
		expect(takenBy(dots, 12, 0, 30)).toBe('b');
		expect(takenBy(dots, 60, 0, 30)).toBeNull();
	});
});

describe('Add skeleton: a dragged point', () => {
	const side = [0, 0, 1];
	it('keeps a leg point at its own depth', () => {
		expect(dragTo('elbow', [0, 0, 0.05], { from: [0.3, 0.2, 5], dir: [0, 0, -1] }, [0, 0, -1], side)).toEqual([0.3, 0.2, expect.closeTo(0.05, 9)]);
	});
	it('keeps a middle point on the middle, from the side and from the front', () => {
		expect(dragTo('nose', [0.4, 0.5, 0], { from: [0.3, 0.2, 5], dir: [0, 0, -1] }, [0, 0, -1], side)[2]).toBeCloseTo(0, 9);
		const front = dragTo('nose', [0.4, 0.5, 0], { from: [5, 0.6, 0.2], dir: [-1, 0, 0] }, [-1, 0, 0], side);
		expect(front[1]).toBeCloseTo(0.6, 9);
		expect(front[2]).toBeCloseTo(0, 9);
	});
	it('stays where it is when the finger points away from it', () => {
		expect(dragTo('elbow', [0, 0, 0], { from: [0, 0, 5], dir: [0, 0, 1] }, [0, 0, -1], side)).toEqual([0, 0, 0]);
	});
});

describe('a bird in Add skeleton (205 C4)', () => {
	it('names the points of a bird as a bird has them, and joins the wing', async () => {
		const { pointName, figureOf } = await import('../../src/lib/rig/addSkeletonCore.js');
		expect(pointName('nose', true)).toBe('Tip of the beak');
		expect(pointName('nose')).toBe('Nose');
		expect(pointName('wingTip', true)).toBe('Wing tip');
		expect(pointName('hock', true)).toBe('Heel');
		const p = Object.fromEntries(['nose', 'skull', 'neckBase', 'wingShoulder', 'wingElbow', 'wingWrist', 'wingTip', 'tail0', 'hip'].map((n) => [n, { at: [0, 0, 0] }]));
		expect(figureOf(p)).toEqual(expect.arrayContaining([['neckBase', 'wingShoulder'], ['wingWrist', 'wingTip'], ['tail0', 'hip']]));
	});
});
