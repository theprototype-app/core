// @ts-nocheck: a bare renderer stands in for the browser's
// A save in the Cinematic view waits at most 1.5 s for its picture (2.10.1). The limit covers the file the picture comes from too:
// on a weak network the first save would wait for it without an end. A file of its own: here render/cover.js never arrives.
import { it, expect, vi, afterAll } from 'vitest';
import * as THREE from 'three';

vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
vi.mock('../../src/lib/render/cover.js', () => new Promise(() => {}));
afterAll(() => delete globalThis.localStorage);

it('the file never answers: saved without a picture, in time', async () => {
	globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
	globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
	globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
	globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
	const store = await import('../../src/stores/sceneStore');
	const { setMainReleased } = await import('../../src/lib/render/view.js');
	const { buildSessionPayload, addPicture } = await import('../../src/lib/sessionFormat.js');
	const [scene, group] = [new THREE.Scene(), new THREE.Group()];
	group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
	scene.add(group);
	store.globalScene.set(scene);
	store.objectsGroup.set(group);
	store.globalCamera.set(new THREE.PerspectiveCamera());
	store.globalRenderer.set({ domElement: {}, xr: {} });
	setMainReleased(true);
	const save = buildSessionPayload('a');
	const t0 = performance.now();
	const end = await Promise.race([addPicture(save).then(() => 'saved'), new Promise((r) => setTimeout(() => r('still waiting'), 3000))]);
	expect(end).toBe('saved');
	expect(save.thumbnail ?? null).toBe(null);
	expect(performance.now() - t0).toBeLessThan(1700);
	setMainReleased(false);
}, 120000);
