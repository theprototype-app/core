// A LEAF. Contrast, saturation and a hue turn can push a dark or strong colour below zero. The next effect
// converts between sRGB and linear with `pow`, and `pow` of a negative number is undefined in GLSL: it
// comes back white in the dark parts of the picture (seen on Metal and on NVIDIA). So a grading effect never hands one on.

/** the line that ends a grade, for `color` in the headset's in-material version */
export const FLOOR_LINE = 'color = max(color, vec3(0.0));';

/** @template T
 * @param {T} effect a postprocessing effect with a mainImage that writes outputColor @returns {T} the same effect */
export function floorColour(effect) {
	const shader = /** @type {any} */ (effect); // its types call setFragmentShader protected
	const src = shader.getFragmentShader();
	const end = src.lastIndexOf('}');
	shader.setFragmentShader(src.slice(0, end) + 'outputColor.rgb=max(outputColor.rgb,vec3(0.0));' + src.slice(end));
	return effect;
}
