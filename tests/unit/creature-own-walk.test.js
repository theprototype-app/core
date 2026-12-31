// 204 W4: an animal that brings its own Walk. The person chooses (or the AI, for them): new clips in its place, or its own
// stays. Never decided for them, and ONE undo step brings the old one back, playing as it was.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { ANIMALS, animal, walk, slides } from './helpers/creatureWalker.js';

const files = vi.hoisted(() => new Map());
vi.mock('../../src/lib/explorer', async (real) => ({
	.../** @type {any} */ (await real()),
	addItemFromBytes: async (/** @type {any} */ bytes, /** @type {string} */ name) => {
		const hash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
		files.set(hash, { id: hash, hash, name, kind: 'anim', bytes });
		return files.get(hash);
	},
	itemByHash: (/** @type {string} */ h) => files.get(h) ?? null,
	itemBlob: async (/** @type {string} */ id) => new Blob([files.get(id).bytes])
}));

const anim = await import('../../src/lib/animatedImports');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { undo, redo } = await import('../../src/lib/history');
const { animateParts } = await import('../../src/lib/tpanim/animateParts.js');

/** @type {any} */ let group;
/** a wolf from a file, with clips of its own @param {string[]} own */
function wolf(own) {
	const a = ANIMALS.wolf, root = new THREE.Group();
	root.name = 'Wolf';
	const bones = a.rows.map((/** @type {any} */ r) => Object.assign(new THREE.Bone(), { name: r.name }));
	a.rows.forEach((/** @type {any} */ r, /** @type {number} */ i) => (bones[i].position.fromArray(r.t), (r.parent >= 0 ? bones[r.parent] : root).add(bones[i])));
	root.scale.setScalar(a.scale);
	root.updateMatrixWorld(true);
	// a skin of its paws alone: where they end is all the maker reads of it
	const at = /** @type {number[]} */ ([]), on = /** @type {number[]} */ ([]);
	for (const l of ['FL', 'FR', 'HL', 'HR']) for (const [x, y, z] of a.toes[l[0]]) at.push(x, y, l[1] === 'L' ? -z : z), on.push(bones.findIndex((/** @type {any} */ b) => b.name === l[0] + 'Toe' + l[1]), 0, 0, 0);
	const skin = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('skinIndex', new THREE.Uint16BufferAttribute(on, 4)).setAttribute('skinWeight', new THREE.Float32BufferAttribute(on.map((_, i) => (i % 4 ? 0 : 1)), 4));
	const mesh = new THREE.SkinnedMesh(skin), size = root.scale.x;
	root.scale.setScalar(1);
	root.add(mesh);
	root.updateMatrixWorld(true);
	mesh.bind(new THREE.Skeleton(bones));
	root.scale.setScalar(size);
	group.add(root);
	anim.registerAnimatedImport(root, own.map((n) => new THREE.AnimationClip(n, 7, [new THREE.VectorKeyframeTrack('Head.position', [0, 7], [0, 0, 0, 1, 0, 0])])), new ArrayBuffer(8));
	return root;
}
const make = (/** @type {any} */ o = {}) => /** @type {Promise<any>} */ (animateParts(/** @type {any} */ ({ action: 'creature', object: 'Wolf', ...o })));
/** seconds of a clip as it plays now: 7 = the one from the file */
const seconds = (/** @type {any} */ root, /** @type {string} */ name) => anim.clipInfo(root.uuid).find((c) => c.name === name)?.duration;
const isOwn = (/** @type {any} */ root, name = 'Walk') => vi.waitFor(() => expect(seconds(root, name)).toBe(7));
const isNew = (/** @type {any} */ root, name = 'Walk') => vi.waitFor(() => (expect(seconds(root, name)).toBeGreaterThan(0), expect(seconds(root, name)).not.toBe(7)));
const state = (/** @type {any} */ root) => /** @type {any} */ (get(anim.animatedObjects))[root.uuid];

beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(group);
});

describe('four-legged clips on a model with its own Walk', () => {
	it('asks: nothing is written, and the answer names both choices, reset or not', async () => {
		const root = wolf(['Walk']);
		for (const o of [{}, { reset: true }]) {
			const r = await make(o);
			expect(r.own).toEqual(['Walk']);
			expect(r.error).toMatch(/its own clips.*\(Walk\).*own: "replace".*own: "keep"/);
		}
		expect(root.userData.clipRefs).toBeUndefined();
		expect(root.userData.animGraph).toBeUndefined();
		expect((await make({ own: 'maybe' })).error).toMatch(/"replace".*"keep"/);
	});

	it('replace: the new walk plays, one undo brings the old one back still playing, redo the new one', async () => {
		const root = wolf(['Walk']);
		anim.setAnimationState(root.uuid, { clip: 'Walk', playing: true });
		const r = await make({ own: 'replace' });
		expect(r.error).toBeUndefined();
		expect(r.replaced).toEqual(['Walk']);
		expect(r.note).toMatch(/Undo brings back its own Walk/);
		expect(r.speeds.slowest).toBe(0.16);
		await isNew(root);
		undo();
		await isOwn(root);
		expect(root.userData.clipRefs).toBeUndefined();
		expect(root.userData.animGraph).toBeUndefined();
		expect(state(root)).toMatchObject({ clip: 'Walk', playing: true });
		expect(/** @type {any} */ (anim.animatedRecordOf(root.uuid)).actions.Walk.isScheduled()).toBe(true);
		redo();
		await isNew(root);
	});

	it('keep: its own walk stays, the rest is added, without short steps or a foot lock made for another walk', async () => {
		const root = wolf(['Walk']), r = await make({ own: 'keep' });
		expect(r.kept).toEqual(['Walk']);
		expect(r.clips).toContain('Run');
		expect(r.clips).not.toContain('Walk');
		expect(r.clips).not.toContain('WalkShort');
		expect(r.warning).toMatch(/may slide/);
		expect(r.speeds.slowest).toBeUndefined();
		await isNew(root, 'Run');
		await isOwn(root);
		const b = root.userData.animGraph.states[0].blend;
		expect(b).toMatchObject({ walk: 'Walk', runShort: 'RunShort', strides: { walk: 1 } });
		expect(b.walkShort ?? b.legs).toBeUndefined();
		// decided otherwise later, and back
		expect((await make({ own: 'replace', reset: true })).replaced).toEqual(['Walk']);
		await isNew(root);
		expect((await make({ own: 'keep', reset: true })).kept).toEqual(['Walk']);
		await isOwn(root);
	});

	it('keeping only a standing clip costs the walk nothing', async () => {
		const root = wolf(['Idle']), r = await make({ own: 'keep' });
		expect(r.kept).toEqual(['Idle']);
		expect(r.warning).toBeUndefined();
		expect(root.userData.animGraph.states[0].blend.legs).toHaveLength(4);
	});

	it('a model without clips of these names is not asked', async () => {
		wolf(['Bark']);
		const r = await make();
		expect(r.error).toBeUndefined();
		expect(r.kept ?? r.replaced).toBeUndefined();
	});
});

it('the slowest speed the answer names is a clean walk, a little less stands', () => {
	for (const name of ['wolf', 'cat']) {
		const A = animal(name), slowest = Math.floor(Math.min(0.15, A.blend.walkSpeed * 0.4) * 100 + 1) / 100;
		const last = walk(A, () => slowest, 7), r = slides(last, A.H, 2);
		expect(last.at(-1)?.w.Idle ?? 0, name).toBe(0);
		expect(r.stand, name).toBeLessThan(5);
		expect(walk(animal(name), () => slowest - 0.02, 3).at(-1)?.w.Idle, name).toBe(1);
	}
});
