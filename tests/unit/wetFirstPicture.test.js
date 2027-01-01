// @ts-nocheck
// The first time something gets wet its program is made on a material of its own, and it stays dry until that is ready: linked in the picture, skin under hair stood still for a second.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalRenderer, globalCamera, objectsGroup } from '../../src/stores/sceneStore';
import { environment, setShadowTierOverride } from '../../src/lib/environment';
import { picture } from '../../src/lib/render/view.js';
import { holdLoad, releaseLoad } from '../../src/lib/play/loadHold.js';
import { tick, stop, wetDebug } from '../../src/lib/weather/wetRuntime.js';

const HOOK = (s) => void (s.fragmentShader += '//mine');
let now, renderer, group, mesh, own, asked, ready;
const settle = () => new Promise((r) => setImmediate(r));
const wetNow = () => 'TP_WET' in (mesh.material.defines ?? {});
const scan = (ms = 600) => {
	now += ms;
	tick(group);
};
beforeEach(() => {
	now = 100000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	asked = [];
	renderer = {
		isWebGLRenderer: true,
		capabilities: { maxTextures: 16 },
		getRenderTarget: () => null,
		setRenderTarget() {},
		xr: {},
		shadowMap: {},
		getClearColor: (c) => c,
		getClearAlpha: () => 1,
		setClearColor() {},
		clear() {},
		render() {},
		compileAsync(subject) {
			subject.traverse((o) => asked.push({ o, material: o.material }));
			return new Promise((r, no) => (ready = { ok: r, no }));
		}
	};
	const scene = new THREE.Scene();
	group = new THREE.Group();
	own = new THREE.MeshStandardMaterial();
	own.onBeforeCompile = HOOK;
	own.customProgramCacheKey = () => 'mine';
	mesh = new THREE.Mesh(new THREE.BoxGeometry(), own);
	mesh.userData.wet = { amount: 1 };
	group.add(mesh);
	scene.add(group);
	globalScene.set(scene);
	globalCamera.set(new THREE.PerspectiveCamera());
	objectsGroup.set(group);
	globalRenderer.set(renderer);
});
afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.restoreAllMocks();
	for (const s of [globalScene, globalRenderer, globalCamera, objectsGroup]) s.set(null);
});

describe('where the picture is drawn', () => {
	// a program for the screen and one for the buffer of the scene's look are two programs: made for the wrong one, the right one is made in a picture (0.6 s each)
	const into = () => {
		const seen = [];
		let target = null;
		renderer.getRenderTarget = () => target;
		renderer.setRenderTarget = (t) => void (target = t);
		const make = renderer.compileAsync;
		renderer.compileAsync = (subject) => (seen.push(target), make(subject));
		return seen;
	};
	afterEach(() => (picture.into = null));
	it('a thing that was never drawn gets its wet program for the buffer the view draws into', () => {
		const seen = into();
		picture.into = 'buffer';
		scan();
		expect(seen.length).toBe(1);
		expect(seen[0]).not.toBe(null);
		expect(renderer.getRenderTarget()).toBe(null);
	});
	it('and for the screen when the view draws straight to it, whatever it was last made for', () => {
		const seen = into();
		picture.into = 'screen';
		renderer.properties = { get: () => ({ outputColorSpace: THREE.ColorManagement.workingColorSpace }) };
		scan();
		expect(seen).toEqual([null]);
	});
});

describe('the first wetting', () => {
	it('stays dry until the program is ready, then asks for the very same one', async () => {
		scan();
		expect(asked.length).toBe(1);
		expect(mesh.material).toBe(own);
		expect(wetNow()).toBe(false);
		scan();
		expect(asked.length).toBe(1); // once
		expect(wetNow()).toBe(false);
		ready.ok();
		await settle();
		scan(20);
		expect(wetNow()).toBe(true);
		const [twin, live] = [asked[0].material, mesh.material];
		expect(twin).not.toBe(live);
		expect(twin.defines).toEqual(live.defines);
		expect(twin.customProgramCacheKey()).toBe(live.customProgramCacheKey());
		const code = (m) => {
			const s = { uniforms: {}, vertexShader: 'v #include <begin_vertex>', fragmentShader: 'f' };
			m.onBeforeCompile(s, renderer);
			return [s.vertexShader, s.fragmentShader, Object.keys(s.uniforms)];
		};
		expect(code(twin)).toEqual(code(live));
	});
	it('does not wait for ever, nor for a program that fails', async () => {
		scan();
		vi.advanceTimersByTime(4100);
		scan(20);
		expect(wetNow()).toBe(true);
		stop();
		now += 1000;
		scan();
		expect(asked.length).toBe(2); // dry in between: its programs are gone
		expect(wetNow()).toBe(false);
		ready.no(new Error('no'));
		await settle();
		scan(20);
		expect(wetNow()).toBe(true);
	});
	it('a renderer that cannot make one beforehand is wet at once', () => {
		delete renderer.compileAsync;
		scan();
		expect(wetNow()).toBe(true);
		expect(wetDebug().own).toBe(1);
	});
	it('what is wet already stays wet while it gets another program', async () => {
		scan();
		ready.ok();
		await settle();
		scan(20);
		const other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		other.userData.wet = { amount: 1 };
		group.add(other);
		scan();
		expect(asked.length).toBe(2);
		expect(asked[1].o).toBe(other);
		expect(wetNow()).toBe(true);
		expect('TP_WET' in (other.material.defines ?? {})).toBe(false);
	});

	describe('in the rain', () => {
		const isWet = (o) => 'TP_WET' in (o.material.defines ?? {});
		const add = (material, make = (g, m) => new THREE.Mesh(g, m)) => {
			const o = make(new THREE.BoxGeometry(), material);
			group.add(o);
			return o;
		};
		let before;
		beforeEach(() => {
			before = get(environment);
			group.clear();
			environment.update((e) => ({ ...e, rain: { level: 1, soak: 0, fall: false } }));
		});
		afterEach(() => {
			setShadowTierOverride(null);
			environment.set(before);
		});

		it('makes one program for all the meshes that share it, and they all wait for it', async () => {
			const shared = Array.from({ length: 20 }, () => new THREE.MeshStandardMaterial());
			const many = Array.from({ length: 1000 }, (_, i) => add(shared[i % 20]));
			const clone = vi.spyOn(THREE.Material.prototype, 'clone');
			scan();
			expect(asked.length).toBe(20);
			const instanced = add(shared[0], (g, m) => new THREE.InstancedMesh(g, m, 2));
			const late = add(shared[1]);
			scan();
			expect(asked.slice(20).map((a) => a.o)).toEqual([instanced]); // another program of the same material; the late one waits for the first
			expect(clone.mock.calls.length).toBe(21);
			expect([...many, late].some(isWet)).toBe(false);
		});
		it('the first wet comes in softly once every program is made, later ones do not dry it again', async () => {
			add(new THREE.MeshStandardMaterial());
			scan();
			scan();
			expect(wetDebug().film).toBe(0);
			ready.ok();
			await settle();
			scan(16);
			scan(500);
			expect(wetDebug().film).toBeGreaterThan(0.4);
			expect(wetDebug().film).toBeLessThan(0.6);
			scan(600);
			expect(wetDebug().film).toBe(1);
			add(new THREE.MeshStandardMaterial({ map: new THREE.Texture() }), (g, m) => new THREE.InstancedMesh(g, m, 2));
			scan();
			scan();
			expect(wetDebug().film).toBe(1);
		});
		it('rain set just now is there at once, as asked', async () => {
			environment.update((e) => ({ ...e, rain: { level: 1, soak: 0, fall: false, at: Date.now() } }));
			add(new THREE.MeshStandardMaterial());
			scan();
			scan();
			expect(wetDebug().film).toBe(1);
		});
		it('behind the loading screen of a play link there is no soft start', async () => {
			vi.stubGlobal('requestAnimationFrame', () => 0);
			holdLoad();
			add(new THREE.MeshStandardMaterial());
			scan();
			scan();
			expect(wetDebug().film).toBe(1);
			releaseLoad();
			vi.unstubAllGlobals();
		});
		it('makes nothing for what is hidden, and that does not wet what waits', async () => {
			const m = new THREE.MeshStandardMaterial();
			const seen = add(m);
			const menu = new THREE.Group();
			menu.visible = false;
			const [same, other] = [new THREE.InstancedMesh(new THREE.BoxGeometry(), m, 2), new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())];
			menu.add(same, other);
			group.add(menu);
			scan();
			expect(asked.map((a) => a.o)).toEqual([seen]);
			expect(isWet(seen)).toBe(false);
			ready.ok();
			await settle();
			scan(20);
			expect(isWet(seen)).toBe(true);
			menu.visible = true;
			scan();
			expect(asked.length).toBe(1);
			expect(isWet(other)).toBe(true);
		});
		it('a batch that is only shown inside a picture is drawn all the same', () => {
			const [used, idle] = [3, 0].map((count) => {
				const o = add(new THREE.MeshStandardMaterial(), (g, m) => new THREE.InstancedMesh(g, m, 8));
				Object.assign(o, { visible: false, count });
				o.userData.local = true;
				return o;
			});
			scan();
			expect(asked.map((a) => a.o)).toEqual([used]);
			expect([used, idle].map(isWet)).toEqual([false, true]);
		});
		it('what is wet stays wet when the shadow tier changes', async () => {
			setShadowTierOverride('pc');
			const seen = add(new THREE.MeshStandardMaterial());
			const hidden = add(new THREE.MeshStandardMaterial());
			hidden.visible = false;
			scan();
			ready.ok();
			await settle();
			scan(20);
			hidden.visible = true;
			scan();
			expect([seen, hidden].map(isWet)).toEqual([true, true]);
			setShadowTierOverride('phone');
			scan();
			expect(wetDebug().low).toBe(true);
			expect([seen, hidden].map(isWet)).toEqual([true, true]);
			expect(asked.length).toBe(1);
		});
	});
});
