// @ts-nocheck: scene fixtures built ad hoc
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { packGlb } from '../../src/lib/gltfOptimize/glbPost.js';
globalThis.self = globalThis;
const anim = await import('../../src/lib/animatedImports');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { undoStack, undo } = await import('../../src/lib/history');
const ap = await import('../../src/lib/animationPreview');
const gs = await import('../../src/lib/gameState');
const chat = await import('../../src/lib/chat/tpchatStore');
const patch = await import('../../src/lib/audioPatch');
const mats = await import('../../src/lib/materialsHandler');
const packs = await import('../../src/lib/packRefs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const glb = (name) => packGlb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name }], buffers: [{ byteLength: 4 }] }, new Uint8Array(4)).buffer;
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	peers.set(null);
	undoStack.set([]);
});
describe('a kit piece with an edited part is saved whole', () => {
	it.each([['clearcoat', 1], ['transmission', 0.9], ['ior', 2], ['aoMapIntensity', 0.2], ['depthWrite', false], ['fog', false]])('an edited %s', (key, value) => {
		const root = new THREE.Group();
		const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial());
		root.add(m); group.add(root);
		packs.stampPackRef(root, { pack: 'p', item: 'i', path: 'x.glb' }, 'h1');
		expect(packs.isPristinePackRef(root)).toBe(true);
		mats.setMaterialParam(m.uuid, key, value);
		expect(m.material[key]).toBe(value);
		expect(packs.isPristinePackRef(root)).toBe(false);
	});
	it('a kit piece with physics on one part is saved whole', () => {
		const root = new THREE.Group();
		const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		root.add(m); group.add(root);
		packs.stampPackRef(root, { pack: 'p', item: 'i', path: 'y.glb' }, 'h2');
		m.userData.physics = { mode: 'dynamic' };
		expect(packs.isPristinePackRef(root)).toBe(false);
	});
	it('an untouched piece is still a reference, also with its shadow off or a mark the app leaves', () => {
		const root = new THREE.Group();
		const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshPhysicalMaterial());
		m.userData.name = 'from the file';
		root.add(m); group.add(root);
		packs.stampPackRef(root, { pack: 'p', item: 'i', path: 'z.glb' }, 'h3');
		root.userData.shadow = false;
		m.userData.shadow = false;
		m.userData.__helper = 1;
		expect(packs.isPristinePackRef(root)).toBe(true);
	});
});
