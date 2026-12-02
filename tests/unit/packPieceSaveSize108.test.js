// 107b-int-3 (claude:9's #693 row): a pack piece saves by reference, so the 12 MB a scene saves a rigged model with
// does not apply to it; any other model over it is refused (its pose would not come back after a reload).
import { describe, it, expect, vi } from 'vitest';

const BIG = 20 * 1024 * 1024;
vi.mock('../../src/lib/animatedImports', async (orig) => ({ ...(/** @type {any} */ (await orig())), animatedImportPayload: () => ({ byteLength: 20 * 1024 * 1024 }) }));

const { sizeRefusal } = await import('../../src/lib/tpanim/characterTools.js');
const { MAX_SAVED_BYTES } = await import('../../src/lib/animatedImports');

describe('the save-size refusal and pack pieces', () => {
	it('premise: the model is over the save size', () => expect(BIG).toBeGreaterThan(MAX_SAVED_BYTES));
	it('a model of its own over the size is refused with the reason', () => {
		const r = /** @type {any} */ (sizeRefusal({ uuid: 'u1', name: 'Hero', userData: {} }));
		expect(r?.error).toMatch(/over the 12 MB a scene saves a rigged model with/);
	});
	it('a pack piece (animRef with a path) of the same size is exempt', () => {
		expect(sizeRefusal({ uuid: 'u2', name: 'Knight', userData: { animRef: { pack: 'kenney', item: 'knight', path: 'kenney/knight.glb' } } })).toBe(null);
	});
});
