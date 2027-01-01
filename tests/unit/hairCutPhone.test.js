// @ts-nocheck: plain fixtures
// Another haircut on a phone, through the look at the tree: the old hair stays on the head until the program of the new one is ready, and there is never none and never two.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import { HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { setShadowTierOverride } from '../../src/lib/environment.js';
import { globalScene } from '../../src/stores/sceneStore';

const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair, density: 0 });
let scene, root, head, asked;
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const shown = () => hairs().filter((h) => h.visible);
const renderer = { compileAsync: (o) => new Promise((f) => asked.push({ o, f })), getRenderTarget: () => null, setRenderTarget() {} };
const look = () => (scene.updateMatrixWorld(true), scanHair(root));
const wear = (hair) => ((head.userData.hair = hair), look());
/** pictures; how many heads of hair each of them had */
const pass = async (ms) => {
	const seen = [];
	for (let t = 0; t < ms; t += 20) {
		vi.advanceTimersByTime(20);
		look();
		seen.push(shown().length);
		head.onBeforeRender(renderer, scene, new THREE.PerspectiveCamera());
		for (let i = 0; i < 12; i++) await Promise.resolve();
	}
	return seen;
};
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
	setShadowTierOverride('phone');
	asked = [];
	scene = new THREE.Scene();
	root = new THREE.Group();
	head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial());
	scene.add(root);
	root.add(head);
	globalScene.set(scene);
	wear(of('long'));
	expect(shown().length).toBe(1); // the first hair of a head is drawn at once
	await pass(3000);
});
afterEach(() => {
	scanHair(null);
	vi.advanceTimersByTime(20000);
	setShadowTierOverride(null);
	globalScene.set(null);
	vi.useRealTimers();
});
describe('another haircut on a phone', () => {
	it('the old hair stands till the program is there, then the new one alone', async () => {
		const [long] = hairs();
		wear(of('short'));
		const waited = await pass(1000);
		expect([asked.length, shown()[0] === long, waited.every((n) => n === 1)]).toEqual([1, true, true]);
		asked[0].f();
		await pass(1000);
		expect([hairs().length, shown().length, hairs().includes(long)]).toEqual([1, 1, false]);
	});
	it('two cuts picked fast: the last one wins', async () => {
		const [long] = hairs();
		wear(of('short'));
		await pass(300);
		const first = hairs().find((h) => h !== long);
		wear(of('curly')); // (a program of its own, too)
		const seen = await pass(400);
		expect([hairs().includes(first), shown()[0] === long, seen.every((n) => n === 1)]).toEqual([false, true, true]);
		asked.forEach((a) => a.f());
		await pass(1000);
		asked.forEach((a) => a.f());
		await pass(3500);
		expect([hairs().length, shown().length, hairs()[0] === first, hairs()[0] === long]).toEqual([1, 1, false, false]);
	});
	it.each(['short', 'curly', 'bob'])('long to %s: its program is asked for, not waited for in the picture', async (cut) => {
		const [long] = hairs();
		wear(of(cut));
		await pass(500);
		expect([asked.length, shown().length, shown()[0] === long]).toEqual([1, 1, true]);
	});
	it('undone while it waits: the long hair stays, and nothing of the other comes later', async () => {
		wear(of('short'));
		await pass(300);
		wear(of('long'));
		await pass(300);
		asked.forEach((a) => a.f());
		const seen = await pass(4000);
		expect([hairs().length, shown().length, seen.every((n) => n >= 1)]).toEqual([1, 1, true]);
	});
	it('hair off, or the page left, while it waits: nothing is left and nothing comes', async () => {
		wear(of('short'));
		await pass(300);
		scanHair(null);
		expect(hairs().length).toBe(0);
		asked.forEach((a) => a.f());
		for (let i = 0; i < 12; i++) await Promise.resolve();
		vi.advanceTimersByTime(9000);
		expect(hairs().length).toBe(0);
	});
});
