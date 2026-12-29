// @ts-nocheck
// The first time something gets wet its program is made on a material of its own, and it stays dry until that is ready: linked in the picture, skin under hair stood still for a second.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { globalScene, globalRenderer, globalCamera, objectsGroup } from '../../src/stores/sceneStore';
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
});
