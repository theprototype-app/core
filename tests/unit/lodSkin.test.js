// @ts-nocheck — plain fixtures; the code under test is typed
// Lighter animals far away: a rigged mesh draws coarser lists over its own points, picked by how many pixels they are off.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { globalScene, objectsGroup } from '../../src/stores/sceneStore';
import { simplifySkin } from '../../src/lib/decimateCore.js';
import { SKIN_PIXELS, SKIN_RATIOS, pickSkinLevel } from '../../src/lib/lodCore.js';
import { layersSeen } from '../../src/lib/fur/furCore.js';
import { lodEnabled, lodForTest, lodStats, scanForLod, skinLevelOf, skinListsOf } from '../../src/lib/lod.js';

beforeAll(() => MeshoptSimplifier.ready);

const ERRORS = [0.0003, 0.0009, 0.0037, 0.0093]; // of the cat, in metres
const PIXELS = 1158; // 1080 lines, a 50 degree lens
const pick = (near, o = {}) => pickSkinLevel(ERRORS, o.scale ?? 1, o.pixels ?? PIXELS, near, o.bias ?? 1, o.current ?? 0, 0.12);

describe('the level of a rigged mesh', () => {
	it('is never off by more than the pixels it may be, near or far', () => {
		let last = 0;
		for (let near = 0.2; near < 200; near *= 1.03) {
			const level = pick(near, { current: last });
			if (level) expect((ERRORS[level - 1] * PIXELS) / near).toBeLessThanOrEqual(SKIN_PIXELS / (1 - 0.12) + 1e-9);
			expect(level).toBeGreaterThanOrEqual(last);
			last = level;
		}
		expect(last).toBe(4);
	});
	it('a big animal, a sharp screen and a long lens keep their detail longer', () => {
		expect(pick(12)).toBe(3);
		expect(pick(12, { scale: 5 })).toBeLessThan(3);
		expect(pick(12, { pixels: PIXELS * 3 })).toBeLessThan(3);
		expect(pick(12, { bias: 0.35 })).toBeGreaterThan(3);
		expect(pick(12, { bias: 3 })).toBeLessThan(3);
	});
	it('does not go back and forth at the edge', () => {
		const edge = (ERRORS[1] * PIXELS) / SKIN_PIXELS;
		expect(pick(edge * 1.01)).toBe(2);
		expect(pick(edge * 0.95)).toBe(1);
		expect(pick(edge * 0.95, { current: 2 })).toBe(2);
		expect(pick(edge * 0.8, { current: 2 })).toBe(1);
	});
	it('inside the animal, or with numbers that are none, it is the full one', () => {
		for (const near of [0, -1, NaN]) expect(pick(near)).toBe(0);
		expect(pick(50, { pixels: 0 })).toBe(0);
		expect(pick(50, { scale: NaN })).toBe(0);
	});
});

describe('the layers of an undercoat', () => {
	const heights = ({ count, first, step }) => Array.from({ length: count }, (_, i) => first + step * i);
	it('near: all of them, each at its height', () => {
		expect(heights(layersSeen(0.5, 40, 13, 13)).map((h) => +(h * 13).toFixed(6))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
	});
	it('further away the one that is seen stays at its height, however few are under it: the coat keeps its brightness', () => {
		for (const [most, top] of [[13, 7], [18, 9], [3, 1]])
			for (let px = 60; px > 0.1; px *= 0.9) {
				const all = heights(layersSeen(3, px, most, most));
				expect(all.at(-1)).toBeCloseTo(top / most, 9); // and is drawn last
				expect(Math.max(...all)).toBe(all.at(-1));
				expect(Math.min(...all)).toBeGreaterThan(0);
				expect(all.length).toBeLessThanOrEqual(top);
			}
	});
	it('fewer under it the smaller it is, and none to and fro at an edge', () => {
		expect(layersSeen(2, 40, 13, 13).count).toBe(13); // a step away its cells may be twice as coarse: still single hairs
		expect(layersSeen(3, 40, 13, 13).count).toBe(7);
		expect(layersSeen(3, 5, 13, 13).count).toBe(5);
		expect(layersSeen(3, 0.5, 13, 5).count).toBe(4);
		expect(layersSeen(3, 0.5, 3, 3).count).toBe(1);
		expect(layersSeen(3, 5.1, 13, 5).count).toBe(5);
		expect(layersSeen(3, 5.1, 13, 6).count).toBe(6);
	});
});

/** a closed body, its points shared */
function body() {
	const g = new THREE.SphereGeometry(0.5, 64, 40);
	const n = g.attributes.position.count;
	g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
	g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
	return g;
}
const asJob = (g, ratios = [...SKIN_RATIOS]) => ({ key: '0', positions: g.attributes.position.array, index: Uint32Array.from(g.index.array), ratios, attributes: [{ array: g.attributes.normal.array, size: 3, weight: 0.5 }], groups: g.userData.many ? g.groups : [] });

describe('the lists', () => {
	it('use the points of the source, get shorter, and say how far they are off', () => {
		const g = body();
		const { lists } = simplifySkin(MeshoptSimplifier, asJob(g));
		expect(lists.length).toBeGreaterThanOrEqual(3);
		let [count, error] = [g.index.count, 0];
		for (const l of lists) {
			expect(l.index.length).toBeLessThan(count * 0.8);
			expect(l.error).toBeGreaterThanOrEqual(error);
			expect(Math.max(...l.index)).toBeLessThan(g.attributes.position.count);
			[count, error] = [l.index.length, l.error];
		}
		expect(lists[0].error).toBeLessThan(0.005);
	});
	it('keep each material its own part', () => {
		const g = body();
		const half = Math.floor(g.index.count / 6) * 3;
		g.addGroup(0, half, 0);
		g.addGroup(half, g.index.count - half, 1);
		g.userData.many = true;
		const { lists } = simplifySkin(MeshoptSimplifier, asJob(g));
		expect(lists.length).toBeGreaterThan(0);
		for (const l of lists) {
			expect(l.groups.map((x) => x.materialIndex)).toEqual([0, 1]);
			expect(l.groups[1].start).toBe(l.groups[0].count);
			expect(l.groups[0].count + l.groups[1].count).toBe(l.index.length);
		}
	});
	it('a coat of loose cards has none: they would go away whole', () => {
		const p = [];
		const index = [];
		for (let i = 0; i < 1500; i++) {
			const [x, y, z] = [(i % 40) / 40, Math.floor(i / 40) / 40, Math.sin(i) * 0.1];
			const at = p.length / 3;
			p.push(x, y, z, x + 0.004, y, z, x, y + 0.03, z + 0.01, x + 0.004, y + 0.03, z + 0.01);
			index.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
		}
		const { lists } = simplifySkin(MeshoptSimplifier, { key: '0', positions: new Float32Array(p), index: new Uint32Array(index), ratios: [...SKIN_RATIOS], attributes: [], groups: [] });
		expect(lists).toEqual([]);
	});
});

describe('the picture', () => {
	afterEach(() => {
		lodEnabled.set(true);
		lodForTest.reset();
	});

	async function herd() {
		lodForTest.setWorkerFactory(() => {
			const w = { terminate() {}, postMessage: ({ id, skin }) => queueMicrotask(() => w.onmessage({ data: { id, results: [simplifySkin(MeshoptSimplifier, skin)] } })) };
			return w;
		});
		const scene = new THREE.Scene();
		const group = new THREE.Group();
		scene.add(group);
		globalScene.set(scene);
		objectsGroup.set(group);
		const animals = [2, 40].map((far) => {
			const bone = new THREE.Bone();
			const mesh = new THREE.SkinnedMesh(body(), new THREE.MeshStandardMaterial());
			mesh.add(bone);
			mesh.updateMatrixWorld(true);
			mesh.bind(new THREE.Skeleton([bone]));
			mesh.position.z = -far;
			group.add(mesh);
			return mesh;
		});
		scene.updateMatrixWorld(true);
		scanForLod();
		const camera = new THREE.PerspectiveCamera(50, 1.6, 0.1, 200);
		camera.updateMatrixWorld();
		await new Promise((r) => setTimeout(r, 20));
		const renderer = { getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1728, 1080) };
		const draw = (look = () => {}) => {
			scene.onBeforeRender(renderer, scene, camera);
			look();
			scene.onAfterRender(renderer, scene, camera);
		};
		return { animals, draw, group };
	}

	it('the far one is lighter while it is drawn and whole again after, on the same points', async () => {
		const { animals, draw } = await herd();
		const own = animals.map((m) => m.geometry);
		let drawn;
		draw(() => (drawn = animals.map((m) => m.geometry)));
		expect(drawn[1].index.count).toBeLessThan(own[1].index.count * 0.3);
		expect(drawn[1].index.count).toBeLessThan(drawn[0].index.count);
		expect(drawn[1].attributes).toBe(own[1].attributes);
		expect(animals.map((m) => m.geometry)).toEqual(own);
		expect(skinLevelOf(animals[1])).toBeGreaterThan(skinLevelOf(animals[0]));
		expect(skinListsOf(animals[1], own[1]).length).toBe(lodStats().meshes[1].levels.length);
		expect(skinListsOf(animals[1], own[0])).toBe(null);
	});
	it('one that goes frees its lists and nothing of the source', async () => {
		const { animals, draw } = await herd();
		const own = animals[1].geometry;
		const names = Object.keys(own.attributes);
		const freed = [];
		for (const l of skinListsOf(animals[1], own)) l.addEventListener('dispose', () => freed.push(Object.keys(l.attributes).length));
		lodForTest.unregister(animals[1]);
		expect(freed.length).toBeGreaterThan(0);
		expect(freed.every((n) => n === 0)).toBe(true);
		expect(Object.keys(own.attributes)).toEqual(names);
		draw(() => expect(animals[1].geometry).toBe(own));
	});
	it('other triangles over the same points stand it down', async () => {
		const { animals, draw } = await herd();
		const own = animals[1].geometry;
		own.setIndex(own.index.clone());
		draw(() => expect(animals[1].geometry).toBe(own));
		expect(skinListsOf(animals[1], own)).toBe(null);
	});
	it('part hidden by its draw range, or levels switched off: the full one', async () => {
		const { animals, draw } = await herd();
		const own = animals[1].geometry;
		own.setDrawRange(0, 300);
		draw(() => expect(animals[1].geometry).toBe(own));
		own.setDrawRange(0, Infinity);
		draw(() => expect(animals[1].geometry).not.toBe(own));
		lodEnabled.set(false);
		draw(() => expect(animals[1].geometry).toBe(own));
		expect(skinLevelOf(animals[1])).toBe(0);
	});
});
