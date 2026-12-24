// A model that is deleted, cleared or replaced while its first file is still being read must not land late:
// the second person kept the old file (or two models) under one id.
import { beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { packGlb } from '../../src/lib/gltfOptimize/glbPost.js';

globalThis.self = /** @type {any} */ (globalThis); // GLTFLoader reads self.URL

const anim = await import('../../src/lib/animatedImports');
const { objectsGroup } = await import('../../src/stores/sceneStore');

const ID = '11111111-2222-4333-8444-555555555555';
/** a GLB of one named node @param {string} name */
const glb = (name) => packGlb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name }], buffers: [{ byteLength: 4 }] }, new Uint8Array(4)).buffer;
/** @param {string} name */
const message = (name, more = {}) => ({ type: 'objectfile', uuid: ID, name, kind: 'gltf', buffer: glb(name), ...more });

/** @type {THREE.Group} */ let group;
const held = () => group.children.map((o) => o.name);
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(/** @type {any} */ (group));
});

describe('a model file that is still being read', () => {
	it('lands when nothing happened meanwhile', async () => {
		await anim.applyObjectFile(message('first'), { inbound: true });
		expect(held()).toEqual(['first']);
	});
	it('gives way to a newer file for the same object', async () => {
		const first = anim.applyObjectFile(message('first'), { inbound: true });
		const second = anim.applyObjectFile(message('second', { replace: true }), { inbound: true });
		await Promise.all([first, second]);
		expect(held()).toEqual(['second']);
	});
	it('does not land once the object was deleted, and the add after that does', async () => {
		const first = anim.applyObjectFile(message('first'), { inbound: true });
		anim.forgetArriving(ID);
		const second = anim.applyObjectFile(message('second'), { inbound: true });
		await Promise.all([first, second]);
		expect(held()).toEqual(['second']);
		anim.dropAnimatedImport(ID);
		group.clear();
		const third = anim.applyObjectFile(message('third'), { inbound: true });
		anim.forgetArriving(ID);
		await third;
		expect(held()).toEqual([]);
	});
	it('does not land in a scene that was cleared', async () => {
		const first = anim.applyObjectFile(message('first'), { inbound: true });
		anim.dropAllAnimatedImports();
		await first;
		expect(held()).toEqual([]);
	});
	it('a file that cannot be read leaves the way free for the next', async () => {
		await anim.applyObjectFile({ ...message('bad'), buffer: new Uint8Array(8).buffer }, { inbound: true });
		await anim.applyObjectFile(message('good'), { inbound: true });
		expect(held()).toEqual(['good']);
	});
});
