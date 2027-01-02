// Equal pictures are saved once: what is written opens as it was, and a file that lies about its table opens safely.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { shareGeometries } from '../../src/lib/sharedGeometryWrite.js';
import { inflateSharedPictures, sharePictures, PICTURES_EXPAND_MAX, PICTURE_USES_MAX, STAND_IN } from '../../src/lib/sharedPictures.js';
import { openPayload } from '../../src/lib/format/open.js';
import { PACK_FIELDS } from '../../src/lib/community/bundleCore.js';
import { SESSION_FORMAT_MINOR } from '../../src/lib/format/upgrades.js';
import { cannotOpenText, MAX_SESSION_BYTES } from '../../src/lib/sessionSize.js';

/** @param {string} seed @param {number} [n] */
const picture = (seed, n = 4000) => 'data:image/png;base64,' + seed.repeat(n);
/** @param {number} i @param {string} url @param {string} [map] */
const plank = (i, url, map) => ({
	images: [{ uuid: 'i' + i, url }],
	textures: [{ uuid: 't' + i, image: 'i' + i }],
	materials: [{ uuid: 'm' + i, type: 'MeshStandardMaterial', map: 't' + i, ...(map ? { userData: { mapDataUrl: map, mapSource: 'wood' } } : {}) }],
	object: { uuid: 'o' + i, type: 'Mesh' }
});
const scene = (/** @type {any[]} */ objects) => ({ format: 1, formatMinor: SESSION_FORMAT_MINOR, physics: { play: { walker: false } }, objects });
/** @param {any} p */
const file = (p) => JSON.parse(JSON.stringify(p));

describe('a picture used more than once is written once', () => {
	const wood = picture('AAAA');
	const stone = picture('BBBB');
	const before = scene([plank(0, wood, wood), plank(1, wood, wood), plank(2, stone), plank(3, wood)]);

	it('one row, small uses, and the file shrinks', () => {
		const written = sharePictures(before);
		expect(written.sharedPictures).toEqual([wood]);
		expect(written.objects[1].images[0]).toEqual({ uuid: 'i1', url: STAND_IN, sharedPicture: 0 });
		expect(written.objects[1].materials[0]).toMatchObject({ sharedMapPicture: 0, userData: { mapDataUrl: STAND_IN, mapSource: 'wood' } });
		expect(written.objects[2]).toBe(before.objects[2]); // used once: written as before
		expect(JSON.stringify(written).split(wood).length - 1).toBe(1);
	});
	it('the live payload is not written', () => {
		const copy = file(before);
		sharePictures(before);
		expect(before).toEqual(copy);
	});
	it('comes back exactly as it was, through the one door', () => {
		const back = openPayload(JSON.stringify(sharePictures(before)));
		expect(back).toEqual(before);
		expect(JSON.stringify(back)).toBe(JSON.stringify(before));
	});
	it('works beside shared meshes', () => {
		const mesh = { type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } } } };
		const both = scene([0, 1].map((i) => ({ ...plank(i, wood), geometries: [{ uuid: 'g' + i, ...mesh }] })));
		const written = sharePictures(shareGeometries(both));
		expect(Object.keys(written)).toEqual(expect.arrayContaining(['sharedGeometries', 'sharedPictures']));
		expect(openPayload(file(written))).toEqual(both);
	});
	it('a scene without repeats is the same object, and sharing twice changes nothing', () => {
		const plain = scene([plank(0, wood), plank(1, stone)]);
		expect(sharePictures(plain)).toBe(plain);
		const once = sharePictures(before);
		expect(sharePictures(once)).toBe(once);
	});
	it('leaves alone what is no picture text: tiny icons, raw pixels, six-sided pictures, outside addresses', () => {
		const odd = [STAND_IN, { data: [1, 2], width: 1, height: 1, type: 'Uint8Array' }, [wood, wood], 'https://example.com/' + 'a'.repeat(900)];
		const p = scene(odd.flatMap((url, i) => [plank(i * 2, /** @type {any} */ (url)), plank(i * 2 + 1, /** @type {any} */ (url))]));
		expect(sharePictures(p)).toBe(p);
	});
	it('the writer shares no more than the reader takes back', () => {
		for (const max of [0, wood.length, wood.length * 4, wood.length * 5, 1e9]) {
			const written = file(sharePictures(before, max));
			expect(inflateSharedPictures(written, max)).toEqual(before);
		}
	});
});

describe('an older file and an odd one', () => {
	it('a file without a table is untouched', () => {
		const old = scene([plank(0, picture('AAAA'))]);
		expect(inflateSharedPictures(old)).toBe(old);
		expect(old.objects[0].images[0].url).toBe(picture('AAAA'));
	});
	it('a use of a missing or wrong row shows the plain colour', () => {
		const table = [picture('AAAA'), 7, null, { url: 'x' }, 'https://example.com/a.png', 'data:text/html,<script>', '__proto__'];
		const refs = [1, 2, 3, 4, 5, 6, 99, -1, 0.5, 1e99, '0', null, {}, 'length', '__proto__'];
		const p = { ...scene(refs.map((r, i) => ({ images: [{ uuid: 'i' + i, url: 'https://example.com/b.png', sharedPicture: r }], materials: [{ uuid: 'm' + i, sharedMapPicture: r }] }))), sharedPictures: table };
		const back = openPayload(file(p));
		expect(back.objects.every((/** @type {any} */ el) => el.images[0].url === STAND_IN && !('sharedPicture' in el.images[0]) && !('sharedMapPicture' in el.materials[0]) && !el.materials[0].userData)).toBe(true);
		expect('sharedPictures' in back).toBe(false);
	});
	it('a table that is no list, and rows that are no objects, do not throw', () => {
		for (const sharedPictures of [null, 5, 'x', {}, { 0: picture('AAAA') }])
			expect(openPayload({ format: 1, sharedPictures, objects: [null, 3, {}, { images: 5, materials: 'x' }, { images: [null, 1, { sharedPicture: 0 }], materials: [null, 2] }] }).sharedPictures).toBeUndefined();
	});
	it('a small file that names one picture very often is refused before anything is decoded, with a plain reason', () => {
		const big = picture('AAAA', 1 << 20); // 4 MB
		const p = { ...scene(Array.from({ length: 200 }, (_, i) => ({ images: [{ uuid: 'i' + i, url: STAND_IN, sharedPicture: 0 }] }))), sharedPictures: [big] };
		/** @type {any} */ let error;
		try {
			openPayload(p);
		} catch (e) {
			error = e;
		}
		expect(error?.expandsPastMb).toBe(200);
		expect(cannotOpenText('a.tpscene', error)).toMatch(/its pictures take more than 200 MB/);
	});
});

describe('the limits', () => {
	const uses = (/** @type {any} */ p) => p.objects.filter((/** @type {any} */ el) => 'sharedPicture' in el.images[0]).length;
	it('follow the size of a whole scene', () => {
		expect(PICTURES_EXPAND_MAX).toBe(4 * MAX_SESSION_BYTES);
	});
	it('a file may name so many uses and no more, however small the picture', () => {
		const file = (/** @type {number} */ n) => ({ ...scene(Array.from({ length: n }, (_, i) => ({ images: [{ uuid: 'i' + i, url: STAND_IN, sharedPicture: 0 }] }))), sharedPictures: [picture('AAAA', 1)] });
		expect(() => openPayload(file(PICTURE_USES_MAX))).not.toThrow();
		/** @type {any} */ let error;
		try {
			openPayload(file(PICTURE_USES_MAX + 1));
		} catch (e) {
			error = e;
		}
		expect(cannotOpenText('a.tpscene', error)).toMatch(/repeats its pictures more than 2000 times/);
	});
	it('a scene with more uses than that is saved with the rest in full, and opens', () => {
		const wood = picture('AAAA', 200);
		const many = scene(Array.from({ length: PICTURE_USES_MAX + 50 }, (_, i) => ({ images: [{ uuid: 'i' + i, url: wood }] })));
		const written = sharePictures(many);
		expect(uses(written)).toBe(PICTURE_USES_MAX);
		expect(openPayload(file(written))).toEqual(many);
	});
	it('a scene at the size limit opens, and can be written as one text and shared again', () => {
		const big = picture('AAAA', 1 << 19); // 2 MB
		const n = Math.floor(PICTURES_EXPAND_MAX / big.length);
		const full = scene(Array.from({ length: n + 5 }, (_, i) => ({ images: [{ uuid: 'i' + i, url: big }] })));
		const written = sharePictures(full);
		expect(uses(written)).toBe(n);
		const back = openPayload(JSON.stringify(written));
		expect(() => JSON.stringify(back)).not.toThrow();
		expect(sharePictures(back).sharedPictures).toHaveLength(1);
	});
	it('a stored record keeps its table; any other value under the key is no table', () => {
		const wood = picture('AAAA');
		const stored = sharePictures(scene([plank(0, wood), plank(1, wood)]));
		expect(sharePictures(stored)).toBe(stored);
		for (const odd of [null, 5, 'x', {}]) {
			const live = { ...scene([plank(0, wood), plank(1, wood)]), sharedPictures: odd };
			expect(sharePictures(live).sharedPictures).toEqual([wood]);
			expect('sharedPictures' in sharePictures({ ...scene([plank(0, wood)]), sharedPictures: odd })).toBe(false);
		}
	});
	it('a kit part keeps its pictures: the table travels, and the install puts them back', () => {
		expect(PACK_FIELDS.part).toEqual(expect.arrayContaining(['sharedGeometries', 'sharedPictures']));
		const install = readFileSync(new URL('../../src/lib/community/communityInstall.js', import.meta.url), 'utf8');
		expect(install.indexOf('part = inflateSharedPictures(inflateSharedGeometries(part))')).toBeGreaterThan(-1);
		expect(install.indexOf('part = inflateSharedPictures(')).toBeLessThan(install.indexOf('of Array.isArray(part.objects)'));
	});
});

describe('every store that keeps a scene writes the shared form', () => {
	const src = (/** @type {string} */ f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
	it('files, stored sessions and checkpoints', () => {
		expect(src('sessionZip.js')).toMatch(/JSON\.stringify\(sharePictures\(shareGeometries\(wire\)\)\)/);
		expect(src('sessionFormat.js').match(/[= ,(]sharePictures\(payload\)/g)).toHaveLength(2);
		// at once: a load waits for its backup, so nothing is fetched on the way (see sharedPictures.js)
		expect(src('sharedPictures.js')).not.toMatch(/\bimport\s*\(|^import /m);
		expect(src('checkpoints.js')).toMatch(/idbPut\(KEY \+ id, kept\)/);
	});
});
