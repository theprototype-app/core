import { describe, expect, it } from 'vitest';
import { STRAND_VERTEX } from '../../src/lib/hair/hairShader.js';
import { HELD } from '../../src/lib/hair/hairGlitter.js';

describe('hair glitter', () => {
	it('drops a flake where its hair ends: the line it changes is still in the hair\'s own shader, once', () => {
		expect(HELD).not.toBe(STRAND_VERTEX);
		expect(HELD.split('t > 0.88 * ends').length).toBe(2);
		expect(HELD.split('hgEdge = loose').length).toBe(2); // none at a bare hairline
	});
});
