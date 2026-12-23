// A grading effect never hands on a colour below zero (white specks in dark areas on Metal).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BrightnessContrastEffect, HueSaturationEffect } from 'postprocessing';
import { floorColour } from '../../src/lib/post/colourFloor.js';
import { planXrLook } from '../../src/lib/xrLookCore.js';

describe('floorColour', () => {
	for (const [name, make] of /** @type {Array<[string, () => any]>} */ ([
		['brightness / contrast', () => new BrightnessContrastEffect({ contrast: 0.16 })],
		['hue / saturation', () => new HueSaturationEffect({ saturation: 0.16 })]
	]))
		it(name + ': the last thing the shader does is the floor', () => {
			const effect = floorColour(make());
			const src = effect.getFragmentShader();
			expect(src.trim().endsWith('outputColor.rgb=max(outputColor.rgb,vec3(0.0));}')).toBe(true);
			expect(src.indexOf('outputColor=vec4(')).toBeLessThan(src.lastIndexOf('outputColor.rgb=max('));
			expect(src.split('{').length).toBe(src.split('}').length);
		});

	it('both effects of the scene stack are made with it', () => {
		const src = readFileSync('src/lib/postEffects.js', 'utf8').replace(/\s+/g, ' ');
		expect(src).toMatch(/floorColour\( ?new BrightnessContrastEffect/);
		expect(src).toMatch(/floorColour\( ?new HueSaturationEffect/);
		expect(src.match(/new (BrightnessContrast|HueSaturation)Effect/g)).toHaveLength(2);
	});
});

describe('the headset version of the same grade', () => {
	/** run the plan's lines on one colour @param {any[]} effects @param {number[]} rgb */
	const grade = (effects, rgb) => {
		const lines = planXrLook(effects.map((e) => ({ enabled: true, ...e })), {}).glsl.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('color'));
		let c = rgb.slice();
		for (const l of lines) {
			if (l === 'color = max(color, vec3(0.0));') { c = c.map((v) => Math.max(v, 0)); continue; }
			const bc = l.match(/^color = \(color \+ vec3\((-?[\d.e-]+)\)\) \* (-?[\d.e-]+) \+ vec3\(0\.5\);$/);
			const sat = l.match(/^color \+= .* \* (-?[\d.e-]+);$/);
			if (bc) c = c.map((v) => (v + +bc[1]) * +bc[2] + 0.5);
			else if (sat) { const m = (c[0] + c[1] + c[2]) / 3; c = c.map((v) => v + (m - v) * +sat[1]); }
			else throw new Error('a line this test does not know: ' + l);
		}
		return c;
	};
	it('dark and strong colours stay at zero or above', () => {
		const both = [{ kind: 'brightnesscontrast', params: { contrast: 0.3 } }, { kind: 'huesaturation', params: { saturation: 0.4 } }];
		for (const rgb of [[0, 0, 0], [0.02, 0.01, 0.03], [0.9, 0.02, 0.01]]) for (const s of [both, [...both].reverse()]) expect(Math.min(...grade(s, rgb))).toBeGreaterThanOrEqual(0);
	});
});
