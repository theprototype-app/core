// @ts-nocheck — fixtures built ad hoc
// build-history-tags: every history entry says which call recorded it (tag = {call, actor}), and a failed call takes
// back exactly its own entries by that tag, wherever they are (its batch, another call's batch, the stack), never an
// entry anyone else recorded meanwhile.
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const history = await import('../../src/lib/history.js');
const { withHistoryGesture } = await import('../../src/lib/historyGesture.js');

const seen = [];
history.registerHistoryKind('tag1', (entry, state) => {
	seen.push(entry.n + ':' + state);
	return entry.refuse !== true;
});
history.registerHistoryMerge('tag1', { merge: () => false });
const rec = (n, more = {}) => {
	const entry = { kind: 'tag1', n, before: 'b', after: 'a', ...more };
	history.recordEntry(entry);
	return entry;
};
const names = (list) => list.map((e) => (e.entries ? '[' + names(e.entries) + ']' : e.n)).join(',');
const stackFrom = (depth) => get(history.undoStack).slice(depth);
const depthNow = () => get(history.undoStack).length;

describe('build-history-tags: the tag', () => {
	it('an entry recorded inside a call\'s span carries the call and its actor; one recorded outside carries neither', () => {
		const tag = history.newHistoryTag('connector:g_1');
		const other = history.newHistoryTag('connector:g_2');
		expect(tag.call).not.toBe(other.call);
		history.beginHistoryBatch();
		const mine = history.withHistoryTag(tag, () => rec('a1'));
		const person = rec('p1');
		const theirs = history.withHistoryTag(other, () => rec('b1'));
		history.endHistoryBatch('t');
		expect(mine).toMatchObject({ call: tag.call, actor: 'connector:g_1' });
		expect(theirs).toMatchObject({ call: other.call, actor: 'connector:g_2' });
		expect(person.call).toBeUndefined();
		expect(person.actor).toBeUndefined();
		// a call with no owner (the in-app assistant) is still one call
		const plain = history.newHistoryTag();
		const e = history.withHistoryTag(plain, () => rec('x1'));
		expect(e.call).toBe(plain.call);
		expect(e.actor).toBeUndefined();
	});
	it('the span is synchronous: after an await the entry is untagged, unless the code kept its caller\'s tag', async () => {
		const tag = history.newHistoryTag('app');
		const lost = async () => {
			await null;
			return rec('late');
		};
		const kept = async () => {
			const keep = history.keepHistoryTag();
			await null;
			return keep(() => rec('late-kept'));
		};
		const a = history.withHistoryTag(tag, lost);
		const b = history.withHistoryTag(tag, kept);
		// the person edits while both wait
		const person = rec('p');
		expect((await a).call).toBeUndefined();
		expect((await b).call).toBe(tag.call);
		expect(person.call).toBeUndefined();
	});
	it('a step a listener records while a call\'s entry lands (a hand edit\'s seal) is not the call\'s', () => {
		let inner = null;
		const off = history.onHistoryRecord((entry) => {
			if (entry.n === 'trigger') inner = rec('sealed-hand-edit');
		});
		const tag = history.newHistoryTag('app');
		const mine = history.withHistoryTag(tag, () => rec('trigger'));
		off();
		expect(mine.call).toBe(tag.call);
		expect(inner.call).toBeUndefined();
	});
	it('a gesture never folds an entry into another call\'s step', () => {
		const depth = depthNow();
		const tag = history.newHistoryTag('app');
		const token = {};
		withHistoryGesture(token, () => {
			history.withHistoryTag(tag, () => rec('g1'));
			rec('g2');
		});
		expect(names(stackFrom(depth))).toBe('g1,g2');
		// the same two entries of ONE author still fold into one step
		const d2 = depthNow();
		withHistoryGesture({}, () => {
			rec('h1');
			rec('h2');
		});
		expect(names(stackFrom(d2))).toBe('[h1,h2]');
	});
});

describe('build-history-tags: rollbackTagged', () => {
	it('takes back the call\'s own entries, newest first, and leaves the person\'s entry recorded between them', () => {
		const depth = depthNow();
		const tag = history.newHistoryTag('app');
		history.beginHistoryBatch();
		rec('before');
		history.withHistoryTag(tag, () => rec('a1'));
		rec('person');
		history.withHistoryTag(tag, () => rec('a2'));
		seen.length = 0;
		expect(history.rollbackTagged(tag.call)).toBe(true);
		expect(seen).toEqual(['a2:b', 'a1:b']);
		history.endHistoryBatch('t');
		expect(names(stackFrom(depth))).toBe('[before,person]');
	});
	it('by position (rollbackTo, the old way) the same sequence takes the person\'s entry back too', () => {
		const tag = history.newHistoryTag('app');
		history.beginHistoryBatch();
		const mark = history.historyMark();
		history.withHistoryTag(tag, () => rec('a1'));
		rec('person');
		history.withHistoryTag(tag, () => rec('a2'));
		seen.length = 0;
		history.rollbackTo(mark);
		expect(seen).toContain('person:b');
		history.endHistoryBatch('t');
	});
	it('two calls overlapping: the first closes the batch, the second\'s rest lands on the stack; each rollback finds its own', () => {
		const depth = depthNow();
		const a = history.newHistoryTag('connector:g_1');
		const b = history.newHistoryTag('connector:g_2');
		history.beginHistoryBatch(); // the first call's batch
		history.withHistoryTag(a, () => rec('a1'));
		history.withHistoryTag(b, () => rec('b1')); // the second call folds into it
		rec('person');
		history.withHistoryTag(a, () => rec('a2'));
		history.endHistoryBatch('first'); // the first call ends
		history.withHistoryTag(b, () => rec('b2')); // the second goes on, straight onto the stack
		expect(names(stackFrom(depth))).toBe('[a1,b1,person,a2],b2');
		seen.length = 0;
		expect(history.rollbackTagged(b.call)).toBe(true);
		expect(seen).toEqual(['b2:b', 'b1:b']);
		expect(names(stackFrom(depth))).toBe('[a1,person,a2]');
		seen.length = 0;
		expect(history.rollbackTagged(a.call)).toBe(true);
		expect(seen).toEqual(['a2:b', 'a1:b']);
		expect(names(stackFrom(depth))).toBe('[person]');
		// the person's step is still theirs to undo
		history.undo();
		expect(seen.at(-1)).toBe('person:b');
	});
	it('a batch left with nothing goes; one call run twice is two calls', () => {
		const depth = depthNow();
		const first = history.newHistoryTag('connector:g_1');
		const second = history.newHistoryTag('connector:g_1');
		history.beginHistoryBatch();
		history.withHistoryTag(first, () => rec('f1'));
		history.endHistoryBatch('first');
		history.beginHistoryBatch();
		history.withHistoryTag(second, () => rec('s1'));
		history.endHistoryBatch('second');
		expect(history.rollbackTagged(first.call)).toBe(true);
		expect(names(stackFrom(depth))).toBe('[s1]');
		expect(stackFrom(depth)[0].entries[0].actor).toBe('connector:g_1');
	});
	it('keep = a mark: one failed item goes, what the call recorded before it stays', () => {
		const depth = depthNow();
		const tag = history.newHistoryTag('app');
		history.beginHistoryBatch();
		history.withHistoryTag(tag, () => rec('a1'));
		const mark = history.taggedCount(tag.call);
		expect(mark).toBe(1);
		rec('person');
		history.withHistoryTag(tag, () => rec('a2'));
		history.withHistoryTag(tag, () => rec('a3'));
		seen.length = 0;
		expect(history.rollbackTagged(tag.call, mark)).toBe(true);
		expect(seen).toEqual(['a3:b', 'a2:b']);
		history.endHistoryBatch('t');
		expect(names(stackFrom(depth))).toBe('[a1,person]');
	});
	it('a step of the call the person already undid does not come back with a redo', () => {
		const depth = depthNow();
		const tag = history.newHistoryTag('app');
		history.withHistoryTag(tag, () => rec('a1'));
		history.undo();
		expect(depthNow()).toBe(depth);
		seen.length = 0;
		expect(history.rollbackTagged(tag.call)).toBe(true);
		expect(seen).toEqual([]); // already taken back by the undo: not applied twice
		history.redo();
		expect(depthNow()).toBe(depth);
		expect(seen).toEqual([]);
	});
	it('false when an applier refuses; the rest is still taken back and nothing of the call stays in the history', () => {
		const depth = depthNow();
		const tag = history.newHistoryTag('app');
		history.withHistoryTag(tag, () => rec('a1'));
		history.withHistoryTag(tag, () => rec('a2', { refuse: true }));
		seen.length = 0;
		expect(history.rollbackTagged(tag.call)).toBe(false);
		expect(seen).toEqual(['a2:b', 'a1:b']);
		expect(depthNow()).toBe(depth);
	});
	it('nothing recorded: true, nothing touched', () => {
		const depth = depthNow();
		rec('person');
		seen.length = 0;
		expect(history.rollbackTagged(history.newHistoryTag('app').call)).toBe(true);
		expect(seen).toEqual([]);
		expect(depthNow()).toBe(depth + 1);
	});
});
