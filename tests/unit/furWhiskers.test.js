// whiskers.js: a tube thinner than a pixel is drawn just over one wide and covers that much less; a thick one, and anything that is no tube, stays as it is
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { globalScene } from '../../src/stores/sceneStore';
import { HALF, ringsOf, scanWhiskers, whiskersDebug, widen } from '../../src/lib/fur/whiskers.js';

const tube = (/** @type {number} */ r, sides = 3) => {
	const g = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(0.03, 0.006, 0), new THREE.Vector3(0.06, 0, 0)), 8, r, sides);
	return { p: g.attributes.position.array, index: /** @type {any} */ (g.index).array };
};
/** the camera looks along -z from 1 m away */
const VIEW = [0, 0, -1, 1];
/** @param {any} t @param {ArrayLike<number>} p @param {number} unit */
function drawn(t, p, unit) {
	const position = { array: new Float32Array(p.length) }, color = { array: new Float32Array((p.length / 3) * 4).fill(1) };
	const any = widen(t, p, VIEW, unit, false, position, color);
	return { any, position: position.array, cover: [...color.array].filter((_, i) => i % 4 === 3) };
}
const halves = (/** @type {any} */ t, /** @type {ArrayLike<number>} */ p) => [...t.ring].map((r, i) => Math.hypot(...[0, 1, 2].map((e) => p[i * 3 + e] - t.middle[r * 3 + e])));

describe('whiskers stay whole', () => {
	it('finds the rings of a bent tube, its seam counted once', () => {
		const { p, index } = tube(0.0002), t = /** @type {any} */ (ringsOf(p, index));
		expect([t.tubes, t.rings]).toEqual([1, 9]);
		for (const h of t.half) expect(h).toBeCloseTo(0.0002, 6);
	});
	it('is at least a pixel wide everywhere, and covers as much as before', () => {
		const { p, index } = tube(0.0002), t = /** @type {any} */ (ringsOf(p, index)), unit = HALF / 300; // 300 pixels a metre: 0.12 wide
		const d = drawn(t, p, unit);
		expect(d.any).toBe(true);
		halves(t, d.position).forEach((h, i) => {
			expect(h * 300).toBeGreaterThan(HALF * 0.99);
			expect(h * d.cover[i]).toBeCloseTo(0.0002, 7); // width times cover = the model's width: never thicker to the eye
		});
	});
	it('stays as it is where it is wide enough', () => {
		const { p, index } = tube(0.0002), d = drawn(ringsOf(p, index), p, HALF / 9000);
		expect(d.any).toBe(false);
		expect([...d.position]).toEqual([...p]);
		expect(d.cover.every((c) => c === 1)).toBe(true);
	});
	it('a claw, a ball and an empty mesh are no whiskers', () => {
		const claw = tube(0.006), ball = new THREE.SphereGeometry(0.01, 12, 8);
		expect(ringsOf(claw.p, claw.index)).toBe(null);
		expect(ringsOf(ball.attributes.position.array, /** @type {any} */ (ball.index).array)).toBe(null);
		expect(ringsOf(new Float32Array(0), null)).toBe(null);
	});
	it('whiskers beside the part with the coat are found, and the model is left alone', () => {
		const root = new THREE.Group(), cat = new THREE.Group(), coat = new THREE.Mesh(new THREE.SphereGeometry(0.1)), { p, index } = tube(0.0002);
		const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(Float32Array.from(p), 3)).setIndex([...index]);
		const hairs = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: 'Whisker' }));
		root.add(cat.add(coat, hairs));
		scanWhiskers([coat], root);
		expect(whiskersDebug()).toMatchObject([{ uuid: hairs.uuid, tubes: 1 }]);
		expect([hairs.geometry === g, [...g.attributes.position.array]]).toEqual([true, [...p]]);
		scanWhiskers([], root);
		expect(whiskersDebug()).toEqual([]);
	});
	it('is drawn wider inside a render call only: shape, material and shadow are the model\'s again after it', () => {
		const scene = /** @type {any} */ (new THREE.Scene()), cat = new THREE.Group(), { p, index } = tube(0.0002);
		const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(Float32Array.from(p), 3)).setIndex([...index]);
		const own = new THREE.MeshStandardMaterial(), hairs = new THREE.Mesh(g, own);
		hairs.name = 'Whiskers';
		hairs.castShadow = true;
		scene.add(cat.add(hairs));
		globalScene.set(scene);
		scanWhiskers([cat], scene);
		const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
		camera.position.z = 3;
		scene.updateMatrixWorld(), camera.updateMatrixWorld();
		for (const isWebGPURenderer of [true, false]) {
			const renderer = { isWebGPURenderer, getDrawingBufferSize: (/** @type {any} */ v) => v.set(960, 960) };
			scene.onBeforeRender(renderer, scene, camera);
			expect(hairs.geometry).not.toBe(g);
			expect(hairs.material).toMatchObject({ transparent: true, vertexColors: true, depthWrite: isWebGPURenderer });
			expect(hairs.castShadow).toBe(false);
			scene.onAfterRender(renderer, scene, camera);
			expect([hairs.geometry === g, hairs.material === own, hairs.castShadow, own.transparent]).toEqual([true, true, true, false]);
		}
		// no undercoat: the Cinematic view's ambient occlusion would put grain on the bare skin round it
		scanWhiskers([cat], scene, true);
		scene.onBeforeRender({ isWebGPURenderer: true, getDrawingBufferSize: (/** @type {any} */ v) => v.set(960, 960) }, scene, camera);
		expect(hairs.material).toMatchObject({ transparent: true, depthWrite: false });
		scene.onAfterRender();
		camera.position.z = 0.02; // near enough
		camera.updateMatrixWorld();
		scene.onBeforeRender({ getDrawingBufferSize: (/** @type {any} */ v) => v.set(960, 960) }, scene, camera);
		expect(hairs.geometry).toBe(g);
		scene.onAfterRender();
		scanWhiskers([], scene);
		globalScene.set(/** @type {any} */ (null));
	});
});
