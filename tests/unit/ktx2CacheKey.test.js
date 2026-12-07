// @ts-nocheck — a plain object stands in for a three Texture
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Texture } from 'three';
import { cacheKeyOf, CACHE_KEY_FIELDS } from '../../src/lib/ktx2Twins.js';

// r187-reds: ktx2Twins tells "the GL texture bound now is the compressed twin" by rebuilding
// three's upload cache key. r187 added mipmapsAutoUpdate to that key; the copy here lacked it, so
// the key never matched and every twin was uploaded again on every frame. This reads three's own
// getTextureCacheKey, so the next three bump that changes it fails here, not on a GPU.
const src = readFileSync(new URL('../../node_modules/three/src/renderers/webgl/WebGLTextures.js', import.meta.url), 'utf8');

/** the fields three pushes into its key, read from a three source text @param {string} text */
function fieldsOf(text) {
	const body = text.slice(text.indexOf('function getTextureCacheKey'));
	return [...body.slice(0, body.indexOf('return array.join()')).matchAll(/array\.push\(\s*texture\.(\w+)/g)].map((m) => m[1]);
}

describe('ktx2Twins cacheKeyOf', () => {
	it('lists the same fields, in the same order, as three\u2019s getTextureCacheKey', () => {
		const fields = fieldsOf(src);
		expect(fields.length).toBeGreaterThan(10);
		// the one list cacheKeyOf and twinState's probe read
		expect(CACHE_KEY_FIELDS).toEqual(fields);
		const t = {};
		fields.forEach((f, i) => (t[f] = 'v' + i));
		expect(cacheKeyOf(t)).toBe(fields.map((f, i) => (f === 'wrapR' ? t[f] || 0 : 'v' + i)).join());
	});

	it('the build the app bundles keys by the same fields as the source this test reads', () => {
		const dir = new URL('../../node_modules/three/build/', import.meta.url);
		const built = ['three.module.js', 'three.core.js'].map((f) => readFileSync(new URL(f, dir), 'utf8')).find((t) => t.includes('function getTextureCacheKey'));
		expect(built, 'getTextureCacheKey is in neither build file').toBeTruthy();
		expect(fieldsOf(built)).toEqual(fieldsOf(src));
	});

	it('a fresh three Texture keys the way three would key it', () => {
		const tex = new Texture();
		const fields = fieldsOf(src);
		expect(cacheKeyOf(tex)).toBe(fields.map((f) => (f === 'wrapR' ? tex[f] || 0 : tex[f])).join());
	});

	it('wrapR falls back to 0 the way three writes it', () => {
		expect(cacheKeyOf({}).split(',')[2]).toBe('0');
	});
});
