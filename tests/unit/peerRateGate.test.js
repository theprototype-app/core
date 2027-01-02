// 71-int: the receive gate's stats seam takes a type string a PEER chose, so it must never become a key on a plain
// object (`__proto__` would write onto Object.prototype in the receiver's page) or grow with every new string.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/stores/appStore', () => ({ showToast: vi.fn() }));
vi.mock('../../src/lib/peerModeration', () => ({ canModerate: () => false, peerLabel: (/** @type {string} */ id) => id, removePeer: vi.fn() }));

// one still clock for the file, set before the gate is imported (its limiter and transfer book keep Date.now): a
// bucket refills 120 tokens a second, so on a loaded runner the exact token counts below moved by one (596 vs 595)
vi.useFakeTimers({ toFake: ['Date'] });
const { admitRate, rateGateStats, noteSentEdit, noteLoadAccepted, peerRateLimits } = await import('../../src/lib/peerRateGate.js');
const { noteSnapshotAsked, noteSnapshotAnswered, sessionHost } = await import('../../src/lib/connectionState.js');
const { RATE_PRESETS } = await import('../../src/lib/peerRateLimit.js');

describe('peer rate gate stats', () => {
	it('a hostile type string cannot reach Object.prototype, and junk types are not kept', () => {
		const conn = { peer: 'evil', send: vi.fn() };
		for (const t of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) expect(admitRate(conn, t)).toBe(true);
		for (let i = 0; i < 2000; i++) admitRate(conn, 'junk-' + i);
		const probe = /** @type {any} */ ({});
		expect(probe.last).toBeUndefined();
		expect(probe.ok).toBeUndefined();
		expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'last')).toBe(false);
		const by = rateGateStats().byType;
		expect(Object.keys(by).length).toBe(0);
		// the types the seam does report still count
		admitRate(conn, 'name');
		admitRate(conn, 'group', { type: 'group', pos: [0, 0, 0] });
		expect(Object.keys(rateGateStats().byType).sort()).toEqual(['group', 'name']);
		expect(rateGateStats().byType.group.ok).toBe(1);
	});
});

// play-viewer-plays-fix (claude:9 FIX 1): with limits OFF a play guest is still charged, at the NORMAL numbers
// (each admitted look walks the scene); editors stay free with limits off.
describe('chargePlayGuest floor', () => {
	it('limits off: a play guest is refused after the normal burst; an editor is not limited', async () => {
		const { chargePlayGuest, peerRateLimits } = await import('../../src/lib/peerRateGate.js');
		const { RATE_PRESETS } = await import('../../src/lib/peerRateLimit.js');
		peerRateLimits.set('off');
		const { burst } = /** @type {any} */ (RATE_PRESETS.normal).edit;
		let ok = 0;
		for (let i = 0; i < burst + 200; i++) if (chargePlayGuest('flood-off')) ok++;
		// the refill over the loop's own run time may add a token or two, never hundreds
		expect(ok).toBeGreaterThanOrEqual(burst);
		expect(ok).toBeLessThan(burst + 20);
		expect(chargePlayGuest('flood-off')).toBe(false);
		// another guest has its own bucket
		expect(chargePlayGuest('other-off')).toBe(true);
		// an editor's create with limits off is still not counted
		const conn = { peer: 'editor-off', send: vi.fn() };
		for (let i = 0; i < burst + 200; i++) expect(admitRate(conn, 'create')).toBe(true);
	});
	it('strict stays at the strict numbers', async () => {
		const { chargePlayGuest, peerRateLimits } = await import('../../src/lib/peerRateGate.js');
		const { RATE_PRESETS } = await import('../../src/lib/peerRateLimit.js');
		peerRateLimits.set('strict');
		const { burst } = /** @type {any} */ (RATE_PRESETS.strict).edit;
		let ok = 0;
		for (let i = 0; i < burst + 100; i++) if (chargePlayGuest('flood-strict')) ok++;
		expect(ok).toBeGreaterThanOrEqual(burst);
		expect(ok).toBeLessThan(burst + 10);
	});
});

// Every new object a peer sends counts toward its edit rate, unless this device expects it. One row per flow.
describe('new objects and the edit limit, decided by the receiver', () => {
	const BURST = /** @type {any} */ (RATE_PRESETS.normal).edit.burst;
	let n = 0;
	const peerOf = () => ({ peer: 'flow-' + n++, send: vi.fn() });
	const obj = (/** @type {string} */ uuid, /** @type {any} */ more = {}) => ({ type: 'object', element: { object: { uuid } }, ...more });
	/** how many of `count` messages pass @param {any} conn @param {(i: number) => any} make @param {number} count */
	const pass = (conn, make, count) => {
		let ok = 0;
		for (let i = 0; i < count; i++) {
			const msg = make(i);
			if (admitRate(conn, msg.type, msg)) ok++;
		}
		return ok;
	};
	/** the edit tokens the peer has left right now (spends them) @param {any} conn */
	const left = (conn) => pass(conn, () => ({ type: 'name', uuid: 'x' }), BURST + 10);

	it('counted: objects nobody asked for, with or without the made flag, and bare Group records', () => {
		peerRateLimits.set('normal');
		const a = peerOf();
		expect(pass(a, (i) => obj('a' + i), BURST + 50)).toBe(BURST);
		expect(a.send).toHaveBeenCalledWith({ type: 'ratelimited', kind: 'edit' });
		const b = peerOf();
		expect(pass(b, (i) => ({ type: 'group', uuid: 'g' + i, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }), BURST + 50)).toBe(BURST);
		const c = peerOf();
		expect(pass(c, (i) => obj('c' + i, { made: true }), BURST + 50)).toBe(BURST);
	});
	it('counted one each: paste, undo of a delete, a shared object, a selective import (single messages)', () => {
		const conn = peerOf();
		expect(pass(conn, (i) => obj('single' + i, { groupuuid: undefined }), 5)).toBe(5);
		expect(left(conn)).toBe(BURST - 5);
	});
	it('free: the answer to our own request for objects (a join, a rejoin, following the room to a scene)', () => {
		const conn = peerOf();
		const uuids = Array.from({ length: 2000 }, (_, i) => 'j' + i);
		noteSnapshotAsked(conn.peer);
		expect(admitRate(conn, 'loading', { type: 'loading', count: 2000, uuids })).toBe(true);
		noteSnapshotAnswered(conn.peer); // createLoader does this when the announcement lands
		expect(pass(conn, (i) => obj('j' + i), 2000)).toBe(2000);
		expect(left(conn)).toBe(BURST); // the announcement was free too
	});
	it('free: an announced transfer nobody asked for (an import, a shared scene, a replaced model); the announcement is one edit', () => {
		const conn = peerOf();
		const uuids = Array.from({ length: 1500 }, (_, i) => 'm' + i);
		// the root Group of an import goes out before the announcement: one edit
		expect(admitRate(conn, 'group', { type: 'group', uuid: 'root', pos: [0, 0, 0], groupparent: null })).toBe(true);
		expect(admitRate(conn, 'loading', { type: 'loading', count: 1500, uuids })).toBe(true);
		expect(pass(conn, (i) => (i % 2 ? obj('m' + i, { groupuuid: 'root' }) : { type: 'group', uuid: 'm' + i, pos: [0, 0, 0], groupparent: 'root' }), 1500)).toBe(1500);
		expect(left(conn)).toBe(BURST - 2);
	});
	it('counted: what an announcement did not list, and a listed uuid sent twice', () => {
		const conn = peerOf();
		expect(admitRate(conn, 'loading', { type: 'loading', count: 1, uuids: ['only'] })).toBe(true);
		expect(pass(conn, () => obj('only'), 3)).toBe(3);
		expect(left(conn)).toBe(BURST - 1 - 2);
	});
	it('an announcement refused at the limit opens nothing', () => {
		const conn = peerOf();
		left(conn); // empty bucket
		expect(admitRate(conn, 'loading', { type: 'loading', count: 2, uuids: ['r1', 'r2'] })).toBe(false);
		expect(admitRate(conn, 'object', obj('r1'))).toBe(false);
	});
	it('free: the scene load this device accepted, once it begins', () => {
		const conn = peerOf();
		noteLoadAccepted(conn.peer);
		expect(pass(conn, (i) => obj('s' + i), 3000)).toBe(3000);
		expect(left(conn)).toBe(BURST);
	});
	it('free: the Undo of a clear puts back what the clear took away here, and no more', () => {
		const conn = peerOf();
		noteLoadAccepted(conn.peer, 900); // this device held 900 objects when that peer cleared the scene
		expect(pass(conn, (i) => obj('u' + i), 900)).toBe(900);
		expect(left(conn)).toBe(BURST);
		expect(pass(conn, (i) => obj('v' + i), 50)).toBe(0); // past what was cleared: counted (the bucket is empty)
	});
	it("free: the answer to our own refused edit (the holder's copy, with its children); not another object's", () => {
		const conn = peerOf();
		left(conn); // empty: anything counted is refused
		noteSentEdit({ type: 'name', uuid: 'mine', name: 'x' });
		expect(admitRate(conn, 'group', { type: 'group', uuid: 'mine', pos: [0, 0, 0], override: true })).toBe(true);
		expect(admitRate(conn, 'object', obj('child', { groupuuid: 'mine', override: true }))).toBe(true);
		expect(admitRate(conn, 'object', obj('other', { override: true }))).toBe(false);
		expect(admitRate(conn, 'object', obj('mine'))).toBe(false); // no override = not an answer
		noteSentEdit({ type: 'move', uuid: 'stream' }); // not an edit that can be refused for a lock... or is not a string uuid
		noteSentEdit({ type: 'name', uuid: 5 });
	});
	it('the answer to our edit is bounded: a chain of healed Groups stops at the count, and never outlives our edit', () => {
		const conn = peerOf();
		left(conn);
		noteSentEdit({ type: 'move', uuid: 'root1' });
		let free = 0;
		let parent = 'root1';
		for (let i = 0; i < 1000; i++) {
			if (admitRate(conn, 'group', { type: 'group', uuid: 'c' + i, pos: [0, 0, 0], groupparent: parent, override: true })) free++;
			parent = 'c' + i;
		}
		expect(free).toBe(64);
		// a child healed late does not move the window: it ends 10 s after the edit we sent
		const late = peerOf();
		noteSentEdit({ type: 'move', uuid: 'root2' });
		vi.advanceTimersByTime(9000);
		left(late);
		expect(admitRate(late, 'group', { type: 'group', uuid: 'd1', pos: [0, 0, 0], groupparent: 'root2', override: true })).toBe(true);
		vi.advanceTimersByTime(1500);
		left(late);
		expect(admitRate(late, 'group', { type: 'group', uuid: 'd2', pos: [0, 0, 0], groupparent: 'd1', override: true })).toBe(false);
	});
	it('a refused announcement adds nothing and keeps what was already open', () => {
		const conn = peerOf();
		expect(admitRate(conn, 'loading', { type: 'loading', count: 1, uuids: ['k1'] })).toBe(true);
		left(conn);
		expect(admitRate(conn, 'loading', { type: 'loading', count: 1, uuids: ['k2'] })).toBe(false);
		expect(admitRate(conn, 'object', obj('k1'))).toBe(true);
		expect(admitRate(conn, 'object', obj('k2'))).toBe(false);
	});
	it('the host is not counted, and limits off counts nothing', () => {
		const conn = peerOf();
		sessionHost.set(conn.peer);
		expect(pass(conn, (i) => obj('h' + i), BURST + 100)).toBe(BURST + 100);
		sessionHost.set('');
		peerRateLimits.set('off');
		const other = peerOf();
		expect(pass(other, (i) => obj('o' + i), BURST + 100)).toBe(BURST + 100);
		peerRateLimits.set('normal');
	});
});
