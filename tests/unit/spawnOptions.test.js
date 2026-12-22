// @ts-nocheck
// The Spawn node's options, moved out of the Play boot: the same values as the flow runtime gave.
import { describe, it, expect } from 'vitest';
import { spawnOptionsOf } from '../../src/lib/spawnOptions.js';

describe('spawnOptionsOf', () => {
	it('reads the dials, and a wired vector over them', () => {
		expect(spawnOptionsOf({ x: 1, y: '2', count: 3, maxAlive: 9, interval: 0.5, spread: 1 })).toEqual({ at: [1, 2, 0], count: 3, maxAlive: 9, interval: 0.5, spread: 1 });
		expect(spawnOptionsOf({ x: 1, at: [4, 5, 6] }).at).toEqual([4, 5, 6]);
	});
	it('takes a wired place only when it is one', () => {
		expect(spawnOptionsOf({ position: [1, 2, 3] }).position).toEqual([1, 2, 3]);
		for (const bad of [undefined, [1, 2], [1, 'x', 3], 'xyz']) expect('position' in spawnOptionsOf({ position: bad })).toBe(false);
	});
});
