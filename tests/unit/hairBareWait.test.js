// @ts-nocheck: plain fixtures
// The first hair on a BARE head, picked while that head still rests from its last hair (None, then another cut): "Preparing hair" stands
// at once. What nobody picked rests as before: a slider that still moves, a shape that keeps changing, hair that comes to a guest.
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import { askHair } from '../../src/lib/hair/hairAsked.js';
import { HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { globalScene } from '../../src/stores/sceneStore';

const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair, density: 0 });
let scene, root, head, lines, slow;
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const said = () => lines.map((l) => l.textContent);
const scan = () => {
	scene.updateMatrixWorld(true);
	scanHair(root);
};
const wear = (hair) => {
	if (hair) head.userData.hair = hair;
	else delete head.userData.hair;
	scan();
};
const pass = (ms) => {
	for (let t = 0; t < ms; t += 20) {
		vi.advanceTimersByTime(20);
		scan();
	}
};
// one clock for all rows: the rest after a slow head is the module's, and it is a time on this clock
beforeAll(() => void vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] }));
afterAll(() => void vi.useRealTimers());
beforeEach(() => {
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
	// growing takes 50 ms and more, so this head rests for ten times as long, every head for twice as long
	const place = head.updateWorldMatrix;
	slow = true;
	head.updateWorldMatrix = function (...a) {
		if (slow) vi.advanceTimersByTime(50);
		return place.apply(this, a);
	};
	wear(of('bob'));
	slow = false;
	expect([hairs().length, said()]).toEqual([1, []]); // premise: it came with the scene
	vi.advanceTimersByTime(110); // what every head rests
});
afterEach(() => {
	scanHair(null);
	vi.advanceTimersByTime(20000);
	globalScene.set(null);
	vi.unstubAllGlobals();
});

describe('a head that rests from its last hair', () => {
	it('None, then another cut: said at once, and it grows after that picture', () => {
		wear(of('none'));
		expect(hairs()).toEqual([]);
		askHair(head.uuid);
		wear(of('bob'));
		expect([said(), hairs().length]).toEqual([['Preparing hair'], 0]);
		pass(100);
		expect(hairs().length).toBe(1);
	});
	it('the same when another person picked it: the head had a look and no strands', () => {
		wear(of('none'));
		wear(of('bob'));
		expect(said()).toEqual(['Preparing hair']);
		pass(100);
		expect(hairs().length).toBe(1);
	});
	it('a slider that still moves rests, and so does one that began on a bare head once its first hair is there', () => {
		const [first] = hairs();
		for (let i = 0; i < 4; i++) {
			wear({ ...of('bob'), cover: 0.8 - i * 0.02 });
			pass(60);
		}
		expect([said(), hairs()]).toEqual([[], [first]]);
		wear(of('none'));
		wear({ ...of('bob'), cover: 0.7 });
		slow = true;
		for (let i = 0; i < 10 && !hairs().length; i++) pass(20);
		slow = false;
		const [second] = hairs();
		expect(second).toBeTruthy();
		for (let i = 0; i < 4; i++) {
			wear({ ...of('bob'), cover: 0.6 - i * 0.02 });
			pass(60);
		}
		expect(hairs()).toEqual([second]);
	});
	it('a head whose shape keeps changing rests', () => {
		const [first] = hairs();
		for (let i = 0; i < 4; i++) {
			head.geometry = new THREE.SphereGeometry(0.5 + i * 0.01, 10, 8);
			pass(60);
		}
		expect([said(), hairs()]).toEqual([[], [first]]);
		pass(2000);
		expect(hairs()).not.toContain(first); // it grows when the rest is over
	});
	it('hair that comes to a guest rests, and nothing is said', () => {
		wear(null);
		expect(hairs()).toEqual([]);
		wear(of('bob')); // no look before it, and nobody asked for it here
		pass(200);
		expect([said(), hairs()]).toEqual([[], []]);
		pass(2000);
		expect([said(), hairs().length]).toEqual([[], 1]);
	});
});
