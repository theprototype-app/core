// A clip applied from another character is kept in a clip file of its own: it plays on after that character was deleted and
// the scene was saved and opened. Only the other character's id was stored, so the clip was gone after the reload.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
/** @type {any} */ (globalThis).self = globalThis;
const disk = vi.hoisted(() => new Map());
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (/** @type {string} */ k) => disk.get(k),
	idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => void disk.set(k, v),
	idbUpdate: async (/** @type {string} */ k, /** @type {any} */ fn) => void disk.set(k, fn(disk.get(k))),
	idbDelete: async (/** @type {string} */ k) => void disk.delete(k),
	idbKeys: async () => [...disk.keys()]
}));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const anim = await import('../../src/lib/animatedImports');
const hr = await import('../../src/lib/humanoid/humanoidRig.js');
const { explorerItems, itemByHash } = await import('../../src/lib/explorer.js');
const { refreshSceneAssetsNow, sceneAssetList } = await import('../../src/lib/sceneAssets.js');
const { undo, undoStack } = await import('../../src/lib/history.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

const NAMES = {
	mix: ['Hips', 'Spine', 'Neck', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'].map((n) => 'mixamorig' + n),
	ue: ['pelvis', 'spine_01', 'neck_01', 'head', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r']
};
const PARENT = [-1, 0, 1, 2, 1, 4, 5, 1, 7, 8, 0, 10, 11, 0, 13, 14];
const AT = [[0, 1, 0], [0, 0.3, 0], [0, 0.3, 0], [0, 0.1, 0], [0.2, 0.2, 0], [0.3, 0, 0], [0.3, 0, 0], [-0.2, 0.2, 0], [-0.3, 0, 0], [-0.3, 0, 0], [0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0], [-0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0]];
/** @type {any} */ let group;
/** @type {any[]} */ let sent;
/** @param {string} uuid @param {'mix'|'ue'} kind @param {any[]} clips @param {any} [character] */
function put(uuid, kind, clips, character) {
	const bones = NAMES[kind].map((name, i) => Object.assign(new THREE.Bone(), { name }).translateX(AT[i][0]).translateY(AT[i][1]));
	const root = new THREE.Group();
	bones.forEach((b, i) => (PARENT[i] < 0 ? root : bones[PARENT[i]]).add(b));
	Object.assign(root, { uuid, name: uuid });
	if (character) root.userData.character = character;
	group.add(root);
	anim.registerAnimatedImport(root, clips, new ArrayBuffer(8));
	return root;
}
/** `rise` makes it another file: a decoded one is kept for the whole page */
const wave = (rise = 1.5) => new THREE.AnimationClip('Wave', 1, [new THREE.QuaternionKeyframeTrack('mixamorigLeftArm.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 0.7071068, 0.7071068]), new THREE.VectorKeyframeTrack('mixamorigHips.position', [0, 1], [0, 1, 0, 0, rise, 0])]);
const names = (/** @type {string} */ uuid) => anim.clipInfo(uuid).map((c) => c.name);
const character = (/** @type {string} */ uuid) => group.getObjectByProperty('uuid', uuid).userData.character;
/** the target's arm and hips half way through the clip */
function pose(/** @type {string} */ uuid) {
	const clip = anim.clipOf(uuid, 'Wave');
	return ['upperarm_l.quaternion', 'pelvis.position'].flatMap((n) => [...clip.tracks.find((/** @type {any} */ t) => t.name === n).createInterpolant(undefined).evaluate(0.5)]);
}
/** a new page: only what the save holds */
function reopen() {
	const saved = JSON.parse(JSON.stringify(character('t')));
	group.clear();
	anim.dropAllAnimatedImports();
	put('t', 'ue', [], saved);
}
beforeEach(() => {
	disk.clear();
	explorerItems.set([]);
	anim.dropAllAnimatedImports();
	objectsGroup.set((group = new THREE.Group()));
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	undoStack.set([]);
});

it('plays the same after its own character was deleted, the scene saved and opened', async () => {
	put('s', 'mix', [wave()]);
	put('t', 'ue', []);
	expect((await hr.applyClipTo(['t'], { uuid: 's', clip: 'Wave' })).applied).toEqual(['t']);
	const before = pose('t');
	expect(get(undoStack).length).toBe(1);
	expect(sent.filter((m) => m.parameter === 'character').length).toBe(1);
	reopen();
	await vi.waitFor(() => expect(names('t')).toEqual(['Wave']));
	pose('t').forEach((v, i) => expect(v).toBeCloseTo(before[i], 3));
	refreshSceneAssetsNow();
	expect(sceneAssetList().map((/** @type {any} */ a) => a.hash)).toContain(character('t').clips[0].file); // a scene file carries it
	await undo();
	expect(character('t')).toBeUndefined();
});
it('the file arrives later: the clip is there then', async () => {
	put('s', 'mix', [wave(1.25)]);
	put('t', 'ue', []);
	await hr.applyClipTo(['t'], { uuid: 's', clip: 'Wave' });
	const item = itemByHash(character('t').clips[0].file);
	explorerItems.set([]);
	reopen();
	await new Promise((r) => setTimeout(r, 100));
	expect(names('t')).toEqual([]);
	explorerItems.set([/** @type {any} */ (item)]);
	await vi.waitFor(() => expect(names('t')).toEqual(['Wave']));
});
it('a clip applied by an older version is kept when its character is deleted', async () => {
	const source = put('s', 'mix', [wave()]);
	put('t', 'ue', [], { clips: [{ name: 'Wave', src: { uuid: 's', clip: 'Wave' } }] });
	await vi.waitFor(() => expect(names('t')).toEqual(['Wave']));
	expect(character('t').clips[0].file).toBeUndefined();
	anim.keepImports(source); // what the delete's undo step does
	group.remove(source);
	await vi.waitFor(() => expect(character('t').clips[0].file).toBeTruthy());
	expect(get(undoStack).length).toBe(0);
	expect(sent.filter((m) => m.parameter === 'character').length).toBe(1);
	reopen();
	await vi.waitFor(() => expect(names('t')).toEqual(['Wave']));
});
