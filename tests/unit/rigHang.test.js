// An object dropped onto a rigged model (or a bone of it) in the object list follows it and stays an object of its own: the
// model is saved and sent as its file, so what stood under it was in no save and reached nobody who joined later.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const anim = await import('../../src/lib/animatedImports');
const { moveObjectsToParent } = await import('../../src/lib/objectActions.js');
const { buildSessionPayload } = await import('../../src/lib/sessionFormat.js');
const { undo, undoStack } = await import('../../src/lib/history.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

/** @type {any} */ let group;
/** @type {any} */ let hero;
/** @type {any} */ let head;
/** @type {any} */ let hat;
/** @type {any[]} */ let sent;
const at = (/** @type {any} */ o) => o.getWorldPosition(new THREE.Vector3()).toArray().map((/** @type {number} */ v) => +v.toFixed(3));
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	undoStack.set([]);
	hero = new THREE.Group();
	hero.name = 'Hero';
	head = new THREE.Bone();
	head.name = 'Head';
	head.position.y = 2;
	hero.add(head);
	hat = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	hat.name = 'Hat';
	hat.position.set(0, 3, 0);
	group.add(hero, hat);
	anim.registerAnimatedImport(hero, [], new ArrayBuffer(64));
});

it.each([['a bone', () => head, 'Head'], ['the model', () => hero, '']])('dropped on %s: saved, sent, and it follows', (_n, target, socket) => {
	expect(moveObjectsToParent([hat.uuid], target().uuid)).toBe(1);
	expect(hat.parent).toBe(group);
	expect(hat.userData.attachTo).toMatchObject({ uuid: hero.uuid, socket });
	expect(sent.map((m) => m.parameter ?? m.type)).toEqual(['attachTo']); // a bone has another id on every peer: never named
	hero.name = 'Renamed';
	hero.position.x = 5;
	anim.tickAnimatedMixers();
	expect(at(hat)).toEqual([5, 3, 0]);
	const saved = buildSessionPayload('x', { thumbnail: false });
	expect(saved.objects.map((/** @type {any} */ o) => o.object.uuid)).toEqual([hat.uuid]);
	expect(saved.objects[0].object.userData.attachTo.uuid).toBe(hero.uuid);
});
it('undo, and a drop on the top level of the list, let go', async () => {
	moveObjectsToParent([hat.uuid], head.uuid);
	await undo();
	expect(hat.userData.attachTo).toBeUndefined();
	moveObjectsToParent([hat.uuid], head.uuid);
	expect(moveObjectsToParent([hat.uuid], 'root')).toBe(1);
	expect(hat.userData.attachTo).toBeUndefined();
	hero.position.x = 5;
	anim.tickAnimatedMixers();
	expect(at(hat)).toEqual([0, 3, 0]);
});
it('a follower inside a group follows after a load too', async () => {
	const box = new THREE.Group();
	box.position.x = 1;
	group.add(box);
	box.attach(hat);
	hat.userData.attachTo = { uuid: hero.uuid, socket: 'Head', offset: [0, 1, 0, 0, 0, 0, 1] };
	hero.position.x = 5;
	await new Promise((r) => setTimeout(r, 600)); // the look at the tree runs twice a second
	anim.tickAnimatedMixers();
	expect(at(hat)).toEqual([5, 3, 0]);
});
it('a plain group takes it in as before', () => {
	const box = new THREE.Group();
	group.add(box);
	moveObjectsToParent([hat.uuid], box.uuid);
	expect(hat.parent).toBe(box);
	expect(sent.map((m) => m.type)).toEqual(['group']);
});
