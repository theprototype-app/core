// The AI's picture waits for a light that was just added: the hold (geometries.svelte.js holdLight) keeps it out of the
// drawing until its programs are made, and a screenshot asked for in the same moment was a picture without the light.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
vi.mock('../../src/lib/agent/postShot.js', () => ({ postState: () => ({}), renderWithPost: () => false }));
vi.mock('../../src/lib/agentLog', () => ({ noteAgentView: () => {} }));
import * as THREE from 'three';
import { globalRenderer, globalScene, globalCamera, objectsGroup } from '../../src/stores/sceneStore';
import { takeScreenshot, lightsShown } from '../../src/lib/agent/screenshot.js';

const DRAWN = 'drawn';
/** @type {THREE.Scene} */ let scene;
/** @type {THREE.PointLight} */ let light;
/** what the renderer saw of the light, one entry a picture @type {boolean[]} */ let saw;
const hold = () => void (light.layers.test = () => false);
const letIn = () => void delete (/** @type {any} */ (light.layers).test);

beforeEach(() => {
	vi.useFakeTimers();
	scene = new THREE.Scene();
	const group = new THREE.Group();
	light = new THREE.PointLight();
	group.add(light);
	scene.add(group);
	saw = [];
	const camera = new THREE.PerspectiveCamera();
	globalScene.set(/** @type {any} */ (scene));
	objectsGroup.set(/** @type {any} */ (group));
	globalCamera.set(/** @type {any} */ (camera));
	globalRenderer.set(/** @type {any} */ ({
		domElement: { width: 640, height: 360 },
		getRenderTarget: () => null,
		setRenderTarget() {},
		clear() {},
		// the picture ends here: only what it would have drawn is asked
		render(/** @type {any} */ _s, /** @type {THREE.Camera} */ cam) {
			saw.push(light.layers.test(cam.layers));
			throw new Error(DRAWN);
		}
	}));
});
afterEach(() => {
	vi.useRealTimers();
	for (const s of [globalScene, objectsGroup, globalCamera, globalRenderer]) s.set(/** @type {any} */ (null));
});
/** ask for a picture; resolves with how it ended */
const shot = () => takeScreenshot({ view: 'iso' }).then(() => 'answered', (e) => e.message);

describe('a screenshot right after a light was added', () => {
	it('is drawn when the light is let in, with it', async () => {
		hold();
		const end = shot();
		await vi.advanceTimersByTimeAsync(900);
		expect(saw).toEqual([]);
		letIn();
		await vi.advanceTimersByTimeAsync(100);
		expect(await end).toBe(DRAWN);
		expect(saw).toEqual([true]);
	});
	it('is drawn without it after 4 s at most: a picture never hangs', async () => {
		hold();
		const end = shot();
		await vi.advanceTimersByTimeAsync(3900);
		expect(saw).toEqual([]);
		await vi.advanceTimersByTimeAsync(200);
		expect(await end).toBe(DRAWN);
		expect(saw).toEqual([false]);
	});
	it('no light on its way: no wait, no timer', async () => {
		const timers = vi.spyOn(globalThis, 'setTimeout');
		expect(await shot()).toBe(DRAWN);
		expect(saw).toEqual([true]);
		expect(timers).not.toHaveBeenCalled();
	});
	it('says if every light was in', async () => {
		expect(await lightsShown(scene)).toBe(true);
		hold();
		const end = lightsShown(scene, 200);
		await vi.advanceTimersByTimeAsync(300);
		expect(await end).toBe(false);
	});
});
