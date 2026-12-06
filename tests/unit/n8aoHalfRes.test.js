// three r187: WebGLTextures reads `renderTarget.texture.mipmaps.length` unguarded, and n8ao 2.0.1's
// half-resolution target answers `.texture` with an array. The real pass, through every halfRes flip.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
// @ts-ignore - n8ao ships no bundled type declarations
import { N8AOPostPass } from 'n8ao';
import { fixHalfResTargets } from '../../src/lib/n8aoHalfRes.js';

describe('n8ao half-res target on r187', () => {
	it('has a mipmaps list however the target was made', () => {
		const pass = fixHalfResTargets(new N8AOPostPass(new THREE.Scene(), new THREE.PerspectiveCamera(), 64, 64));
		for (const halfRes of [true, false, true]) {
			pass.configuration.halfRes = halfRes;
			if (!halfRes) expect(pass.depthDownsampleTarget).toBe(null);
			else expect(pass.depthDownsampleTarget.texture.mipmaps).toEqual([]);
		}
	});
});
