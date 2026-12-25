// @ts-nocheck
// The weight tools on the ways a GLB may store its weights (floats, 8-bit normalized, joints and weights
// interleaved in one buffer), and what happens when the weights worker cannot run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.self = globalThis;
const anim = await import('../../src/lib/animatedImports');
const { objectsGroup, globalScene } = await import('../../src/stores/sceneStore');
const rig = await import('../../src/lib/rig/rigFixes.js');
const { appendAccessor, readAccessor, readGlb, writeGlb } = await import('../../src/lib/download/glbEdit.js');

const ID = '11111111-2222-4333-8444-555555555555';
const ROWS = 21; // a strip 0..2 m high, two points a row
const COUNT = ROWS * 2;

/** the strip on the bones A (below 1 m) and B (above) @param {'float' | 'u8' | 'interleaved'} kind */
function glb(kind) {
	const doc = { json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }] }, bin: new Uint8Array(0) };
	const pos = [], joints = [], weights = [], index = [];
	for (let i = 0; i < ROWS; i++)
		for (const x of [-0.1, 0.1]) {
			pos.push(x, i * 0.1, 0);
			joints.push(0, 1, 0, 0);
			weights.push(...(i > 10 ? [0, 1, 0, 0] : [1, 0, 0, 0]));
		}
	for (let i = 0; i < ROWS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
	const POSITION = appendAccessor(doc, Float32Array.from(pos), 'VEC3');
	Object.assign(doc.json.accessors[POSITION], { min: [-0.1, 0, 0], max: [0.1, 2, 0] });
	const indices = appendAccessor(doc, Uint32Array.from(index), 'SCALAR');
	let JOINTS_0, WEIGHTS_0;
	if (kind === 'interleaved') {
		const view = new DataView(new ArrayBuffer(COUNT * 24));
		for (let i = 0; i < COUNT; i++)
			for (let k = 0; k < 4; k++) {
				view.setUint16(i * 24 + k * 2, joints[i * 4 + k], true);
				view.setFloat32(i * 24 + 8 + k * 4, weights[i * 4 + k], true);
			}
		const whole = doc.json.accessors[appendAccessor(doc, new Float32Array(view.buffer), 'SCALAR')];
		doc.json.accessors.pop();
		doc.json.bufferViews[whole.bufferView].byteStride = 24;
		JOINTS_0 = doc.json.accessors.push({ bufferView: whole.bufferView, byteOffset: 0, componentType: 5123, count: COUNT, type: 'VEC4' }) - 1;
		WEIGHTS_0 = doc.json.accessors.push({ bufferView: whole.bufferView, byteOffset: 8, componentType: 5126, count: COUNT, type: 'VEC4' }) - 1;
	} else {
		JOINTS_0 = appendAccessor(doc, Uint16Array.from(joints), 'VEC4');
		WEIGHTS_0 = appendAccessor(doc, kind === 'u8' ? Uint8Array.from(weights, (w) => w * 255) : Float32Array.from(weights), 'VEC4');
		if (kind === 'u8') doc.json.accessors[WEIGHTS_0].normalized = true;
	}
	const inverse = new Float32Array(32);
	new THREE.Matrix4().toArray(inverse, 0);
	new THREE.Matrix4().makeTranslation(0, -1, 0).toArray(inverse, 16);
	const inverseBindMatrices = appendAccessor(doc, inverse, 'MAT4');
	doc.json.nodes = [{ name: 'Armature', children: [1, 3] }, { name: 'A', children: [2] }, { name: 'B', translation: [0, 1, 0] }, { name: 'Skin', mesh: 0, skin: 0 }];
	doc.json.meshes = [{ primitives: [{ attributes: { POSITION, JOINTS_0, WEIGHTS_0 }, indices }] }];
	doc.json.skins = [{ joints: [1, 2], inverseBindMatrices }];
	return writeGlb(doc).buffer;
}

const root = () => get(objectsGroup).getObjectByProperty('uuid', ID);
const skin = () => {
	let mesh;
	root().traverse((o) => o.isSkinnedMesh && (mesh = o));
	return mesh;
};
/** vertex -> how much B holds it, and the sum of its weights, as `at(vertex, slot)` reads them */
function table(joint, weight) {
	return Array.from({ length: COUNT }, (_, i) => {
		let b = 0, sum = 0;
		for (let k = 0; k < 4; k++) {
			sum += weight(i, k);
			if (joint(i, k) === 1) b += weight(i, k);
		}
		return { b: +b.toFixed(3), sum: +sum.toFixed(3) };
	});
}
const drawn = () => {
	const { skinIndex, skinWeight } = skin().geometry.attributes;
	return table((i, k) => skinIndex.getComponent(i, k), (i, k) => skinWeight.getComponent(i, k));
};
const saved = () => {
	const doc = readGlb(anim.animatedImportPayload(ID));
	const { JOINTS_0, WEIGHTS_0 } = doc.json.meshes[0].primitives[0].attributes;
	const j = readAccessor(doc, JOINTS_0), w = readAccessor(doc, WEIGHTS_0);
	expect([j.length, w.length]).toEqual([COUNT * 4, COUNT * 4]);
	return table((i, k) => j[i * 4 + k], (i, k) => w[i * 4 + k]);
};
const load = async (kind) => {
	await anim.applyObjectFile({ uuid: ID, name: 'Rig', kind: 'gltf', buffer: glb(kind) });
	root().updateMatrixWorld(true);
};

beforeEach(() => {
	anim.dropAllAnimatedImports();
	const group = new THREE.Group();
	objectsGroup.set(group);
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	rig.closeSession('');
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe.each(['float', 'u8', 'interleaved'])('%s weights', (kind) => {
	it('a stroke paints under the brush and leaves the rest, on screen and in the file', async () => {
		await load(kind);
		const before = drawn();
		rig.beginStroke(ID, 'B');
		expect(rig.strokeAt([0, 0.5, 0], 0.15, 0.5)).toBeGreaterThan(0);
		const painted = drawn();
		expect(painted[10].b).toBeGreaterThan(0.1); // the row at 0.5 m
		expect(painted[10].b).toBeLessThan(1);
		expect(painted.every((v) => Math.abs(v.sum - 1) < 0.01)).toBe(true);
		expect(painted.slice(20)).toEqual(before.slice(20)); // from 1 m up: out of reach
		expect(await rig.endStroke()).toBe(true);
		expect(saved()).toEqual(painted);
	});

	it('a dropped stroke gives the weights back', async () => {
		await load(kind);
		const before = drawn();
		rig.beginStroke(ID, 'B');
		rig.strokeAt([0, 0.5, 0], 0.15, 0.5);
		rig.cancelStroke();
		expect(drawn()).toEqual(before);
	});

	it('Normalize keeps weights that already sum to 1', async () => {
		await load(kind);
		const before = drawn();
		expect(await rig.normalizeAll(ID)).toBe(true);
		expect(saved()).toEqual(before);
	});
});

describe('the weights worker', () => {
	/** a worker that never answers; `fails` = it could not be loaded */
	const stub = (fails) => {
		const made = [];
		vi.stubGlobal('Worker', class extends EventTarget {
			constructor() {
				super();
				made.push(this);
				if (fails) setTimeout(() => {
					const e = new Event('error');
					this.onerror?.(e);
					this.dispatchEvent(e);
				}, 5);
			}
			postMessage() {}
			terminate() {
				this.ended = true;
			}
		});
		return made;
	};

	it('that cannot load gives the buttons back, and the next try starts a new one', async () => {
		await load('float');
		const made = stub(true);
		for (const n of [1, 2]) {
			const done = rig.autoWeights(ID);
			await vi.waitFor(() => expect(get(rig.rigBusy)).toBe(false), { timeout: 800 });
			expect(await done).toBe(false);
			expect(made).toHaveLength(n);
			expect(made[n - 1].ended).toBe(true);
		}
	});

	it('that never answers is stopped after a while', async () => {
		await load('float');
		const made = stub(false);
		vi.useFakeTimers();
		void rig.autoWeights(ID);
		await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
		expect(get(rig.rigBusy)).toBe(false);
		expect(made.at(-1)?.ended).toBe(true);
	});
});
