// ONE ANIMAL IS ONE, however many coats it has: a fox of six coats has fur on all of them, on a phone too (furAnimals.js, furRuntime.js).
// @ts-nocheck
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
const asked = vi.hoisted(() => ({ times: 0 }));
vi.mock('../../src/lib/arrayTick.js', async (real) => ({ ...(await real()), arraysChanged: () => void asked.times++ }));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import * as furRuntime from '../../src/lib/fur/furRuntime.js';
import { FUR_LEVELS } from '../../src/lib/fur/furCore.js';
import { globalCamera, globalScene } from '../../src/stores/sceneStore';

let scene, root, camera;
let frame = () => {};
let clock = 0;
const scan = (times = 5) => {
	for (let i = 0; i < times; i++) {
		clock += 10000;
		scene.updateMatrixWorld(true);
		scanHair(root);
	}
};
/** a rigged animal: so many coats on one skeleton, each with a record of its own, the last one the smallest: its muzzle */
const beast = (coats = 6, x = 0, size = 1) => {
	const model = new THREE.Group();
	const hips = new THREE.Bone();
	const head = new THREE.Bone();
	head.position.y = 0.5;
	hips.add(head);
	model.add(hips);
	model.position.x = x;
	model.scale.setScalar(size);
	model.updateMatrixWorld(true);
	const skeleton = new THREE.Skeleton([hips, head]);
	for (let i = 0; i < coats; i++) {
		const g = new THREE.SphereGeometry(0.5 - i * 0.06, 10, 8);
		const n = g.attributes.position.count;
		g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).fill(0), 4));
		g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, k) => (k % 4 ? 0 : 1)), 4));
		const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
		m.userData.fur = { length: 0.05 + i * 0.001, density: 1 };
		model.add(m);
		m.bind(skeleton);
	}
	return model;
};
const ball = (x, r = 0.5, y = 0) => {
	const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), new THREE.MeshStandardMaterial());
	m.position.set(x, y, 0);
	m.userData.fur = { length: 0.05, density: 1 };
	return m;
};
const coats = () => furRuntime.furDebug().coats.filter((c) => c.strands > 0);
const hairs = () => coats().reduce((n, c) => n + c.strands, 0);
/** how many coats each of them has */
const each = (list) => list.map((a) => coats().filter((c) => a.getObjectByProperty('uuid', c.uuid)).length);
const show = async (level, ...list) => {
	furRuntime.forceFurLevel(level);
	root.clear();
	if (list.length) root.add(...list);
	scan(list.length * 24 + 6);
	await Promise.resolve();
	return each(list);
};
beforeEach(async () => {
	vi.stubGlobal('requestAnimationFrame', (f) => ((frame = f), 0));
	const real = performance.now.bind(performance);
	vi.spyOn(performance, 'now').mockImplementation(() => real() + clock);
	scene = new THREE.Scene();
	root = new THREE.Group();
	scene.add(root);
	camera = new THREE.PerspectiveCamera();
	camera.position.set(0, 0, 3);
	camera.updateMatrixWorld(true);
	globalScene.set(scene);
	globalCamera.set(camera);
	furRuntime.forceFurLevel('mid');
	root.add(ball(0));
	scan(1);
	await vi.waitFor(() => (scan(1), expect(coats().length).toBe(1)));
});
afterEach(() => {
	scanHair(null);
	furRuntime.forceFurLevel(null);
	globalScene.set(null);
	globalCamera.set(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('one animal of several coats', () => {
	it.each(['simple', 'low', 'light', 'mid', 'high'])('has fur on all six, on %s', async (level) => expect(await show(level, beast())).toEqual([6]));
	it.each(['light', 'mid', 'high'])('three of them have it on all eighteen, on %s', async (level) => expect(await show(level, beast(6, -2), beast(), beast(6, 2))).toEqual([6, 6, 6]));
	it('a small device: they share the hairs of one, and those are as thick on its muzzle as on its body', async () => {
		for (const level of /** @type {const} */ (['simple', 'low', 'light'])) {
			await show(level, ball(0));
			const one = hairs();
			await show(level, beast());
			const times = FUR_LEVELS[level].filled ?? 1; // light has more for an animal of several
			expect(hairs()).toBeGreaterThan(one * times * 0.95);
			expect(hairs()).toBeLessThan(one * times * 1.05);
			// as thick = as much hair over each bit of skin: hairs times their length, by skin (a ball's goes with its radius squared). The width itself has a limit on so few
			const cover = coats().map((c) => (c.strands * c.reach) / root.getObjectByProperty('uuid', c.uuid).geometry.parameters.radius ** 2);
			expect(Math.max(...cover) / Math.min(...cover)).toBeLessThan(1.05);
		}
	});
	it('light: thin coats among them leave their hairs to the others, and one alone never has more than on mid', async () => {
		const a = beast();
		a.children.filter((m) => m.isMesh).forEach((/** @type {any} */ m, /** @type {number} */ i) => (m.userData.fur = { ...m.userData.fur, density: i ? 0.4 : 1 }));
		await show('light', a);
		expect(Math.abs(hairs() / (FUR_LEVELS.light.strands * 1.6) - 1)).toBeLessThan(0.02);
		await show('light', ball(0));
		const one = hairs();
		await show('mid', ball(0));
		expect(one).toBeLessThan(hairs());
	});
	it('a computer: alone it has the hairs it always had', async () => {
		const { strands, full } = FUR_LEVELS.mid;
		await show('mid', beast(6));
		expect(coats().map((c) => c.strands)).toEqual(Array(6).fill(strands)); // six are under the eight that get all of theirs
		await show('high', beast(6));
		expect(full).toBe(8);
		expect(coats().map((c) => c.strands)).toEqual(Array(6).fill(FUR_LEVELS.high.strands / 2)); // six over the four: half, as before
		await show('high', beast(4));
		expect(coats().map((c) => c.strands)).toEqual(Array(4).fill(FUR_LEVELS.high.strands));
	});
	it('many of them never draw more hairs in all than the level has', async () => {
		await show('mid', ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => beast(6, i * 2)));
		expect(coats().length).toBe(48);
		expect(hairs()).toBeLessThanOrEqual(FUR_LEVELS.mid.strands * FUR_LEVELS.mid.full);
	});
});

describe('who is one animal', () => {
	it('two the person put in one group are two', async () => {
		const [a, b] = [beast(6, -1), beast(6, 1)];
		const group = new THREE.Group();
		group.add(a, b);
		await show('low', group);
		expect(each([a, b])).toEqual([6, 6]);
		await show('simple', group);
		expect(each([a, b]).sort()).toEqual([0, 6]);
	});
	it('one built of furry pieces is one, two of those apart in one group are two', async () => {
		const dog = (x) => {
			const g = new THREE.Group();
			g.add(ball(x), ball(x + 0.6, 0.3), ball(x + 0.9, 0.15), ball(x, 0.2, -0.6));
			return g;
		};
		expect(await show('simple', dog(0))).toEqual([4]);
		const [a, b] = [dog(-2), dog(2)];
		const group = new THREE.Group();
		group.add(a, b);
		await show('simple', group);
		expect(each([a, b]).sort()).toEqual([0, 4]);
	});
	it('a tuft that hangs on a bone belongs to the animal', async () => {
		const a = beast(3);
		a.children[0].children[0].add(ball(0, 0.1));
		expect(await show('simple', a)).toEqual([4]);
	});
});

describe('more than the level has', () => {
	it('the farthest one is painted as a whole, never a part of a near one', async () => {
		const far = beast(6, 30);
		expect(await show('low', far, beast(6, 0), beast(6, 1.5))).toEqual([0, 6, 6]);
		expect(await show('low', beast(9, 0), beast(9, 2))).toEqual([9, 0]); // eighteen parts, sixteen fit
	});
	it('a bigger one far away does not take the coat of a near one', async () => expect(await show('simple', beast(6, 60, 3), beast(6, 0))).toEqual([0, 6]));
	it('when the person walks over, the near one gets it', async () => {
		const list = [beast(6, 0), beast(6, 40)];
		expect(await show('simple', ...list)).toEqual([6, 0]);
		const pictures = (n) => {
			asked.times = 0;
			for (let i = 0; i < n; i++) frame((clock += 300));
			return asked.times;
		};
		expect(pictures(20)).toBe(0); // standing still asks for nothing
		camera.position.x = 40;
		camera.updateMatrixWorld(true);
		expect(pictures(20)).toBeGreaterThan(0); // nothing in the scene changed, and still it looks again
		scan(30);
		expect(each(list)).toEqual([0, 6]);
	});
	it('and half way between them nothing goes to and fro', async () => {
		const list = [beast(6, 0), beast(6, 40)];
		camera.position.x = 19;
		camera.updateMatrixWorld(true);
		await show('simple', ...list);
		const first = each(list);
		for (const x of [21, 19, 22, 18]) {
			camera.position.x = x;
			camera.updateMatrixWorld(true);
			scan(12);
			expect(each(list)).toEqual(first);
		}
	});
});
