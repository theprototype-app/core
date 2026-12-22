// @ts-nocheck: plain fixtures
// A copy of a furry object (duplicate, paste, a kit placed twice) must not carry the first one's coat along: it grows its own, once.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import * as furRuntime from '../../src/lib/fur/furRuntime.js';
import { FUR_LEVELS } from '../../src/lib/fur/furCore.js';
import { isContentRoot } from '../../src/lib/cleanView.js';
import { globalScene } from '../../src/stores/sceneStore';

const PARTS = ['fur-coat', 'fur-shells'];
const coats = (o) => {
	const out = [];
	o.traverse((c) => PARTS.includes(c.name) && out.push(c));
	return out;
};
let scene, root;
const scan = (times = 5) => {
	for (let i = 0; i < times; i++) {
		scene.updateMatrixWorld(true);
		scanHair(root);
	}
};
const animal = () => {
	const holder = new THREE.Group();
	holder.userData.fur = { length: 0.05 };
	holder.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial()));
	return holder;
};
beforeEach(async () => {
	vi.stubGlobal('requestAnimationFrame', () => 0);
	scene = new THREE.Scene();
	root = new THREE.Group();
	scene.add(root);
	globalScene.set(scene);
	furRuntime.forceFurLevel('mid');
	root.add(animal());
	scan(1);
	await vi.waitFor(() => (scan(1), expect(coats(scene).length).toBe(2)));
});
afterEach(() => {
	scanHair(null);
	furRuntime.forceFurLevel(null);
	globalScene.set(null);
	vi.unstubAllGlobals();
});

describe('a furry object and its copies', () => {
	it('the coat is no part of the object, so nothing that copies or saves it takes it', () => {
		expect(coats(root)).toEqual([]);
		expect(coats(root.children[0].clone(true))).toEqual([]);
		expect(JSON.stringify(root.toJSON())).not.toMatch(/fur-(coat|shells)/);
		for (const m of coats(scene)) expect(isContentRoot(m, new Set())).toBe(true); // a clean picture shows it
	});
	it('each copy, and a copy of a copy, grows its own coat once', () => {
		const second = root.children[0].clone(true);
		second.position.x = 3;
		root.add(second);
		const third = second.clone(true);
		third.position.x = 6;
		root.add(third);
		scan(12);
		expect(coats(scene).length).toBe(3 * PARTS.length);
		expect(new Set(furRuntime.furDebug().coats.map((c) => c.uuid)).size).toBe(3);
		root.remove(second);
		scan(12);
		expect(coats(scene).length).toBe(2 * PARTS.length);
		expect(coats(root)).toEqual([]);
	});
	it('many animals stay inside the level: the rest are painted', () => {
		for (let i = 0; i < 12; i++) root.add(root.children[0].clone(true));
		scan(40);
		const all = furRuntime.furDebug().coats;
		expect(all.length).toBe(8); // as many as were timed, none thinner than one alone
		expect(new Set(all.map((c) => c.strands)).size).toBe(1);
		expect(all[0].strands).toBeGreaterThan(FUR_LEVELS.mid.strands * 0.6);
		expect(coats(scene).length).toBe(FUR_LEVELS.mid.coats * PARTS.length);
	});
	it('kit copies hidden only while they are drawn in one call keep their coats; a hidden animal has none', () => {
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		camera.position.z = 4;
		camera.updateMatrixWorld(true);
		const renderer = { getRenderTarget: () => ({ height: 800, samples: 4 }) };
		const mesh = root.children[0].children[0];
		const drawn = () => {
			const m = coats(scene)[0];
			vi.spyOn(performance, 'now').mockReturnValue((clock += 16));
			m.onBeforeRender(renderer, scene, camera);
			return m.geometry.instanceCount;
		};
		let clock = 1e6;
		scan(1);
		mesh.visible = false; // inside the render call
		expect(drawn()).toBeGreaterThan(0);
		scan(1); // still hidden between frames: the person hid it
		expect(drawn()).toBe(0);
		mesh.visible = true;
		scan(1);
		expect(drawn()).toBeGreaterThan(0);
		vi.restoreAllMocks();
	});
	it('copies drawn as one mesh grow none', () => {
		const src = root.children[0].children[0];
		root.children[0].add(new THREE.InstancedMesh(src.geometry, src.material, 5));
		scan(12);
		expect(coats(scene).length).toBe(PARTS.length);
	});
	it('an animal made of parts is one coat: one length, its hairs shared by how much skin each part has', async () => {
		const herd = new THREE.Group();
		herd.userData.fur = { length: 0.1 };
		const part = (r, x) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshStandardMaterial()).translateX(x);
		herd.add(part(1, 0), part(0.5, 1.5), part(0.5, -1.5), part(0.05, 2));
		root.clear();
		root.add(herd);
		scan(8);
		const made = furRuntime.furDebug().coats.filter((c) => c.strands);
		expect(made.length).toBe(3); // not the eye
		const [body, leg] = [made[0], made[1]];
		expect(body.strands / leg.strands).toBeGreaterThan(3.5);
		expect(body.strands / leg.strands).toBeLessThan(4.5);
		expect(made.reduce((n, c) => n + c.strands, 0)).toBeLessThanOrEqual(FUR_LEVELS.mid.strands);
		expect(body.reach).toBeCloseTo(0.4, 1); // a tenth of the four metres it is long
		expect(leg.reach).toBeCloseTo(body.reach, 6);
	});
});
