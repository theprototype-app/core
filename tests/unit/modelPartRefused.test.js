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
const act = await import('../../src/lib/objectActions.js');
const { toggleObjectVisibility } = act;
const paint = await import('../../src/lib/meshPaint.js');
const uv = await import('../../src/lib/uvEditor.js');
const tidy = await import('../../src/lib/tidyActions.js');
const { executeAiTool } = await import('../../src/lib/ai/tools.js');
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

// ---- ungroup, delete, rename, paint and moving a part out: each was seen on one page only, and in no save ----
const said = () => JSON.stringify(get(toastStore));
/** nothing changed, nothing was sent, no undo step */
const untouched = () => {
	expect(group.children).toEqual([hero, box]);
	expect(hero.children).toEqual([skin]);
	expect([hero.name, skin.name, skin.material.color.getHexString(), skin.visible]).toEqual(['Hero', 'Skin', 'ff0000', true]);
	expect(skin.geometry.attributes.color).toBe(undefined);
	expect(sent).toEqual([]);
	expect(get(undoStack)).toEqual([]);
};
it('Ungroup of a rigged model is refused, with words; a plain group still opens', () => {
	expect(act.ungroupObject(hero.uuid)).toBe(false);
	untouched();
	expect(said()).toMatch(/rigged model.*ungroup/i);
	const plain = new THREE.Group();
	plain.add(box);
	group.add(plain);
	expect(act.ungroupObject(plain.uuid)).toBe(true);
	expect(box.parent).toBe(group);
});
it('a plain group that holds a rigged model still opens, and the model stays whole', () => {
	const plain = new THREE.Group();
	group.add(plain);
	plain.add(hero);
	expect(act.ungroupObject(plain.uuid)).toBe(true);
	expect([hero.parent, skin.parent]).toEqual([group, hero]);
	expect(said()).not.toMatch(/rigged/);
});
const PEOPLE = {
	delete: () => act.deleteObjectsByUuid([skin.uuid]),
	'the Delete key': () => (act.applySelectionSet([skin.uuid]), (sent.length = 0), act.requestDeleteSelection()),
	rename: () => act.renameObject(skin.uuid, 'Coat'),
	'rename many': () => tidy.renameMany([skin.uuid], 'Coat {n}'),
	'move out': () => act.moveObjectToGroup(skin.uuid, 'root'),
	'drag in the list': () => act.moveObjectsToParent([skin.uuid], 'root'),
	'a brush stroke': () => paint.beginStroke({ uuid: skin.uuid, sp: 'vtx', at: [0, 0, 0], tri: 0 }),
	'a stroke in the UV editor': () => uv.beginPaintStroke(skin.uuid)
};
it.each(Object.entries(PEOPLE))('%s: refused on a part, with words', async (_, edit) => {
	const answer = await edit();
	untouched();
	expect(said()).toMatch(/one part of a rigged model/);
	expect(said(), 'and nothing says it worked').not.toMatch(/Renamed|Deleted/);
	expect(answer || 0).toBe(0);
});
it('Group with a part in the selection makes no empty group', () => {
	act.applySelectionSet([skin.uuid, box.uuid]);
	sent.length = 0;
	expect(act.groupSelection()).toBe(null);
	untouched();
	expect(said()).toMatch(/one part of a rigged model/);
});
it('a delete of a part and an object takes the object; the model with its part goes whole', () => {
	expect(act.deleteObjectsByUuid([skin.uuid, box.uuid])).toBe(1);
	expect(group.children).toEqual([hero]);
	expect(hero.children).toEqual([skin]);
	toastStore.set([]);
	expect(act.deleteObjectsByUuid([skin.uuid, hero.uuid])).toBe(1);
	expect(group.children).toEqual([]);
	expect(said()).not.toMatch(/one part/);
});
it('the model itself can still be renamed and moved into a group', () => {
	act.renameObject(hero.uuid, 'Villain');
	const plain = new THREE.Group();
	group.add(plain);
	act.moveObjectToGroup(hero.uuid, plain.uuid);
	expect([hero.name, hero.parent]).toEqual(['Villain', plain]);
});
const RULE = { rule: 'top', color: '#00ff00' };
const AI = {
	'set_material color': ['set_material', () => ({ object: skin.uuid, color: '#00ff00' })],
	'set_material on faces': ['set_material', () => ({ object: skin.uuid, faces: { normal: 'up' }, color: '#00ff00' })],
	'update_objects name': ['update_objects', () => ({ updates: [{ uuid: skin.uuid, name: 'Coat' }] })],
	'update_objects parent': ['update_objects', () => ({ updates: [{ uuid: skin.uuid, parentUuid: 'root' }] })],
	'update_objects set': ['update_objects', () => ({ updates: [{ uuid: skin.uuid, set: { 'object.name': 'Coat', 'object.visible': false } }] })],
	delete_objects: ['delete_objects', () => ({ uuids: [skin.uuid] })],
	group_objects: ['group_objects', () => ({ memberUuids: [skin.uuid], name: 'G' })],
	'paint by rule on the model': ['paint_by_rule', () => ({ object: hero.uuid, ...RULE })]
};
it.each(Object.entries(AI))('an AI app is told why: %s', async (_, [tool, args]) => {
	const answer = await executeAiTool(tool, args(), { person: true, physics: true });
	const text = JSON.stringify(answer);
	expect(text).toMatch(/one part of a rigged model/);
	expect(text).not.toMatch(/"ok":true/);
	expect(hero.children).toEqual([skin]);
	expect([skin.name, skin.visible, Array.isArray(skin.material)]).toEqual(['Skin', true, false]);
	expect(skin.material.color.getHexString()).toBe('ff0000');
	expect(JSON.stringify(sent)).not.toContain(skin.uuid);
});
it('a tool with no words of its own for it still says it was not done', async () => {
	for (const o of [skin, box]) o.userData.checkpoint = { show: true };
	const edit = (id) => executeAiTool('set_checkpoint', { object: id, name: 'Coat' }, { person: true, physics: true });
	const answer = await edit(skin.uuid);
	expect(answer.notDone).toMatch(/one part of a rigged model/);
	expect(JSON.stringify(answer)).not.toMatch(/"ok":true/);
	expect(skin.name).toBe('Skin');
	const fine = await edit(box.uuid);
	expect([fine.notDone, fine.updated[0].ok]).toEqual([undefined, true]);
	expect(box.name).toBe('Coat');
});
