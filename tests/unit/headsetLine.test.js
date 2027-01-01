import { describe, it, expect } from 'vitest';
import { createLineQueue, readMs, wrap, loadText, questionText, MIN_MS, MAX_MS, REMIND_MS, REMINDERS, WAITING, COLS, ROWS } from '../../src/lib/vr/headsetLineCore.js';

describe('the headset line', () => {
	it('shows one line for its reading time, then nothing', () => {
		const q = createLineQueue();
		q.say('Hello there');
		expect(q.at(0)).toBe('Hello there');
		expect(q.at(readMs('Hello there') - 1)).toBe('Hello there');
		expect(q.at(readMs('Hello there'))).toBe('');
	});
	it('a long line gives way after the shortest time when another waits', () => {
		const q = createLineQueue();
		const long = 'x'.repeat(300);
		q.say(long);
		expect(readMs(long)).toBe(MAX_MS);
		q.at(0);
		q.say('next');
		expect(q.at(MIN_MS - 1)).toBe(long);
		expect(q.at(MIN_MS)).toBe('next');
	});
	it('a line with its own time comes at once and keeps it, also when the page said the same words first', () => {
		const q = createLineQueue();
		q.say('old');
		expect(q.at(0)).toBe('old');
		q.say('waiting');
		q.say('Aligned for now.');
		q.say('Aligned for now.', 9000);
		expect(q.at(1)).toBe('Aligned for now.');
		expect(q.at(9000)).toBe('Aligned for now.');
		expect(q.at(9001)).toBe('waiting');
		q.say('second press', 9000);
		expect(q.at(9002)).toBe('second press');
		q.say('third press', 9000);
		expect(q.at(9003)).toBe('third press');
		expect(q.at(18003)).toBe('');
	});
	it('a question cut short by such a line comes back after it', () => {
		const q = createLineQueue();
		q.ask('k', 'Share?');
		q.at(0);
		q.say('now', 5000);
		expect(q.at(1)).toBe('now');
		expect(q.at(5001)).toBe(questionText('Share?'));
	});
	it('does not say the same words twice while they are up, and keeps the newest when many wait', () => {
		const q = createLineQueue();
		q.say('a');
		q.at(0);
		q.say('a');
		for (let i = 0; i < WAITING + 3; i++) q.say('m' + i);
		const seen = [];
		for (let t = 0; t < 60000; t += 500) if (q.at(t) && q.at(t) !== seen.at(-1)) seen.push(q.at(t));
		expect(seen).toEqual(['a', 'm3', 'm4', 'm5', 'm6']);
	});
	it('a question goes first, comes back, stops after its reminders, and leaves at the answer', () => {
		const q = createLineQueue();
		q.say('first');
		q.say('second');
		q.ask('k', 'Share?');
		expect(q.at(0)).toBe(questionText('Share?'));
		let times = 0;
		let was = '';
		for (let t = 0; t < REMIND_MS * (REMINDERS + 4); t += 1000) {
			const l = q.at(t);
			if (l === questionText('Share?') && was !== l) times++;
			was = l;
		}
		expect(times).toBe(1 + REMINDERS);
		q.ask('j', 'Other?');
		const t = REMIND_MS * 20;
		expect(q.at(t)).toBe(questionText('Other?'));
		q.answered('j');
		expect(q.at(t + 1)).toBe('');
	});
	it('a load fills the gaps and steps aside for a line', () => {
		const q = createLineQueue();
		q.live(loadText({ name: 'Harbour', done: 30, total: 120 }));
		expect(q.at(0)).toBe('Loading Harbour: 25 %');
		q.say('hi');
		expect(q.at(1)).toBe('hi');
		expect(q.at(MIN_MS + 1)).toBe('Loading Harbour: 25 %');
		q.live('');
		expect(q.at(MIN_MS + 2)).toBe('');
	});
	it('wraps on words, cuts a word longer than a row, and ends a text that is too long with an ellipsis', () => {
		expect(wrap('one two three', 7)).toEqual(['one two', 'three']);
		expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
		const rows = wrap('word '.repeat(200));
		expect(rows).toHaveLength(ROWS);
		expect(rows.every((r) => r.length <= COLS)).toBe(true);
		expect(rows[ROWS - 1].endsWith('\u2026')).toBe(true);
	});
});
