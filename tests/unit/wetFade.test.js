// An object's own wetness on its way to the screen: a change fades in and out, it does not switch (wetRuntime.js fadeOwn).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
const opening = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/lib/sceneLoader', async (real) => ({ .../** @type {any} */ (await real()), loading: () => opening.on }));
import { globalScene, globalRenderer, objectsGroup } from '../../src/stores/sceneStore';
import { tick, stop, wetMarks } from '../../src/lib/weather/wetRuntime.js';
import { driven, owned, noteWet } from '../../src/lib/weather/wetSources.js';

/** @type {any} */ let group;
/** @type {any} */ let stone;
let now = 0;
/** some pictures, 60 a second, and how wet the stone is drawn in each @param {number} n @param {() => void} [each] */
const pictures = (n, each) =>
	Array.from({ length: n }, () => {
		now += 1000 / 60;
		each?.();
		tick(group);
		return wetMarks().own.get(stone)?.x ?? 0;
	});
/** the biggest change from one picture to the next @param {number[]} seen */
const step = (seen) => Math.max(...seen.slice(1).map((v, i) => Math.abs(v - seen[i])));
/** as the app writes it: the group's store ticks @param {any} wet */
const say = (wet) => {
	if (wet) stone.userData.wet = wet;
	else delete stone.userData.wet;
	objectsGroup.set(group);
};

beforeEach(() => {
	now += 100000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	group = new THREE.Group();
	stone = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	group.add(stone);
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(/** @type {any} */ (scene));
	globalRenderer.set(/** @type {any} */ ({ capabilities: { maxTextures: 16 } }));
	objectsGroup.set(group);
	pictures(1);
});
afterEach(() => {
	stop();
	driven.clear();
	owned.clear();
	opening.on = false;
	vi.restoreAllMocks();
});

describe('an own wetness', () => {
	it('comes and goes over many pictures, and gets there', () => {
		say({ amount: 1, rain: true });
		const wets = pictures(60);
		expect(step(wets)).toBeLessThan(0.05);
		expect(wets.at(-1)).toBe(1);
		say(null);
		const dries = pictures(60);
		expect(dries[0]).toBeGreaterThan(0.9);
		expect(step(dries)).toBeLessThan(0.05);
		expect(dries.at(-1)).toBe(0);
		pictures(31);
		expect(wetMarks().own.has(stone)).toBe(false); // let go at the next scan
	});
	it('follows a slider in every picture, not twice a second', () => {
		say({ amount: 0.01, rain: true });
		pictures(30);
		let amount = 0.01;
		const seen = pictures(90, () => (stone.userData.wet = { amount: (amount += 0.01), rain: true }));
		expect(step(seen)).toBeLessThan(0.011);
		expect(seen.at(-1)).toBeCloseTo(amount, 5);
	});
	it('a scene that opens is as wet as it was saved', () => {
		opening.on = true;
		say({ amount: 1, rain: true });
		expect(pictures(2).at(-1)).toBe(1);
	});
	it("a node's number is drawn as it is", () => {
		const seen = pictures(8, () => noteWet(stone, 0.7, true));
		expect(seen.at(-1)).toBeCloseTo(0.7, 5);
		expect(seen[7]).toBe(seen[6]);
	});
});
