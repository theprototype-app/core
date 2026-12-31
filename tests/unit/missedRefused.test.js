// @ts-nocheck
// A guest asked its host what it missed of a third person's work, and took hold of the object before the answer
// landed: the lock gate drops the answer (wire/handshake.js missedRefused), and the guest asks for it once more when
// the object is free.
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
const { askMissed, missedRefused, missedStale, resetMissedAsks, MISSED_ANSWER_MS, MISSED_AGAIN_WAIT_MS, MISSED_AGAIN_IDS } = await import('../../src/lib/wire/handshake.js');
const { sessionHost } = await import('../../src/lib/connectionState');
const { setPeerFeatures, dropPeerFeatures } = await import('../../src/lib/wireProto');

let sent, self, held;
const asks = () => sent.filter((m) => m.type === 'getmissed');
beforeEach(() => {
	vi.useFakeTimers();
	resetMissedAsks();
	sent = [];
	held = new Set();
	self = { connections: { host: { peer: 'host', open: true, send: (m) => sent.push(m) } } };
	sessionHost.set('host');
	setPeerFeatures('host', ['getmissed']);
});
afterEach(() => {
	resetMissedAsks();
	dropPeerFeatures('host');
	sessionHost.set(null);
	vi.useRealTimers();
});
const o = () => ({ held: (id) => held.has(id) });
const join = () => (askMissed(self, { peer: 'maker', open: true }), vi.advanceTimersByTime(1));

it('a replace from the page we asked, shortly after the ask, is an answer: asked again once the object is free', () => {
	join();
	expect(asks().length).toBe(1);
	held.add('a');
	expect(missedRefused(self, 'host', ['a'], o())).toBe(true);
	vi.advanceTimersByTime(3000);
	expect(asks().length).toBe(1); // still held (the second regular ask comes at 4 s)
	held.clear();
	vi.advanceTimersByTime(1000);
	const again = asks().filter((m) => m.again);
	expect(again.length).toBe(1);
	expect(again[0]).toMatchObject({ from: 'maker', again: ['a'] });
	vi.advanceTimersByTime(5000);
	expect(asks().filter((m) => m.again).length).toBe(1); // once
});

it('not an answer: nothing held in it, another sender, no ask, or long after the ask', () => {
	expect(missedRefused(self, 'host', ['a'], o())).toBe(false); // never asked
	join();
	expect(missedRefused(self, 'host', [], o())).toBe(false);
	expect(missedRefused(self, 'maker', ['a'], o())).toBe(false);
	expect(missedRefused(self, 'host', ['a'], { ...o(), now: Date.now() + MISSED_ANSWER_MS + 1 })).toBe(false);
});

it('held for too long: given up, and no more than MISSED_AGAIN_IDS objects are named', () => {
	join();
	held.add('x0');
	const ids = Array.from({ length: MISSED_AGAIN_IDS + 5 }, (_, i) => 'x' + i);
	expect(missedRefused(self, 'host', ids, o())).toBe(true);
	vi.advanceTimersByTime(MISSED_AGAIN_WAIT_MS + 2000);
	expect(asks().filter((m) => m.again).length).toBe(0);
	// the next one starts over
	join();
	held.clear();
	sent.length = 0;
	askMissed(self, { peer: 'maker2', open: true });
	vi.advanceTimersByTime(1);
	expect(missedRefused(self, 'host', ids, o())).toBe(true);
	vi.advanceTimersByTime(1000);
	expect(asks().find((m) => m.again).again.length).toBe(MISSED_AGAIN_IDS);
});

it('an answer about an object we changed or removed since we asked is dropped, and asked for again', () => {
	const changed = { mine: Infinity, theirs: -Infinity };
	const o2 = { changedAt: (id) => changed[id] ?? -Infinity };
	expect(missedStale(self, 'host', ['mine'], o2)).toBe(false); // never asked
	join();
	expect(missedStale(self, 'host', ['theirs'], o2)).toBe(false);
	expect(missedStale(self, 'maker', ['mine'], o2)).toBe(false);
	expect(missedStale(self, 'host', ['theirs', 'mine'], o2)).toBe(true);
	vi.advanceTimersByTime(1000);
	expect(asks().filter((m) => m.again)[0].again).toEqual(['mine']);
});
