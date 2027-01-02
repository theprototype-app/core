// @ts-nocheck
// NET-16: the one ask / answer table.
import { describe, expect, it, vi } from 'vitest';
import { createAsks } from '../../src/lib/ask.js';

describe('ask table', () => {
	it('the answer settles the one waiting promise, once', async () => {
		const t = createAsks();
		const p = t.ask(() => true, 'a', 1000, 'late');
		expect(t.has('a')).toBe(true);
		expect(t.settle('a', 'yes')).toBe(true);
		expect(t.settle('a', 'again')).toBe(false);
		expect(await p).toBe('yes');
		expect(t.size()).toBe(0);
	});

	it('no answer in time resolves the caller\'s no; a send that did not leave resolves at once', async () => {
		vi.useFakeTimers();
		try {
			const t = createAsks();
			const p = t.ask(() => true, 'b', 500, { ok: false, error: 'no answer' });
			vi.advanceTimersByTime(499);
			expect(t.has('b')).toBe(true);
			vi.advanceTimersByTime(1);
			expect(await p).toEqual({ ok: false, error: 'no answer' });
			expect(await t.ask(() => false, 'c', 500, 'late', 'not sent')).toBe('not sent');
			expect(await t.ask(() => { throw new Error('x'); }, 'd', 500, 'late')).toBe('late');
			expect(t.size()).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('extend gives a waiting request more time and its own late answer', async () => {
		vi.useFakeTimers();
		try {
			const t = createAsks();
			const p = t.wait('e', 100, 'first');
			vi.advanceTimersByTime(90);
			expect(t.extend('e', 1000, 'card timed out')).toBe(true);
			vi.advanceTimersByTime(500);
			expect(t.has('e')).toBe(true);
			vi.advanceTimersByTime(500);
			expect(await p).toBe('card timed out');
			expect(t.extend('e', 10, 'x')).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it('a table made before fake timers are installed still uses them (timers are read at each call)', async () => {
		const t = createAsks();
		vi.useFakeTimers();
		try {
			const p = t.wait('f', 1000, 'late');
			let done = false;
			void p.then(() => (done = true));
			await vi.advanceTimersByTimeAsync(1001);
			expect(done).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});
