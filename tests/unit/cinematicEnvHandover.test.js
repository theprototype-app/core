// @ts-nocheck
// The Cinematic view's copies of the sky stay on the scene when the light changes while it is on (src/lib/cinematic/envHandover.js).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { useCopies } from '../../src/lib/cinematic/envHandover.js';

const glOnly = () => Object.assign(new THREE.Texture(), { isRenderTargetTexture: true });
const setup = () => {
	const env = glOnly(), sky = glOnly(), scene = new THREE.Scene();
	const rec = { environment: env, background: sky, eqEnv: new THREE.DataTexture(), eqBg: new THREE.DataTexture(), kind: 'unrolled' };
	scene.environment = env;
	scene.background = sky;
	return { scene, rec, env, sky };
};

describe('the sky copies of the Cinematic view', () => {
	it('come back when a light change put the originals on the scene', () => {
		const { scene, rec, env, sky } = setup();
		useCopies(scene, rec);
		expect([scene.environment, scene.background]).toEqual([rec.eqEnv, rec.eqBg]);
		scene.environment = env;
		scene.background = sky;
		useCopies(scene, rec);
		expect(scene.environment).toBe(rec.eqEnv);
		expect(scene.background).toBe(rec.eqBg);
	});
	it('leave another sky, a plain colour and a sky taken away alone', () => {
		const { scene, rec } = setup();
		const other = new THREE.DataTexture(), plain = new THREE.Color('#123456');
		scene.environment = other;
		scene.background = plain;
		useCopies(scene, rec);
		expect(scene.environment).toBe(other);
		expect(scene.background).toBe(plain);
		scene.environment = null;
		useCopies(scene, rec);
		expect(scene.environment).toBe(null);
	});
	it('leave a scene without a sky picture alone', () => {
		const scene = new THREE.Scene();
		useCopies(scene, { environment: null, background: null, eqEnv: null, eqBg: null, kind: 'none' });
		expect([scene.environment, scene.background]).toEqual([null, null]);
	});
});
