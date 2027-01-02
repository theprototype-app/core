// @ts-nocheck: plain fixtures
// haircut-wait: a press on another haircut puts "Preparing hair" on the screen before the hair grows, and it goes with the new hair.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import { askHair } from '../../src/lib/hair/hairAsked.js';
import { waitNote } from '../../src/lib/render/lightNote.js';
import { HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { globalScene, isLocked } from '../../src/stores/sceneStore';

const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair, density: 0 });
let scene, root, head, lines;
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const said = () => lines.map((l) => l.textContent);
const scan = () => {
	scene.updateMatrixWorld(true);
	scanHair(root);
};
const wear = (hair) => {
	head.userData.hair = hair;
	scan();
};
/** pictures go on: the tree is looked at in each */
const pass = (ms) => {
	for (let t = 0; t < ms; t += 20) {
		vi.advanceTimersByTime(20);
		scan();
	}
};
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
	lines = [];
	vi.stubGlobal('requestAnimationFrame', (f) => setTimeout(f, 16));
	vi.stubGlobal('document', {
		body: { append: (x) => (lines.push(x), (x.remove = () => void lines.splice(lines.indexOf(x), 1))) },
		querySelector: () => null,
		createElement: () => ({ style: {}, setAttribute() {} })
	});
	scene = new THREE.Scene();
	root = new THREE.Group();
	head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial());
	scene.add(root);
	root.add(head);
	globalScene.set(scene);
});
afterEach(() => {
	isLocked.set(false);
	scanHair(null);
	vi.advanceTimersByTime(1000);
	globalScene.set(null);
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('Preparing hair', () => {
	it('stands before the new cut grows, and goes with it', () => {
		wear(of('bob'));
		expect(said()).toEqual([]); // came with the scene: nobody pressed
		pass(9000);
		const [first] = hairs();
		wear(of('curly'));
		expect([said(), hairs()]).toEqual([['Preparing hair'], [first]]); // said, not grown yet
		pass(100);
		expect(hairs().length).toBe(2);
		expect(said()).toEqual(['Preparing hair']);
		pass(9500); // (nobody draws here: it comes at the limit)
		expect(hairs()).not.toContain(first);
		expect(said()).toEqual([]);
	});
	it('goes when the old cut is picked again, and when the hair is taken off', () => {
		wear(of('bob'));
		pass(9000);
		wear(of('curly'));
		wear(of('bob'));
		pass(400);
		expect(said()).toEqual([]);
		wear(of('curly'));
		pass(100);
		head.userData = {};
		pass(400);
		expect(said()).toEqual([]);
	});
	it('goes when the new strands stop with an error, not at the limit', () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		wear(of('bob'));
		pass(9000);
		const [first] = hairs();
		wear(of('curly'));
		pass(100);
		expect(said()).toEqual(['Preparing hair']);
		const next = hairs().find((s) => s !== first);
		// a renderer that fails while the strands get ready for a picture
		let failed = false;
		const broken = {
			info: {},
			getRenderTarget: () => ({ height: 100 }),
			get isWebGPURenderer() {
				if (failed) return false;
				failed = true;
				throw new Error('no renderer');
			}
		};
		next.onBeforeRender(broken, scene, new THREE.PerspectiveCamera());
		expect(console.log).toHaveBeenCalledWith('long hair stopped', expect.anything()); // premise
		pass(400);
		expect(said()).toEqual([]);
		vi.mocked(console.log).mockRestore();
	});
	it('for the first hair on a bare head only when it was asked for here', () => {
		askHair(head.uuid);
		wear(of('bob'));
		expect([said(), hairs().length]).toEqual([['Preparing hair'], 0]);
		pass(100);
		expect(hairs().length).toBe(1);
	});
	it('for the first strands on a head that had only a look, whoever changed it', () => {
		wear(of('none'));
		expect(said()).toEqual([]);
		wear(of('bob'));
		expect([said(), hairs().length]).toEqual([['Preparing hair'], 0]);
		pass(100);
		expect(hairs().length).toBe(1);
	});
	it('a slider shows none, nor does Play, where the hair grows at once', () => {
		wear(of('bob'));
		pass(9000);
		wear({ ...of('bob'), length: 0.3 });
		pass(400);
		expect(said()).toEqual([]);
		isLocked.set(true);
		const before = new Set(hairs());
		wear(of('curly'));
		expect(said()).toEqual([]);
		expect(hairs().some((s) => !before.has(s))).toBe(true);
	});
	it('light and hair share one line', () => {
		const a = waitNote('hair', 0), b = waitNote('light', 0);
		expect(said()).toEqual(['Preparing light and hair']);
		a();
		a();
		expect(said()).toEqual(['Preparing light']);
		b();
		expect(said()).toEqual([]);
	});
});
