// A light keeps its OWN shadow softness when it is copied while Soft or Far draws a softer one on top of it.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const { applyShadowLevel } = await import('../../src/lib/shadows/shadowLevels.js');
const { applyRemoteDuplicate, duplicateObject } = await import('../../src/lib/objectActions.js');
const { prefabElementFor } = await import('../../src/lib/prefabs.js');
const { lightsSnapshot, restoreLights } = await import('../../src/lib/lightSnapshot.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

const OWN = 7.5;
/** @type {any} */ let group;
/** @type {any} */ let light;
/** @param {'basic' | 'soft' | 'far'} drawn */
const level = (drawn) => applyShadowLevel({ scene: null, renderer: null, sun: null, drawn, tier: 'phone', radius: 10 });
/** what a save of this light would hold @param {any} l */
const saved = (l) => l.toJSON().object.shadow.radius;
/** @param {any} el @returns {any[]} */
const lightsIn = (el) => [...(el.shadow ? [el] : []), ...(el.children ?? []).flatMap(lightsIn)];

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: () => {} });
	light = new THREE.SpotLight();
	light.castShadow = true;
	light.shadow.radius = OWN;
	group.add(light);
});
afterEach(() => level('basic'));
afterAll(() => vi.dynamicImportSettled());

describe.each(/** @type {const} */ (['soft', 'far']))('with %s drawn', (drawn) => {
	beforeEach(() => {
		level(drawn);
		expect(light.shadow.radius).not.toBe(OWN); // the premise: another softness is on screen
	});

	it('a duplicated light keeps its own softness', () => {
		duplicateObject(light.uuid);
		const copy = group.children.find((/** @type {any} */ o) => o !== light && o.isLight);
		expect(saved(copy)).toBe(OWN);
		level('basic');
		expect(copy.shadow.radius).toBe(OWN);
	});

	it("another player's duplicate keeps it too", () => {
		applyRemoteDuplicate(light.uuid, ['copy-1'], 'Copy', [1, 0, 0]);
		expect(saved(group.getObjectByProperty('uuid', 'copy-1'))).toBe(OWN);
	});

	it('a prefab of several objects stores it', () => {
		const box = new THREE.Group();
		group.add(box);
		const snap = /** @type {any} */ (prefabElementFor([light.uuid, box.uuid], 'Lamp'));
		expect(lightsIn(snap.element.object).map((l) => l.shadow.radius)).toEqual([OWN]);
	});

	it('autosave stores it and Restore brings it back', () => {
		const entries = lightsSnapshot(group);
		expect(entries[0].element.object.shadow.radius).toBe(OWN);
		restoreLights(group, entries, (e) => { throw e; });
		level('basic');
		expect(group.getObjectByProperty('uuid', light.uuid).shadow.radius).toBe(OWN);
	});

	it('a copy is drawn as soft as its source by the next frame', async () => {
		const seen = light.shadow.radius;
		applyRemoteDuplicate(light.uuid, ['copy-2'], 'Copy', [1, 0, 0]);
		await Promise.resolve();
		const copy = group.getObjectByProperty('uuid', 'copy-2');
		expect(copy.shadow.radius).toBe(seen);
		expect(saved(copy)).toBe(OWN);
	});

	it('copying onto a light that a level already changed takes the new own value', () => {
		const other = new THREE.SpotLight();
		other.shadow.radius = 2;
		light.shadow.copy(other.shadow);
		level(drawn);
		expect(saved(light)).toBe(2);
	});

	it('a copy that enters the scene after the level went back is not left soft', () => {
		const copy = light.clone();
		level('basic');
		group.add(copy);
		expect(copy.shadow.radius).toBe(OWN);
	});
});
