// @ts-nocheck
// RAIN AND WETNESS in the Cinematic view (src/lib/cinematic/wetCover.js): the TSL twin of weather/wetShader.js. The
// node graph is built to WGSL here with three's own builder over a stub renderer, so a node three cannot resolve is a
// red unit and not a black object in the view.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js';
import StandardNodeLibrary from 'three/src/renderers/webgpu/nodes/StandardNodeLibrary.js';

const marks = { materials: new Map(), own: new Map() };
const drawer = { fn: undefined };
vi.mock('../../src/lib/weather/wetRuntime.js', () => ({ wetMarks: () => marks, setShelterDrawer: (fn) => (drawer.fn = fn) }));
const { createWetCover } = await import('../../src/lib/cinematic/wetCover.js');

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

/** three reports a node it cannot resolve on the console and builds on */
let said;
afterEach(() => {
	expect(said).toEqual([]);
	vi.restoreAllMocks();
});
beforeEach(() => {
	said = [];
	for (const k of ['error', 'warn']) vi.spyOn(console, k).mockImplementation((...a) => said.push(a.join(' ').slice(0, 200)));
	marks.materials = new Map();
	marks.own = new Map();
});

describe('createWetCover', () => {
	it('dresses the marked materials, builds, and leaves them as they were', () => {
		const m = new W.MeshStandardMaterial({ color: '#884422', roughness: 0.9 });
		const plain = wgsl(m).fragment;
		const cover = createWetCover({ W, T });
		marks.materials.set(m, []);
		cover.scan();
		const wet = wgsl(m).fragment;
		expect(wet.length).toBeGreaterThan(plain.length + 2000);
		expect(wet).toMatch(/textureSampleLevel|textureLoad/); // the shelter map
		marks.materials.delete(m);
		cover.scan();
		expect([m.colorNode, m.roughnessNode, m.normalNode]).toEqual([undefined, undefined, undefined]);
		expect(wgsl(m).fragment).toBe(plain);
	});

	it('an object with an amount of its own reads that amount; cloth keeps a sheen that drops', () => {
		const cover = createWetCover({ W, T });
		const m = new W.MeshPhysicalMaterial({ sheen: 1, side: W.DoubleSide });
		marks.materials.set(m, []);
		cover.scan();
		const shared = m.colorNode;
		marks.own.set(new W.Mesh(new W.BoxGeometry(), m), new W.Vector2(0.5, 0));
		cover.scan();
		expect(m.colorNode).not.toBe(shared);
		expect(m.sheenNode).toBeTruthy();
		expect(wgsl(m).fragment).toMatch(/fn main/);
		cover.undo();
		expect([m.colorNode, m.sheenNode]).toEqual([undefined, undefined]);
	});

	it('both layers of the falling rain build', () => {
		const cover = createWetCover({ W, T });
		const g = new W.PlaneGeometry(1, 1);
		g.setAttribute('seed', new W.InstancedBufferAttribute(new Float32Array(16), 4));
		for (const splash of [false, true]) {
			const m = cover.rainMaterial({ uniforms: { uLight: { value: 1 } } }, splash, {
				material: () => new W.MeshBasicNodeMaterial(),
				place: (n, clip, opacity) => Object.assign(n, { vertexNode: clip, opacityNode: opacity })
			});
			expect(wgsl(m, g).vertex).toMatch(/textureLoad|textureSampleLevel/);
		}
	});

	it('the shelter map is drawn by the view while it is on, by nobody while it leaves, then by the standard view', () => {
		const drawn = [];
		const r = { ...renderer(), setRenderTarget() {}, setClearColor() {}, render: (s) => drawn.push(s.children.length) };
		const cover = createWetCover({ W, T, renderer: r });
		const roof = new W.Mesh(new W.BoxGeometry());
		const job = { list: [roof], camera: new W.OrthographicCamera(), min: 0, height: 3, px: 64 };
		expect(drawer.fn(job)?.isTexture).toBe(true);
		drawer.fn({ ...job, list: [roof, new W.InstancedMesh(new W.BoxGeometry(), new W.MeshBasicMaterial(), 2)] });
		drawer.fn({ ...job, list: [] });
		expect(drawn).toEqual([1, 2, 0]);
		cover.undo();
		expect(drawer.fn(job)).toBe(null);
		cover.giveBack();
		expect(drawer.fn).toBe(null);
	});
});
