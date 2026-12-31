// WHAT A NEW GUEST MISSED (editStamps.missedFor, behind sessionHandshake.sendMissed): the limits of one guest's asks, what counts as sent, and the
// removals that are told with it.
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, clearEditStamps, missedFor, missedRow, MISSED_PARTS, MISSED_ASKS_MAX } from '../../src/lib/editStamps';

const root = (/** @type {string} */ uuid, n = 1) => ({ uuid, ids: [uuid, ...Array.from({ length: n - 1 }, (_, i) => uuid + i)] });
const make = (/** @type {string} */ uuid) => noteEditMessage({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, 500, { from: 'maker', holds: () => true });
/** one ask about `maker` @param {any} row @param {{roots: any[], heal: (id: string) => boolean, tell: (id: string) => void}} o */
const ask = (row, o) => missedFor(row, 'maker', o.roots, 100, o.heal, o.tell);

describe('missedFor', () => {
	beforeEach(() => clearEditStamps());

	it('an object goes once', () => {
		make('a');
		const sentTo = /** @type {string[]} */ ([]), row = missedRow(100);
		const over = { roots: [root('a')], heal: (/** @type {string} */ id) => (sentTo.push(id), true), tell: () => {} };
		expect(ask(row, over)).toBe(1);
		expect(ask(row, over)).toBe(0);
		expect(sentTo).toEqual(['a']);
	});

	it('an object that did not leave is not counted as sent: the next ask brings it', () => {
		const row = missedRow(100);
		make('a');
		let ok = false;
		const over = { roots: [root('a')], heal: () => ok, tell: () => {} };
		expect(ask(row, over)).toBe(0);
		ok = true;
		expect(ask(row, over)).toBe(1);
	});

	it('one guest gets no more parts than its limit for our edits takes, and no more answers than MISSED_ASKS_MAX', () => {
		const row = missedRow(100);
		make('big');
		make('small');
		make('huge');
		const sentTo = /** @type {string[]} */ ([]);
		const over = { roots: [root('big', MISSED_PARTS - 10), root('huge', 50), root('small', 10)], heal: (/** @type {string} */ id) => (sentTo.push(id), true), tell: () => {} };
		expect(ask(row, over)).toBe(2);
		expect(sentTo).toEqual(['big', 'small']); // `huge` would pass the limit
		for (let i = 0; i < MISSED_ASKS_MAX; i++) ask(row, over);
		make('late');
		expect(ask(row, { ...over, roots: [root('late')] })).toBe(0);
	});

	it('tells what that person removed since, once', () => {
		const row = missedRow(100);
		noteEditMessage({ type: 'delete', uuid: 'x' }, 500, { from: 'maker', holds: () => true });
		noteEditMessage({ type: 'delete', uuid: 'other' }, 500, { from: 'somebody', holds: () => true });
		const told = /** @type {string[]} */ ([]);
		const over = { roots: [], heal: () => true, tell: (/** @type {string} */ id) => told.push(id) };
		ask(row, over);
		ask(row, over);
		expect(told).toEqual(['x']);
	});
});
