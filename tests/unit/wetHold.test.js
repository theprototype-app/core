// A Wetness node renews its word every tick. One long picture (a head's hair grows, a program is made) is not a node that stopped; one that stopped lets go, on a
// slow phone and after a hidden tab too.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { driven, zones, lookForWet, noteWet, noteWetZone, runPlayRain, rainShown } from '../../src/lib/weather/wetSources.js';
import { isLocked } from '../../src/stores/sceneStore';

let now = 1000;
const node = () => {
	noteWet({ uuid: 'a' }, 1, true);
	noteWetZone('z', {}, 3, 1, true);
};
/** pictures of this many ms; the node ticks in each, or not */
const draw = (/** @type {number} */ ms, /** @type {number} */ count = 1, ticks = false) => {
	for (let i = 0; i < count; i++) {
		now += ms;
		lookForWet(null, now);
		if (ticks) node();
	}
};
const wet = () => driven.has('a') && zones.has('z');
const dry = () => !driven.has('a') && !zones.has('z');

beforeEach(() => {
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	draw(16, 60, true);
	expect(wet()).toBe(true);
});
afterEach(() => vi.restoreAllMocks());

describe('what a node keeps wet', () => {
	it('stays wet through one long picture', () => {
		draw(1500);
		expect(wet()).toBe(true);
		draw(900, 3, true);
		expect(wet()).toBe(true);
	});
	it('dries when the node is deleted: after 400 ms, on a fast screen too', () => {
		draw(8, 49);
		expect(wet()).toBe(true);
		draw(8, 3);
		expect(dry()).toBe(true);
	});
	it('dries within a second at five pictures a second', () => {
		draw(200, 5, true);
		expect(wet()).toBe(true);
		draw(200, 5);
		expect(dry()).toBe(true);
	});
	it('is wet when a hidden tab comes back, and dries if the node is gone by then', () => {
		draw(60000);
		node();
		draw(16, 30, true);
		expect(wet()).toBe(true);
		draw(60000);
		draw(16, 4);
		expect(dry()).toBe(true);
	});
	it('dries when Play stops', () => {
		isLocked.set(/** @type {any} */ (true));
		expect(runPlayRain(1, 0)).toBe(true);
		isLocked.set(/** @type {any} */ (false));
		expect(rainShown()).toBe(null);
		draw(16, 30);
		expect(dry()).toBe(true);
	});
});
