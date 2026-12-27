// @ts-nocheck
// localList: one localStorage list, every tab writes it. Two tabs = two lists over one storage.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const ls = new Map();
let refuse = '';
globalThis.localStorage = {
	getItem(k) {
		if (refuse === 'read') throw new Error('no');
		return ls.get(k) ?? null;
	},
	setItem(k, v) {
		if (refuse === 'write') throw new Error('full');
		ls.set(k, v);
	},
	removeItem: (k) => void ls.delete(k)
};
globalThis.window = new EventTarget();
const { localList } = await import('../../src/lib/localList.js');
const { mergeGone, mergeStoredList } = await import('../../src/lib/mergeStoredList.js');
const tellTabs = (key = 'k') => window.dispatchEvent(Object.assign(new Event('storage'), { key }));
const told = () => new Promise((r) => setTimeout(r, 60));
const tab = (opts = {}) => localList({ key: 'k', ...opts });
const ids = (l) => get(l).map((r) => r.id);
const stored = () => JSON.parse(ls.get('k') ?? '[]').map((r) => r.id);
beforeEach(() => {
	refuse = '';
	ls.clear();
	window = globalThis.window = new EventTarget();
});

describe('localList', () => {
	it('adds in both tabs are both kept, in both tabs', () => {
		const [a, b] = [tab(), tab()];
		a.update((l) => [...l, { id: 'x' }]);
		b.update((l) => [...l, { id: 'y' }]);
		tellTabs();
		expect([stored(), ids(a), ids(b)]).toEqual([['x', 'y'], ['x', 'y'], ['x', 'y']]);
	});
	it('a removal holds against a tab with the older list, and an older list written over it', () => {
		ls.set('k', JSON.stringify([{ id: 'x' }, { id: 'z' }]));
		const [a, b] = [tab(), tab()];
		const older = ls.get('k');
		a.set(get(a).filter((r) => r.id !== 'x'));
		b.set([...get(b), { id: 'y' }]);
		expect(stored()).toEqual(['z', 'y']);
		ls.set('k', older);
		tellTabs();
		expect(stored()).not.toContain('x');
		expect(ids(tab())).not.toContain('x');
	});
	it('the same id put back on purpose is back, in every tab', () => {
		ls.set('k', JSON.stringify([{ id: 'x' }]));
		const [a, b] = [tab(), tab()];
		a.set([]);
		tellTabs();
		expect(ids(b)).toEqual([]);
		a.set([{ id: 'x', again: true }]);
		tellTabs();
		expect([stored(), ids(b)]).toEqual([['x'], ['x']]);
	});
	it('an edit in A is not undone by an add in B', () => {
		ls.set('k', JSON.stringify([{ id: 'x', n: 1 }]));
		const [a, b] = [tab(), tab()];
		a.update((l) => l.map((r) => ({ ...r, n: 2 })));
		b.update((l) => [...l, { id: 'y' }]);
		expect(get(tab())).toEqual([{ id: 'x', n: 2 }, { id: 'y' }]);
	});
	it('a failed read writes nothing; the change is written once reads work', () => {
		ls.set('k', JSON.stringify([{ id: 'x' }]));
		refuse = 'read';
		const a = tab();
		a.set([{ id: 'y' }]);
		expect([ids(a), stored()]).toEqual([['y'], ['x']]);
		refuse = '';
		a.sync();
		expect(stored()).toEqual(['x', 'y']);
	});
	it('a failed write keeps the change and writes it later', () => {
		const a = tab();
		refuse = 'write';
		a.set([{ id: 'y' }]);
		expect([ids(a), stored()]).toEqual([['y'], []]);
		refuse = '';
		a.sync();
		expect(stored()).toEqual(['y']);
	});
	it('full storage, with a join: the open tab still hears it', async () => {
		ls.set('k', JSON.stringify([{ id: 'x', off: false }]));
		const join = (m, d) => (d.off || !m.off ? d : { ...d, off: true });
		const [a, b] = [tab({ join }), tab({ join })];
		refuse = 'write';
		a.update((l) => l.map((r) => ({ ...r, off: true })));
		await told();
		expect(get(b)[0].off).toBe(true);
	});
	it('nothing new: no write, no news', () => {
		ls.set('k', JSON.stringify([{ id: 'x' }]));
		let heard = 0;
		const a = tab({ onRemote: () => heard++ });
		refuse = 'write';
		tellTabs();
		a.sync();
		expect([heard, ids(a)]).toEqual([0, ['x']]);
	});
});

describe('the rule', () => {
	it('gone: the later word wins whichever side is asked, old ones go', () => {
		const now = 1000;
		for (const [x, y, out] of [[{ a: 900 }, { a: -950 }, { a: -950 }], [{ a: 900 }, { a: -900 }, { a: 900 }], [{ a: 10 }, {}, {}]]) {
			expect(mergeGone(x, y, 500, now)).toEqual(out);
			expect(mergeGone(y, x, 500, now)).toEqual(out);
		}
	});
	it('without the options it is the merge the prefab library uses', () => {
		const x = { id: 'x' };
		expect(mergeStoredList([x], [x, { id: 'y' }], [{ id: 'z' }])).toEqual([{ id: 'z' }, { id: 'y' }]);
	});
});
