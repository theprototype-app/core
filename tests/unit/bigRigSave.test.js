// A rigged model over the 12 MB a save aims for is never left out of a saved scene: it goes in with smaller
// textures, or whole when that does not help.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { packGlb, unpackGlb, imageBytes } from '../../src/lib/gltfOptimize/glbPost.js';

const resize = vi.hoisted(() => ({ run: /** @type {any} */ (null) }));
vi.mock('../../src/lib/gltfOptimize.js', () => ({ optimizeImagesInWorker: (/** @type {any[]} */ ...a) => resize.run(...a) }));

const anim = await import('../../src/lib/animatedImports');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { toastStore } = await import('../../src/stores/appStore');
const { MAX_SAVED_BYTES } = anim;
const MB = 1024 * 1024;

/** a GLB: 64 bytes of "geometry", then one PNG of `imageBytes`, then 32 bytes of "clip"; plus `padMb` no slimming can take */
function glb(/** @type {number} */ image, padMb = 0) {
	const tail = 64 + image;
	const at = Math.ceil(tail / 4) * 4;
	const bin = new Uint8Array(at + 32 + padMb * MB);
	bin.fill(1, 0, 64);
	bin.fill(2, 64, tail);
	bin.fill(3, at, at + 32);
	return packGlb(
		{
			asset: { version: '2.0' },
			extensionsUsed: ['VRMC_vrm'],
			extensions: { VRMC_vrm: { keep: 'me' } },
			buffers: [{ byteLength: bin.length }],
			bufferViews: [
				{ buffer: 0, byteOffset: 0, byteLength: 64 },
				{ buffer: 0, byteOffset: 64, byteLength: image },
				{ buffer: 0, byteOffset: at, byteLength: 32 + padMb * MB }
			],
			accessors: [{ bufferView: 0, componentType: 5121, count: 64, type: 'SCALAR' }, { bufferView: 2, componentType: 5121, count: 32, type: 'SCALAR' }],
			images: [{ mimeType: 'image/png', bufferView: 1 }],
			textures: [{ source: 0 }]
		},
		bin
	).buffer;
}
/** the worker's answer: a picture of `bytes(max)` */
const shrinksTo = (/** @type {(max: number) => number} */ bytes) => async (/** @type {any[]} */ images, /** @type {any} */ o) =>
	images.map((i) => ({ id: i.id, plain: new Uint8Array(bytes(o.maxTextureSize)).fill(9), plainMime: 'image/png' }));

/** @type {any} */ let group;
function place(/** @type {any} */ buffer, name = 'Dragon', kind = 'gltf') {
	const root = new THREE.Group();
	root.name = name;
	group.add(root);
	anim.registerAnimatedImport(root, [], buffer, /** @type {any} */ (kind));
	return root;
}
const saved = () => anim.animatedImportsSnapshot(group);
/** what a save writes once the copy the first capture started is there */
async function save() {
	saved();
	await anim.smallerCopiesPending();
	return saved();
}
const decode = (/** @type {any} */ e) => new Uint8Array(Buffer.from(e.bytes, 'base64'));
const toasts = () => JSON.stringify(get(/** @type {any} */ (toastStore)));

beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(group);
	toastStore.set(/** @type {any} */ ([]));
	resize.run = shrinksTo((max) => max * 1000);
});

describe('a big rigged model in a saved scene', () => {
	it('is written whole while its smaller copy is not there yet', () => {
		const buffer = glb(20 * MB);
		const root = place(buffer);
		expect(saved().map((e) => e.uuid)).toEqual([root.uuid]);
		expect(decode(saved()[0]).length).toBe(buffer.byteLength);
	});

	it('is written with smaller textures once the copy is there, everything else as it was', async () => {
		const buffer = glb(20 * MB);
		place(buffer);
		const out = decode((await save())[0]);
		expect(out.length).toBeLessThanOrEqual(MAX_SAVED_BYTES);
		const { json, bin } = unpackGlb(out);
		expect(json.extensions.VRMC_vrm).toEqual({ keep: 'me' });
		const view = (/** @type {number} */ i) => /** @type {any} */ (bin).subarray(json.bufferViews[i].byteOffset, json.bufferViews[i].byteOffset + json.bufferViews[i].byteLength);
		expect([...view(0)]).toEqual(Array(64).fill(1));
		expect([...view(2)]).toEqual(Array(32).fill(3));
		// the largest size that fits is taken
		expect(imageBytes(json, bin, 0)?.length).toBe(4096 * 1000);
		// the model in the open scene keeps its own file
		expect(/** @type {any} */ (anim.animatedImportPayload(group.children[0].uuid)).byteLength).toBe(buffer.byteLength);
		expect(toasts()).toMatch(/Dragon.*20 MB.*smaller textures/);
	});

	it('the full file is still there for an undo', async () => {
		const buffer = glb(20 * MB);
		place(buffer);
		await save();
		expect(decode(anim.animatedImportsSnapshot(group, { fullModels: true })[0]).length).toBe(buffer.byteLength);
	});

	it('is written whole, and says so, when its textures are not what is big', async () => {
		const buffer = glb(1 * MB, 20);
		place(buffer);
		expect(decode((await save())[0]).length).toBe(buffer.byteLength);
		expect(toasts()).toMatch(/Dragon.*would not help, so it is saved whole/);
	});

	it('is written whole when the optimizer fails, never answers, or cannot read the file', async () => {
		const whole = (/** @type {any} */ e) => decode(e).length > 20 * MB - 1;
		resize.run = async () => { throw new Error('no worker'); };
		place(glb(20 * MB), 'A');
		saved();
		await anim.smallerCopiesPending();
		// a passing fault: the next save starts it again
		resize.run = shrinksTo((max) => max * 1000);
		expect(saved().map(whole)).toEqual([true]);
		await anim.smallerCopiesPending();
		expect(saved().map(whole)).toEqual([false]);
		place(new ArrayBuffer(20 * MB), 'C', 'fbx');
		expect((await save()).map(whole)).toEqual([false, true]);
		/** @type {any} */
		let answer = null;
		resize.run = () => new Promise((r) => (answer = r));
		place(glb(20 * MB), 'B');
		saved();
		await vi.waitFor(() => expect(answer).not.toBe(null));
		expect(saved().map(whole)).toEqual([false, true, true]);
		const late = anim.smallerCopiesPending();
		resize.run = shrinksTo((max) => max * 1000);
		answer([]); // let it end, for the tests after this one
		await late;
	});

	it('is made once, never for small models, pack pieces, a look without bytes or an undo', async () => {
		const run = vi.fn(resize.run);
		resize.run = run;
		anim.dropAllAnimatedImports();
		place(glb(1 * MB), 'Small');
		const ref = place(glb(20 * MB), 'Pack');
		ref.userData.animRef = { pack: 'p', item: 'i', path: 'p/i.glb' };
		saved();
		place(glb(20 * MB), 'Big');
		anim.animatedImportsSnapshot(group, { refsOnly: true });
		anim.animatedImportsSnapshot(group, { fullModels: true });
		expect(run).not.toHaveBeenCalled();
		await save();
		await save();
		expect(run).toHaveBeenCalledTimes(1);
	});
});
