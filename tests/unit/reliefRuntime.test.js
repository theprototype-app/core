// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
const { stores } = vi.hoisted(() => ({ stores: {} }));
vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return Object.assign(stores, { globalScene: writable(null), globalRenderer: writable(null), objectsGroup: writable(null) });
});
vi.mock('../../src/lib/environment', () => ({ shadowTier: () => 'pc' }));
import { noteDepth, scanRelief, reliefDebug, forceReliefLevel } from '../../src/lib/relief/reliefRuntime.js';
import { reliefLive } from '../../src/lib/relief/reliefGate.js';

let scene, mesh, m;
beforeEach(() => {
	scene = new THREE.Scene();
	m = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture(), bumpScale: 0.04 });
	m.userData.relief = {};
	mesh = new THREE.Mesh(new THREE.PlaneGeometry(), m);
	scene.add(mesh);
	stores.globalScene.set(scene);
});

describe('deep relief, the live half', () => {
	it('marks a material that asks, by level, and lets go of it', () => {
		expect(scanRelief()).toBe(1);
		expect(reliefLive.marks.size).toBe(1); // what the Cinematic view draws from
		expect(m.defines).toMatchObject({ STANDARD: '', TP_RELIEF: '', TP_RELIEF_FADE: 0 });
		expect(m.bumpMap.wrapS).toBe(THREE.RepeatWrapping);
		const v = m.version;
		scanRelief();
		expect(m.version).toBe(v); // nothing changed: no recompile
		forceReliefLevel('low');
		expect(m.defines.TP_RELIEF_FADE).toBeGreaterThan(0);
		forceReliefLevel(null);
		m.userData.relief = null;
		scanRelief();
		expect(m.defines).toEqual({ STANDARD: '' });
	});
	it('finds a clone, whose defines are fresh, and leaves other material types alone', () => {
		scanRelief();
		mesh.material = m.clone();
		mesh.material.userData.relief = {};
		scene.add(new THREE.Mesh(mesh.geometry, Object.assign(new THREE.MeshPhongMaterial({ bumpMap: new THREE.Texture() }), { userData: { relief: {} } })));
		scanRelief();
		expect('TP_RELIEF' in mesh.material.defines).toBe(true);
		expect(reliefDebug().marked).toBe(1);
	});
	it('drives the depth for the draw call only', () => {
		const before = mesh.onBeforeRender;
		noteDepth(mesh, 0.5);
		expect(m.bumpScale).toBe(0.04);
		mesh.onBeforeRender(null, scene, null, mesh.geometry, m, null);
		expect(m.bumpScale).toBeCloseTo(0.02);
		mesh.onAfterRender(null, scene, null, mesh.geometry, m, null);
		expect(m.bumpScale).toBe(0.04);
		for (const bad of [NaN, 'x', Infinity]) noteDepth(mesh, bad);
		// never drawn again: the next look lets go of it and gives the hooks back
		const at = performance.now();
		const clock = vi.spyOn(performance, 'now').mockReturnValue(at + 5000);
		scanRelief();
		expect(reliefDebug().driven).toBe(0);
		expect(mesh.onBeforeRender).toBe(before);
		clock.mockRestore();
	});
	it('a hook someone wrapped stops scaling once the node let go', () => {
		const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
		noteDepth(mesh, 0);
		const ours = mesh.onBeforeRender;
		mesh.onBeforeRender = function (...a) { ours.apply(this, a); }; // a lattice, a light probe
		mesh.onBeforeRender(null, null, null, null, m);
		expect(m.bumpScale).toBe(0);
		mesh.onAfterRender(null, null, null, null, m);
		now.mockReturnValue(9000);
		scanRelief();
		mesh.onBeforeRender(null, null, null, null, m);
		expect(m.bumpScale).toBe(0.04);
		now.mockRestore();
	});
});
