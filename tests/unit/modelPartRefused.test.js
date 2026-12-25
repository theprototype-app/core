// @ts-nocheck
// One part of a rigged model has another id on every peer and is in no save (the model is its file), so a look set on it
// was lost. Until parts can keep one, the edits say so and change nothing.
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const anim = await import('../../src/lib/animatedImports');
const mats = await import('../../src/lib/materialsHandler.js');
const maps = await import('../../src/lib/materialMaps.js');
const presets = await import('../../src/lib/materialPresets.js');
const { toggleObjectVisibility } = await import('../../src/lib/objectActions.js');
const { undoStack } = await import('../../src/lib/history.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers, toastStore } = await import('../../src/stores/appStore');

const PIC = 'data:image/png;base64,iVBORw0KGgo=';
let group, hero, skin, box, sent;
const mesh = (name) => Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: '#ff0000' })), { name });
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => sent.push(m) });
	undoStack.set([]);
	toastStore.set([]);
	hero = new THREE.Group();
	hero.name = 'Hero';
	skin = mesh('Skin');
	hero.add(skin);
	box = mesh('Box');
	group.add(hero, box);
	anim.registerAnimatedImport(hero, [], new ArrayBuffer(64));
});

afterAll(() => vi.dynamicImportSettled()); // the editors load some parts on their own time

const EDITS = {
	colour: (id) => mats.setObjectColor(id, '#00ff00'),
	'a parameter': (id) => mats.setMaterialParam(id, 'roughness', 0.1),
	'the material type': (id) => mats.switchMaterialType(id, 'MeshBasicMaterial'),
	'a slot': (id) => mats.addMaterialSlot(id),
	'a material list': (id) => mats.setObjectMaterials(id, [new THREE.MeshBasicMaterial()]),
	'the tiling': (id) => maps.setTexTransform(id, { repeat: [2, 2] }),
	hiding: (id) => toggleObjectVisibility(id)
};
it.each(Object.entries(EDITS))('%s: refused on a part, with words; works on an object', (_, edit) => {
	const was = skin.material;
	edit(skin.uuid);
	expect(skin.material).toBe(was);
	expect([was.color.getHexString(), was.roughness, skin.visible]).toEqual(['ff0000', 1, true]);
	expect(sent).toEqual([]);
	expect(get(undoStack)).toEqual([]);
	expect(JSON.stringify(get(toastStore))).toMatch(/one part of a rigged model/);
	edit(box.uuid);
	if (_ !== 'the tiling') expect(get(undoStack).length).toBeGreaterThan(0);
});

it('a picture and a saved look too', () => {
	mats.putTexture([skin.uuid], PIC);
	maps.applyUrlToSlot([skin.uuid], 'normalMap', PIC, 0);
	presets.applyMaterialPreset(skin.uuid, { name: 'x', type: 'MeshStandardMaterial', params: { color: '#00ff00' } });
	expect([sent, get(undoStack)]).toEqual([[], []]);
	expect(skin.material.color.getHexString()).toBe('ff0000');
});

it('the model itself can still be hidden', () => {
	toggleObjectVisibility(hero.uuid);
	expect(hero.visible).toBe(false);
});
