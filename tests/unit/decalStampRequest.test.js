// @ts-nocheck
// The Stamp Decal node's request, moved out of the Play boot: the same answers as the flow runtime gave.
import { describe, it, expect } from 'vitest';
import { stampRequestOf } from '../../src/lib/decalStamp.js';

const hit = { point: [1, 2, 3], normal: [0, 0, 1], other: 'wall' };
describe('stampRequestOf', () => {
	it('marks what the wired impact hit, with the node\'s defaults', () => {
		expect(stampRequestOf('n:1.000', {}, hit, 'me')).toEqual({ id: 'n:1.000', target: 'wall', point: [1, 2, 3], normal: [0, 0, 1], source: '', size: 0.4, depth: 0.3, life: 10, cap: 64 });
	});
	it('a wired point wins, faces up by default and lands on the owner', () => {
		expect(stampRequestOf('n', { point: ['4', 5, 6, 7], size: 2 }, hit, 'me')).toMatchObject({ target: 'me', point: [4, 5, 6], normal: [0, 1, 0], size: 2 });
		expect(stampRequestOf('n', { point: [4, 5, 6], normal: [1, 0, 0], target: 't' }, hit, 'me')).toMatchObject({ target: 't', normal: [1, 0, 0] });
	});
	it('nowhere to stamp: no contact, the ground, a player', () => {
		expect(stampRequestOf('n', {}, undefined, 'me')).toBe(null);
		expect(stampRequestOf('n', {}, { ...hit, other: '' }, 'me')).toBe(null);
		expect(stampRequestOf('n', {}, { ...hit, other: 'player' }, 'me')).toBe(null);
		expect(stampRequestOf('n', { target: '-None-' }, hit, 'me').target).toBe('wall');
		expect(stampRequestOf('x'.repeat(90), {}, hit, '').id.length).toBe(64);
	});
});
