import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
	sessionSeed,
	sessionSeedState,
	sessionSeedWire,
	loadSessionSeed,
	mergeSessionSeed,
	forgetSessionSeed,
	onSessionSeed,
	seedValueOf,
	seedWins,
	nodeSeedOf
} from '../../src/lib/sessionSeed.js';

// LIB-01 (c): one session seed. Minted on first use, brought by a save, adopted from peers under one
// total order, so a late joiner and a reloaded save roll what the session rolls.

beforeEach(() => {
	forgetSessionSeed();
	vi.useRealTimers();
});

describe('the seed a tab holds', () => {
	it('none until first use; then one stable non-zero uint32', () => {
		expect(sessionSeedState()).toBe(null);
		expect(sessionSeedWire()).toBe(null);
		const v = sessionSeed();
		expect(seedValueOf(v)).toBe(v);
		expect(sessionSeed()).toBe(v);
		expect(/** @type {any} */ (sessionSeedState()).at).toBeLessThan(0);
	});

	it('a save brings its seed; a save without one leaves the session seed alone', () => {
		const mine = sessionSeed();
		expect(loadSessionSeed(undefined)).toBe(false);
		expect(loadSessionSeed('12')).toBe(false);
		expect(loadSessionSeed(0)).toBe(false);
		expect(loadSessionSeed(1.5)).toBe(false);
		expect(sessionSeed()).toBe(mine);
		expect(loadSessionSeed(4242)).toBe(true);
		expect(sessionSeed()).toBe(4242);
		expect(/** @type {any} */ (sessionSeedState()).at).toBeGreaterThan(0);
	});

	it('listeners hear mint, load and adopt', () => {
		/** @type {string[]} */
		const heard = [];
		const off = onSessionSeed((s, why) => heard.push(why + ':' + s.value));
		const v = sessionSeed();
		loadSessionSeed(7);
		mergeSessionSeed([9, Date.now() + 1000]);
		off();
		loadSessionSeed(8);
		expect(heard).toEqual(['mint:' + v, 'load:7', 'adopt:9']);
	});
});

describe('two seeds settle the same way on every peer', () => {
	it('a tab with no seed adopts whatever it is sent (the late joiner)', () => {
		expect(mergeSessionSeed([555, -1000])).toBe('adopted');
		expect(sessionSeed()).toBe(555);
	});

	it('minted against minted: the EARLIER mint wins, whoever hears it', () => {
		const host = { value: 10, at: -1000 };
		const joiner = { value: 20, at: -5000 }; // minted later
		expect(seedWins(host, joiner)).toBe(true);
		expect(seedWins(joiner, host)).toBe(false);
		mergeSessionSeed([joiner.value, joiner.at]);
		expect(mergeSessionSeed([host.value, host.at])).toBe('adopted');
		expect(mergeSessionSeed([joiner.value, joiner.at])).toBe('kept');
		expect(sessionSeed()).toBe(10);
	});

	it('a loaded seed beats any minted one; a later load beats an earlier load', () => {
		mergeSessionSeed([10, -1000]);
		expect(mergeSessionSeed([30, 2000])).toBe('adopted');
		expect(mergeSessionSeed([10, -1])).toBe('kept');
		expect(mergeSessionSeed([40, 3000])).toBe('adopted');
		expect(mergeSessionSeed([30, 2000])).toBe('kept');
		expect(sessionSeed()).toBe(40);
	});

	it('the same `at`: the smaller value; the same value: nothing changes but the stronger `at` is kept', () => {
		mergeSessionSeed([50, 100]);
		expect(mergeSessionSeed([60, 100])).toBe('kept');
		expect(mergeSessionSeed([40, 100])).toBe('adopted');
		expect(mergeSessionSeed([40, 900])).toBe('same');
		expect(sessionSeedWire()).toEqual([40, 900]);
		expect(mergeSessionSeed([40, 5])).toBe('same');
		expect(sessionSeedWire()).toEqual([40, 900]);
	});

	it('the order is total: any two peers that exchange seeds end on one', () => {
		const seeds = [
			{ value: 5, at: -300 },
			{ value: 6, at: -200 },
			{ value: 7, at: 100 },
			{ value: 3, at: 100 },
			{ value: 9, at: 400 }
		];
		for (const a of seeds)
			for (const b of seeds) {
				if (a === b) continue;
				expect(seedWins(a, b)).toBe(!seedWins(b, a));
			}
	});

	it('what is not a seed is refused and changes nothing', () => {
		for (const bad of [null, 5, [], [0, 1], [-1, 1], [1.5, 1], [2 ** 32, 1], ['7', 1], [7], [7, NaN], [7, 'x'], [7, Infinity]]) expect(mergeSessionSeed(bad)).toBe('bad');
		expect(sessionSeedState()).toBe(null);
	});
});

describe('nodeSeedOf', () => {
	it('PINNED VALUES: changing the hash changes every roll in every save', () => {
		expect([nodeSeedOf(1, 'a'), nodeSeedOf(1, 'b'), nodeSeedOf(2, 'a'), nodeSeedOf(123456789, 'node-1'), nodeSeedOf(0xffffffff, '')]).toMatchInlineSnapshot(`
			[
			  194382013,
			  1293471034,
			  534878030,
			  3835127744,
			  1774668609,
			]
		`);
	});

	it('an unsigned 32-bit integer for any id', () => {
		for (const id of ['', 'x', 'ünï', 'a'.repeat(500)]) {
			const s = nodeSeedOf(77, id);
			expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
		}
	});
});
