// @ts-nocheck — a plain object stands in for a three Texture
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Texture } from 'three';
import { cacheKeyOf } from '../../src/lib/ktx2Twins.js';

// r187-reds: ktx2Twins tells "the GL texture bound now is the compressed twin" by rebuilding
// three's upload cache key. r187 added mipmapsAutoUpdate to that key; the copy here lacked it, so
// the key never matched and every twin was uploaded again on every frame. This reads three's own
// getTextureCacheKey, so the next three bump that changes it fails here, not on a GPU.
const src = readFileSync(new URL('../../node_modules/three/src/renderers/webgl/WebGLTextures.js', import.meta.url), 'utf8');

describe('ktx2Twins cacheKeyOf', () => {
	it('lists the same fields, in the same order, as three’s getTextureCacheKey', () => {
		const body = src.slice(src.indexOf('function getTextureCacheKey'));
		const fields = [...body.slice(0, body.indexOf('return array.join()')).matchAll(/array\.push\(\s*texture\.(\w+)/g)].map((m) => m[1]);
		expect(fields.length).toBeGreaterThan(10);
		const t = {};
		fields.forEach((f, i) => (t[f] = 'v' + i));
		expect(cacheKeyOf(t)).toBe(fields.map((f, i) => (f === 'wrapR' ? t[f] || 0 : 'v' + i)).join());
	});

	it('a fresh three Texture keys the way three would key it', () => {
		const tex = new Texture();
		const body = src.slice(src.indexOf('function getTextureCacheKey'));
		const fields = [...body.slice(0, body.indexOf('return array.join()')).matchAll(/array\.push\(\s*texture\.(\w+)/g)].map((m) => m[1]);
		expect(cacheKeyOf(tex)).toBe(fields.map((f) => (f === 'wrapR' ? tex[f] || 0 : tex[f])).join());
	});
});
