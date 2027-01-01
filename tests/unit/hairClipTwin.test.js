// @ts-nocheck: plain fixtures
// A head with highlights under long strands that is cut to clipped hair: its scalp's other program is asked for when the cut is picked, is put on
// with the new hair, and no material made for it is left behind. Asked for at the swap, the clipped scalp had the colours of the roots for as long as it took.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import { readyHands } from '../../src/lib/hair/hairRuntime.js';
import { HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { emptyMap, colourRegion, writeMap } from '../../src/lib/hair/hairMap.js';
import { globalScene } from '../../src/stores/sceneStore';

const colours = emptyMap();
colourRegion(colours, 'tips', { colour: '#ff2090' });
colourRegion(colours, 'all', { colour: '#ffe0a0', strength: 0.5, layer: 'lights' });
const map = writeMap(colours);
const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair, density: 0, map });
let scene, root, head, made, gone, hold;
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const which = (m = head.material) => ['HS_LAYERS', 'HS_LAID'].filter((d) => d in m.defines).join(' ');
/** the scalp's twins for a clipped cut so far */
const clips = () => made.filter((m) => m.kind === 'HS_LAYERS');
const renderer = {
	getRenderTarget: () => null,
	setRenderTarget() {},
	compileAsync(o) {
		const m = o.material;
		made.push({ m, kind: which(m) });
		m.addEventListener('dispose', () => gone.push(m));
		return hold ?? Promise.resolve();
	}
};
const scan = () => {
	scene.updateMatrixWorld(true);
	scanHair(root);
};
const wear = (hair) => {
	head.userData.hair = hair;
	scan();
};
/** pictures: the tree is looked at, the scalp is drawn */
const pass = async (ms) => {
	for (let t = 0; t < ms; t += 20) {
		vi.advanceTimersByTime(20);
		scan();
		head.material.onBeforeRender(renderer, scene, null);
		await Promise.resolve();
		await Promise.resolve();
	}
};
beforeEach(async () => {
	await readyHands();
	vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
	vi.stubGlobal('requestAnimationFrame', (f) => setTimeout(f, 16));
	[made, gone, hold] = [[], [], null];
	scene = new THREE.Scene();
	root = new THREE.Group();
	head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial());
	scene.add(root);
	root.add(head);
	globalScene.set(scene);
	wear(of('long'));
	await pass(12000); // (nobody draws the strands here: they come at the limit)
	expect([hairs().length, which(), gone.length]).toEqual([1, 'HS_LAID', made.length]); // premise
	[made, gone] = [[], []];
});
afterEach(() => {
	scanHair(null);
	vi.advanceTimersByTime(20000);
	globalScene.set(null);
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('a highlighted head that is cut to clipped hair', () => {
	it('asks for its scalp\'s program at the pick, and has it in the first picture with the new hair', async () => {
		const [long] = hairs();
		wear(of('short'));
		await pass(60);
		expect([clips().length, which(), hairs().includes(long)]).toEqual([1, 'HS_LAID', true]); // the old hair stays, with its own program
		let first = null;
		for (let i = 0; i < 700 && !first; i++) {
			vi.advanceTimersByTime(20);
			if (!hairs().includes(long)) first = which(); // before any look at the tree after the swap
			else (scan(), head.material.onBeforeRender(renderer, scene, null), await Promise.resolve(), await Promise.resolve());
		}
		expect(first).toBe('HS_LAYERS');
		expect(gone.length).toBe(0); // it drew nothing with it yet
		await pass(3000);
		expect([clips().length, gone.length, which()]).toEqual([1, 1, 'HS_LAYERS']);
	});
	it('puts it on at the swap also when it is not ready, and takes its twin away when it is', async () => {
		let ready;
		hold = new Promise((r) => (ready = r));
		wear(of('short'));
		await pass(12000);
		expect([which(), clips().length, gone.length]).toEqual(['HS_LAYERS', 1, 0]);
		ready();
		await pass(40);
		expect(gone.length).toBe(1);
	});
	it('another cut picked meanwhile: nothing of it is left, and the scalp keeps its program', async () => {
		wear(of('short'));
		await pass(60);
		expect(clips().length).toBe(1);
		wear(of('curly'));
		await pass(40);
		expect(gone).toEqual(made.map((x) => x.m));
		await pass(12000);
		expect([which(), clips().length, gone.length]).toEqual(['HS_LAID', 1, made.length]);
	});
	it('picked back before it is ready: it goes when it is, and a second clipped cut asks no more than once', async () => {
		let ready;
		hold = new Promise((r) => (ready = r));
		wear(of('short'));
		await pass(60);
		wear(of('long'));
		await pass(40);
		expect(gone.length).toBe(0); // three still looks for it
		ready();
		hold = null;
		await pass(40);
		expect(gone.length).toBe(1);
		wear(of('short'));
		await pass(60);
		wear(of('spiky'));
		await pass(12000);
		expect([which(), clips().length, gone.length]).toEqual(['HS_LAYERS', 2, 2]);
	});
	it('hair off meanwhile: no twin is left', async () => {
		wear(of('short'));
		await pass(60);
		head.userData = {};
		scan();
		expect([clips().length, gone.length]).toEqual([1, 1]);
	});
});
