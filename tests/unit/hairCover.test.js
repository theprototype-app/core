// @ts-nocheck
// LONG HAIR in the Cinematic view (src/lib/cinematic/hairCover.js): the TSL twin of the strands. The node graph is built to
// WGSL with three's own builder over a stub renderer, so a node three cannot resolve is a red unit, not a bald head.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js';
import StandardNodeLibrary from 'three/src/renderers/webgpu/nodes/StandardNodeLibrary.js';
import { strandNodes, scalpColor } from '../../src/lib/cinematic/hairCover.js';
import { createFxCover } from '../../src/lib/cinematic/fxCover.js';
import { fxCoverKind } from '../../src/lib/cinematic/cinematicCore.js';
import { growHair } from '../../src/lib/hair/hairStrands.js';
import { hairOf } from '../../src/lib/hair/hairCore.js';
import { addDeformer, removeDeformer } from '../../src/lib/vertexDeform.js';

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

let said;
beforeEach(() => {
	said = [];
	for (const k of ['warn', 'error']) vi.spyOn(console, k).mockImplementation((...a) => said.push(a.join(' ').slice(0, 300)));
});
afterEach(() => {
	expect(said).toEqual([]);
	vi.restoreAllMocks();
});
const grown = () => {
	const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
	return growHair(m, m, hairOf({ length: 1, density: 0, curl: 0.5 }), 'quest', 1);
};

describe('long hair in the Cinematic view', () => {
	it('builds: the strand, its normal, its colour', () => {
		const h = grown();
		Object.assign(h.mesh.material, strandNodes({ W, T }, h.mesh.strandUniforms));
		const out = wgsl(h.mesh.material, h.mesh.geometry);
		expect(out.vertex).toContain('aGuide');
		expect(out.vertex).toContain('textureLoad');
		expect(out.vertex).toContain('instanceIndex');
		expect(out.fragment).toContain('vHairA'); // the colour along the strand
		// the stub has no lights, so nothing above reads the normal: build it as a colour of its own
		const n = strandNodes({ W, T }, h.mesh.strandUniforms);
		const bare = new W.MeshBasicNodeMaterial();
		bare.positionNode = n.positionNode;
		bare.colorNode = T.vec4(n.normalNode, n.roughnessNode);
		expect(wgsl(bare, h.mesh.geometry).fragment).toContain('vHairT');
		h.dispose();
	});
	it('the highlight takes the hair colour: a metal part by soft, none without it', () => {
		const h = grown();
		const n = strandNodes({ W, T }, h.mesh.strandUniforms);
		expect(n.metalnessNode).toBeTruthy();
		const bare = new W.MeshBasicNodeMaterial();
		bare.positionNode = n.positionNode;
		bare.colorNode = T.vec3(n.metalnessNode);
		expect(wgsl(bare, h.mesh.geometry).fragment).toContain('vHairF');
		h.dispose();
	});
	it('the head under the strands: scalp in the hair colour, and the material gets its own colour back', () => {
		const u = { hrMid: new THREE.Vector3(), hrSide: new THREE.Vector3(1, 0, 0), hrDown: new THREE.Vector3(0, -1, 0), hrCap: new THREE.Vector4(0.5, 1, 0.5, 2), hrSpan: new THREE.Vector2(0.5, 1), hrOwn: new THREE.Vector4(0.8, 0.1, 0.1, 1), hrBare: 0 };
		const m = new W.MeshBasicNodeMaterial();
		m.colorNode = scalpColor(T, Object.fromEntries(Object.entries(u).map(([k, v]) => [k, T.uniform(v)])));
		const out = wgsl(m);
		expect(out.vertex).toContain('vHairAt');
		expect(out.fragment).toContain('vHairAt');
		expect(said).toEqual([]);
		// through the cover: a head with a hair look gets the node, and loses it with the look
		const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
		const raw = Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }]));
		const scene = new THREE.Scene();
		scene.add(head);
		addDeformer(head, 'hair', { kind: 'hair', prefix: 'hr', key: 'hair1', decl: '', vertex: '', fragment: (x) => x, uniforms: raw }, { slots: true });
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		expect(head.material.colorNode).toBeTruthy();
		removeDeformer(head, 'hair');
		fx.scan();
		expect(head.material.colorNode).toBeUndefined();
	});
	it('two heads are two programs, each with its own guides, and get their keys back', () => {
		const [a, b] = [grown(), grown()];
		const scene = new THREE.Scene();
		scene.add(a.mesh, b.mesh);
		const before = a.mesh.material.customProgramCacheKey();
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		expect(a.mesh.material.customProgramCacheKey()).not.toBe(b.mesh.material.customProgramCacheKey());
		scene.remove(a.mesh, b.mesh);
		fx.scan();
		for (const h of [a, b]) {
			expect(h.mesh.material.customProgramCacheKey()).toBe(before);
			h.dispose();
		}
	});
	it('the cover takes the strands while the view is on and gives the material back', () => {
		const h = grown();
		expect(fxCoverKind(h.mesh, h.mesh.material)).toBe('strands');
		const scene = new THREE.Scene();
		scene.add(h.mesh);
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		expect(fx.covered(h.mesh, h.mesh.material)).toBe(true);
		expect(h.mesh.material.positionNode).toBeTruthy();
		scene.remove(h.mesh);
		fx.scan();
		for (const k of ['positionNode', 'normalNode', 'colorNode', 'roughnessNode']) expect(h.mesh.material[k]).toBe(undefined);
		h.dispose();
	});
});
