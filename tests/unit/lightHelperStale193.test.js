// 1.93 B8 (owner): a light helper drawn on the floor, far from its light. A helper follows the light OBJECT it was
// built for; a light replaced or taken out of the scene before the next sweep left it drawing a detached light
// (identity world matrix = the origin). Now such a helper hides at once and the sweep rebuilds it for the new light.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { globalScene, objectsGroup } from '../../src/stores/sceneStore.js';

describe('light helper never follows a detached light (1.93 B8)', () => {
	/** @type {any} */ let mod;
	beforeAll(async () => {
		vi.useFakeTimers();
		/** @type {any} */ (globalThis).window = globalThis.window ?? globalThis;
		mod = await import('../../src/lib/lightHelpers.js');
	});
	afterAll(() => vi.useRealTimers());

	it('hides the stale helper and rebuilds it on the replacement light', () => {
		const scene = new THREE.Scene();
		const group = new THREE.Group();
		scene.add(group);
		const lamp = new THREE.Group();
		lamp.position.set(2, 1.2, -1);
		group.add(lamp);
		const light = new THREE.PointLight();
		lamp.add(light);
		/** @type {any} */ (globalScene).set(scene);
		/** @type {any} */ (objectsGroup).set(group);
		mod.startLightHelpers();
		vi.advanceTimersByTime(150);
		mod.updateLightHelpers();
		const first = mod.lightHelperEntry(light.uuid);
		expect(first?.light).toBe(light);
		expect(first.helper.visible).toBe(true);

		// the lamp's light is re-sent: a NEW object under the same uuid, the old one gone, no scene poke yet
		const again = new THREE.PointLight();
		again.uuid = light.uuid;
		lamp.remove(light);
		lamp.add(again);
		mod.updateLightHelpers();
		expect(first.helper.visible).toBe(false); // not drawn at the detached light's stale matrix
		vi.advanceTimersByTime(10);
		mod.updateLightHelpers();
		const now = mod.lightHelperEntry(light.uuid);
		expect(now?.light).toBe(again);
		expect(now.helper.visible).toBe(true);
	});
});
