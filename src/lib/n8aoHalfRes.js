// A leaf (no imports): the unit test loads it beside the real n8ao.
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
