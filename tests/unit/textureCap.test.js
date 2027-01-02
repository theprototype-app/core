import { describe, it, expect } from 'vitest';
import { textureMaxSide, capTextureImage, TEXTURE_CAP_DESKTOP, TEXTURE_CAP_SMALL, TEXTURE_CAP_HINT } from '../../src/lib/textureCap.js';

describe('slot texture cap per device class', () => {
	it('desktop gets 2048, everything else 1024', () => {
		expect(textureMaxSide('desktop')).toBe(2048);
		expect(textureMaxSide('phone')).toBe(1024);
		expect(textureMaxSide('tablet')).toBe(1024);
		expect(textureMaxSide('desktop', true)).toBe(1024); // Quest
		expect(TEXTURE_CAP_DESKTOP).toBe(2048);
		expect(TEXTURE_CAP_SMALL).toBe(1024);
	});
	it('the picker hint names both caps', () => {
		expect(TEXTURE_CAP_HINT).toContain('2048');
		expect(TEXTURE_CAP_HINT).toContain('1024');
		expect(TEXTURE_CAP_HINT).not.toContain('\u2014');
	});
	it('capTextureImage leaves a small image alone and does nothing without a document', () => {
		const tex = { image: { width: 800, height: 600 } };
		expect(capTextureImage(tex, 1024)).toBe(false);
		const big = { image: { width: 2048, height: 2048 } };
		expect(capTextureImage(big, 1024)).toBe(false); // node: no document
	});
});
