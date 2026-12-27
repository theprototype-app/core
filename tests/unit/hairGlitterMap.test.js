// Glitter's map beside the colours' in one hair record: both are kept, and both together fit in one message.
import { describe, expect, it } from 'vitest';
import { hairOf, MAP_MOST } from '../../src/lib/hair/hairCore.js';
import { colourRegion, emptyMap, startStroke, writeMap } from '../../src/lib/hair/hairMap.js';

const busy = (/** @type {number} */ seed) => {
	const m = emptyMap(0.5);
	let n = seed;
	const rand = () => ((n = (n * 16807) % 2147483647) - 1) / 2147483646;
	colourRegion(m, 'all', { colours: ['#3a2417', '#c49a55', '#e6397c'] });
	for (let i = 0; i < 60; i++) startStroke(m, { colour: '#' + Math.floor(rand() * 0xffffff).toString(16).padStart(6, '0'), size: 0.2, strength: rand() }).dab([rand() - 0.5, rand() - 0.3, rand() - 0.5], rand());
	return writeMap(m);
};

describe('two maps on one head', () => {
	it('a record keeps both, and each stays under its limit however it is painted', () => {
		const [map, glitter] = [busy(7), busy(99)];
		const hair = hairOf({ style: 'long', map, glitter });
		expect([hair?.map, hair?.glitter]).toEqual([map, glitter]);
		for (const m of [map, glitter]) expect(m?.length).toBeLessThanOrEqual(MAP_MOST);
	});
	it('one part of glitter is a short text', () => {
		const m = emptyMap(0.5);
		colourRegion(m, 'tips', { colour: '#dfe4ee' });
		expect(writeMap(m)?.length).toBeLessThan(3000);
	});
	it('a glitter text that is not one is dropped', () => {
		expect(hairOf({ style: 'long', glitter: 'x'.repeat(50) })?.glitter ?? null).toBeNull();
	});
});
