// @ts-nocheck: plain fixtures
// A copy of a furry object (duplicate, paste, a kit placed twice) must not carry the first one's coat along: it grows its own, once.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
vi.mock('$lib/geometries.svelte', () => ({}));
import { scanHair } from '../../src/lib/hair/hairRuntime.js';
import * as furRuntime from '../../src/lib/fur/furRuntime.js';
import { FUR_LEVELS } from '../../src/lib/fur/furCore.js';
import { isContentRoot } from '../../src/lib/cleanView.js';
import { REDUCED_LAYER } from '../../src/lib/overloadGuard.js';
import { growShared } from '../../src/lib/fur/furGrow.js';
import { fine } from '../../src/lib/render/view.js';
import { globalScene, globalRenderer } from '../../src/stores/sceneStore';

const PARTS = ['fur-coat', 'fur-shells'];
const coats = (o) => {
	const out = [];
	o.traverse((c) => PARTS.includes(c.name) && out.push(c));
	return out;
};
let scene, root;
let frame = () => {}; // the page's next frame
let clock = 0; // each look a second after the one before: growing rests in between
const scan = (times = 5) => {
	for (let i = 0; i < times; i++) {
		clock += 10000;
		scene.updateMatrixWorld(true);
		scanHair(root);
	}
};
const animal = () => {
	const holder = new THREE.Group();
	holder.userData.fur = { length: 0.05 };
	holder.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 8), new THREE.MeshStandardMaterial()));
	return holder;
};
beforeEach(async () => {
	vi.stubGlobal('requestAnimationFrame', (f) => ((frame = f), 0));
	const real = performance.now.bind(performance);
	vi.spyOn(performance, 'now').mockImplementation(() => real() + clock);
	scene = new THREE.Scene();
	root = new THREE.Group();
	scene.add(root);
	globalScene.set(scene);
	furRuntime.forceFurLevel('mid');
	root.add(animal());
	scan(1);
	await vi.waitFor(() => (scan(1), expect(coats(scene).length).toBe(2)));
});
afterEach(() => {
	scanHair(null);
	furRuntime.forceFurLevel(null);
	globalScene.set(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** a stand-in for the browser's workers; the crew keeps them from one test to the next */
const work = { jobs: 0, busy: 0, most: 0, fails: false };
class Grower {
	constructor() {
		queueMicrotask(() => this.onmessage({ data: { up: true } }));
	}
	postMessage({ job }) {
		work.jobs++;
		work.most = Math.max(work.most, ++work.busy);
		setTimeout(() => (work.busy--, this.onmessage({ data: work.fails ? { error: 'too much' } : { grown: growShared(job) } })), work.fails ? 1 : 30);
	}
	terminate() {}
}
describe('a furry object and its copies', () => {
	it('a cloth keeps the painted coat: the coat would stand where the cloth hung at first', () => {
		const mesh = root.children[0].children[0];
		mesh.userData.cloth = { stiff: 0.5 };
		scan();
		expect(coats(scene)).toEqual([]);
		delete mesh.userData.cloth;
		scan();
		expect(coats(scene).length).toBe(2);
	});
	it('the coat is no part of the object, so nothing that copies or saves it takes it', () => {
		expect(coats(root)).toEqual([]);
		expect(coats(root.children[0].clone(true))).toEqual([]);
		expect(JSON.stringify(root.toJSON())).not.toMatch(/fur-(coat|shells)/);
		for (const m of coats(scene)) expect(isContentRoot(m, new Set())).toBe(true); // a clean picture shows it
	});
	it('each copy, and a copy of a copy, grows its own coat once', () => {
		const second = root.children[0].clone(true);
		second.position.x = 3;
		root.add(second);
		const third = second.clone(true);
		third.position.x = 6;
		root.add(third);
		scan(12);
		expect(coats(scene).length).toBe(3 * PARTS.length);
		expect(new Set(furRuntime.furDebug().coats.map((c) => c.uuid)).size).toBe(3);
		root.remove(second);
		scan(12);
		expect(coats(scene).length).toBe(2 * PARTS.length);
		expect(coats(root)).toEqual([]);
	});
	it('many animals stay inside the level: the rest are painted', () => {
		for (let i = 0; i < 12; i++) root.add(root.children[0].clone(true));
		scan(40);
		const all = furRuntime.furDebug().coats;
		expect(all.length).toBe(8); // as many as were timed, none thinner than one alone
		expect(new Set(all.map((c) => c.strands)).size).toBe(1);
		expect(all[0].strands).toBeGreaterThan(FUR_LEVELS.mid.strands * 0.6);
		expect(coats(scene).length).toBe(FUR_LEVELS.mid.coats * PARTS.length);
	});
	it('many grounds of grass share what four would have', () => {
		root.clear();
		scan(1);
		const blades = (n) => {
			while (root.children.length < n) {
				const m = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 4, 4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
				m.userData.fur = { kind: 'grass', length: 0.3 };
				m.position.x = root.children.length * 70;
				root.add(m);
			}
			scan(30);
			const all = furRuntime.furDebug().coats;
			expect(all.length).toBe(n);
			return all.reduce((sum, c) => sum + c.strands, 0);
		};
		const four = blades(4);
		expect(four).toBeGreaterThan(FUR_LEVELS.mid.blades * 3);
		expect(blades(8)).toBeLessThan(four * 1.05);
	});
	it('one that came from beyond all numbers stands where it stands again', () => {
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		camera.position.z = 4;
		camera.updateMatrixWorld(true);
		const renderer = { getRenderTarget: () => ({ height: 800, samples: 4 }) };
		const m = coats(scene)[0];
		for (const x of [0, 1e307, 0, 0]) {
			root.children[0].position.x = x;
			scene.updateMatrixWorld(true);
			clock += 16;
			m.onBeforeRender(renderer, scene, camera);
		}
		expect(furRuntime.furDebug().coats[0].push.every(Number.isFinite)).toBe(true);
	});
	it('kit copies hidden only while they are drawn in one call keep their coats; a hidden animal has none', () => {
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		camera.position.z = 4;
		camera.updateMatrixWorld(true);
		const renderer = { getRenderTarget: () => ({ height: 800, samples: 4 }) };
		const mesh = root.children[0].children[0];
		const drawn = () => {
			const m = coats(scene)[0];
			clock += 16;
			m.onBeforeRender(renderer, scene, camera);
			return m.geometry.instanceCount;
		};
		scan(1);
		mesh.visible = false; // inside the render call
		expect(drawn()).toBeGreaterThan(0);
		scan(1); // still hidden between frames: the person hid it
		expect(drawn()).toBe(0);
		mesh.visible = true;
		scan(1);
		expect(drawn()).toBeGreaterThan(0);
		const mask = mesh.layers.mask; // broken: its pieces are drawn, the whole one has an empty mask inside the render call
		mesh.layers.mask = 0;
		expect(drawn()).toBe(0);
		mesh.layers.mask = mask; // whole again
		expect(drawn()).toBeGreaterThan(0);
		mesh.layers.set(REDUCED_LAYER); // set aside, the scene is too full
		scan(1);
		expect(drawn()).toBe(0);
	});
	it('the picture takes more samples while a coat is in view, and a blink or a glance away does not switch it', () => {
		const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
		const renderer = { getRenderTarget: () => ({ height: 800, samples: 4 }) };
		const run = (ms, z, visible = true) => {
			camera.position.z = z; // it looks along -z: from -4 the animal is behind it
			camera.updateMatrixWorld(true);
			for (let t = 0; t < ms; t += 100) {
				clock += 100;
				if (visible) for (const m of coats(scene)) m.onBeforeRender(renderer, scene, camera);
				frame(performance.now());
			}
			return fine.samples;
		};
		expect(run(500, 4)).toBe(4);
		expect(run(1000, 4, false)).toBe(4);
		expect(run(500, 4)).toBe(4);
		globalRenderer.set({ info: { render: { frame: 7 } } }); // an idle view draws nothing for a while
		expect(run(5000, 4, false)).toBe(4);
		globalRenderer.set(null);
		expect(run(3000, -4)).toBe(0);
		expect(run(300, 4)).toBe(4);
	});
	it('copies drawn as one mesh grow none', () => {
		const src = root.children[0].children[0];
		root.children[0].add(new THREE.InstancedMesh(src.geometry, src.material, 5));
		scan(12);
		expect(coats(scene).length).toBe(PARTS.length);
	});
	it('an animal made of parts is one coat: one length, its hairs shared by how much skin each part has', async () => {
		const herd = new THREE.Group();
		herd.userData.fur = { length: 0.1 };
		const part = (r, x) => new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshStandardMaterial()).translateX(x);
		herd.add(part(1, 0), part(0.5, 1.5), part(0.5, -1.5), part(0.05, 2));
		root.clear();
		root.add(herd);
		scan(8);
		const made = furRuntime.furDebug().coats.filter((c) => c.strands);
		expect(made.length).toBe(3); // not the eye
		const [body, leg] = [made[0], made[1]];
		expect(body.strands / leg.strands).toBeGreaterThan(3.5);
		expect(body.strands / leg.strands).toBeLessThan(4.5);
		expect(made.reduce((n, c) => n + c.strands, 0)).toBeLessThanOrEqual(FUR_LEVELS.mid.strands);
		expect(body.reach).toBeCloseTo(0.4, 1); // a tenth of the four metres it is long
		expect(leg.reach).toBeCloseTo(body.reach, 6);
	});
	it('fur switched off and on all the time, or a mesh that keeps changing, does not grow every time', () => {
		const holder = root.children[0];
		const mesh = holder.children[0];
		let grew = 0;
		let seen = coats(scene)[0];
		scan(1);
		for (let i = 0; i < 40; i++) {
			if (i % 2) mesh.geometry = mesh.geometry.clone();
			holder.userData.fur = i % 4 === 1 ? null : { length: 0.05 };
			clock += 10;
			scene.updateMatrixWorld(true);
			scanHair(root);
			const now = coats(scene)[0];
			if (now && now !== seen) grew++;
			seen = now ?? seen;
		}
		expect(grew).toBeLessThan(6);
		holder.userData.fur = { length: 0.05 };
		scan(3);
		expect(coats(scene).length).toBe(PARTS.length); // and it has its coat in the end
	});
	it('a heavy model has hairs without an undercoat; one without a material has none', () => {
		const heavy = animal();
		heavy.children[0].geometry = new THREE.SphereGeometry(0.5, 700, 400);
		const broken = animal();
		broken.children[0].material = [undefined];
		root.clear();
		root.add(heavy, broken);
		scan(6);
		expect(coats(scene).length).toBe(0); // no workers here: a mesh this size would stop the page
	});
	it('with workers it has hairs, and a setting that keeps changing is grown a few times, not every time', async () => {
		Object.assign(work, { jobs: 0, most: 0, fails: false });
		vi.stubGlobal('Worker', Grower);
		const heavy = animal();
		heavy.children[0].geometry = new THREE.SphereGeometry(0.5, 700, 400);
		root.clear();
		root.add(heavy);
		await vi.waitFor(() => (scan(1), expect(coats(scene).map((c) => c.name)).toEqual(['fur-coat'])), 5000);
		const was = work.jobs;
		for (let i = 0; i < 40; i++) {
			heavy.userData.fur = { length: 0.05, density: 0.3 + i / 100 };
			clock += 20;
			scene.updateMatrixWorld(true);
			scanHair(root);
			await new Promise((r) => setTimeout(r, 2));
		}
		expect(work.jobs - was).toBeLessThan(6);
		expect(work.most).toBeLessThanOrEqual(2);
		await vi.waitFor(() => (scan(1), expect(work.busy).toBe(0)), 5000);
	});
	it('a shape changed in place is grown again for the next animal that has it', async () => {
		Object.assign(work, { jobs: 0, fails: false });
		vi.stubGlobal('Worker', Grower);
		const [one, twin] = [animal(), animal()];
		const g = (twin.children[0].geometry = one.children[0].geometry);
		root.clear();
		root.add(one);
		await vi.waitFor(() => (scan(1), expect(coats(scene).length).toBe(2)), 5000);
		g.setAttribute('position', new THREE.BufferAttribute(g.attributes.position.array.map((x) => x * 1.5), 3));
		root.add(twin);
		await vi.waitFor(() => (scan(1), expect(coats(scene).length).toBe(4)), 5000);
		expect(work.jobs).toBeGreaterThan(1);
	});
	it('what a worker could not grow stays without a coat: the page does not try the same', async () => {
		Object.assign(work, { jobs: 0, fails: true });
		vi.stubGlobal('Worker', Grower);
		const [one, twin] = [animal(), animal()];
		twin.children[0].geometry = one.children[0].geometry;
		root.clear();
		root.add(one, twin);
		for (let i = 0; i < 10; i++) scan(1), await new Promise((r) => setTimeout(r, 10));
		expect([work.jobs, coats(scene).length]).toEqual([1, 0]);
	});
	it('the undercoat gives back what it borrows from the mesh before it goes', () => {
		const g = root.children[0].children[0].geometry;
		const under = coats(scene).find((c) => c.name === 'fur-shells').geometry;
		expect(under.attributes.position).toBe(g.attributes.position);
		let left = null;
		under.addEventListener('dispose', () => (left = [under.index, under.attributes.position]));
		root.children[0].userData.fur = null;
		scan(1);
		expect(left).toEqual([null, undefined]);
	});
	it('an animal inside an animal does not give the outer one furry eyes', () => {
		const outer = new THREE.Group();
		outer.userData.fur = {};
		const inner = animal();
		const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), new THREE.MeshStandardMaterial());
		outer.add(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial()), inner, eye);
		root.clear();
		root.add(outer);
		scan(6);
		expect(furRuntime.furDebug().coats.map((c) => c.uuid)).not.toContain(eye.uuid);
		expect(furRuntime.furDebug().coats.length).toBe(2);
	});
});
