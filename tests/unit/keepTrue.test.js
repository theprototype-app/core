// @ts-nocheck
// src/lib/cinematic/keepTrue.js on three's own program store and shader writer: a program made in steps, and what it is
// made from changed at each of the steps.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js';
import StandardNodeLibrary from 'three/src/renderers/webgpu/nodes/StandardNodeLibrary.js';
import NodeManager from 'three/src/renderers/common/nodes/NodeManager.js';
import RenderObject from 'three/src/renderers/common/RenderObject.js';
import Lighting from 'three/src/renderers/common/Lighting.js';
import { keepTrue, lightsInOneOrder } from '../../src/lib/cinematic/keepTrue.js';

function setup() {
	const r = {
		isRenderer: true,
		_currentSourceMaterial: null,
		contextNode: T.context(),
		info: { calls: 0 },
		coordinateSystem: W.WebGPUCoordinateSystem,
		currentSamples: 0,
		debug: { diagnostics: { keywords: null }, checkShaderErrors: false, onNodeBuilderCreated: null },
		getMRT: () => null,
		getRenderTarget: () => null,
		getOutputRenderTarget: () => null,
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
	};
	r.backend = { isWebGPUBackend: true, compatibilityMode: false, capabilities: { getUniformBufferLimit: () => 65536 }, utils: { getTextureSampleData: () => ({ primarySamples: 1, isMSAA: false }) }, createNodeBuilder: (object, renderer) => new WGSLNodeBuilder(object, renderer) };
	const nodes = new NodeManager(r, r.backend);
	keepTrue(nodes);
	const scene = new W.Scene();
	const camera = new W.PerspectiveCamera();
	const lights = T.lights([]);
	const material = new W.MeshBasicNodeMaterial();
	const mesh = (m = material) => new RenderObject(nodes, null, r, new W.Mesh(new W.BoxGeometry(), m), m, scene, camera, lights, { stateKey: 'pass' }, null);
	const made = [];
	r.debug.onNodeBuilderCreated = (b, o) => void made.push(o);
	return { r, nodes, scene, material, mesh, made };
}
/** makes it in steps and does `change` at one of them; -1 = at none. @returns {Promise<number>} how many steps */
async function inSteps(nodes, o, at, change) {
	let n = 0;
	await nodes.getForRenderAsync(o, async () => void (n++ === at && change(o)));
	return n;
}
const reads = (state) => /@location\( \d+ \) position\w* : vec3<f32>/.test(state.vertexShader.split('fn main')[1] ?? '');

let said;
beforeEach(() => {
	said = [];
	for (const k of ['warn', 'error']) vi.spyOn(console, k).mockImplementation((...a) => void said.push(a.join(' ')));
});
afterEach(() => vi.restoreAllMocks());

describe('keepTrue', () => {
	it('an undisturbed program is stored and shared, and made once', async () => {
		const { nodes, mesh, made } = setup();
		const [a, b] = [mesh(), mesh()];
		expect(b.initialCacheKey).toBe(a.initialCacheKey);
		expect(await inSteps(nodes, a, -1)).toBe(9);
		expect(reads(nodes.getForRender(a))).toBe(true);
		expect(nodes.getForRender(b)).toBe(nodes.getForRender(a));
		expect(made).toEqual([a]);
		expect([nodes.madeAgain, nodes.dropped]).toEqual([0, 0]);
		expect(nodes.getForRender(a).usedTimes).toBe(2);
		nodes.delete(a);
		expect(nodes.nodeBuilderCache.size).toBe(1);
		nodes.delete(b);
		expect(nodes.nodeBuilderCache.size).toBe(0);
		expect(said).toEqual([]);
	});

	it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])('a mesh whose corners are taken away at step %i leaves the next one with the same key its own', async (at) => {
		const { nodes, mesh } = setup();
		const [a, b] = [mesh(), mesh()];
		await inSteps(nodes, a, at, (o) => o.geometry.deleteAttribute('position'));
		expect(reads(nodes.getForRender(b))).toBe(true);
	});

	it.each([0, 4, 8])('nodes taken off a material at step %i: the object is made with what it has now, and nobody gets the old ones', async (at) => {
		const { nodes, mesh, material } = setup();
		material.colorNode = T.vec3(0.123, 0.456, 0.789);
		const a = mesh();
		await inSteps(nodes, a, at, () => {
			material.colorNode = null;
			material.needsUpdate = true;
		});
		expect(nodes.getForRender(a).fragmentShader).not.toContain('0.456');
		expect(nodes.nodeBuilderCache.has(a.initialCacheKey)).toBe(false);
		expect(nodes.madeAgain).toBe(1);
	});

	it('fog that comes half way is in the object’s program', async () => {
		const { r, nodes, mesh, scene } = setup();
		const a = mesh();
		await inSteps(nodes, a, 4, () => {
			scene.fogNode = T.fog(T.color(1, 0, 0), T.float(0.375));
			r.info.calls++;
		});
		expect(nodes.getForRender(a).fragmentShader).toContain('0.375');
		expect(nodes.nodeBuilderCache.has(a.initialCacheKey)).toBe(false);
	});

	it('what changes at every step is made once more, not for ever, and each program knows its users', async () => {
		const { nodes, mesh, material, made } = setup();
		const a = mesh();
		const first = [];
		const keep = nodes._createNodeBuilderState;
		nodes._createNodeBuilderState = (b) => (first.push(keep.call(nodes, b)), first.at(-1));
		await nodes.getForRenderAsync(a, async () => void (material.needsUpdate = true));
		expect(made).toEqual([a, a]);
		expect(nodes.getForRender(a)).toBe(first[1]);
		expect(first.map((s) => s.usedTimes)).toEqual([0, 1]);
		expect(made.length).toBe(2);
	});

	it('an object that goes takes only its own program out of the store', async () => {
		const { nodes, mesh } = setup();
		const [a, b, c] = [mesh(), mesh(), mesh()];
		await inSteps(nodes, a, 4, (o) => o.geometry.deleteAttribute('position'));
		const good = nodes.getForRender(b);
		nodes.delete(a);
		expect(nodes.getForRender(c)).toBe(good);
	});

	it('a program made in one piece is three’s own business: stored though three changes its material meanwhile (the shadow’s)', () => {
		const { nodes, mesh, material } = setup();
		const [a, c] = [mesh(), mesh()];
		const create = nodes._createNodeBuilder;
		nodes._createNodeBuilder = (...x) => ((material.colorNode = T.vec3(0.5)), (material.version += 1), create.apply(nodes, x));
		const own = nodes.getForRender(a);
		expect(a.getCacheKey()).not.toBe(a.initialCacheKey);
		expect(nodes.getForRender(c)).toBe(own);
		expect([nodes.madeAgain, nodes.dropped]).toEqual([0, 0]);
	});
});

describe('lightsInOneOrder', () => {
	/** what three keys a lit program by, for these lights in this order */
	const keyer = (cure) => {
		const lighting = new Lighting();
		if (cure) lightsInOneOrder(lighting);
		const node = lighting.createNode();
		return (lights) => node.setLights([...lights]).customCacheKey();
	};
	const lamps = () => [new W.PointLight(), new W.PointLight(), new W.DirectionalLight()];

	it('the same lights in another order keep the programs', () => {
		const [a, b, c] = lamps();
		const key = keyer(true);
		expect(key([c, a, b])).toBe(key([a, b, c]));
		// three alone does make them anew: without this the row above proves nothing
		const three = keyer(false);
		expect(three([c, a, b])).not.toBe(three([a, b, c]));
	});
	it('a new light or a switched shadow still makes them new', () => {
		const [a, b, c] = lamps();
		const key = keyer(true);
		const two = key([a, b]);
		expect(key([a, b, c])).not.toBe(two);
		b.castShadow = true;
		const shadow = key([b, a]);
		expect(shadow).not.toBe(two);
		b.castShadow = false;
		expect(key([b, a])).toBe(two);
	});
});
