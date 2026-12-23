// @ts-nocheck
// The puddles' mirror (weather/wetMirror.js): which ground it lies on, and that its lookup finds what the eye would see there.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { texturesOf, groundFor, groundLevels, mirrorCamera, setMirrorGround, tickMirror, stopMirror, mirrorDebug } from '../../src/lib/weather/wetMirror.js';
import { wetDefines } from '../../src/lib/weather/wetShader.js';

const mesh = (size, at, rot = [0, 0, 0]) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(...size));
	m.position.set(...at);
	m.rotation.set(...rot);
	m.updateMatrixWorld(true);
	return m;
};

describe('groundFor', () => {
	it('takes the street, not a huge plane far under it, and nothing above the eye', () => {
		const street = { y: 0, area: 300 };
		expect(groundFor([{ y: -100, area: 1e7 }, street, { y: 4, area: 500 }], 1.6)).toBe(street);
		expect(groundFor([{ y: 4, area: 500 }], 1.6)).toBe(null);
	});
});
describe('groundLevels', () => {
	it('takes the level the most area lies on, not the tallest thing', () => {
		const l = groundLevels([mesh([4, 6, 4], [0, 3, 0]), mesh([20, 0.2, 10], [0, -0.1, 0]), mesh([20, 0.16, 2], [0, 0.08, -6])]);
		expect(l.map((x) => +x.y.toFixed(3))).toEqual([0, 0.16, 6]);
		expect(l[0].area).toBeCloseTo(200);
	});
	it('a slope is no mirror', () => {
		expect(groundLevels([mesh([10, 0.1, 10], [0, 0, 0], [0.4, 0, 0])])).toEqual([]);
	});
	it('counts the tiles of an instanced floor', () => {
		const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 1), undefined, 30);
		for (let i = 0; i < 30; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i, 0.5, 0));
		m.updateMatrixWorld(true);
		const l = groundLevels([m]);
		expect(l[0].y).toBeCloseTo(0.55);
		expect(l[0].area).toBeCloseTo(30);
	});
	it('a broken transform is left out', () => {
		const m = mesh([10, 1, 10], [0, 0, 0]);
		m.matrixWorld.elements[13] = Infinity;
		expect(groundLevels([m])).toEqual([]);
	});
});

describe('mirrorCamera', () => {
	for (const [name, offset] of [['a plain view', null], ['one tile of a photo', [1600, 900, 800, 0, 800, 450]]])
		it(`finds a thing where the eye sees its reflection: ${name}`, () => {
			const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
			if (offset) cam.setViewOffset(...offset);
			cam.position.set(1, 2.2, 6);
			cam.lookAt(0.4, 0.6, -2);
			cam.rotateZ(0.1);
			cam.updateMatrixWorld(true);
			const y = 0.3;
			const out = new Float32Array(24);
			const into = new THREE.PerspectiveCamera();
			mirrorCamera(into, cam, y, out);
			const thing = new THREE.Vector3(0.9, 2.1, -3);
			// where the ray from the eye to the mirrored thing meets the ground
			const below = new THREE.Vector3(thing.x, 2 * y - thing.y, thing.z);
			const t = (cam.position.y - y) / (cam.position.y - below.y);
			const ground = cam.position.clone().lerp(below, t);
			const at = new THREE.Vector4(ground.x, ground.y, ground.z, 1).applyMatrix4(new THREE.Matrix4().fromArray(out, 0));
			const drawn = thing.clone().project(into);
			expect(at.x / at.w).toBeCloseTo(drawn.x * 0.5 + 0.5, 4);
			expect(at.y / at.w).toBeCloseTo(drawn.y * 0.5 + 0.5, 4);
			expect(drawn.z).toBeGreaterThan(-1);
			// under the ground is cut away
			expect(new THREE.Vector3(0.9, y - 0.2, -3).project(into).z).toBeLessThan(-1);
			expect([...out.slice(16, 21)].map((v) => +v.toFixed(3))).toEqual([1, 2.2, 6, 1, 0.3]);
		});
});

it('only the computer look carries the mirror', () => {
	expect(wetDefines(true, true)).not.toHaveProperty('TP_WET_MIRROR');
	expect(wetDefines(false, true)).toHaveProperty('TP_WET_MIRROR');
	expect(wetDefines(false, false)).not.toHaveProperty('TP_WET_MIRROR');
});

describe('the second drawing', () => {
	const setup = (render = () => {}) => {
		const scene = new THREE.Scene();
		const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 100);
		cam.position.set(0, 2, 5);
		cam.lookAt(0, 0, 0);
		cam.updateMatrixWorld(true);
		const colour = new THREE.Color('#102030');
		const state = { colour, alpha: 1, target: null, at: [] };
		const renderer = {
			isWebGLRenderer: true,
			xr: { enabled: true, isPresenting: false },
			shadowMap: { autoUpdate: true },
			state: { buffers: { depth: { setMask() {} } } },
			getRenderTarget: () => state.target,
			setRenderTarget: (t) => (state.target = t),
			getActiveCubeFace: () => 0,
			getActiveMipmapLevel: () => 0,
			getDrawingBufferSize: (v) => v.set(1600, 1000),
			getClearColor: (c) => c.copy(state.colour),
			getClearAlpha: () => state.alpha,
			setClearColor: (c, a) => (state.colour.set(c), (state.alpha = a)),
			clear() {},
			render: (...x) => (state.at.push(['#' + state.colour.getHexString(), state.alpha]), render(...x))
		};
		setMirrorGround([mesh([20, 0.2, 20], [0, -0.1, 0])]);
		tickMirror(renderer, scene, true);
		const go = (c = cam) => scene.getObjectByName('rain-mirror').onBeforeRender(renderer, scene, c);
		return { scene, cam, renderer, state, go };
	};
	it('draws once for a camera and frame, and leaves the renderer as it was', () => {
		const { go, renderer, state } = setup();
		go();
		go();
		expect(state.at).toHaveLength(1);
		expect(mirrorDebug().on).toBe(true);
		expect(mirrorDebug().y).toBeCloseTo(0);
		expect([renderer.xr.enabled, renderer.shadowMap.autoUpdate, state.target]).toEqual([true, true, null]);
		stopMirror();
	});
	it("inside three's glass pass it draws with the real clear colour and hands the pass its own back", () => {
		const { go, state } = setup();
		state.colour.set('#ffffff');
		state.alpha = 0.5;
		go();
		expect(state.at).toEqual([['#102030', 1]]);
		expect(['#' + state.colour.getHexString(), state.alpha]).toEqual(['#ffffff', 0.5]);
		stopMirror();
	});
	it('not in a pass that swaps the materials, nor for another mirror', () => {
		const { go, scene, cam, state } = setup();
		scene.overrideMaterial = new THREE.MeshBasicMaterial();
		go();
		scene.overrideMaterial = null;
		const other = new THREE.PerspectiveCamera();
		mirrorCamera(other, cam, 0, new Float32Array(24));
		other.position.y = 3;
		other.updateMatrixWorld(true);
		go(other);
		expect(state.at).toHaveLength(0);
		stopMirror();
	});
	it('a drawing that fails puts everything back and shows no picture', () => {
		const { go, renderer, state } = setup(() => {
			throw new Error('lost');
		});
		expect(go).toThrow('lost');
		expect([renderer.xr.enabled, renderer.shadowMap.autoUpdate, state.target, mirrorDebug().on]).toEqual([true, true, null, false]);
		stopMirror();
	});
	// last: its clock leaves the mirror resting
	it('a hiccup keeps the puddles, a scene that stays too dear loses them, then gets another try', () => {
		let now = 1000;
		let ms = 1;
		const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
		const { go, renderer, scene } = setup(() => (now += ms));
		const frames = (n) => {
			for (let i = 0; i < n; i++) {
				tickMirror(renderer, scene, true);
				if (scene.getObjectByName('rain-mirror')) go();
			}
			tickMirror(renderer, scene, true);
			return !!scene.getObjectByName('rain-mirror');
		};
		expect(frames(20)).toBe(true);
		ms = 30;
		expect(frames(30)).toBe(true); // half a second of trouble
		ms = 1;
		expect(frames(30)).toBe(true);
		ms = 9;
		expect(frames(60)).toBe(false);
		now += 21000;
		ms = 1;
		expect(frames(5)).toBe(true);
		stopMirror();
		clock.mockRestore();
	});
});

it("counts every texture a material can bind, a shader graph's too", () => {
	const m = new THREE.MeshPhysicalMaterial({ map: new THREE.Texture(), normalMap: new THREE.Texture() });
	const plain = texturesOf(m);
	expect(plain).toBe(4);
	m.onBeforeCompile = () => {};
	m.userData.shaderUniforms = Object.fromEntries([...Array(9)].map((_, i) => ['t' + i, { value: i ? new THREE.Texture() : null }]));
	m.userData.shaderUniforms.speed = { value: 2 };
	expect(texturesOf(m)).toBe(plain + 5 + 9);
	expect(texturesOf(new THREE.MeshPhysicalMaterial({ transmission: 1 }))).toBe(3);
});
