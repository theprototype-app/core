// @ts-nocheck
// NET-06: the shared keyed-document shape (shader graphs, HUDs): latest-wins, tombstones, the joiner's reply, gestures.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

const sent = [];
const conn = { open: true, send: (m) => sent.push({ to: 'j', ...m }) };
const peersStore = writable({ send: (m) => sent.push(m), peer: { connections: { j: [conn] } } });
vi.mock('../../src/stores/appStore', () => ({ peers: peersStore }));
vi.mock('../../src/lib/sessionClock', () => ({ sessionNow: () => 777 }));

const { createDocSync } = await import('../../src/lib/docSync.js');

function family(holdInGesture = false, extra = {}) {
	const store = {};
	const records = [];
	const writes = [];
	const sync = createDocSync({
		type: 'x',
		deleteType: 'xdelete',
		allType: 'xs',
		allField: 'xs',
		normalize: (d) => ({ ...d, n: true }),
		docOf: (k) => store[k] ?? null,
		all: () => store,
		write: (k, d, opts) => {
			writes.push({ k, d, opts });
			if (d) store[k] = d;
			else delete store[k];
		},
		kind: 'x',
		record: (e) => records.push(e),
		holdInGesture,
		...extra
	});
	return { sync, store, records, writes };
}

beforeEach(() => (sent.length = 0));

describe('createDocSync', () => {
	it('latest-wins: a strictly older document is refused, an equal stamp is taken, silently', () => {
		const { sync, store, writes } = family();
		sync.applyOne({ key: 'a', doc: { v: 1, changedAt: 10 } });
		sync.applyOne({ key: 'a', doc: { v: 0, changedAt: 9 } });
		expect(store.a.v).toBe(1);
		sync.applyOne({ key: 'a', doc: { v: 2, changedAt: 10 } });
		expect(store.a).toEqual({ v: 2, changedAt: 10, n: true });
		expect(writes.every((w) => w.opts.silent === true)).toBe(true);
		expect(sent).toEqual([]);
	});

	it('a tombstone older than the document is refused; the whole map applies each one', () => {
		const { sync, store } = family();
		sync.applyAll({ xs: { a: { changedAt: 5 }, b: { changedAt: 5 } } });
		sync.applyDelete({ key: 'a', changedAt: 4 });
		sync.applyDelete({ key: 'b', changedAt: 5 });
		expect(Object.keys(store)).toEqual(['a']);
	});

	it('broadcast and the joiner reply use the family names, normalized', () => {
		const { sync, store } = family();
		store.a = { changedAt: 1 };
		sync.broadcast('a', store.a);
		sync.broadcast('b', null);
		sync.sendAll('j');
		expect(sent).toEqual([
			{ type: 'x', key: 'a', doc: { changedAt: 1, n: true } },
			{ type: 'xdelete', key: 'b', changedAt: 777 },
			{ to: 'j', type: 'xs', xs: { a: { changedAt: 1, n: true } } }
		]);
	});

	it('a gesture is one history entry; with holdInGesture its writes send once, at the end', () => {
		const { sync, store, records } = family(true);
		store.a = { v: 0 };
		sync.beginGesture('a');
		for (let v = 1; v <= 3; v++) {
			const before = store.a;
			store.a = { v };
			sync.onWrite('a', store.a);
			sync.onHistory('a', before, store.a);
		}
		expect(sent).toEqual([]);
		expect(records).toEqual([]);
		sync.endGesture('a');
		expect(records).toEqual([{ kind: 'x', key: 'a', before: { v: 0 }, after: { v: 3 } }]);
		expect(sent).toEqual([{ type: 'x', key: 'a', doc: { v: 3, n: true } }]);
	});

	it('without holdInGesture every write is sent and the gesture end sends nothing more', () => {
		const { sync, store } = family(false);
		store.a = { v: 0 };
		sync.beginGesture('a');
		store.a = { v: 1 };
		sync.onWrite('a', store.a);
		sync.endGesture('a');
		expect(sent.length).toBe(1);
	});

	it('a family with its own shape: key field, no empty reply, its own appliers and "same", cancel puts back', () => {
		const got = [];
		const { sync, store, records, writes } = family(true, {
			keyField: 'id',
			skipEmpty: true,
			same: (a, b) => (a?.v ?? null) === (b?.v ?? null),
			applyOne: (d) => got.push(['one', d]),
			applyDelete: (d) => got.push(['del', d])
		});
		sync.sendAll('j');
		expect(sent).toEqual([]);
		sync.applyAll({ xs: { a: { v: 1 } } });
		sync.applyDelete({ id: 'a' });
		expect(got).toEqual([['one', { id: 'a', doc: { v: 1 } }], ['del', { id: 'a' }]]);
		sync.broadcast('a', { v: 1 });
		sync.onWrite('b', null, 42);
		expect(sent).toEqual([
			{ type: 'x', id: 'a', doc: { v: 1, n: true } },
			{ type: 'xdelete', id: 'b', changedAt: 42 }
		]);
		sent.length = 0;
		store.a = { v: 1, changedAt: 1 };
		sync.beginGesture('a');
		store.a = { v: 1, changedAt: 2 };
		sync.endGesture('a');
		expect(records).toEqual([]);
		sync.onHistory('a', { v: 1, changedAt: 1 }, { v: 1, changedAt: 3 });
		expect(records).toEqual([]);
		sync.beginGesture('a');
		store.a = { v: 9 };
		sync.cancelGesture('a');
		expect(store.a).toEqual({ v: 1, changedAt: 2 });
		expect(writes.at(-1).opts).toEqual({ silent: true, raw: true });
		expect(sync.gestureActive('a')).toBe(false);
		expect(sent).toEqual([]);
	});
});
