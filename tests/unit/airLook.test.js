// @ts-nocheck — plain fixtures; the code under test is typed
// Mist banks and light beams on real three objects, without a renderer: safe data, the same air on every device,
// light from the scene's sun, and nothing left behind.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { MAX_AIR, beamOf, beamRay, mistLight, mistSide, cloudsOf, mistOf, mistPuff, puffCount, readAirLight } from '../../src/lib/air/airCore.js';
import { airDebug, clearAir, noteAir, tickAir } from '../../src/lib/air/airLook.js';
import { fxCoverKind } from '../../src/lib/cinematic/cinematicCore.js';
import { findNodeSpec } from '../../src/lib/nodeCatalog.js';

describe('the numbers', () => {
	it('any data gives finite numbers in range, and the defaults are the node\'s own', () => {
		for (const bad of [null, {}, { width: NaN, height: 'x', depth: -5, amount: 1e9, drift: Infinity, color: 'red', rays: 1e9, length: null, area: [], from: 'evil' }])
			for (const v of [...Object.values(mistOf(bad)), ...Object.values(beamOf(bad))]) expect(typeof v === 'string' || Number.isFinite(v)).toBe(true);
		expect(beamOf({ rays: 1e9 }).rays).toBe(16);
		expect(mistOf(findNodeSpec('mistbank').defaults)).toEqual(mistOf({}));
		expect(beamOf(findNodeSpec('lightbeam').defaults)).toEqual(beamOf({}));
		expect([mistOf({ enabled: false }).amount, beamOf({ enabled: 0 }).strength]).toEqual([0, 0]);
	});
	it('puffs stay in the bank, drift along it and never pop', () => {
		const m = mistOf({ width: 60, height: 6, depth: 20, amount: 1, drift: 2 });
		let jump = 0;
		for (let k = 0; k < puffCount(m, false); k++)
			for (let t = 0; t < 40; t += 0.05) {
				const a = mistPuff(m, k, 50000 + t), b = mistPuff(m, k, 50000 + t + 0.05);
				expect(Math.abs(a.p[0])).toBeLessThanOrEqual(30);
				expect(Math.abs(a.p[2])).toBeLessThanOrEqual(10);
				if (Math.abs(b.p[0] - a.p[0]) > 5) expect(a.alpha + b.alpha).toBeLessThan(0.01); // comes in again at the other end unseen
				jump = Math.max(jump, Math.abs(a.alpha - b.alpha));
			}
		expect(jump).toBeLessThan(0.02);
		expect(puffCount(m, true)).toBeLessThan(puffCount(m, false));
	});
	it('one ray stands in the middle, many stay inside the area', () => {
		const mid = beamRay(beamOf({ rays: 1, area: 50 }), 0, 9);
		expect(Math.hypot(mid.x, mid.y)).toBe(0);
		const b = beamOf({ rays: 16, area: 10 });
		for (let k = 0; k < 16; k++) expect(Math.hypot(beamRay(b, k, 3).x, beamRay(b, k, 3).y)).toBeLessThanOrEqual(5.001);
	});
	it('a bank is a few clouds with open air between them, each with its own height', () => {
		const m = mistOf({ width: 200, height: 20, depth: 60, amount: 1, drift: 0 }), n = puffCount(m, false), clouds = cloudsOf(m);
		expect(clouds >= 3 && clouds <= 5).toBe(true);
		const at = Array.from({ length: n }, (_, k) => mistPuff(m, k, 0).p[0]).sort((a, b) => a - b);
		expect(at.filter((x, i) => i && x - at[i - 1] > 8).length).toBeGreaterThanOrEqual(clouds - 2);
	});
	it('the side towards the sun is brighter and warmer, the other cooler; without a sun both are the same', () => {
		const sun = { sky: [0.3, 0.32, 0.4], sun: { dir: [1, 0, 0], color: [1.5, 1, 0.5] } }, mid = [0.8, 0.7, 0.6];
		const lit = mistSide(sun, mid, 1, []), off = mistSide(sun, mid, -1, []);
		expect(lit[0] / mid[0]).toBeGreaterThan(1.25);
		expect(lit[0] / mid[0]).toBeLessThan(1.35);
		expect(lit[0] / lit[2]).toBeGreaterThan(mid[0] / mid[2]);
		expect(off[0]).toBeLessThan(mid[0]);
		expect(off[2] / off[0]).toBeGreaterThan(mid[2] / mid[0]);
		expect(mistSide({ ...sun, sun: null }, mid, 1, [])).toEqual(mid);
	});
	it('mist glows against the sun and is dark at night', () => {
		const sun = { sky: [0.1, 0.1, 0.1], sun: { dir: [1, 0, 0], color: [0.7, 0.5, 0.3] } };
		const against = mistLight(sun, [1, 0, 0], []), away = mistLight(sun, [-1, 0, 0], []);
		expect(against[0]).toBeGreaterThan(away[0] * 2);
		expect(against[0]).toBeGreaterThan(against[2]); // gold, not grey
		expect(Math.max(...mistLight(readAirLight(new THREE.Scene()), [1, 0, 0], []))).toBe(0);
		// a strong low sun: as bright as mist gets, and still the sun's colour
		const gold = mistLight({ sky: [0.4, 0.4, 0.5], sun: { dir: [1, 0, 0], color: [1.6, 0.72, 0.22] } }, [1, 0, 0], []);
		expect(gold[0]).toBeCloseTo(1.4, 6);
		expect(gold[1] / gold[0]).toBeCloseTo((0.72 + 0.72 * 1.6 * 1) / (0.72 + 1.6 * 1.6), 6);
	});
});

describe('the look', () => {
	let scene, root, cam, sun, now;
	const box = (x = 0) => {
		const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		o.position.set(x, 5, 0);
		root.add(o);
		return o;
	};
	const shot = (m) => [...m.geometry.getAttribute('position').array];
	beforeEach(() => {
		now = 100000;
		vi.spyOn(performance, 'now').mockImplementation(() => now);
		scene = new THREE.Scene();
		root = new THREE.Group();
		sun = new THREE.DirectionalLight('#ffc78a', 2);
		sun.position.set(10, 4, 0);
		cam = new THREE.PerspectiveCamera();
		cam.position.set(0, 6, 60);
		scene.add(root, sun, sun.target);
		scene.updateMatrixWorld(true);
		cam.updateMatrixWorld(true);
	});
	afterEach(() => {
		clearAir();
		vi.restoreAllMocks();
	});

	it('hangs beside the content, one mesh each, and the Cinematic view knows both', () => {
		noteAir('mist', 'a', box(), {});
		noteAir('beam', 'b', box(4), {});
		tickAir(root, cam);
		const all = airDebug();
		expect(all.map((m) => m.name)).toEqual(['Mist bank (visual)', 'Light beam (visual)']);
		for (const m of all) {
			expect(m.parent).toBe(scene);
			expect(fxCoverKind(m, m.material)).toBe('spray');
			expect([...shot(m), ...m.geometry.getAttribute('color').array].every(Number.isFinite)).toBe(true);
			const s = m.geometry.boundingSphere, p = m.geometry.getAttribute('position'), v = new THREE.Vector3();
			for (let i = 0; i < p.count; i++) expect(v.fromBufferAttribute(p, i).distanceTo(s.center)).toBeLessThanOrEqual(s.radius + 1e-3); // never culled while in view
		}
	});
	it('metres, not the size of the object that carries it', () => {
		const o = box();
		noteAir('mist', 'a', o, {});
		tickAir(root, cam);
		const before = airDebug()[0].matrix.toArray();
		o.scale.setScalar(20);
		tickAir(root, cam);
		airDebug()[0].matrix.toArray().forEach((v, i) => expect(v).toBeCloseTo(before[i], 6));
	});
	it('a sunbeam runs away from the sun however its object is turned; without a sun there is none', () => {
		const o = box();
		o.rotation.set(0.7, 1.1, 0.3);
		noteAir('beam', 'a', o, { rays: 1, length: 10 });
		const way = () => {
			const m = airDebug()[0], p = m.geometry.getAttribute('position'), v = new THREE.Vector3(), w = new THREE.Vector3();
			const mid = (i) => v.fromBufferAttribute(p, i).add(w.fromBufferAttribute(p, i + 1)).multiplyScalar(0.5).clone().applyMatrix4(m.matrixWorld);
			return mid(p.count - 2).sub(mid(0)).normalize();
		};
		tickAir(root, cam);
		expect(way().dot(new THREE.Vector3(10, 4, 0).normalize())).toBeCloseTo(-1, 3);
		sun.removeFromParent();
		now += 600; // the light is read twice a second
		noteAir('beam', 'a', o, { rays: 1, length: 10 });
		tickAir(root, cam);
		expect(airDebug()[0].visible).toBe(false);
		noteAir('beam', 'a', o, { rays: 1, length: 10, from: 'object' });
		tickAir(root, cam);
		expect(airDebug()[0].visible).toBe(true);
		expect(way().dot(new THREE.Vector3(0, -1, 0).applyQuaternion(o.quaternion))).toBeCloseTo(1, 3);
	});
	it('goes with its node, its object and a hidden group, and leaves nothing behind', () => {
		const o = box(), group = new THREE.Group();
		root.add(group);
		group.add(o);
		let gone = 0;
		const show = () => {
			noteAir('mist', 'a', o, {});
			tickAir(root, cam);
			const m = airDebug()[0];
			m?.geometry.addEventListener('dispose', () => gone++);
			m?.material.addEventListener('dispose', () => gone++);
			return airDebug().length;
		};
		expect(show()).toBe(1);
		group.visible = false;
		expect(show()).toBe(0);
		group.visible = true;
		expect(show()).toBe(1);
		now += 600; // one slow frame is not a deleted node
		tickAir(root, cam);
		expect(airDebug().length).toBe(1);
		for (let i = 0; i < 4; i++) tickAir(root, cam); // no note for frames: it was
		expect(airDebug().length).toBe(0);
		expect(show()).toBe(1);
		group.removeFromParent();
		tickAir(root, cam);
		expect(airDebug().length).toBe(0);
		expect(gone).toBe(6);
		expect(scene.children.some((c) => /visual/.test(c.name))).toBe(false);
	});
	it('draws the nearest only', () => {
		for (let i = 0; i < MAX_AIR + 5; i++) noteAir('mist', 'k' + i, box(i * 100), {});
		tickAir(root, cam);
		const x = airDebug().map((m) => m.matrix.elements[12]);
		expect(x.length).toBe(MAX_AIR);
		expect(Math.max(...x)).toBe((MAX_AIR - 1) * 100);
	});
});
