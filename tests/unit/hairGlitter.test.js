import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STRAND_VERTEX } from '../../src/lib/hair/hairShader.js';
import { HELD, trail } from '../../src/lib/hair/hairGlitter.js';

describe('hair glitter', () => {
	it('drops a flake where its hair ends: the line it changes is still in the hair\'s own shader, once', () => {
		expect(HELD).not.toBe(STRAND_VERTEX);
		expect(HELD.split('t > 0.88 * ends').length).toBe(2);
		expect(HELD.split('hgEdge = loose').length).toBe(2); // none at a bare hairline
	});

	it('adds its light by the mark that only hair has, so a hat over the hair stays clean', () => {
		const code = readFileSync('src/lib/hair/hairGlitter.js', 'utf8');
		// on a hat (alpha 1) both parts are nothing: no light, and the hat's own alpha stays
		expect(code).toContain('blendSrc: THREE.OneMinusDstAlphaFactor');
		expect(code).toContain('blendEquationAlpha: THREE.ReverseSubtractEquation, blendSrcAlpha: THREE.OneMinusDstAlphaFactor, blendDstAlpha: THREE.OneFactor');
		// switched while drawing, this one would not reach the shader
		expect(code.match(/premultipliedAlpha/g)).toHaveLength(1);
	});

	it('remembers how the head lay a moment ago, and a still head lay as it lies', () => {
		const own = { hgWas1: { value: new THREE.Matrix4() }, hgWas2: { value: new THREE.Matrix4() }, hgFrom1: { value: new THREE.Vector3() }, hgFrom2: { value: new THREE.Vector3() } };
		const see = trail(), eye = new THREE.Vector3(0, 0, 3);
		const turned = (/** @type {any} */ m) => Math.atan2(m.elements[8], m.elements[0]);
		// 60 pictures a second, one degree each
		for (let i = 0; i <= 20; i++) see(1000 + (i * 1000) / 60, new THREE.Matrix4().makeRotationY((-i * Math.PI) / 180), eye, own);
		expect(Math.abs((turned(own.hgWas1.value) * 180) / Math.PI)).toBeCloseTo(2, 0);
		expect(Math.abs((turned(own.hgWas2.value) * 180) / Math.PI)).toBeCloseTo(4, 0);
		const still = new THREE.Matrix4().makeRotationY(1);
		for (let i = 0; i < 10; i++) see(2000 + i * 16, still, eye, own);
		expect(turned(own.hgWas2.value)).toBeCloseTo(0, 6);
		// not drawn for long: nothing was before
		see(9000, new THREE.Matrix4(), eye, own);
		expect(turned(own.hgWas1.value)).toBeCloseTo(0, 6);
	});
});
