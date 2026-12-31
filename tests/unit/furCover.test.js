// @ts-nocheck
// FUR AND GRASS in the Cinematic view (src/lib/cinematic/furCover.js): the TSL twin of the coat, built to WGSL with three's own
// builder over a stub renderer (as hairCover.test.js), for every kind of coat: hairs, undercoat, on bones, a big ground.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js';
import StandardNodeLibrary from 'three/src/renderers/webgpu/nodes/StandardNodeLibrary.js';
vi.mock('$lib/geometries.svelte', () => ({}));
import { furNodes } from '../../src/lib/cinematic/furCover.js';
import { createFxCover } from '../../src/lib/cinematic/fxCover.js';
import { fxCoverKind } from '../../src/lib/cinematic/cinematicCore.js';
import { scanFur, forceFurLevel } from '../../src/lib/fur/furRuntime.js';
import { furOf } from '../../src/lib/fur/furCore.js';
import { globalScene } from '../../src/stores/sceneStore';

const renderer = () => ({
	isRenderer: true,
	contextNode: T.context(),
	backend: { isWebGPUBackend: true, compatibilityMode: false, capabilities: { getUniformBufferLimit: () => 65536 }, utils: { getTextureSampleData: () => ({ primarySamples: 1, isMSAA: false }) }, hasFeature: () => true },
	coordinateSystem: W.WebGPUCoordinateSystem,
	currentSamples: 0,
	debug: { diagnostics: { keywords: null }, checkShaderErrors: false },
	getMRT: () => null,
	getRenderTarget: () => null,
	getOutputRenderTarget: () => null,
	getClearColor: (c) => c,
	getClearAlpha: () => 0,
	hasCompatibility: () => true,
	hasFeature: () => true,
	highPrecision: false,
	library: new StandardNodeLibrary(),
	lighting: { enabled: false },
	logarithmicDepthBuffer: false,
	reversedDepthBuffer: false,
	shadowMap: { enabled: false, transmitted: false, type: W.PCFShadowMap },
	toneMapping: W.NoToneMapping,
	outputColorSpace: W.LinearSRGBColorSpace,
	toneMappingExposure: 1
});

/** the fragment + vertex WGSL three writes for a material */
function wgsl(material, geometry = new W.BoxGeometry(1, 1, 1)) {
	const r = renderer();
	const b = new WGSLNodeBuilder(new W.Mesh(geometry, material), r);
	b.material = r.library.fromMaterial(material);
	b.camera = new W.PerspectiveCamera();
	b.scene = new W.Scene();
	b.context.material = b.material;
	b.lightsNode = T.lights([]);
	b.build();
	return { fragment: b.fragmentShader, vertex: b.vertexShader };
}

let said, scene;
let clock = 0;
beforeEach(() => {
	vi.stubGlobal('requestAnimationFrame', () => 0);
	globalScene.set((scene = new THREE.Scene()));
	forceFurLevel('mid');
	const real = performance.now.bind(performance);
	const later = (clock += 60000); // growing rests in between
	vi.spyOn(performance, 'now').mockImplementation(() => real() + later);
	said = [];
	for (const k of ['warn', 'error']) vi.spyOn(console, k).mockImplementation((...a) => said.push(a.join(' ').slice(0, 300)));
});
afterEach(() => {
	expect(said).toEqual([]);
	vi.restoreAllMocks();
	scanFur([]);
	forceFurLevel(null);
	globalScene.set(null);
	vi.unstubAllGlobals();
});
/** the parts of one coat @param {any} mesh @param {any} fur */
function coat(mesh, fur) {
	scene.add(mesh);
	scene.updateMatrixWorld(true);
	scanFur([[mesh, furOf(fur), mesh]]);
	return Object.fromEntries(['fur-coat', 'fur-shells'].map((n) => [n, scene.getObjectByName(n)]));
}
const ball = () => new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
function onBones() {
	const g = new THREE.CylinderGeometry(0.2, 0.2, 1, 8, 4);
	const n = g.attributes.position.count;
	g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
	g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
	const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
	const bone = new THREE.Bone();
	m.add(bone);
	m.bind(new THREE.Skeleton([bone]));
	return m;
}
/** both the material as it is drawn and, as nothing lit reads the normal here, its normal as a colour */
function build(part, defines = part.material.defines) {
	const nodes = () => furNodes({ T }, part.furUniforms, part.name === 'fur-shells', 'FUR_SKIN' in defines, 'FUR_FIELD' in defines, 'FUR_FACE' in defines);
	Object.assign(part.material, nodes());
	const out = wgsl(part.material, part.geometry);
	const n = nodes();
	const bare = new W.MeshBasicNodeMaterial();
	bare.positionNode = n.positionNode;
	bare.colorNode = T.vec4(n.normalNode, n.roughnessNode);
	out.normal = wgsl(bare, part.geometry).fragment;
	return out;
}

describe('fur in the Cinematic view', () => {
	it('builds the hairs and the undercoat', () => {
		const parts = coat(ball(), {});
		const hairs = build(parts['fur-coat']);
		expect(hairs.vertex).toContain('aTuft');
		expect(hairs.fragment).toContain('vFurA');
		expect(hairs.normal).toContain('vFurT');
		const under = build(parts['fur-shells']);
		expect(under.fragment).toContain('discard');
		// the lowest layer drawn keeps every pixel: no bare skin through it
		expect(under.fragment).toMatch(/> 0\.5 \) \|\| \( vFurA < \( object\.\w+\.x \+ \( object\.\w+\.y \* 0\.5 \) \) \)/);
		expect(under.vertex).toContain('instanceIndex');
		expect(under.fragment).toMatch(/\b1\.8\b/); // a step away its hairs are longer: two more tries along them
		expect(under.fragment).toMatch(/-1\.8\b/);
	});
	it('lights the undercoat as the skin it stands on, and matt; single hairs keep half the turn', () => {
		const parts = coat(ball(), {});
		const under = build(parts['fur-shells']).normal;
		expect(under).not.toContain('vFurT'); // not turned from the way it lies
		expect(under).toMatch(/vec4<f32>\( [^;]*, 1\.0 \)/); // roughness
		const hairs = build(parts['fur-coat']);
		expect(hairs.normal).toMatch(/mix\( 0\.5, 0\.8, /);
		expect(hairs.fragment).toMatch(/smoothstep\( 0\.6, 2\.5, /); // a hair under a pixel wide has no quirks of its own
	});
	it('asks for the shadow over the coat, hairs and undercoat: the map draws a hard edge of its own shadow', () => {
		const parts = coat(ball(), {});
		for (const p of [parts['fur-coat'], parts['fur-shells']]) {
			const nodes = furNodes({ T }, p.furUniforms, p.name === 'fur-shells', false, false);
			const m = new W.MeshBasicNodeMaterial();
			m.positionNode = nodes.positionNode;
			m.colorNode = T.vec4(nodes.receivedShadowPositionNode, 1);
			expect(wgsl(m, p.geometry).fragment).toContain('vFurN');
		}
		// a field of grass is asked where it stands, as before
		expect(furNodes({ T }, parts['fur-coat'].furUniforms, false, false, true).receivedShadowPositionNode).toBe(undefined);
	});
	it('builds on bones', () => {
		const parts = coat(onBones(), {});
		for (const p of Object.values(parts)) {
			const out = build(p);
			expect(out.vertex).toContain('fuWeight');
			expect(out.vertex).toContain('textureLoad');
		}
	});
	it('follows the shapes of a face, on bones too, and only a mesh that has some', () => {
		const animal = onBones();
		const shape = new Float32Array(animal.geometry.attributes.position.array.length);
		shape[4] = 0.3;
		animal.geometry.morphAttributes.position = [new THREE.BufferAttribute(shape, 3)];
		animal.geometry.morphTargetsRelative = true;
		animal.updateMorphTargets();
		const parts = coat(animal, {});
		expect(parts['fur-coat'].geometry.attributes.aCorner).toBeDefined();
		expect(build(parts['fur-coat']).vertex).toContain('aCorner');
		expect(build(parts['fur-shells']).vertex).toContain('vertexIndex');
		const moved = parts['fur-coat'].furUniforms.fuMoved.value;
		expect(moved.image.data[5]).toBe(0);
		animal.morphTargetInfluences[0] = 1;
		const camera = new THREE.PerspectiveCamera();
		clock += 50;
		vi.spyOn(performance, 'now').mockImplementation(() => 1e9 + clock);
		parts['fur-coat'].onBeforeRender({ getRenderTarget: () => ({ height: 1000, samples: 4 }) }, scene, camera);
		expect(moved.image.data[5]).toBeCloseTo(0.3);
		expect('FUR_FACE' in coat(ball(), {})['fur-coat'].material.defines).toBe(false);
	});
	it('stays inside the eight vertex buffers WebGPU has, with bones, a texture, colours and shapes', () => {
		const animal = onBones();
		const n = animal.geometry.attributes.position.count;
		animal.geometry.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(n * 3), 3)];
		animal.geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.5), 3));
		animal.material.vertexColors = true;
		animal.material.map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
		for (const [name, part] of Object.entries(coat(animal, {}))) {
			const { attributes } = part.geometry;
			expect(Object.keys(attributes)).toEqual(expect.arrayContaining(['fuIndex', 'fuWeight', 'uv', 'color']));
			if (name === 'fur-coat') expect(attributes.aCorner).toBeDefined();
			expect(new Set(Object.values(attributes).map((x) => x.data ?? x)).size, name).toBeLessThanOrEqual(8);
		}
	});
	it('builds grass on a big ground, with no blade stored', () => {
		const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200, 8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
		const parts = coat(ground, { kind: 'grass', length: 0.06 });
		expect(parts['fur-shells']).toBe(undefined);
		expect(Object.keys(parts['fur-coat'].geometry.attributes)).toEqual(['position']);
		const { vertex } = build(parts['fur-coat']);
		expect(vertex).toContain('textureLoad');
		// a vector shifted by a plain number is no WGSL: the view went off for the whole session
		const by = [...vertex.matchAll(/>>\s*([\w<>]+)/g)].map((m) => m[1]);
		expect(by.length).toBeGreaterThanOrEqual(2);
		expect(by.every((x) => x === 'vec3<u32>')).toBe(true);
	});
	it('a small device draws no coat far away: shorter on the way there, and nothing is left on the skin', () => {
		forceFurLevel('low');
		const animal = onBones();
		const hairs = coat(animal, { length: 0.06 })['fur-coat'];
		const skin = new THREE.Vector4(); // how dark the painted coat is under the hairs
		scanFur([[animal, furOf({ length: 0.06 }), animal]], () => skin);
		const camera = new THREE.PerspectiveCamera(32, 1, 0.02, 100);
		const at = (/** @type {number} */ z) => {
			camera.position.set(0, 0, z);
			camera.updateMatrixWorld(true);
			hairs.onBeforeRender({ getRenderTarget: () => ({ height: 1000, samples: 4 }) }, scene, camera);
			return { drawn: hairs.geometry.instanceCount, length: hairs.furUniforms.fuForm.value.x, skin: skin.w };
		};
		const [near, half, far, back] = [2, 5.5, 12, 2].map(at);
		expect(near.length).toBeCloseTo(0.06, 3);
		expect(near.skin).toBeGreaterThan(0.1);
		expect(half.length).toBeLessThan(near.length * 0.9);
		expect(half.drawn).toBeGreaterThan(0);
		expect(half.drawn).toBeLessThan(near.drawn);
		expect([far.drawn, far.skin]).toEqual([0, 0]);
		expect(back).toEqual(near);
	});
	it('two animals are two programs, each with its own coat, and get their keys back', () => {
		const [a, b] = [ball(), ball()];
		b.position.x = 3;
		scene.add(a, b);
		scene.updateMatrixWorld(true);
		const at = performance.now();
		for (let i = 1; i < 6; i++) {
			vi.spyOn(performance, 'now').mockReturnValue(at + i * 20000); // one grows at a time, with a rest between
			scanFur([[a, furOf({ color: '#ff0000' }), a], [b, furOf({ color: '#0000ff' }), b]]);
		}
		const hairs = scene.children.filter((o) => o.name === 'fur-coat').map((o) => o.material);
		expect(hairs.length).toBe(2);
		const before = hairs.map((m) => m.customProgramCacheKey());
		expect(before[0]).toBe(before[1]); // the standard view shares one program between them
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		expect(hairs[0].customProgramCacheKey()).not.toBe(hairs[1].customProgramCacheKey());
		for (const o of [...scene.children]) scene.remove(o);
		fx.scan();
		expect(hairs.map((m) => m.customProgramCacheKey())).toEqual(before);
	});
	it('the cover takes the coat while the view is on and gives the materials back', () => {
		const parts = Object.values(coat(ball(), {}));
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		for (const p of parts) {
			expect(fxCoverKind(p, p.material)).toBe('fur');
			expect(fx.covered(p, p.material)).toBe(true);
			expect(p.material.positionNode).toBeTruthy();
			scene.remove(p);
		}
		fx.scan();
		for (const p of parts) for (const k of ['positionNode', 'normalNode', 'colorNode', 'roughnessNode', 'maskNode']) expect(p.material[k]).toBe(undefined);
	});
});
