// What the app saves, it opens: the writer shares repeated meshes only as far as the reader takes them back.
import { describe, it, expect } from 'vitest';
import { shareGeometries } from '../../src/lib/sharedGeometryWrite.js';
import { inflateSharedGeometries, SHARED_EXPAND_MAX_BYTES } from '../../src/lib/sharedGeometry.js';
import { openPayload } from '../../src/lib/format/open.js';

/** @param {number} seed @param {number} points */
const mesh = (seed, points) => ({ type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: Array.from({ length: points * 3 }, (_, i) => ((i * 7 + seed) % 1000) / 1000) } } } });
/** @param {Array<[any, number]>} rows a shape and how often it stands in the scene */
const scene = (rows) => ({ format: 1, objects: rows.flatMap(([g, n], r) => Array.from({ length: n }, (_, i) => ({ geometries: [{ uuid: 'g' + r + '-' + i, ...g }] }))) });
/** @param {any} p */
const clone = (p) => JSON.parse(JSON.stringify(p));
/** @param {any} p */
const shapes = (p) => p.objects.map((/** @type {any} */ el) => el.geometries[0]);

describe('a saved scene opens again', () => {
	it('many copies of a big mesh past the real limit', () => {
		const tree = mesh(1, 90000);
		const size = JSON.stringify(tree).length;
		const copies = Math.ceil(SHARED_EXPAND_MAX_BYTES / size) + 3;
		const written = shareGeometries(scene([[tree, copies]]));
		const file = clone(written);
		expect(() => openPayload(file)).not.toThrow();
		expect(shapes(file)).toHaveLength(copies);
		expect(shapes(file).every((/** @type {any} */ g) => g.data?.attributes?.position?.array.length === 270000)).toBe(true);
		// still shared as far as the limit allows
		expect(written.objects.filter((/** @type {any} */ el) => 'sharedGeometry' in el.geometries[0])).toHaveLength(Math.floor(SHARED_EXPAND_MAX_BYTES / size));
	});

	it('every mix of shapes and limits comes back as it was', () => {
		const rows = /** @type {Array<[any, number]>} */ ([[mesh(1, 40), 9], [mesh(2, 300), 4], [mesh(3, 10), 30], [mesh(4, 80), 1], [mesh(5, 120), 2]]);
		const before = scene(rows);
		const whole = JSON.stringify(before).length;
		for (let max = 0; max <= whole + 1000; max += 997) {
			const file = clone(shareGeometries(before, max));
			const back = inflateSharedGeometries(file, max);
			expect(back.objects).toEqual(before.objects);
		}
	});

	it('a scene under the limit is written as before: every repeat shared', () => {
		const written = shareGeometries(scene([[mesh(1, 40), 3], [mesh(2, 40), 1]]));
		expect(written.sharedGeometries).toHaveLength(1);
		expect(shapes(written).map((/** @type {any} */ g) => g.sharedGeometry)).toEqual([0, 0, 0, undefined]);
	});
});
