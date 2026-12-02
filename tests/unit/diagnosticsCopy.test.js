// mac-safari-fixes-1 (REPORT card 5): Copy diagnostics writes the clipboard INSIDE the click.
// Before: copyDiagnostics AWAITED navigator.storage.estimate() and only then called writeText,
// and WebKit refuses a clipboard write once the click's task has passed (Safari 27.2 refuses
// every write made outside a gesture, measured 30 Nov). The fake clipboard below keeps WebKit's
// rule: a write is accepted only when it is CALLED while the click runs; what it waits for after
// that (a promised ClipboardItem value) may arrive later.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const page = { inGesture: false };

/** an estimate that takes a turn of the event loop, like the real one */
const storage = { estimate: () => new Promise((r) => setTimeout(() => r({ usage: 1234, quota: 999999 }), 5)) };

/** @param {{item?: boolean, promiseValues?: boolean}} [opts] */
function makeClipboard({ item = true, promiseValues = true } = {}) {
	const board = { text: /** @type {string | null} */ (null), calls: /** @type {string[]} */ ([]) };
	const clipboard = {
		/** @param {string} text */
		writeText(text) {
			board.calls.push('writeText' + (page.inGesture ? ':in' : ':late'));
			if (!page.inGesture) return Promise.reject(new DOMException('not allowed', 'NotAllowedError'));
			board.text = text;
			return Promise.resolve();
		},
		/** @param {any[]} items */
		write(items) {
			board.calls.push('write' + (page.inGesture ? ':in' : ':late'));
			if (!page.inGesture) return Promise.reject(new DOMException('not allowed', 'NotAllowedError'));
			const value = items[0].items['text/plain'];
			if (!promiseValues && typeof value?.then === 'function') return Promise.reject(new TypeError('a Blob, please'));
			return Promise.resolve(value)
				.then((/** @type {Blob} */ blob) => blob.text())
				.then((text) => {
					board.text = text;
				});
		}
	};
	if (!item) delete (/** @type {any} */ (clipboard)).write;
	return { board, clipboard };
}

class FakeClipboardItem {
	/** @param {Record<string, any>} items */
	constructor(items) {
		this.items = items;
	}
}

/** run `fn` the way a click handler does: synchronously, inside the gesture */
function click(/** @type {() => Promise<boolean>} */ fn) {
	page.inGesture = true;
	try {
		return fn();
	} finally {
		page.inGesture = false;
	}
}

/** @type {typeof import('../../src/lib/diagnostics.js')} */
let diag;
beforeEach(async () => {
	page.inGesture = false;
	vi.resetModules();
	diag = await import('../../src/lib/diagnostics.js');
});
afterEach(() => {
	vi.unstubAllGlobals();
});

/** @param {ReturnType<typeof makeClipboard>['clipboard']} clipboard @param {boolean} item */
function stub(clipboard, item) {
	vi.stubGlobal('navigator', { clipboard, storage, userAgent: 'test', language: 'en' });
	if (item) vi.stubGlobal('ClipboardItem', FakeClipboardItem);
	else vi.stubGlobal('ClipboardItem', undefined);
}

describe('copyDiagnostics writes inside the gesture', () => {
	it('ClipboardItem with a promised text: the write is issued in the click, the storage figure arrives after', async () => {
		const { board, clipboard } = makeClipboard();
		stub(clipboard, true);
		const ok = await click(() => diag.copyDiagnostics());
		expect(ok).toBe(true);
		expect(board.calls).toEqual(['write:in']);
		const bundle = JSON.parse(/** @type {string} */ (board.text));
		expect(bundle.storage).toEqual({ usage: 1234, quota: 999999 }); // read now, not from a cache
		expect(bundle.version).toBeTypeOf('string');
	});

	it('no ClipboardItem: writeText first thing, with the figure cached when the panel opened', async () => {
		const { board, clipboard } = makeClipboard({ item: false });
		stub(clipboard, false);
		await diag.primeDiagnostics(); // Settings opened
		const ok = await click(() => diag.copyDiagnostics());
		expect(ok).toBe(true);
		expect(board.calls).toEqual(['writeText:in']);
		const bundle = JSON.parse(/** @type {string} */ (board.text));
		expect(bundle.storage.usage).toBe(1234);
		expect(bundle.storage.measuredAt).toBeTypeOf('string'); // a cached figure says when it was read
	});

	it('no ClipboardItem and no cache yet: still written in the click, just without the storage line', async () => {
		const { board, clipboard } = makeClipboard({ item: false });
		stub(clipboard, false);
		const ok = await click(() => diag.copyDiagnostics());
		expect(ok).toBe(true);
		expect(board.calls).toEqual(['writeText:in']);
		expect(JSON.parse(/** @type {string} */ (board.text)).storage).toBeUndefined();
	});

	it('a ClipboardItem that refuses a promised value falls back to writeText (late, as before)', async () => {
		const { board, clipboard } = makeClipboard({ promiseValues: false });
		stub(clipboard, true);
		const ok = await click(() => diag.copyDiagnostics());
		// the fake keeps WebKit's rule, so the late plain write is refused here; a browser that refuses
		// promise values (none known today) grants it on its own transient activation
		expect(board.calls).toEqual(['write:in', 'writeText:late']);
		expect(ok).toBe(false); // no document in node: the textarea fallback reports false
	});

	it('the old shape, for the record: an awaited estimate before writeText loses the gesture', async () => {
		const { board, clipboard } = makeClipboard({ item: false });
		stub(clipboard, false);
		const oldCopy = async () => {
			await navigator.storage.estimate();
			await navigator.clipboard.writeText('x');
		};
		await click(() => oldCopy().then(() => true, () => false));
		expect(board.calls).toEqual(['writeText:late']);
		expect(board.text).toBe(null);
	});
});
