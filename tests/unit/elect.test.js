// @ts-nocheck
// NET-09: the one "who decides" leaf, and proof that the callers moved onto it decide as before.
import { describe, expect, it } from 'vitest';
import { elect, idList, isLower, lowestId, narrowPool, pickByTiers, presentIds } from '../../src/lib/elect.js';
import { pickAuthority } from '../../src/lib/kit/authority.js';
import { pickSuccessor } from '../../src/lib/simSuccessor.js';
import { isExternalWriter } from '../../src/lib/sharedTextCore.js';
import { legacyPickAuthority, legacyPickSuccessor } from './fixtures/electLegacy.js';

describe('elect leaf', () => {
	it('lowest id, ids normalised', () => {
		expect(lowestId(['c', null, 'a', '', 'b'])).toBe('a');
		expect(lowestId([])).toBe(null);
		expect(idList([0, 'x', undefined, 5])).toEqual(['x', '5']);
		expect(isLower('a', 'b')).toBe(true);
		expect(isLower('b', 'a')).toBe(false);
	});

	it('a soft step that would empty the pool is skipped, a strict one ends with its reason', () => {
		expect(narrowPool(['a', 'b'], [{ drop: ['a', 'b'] }]).stages).toEqual([['a', 'b'], ['a', 'b']]);
		expect(narrowPool(['a', 'b'], [{ drop: ['a', 'b'], strict: true, why: 'gone' }]).why).toBe('gone');
		expect(narrowPool([], []).why).toBe('empty');
		const thrower = () => {
			throw new Error('x');
		};
		expect(narrowPool(['a', 'b'], [{ keep: thrower, strict: true, why: 'none' }]).why).toBe('none');
	});

	it('tiers in order: a named peer while in the pool, then a test, then the lowest id', () => {
		const stages = [['a', 'b', 'c'], ['b', 'c']];
		expect(pickByTiers(stages, [{ id: 'a' }, { when: (id) => id === 'c' }])).toBe('c');
		expect(pickByTiers(stages, [{ id: 'a', stage: 0 }])).toBe('a');
		expect(pickByTiers(stages, [{ id: null }])).toBe('b');
		expect(elect({ pool: ['z', 'y'], tiers: [] })).toEqual({ pick: 'y', pool: ['y', 'z'], why: null });
	});

	it('present set: me in unless my signalling is down, the one that left out', () => {
		expect(presentIds({ me: 'm', peers: ['a', 'g'], gone: 'g' }).sort()).toEqual(['a', 'm']);
		expect(presentIds({ me: 'm', peers: ['a', 'm'], selfOffline: true })).toEqual(['a']);
	});

	it('shared text writer: the lowest holder, us included', () => {
		expect(isExternalWriter(['b', 'c'], 'a')).toBe(true);
		expect(isExternalWriter(['a', 'c'], 'b')).toBe(false);
		expect(isExternalWriter([], '')).toBe(false);
	});
});

// Seeded random facts: the moved callers must give the same verdict as their code before NET-09.
function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}
const IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
function some(r, p) {
	return IDS.filter(() => r() < p);
}
function pickOne(r) {
	const v = r();
	return v < 0.25 ? null : v < 0.3 ? '' : IDS[Math.floor(r() * IDS.length)];
}
function roleFn(r) {
	if (r() < 0.3) return null;
	const roles = Object.fromEntries(IDS.map((id) => [id, ['viewer', 'editor', 'admin', null][Math.floor(r() * 4)]]));
	const throws = r() < 0.1 ? pickOne(r) : null;
	return (id) => {
		if (id === throws) throw new Error('roles not ready');
		return roles[id];
	};
}

describe('callers decide as before (random facts)', () => {
	it('kit authority', () => {
		const r = rng(9);
		for (let i = 0; i < 4000; i++) {
			const facts = {
				me: pickOne(r),
				peers: some(r, 0.5),
				host: pickOne(r),
				initiator: pickOne(r),
				incumbent: pickOne(r),
				agents: some(r, 0.3),
				roleOf: roleFn(r),
				away: some(r, 0.3)
			};
			expect(pickAuthority(facts)).toBe(legacyPickAuthority(facts));
		}
	});

	it('physics successor', () => {
		const r = rng(17);
		for (let i = 0; i < 4000; i++) {
			const inPlay = new Set(some(r, 0.7));
			const facts = {
				me: pickOne(r),
				peers: some(r, 0.5),
				gone: pickOne(r),
				playing: r() < 0.2 ? null : (id) => inPlay.has(id),
				agents: some(r, 0.2),
				roleOf: roleFn(r),
				selfOffline: r() < 0.15,
				away: some(r, 0.3),
				paused: r() < 0.5,
				pausedTakers: some(r, 0.4),
				olderStarts: r() < 0.3
			};
			expect(pickSuccessor(facts)).toEqual(legacyPickSuccessor(facts));
		}
	});
});
