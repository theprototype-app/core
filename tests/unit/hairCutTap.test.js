// @ts-nocheck: plain fixtures
// A tap on another haircut: answered at once, and the head never without hair meanwhile.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import { HAIR_STYLES } from '../../src/lib/hair/hairCore.js';
import { globalScene } from '../../src/stores/sceneStore';

const of = (cut) => ({ ...HAIR_STYLES.find((s) => s.value === cut).hair, density: 0 });
let scene, root, head;
const hairs = () => scene.children.filter((c) => c.name === 'hair-strands');
const scan = () => {
	scene.updateMatrixWorld(true);
	scanHair(root);
};
const wear = (hair) => {
	head.userData.hair = hair;
	scan();
};
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
	scene = new THREE.Scene();
	root = new THREE.Group();
	head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial());
	scene.add(root);
	root.add(head);
	globalScene.set(scene);
});
afterEach(() => {
	scanHair(null);
	globalScene.set(null);
	vi.useRealTimers();
});

describe('a tap on another haircut', () => {
	it('that is replaced before it was seen does not take the hair off the head', () => {
		wear(of('bob'));
		vi.advanceTimersByTime(20000);
		const [first] = hairs();
		wear(of('curly'));
		const second = hairs().find((h) => h !== first);
		for (let i = 0; i < 400 && !second.visible; i++) vi.advanceTimersByTime(50);
		expect(second.visible).toBe(true);
		vi.advanceTimersByTime(310); // drawn, not yet seen for half a second
		wear(of('spiky'));
		expect(hairs()).not.toContain(second);
		vi.advanceTimersByTime(250); // the time of the second one is over, that of the third is not
		expect(hairs()).toContain(first);
		expect(first.visible).toBe(true);
	});
	// (the last one here: the rest it leaves behind is the module's)
	it('grows at once, also while the head rests from the last one; a slider rests', () => {
		// growing takes its time, so the head rests for ten times as long
		const place = head.updateWorldMatrix;
		let slow = true;
		head.updateWorldMatrix = function (...a) {
			if (slow) vi.advanceTimersByTime(50);
			return place.apply(this, a);
		};
		wear(of('bob'));
		slow = false;
		const [first] = hairs();
		expect(first).toBeTruthy();
		vi.advanceTimersByTime(110); // what every head rests
		wear({ ...of('bob'), cover: 0.8 });
		vi.advanceTimersByTime(310); // the slider is quiet
		scan();
		expect(hairs()).toEqual([first]);
		wear(of('curly'));
		expect(hairs().length).toBe(1);
		expect(hairs()[0]).not.toBe(first); // (never drawn here, so nothing of it is kept)
	});
});
