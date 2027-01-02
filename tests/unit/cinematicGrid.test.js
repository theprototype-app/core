// The editor grid in the Cinematic view: the same plane as the real one, not lines. Lines lay over every floor at y = 0
// (mini-golf, level-blockout) and had no fade (a dark band on the horizon).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import * as W from 'three/webgpu';
import * as T from 'three/tsl';
import { createSwapper } from '../../src/lib/cinematic/cinematicView.js';

/** the grid as threlte's Grid makes it */
function realGrid() {
	const u = (/** @type {any} */ value) => ({ value });
	const uniforms = { cellSize: u(1), sectionSize: u(10), cellColor: u(new THREE.Color('#444')), sectionColor: u(new THREE.Color('#666')), fadeDistance: u(100), fadeStrength: u(1), fadeOrigin: u(new THREE.Vector3()), cellThickness: u(1), sectionThickness: u(1.2), worldCamProjPosition: u(new THREE.Vector3()), worldPlanePosition: u(new THREE.Vector3()), infiniteGrid: u(true), followCamera: u(false) };
	const g = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.ShaderMaterial({ uniforms, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
	g.name = 'editor-grid';
	g.renderOrder = 9999;
	g.position.set(0, 0, 0.03);
	return g;
}
const fxPass = () => ({ covered: () => false, guests: new Set(), layer: 27, sceneDepth: T.texture(new THREE.DepthTexture(4, 4)), hairOver: T.texture(new THREE.DataTexture(new Uint8Array(4), 1, 1)), waterDepth: T.texture(new THREE.DepthTexture(4, 4)), waterOn: T.uniform(0), jitter: T.uniform(new THREE.Vector2()) });
function view(fx = fxPass()) {
	const scene = new THREE.Scene();
	const g = realGrid();
	scene.add(g);
	const swapper = createSwapper(W, scene, fx, T);
	swapper.scan();
	return { scene, g, fx, swapper, twin: () => /** @type {any} */ (scene.getObjectByName('cinematic-grid')) };
}

describe('the editor grid in the Cinematic view', () => {
	it("is a surface, tests itself against the scene's depth, and stays out of the pass the lighting reads", () => {
		const { g, twin, fx } = view();
		expect(g.visible).toBe(false);
		expect(twin().isMesh).toBe(true);
		expect(twin().layers.mask).toBe((1 << 27) | 0);
		expect([...fx.guests]).toEqual([twin()]);
		/** @type {any[]} */
		const depth = [];
		twin().material.opacityNode.traverse((/** @type {any} */ n) => n.isTextureNode && depth.push(n.value));
		expect(depth).toContain(fx.sceneDepth.value);
		expect(depth).toContain(fx.waterDepth.value); // waves are in a pass of their own (island-ocean)
		expect(depth).toContain(fx.hairOver.value); // long hair is not in that depth: the lines stay behind it
		expect(twin().renderOrder).toBe(9999);
	});
	it("stands where the real one is moved to, and fades by the real one's own numbers", () => {
		const { g, swapper, twin } = view();
		g.position.set(20, 0, 30.03);
		swapper.tick();
		expect(twin().position.toArray()).toEqual([20, 0, 30.03]);
		const live = new Set();
		twin().material.opacityNode.traverse((/** @type {any} */ n) => n.isUniformNode && live.add(n));
		const uniforms = /** @type {any} */ (g.material).uniforms;
		uniforms.fadeDistance.value = 777;
		uniforms.fadeStrength.value = 3.5;
		for (const n of live) n.update?.({ object: g });
		expect([...live].map((n) => n.value)).toEqual(expect.arrayContaining([777, 3.5]));
	});
	it('goes when the real one goes (Play, "Show grid" off), and gives it back when the view ends', () => {
		const a = view();
		a.g.removeFromParent();
		a.swapper.tick();
		expect(a.twin()).toBeUndefined();
		expect(a.fx.guests.size).toBe(0);
		const b = view();
		b.swapper.undo();
		expect(b.twin()).toBeUndefined();
		expect(b.fx.guests.size).toBe(0);
		expect(b.g.visible).toBe(true);
	});
});
