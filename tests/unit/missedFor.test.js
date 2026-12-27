// WHAT A NEW GUEST MISSED (editStamps.missedFor, behind sessionHandshake.sendMissed): what goes and what waits for a later ask, the
// limits of one guest's asks, and the removals that are told with it.
import { describe, it, expect, beforeEach } from 'vitest';
import { noteEditMessage, clearEditStamps, missedFor, missedRow, MISSED_PARTS, MISSED_ASKS_MAX, MISSED_TOLD, MISSED_SLACK_MS, MISSED_AGAIN_PARTS } from '../../src/lib/editStamps';

const root = (/** @type {string} */ uuid, n = 1) => ({ uuid, children: Array.from({ length: n - 1 }, (_, i) => ({ uuid: uuid + i })) });
const moved = (/** @type {string} */ uuid, at = 500, from = 'maker') => noteEditMessage({ type: 'move', uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, at, { from, holds: () => true });
/** one ask about `maker`; `sent` collects what left @param {any} row @param {any} o */
const ask = (row, o) => missedFor(row, 'maker', o.roots, 100, { asker: 'guest', tell: () => {}, send: (/** @type {string[]} */ ids) => (o.sent?.push(...ids), true), ...o });

describe('missedFor', () => {
	beforeEach(() => clearEditStamps());

	it('an object goes once, and again when that person changed more of it', () => {
		moved('a');
		const row = missedRow(100);
		const o = { roots: [root('a')], sent: [] };
		expect(ask(row, o)).toBe(1);
		expect(ask(row, o)).toBe(0);
		moved('a', 600, 'somebody'); // not their work
		expect(ask(row, o)).toBe(0);
		moved('a', 700);
		expect(ask(row, o)).toBe(1);
		expect(o.sent).toEqual(['a', 'a']);
	});

	it('objects that did not leave are not counted as sent: the next ask brings them', () => {
		const row = missedRow(100);
		moved('a');
		let ok = false;
		const o = { roots: [root('a')], send: () => ok };
		expect(ask(row, o)).toBe(0);
		ok = true;
		expect(ask(row, o)).toBe(1);
		expect(row.parts).toBe(1);
	});

	it('what the guest holds newer waits; the same change stamped a little later there does not', () => {
		const row = missedRow(100);
		moved('a', 500);
		moved('b', 500);
		const o = { roots: [root('a'), root('b')], sent: [], known: { e: [['a', 500 + MISSED_SLACK_MS + 1], ['b', 500 + MISSED_SLACK_MS]] } };
		expect(ask(row, o)).toBe(1);
		expect(o.sent).toEqual(['b']);
		moved('a', 2000, 'guest'); // its change is here now: our copy holds both
		expect(ask(row, o)).toBe(1);
		expect(o.sent).toEqual(['b', 'a']);
	});

	it('what somebody holds waits for a later ask', () => {
		const row = missedRow(100);
		moved('a');
		moved('b');
		const held = new Set(['a0']);
		const o = { roots: [root('a', 2), root('b')], sent: [], ok: (/** @type {string[]} */ ids) => !ids.some((id) => held.has(id)) };
		expect(ask(row, o)).toBe(1);
		held.clear();
		expect(ask(row, o)).toBe(1);
		expect(o.sent).toEqual(['b', 'a']);
	});

	it('what the guest could not take goes again when it asks for it (`again`), and only that', () => {
		const row = missedRow(100);
		moved('a');
		moved('b');
		const o = { roots: [root('a', 2), root('b')], sent: [] };
		expect(ask(row, o)).toBe(2);
		expect(ask(row, o)).toBe(0); // counted as sent
		const asks = row.asks;
		expect(ask(row, { ...o, again: new Set(['a0']) })).toBe(1); // a part of `a` was held there
		expect(o.sent).toEqual(['a', 'b', 'a']);
		expect(row.asks).toBe(asks); // not counted as an ask
		expect(ask(row, { ...o, again: new Set(['nobody']) })).toBe(0);
		expect(row.parts).toBe(5); // ...but in what one guest is sent in all
		// and never past what `again` may bring in all
		row.againParts = MISSED_AGAIN_PARTS - 1;
		expect(ask(row, { ...o, again: new Set(['a0']) })).toBe(0);
	});

	it('one guest gets no more parts than MISSED_PARTS, and no more answers than MISSED_ASKS_MAX', () => {
		const row = missedRow(100);
		moved('big');
		moved('small');
		moved('huge');
		const o = { roots: [root('big', MISSED_PARTS - 10), root('huge', 50), root('small', 10)], sent: [] };
		expect(ask(row, o)).toBe(2);
		expect(o.sent).toEqual(['big', 'small']); // `huge` would pass the limit
		expect(ask(missedRow(100), { ...o, max: 60, sent: [] })).toBe(2); // a page that is not the host sends less: `huge` and `small`
		for (let i = 0; i < MISSED_ASKS_MAX; i++) ask(row, o);
		moved('late');
		expect(ask(row, { ...o, roots: [root('late')] })).toBe(0);
	});

	it('tells what that person removed since, once, and no more than MISSED_TOLD in all', () => {
		const row = missedRow(100);
		noteEditMessage({ type: 'delete', uuid: 'x' }, 500, { from: 'maker', holds: () => true });
		noteEditMessage({ type: 'delete', uuid: 'other' }, 500, { from: 'somebody', holds: () => true });
		/** @type {string[]} */
		const told = [];
		const o = { roots: [], tell: (/** @type {string} */ id) => told.push(id) };
		ask(row, o);
		ask(row, o);
		expect(told).toEqual(['x']);
		for (let i = 0; i < MISSED_TOLD + 5; i++) noteEditMessage({ type: 'delete', uuid: 'r' + i }, 600 + i, { from: 'maker', holds: () => true });
		ask(row, o);
		ask(row, o);
		expect(told.length).toBe(MISSED_TOLD);
	});
});
