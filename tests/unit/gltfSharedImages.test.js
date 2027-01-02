import { describe, it, expect } from 'vitest';
import { withSharedImages } from '../../src/lib/gltfSharedImages.js';

/** a stand-in exporter + writer: the plugin wraps processImage, which records the image it was handed */
function harness() {
	/** @type {any[]} */
	const seen = [];
	const writer = { processImage: (/** @type {any} */ image, /** @type {any[]} */ ..._rest) => seen.push(image) - 1 };
	/** @type {any[]} */
	const plugins = [];
	const exporter = { register: (/** @type {any} */ cb) => plugins.push(cb(writer)) };
	withSharedImages(exporter);
	return { writer, seen, plugins };
}
const img = (/** @type {string} */ src, w = 64, h = 64) => ({ src, width: w, height: h });

describe('gltfSharedImages', () => {
	it('three image elements loaded from one data URL reach the writer as the first one', () => {
		const { writer, seen } = harness();
		const a = img('data:image/png;base64,AAAA');
		const b = img('data:image/png;base64,AAAA');
		const c = img('data:image/png;base64,AAAA');
		writer.processImage(a, 1023, false, 'image/png');
		writer.processImage(b, 1023, false, 'image/png');
		writer.processImage(c, 1023, true, 'image/png');
		for (const i of seen) expect(i).toBe(a);
	});

	it('different pictures, canvases, blob URLs and a size mismatch keep their own image', () => {
		const { writer, seen, plugins } = harness();
		const a = img('data:image/png;base64,AAAA');
		const b = img('data:image/png;base64,BBBB');
		const canvas1 = { width: 8, height: 8 };
		const canvas2 = { width: 8, height: 8 };
		const blob1 = img('blob:x/1');
		const blob2 = img('blob:x/1');
		const big = img('data:image/png;base64,AAAA', 128, 128);
		for (const i of [a, b, canvas1, canvas2, blob1, blob2, big]) writer.processImage(i, 1023, false);
		[a, b, canvas1, canvas2, blob1, blob2, big].forEach((i, k) => expect(seen[k]).toBe(i));
		plugins[0].afterParse();
	});
});
