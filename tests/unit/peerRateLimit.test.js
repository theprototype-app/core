// 71 TR7: the token buckets.
import { describe, it, expect } from 'vitest';
import { createRateLimiter, createSendPacer, createTransferBook, createdUuid, rateKind, RATE_PRESETS, LOAD_FREE, TRANSFER_MS, UNDO_CLEAR_MS } from '../../src/lib/peerRateLimit.js';

const NORMAL = /** @type {NonNullable<typeof RATE_PRESETS.normal>} */ (RATE_PRESETS.normal);
const STRICT = /** @type {NonNullable<typeof RATE_PRESETS.strict>} */ (RATE_PRESETS.strict);

describe('peer rate limits', () => {
	it('counts discrete edits and chat, never a stream or a state reply', () => {
		for (const t of ['duplicate', 'delete', 'clearscene', 'nodecreate']) expect(rateKind(t)).toBe('edit');
		expect(rateKind('chat')).toBe('chat');
		for (const t of ['move', 'camera', 'objectfile', 'nodes', 'hosts', 'cloud', 'getobjects', 'drawlive', 'kick', undefined]) expect(rateKind(t)).toBe(null);
	});

	it("71-int: a scene transfer's groups are full state; a grouping edit still counts", () => {
		const transfer = { type: 'group', name: 'G', uuid: 'u', groupparent: null, pos: [0, 0, 0], rot: [0, 0, 0, 'XYZ'], scale: [1, 1, 1] };
		expect(rateKind('group', transfer)).toBe('edit'); // a Group nobody expects is one edit
		expect(rateKind('group', transfer, true)).toBe(null); // one of a transfer the receiver knows
		// protocol 2: a thing just made says so (`made`), and counts as one edit whatever it carries
		expect(rateKind('group', { ...transfer, made: true })).toBe('edit');
		expect(rateKind('object', { type: 'object', made: true, element: {} })).toBe('edit');
		expect(rateKind('object', { type: 'object', element: {} })).toBe('edit'); // the flag is not what decides
		expect(rateKind('object')).toBe('edit');
		expect(rateKind('object', { type: 'object', element: {} }, true)).toBe(null);
		expect(rateKind('object', { type: 'object', made: true, element: {} }, true)).toBe('edit'); // a made thing is never a transfer's
		expect(rateKind('group', { type: 'group', uuid: 'u', group: 'up' })).toBe('edit');
		expect(rateKind('group')).toBe('edit'); // no message = the old answer
		expect(rateKind('graphcreate', { type: 'graphcreate', uuid: 'u' })).toBe(null);
		// a joiner sharing 500 groups to a Strict host: all through (the bug: 120 then refused); the receiver knows
		// them from the transfer's announcement (createTransferBook)
		const l = createRateLimiter(() => 1000);
		let refused = 0;
		for (let i = 0; i < 500; i++) if (l.takeKind('j', rateKind('group', transfer, true), 'strict') !== 'ok') refused++;
		expect(refused).toBe(0);
		// counterfactual: the same count as grouping edits runs out at the burst
		for (let i = 0; i < 500; i++) if (l.take('j', 'group', 'strict', { ...transfer, made: true }) !== 'ok') refused++;
		expect(refused).toBe(500 - STRICT.edit.burst);
	});

	it('lets a burst through, then refills at the sustained rate', () => {
		let t = 1000;
		const l = createRateLimiter(() => t);
		const { burst } = NORMAL.chat;
		for (let i = 0; i < burst; i++) expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		t += 1000;
		expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		t += 3600000;
		for (let i = 0; i < burst; i++) expect(l.take('a', 'chat', 'normal')).toBe('ok');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
	});

	it('keeps a bucket per peer and per kind', () => {
		const t = 0;
		const l = createRateLimiter(() => t);
		for (let i = 0; i < NORMAL.chat.burst; i++) l.take('a', 'chat', 'normal');
		expect(l.take('a', 'chat', 'normal')).toBe('chat');
		expect(l.take('a', 'duplicate', 'normal')).toBe('ok');
		expect(l.take('b', 'chat', 'normal')).toBe('ok');
	});

	it('a big paste passes on normal and is stopped on strict; off stops nothing', () => {
		const t = 0;
		const count = (/** @type {string} */ preset) => {
			const l = createRateLimiter(() => t);
			let n = 0;
			for (let i = 0; i < 2000; i++) if (l.take('a', 'duplicate', preset) === 'ok') n++;
			return n;
		};
		expect(count('normal')).toBe(NORMAL.edit.burst);
		expect(count('strict')).toBe(STRICT.edit.burst);
		expect(count('off')).toBe(2000);
	});

	it('an unknown preset limits nothing; the map stays bounded', () => {
		const t = 0;
		const l = createRateLimiter(() => t);
		expect(l.take('a', 'chat', 'nonsense')).toBe('ok');
		for (let i = 0; i < 2000; i++) l.take('p' + i, 'chat', 'normal');
		expect(l.take('p1999', 'chat', 'normal')).toBe('ok');
	});
});

describe('build-one-call: the sender pacer mirrors a Normal receiver', () => {
	it('counts edits only (items, not the envelope), and its wait is what the receiver needs to admit them', () => {
		let t = 0;
		const pacer = createSendPacer(() => t);
		const rx = createRateLimiter(() => t);
		expect(pacer.waitMs(600)).toBe(0);
		const send = (/** @type {any} */ m) => { pacer.note(m); return rx.take('agent', m.type, 'normal', m); };
		for (let i = 0; i < 590; i++) send({ type: 'name', name: 'Box', uuid: 'u' + i });
		pacer.note({ type: 'batch', items: [] });
		pacer.note({ type: 'move', uuid: 'u1' });
		expect(pacer.waitMs(10)).toBe(0);
		expect(pacer.waitMs(70)).toBe(500); // 60 short at 120 a second
		t += 500;
		const ok = Array.from({ length: 70 }, (_, i) => send({ type: 'name', uuid: 'u' + i, name: 'n' })).filter((r) => r === 'ok').length;
		expect(ok).toBe(70);
		expect(pacer.waitMs(1000)).toBe(5000); // more than the burst waits for a full bucket
	});

	it('build-one-call: the sender copy never goes into debt (a receiver refuses without spending), so one wait is at most burst / perSec', () => {
		let t = 0;
		const pacer = createSendPacer(() => t);
		const rx = createRateLimiter(() => t);
		// a flood far past the burst (a pasted scene): the receiver drops the tail and sits at empty, and so does the copy
		for (let i = 0; i < 3000; i++) {
			const m = { type: 'name', name: 'Box', uuid: 'f' + i };
			pacer.note(m);
			rx.take('agent', m.type, 'normal', m);
		}
		expect(pacer.waitMs(44)).toBe(Math.ceil((44 / NORMAL.edit.perSec) * 1000));
		expect(pacer.waitMs(100000)).toBe((NORMAL.edit.burst / NORMAL.edit.perSec) * 1000);
		// after that wait the receiver takes exactly what the copy promised
		t += pacer.waitMs(44);
		const ok = Array.from({ length: 44 }, (_, i) => rx.take('agent', 'name', 'normal', { type: 'name', uuid: 'f' + i })).filter((r) => r === 'ok').length;
		expect(ok).toBe(44);
	});
	it('counterfactual: the same 660 edits at once lose the tail at the receiver', () => {
		const rx = createRateLimiter(() => 0);
		const refused = Array.from({ length: 660 }, (_, i) => rx.take('agent', 'name', 'normal', { uuid: 'u' + i })).filter((r) => r !== 'ok').length;
		expect(refused).toBe(60);
	});
});

const obj = (/** @type {string} */ uuid, /** @type {any} */ more = {}) => ({ type: 'object', element: { object: { uuid } }, ...more });

describe('the transfers a receiver expects (createTransferBook)', () => {
	it('reads the uuid a creation names in each wire shape', () => {
		expect(createdUuid(obj('a'))).toBe('a');
		expect(createdUuid({ type: 'object', element: { asset: {} }, uuids: ['g'] })).toBe('g'); // a glTF record
		expect(createdUuid({ type: 'group', uuid: 'grp', pos: [0, 0, 0] })).toBe('grp');
		expect(createdUuid({ type: 'object', element: {} })).toBe(null);
		expect(createdUuid({ type: 'object', element: { object: { uuid: 7 } } })).toBe(null);
	});
	it('an announced transfer: each listed uuid once, from the peer that listed it', () => {
		const book = createTransferBook(() => 0);
		expect(book.covers('p', obj('a'))).toBe(false); // nothing announced
		book.announce('p', ['a', 'b', 'grp']);
		expect(book.covers('q', obj('a'))).toBe(false); // another peer's list is not ours
		expect(book.covers('p', obj('a'))).toBe(true);
		expect(book.covers('p', { type: 'group', uuid: 'grp', pos: [0, 0, 0], groupparent: null })).toBe(true);
		expect(book.covers('p', obj('zzz'))).toBe(false); // not listed
		expect(book.covers('p', obj('b'))).toBe(true);
	});
	it("what sits under a listed object rides with it (a mesh's own children are never listed), with a bound", () => {
		const book = createTransferBook(() => 0);
		book.announce('p', ['root']);
		expect(book.covers('p', obj('kid', { groupuuid: 'root' }))).toBe(false); // the parent has not arrived
		expect(book.covers('p', obj('root'))).toBe(true);
		expect(book.covers('p', obj('kid', { groupuuid: 'root' }))).toBe(true);
		expect(book.covers('p', obj('grandkid', { groupuuid: 'kid' }))).toBe(true);
		let free = 2;
		for (let i = 0; i < 500; i++) if (book.covers('p', obj('k' + i, { groupuuid: 'root' }))) free++;
		expect(free).toBe(4 * 1 + 64);
	});
	it('the 64 loose places come once per open transfer, not once per announcement', () => {
		const book = createTransferBook(() => 0);
		for (let i = 0; i < 10; i++) {
			book.announce('p', ['r' + i]);
			expect(book.covers('p', obj('r' + i))).toBe(true);
		}
		let free = 0;
		for (let i = 0; i < 2000; i++) if (book.covers('p', obj('k' + i, { groupuuid: 'r' + (i % 10) }))) free++;
		expect(free).toBe(4 * 10 + 64);
	});
	it('the Undo of a Clear is open briefly; an accepted load as long as a transfer', () => {
		let t = 0;
		const book = createTransferBook(() => t);
		book.load('u', 50);
		book.load('a');
		t = UNDO_CLEAR_MS + 1;
		expect(book.covers('u', obj('x'))).toBe(false);
		expect(book.covers('a', obj('y'))).toBe(true);
	});
	it('a record with no readable uuid takes one announced place', () => {
		const book = createTransferBook(() => 0);
		book.announce('p', ['a']);
		expect(book.covers('p', { type: 'object', element: {} })).toBe(true);
		expect(book.covers('p', { type: 'object', element: {} })).toBe(false);
	});
	it('an accepted scene load: a count of objects, no list', () => {
		const book = createTransferBook(() => 0);
		book.load('p', 3);
		for (let i = 0; i < 3; i++) expect(book.covers('p', obj('s' + i))).toBe(true);
		expect(book.covers('p', obj('s3'))).toBe(false);
		book.load('q');
		let free = 0;
		for (let i = 0; i < LOAD_FREE + 5; i++) if (book.covers('q', obj('t' + i))) free++;
		expect(free).toBe(LOAD_FREE);
	});
	it('a transfer closes after its time, an empty announcement opens nothing, forget drops it', () => {
		let t = 0;
		const book = createTransferBook(() => t);
		book.announce('p', ['a', 'b']);
		t = TRANSFER_MS + 1;
		expect(book.covers('p', obj('a'))).toBe(false);
		book.announce('p', []);
		book.announce('p', 'nope');
		expect(book.covers('p', { type: 'object', element: {} })).toBe(false);
		book.announce('p', ['c']);
		book.forget('p');
		expect(book.covers('p', obj('c'))).toBe(false);
	});
});

describe('the send pacer counts what the receivers count', () => {
	it('a new object without the made flag is one edit; an announced one is not; the announcement is one', () => {
		let t = 0;
		const pacer = createSendPacer(() => t);
		const burst = /** @type {any} */ (RATE_PRESETS.normal).edit.burst;
		for (let i = 0; i < burst; i++) pacer.note(obj('u' + i));
		expect(pacer.waitMs(1)).toBeGreaterThan(0);
		t += 60000; // full again
		pacer.note({ type: 'loading', count: 3, uuids: ['a', 'b', 'c'] });
		for (const u of ['a', 'b', 'c']) pacer.note(obj(u));
		expect(pacer.waitMs(burst - 1)).toBe(0);
		expect(pacer.waitMs(burst)).toBeGreaterThan(0);
	});
	it("an accepted load's objects are not counted", () => {
		const pacer = createSendPacer(() => 0);
		pacer.loadStarts();
		for (let i = 0; i < 1000; i++) pacer.note(obj('u' + i));
		expect(pacer.waitMs(/** @type {any} */ (RATE_PRESETS.normal).edit.burst)).toBe(0);
	});
});
