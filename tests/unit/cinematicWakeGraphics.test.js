// @ts-nocheck
// The start of the Cinematic view keeps the graphics process of Chrome on a Mac answering: one small read per tick while it waits
// (src/lib/cinematic/mainContext.js wakeGraphics). Every other device and browser gets nothing of it, not even the canvas.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { wakeGraphics } from '../../src/lib/cinematic/mainContext.js';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const MAC = { platform: 'MacIntel', userAgent: CHROME, maxTouchPoints: 0 };

/** a document that counts what is asked of it; `context` false = this browser gives no WebGL */
function page(context = true) {
	const seen = { canvases: 0, reads: 0, back: 0, lost: false };
	const gl = {
		isContextLost: () => seen.lost,
		clear() {},
		readPixels: () => void seen.reads++,
		getExtension: () => ({ loseContext: () => ((seen.lost = true), void seen.back++) })
	};
	const doc = { createElement: () => (seen.canvases++, { getContext: () => (context ? gl : null) }) };
	return { seen, doc };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('keeping the graphics process awake', () => {
	it.each([
		['Chrome on Windows', { platform: 'Win32', userAgent: WINDOWS, maxTouchPoints: 0 }],
		['Safari on a Mac', { ...MAC, userAgent: SAFARI }],
		['Firefox on a Mac', { ...MAC, userAgent: FIREFOX }],
		['an iPhone', { platform: 'iPhone', userAgent: IPHONE, maxTouchPoints: 5 }],
		['an iPad that calls itself a Mac', { ...MAC, userAgent: SAFARI, maxTouchPoints: 5 }],
		['an iPad that calls itself Chrome on a Mac', { ...MAC, maxTouchPoints: 5 }]
	])('%s: no canvas, no read', (_name, nav) => {
		const { seen, doc } = page();
		const end = wakeGraphics({ doc, nav });
		vi.advanceTimersByTime(1000);
		end();
		expect(seen).toEqual({ canvases: 0, reads: 0, back: 0, lost: false });
	});

	it('Chrome on a Mac: one read per tick', () => {
		const { seen, doc } = page();
		const end = wakeGraphics({ doc, nav: MAC, ms: 100 });
		expect(seen).toMatchObject({ canvases: 1, reads: 0 });
		vi.advanceTimersByTime(100);
		expect(seen.reads).toBe(1);
		vi.advanceTimersByTime(400);
		expect(seen.reads).toBe(5);
		end();
	});

	it('the end stops the reads and gives the context back; a second end does no harm', () => {
		const { seen, doc } = page();
		const end = wakeGraphics({ doc, nav: MAC, ms: 100 });
		vi.advanceTimersByTime(200);
		end();
		expect(vi.getTimerCount()).toBe(0);
		expect(end).not.toThrow();
		vi.advanceTimersByTime(1000);
		expect(seen).toMatchObject({ reads: 2, back: 1 });
	});

	it('a context the browser took away is not read; no context at all is no fault', () => {
		const lost = page();
		const end = wakeGraphics({ doc: lost.doc, nav: MAC, ms: 100 });
		lost.seen.lost = true;
		vi.advanceTimersByTime(300);
		expect(lost.seen.reads).toBe(0);
		end();
		const none = page(false);
		const nothing = wakeGraphics({ doc: none.doc, nav: MAC });
		expect(vi.getTimerCount()).toBe(0);
		expect(nothing).not.toThrow();
	});
});
