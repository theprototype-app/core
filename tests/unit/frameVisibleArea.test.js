import { describe, it, expect } from 'vitest';
import { visibleRect, coversCanvas, lerpOffset, centreOffset } from '../../src/lib/avatars/characterFraming.js';

const canvas = { left: 0, top: 0, width: 1200, height: 800 };
const win = { w: 1200, h: 800 };

describe('frame in the visible area: the rect', () => {
	it('is the whole canvas with no edge panel', () => {
		const r = visibleRect(canvas, win, {});
		expect(coversCanvas(r, 1200, 800)).toBe(true);
	});
	it('leaves out a right column and a bottom dock', () => {
		const r = visibleRect(canvas, win, { right: 320, bottom: 250 });
		expect(r).toEqual({ x: 0, y: 0, w: 880, h: 550 });
	});
	it('leaves out a left column', () => {
		const r = visibleRect(canvas, win, { left: 300 });
		expect(r).toEqual({ x: 300, y: 0, w: 900, h: 800 });
	});
	it('reads the canvas in its own px when the dock already shortened it', () => {
		// a dock that resizes the viewport: the canvas is 550 tall, the dock sits below it
		const r = visibleRect({ left: 0, top: 0, width: 1200, height: 550 }, win, { bottom: 250 });
		expect(r.h).toBe(550);
	});
	it('falls back to the whole canvas when the panels leave almost nothing', () => {
		const r = visibleRect(canvas, win, { left: 700, right: 700 });
		expect(coversCanvas(r, 1200, 800)).toBe(true);
	});
});

describe('frame in the visible area: the offset', () => {
	it('puts the canvas centre at the rect centre', () => {
		const rect = visibleRect(canvas, win, { right: 320, bottom: 250 });
		const [W, H, x, y] = centreOffset(1200, 800, rect);
		// the target sits at the full view's centre; the sub-window starts at x, y
		expect(W / 2 - x).toBeCloseTo(rect.x + rect.w / 2);
		expect(H / 2 - y).toBeCloseTo(rect.y + rect.h / 2);
	});
	it('glides between two offsets', () => {
		const a = /** @type {[number, number, number, number, number, number]} */ ([1200, 800, 0, 0, 1200, 800]);
		const b = /** @type {[number, number, number, number, number, number]} */ ([1200, 800, 160, 125, 1200, 800]);
		expect(lerpOffset(a, b, 0)).toEqual(a);
		expect(lerpOffset(a, b, 0.5)[2]).toBe(80);
		expect(lerpOffset(a, b, 1)).toEqual(b);
		expect(lerpOffset(a, b, 9)).toEqual(b);
	});
});
