// A character's clip list keeps what somebody set or added: a second motion or pose call on a clip keeps its settings, and
// Extract clips keeps a clip that arrived while the files were written. Bones on a packed model keep its points.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
const disk = vi.hoisted(() => ({ map: new Map(), /** @type {null | (() => void)} */ onPut: null }));
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (/** @type {string} */ k) => disk.map.get(k),
	idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => (disk.onPut?.(), void disk.map.set(k, v)),
	idbUpdate: async (/** @type {string} */ k, /** @type {any} */ fn) => void disk.map.set(k, fn(disk.map.get(k))),
	idbDelete: async (/** @type {string} */ k) => void disk.map.delete(k),
	idbKeys: async () => [...disk.map.keys()]
}));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const { makeRig, makeClip } = await import('./helpers/tpanimRig.js');
const anim = await import('../../src/lib/animatedImports');
const { animateCharacter, poseCharacter } = await import('../../src/lib/tpanim/characterTools.js');
const { extractClips } = await import('../../src/lib/tpanim/clipEdit.js');
const { copiesOf } = await import('../../src/lib/rig/bonesCopies.js');
const { explorerItems } = await import('../../src/lib/explorer.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

/** @type {any} */ let hero;
beforeEach(() => {
	disk.map.clear();
	disk.onPut = null;
	explorerItems.set([]);
	anim.dropAllAnimatedImports();
	const group = new THREE.Group();
	objectsGroup.set(group);
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: () => {} });
	hero = makeRig().root;
	hero.name = 'Hero';
	group.add(hero);
	anim.registerAnimatedImport(hero, [makeClip()], new ArrayBuffer(8));
});
const refs = () => anim.clipRefsOf(hero);
const nod = (/** @type {number} */ turn) => [{ t: 0, joints: { head: [0, 0, 0] } }, { t: 1, joints: { head: [turn, 0, 0] } }];

it('a second motion call keeps play once, speed, layer and weight', async () => {
	expect(await animateCharacter({ object: 'Hero', clip: 'Nod', keys: nod(20), loop: false })).toMatchObject({ ok: true });
	anim.setClipRefs(hero.uuid, [{ ...refs()[0], layer: true, weight: 0.5, speed: 2 }]);
	const first = refs()[0].hash;
	expect(await animateCharacter({ object: 'Hero', clip: 'Nod', keys: nod(40) })).toMatchObject({ ok: true });
	expect(refs()).toHaveLength(1);
	expect(refs()[0]).toMatchObject({ name: 'Nod', layer: true, weight: 0.5, speed: 2, loop: false });
	expect(refs()[0].hash).not.toBe(first);
	await animateCharacter({ object: 'Hero', clip: 'Nod', keys: nod(30), loop: true });
	expect(refs()[0].loop).toBeUndefined();
	await animateCharacter({ object: 'Hero', clip: 'Nod', keys: nod(30), reset: true }); // starts again
	expect(refs()[0]).toEqual({ hash: refs()[0].hash, name: 'Nod' });
});
it('a second pose call keeps them too', async () => {
	await poseCharacter({ object: 'Hero', clip: 'Look', joints: { head: [20, 0, 0] } });
	anim.setClipRefs(hero.uuid, [{ ...refs()[0], layer: true, weight: 0.5 }]);
	expect(await poseCharacter({ object: 'Hero', clip: 'Look', joints: { head: [40, 0, 0] } })).toMatchObject({ ok: true });
	expect(refs()[0]).toMatchObject({ name: 'Look', layer: true, weight: 0.5 });
});
it('Extract clips keeps a clip a peer added while it wrote', async () => {
	const theirs = { hash: 'b'.repeat(64), name: 'Walk (file)' };
	disk.onPut = () => {
		disk.onPut = null;
		anim.setClipRefs(hero.uuid, [theirs], { replicate: false, record: false });
	};
	expect(await extractClips(hero.uuid)).toBe(1);
	expect(refs().map((r) => r.name)).toEqual(['Walk (file)', 'Walk (file) 2']);
	expect(refs()[0].hash).toBe(theirs.hash);
});
it('bones on a packed model: its points stay where they are', () => {
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Int16Array([32767, 0, 0, 0, 32767, 0, 0, 0, 32767]), 3, true));
	g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([0, 0, 127, 0, 0, 127, 0, 0, 127]), 3, true));
	const root = new THREE.Group();
	const part = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
	part.scale.setScalar(2);
	root.add(part);
	const { position, normal } = copiesOf(root)[0].geo.attributes;
	expect([position.getX(0), position.getY(1), position.getZ(2)].map((v) => +v.toFixed(3))).toEqual([2, 2, 2]);
	expect(normal.getZ(0)).toBeCloseTo(1, 3);
	expect(g.attributes.position.array).toBeInstanceOf(Int16Array); // the scene keeps its own
});
