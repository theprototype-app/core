import { describe, it, expect } from 'vitest';
import { createKit } from '../../src/lib/kit/core.js';
import { KIT_PIECES } from '../../src/lib/kit/index.js';

// Who a request that arrives over a link acts for. `from` may name somebody else (a node action is asked FOR the
// peer whose event it was: kitNodeFrom.test.js), so it is kept when it names a person of the session, and reads
// as the asker's own when nobody has that name.
/** @param {string[] | null} people null = a host that cannot say who is here */
function authority(people) {
	let t = 1000;
	return createKit(
		{ me: () => 'A', now: () => (t += 10), send: () => {}, isAuthority: () => true, ...(people ? { knows: (/** @type {string} */ id) => people.includes(id) } : {}) },
		KIT_PIECES
	);
}
const add = (/** @type {string} */ rid, /** @type {any} */ from) => ({ type: 'kitreq', rid, piece: 'score', op: 'add', args: [1], ...(from === undefined ? {} : { from }) });
const rows = (/** @type {any} */ k) => Object.keys(k.doc().slices.score.players ?? {}).sort();

describe('a kit request over a link: who it acts for', () => {
	it('a name of the session is kept (C asks FOR B, and for the authority itself)', () => {
		const k = authority(['A', 'B', 'C']);
		expect(k.receive(add('r1', 'B'), 'C')).toBe(true);
		expect(k.receive(add('r2', 'A'), 'C')).toBe(true);
		expect(rows(k)).toEqual(['A', 'B']);
	});

	it('a name nobody has counts for the asker', () => {
		const k = authority(['A', 'B', 'C']);
		expect(k.receive(add('r1', 'nobody-here'), 'C')).toBe(true);
		expect(rows(k)).toEqual(['C']);
	});

	it('the asker naming itself, and a node collect asked for B, are untouched', () => {
		const k = authority(['A', 'B', 'C']);
		k.receive(add('r1', 'C'), 'C');
		k.receive({ type: 'kitreq', rid: 'node:n1:5', piece: 'pickups', op: 'collect', args: ['coin-1', 1], from: 'B' }, 'C');
		expect(rows(k)).toContain('C');
		expect(k.doc().slices.pickups.taken['coin-1'].by).toBe('B');
	});

	it('a host that cannot say who is here changes nothing (counterfactual for the rule)', () => {
		const k = authority(null);
		k.receive(add('r1', 'nobody-here'), 'C');
		expect(rows(k)).toEqual(['nobody-here']);
	});

	it('a request with no link named changes nothing', () => {
		const k = authority(['A']);
		k.receive(add('r1', 'nobody-here'));
		expect(rows(k)).toEqual(['nobody-here']);
	});
});
