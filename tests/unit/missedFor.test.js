// WHAT A NEW GUEST MISSED (editStamps.missedFor, behind sessionHandshake.sendMissed): what goes and what waits for a later ask, the
// limits of one guest's asks, and the removals that are told with it.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	noteEditMessage,
	clearEditStamps,
	missedFor,
	missedRow,
	missedWait,
	missedNext,
	missedWaiting,
	missedStill,
	MISSED_WAIT_MAX_MS,
	walkTree,
	changedByPeer,
	MISSED_PARTS,
	MISSED_ASKS_MAX,
	MISSED_TOLD,
	MISSED_SLACK_MS,
	MISSED_AGAIN_PARTS,
	MISSED_AGAIN_MAX,
	MISSED_AGAIN_GAP_MS,
	MISSED_AGAIN_WAIT,
	MISSED_ASK_GAP_MS,
	MISSED_PEOPLE
} from '../../src/lib/editStamps';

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

	it('a big object past what `again` may bring uses up nothing: the smaller ones still go', () => {
		const row = missedRow(100);
		moved('big');
		moved('s1');
		moved('s2');
		const o = { roots: [root('big', MISSED_AGAIN_PARTS + 1), root('s1', 3), root('s2', 3)], sent: [] };
		expect(ask(row, o)).toBe(3);
		o.sent.length = 0;
		expect(ask(row, { ...o, again: new Set(['big0', 's10']) })).toBe(1);
		expect(o.sent).toEqual(['s1']);
		expect(row.againParts).toBe(3); // only what really left
		expect(ask(row, { ...o, again: new Set(['big0', 's20']) })).toBe(1);
		expect(row.againParts).toBe(6);
		// nothing left: nothing counted
		expect(ask(row, { ...o, again: new Set(['s20']), send: () => false })).toBe(0);
		expect(row.againParts).toBe(6);
	});
});

describe('the scene is read once for an ask about many people', () => {
	beforeEach(() => clearEditStamps());
	/** a tree that counts how often each object's children are read @param {string} uuid @param {any[]} kids @param {{n: number}} reads */
	const counted = (uuid, kids, reads) => ({
		uuid,
		get children() {
			reads.n++;
			return kids;
		}
	});

	it('64 people: one walk, and each gets what a walk of their own gives', () => {
		const reads = { n: 0 };
		const people = Array.from({ length: MISSED_PEOPLE }, (_, i) => 'p' + i);
		const plain = [];
		const roots = [];
		for (let r = 0; r < 8; r++) {
			const kids = Array.from({ length: 8 }, (_, k) => ({ uuid: `r${r}k${k}`, children: [{ uuid: `r${r}k${k}x` }] }));
			roots.push(counted('r' + r, kids, reads));
			plain.push({ uuid: 'r' + r, children: kids });
		}
		// everybody moved a part of their own; a few changed a root, two people the same part, one a part under a changed part
		people.forEach((who, i) => moved(`r${i % 8}k${(i >> 3) % 8}${i % 3 ? '' : 'x'}`, 500 + i, who));
		moved('r1', 700, 'p5');
		moved('r2', 90, 'p6'); // before the guest came
		moved('r3k3', 800, 'p7');
		moved('r3k3', 810, 'p8');
		moved('r3k3x', 820, 'p9');
		const tree = walkTree(roots);
		expect(reads.n).toBe(8);
		const row = missedRow(100);
		const sent = /** @type {Record<string, string[]>} */ ({});
		for (const who of people) missedFor(row, who, tree, 100, { asker: 'guest', tell: () => {}, send: (ids) => ((sent[who] = ids), true) });
		expect(reads.n).toBe(8); // not read again, for any of them
		for (const who of people) {
			const alone = changedByPeer(who, plain, 100, 'guest');
			expect(changedByPeer(who, tree, 100, 'guest')).toEqual(alone);
			expect(sent[who] ?? []).toEqual(alone.map((n) => n.uuid));
			expect(alone.length).toBeGreaterThan(0);
		}
	});
});

describe('asks take turns (missedWait, missedNext)', () => {
	/** answers everything whose turn it is at `now` @param {any} row @param {number} now */
	const turns = (row, now) => {
		const out = [];
		for (;;) {
			const next = missedNext(row, now);
			if (!next || 'wait' in next) return { out, wait: next?.wait };
			out.push(next);
		}
	};

	it('the first ask is answered at once; one that comes too early waits and is never dropped', () => {
		const row = missedRow(100);
		missedWait(row, 'a', null, undefined, 1000);
		expect(turns(row, 1000)).toEqual({ out: [{ from: 'a', known: null }], wait: undefined });
		missedWait(row, 'b', null, undefined, 1005);
		missedWait(row, 'c', null, undefined, 1005);
		expect(turns(row, 1010)).toEqual({ out: [], wait: MISSED_ASK_GAP_MS - 10 });
		expect(turns(row, 1000 + MISSED_ASK_GAP_MS).out).toEqual([{ from: 'b', known: null }]);
		expect(turns(row, 1000 + MISSED_ASK_GAP_MS + 1)).toEqual({ out: [], wait: MISSED_ASK_GAP_MS - 1 });
		expect(turns(row, 1000 + 2 * MISSED_ASK_GAP_MS).out).toEqual([{ from: 'c', known: null }]);
		expect(missedNext(row, 5000)).toBe(null);
	});

	it('a flood of asks: about four answers a second, each person once, with the newest `known`', () => {
		const row = missedRow(100);
		const got = [];
		for (let t = 0; t < 1000; t += 5) {
			missedWait(row, 'p' + (t % 3), { e: [['x', t]] }, undefined, t);
			got.push(...turns(row, t).out);
		}
		expect(got.length).toBe(1000 / MISSED_ASK_GAP_MS);
		expect(row.wait.size).toBe(3);
		const rest = turns(row, 5000).out;
		expect(rest.length).toBe(1); // one a turn, however late
		expect(/** @type {any} */ (rest[0]).known.e[0][1]).toBeGreaterThanOrEqual(985); // the newest ask about that person
		// more people than are ever answered about do not make the line longer
		for (let i = 0; i < MISSED_PEOPLE + 10; i++) missedWait(row, 'q' + i, null, undefined, 5000);
		expect(row.wait.size).toBe(MISSED_PEOPLE);
		// one that waited too long is left out (the guest asks again): its answer would come outside the guest's window
		expect(turns(row, 5000 + MISSED_WAIT_MAX_MS + 1)).toEqual({ out: [], wait: undefined });
	});

	it('an `again` ask that comes too early is held until its time, its ids kept', () => {
		const row = missedRow(100);
		missedWait(row, '', { e: [['a', 1]] }, ['a', 'b'], 1000);
		expect(turns(row, 1000).out).toEqual([{ from: '', known: { e: [['a', 1]] }, again: ['a', 'b'] }]);
		missedWait(row, '', { e: [['c', 2]] }, ['c'], 1100);
		missedWait(row, '', { e: [['c', 3]] }, ['d', 'c'], 1200);
		expect(turns(row, 1000 + MISSED_AGAIN_GAP_MS - 200)).toEqual({ out: [], wait: 200 });
		// an ordinary ask does not wait for it
		missedWait(row, 'p', null, undefined, 1700);
		expect(turns(row, 1000 + MISSED_AGAIN_GAP_MS - 200).out).toEqual([{ from: 'p', known: null }]);
		const late = turns(row, 1000 + MISSED_AGAIN_GAP_MS + MISSED_ASK_GAP_MS);
		expect(late.out).toEqual([{ from: '', known: { e: [['c', 3]] }, again: ['c', 'd'] }]); // with what the guest said it holds
		expect(row.again).toBe(2);
		expect(row.waitKnown).toBe(undefined);
	});

	it('an `again` ask waits no longer than an ordinary one: past that it is dropped, not answered late', () => {
		const row = missedRow(100);
		missedWait(row, '', { e: [['e', 1]] }, ['e'], 5000);
		expect(missedWaiting(row, 5000 + MISSED_WAIT_MAX_MS)).toBe(true);
		expect(turns(row, 5000 + MISSED_WAIT_MAX_MS + 1)).toEqual({ out: [], wait: undefined });
		expect(row.waitAgain.size).toBe(0);
		expect(row.again).toBe(0); // nothing was answered, so none of the guest's asks is used up
		// a later ask is answered as ever
		missedWait(row, '', null, ['f'], 5000 + MISSED_WAIT_MAX_MS + 10);
		expect(turns(row, 5000 + MISSED_WAIT_MAX_MS + 10).out).toEqual([{ from: '', known: null, again: ['f'] }]);
	});

	it('`again` is answered MISSED_AGAIN_MAX times, and so many ids wait at most', () => {
		const row = missedRow(100);
		let n = 0;
		for (let t = 0; t < 40; t++) {
			missedWait(row, '', null, ['i' + t], t * 1000);
			n += turns(row, t * 1000).out.length;
		}
		expect(n).toBe(MISSED_AGAIN_MAX);
		expect(row.waitAgain.size).toBe(0);
		const other = missedRow(100);
		missedWait(other, '', null, Array.from({ length: MISSED_AGAIN_WAIT + 50 }, (_, i) => 'j' + i), 0);
		expect(other.waitAgain.size).toBe(MISSED_AGAIN_WAIT);
	});
});

describe('an ask that waited is checked again at every turn (missedStill)', () => {
	/** the turns as sessionHandshake.js missedTurns takes them: the check first, then whose turn it is, then the scene is read
	 * @param {any} row @param {number} now @param {{sent: string[], gone: string[]}} o */
	const turns = (row, now, o) => {
		for (;;) {
			if (!missedStill(row)) return;
			const next = missedNext(row, now);
			if (!next || 'wait' in next) return;
			missedFor(row, next.from, [root('a'), root('b')], 100, { asker: 'guest', tell: (/** @type {string} */ id) => o.gone.push(id), send: (/** @type {string[]} */ ids) => (o.sent.push(...ids), true) });
		}
	};
	/** a row that answered `first` at 1000 and has an ask about `maker` waiting for its turn @param {() => boolean} ok */
	const waiting = (ok) => {
		const row = missedRow(100);
		row.ok = ok;
		const o = { sent: /** @type {string[]} */ ([]), gone: /** @type {string[]} */ ([]) };
		missedWait(row, 'first', null, undefined, 1000);
		turns(row, 1000, o);
		moved('a');
		noteEditMessage({ type: 'delete', uuid: 'z' }, 500, { from: 'maker', holds: () => true });
		missedWait(row, 'maker', null, undefined, 1005);
		turns(row, 1010, o);
		expect(row.wait.size).toBe(1);
		expect(o).toEqual({ sent: [], gone: [] });
		return { row, o };
	};
	beforeEach(() => clearEditStamps());

	it('still true at its turn: the ask is answered as before', () => {
		const { row, o } = waiting(() => true);
		turns(row, 1000 + MISSED_ASK_GAP_MS, o);
		expect(o).toEqual({ sent: ['a'], gone: ['z'] });
	});

	it('not true any more at its turn: the line is dropped, nothing is sent, no removal is told', () => {
		let ok = true;
		const { row, o } = waiting(() => ok);
		ok = false;
		turns(row, 1000 + MISSED_ASK_GAP_MS, o);
		expect(o).toEqual({ sent: [], gone: [] });
		expect(missedWaiting(row, 1000 + MISSED_ASK_GAP_MS)).toBe(false);
	});

	it('true again later: the old line does not wake; a new ask is answered', () => {
		let ok = true;
		const { row, o } = waiting(() => ok);
		ok = false;
		turns(row, 1000 + MISSED_ASK_GAP_MS, o);
		ok = true;
		turns(row, 1000 + 4 * MISSED_ASK_GAP_MS, o);
		expect(o).toEqual({ sent: [], gone: [] });
		missedWait(row, 'maker', null, undefined, 3000);
		turns(row, 3000, o);
		expect(o).toEqual({ sent: ['a'], gone: ['z'] });
	});

	it('ids that wait to go once more are dropped with the line', () => {
		let ok = true;
		const row = missedRow(100);
		row.ok = () => ok;
		missedWait(row, '', { e: [['a', 1]] }, ['a'], 1000);
		ok = false;
		expect(missedStill(row)).toBe(false);
		expect(row.waitAgain.size).toBe(0);
		expect(row.waitKnown).toBe(undefined);
		ok = true;
		expect(missedNext(row, 9000)).toBe(null);
	});

	it('a row nobody gave a check stays as it was', () => {
		const row = missedRow(100);
		missedWait(row, 'maker', null, undefined, 1000);
		expect(missedStill(row)).toBe(true);
		expect(row.wait.size).toBe(1);
	});

	it('the page asks it at every turn before the scene is read, and the ask hands the check in', () => {
		const hs = readFileSync(new URL('../../src/lib/sessionHandshake.js', import.meta.url), 'utf8');
		const body = hs.slice(hs.indexOf('function missedTurns('), hs.indexOf('function missedAnswer('));
		const loop = body.slice(body.indexOf('for (;;)'));
		expect(loop.indexOf('missedStill(row)')).toBeGreaterThan(-1);
		expect(loop.indexOf('missedStill(row)')).toBeLessThan(loop.indexOf('missedNext('));
		expect(loop.indexOf('missedStill(row)')).toBeLessThan(loop.indexOf('missedAnswer('));
		expect(/export function sendMissed\(conn, from, known, again, ok\)[\s\S]{0,600}row\.ok = ok;/.test(hs)).toBe(true);
		const ap = readFileSync(new URL('../../src/lib/wire/apply.js', import.meta.url), 'utf8');
		const ask = ap.slice(ap.indexOf('\tgetmissed(self, conn, data, dispatch) {')).split('\n\t},')[0];
		expect(/const ok = \(\) => !privacySplit\(conn\.peer\) && sameRoomOrUnknown\(conn\.peer\);/.test(ask)).toBe(true);
		expect(/if \(ok\(\)\) sendMissed\([^;]*, ok\);/.test(ask)).toBe(true);
	});
});
