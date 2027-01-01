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
let cinema = false;
vi.mock('../../src/lib/render/view.js', async (real) => ({ ...(await real()), viewOwnsFrame: () => cinema }));
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const which = (m = head.material) => ['HS_LAYERS', 'HS_LAID'].filter((d) => d in m.defines).join(' ');
/** the scalp's twins for a clipped cut so far */
const clips = () => made.filter((m) => m.kind === 'HS_LAYERS');
const renderer = {
	getRenderTarget: () => null,
	setRenderTarget() {},
	compileAsync(o) {
		if (o !== head) return Promise.resolve(); // the strands' own program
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
	cinema = false;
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
	/** pictures in which the strands' program is asked for too: [does the old hair stand, how many heads of hair, the scalp's program] of each */
	const pictures = async (ms, long) => {
		const seen = [];
		for (let t = 0; t < ms; t += 20) {
			vi.advanceTimersByTime(20);
			scan();
			seen.push([hairs().includes(long) && long.visible, hairs().filter((h) => h.visible).length, which()]);
			head.onBeforeRender(renderer, scene, new THREE.PerspectiveCamera());
			head.material.onBeforeRender(renderer, scene, null);
			for (let i = 0; i < 12; i++) await Promise.resolve();
		}
		return seen;
	};
	const late = () => {
		let ready;
		hold = new Promise((r) => (ready = r));
		return ready;
	};
	it('late: the old hair stays till it is ready, and the new one comes with it', async () => {
		const [long] = hairs(), ready = late();
		wear(of('short'));
		const waited = await pictures(2000, long);
		expect(waited.every(([old, n, program]) => old && n === 1 && program === 'HS_LAID')).toBe(true);
		ready();
		await pictures(700, long); // (nobody draws strands here: seen after half a second)
		expect([hairs().length, hairs().includes(long), which(), clips().length]).toEqual([1, false, 'HS_LAYERS', 1]);
	});
	it('never ready: after three seconds the new hair is drawn, the scalp keeps its program and is not waited for; once it is there it is put on', async () => {
		const [long] = hairs(), ready = late();
		wear(of('short'));
		await pictures(2800, long);
		expect(hairs().includes(long)).toBe(true);
		await pictures(6000, long);
		expect([hairs().length, hairs().includes(long), which()]).toEqual([1, false, 'HS_LAID']);
		ready();
		await pictures(3000, long);
		expect([which(), gone.length]).toEqual(['HS_LAYERS', made.length]);
	});
	it('changed while it waits: the other cut comes without waiting for it, and nothing of it is left', async () => {
		const [long] = hairs(), ready = late();
		wear(of('short'));
		await pictures(600, long);
		wear(of('curly'));
		await pictures(2000, long);
		expect([hairs().length, hairs().includes(long), which()]).toEqual([1, false, 'HS_LAID']);
		ready();
		await pictures(100, long);
		expect([which(), gone.length]).toEqual(['HS_LAID', made.length]);
	});
	it('undone while it waits: the long hair stays as it was', async () => {
		const [long] = hairs(), ready = late();
		wear(of('short'));
		await pictures(600, long);
		wear(of('long'));
		await pictures(1000, long);
		ready();
		await pictures(5000, long);
		expect([hairs().length, hairs()[0].visible, which(), gone.length]).toEqual([1, true, 'HS_LAID', made.length]);
	});
	it('the Cinematic view comes on while it waits: nobody waits for a program it does not use', async () => {
		const [long] = hairs(), ready = late();
		wear(of('short'));
		await pictures(600, long);
		expect(hairs().includes(long)).toBe(true);
		cinema = true;
		await pictures(1000, long);
		expect([hairs().length, hairs().includes(long)]).toEqual([1, false]);
		ready();
		await pictures(2500, long);
		expect(gone.length).toBe(made.length);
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
	// (the last one here: the rest it leaves behind is the module's)
	it('another cut, or the one before, picked while it waits and the head rests from growing: the cut nobody wants any more is not shown in between', async () => {
		const place = head.updateWorldMatrix;
		for (const to of ['long', 'curly']) {
			const [long] = hairs(), ready = late();
			let slow = 2; // growing takes its time, as on a phone: the next one rests first
			head.updateWorldMatrix = function (...a) {
				if (slow && slow--) vi.advanceTimersByTime(200);
				return place.apply(this, a);
			};
			wear(of('short'));
			for (let i = 0; i < 50 && hairs().length < 2; i++) await pictures(20, long);
			slow = 0;
			await pictures(40, long); // its programs are asked for
			const cut = hairs().find((h) => h !== long);
			expect([!!cut, cut?.visible]).toEqual([true, false]); // premise: it waits
			wear(of(to));
			let between = 0;
			for (let i = 0; i < 200 && hairs().includes(cut); i++) {
				if (i === 2) ready(); // its program comes all the same
				const [[old, n, program]] = await pictures(20, long);
				if (!hairs().includes(cut)) break;
				between++;
				expect([to, old, n, program, cut.visible]).toEqual([to, true, 1, 'HS_LAID', false]);
			}
			expect(between).toBeGreaterThan(2); // premise: there was a while between
			expect(hairs().includes(cut)).toBe(false);
			hold = null;
			await pictures(9000, long);
			expect([hairs().length, which()]).toEqual([1, 'HS_LAID']);
		}
	});
});
