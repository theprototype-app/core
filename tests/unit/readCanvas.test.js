// The picture of a WebGPU canvas (render/readCanvas.js): toBlob in the task that drew, the second way when it gives nothing.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { drawnPicture } from '../../src/lib/render/readCanvas.js';

/** a canvas that is blank in the next task, as a WebGPU one is @param {(back: (b: any) => void, shows: string) => void} toBlob */
function gpuCanvas(toBlob) {
	const c = {
		width: 320,
		height: 200,
		shows: 'blank',
		draws: 0,
		draw: () => {
			c.shows = `picture ${++c.draws}`;
			queueMicrotask(() => (c.shows = 'blank'));
		},
		toBlob: vi.fn((/** @type {any} */ back) => toBlob(back, c.shows)),
		toDataURL: vi.fn(() => `data:${c.shows}`)
	};
	return c;
}
/** @type {any[]} */
let made;
const bitmapOf = (/** @type {any} */ blob) => ({ from: blob.shows, close: vi.fn() });

beforeEach(() => {
	made = [];
	vi.stubGlobal('document', {
		createElement: () => {
			const out = { width: 0, height: 0, got: /** @type {any} */ (null), getContext: () => ({ drawImage: (/** @type {any} */ p) => (out.got = p) }) };
			made.push(out);
			return out;
		}
	});
	vi.stubGlobal('createImageBitmap', vi.fn(async (b) => bitmapOf(b)));
	vi.stubGlobal('Image', class {
		src = '';
		decode = async () => {};
	});
});
afterEach(() => vi.unstubAllGlobals());

describe('drawnPicture', () => {
	const later = (/** @type {any} */ back, /** @type {string} */ shows) => void setTimeout(() => back({ size: 9, shows }), 0);

	it('reads what was drawn, in the same task, and gives the decoded picture free', async () => {
		const c = gpuCanvas(later);
		const out = /** @type {any} */ (await drawnPicture(/** @type {any} */ (c), c.draw));
		expect(out.got.from).toBe('picture 1');
		expect([out.width, out.height]).toEqual([320, 200]);
		expect(out.got.close).toHaveBeenCalledOnce();
		expect(c.draws).toBe(1);
		expect(c.toDataURL).not.toHaveBeenCalled();
	});
	it('keeps the size the canvas had when it was drawn', async () => {
		const c = gpuCanvas(later);
		const p = drawnPicture(/** @type {any} */ (c), c.draw);
		c.width = 10;
		expect((await p).width).toBe(320);
	});
	it('never copies the canvas itself: that is what reads empty', async () => {
		const c = gpuCanvas(later);
		await drawnPicture(/** @type {any} */ (c), c.draw);
		expect(vi.mocked(createImageBitmap).mock.calls.some(([x]) => /** @type {any} */ (x) === c)).toBe(false);
		expect(made[0].got).not.toBe(c);
	});
	it.each([
		['nothing', (/** @type {any} */ back) => back(null)],
		['an empty file', (/** @type {any} */ back) => back({ size: 0 })],
		['an error', () => { throw new Error('no'); }]
	])('toBlob gives %s: drawn once more and read by toDataURL in that task', async (_, toBlob) => {
		const c = gpuCanvas(toBlob);
		const out = /** @type {any} */ (await drawnPicture(/** @type {any} */ (c), c.draw));
		expect(out.got.src).toBe('data:picture 2');
	});
	it('a file that cannot be decoded: the same second way', async () => {
		vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('bad'));
		const c = gpuCanvas(later);
		const out = /** @type {any} */ (await drawnPicture(/** @type {any} */ (c), c.draw));
		expect(out.got.src).toBe('data:picture 2');
	});
	it('what the drawing throws comes through, also the second time', async () => {
		const c = gpuCanvas((back) => back(null));
		await expect(drawnPicture(/** @type {any} */ (c), () => { throw new Error('another scene'); })).rejects.toThrow('another scene');
		let n = 0;
		await expect(drawnPicture(/** @type {any} */ (c), () => { if (n++) throw new Error('switched'); })).rejects.toThrow('switched');
	});
});
