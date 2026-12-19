// gaps-hud-play (G1): create_hud sizes a text element to its text, so a message is not cut mid-word.
import { describe, it, expect } from 'vitest';
import { fitTextBox, TEXT_FIT_MAX_W } from '../../src/lib/ai/hudToolsCore.js';

const MIN = { w: 160, h: 28 };

describe('fitTextBox', () => {
	it('keeps the kind default for a short label', () => {
		expect(fitTextBox('Score: 0', 14, MIN)).toEqual({ w: 160, h: 28 });
	});
	it('widens a one-line win message so it fits on one line at its size', () => {
		const text = 'You found all 5 pearls! You win!';
		const box = fitTextBox(text, 30, MIN);
		expect(box.w).toBeGreaterThanOrEqual(Math.ceil(text.length * 30 * 0.6));
		expect(box.h).toBeGreaterThanOrEqual(30);
		expect(box.h).toBeLessThan(30 * 2);
	});
	it('caps the width and grows the height for a long line', () => {
		const box = fitTextBox('x'.repeat(400), 20, MIN);
		expect(box.w).toBe(TEXT_FIT_MAX_W);
		expect(box.h).toBeGreaterThan(20 * 3);
	});
	it('counts every line', () => {
		const one = fitTextBox('Line one', 16, MIN);
		const three = fitTextBox('Line one\nLine two\nLine three', 16, MIN);
		expect(three.h).toBeGreaterThan(one.h);
	});
	it('leaves room for a live number to grow', () => {
		expect(fitTextBox('Pearls: 0 / 5', 24, MIN).w).toBeGreaterThan(fitTextBox('Pearls: 0 / x', 24, MIN).w);
	});
	it('never shrinks below the minimum it is given', () => {
		expect(fitTextBox('Hi', 14, { w: 640, h: 56 })).toEqual({ w: 640, h: 56 });
	});
});
