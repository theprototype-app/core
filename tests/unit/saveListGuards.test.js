// @ts-nocheck
// The save and list guards: a save never reports plain success for a file that left objects out, and the stores
// follow the root the renderer draws.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { objectsGroup, globalScene } from '../../src/stores/sceneStore';
import * as T from '../../src/lib/transientObjects';
import * as hostSave from '../../src/lib/hostSave';
import { saveAckFacts } from '../../src/lib/sessionVolumeCore';

function drawnScene() {
	const scene = new THREE.Scene();
	const rig = new THREE.Group();
	rig.name = 'world-grab-rig';
	const root = new THREE.Group();
	root.name = 'sceneObjects';
	rig.add(root);
	scene.add(rig);
	return { scene, rig, root };
}
const box = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());

describe('the root the renderer draws', () => {
	beforeEach(() => {
		objectsGroup.set(null);
		globalScene.set(null);
	});

	it('keeps the store root when it is the drawn one', () => {
		const { scene, root } = drawnScene();
		root.add(box());
		globalScene.set(scene);
		objectsGroup.set(root);
		expect(T.liveSceneRoot()).toBe(root);
		expect(T.rebindSceneRoot()).toBe(false);
	});

	it('moves the store off a root that is not drawn', () => {
		const { scene, root } = drawnScene();
		root.add(box(), box(), box());
		globalScene.set(scene);
		const stale = new THREE.Group();
		stale.name = 'sceneObjects';
		objectsGroup.set(stale);
		expect(T.liveSceneRoot()).toBe(root);
		expect(T.rebindSceneRoot()).toBe(true);
		expect(get(objectsGroup)).toBe(root);
		expect(T.rebindSceneRoot()).toBe(false);
	});

	it('prefers the drawn root that holds the objects over an empty drawn one in the store', () => {
		const { scene, rig, root } = drawnScene();
		root.add(box(), box());
		const empty = new THREE.Group();
		empty.name = 'sceneObjects';
		rig.add(empty);
		globalScene.set(scene);
		objectsGroup.set(empty);
		expect(T.rebindSceneRoot()).toBe(true);
		expect(get(objectsGroup)).toBe(root);
	});

	it('does not take an object a person named like the root', () => {
		const { scene, root } = drawnScene();
		const named = new THREE.Group();
		named.name = 'sceneObjects';
		named.add(box(), box(), box());
		root.add(named);
		globalScene.set(scene);
		objectsGroup.set(root);
		expect(T.rebindSceneRoot()).toBe(false);
	});

	it('leaves the store alone with no scene', () => {
		const root = new THREE.Group();
		objectsGroup.set(root);
		expect(T.liveSceneRoot()).toBe(root);
	});
});

describe('what a save leaves out', () => {
	it('counts drafts and spawned copies on the top level', () => {
		const root = new THREE.Group();
		const a = box();
		const draft = box();
		draft.userData.__localOnly = true;
		const spawned = box();
		spawned.userData.transient = true;
		root.add(a, draft, spawned);
		expect(T.sceneCounts(root)).toEqual({ live: 3, drafts: 1, transient: 1 });
	});

	it('a whole file is no mismatch', () => {
		expect(T.saveMismatch(5, { live: 5, drafts: 0, transient: 0 })).toBe(null);
	});

	it('a scene of only drafts saves (drafts stay out by design) and the mismatch says so', () => {
		const m = T.saveMismatch(0, { live: 30, drafts: 30, transient: 0 });
		expect(m.empty).toBe(false);
		expect(m.unexplained).toBe(0);
		expect(m.text).toContain('0 of the 30 objects');
		expect(m.text).toContain('30 drafts');
	});

	it('an empty file while the scene shows objects the data does not hold is refused', () => {
		const m = T.saveMismatch(0, { live: 120, drafts: 0, transient: 0 });
		expect(m.empty).toBe(true);
		expect(m.unexplained).toBe(120);
		expect(m.text).toContain('0 of the 120 objects');
		expect(T.saveMismatch(0, { live: 5, drafts: 2, transient: 1 }).empty).toBe(true);
		expect(T.saveMismatch(0, { live: 0, drafts: 0, transient: 0 })).toBe(null);
	});

	it('a root that is not drawn but holds the objects is never traded for an emptier drawn one', () => {
		const { scene, root } = drawnScene();
		globalScene.set(scene);
		const held = new THREE.Group();
		held.name = 'sceneObjects';
		held.add(new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh());
		objectsGroup.set(held);
		expect(T.rebindSceneRoot()).toBe(false);
		expect(get(objectsGroup)).toBe(held);
		// as many (both empty): the drawn one wins
		held.clear();
		expect(T.rebindSceneRoot()).toBe(true);
		expect(get(objectsGroup)).toBe(root);
	});

	it('a part file warns and names what the scene data does not hold', () => {
		const m = T.saveMismatch(4, { live: 10, drafts: 2, transient: 1 });
		expect(m.empty).toBe(false);
		expect(m.text).toContain('4 of the 10');
		expect(m.text).toContain('2 drafts');
		expect(m.text).toContain('1 spawned');
		expect(m.text).toContain('3 the scene data does not hold');
	});

	it('the save answer carries objectCount, bytes, leftOut and the warning', () => {
		expect(hostSave.saveAnswerFacts({ objectCount: 120, bytes: 27000, drafts: 0, transient: 0, mismatch: null })).toEqual({ objectCount: 120, bytes: 27000 });
		expect(hostSave.saveAnswerFacts({ objectCount: 4, bytes: 900, drafts: 2, transient: 1, mismatch: 'the file holds 4 of the 7' })).toEqual({
			objectCount: 4,
			bytes: 900,
			leftOut: { drafts: 2, spawned: 1 },
			warning: 'the file holds 4 of the 7'
		});
	});

	it('a host save answer over the wire keeps only whole counts in range', () => {
		expect(saveAckFacts({ objectCount: 150, bytes: 27700000.9, warning: 'w' })).toEqual({ objectCount: 150, bytes: 27700000, warning: 'w' });
		expect(saveAckFacts({ objectCount: '150', bytes: -1 })).toEqual({});
		expect(saveAckFacts({ objectCount: Infinity, bytes: NaN, warning: 7 })).toEqual({});
		expect(saveAckFacts({ warning: 'x'.repeat(999) }).warning.length).toBe(300);
		expect(saveAckFacts(null)).toEqual({});
	});
});
