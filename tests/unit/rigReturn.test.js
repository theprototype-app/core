// A peer that comes back takes the rigged model as it is NOW: clips, states, face and rows changed meanwhile work at once,
// what was taken off is off, a hidden one is hidden.
import { beforeEach, expect, it } from 'vitest';
import * as THREE from 'three';
import { packGlb } from '../../src/lib/gltfOptimize/glbPost.js';
const anim = await import('../../src/lib/animatedImports');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

const U = '11111111-1111-4111-8111-111111111111';
const DANCE = { hash: 'ab'.repeat(32), name: 'Dance' };
const GRAPH = { v: 1, driver: 'none', params: [], states: [{ id: 'a', name: 'A', clip: 'Walk' }], transitions: [], start: 'a' };
/** Hips > Arm with one clip, Walk */
function glb() {
	const f = new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]);
	return packGlb({
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Hips', children: [1] }, { name: 'Arm', translation: [0, 1, 0] }],
		buffers: [{ byteLength: f.byteLength }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 32 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' }],
		animations: [{ name: 'Walk', samplers: [{ input: 0, output: 1 }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }]
	}, new Uint8Array(f.buffer)).buffer;
}
/** @type {any} */ let group;
/** @type {any[]} */ let sent;
const find = () => group.getObjectByProperty('uuid', U);
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
function fresh() {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, send: (/** @type {any} */ m) => sent.push(m) });
}
async function place(extra = {}) {
	await anim.applyObjectFile({ uuid: U, name: 'Hero', kind: 'gltf', buffer: glb(), ...extra });
	return find();
}
/** the message a peer that holds `now` sends to one that comes back with `then` @param {any} then @param {any} now @param {(root: any) => any} [change] */
async function comeBack(then, now, change) {
	fresh();
	await place(now);
	await change?.(find());
	sent.length = 0;
	anim.sendAnimatedImport(/** @type {any} */ (peers && { send: (/** @type {any} */ m) => sent.push(m), open: true }), find(), { override: true });
	const message = sent.find((m) => m.type === 'objectfile');
	fresh();
	const root = await place(then);
	await wait(50);
	await anim.applyObjectFile(message, { inbound: true });
	await wait(200);
	expect(find()).toBe(root); // the model it holds is mended, not read again
	return root;
}
beforeEach(fresh);

it('own clips switched off, a clip file with new settings', async () => {
	await comeBack({ clipRefs: [DANCE] }, { clipRefs: [{ ...DANCE, speed: 2, loop: false }], clipsOff: true });
	expect(anim.embeddedClipsOf(U).off).toBe(true);
	expect(anim.animatedRecordOf(U)?.clipSpeed?.Dance).toBe(2);
	expect(anim.animatedRecordOf(U)?.clipOnce?.Dance).toBe(true);
});
it('an Animation states graph added meanwhile runs', async () => {
	await comeBack({}, { animGraph: GRAPH });
	const { animGraphReading } = await import('../../src/lib/tpanim/animGraphRuntime.js');
	anim.tickAnimatedMixers();
	expect(animGraphReading(U)).toBeTruthy();
});
it('what was taken off meanwhile is off; what stayed stays', async () => {
	const root = await comeBack(
		{ clipRefs: [DANCE], clipsOff: true, animGraph: GRAPH, lod: { levels: [] }, userData: { fur: { length: 1 }, physics: { type: 'fixed' }, __note: 1 } },
		{ userData: { physics: { type: 'fixed' } } }
	);
	const { fur, clipRefs, clipsOff, animGraph, lod, physics, __note } = root.userData;
	expect({ fur, clipRefs, clipsOff, animGraph, lod }).toEqual({ fur: undefined, clipRefs: undefined, clipsOff: undefined, animGraph: undefined, lod: undefined });
	expect([physics, __note]).toEqual([{ type: 'fixed' }, 1]);
	expect(anim.embeddedClipsOf(U).off).toBe(false);
	expect(anim.animationState(U)?.clips).toEqual(['Walk']);
});
it('a hidden model: for the one who comes back, a new peer and a save', async () => {
	const root = await comeBack({}, {}, (r) => (r.visible = false));
	expect(root.visible).toBe(false);
	const [entry] = anim.animatedImportsSnapshot(group);
	fresh();
	await anim.animatedImportsRestore([entry], false);
	expect(find().visible).toBe(false);
	expect((await comeBack({ visible: false }, {})).visible).toBe(true);
});
it('a clip that plays once and is over is over for a new peer too', async () => {
	await place();
	anim.setAnimationState(U, { clip: 'Walk', playing: true, at: 5 });
	anim.sendAnimatedImport(/** @type {any} */ ({ open: true, send: (/** @type {any} */ m) => sent.push(m) }), find());
	expect(sent.at(-1).anim.at).toBe(5);
});
