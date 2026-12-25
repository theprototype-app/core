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
const mk = (id, y) => { const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); o.uuid = id; o.position.y = y; group.add(o); return o; };
const clip = (loop = 'loop') => ({ active: 'c', changedAt: 1, clips: { c: { name: 'c', duration: 2, loop, tracks: [{ id: 't', channel: 'pos.y', keys: [{ t: 0, v: 0 }, { t: 2, v: 4 }] }] } } });

describe('clips over a scene change', () => {
	it('a loaded scene is not posed by the last scene preview', () => {
		mk('o1', 0);
		ap.animationsRestore({ o1: clip() });
		ap.scrub('o1', 1);
		group.clear(); ap.dropAllAnimations();
		const n = mk('o1', 5);
		ap.animationsRestore({ o1: clip() });
		expect(n.position.y).toBe(5);
	});
});
