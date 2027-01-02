// The editor's own marks (light balls, camera frames) stay out of the pass the reflections read (marble-maze: a light ball
// in the wood), and a camera that does not see them (Play, a cover) draws no pass for them.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { HELPER_LAYER, markHelper } from '../../src/lib/helperLayer.js';
import { sceneMask, seesMarks } from '../../src/lib/cinematic/pipeline.js';

describe("the editor's marks in the Cinematic view", () => {
	const camera = (/** @type {boolean} */ marks) => {
		const c = new THREE.PerspectiveCamera();
		if (marks) c.layers.enable(HELPER_LAYER);
		return c;
	};
	const sees = (/** @type {any} */ o, /** @type {number} */ mask) => (o.layers.mask & mask) !== 0;
	it('the scene pass sees the scene, not the marks', () => {
		const ball = markHelper(new THREE.Mesh());
		const c = camera(true);
		expect(sees(ball, c.layers.mask)).toBe(true);
		expect(sees(ball, sceneMask(c))).toBe(false);
		expect(sees(new THREE.Mesh(), sceneMask(c))).toBe(true);
		c.layers.enable(29);
		expect(sceneMask(c) & (1 << 29)).not.toBe(0); // what else the camera sees stays
	});
	it('their own pass runs only for a camera that sees them', () => {
		expect(seesMarks(camera(true))).toBe(true);
		expect(seesMarks(camera(false))).toBe(false);
	});
	it('the mask is set again before every picture: Play takes the marks away while the view is on', () => {
		const src = readFileSync(new URL('../../src/lib/cinematic/pipeline.js', import.meta.url), 'utf8');
		expect(src).toMatch(/withoutMarks\(\);\n\t+pipeline\.render\(\);/);
	});
});
