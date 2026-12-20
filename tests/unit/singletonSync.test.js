// @ts-nocheck
// NET-08: the shared scene-singleton shape: the two receive rules, the message, the pull answer and its retry.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

const sent = [];
const conn = { open: true, send: (m) => sent.push({ to: 'j', ...m }) };
const peersStore = writable({ send: (m) => sent.push(m), connections: { j: conn } });
vi.mock('../../src/stores/appStore', () => ({ peers: peersStore }));
let now = 100;
vi.mock('../../src/lib/sessionClock', () => ({ sessionNow: () => now }));

const { createSingletonSync, nextStamp } = await import('../../src/lib/singletonSync.js');

beforeEach(() => {
	sent.length = 0;
	conn.open = true;
	now = 100;
});

describe('createSingletonSync', () => {
	it('strict by default, an equal stamp wins only with equalWins', () => {
		const strict = createSingletonSync({ type: 'a', state: () => ({}) });
		const equal = createSingletonSync({ type: 'b', state: () => ({}), equalWins: true });
		expect([strict.newer(5, 5), strict.newer(6, 5), strict.newer(4, 5)]).toEqual([false, true, false]);
		expect([equal.newer(5, 5), equal.newer(6, 5), equal.newer(4, 5)]).toEqual([true, true, false]);
	});

	it('the message spreads the state under its type; broadcast sends it or the given one', () => {
		const s = createSingletonSync({ type: 'music', state: () => ({ volume: 1, changedAt: 3 }) });
		expect(s.message()).toEqual({ type: 'music', volume: 1, changedAt: 3 });
		s.broadcast();
		s.broadcast({ type: 'music', volume: 0 });
		expect(sent).toEqual([{ type: 'music', volume: 1, changedAt: 3 }, { type: 'music', volume: 0 }]);
	});

	it('the pull answer: nothing for an empty list, every message once open, a retry while closed', () => {
		vi.useFakeTimers();
		try {
			let msgs = [];
			const s = createSingletonSync({ type: 'p', state: () => ({}), pullMessages: () => msgs });
			s.sendTo('j');
			expect(sent).toEqual([]);
			msgs = [{ type: 'p', key: 'a' }, { type: 'p', key: 'b' }];
			conn.open = false;
			s.sendTo('j');
			expect(sent).toEqual([]);
			conn.open = true;
			vi.advanceTimersByTime(2000);
			expect(sent).toEqual([{ to: 'j', type: 'p', key: 'a' }, { to: 'j', type: 'p', key: 'b' }]);
			createSingletonSync({ type: 'q', state: () => ({ v: 1 }) }).sendTo('j');
			expect(sent.at(-1)).toEqual({ to: 'j', type: 'q', v: 1 });
		} finally {
			vi.useRealTimers();
		}
	});

	it('nextStamp is above both the clock and the previous stamp', () => {
		expect(nextStamp(5)).toBe(100);
		expect(nextStamp(100)).toBe(101);
		expect(nextStamp(250)).toBe(251);
	});
});
