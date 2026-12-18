// @ts-nocheck — plain fixtures; the code under test is typed
// sprites-one-draw: lod.js runs a LIST of batch passes inside each render call (kit pieces, then sprite
// sheets). Both must run once per outer render, unwind in reverse order, skip a nested render, and a
// pass that registers again under its name replaces itself (no second copy).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { globalScene } from '../../src/stores/sceneStore';
import { registerBatchPass, scanForLod } from '../../src/lib/lod.js';

describe('lod batch passes', () => {
	it('runs every registered pass, after in reverse, once per outer render', () => {
		const scene = new THREE.Scene();
		globalScene.set(scene);
		/** @type {string[]} */
		const log = [];
		const pass = (name) => ({ before: () => log.push(name + '+'), after: () => log.push(name + '-') });
		registerBatchPass(pass('kit'));
		registerBatchPass(pass('old-sprites'), 'sprites');
		registerBatchPass(pass('sprites'), 'sprites'); // replaces, does not add
		scanForLod();
		const cam = new THREE.PerspectiveCamera();
		cam.updateMatrixWorld();
		log.length = 0;
		scene.onBeforeRender(null, scene, cam);
		const opened = log.filter((e) => e.endsWith('+'));
		scene.onBeforeRender(null, scene, cam); // a nested render keeps the outer swap
		scene.onAfterRender(null, scene, cam);
		const nestedOut = log.filter((e) => e.endsWith('-')).length;
		scene.onAfterRender(null, scene, cam);
		expect(opened).toEqual(['kit+', 'sprites+']);
		expect(log.some((e) => e.startsWith('old-sprites'))).toBe(false);
		// the defensive unwind before a pass (reverse), then the passes, then the real unwind (reverse)
		expect(log.slice(0, 2)).toEqual(['sprites-', 'kit-']);
		expect(nestedOut).toBe(2); // only the defensive pair: the nested render unwound nothing
		expect(log.slice(-2)).toEqual(['sprites-', 'kit-']);
	});
});
