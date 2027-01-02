// Two repairs of n8ao. A leaf (no imports): the unit test loads it beside the real n8ao.
/**
 * three r187 reads `renderTarget.texture.mipmaps.length` with no guard. n8ao 2.0.1 answers `.texture`
 * of its half-resolution target with the ARRAY of its two textures, so every half-res AO frame threw
 * (phone, headset and low tiers). Give that array an empty list. n8ao 2.1 drops the override, but it
 * is held for its frame time (#821): delete this with that bump.
 * @param {any} pass an N8AOPostPass; it makes and drops the target whenever halfRes flips
 */
export function fixHalfResTargets(pass) {
	const fix = (/** @type {any} */ t) => {
		if (Array.isArray(t?.texture)) /** @type {any} */ (t.texture).mipmaps ??= [];
		return t;
	};
	let target = fix(pass.depthDownsampleTarget);
	Object.defineProperty(pass, 'depthDownsampleTarget', {
		configurable: true,
		enumerable: true,
		get: () => target,
		set: (t) => (target = fix(t))
	});
	return pass;
}

/**
 * Corner shadows read one depth a pixel, so hairs a pixel wide come out as dark dots. Head hair marks its pixels (half in alpha,
 * `fine.marks` in render/view.js) and gets a quarter of them, as a coat of fur does; all else keeps its own.
 * @param {any} pass an N8AOPostPass; it makes its last materials anew whenever halfRes or the camera flips @param {{ hair: boolean }} fine
 */
export function spareHair(pass, fine) {
	const spare = (/** @type {any} */ m) => {
		if (!m || m.fragmentShader.includes('tpHair')) return m; // (by its text: n8ao's materials all share one list of uniforms)
		m.uniforms.tpHair = { get value() { return fine.hair ? 1 : 0; } };
		m.fragmentShader = m.fragmentShader.replace('uniform sampler2D sceneDiffuse;', 'uniform sampler2D sceneDiffuse;\nuniform float tpHair;').replace(
			'float finalAo = pow(texel.r, intensity);',
			`float hair1 = tpHair > 0.5 && !isBackgroundDepth(depth) ? clamp(2.0 - 2.0 * sceneTexel.a, 0.0, 1.0) : 0.0;
        if (hair1 > 0.0) sceneTexel.a = 1.0;
        float beside1 = 0.0; // the skin between the thin hairs of a hairline is spared with them: it was dark dots and dashes
        if (tpHair > 0.5 && hair1 < 1.0 && !isBackgroundDepth(depth)) {
          vec2 px1 = 1.0 / vec2(textureSize(sceneDiffuse, 0));
          for (int k = 0; k < 8; k++) {
            vec2 o1 = k < 4 ? 1.5 * vec2(k < 2 ? 1.0 : 0.0, k < 2 ? 0.0 : 1.0) * (k % 2 == 0 ? 1.0 : -1.0) : 3.0 * vec2(k % 2 == 0 ? 1.0 : -1.0, k < 6 ? 1.0 : -1.0);
            beside1 = max(beside1, clamp(2.0 - 2.0 * texture2D(sceneDiffuse, vUv + o1 * px1).a, 0.0, 1.0));
          }
        }
        float finalAo = pow(texel.r, intensity * (1.0 - 0.75 * max(hair1, beside1)));
        finalAo = max(finalAo, 0.7 * max(hair1, beside1)); // (nothing to any power is nothing: a lone hair over skin had single black dots)`
		);
		return m;
	};
	for (const name of ['standardCompositerMaterial', 'neuralCompositerMaterial']) {
		let now = spare(pass[name]);
		Object.defineProperty(pass, name, { configurable: true, enumerable: true, get: () => now, set: (m) => (now = spare(m)) });
	}
	return pass;
}
