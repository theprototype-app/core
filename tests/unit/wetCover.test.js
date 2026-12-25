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
const { createReliefCover } = await import('../../src/lib/cinematic/reliefCover.js');
const { reliefLive } = await import('../../src/lib/relief/reliefGate.js');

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
function wgsl(material, geometry = new W.BoxGeometry(1, 1, 1), r = renderer()) {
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
	it('rain leaves a head under long hair its own look, when it starts and when it ends', () => {
		const { vec3, float } = T;
		const look = { colorNode: vec3(0.5), roughnessNode: float(0.7) };
		let grown = true;
		const m = new W.MeshStandardMaterial({ color: '#c99a78' });
		Object.assign(m, look, { scalpNodes: () => (grown ? look : null) });
		const cover = createWetCover({ W, T });
		marks.materials.set(m, []);
		cover.scan();
		expect(m.colorNode).toBe(look.colorNode);
		expect(m.roughnessNode).toBe(look.roughnessNode);
		expect(m.normalNode).toBeTruthy(); // the water's own shine and slope stay
		marks.materials = new Map();
		cover.scan();
		expect(m.colorNode).toBe(look.colorNode);
		expect(m.normalNode).toBeUndefined();
		// no strands on it: a surface like any other
		grown = false;
		marks.materials.set(m, []);
		cover.scan();
		expect(m.colorNode).not.toBe(look.colorNode);
		cover.undo();
	});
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
		const r = { ...renderer(), setMRT() {}, setRenderTarget() {}, setClearColor() {}, render: (s) => drawn.push(s.children.length) };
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

describe('rain on deep relief', () => {
	const tex = () => new W.DataTexture(new Uint8Array(4), 1, 1);
	afterEach(() => (reliefLive.marks = new Map()));
	it('the relief lays the water on itself, and lets go when it dries', () => {
		const m = new W.MeshStandardMaterial({ map: tex(), bumpMap: tex(), roughnessMap: tex(), bumpScale: 0.05 });
		m.userData.relief = {};
		reliefLive.marks = new Map([[m, {}]]);
		const wet = createWetCover({ W, T });
		const relief = createReliefCover({ W, T, scene: new W.Scene(), wet });
		const both = () => (wet.scan(), relief.scan());
		both();
		const dry = m.colorNode;
		const dryLength = wgsl(m, new W.PlaneGeometry(1, 1)).fragment.length;
		marks.materials = new Map([[m, {}]]);
		both();
		expect(wet.stats().materials).toBe(0); // one owner of the nodes
		expect(relief.stats()).toEqual({ dressed: 1, errors: [] });
		const rained = m.colorNode;
		expect(rained).not.toBe(dry);
		expect(wgsl(m, new W.PlaneGeometry(1, 1)).fragment.length).toBeGreaterThan(dryLength);
		both();
		expect(m.colorNode).toBe(rained); // nothing changed: nothing is built again
		marks.own = new Map([[new W.Mesh(new W.PlaneGeometry(1, 1), m), new W.Vector2(1, 1)]]);
		both();
		expect(m.colorNode).not.toBe(rained);
		expect(wgsl(m, new W.PlaneGeometry(1, 1)).fragment.length).toBeGreaterThan(dryLength);
		// relief off while it rains: the plain wet surface takes over
		reliefLive.marks = new Map();
		both();
		both();
		expect(m.colorNode).toBeTruthy();
		expect([wet.stats().materials, relief.stats().dressed]).toEqual([1, 0]);
		marks.materials = new Map();
		both();
		expect(Object.keys(m).filter((k) => /Node$/.test(k) && m[k])).toEqual([]);
	});
	it('the heights of the roofs are drawn while the view is being prepared, whatever outputs that has set: a program with none switched the view off', () => {
		const outputs = T.mrt({ output: T.output, velocity: T.velocity });
		const pass = new W.RenderTarget(4, 4, { count: 2 });
		[pass.textures[0].name, pass.textures[1].name] = ['output', 'velocity'];
		const now = { mrt: outputs, target: pass };
		const drawn = [];
		const r = Object.assign(renderer(), {
			getMRT: () => now.mrt,
			setMRT: (x) => (now.mrt = x),
			getRenderTarget: () => now.target,
			setRenderTarget: (x) => (now.target = x),
			setClearColor() {},
			render: (scene) => void drawn.push(wgsl(scene.children[0].material, undefined, r).fragment)
		});
		const cover = createWetCover({ W, T, renderer: r });
		const roof = new W.Mesh(new W.BoxGeometry(), new W.MeshStandardMaterial());
		expect(drawer.fn({ list: [roof], camera: new W.OrthographicCamera(), min: 0, height: 3, px: 8 })).toBeTruthy();
		expect(drawn.length).toBe(1);
		expect(drawn[0]).toContain('positionWorld');
		expect(drawn[0]).not.toMatch(/struct OutputType \{\s*\}/);
		expect(now.mrt).toBe(outputs); // the preparation goes on with its own
		expect(now.target).toBe(pass);
		cover.undo();
	});
});
