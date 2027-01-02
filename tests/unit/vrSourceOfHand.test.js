// which input source a hand has: the one its controller slot holds, not the first of the session's list by name (vr/core.js)
import { describe, it, expect } from 'vitest';
import { sourceOfHand } from '../../src/lib/vr/core.js';

/** @param {any[]} listed @param {any[]} slots @returns {any} */
const renderer = (listed, slots) => ({ xr: { getSession: () => ({ inputSources: listed }), getController: (/** @type {number} */ i) => ({ userData: slots[i] ?? {} }) } });
const hand = { handedness: 'right', hand: {} };
const lying = { handedness: 'right', hand: null };
const left = { handedness: 'left', hand: null };

describe('the input source of a hand', () => {
	it('is the one its slot holds when the list names two for that hand', () => {
		const r = renderer([lying, hand, left], [{ handedness: 'left', source: left }, { handedness: 'right', source: hand }]);
		expect(sourceOfHand('right', r)).toBe(hand);
		expect(sourceOfHand('left', r)).toBe(left);
	});
	it('a slot whose source left the session does not count: the list answers', () => {
		const gone = { handedness: 'right', hand: {} };
		expect(sourceOfHand('right', renderer([lying], [{ handedness: 'right', source: gone }]))).toBe(lying);
	});
	it('with no slot stamped yet the list answers, and nothing is null', () => {
		expect(sourceOfHand('right', renderer([lying, hand], []))).toBe(lying);
		expect(sourceOfHand('left', renderer([hand], []))).toBe(null);
		expect(sourceOfHand(null, renderer([hand], []))).toBe(null);
		expect(sourceOfHand('right', { xr: { getSession: () => null } })).toBe(null);
	});
});
