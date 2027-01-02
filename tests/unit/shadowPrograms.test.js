// @ts-nocheck: plain fixtures; the code under test is typed
// prepare-at-once: the shadow pass's own programs are made with the new set of lights too.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { shadowCasters, warmShadows } from '../../src/lib/render/shadowPrograms.js';
import { prepareSet } from '../../src/lib/render/lightArrival.js';
import { warmPrograms } from '../../src/lib/render/warm.js';

const camera = new THREE.PerspectiveCamera();
function world() {
	const scene = new THREE.Scene();
	scene.fog = new THREE.FogExp2(0xffffff, 0.1);
	const light = new THREE.PointLight();
	const map = new THREE.Texture();
	const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide }));
	const hair = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	hair.customDistanceMaterial = new THREE.MeshDistanceMaterial();
	hair.customDepthMaterial = new THREE.MeshDepthMaterial();
	const none = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	plain.castShadow = hair.castShadow = true;
	plain.name = 'plain';
	hair.name = 'hair';
	hair.add(none);
	scene.add(light, plain, hair);
	return { scene, light, plain, hair, map };
}
const list = (c) => {
	const out = [];
	c.object.traverse((o) => out.push(o));
	return out;
};

describe('what the shadow pass draws', () => {
	it('no light with a shadow: nothing; a point light: the distance kind; a spot light: the depth kind', () => {
		const w = world();
		expect(shadowCasters(w.scene)).toBe(null);
		w.light.castShadow = true;
		let parts = list(shadowCasters(w.scene));
		expect(parts.map((o) => o.name)).toEqual(['plain', 'hair']);
		expect(parts[0].material).toMatchObject({ isMeshDistanceMaterial: true, map: w.map, alphaTest: 0.4, side: THREE.DoubleSide });
		expect(parts[1].material).toBe(w.hair.customDistanceMaterial);
		expect(parts[1].material.side).toBe(THREE.BackSide);
		expect(parts[0].isMesh && parts[0].geometry === w.plain.geometry).toBe(true);
		expect(w.plain.material.isMeshStandardMaterial).toBe(true); // the scene's own are untouched
		expect(w.hair.children.length).toBe(1);
		w.scene.add(Object.assign(new THREE.SpotLight(), { castShadow: true }));
		parts = list(shadowCasters(w.scene));
		expect(parts.map((o) => o.material.type)).toEqual(['MeshDepthMaterial', 'MeshDistanceMaterial', 'MeshDepthMaterial', 'MeshDistanceMaterial']);
	});
	it('the sides are three\'s own', () => {
		const src = readFileSync('node_modules/three/src/renderers/webgl/WebGLShadowMap.js', 'utf8');
		expect(src).toContain('const shadowSide = { [ FrontSide ]: BackSide, [ BackSide ]: FrontSide, [ DoubleSide ]: DoubleSide };');
	});
	it('stand-ins stay while the pictures have their set and go with the next; a head\'s own material never', () => {
		const w = world();
		w.light.castShadow = true;
		const gone = [];
		const take = (name) => {
			const c = shadowCasters(w.scene);
			for (const o of list(c)) o.material.addEventListener('dispose', () => gone.push(name + ' ' + o.name));
			return c;
		};
		const [a, b] = [take('a'), take('b')];
		a.hold();
		expect(gone).toEqual([]);
		b.hold();
		expect(gone).toEqual(['a plain']);
	});
});

describe('Normal view: a shadow that is switched on', () => {
	it('its programs are made with the change in, for a shadow map, without fog; then the lights are counted once', async () => {
		const w = world();
		const log = [];
		let target = 'main';
		const renderer = {
			isWebGLRenderer: true,
			shadowMap: { enabled: true },
			extensions: { get: () => null },
			getContext: () => ({ isContextLost: () => false }),
			getRenderTarget: () => target,
			setRenderTarget: (t) => (target = t),
			properties: { get: () => ({}) },
			compile: (o, cam, s) => log.push([o.name || o.type, o.material?.type ?? '', w.light.castShadow, s.fog ? 'fog' : 'bare', target?.isWebGLRenderTarget ? 'map' : target])
		};
		const change = { open: (on) => (w.light.castShadow = on), here: () => true, taken: () => true, end() {} };
		const run = prepareSet([change], { scene: () => w.scene, camera: () => camera, renderer: () => renderer, mode: () => 'off', noHold: () => false, warm: async () => ({ warmPrograms }) });
		setTimeout(() => w.scene.onBeforeRender(renderer, w.scene, camera, 'main'), 5); // a picture says what it is drawn into
		const res = await run;
		expect(res).toMatchObject({ how: 'normal', ready: true });
		const shadow = log.filter((l) => l[4] === 'map');
		expect(shadow).toEqual([
			['plain', 'MeshDistanceMaterial', true, 'bare', 'map'],
			['hair', 'MeshDistanceMaterial', true, 'bare', 'map']
		]);
		expect(log.filter((l) => l[1] === 'MeshStandardMaterial').every((l) => l[2] === true && l[3] === 'fog' && l[4] === 'main')).toBe(true);
		expect(log.at(-1)).toEqual(['Object3D', '', true, 'fog', 'main']); // the count, after the set is in
		expect(target).toBe('main');
	});
});

describe('a new coat of fur, not in the scene yet', () => {
	it('its own shadow programs are made for a shadow map, nobody else\'s, and none without such a light', async () => {
		const w = world();
		const asked = [];
		const warm = async (renderer, object, camera, scene, o) => object.traverse((x) => asked.push([x.name, x.material, scene.fog, o.target.isWebGLRenderTarget]));
		const coat = new THREE.Group();
		const hairs = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		Object.assign(hairs, { name: 'coat', castShadow: true, customDepthMaterial: new THREE.MeshDepthMaterial(), customDistanceMaterial: new THREE.MeshDistanceMaterial() });
		coat.children = [hairs];
		await warmShadows(warm, { shadowMap: { enabled: true } }, coat, camera, w.scene, 100);
		expect(asked).toEqual([]);
		w.scene.add(Object.assign(new THREE.DirectionalLight(), { castShadow: true }));
		await warmShadows(warm, { shadowMap: { enabled: false } }, coat, camera, w.scene, 100);
		expect(asked).toEqual([]);
		await warmShadows(warm, { shadowMap: { enabled: true } }, coat, camera, w.scene, 100);
		expect(asked).toEqual([['coat', hairs.customDepthMaterial, null, true]]);
	});
});
