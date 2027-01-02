// three r187: WebGLTextures reads `renderTarget.texture.mipmaps.length` unguarded, and n8ao 2.0.1's
// half-resolution target answers `.texture` with an array. The real pass, through every halfRes flip.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
// @ts-ignore - n8ao ships no bundled type declarations
import { N8AOPostPass } from 'n8ao';
import { fixHalfResTargets, spareHair } from '../../src/lib/n8aoHalfRes.js';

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

describe('head hair gets a quarter of the corner shadows', () => {
	it('every last shader n8ao makes knows the hair, and only while some was drawn', () => {
		const fine = { hair: false };
		const pass = spareHair(new N8AOPostPass(new THREE.Scene(), new THREE.PerspectiveCamera(), 64, 64), fine);
		const knows = (/** @type {any} */ m) => {
			expect(m.fragmentShader).toContain('uniform float tpHair;');
			expect(m.fragmentShader).toContain('intensity * (1.0 - 0.75 * max(hair1, beside1))'); // the skin between a hairline's thin hairs is spared with them
			expect(m.fragmentShader).toContain('if (tpHair > 0.5 && hair1 < 1.0 && !isBackgroundDepth(depth))'); // looked for only while hair is drawn
			expect(m.fragmentShader).not.toContain('pow(texel.r, intensity)');
		};
		knows(pass.standardCompositerMaterial);
		expect(pass.effectCompositerQuad.material).toBe(pass.standardCompositerMaterial);
		const before = pass.standardCompositerMaterial;
		pass.configuration.halfRes = true; // makes them anew
		expect(pass.standardCompositerMaterial).not.toBe(before);
		knows(pass.standardCompositerMaterial);
		knows(pass.neuralCompositerMaterial);
		expect(pass.standardCompositerMaterial.uniforms.tpHair.value).toBe(0);
		fine.hair = true;
		expect(pass.standardCompositerMaterial.uniforms.tpHair.value).toBe(1);
	});
});
