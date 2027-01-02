// @ts-nocheck
// LONG HAIR in the Cinematic view (src/lib/cinematic/hairCover.js): the TSL twin of the strands. The node graph is built to
// WGSL with three's own builder over a stub renderer, so a node three cannot resolve is a red unit, not a bald head.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import WGSLNodeBuilder from 'three/src/renderers/webgpu/nodes/WGSLNodeBuilder.js';
import StandardNodeLibrary from 'three/src/renderers/webgpu/nodes/StandardNodeLibrary.js';
import { strandNodes, scalpLook, keyLight } from '../../src/lib/cinematic/hairCover.js';
import { handUniforms } from '../../src/lib/hair/hairMapShader.js';
import { napePicture } from '../../src/lib/hair/hairNape.js';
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
function wgsl(material, geometry = new W.BoxGeometry(1, 1, 1), lights = [], scene = {}) {
	const r = { ...renderer(), ...scene.renderer };
	const b = new WGSLNodeBuilder(new W.Mesh(geometry, material), r);
	b.material = r.library.fromMaterial(material);
	b.camera = new W.PerspectiveCamera();
	b.scene = new W.Scene();
	b.context.material = b.material;
	b.lightsNode = T.lights(lights);
	if (scene.fog) b.fogNode = scene.fog;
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
	// WebGPU hands on 16 values from a corner to its pixels, 15 where dots are drawn; three adds two for the motion of the picture, the fog and the shadows one each.
	// Over that the card refuses the material, and the whole Cinematic view does not start
	it('hands on few enough values for the smallest card, with fog, motion and up to eight lights', () => {
		const mrt = T.mrt({ output: T.output, normal: T.vec4(T.packNormalToRGB(T.normalView), T.roughness), velocity: T.velocity });
		const target = { textures: ['output', 'normal', 'velocity'].map((name) => Object.assign(new W.Texture(), { name })) };
		const kinds = [W.DirectionalLight, W.SpotLight, W.PointLight];
		for (const lines of [false, true]) for (const colours of [false, true]) for (const many of [1, 8]) {
			const h = grown();
			const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms, lines);
			Object.assign(h.mesh.material, nodes, { handColours: colours });
			const lights = Array.from({ length: many }, (_, i) => new kinds[i % 3]());
			const { vertex } = wgsl(h.mesh.material, h.mesh.geometry, lights, { fog: T.fog(T.color(0xffffff), T.rangeFogFactor(1, 9)), renderer: { getMRT: () => mrt, getRenderTarget: () => target } });
			const values = vertex.match(/struct VaryingsStruct \{([\s\S]*?)\}/)[1].split('\n').filter((x) => x.includes('@location'));
			expect(values.join()).toContain('positionPrevious');
			expect(values.join()).toContain('v_positionView ');
			expect(values.length).toBeLessThanOrEqual(13); // two or three to spare (vHairLine is one: the line of shine always took it, the paint does now)
		}
	});
	it('so does the head under it, and no light takes a value', () => {
		const u = { hrMid: new THREE.Vector3(), hrSide: new THREE.Vector3(1, 0, 0), hrDown: new THREE.Vector3(0, -1, 0), hrCap: new THREE.Vector4(0.5, 1, 0.5, 2), hrSpan: new THREE.Vector2(0.5, 1), hrOwn: new THREE.Vector4(0.8, 0.1, 0.1, 1), hrA: new THREE.Vector4(1, 0.1, 0.04, 200), hrB: new THREE.Vector4(0, 0, 1, 0), hrSoak: 1, hrBare: 0 };
		const counts = [1, 8].map((many) => {
			const m = new W.MeshStandardMaterial();
			Object.assign(m, scalpLook(T, Object.fromEntries(Object.entries(u).map(([k, v]) => [k, T.uniform(v)])), napePicture()));
			const { vertex, fragment } = wgsl(m, undefined, Array.from({ length: many }, () => new W.PointLight()), { fog: T.fog(T.color(0xffffff), T.rangeFogFactor(1, 9)) });
			expect(fragment.match(/: texture_/g).length).toBeLessThanOrEqual(2); // each shadow adds one, the smallest card has 16
			return vertex.match(/struct VaryingsStruct \{([\s\S]*?)\}/)[1].split('\n').filter((x) => x.includes('@location')).length;
		});
		expect(counts[1]).toBe(counts[0]);
		expect(counts[0]).toBeLessThanOrEqual(8);
	});
	it('builds: the strand, its normal, its colour', () => {
		const h = grown();
		Object.assign(h.mesh.material, strandNodes({ W, T }, h.mesh.strandUniforms));
		const out = wgsl(h.mesh.material, h.mesh.geometry);
		expect(out.vertex).toContain('aGuide');
		expect(out.vertex).toContain('textureLoad');
		expect(out.vertex).toContain('instanceIndex');
		expect(out.fragment).toContain('vHairW'); // the colour along the strand
		// the stub has no lights, so nothing above reads the normal: build it as a colour of its own
		const n = strandNodes({ W, T }, h.mesh.strandUniforms);
		const bare = new W.MeshBasicNodeMaterial();
		bare.positionNode = n.positionNode;
		bare.colorNode = T.vec4(n.normalNode, n.roughnessNode);
		expect(wgsl(bare, h.mesh.geometry).fragment).toContain('vHairT');
		h.dispose();
	});
	// a short straight cut was a bare painted cap: 0 turns, 0 / 0, and no corner of any hair had a place
	it('hair without waves is drawn: nothing is divided by its turns, which are 0', () => {
		for (const lines of [false, true]) {
			const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
			const h = growHair(m, m, hairOf({ length: 0.2, density: 0, curl: 0 }), 'quest', 1);
			h.mesh.onBeforeRender({ getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(500, 500) }, null, new THREE.PerspectiveCamera());
			expect(h.mesh.strandUniforms.hsForm.value.w).toBe(0); // the premise
			const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms);
			Object.assign(h.mesh.material, nodes);
			const { vertex } = wgsl(h.mesh.material, h.mesh.geometry);
			const at = vertex.split('\n').filter((l) => l.includes('12.5664'));
			expect(at.length).toBeGreaterThan(0);
			for (const l of at) {
				const by = l.split(/\/\s*/).filter((x) => /^\(*[^/]*12\.5664/.test(x));
				expect(by.length).toBeGreaterThan(0);
				for (const x of by) expect(x.slice(0, x.indexOf('12.5664'))).toMatch(/max\s*\(/);
			}
			h.dispose();
		}
	});
	it('every light passes the hairs in the way, as in the standard view', () => {
		const h = grown();
		Object.assign(h.mesh.material, strandNodes({ W, T }, h.mesh.strandUniforms));
		const out = wgsl(h.mesh.material, h.mesh.geometry, [new W.DirectionalLight('#ffffff', 1)]);
		expect(out.vertex).toContain('texture_3d');
		expect(out.vertex).toMatch(/vHairUp/);
		// each light asks for itself: the count is mixed by the light's own way
		expect(out.fragment).toMatch(/vHairDown/);
		expect(out.fragment).toMatch(/vHairUp/);
		const plain = new W.MeshStandardMaterial();
		expect(wgsl(plain, h.mesh.geometry, [new W.DirectionalLight('#ffffff', 1)]).fragment).not.toMatch(/vHairUp/);
		h.dispose();
	});
	// behind a neck, in the head's shadow, it was a black hole
	it('hair no lamp reaches gets light from the hair around it, by all lamps together', () => {
		const built = (many, lines) => {
			const h = grown();
			const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms, lines);
			Object.assign(h.mesh.material, nodes);
			const { fragment } = wgsl(h.mesh.material, h.mesh.geometry, Array.from({ length: many }, () => new W.DirectionalLight('#ffffff', 1)), { renderer: { lighting: { enabled: true } } });
			h.dispose();
			return fragment;
		};
		for (const lines of [false, true]) {
			const gate = /smoothstep\( 0\.1, 1\.0, \( dot\( (\w+)/;
			expect(built(0, lines)).not.toMatch(gate); // no lamp at all: the light from all round is as it was
			for (const many of [1, 3]) {
				const text = built(many, lines), got = text.match(gate)?.[1];
				expect(got).toBeTruthy();
				expect(text.match(new RegExp(`\\b${got} = `, 'g')).length).toBe(many); // one line a lamp
				expect(text).toMatch(/clamp\( \( 0\.14 \/ .{1,160}0\.0, 1\.4 \)/); // light hair gets less: it keeps its shade under a chin
			}
		}
	});
	it('the shadow is asked toward the strongest light that throws one', () => {
		const scene = new W.Scene();
		const add = (x, much, casts) => {
			const l = new W.DirectionalLight('#ffffff', much);
			l.position.set(x, 1, 0);
			l.castShadow = casts;
			scene.add(l, l.target);
		};
		add(1, 2, true);
		add(-1, 1, true);
		add(-3, 9, false);
		scene.updateMatrixWorld(true);
		const out = new W.Vector3();
		keyLight(scene, out);
		expect(out.x).toBeCloseTo(Math.SQRT1_2, 5);
		expect(() => keyLight(null, out)).not.toThrow();
	});
	it('the highlight takes the hair colour: a metal part by soft, none without it', () => {
		const h = grown();
		const n = strandNodes({ W, T }, h.mesh.strandUniforms);
		expect(n.metalnessNode).toBeTruthy();
		const bare = new W.MeshBasicNodeMaterial();
		bare.positionNode = n.positionNode;
		bare.colorNode = T.vec3(n.metalnessNode);
		expect(wgsl(bare, h.mesh.geometry).fragment).toContain('vHairD');
		h.dispose();
	});
	it('the head under the strands: scalp in the hair colour, and the material gets its own colour back', () => {
		const u = { hrMid: new THREE.Vector3(), hrSide: new THREE.Vector3(1, 0, 0), hrDown: new THREE.Vector3(0, -1, 0), hrCap: new THREE.Vector4(0.5, 1, 0.5, 2), hrSpan: new THREE.Vector2(0.5, 1), hrOwn: new THREE.Vector4(0.8, 0.1, 0.1, 1), hrA: new THREE.Vector4(1, 0.1, 0.04, 200), hrB: new THREE.Vector4(0, 0, 1, 0), hrSoak: 1, hrBare: 0 };
		const m = new W.MeshBasicNodeMaterial();
		Object.assign(m, scalpLook(T, Object.fromEntries(Object.entries(u).map(([k, v]) => [k, T.uniform(v)])), napePicture()));
		const out = wgsl(m);
		expect(out.vertex).toContain('vHairAt');
		expect(out.fragment).toContain('vHairAt');
		expect(said).toEqual([]);
		// through the cover: a head with a hair look gets the node, and loses it with the look
		const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
		const raw = { ...Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])), hrNapeMap: { value: napePicture() } };
		const scene = new THREE.Scene();
		scene.add(head);
		addDeformer(head, 'hair', { kind: 'hair', prefix: 'hr', key: 'hair1', decl: '', vertex: '', fragment: (x) => x, uniforms: raw }, { slots: true });
		const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		fx.scan();
		expect(head.material.colorNode).toBeTruthy();
		expect(head.material.roughnessNode).toBeTruthy();
		removeDeformer(head, 'hair');
		fx.scan();
		expect(head.material.colorNode).toBeUndefined();
		expect(head.material.roughnessNode).toBeUndefined();
	});
	// more heads than this screen grows hair on (a phone: the third): they were bald in this view, with no hair and no scalp colour
	it('a head without strands keeps the painted hair, also in the rain; one under fur is left to the water', () => {
		const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
		const v = { hrMid: new THREE.Vector3(), hrSide: new THREE.Vector3(1, 0, 0), hrDown: new THREE.Vector3(0, -1, 0), hrCap: new THREE.Vector4(0.5, 1, 0.5, 2), hrSpan: new THREE.Vector2(0.5, 1), hrOwn: new THREE.Vector4(0.8, 0.1, 0.1, 1), hrA: new THREE.Vector4(1, 0.1, 0.04, 200), hrB: new THREE.Vector4(1, 1, 1, 0), hrSoak: 0, hrBare: 1 };
		const raw = { ...Object.fromEntries(Object.entries(v).map(([k, value]) => [k, { value }])), hrNapeMap: { value: napePicture() }, ...handUniforms() };
		addDeformer(head, 'hair', { kind: 'hair', prefix: 'hr', key: 'hair1', decl: '', vertex: '', fragment: (x) => x, uniforms: raw }, { slots: true });
		const scene = new THREE.Scene();
		scene.add(head);
		createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } }).scan();
		const look = head.material.scalpNodes();
		expect(look?.colorNode).toBe(head.material.colorNode);
		const { fragment } = wgsl(head.material, head.geometry);
		expect(fragment).toContain('0.1031'); // the painted lines (hairShader.js hrHash)
		// WGSL refuses a derivative in a branch: the lines' own block has none
		const from = fragment.indexOf('0.1031');
		expect(fragment.slice(fragment.lastIndexOf('if (', from), fragment.lastIndexOf('0.1031'))).not.toMatch(/dpd[xy]|fwidth/);
		raw.hrBare.value = 0;
		expect(head.material.scalpNodes()).toBe(look); // hair that grows later changes a number, no program
		raw.hrCap.value.w = 0.3;
		expect(head.material.scalpNodes()).toBe(null);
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
	// light-programs: a head's program took a second longer over each new light than in 2.10.2: the clumps of soaked long hair were in everybody's, once for every light
	describe('what only long hair has, and the line of shine', () => {
		const text = (nodes, plainHair, lights, geometry) => wgsl(Object.assign(new THREE.MeshStandardMaterial(), nodes, { plainHair }), geometry, Array.from({ length: lights }, () => new W.PointLight()), { renderer: { lighting: { enabled: true } } });
		it('is in no program of hair that is not long, and in the shadow of every head', () => {
			const h = grown();
			for (const lines of [false, true]) {
				const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms, lines);
				const [plain, long, again] = [true, false, true].map((p) => text(nodes, p, 1, h.mesh.geometry));
				expect(long.fragment).toContain('19.3'); // a clump's own ribbon
				expect(plain.fragment).not.toContain('19.3');
				expect(again.fragment).toBe(plain.fragment); // neither leaves anything in the other
				expect(again.vertex).toBe(plain.vertex);
				const shadow = new W.MeshBasicNodeMaterial();
				shadow.positionNode = nodes.positionNode;
				const numbers = (s) => (s.match(/struct renderStruct[\s\S]*?\}|struct objectStruct[\s\S]*?\}/g) ?? []).join().split(',').length;
				expect(numbers(wgsl(shadow, h.mesh.geometry).vertex)).toBeGreaterThan(numbers(wgsl(Object.assign(new W.MeshBasicNodeMaterial(), { positionNode: nodes.positionNode, plainHair: true }), h.mesh.geometry).vertex));
			}
			h.dispose();
		});
		it('one more light adds little to it, long or not', () => {
			const h = grown();
			const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms);
			for (const plain of [true, false]) {
				const [one, two, three] = [1, 2, 3].map((n) => text(nodes, plain, n, h.mesh.geometry).fragment);
				expect(three.length - two.length).toBeLessThan(11000); // it was 20000
				expect(three.split('13.7, 29.3').length - two.split('13.7, 29.3').length).toBeLessThanOrEqual(1); // (the line's own numbers once; a dry hair's glints are asked of each light)
				expect(one.length).toBeLessThan(two.length);
			}
			h.dispose();
		});
		it('hair that gets long: its program is made beside the drawing, and it keeps it', async () => {
			const h = grown(), scene = new THREE.Scene();
			h.mesh.strandUniforms.hsFalls.value = 0;
			scene.add(h.mesh);
			const fx = createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
			fx.scan();
			const plain = h.mesh.material.customProgramCacheKey();
			expect(h.mesh.material.plainHair).toBe(true);
			expect(fx.handJobs(async () => {})).toHaveLength(0);
			h.mesh.strandUniforms.hsFalls.value = 1;
			const made = [];
			const [job] = fx.handJobs(async (o) => void made.push(o.material.customProgramCacheKey()));
			await job.prepare();
			expect(h.mesh.material.customProgramCacheKey()).toBe(plain);
			job.put();
			expect(h.mesh.material.plainHair).toBe(false);
			expect([h.mesh.material.customProgramCacheKey()]).toEqual(made);
			expect(made[0]).not.toBe(plain);
			h.mesh.strandUniforms.hsFalls.value = 0;
			expect(fx.handJobs(async () => {})).toHaveLength(0);
			job.drop();
			fx.undo();
			expect(h.mesh.material.plainHair).toBeUndefined();
			// long from the start: no other program first
			h.mesh.strandUniforms.hsFalls.value = 1;
			fx.scan();
			expect(h.mesh.material.plainHair).toBe(false);
			h.dispose();
		});
	});
	// cine-colour-cost: every head paid for the colours by hand, 0.24 ms a picture with five long heads
	describe('colours by hand', () => {
		const maps = (vertex) => (vertex.match(/: texture_2d<f32>/g) ?? []).length;
		const view = (scene) => createFxCover({ W, T, scene, glCanvas: { width: 100, height: 100 } });
		/** a head with a painted scalp in the scene */
		const scalp = (has) => {
			const head = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshStandardMaterial());
			const v = { hrMid: new THREE.Vector3(), hrSide: new THREE.Vector3(1, 0, 0), hrDown: new THREE.Vector3(0, -1, 0), hrCap: new THREE.Vector4(0.5, 1, 0.5, 2), hrSpan: new THREE.Vector2(0.5, 1), hrOwn: new THREE.Vector4(0.8, 0.1, 0.1, 1), hrA: new THREE.Vector4(1, 0.1, 0.04, 200), hrB: new THREE.Vector4(1, 1, 1, 0), hrSoak: 0, hrBare: 0 };
			const raw = { ...Object.fromEntries(Object.entries(v).map(([k, value]) => [k, { value }])), hrNapeMap: { value: napePicture() }, ...handUniforms() };
			raw.hrMapAt.has = has;
			addDeformer(head, 'hair', { kind: 'hair', prefix: 'hr', key: 'hair1', decl: '', vertex: '', fragment: (x) => x, uniforms: raw }, { slots: true });
			return { head, raw };
		};
		it('hair without any does not read them, hair with some does', () => {
			const h = grown();
			for (const lines of [false, true]) {
				const { wide, ...nodes } = strandNodes({ W, T }, h.mesh.strandUniforms, lines);
				const text = (handColours) => wgsl(Object.assign(new THREE.MeshStandardMaterial(), nodes, { handColours }), h.mesh.geometry);
				const [plain, hand, again] = [text(false), text(true), text(false)];
				expect(again.vertex).toBe(plain.vertex); // one set of nodes, and neither program leaves anything in the other
				expect(again.fragment).toBe(plain.fragment);
				// its shadow and the outline of what is selected draw it with a material of their own: the same program before and after
				const other = new W.MeshBasicNodeMaterial();
				other.positionNode = nodes.positionNode;
				expect(wgsl(other, h.mesh.geometry).vertex).not.toContain('2.51327');
				expect(maps(hand.vertex)).toBe(maps(plain.vertex) + 1);
				expect(plain.vertex).not.toContain('2.51327');
				expect(hand.vertex).toContain('2.51327');
				expect(plain.vertex.length).toBeLessThan(hand.vertex.length);
			}
			h.dispose();
		});
		it('a head without any gets the plain programs, one that is loaded with some never does', () => {
			for (const has of [false, true]) {
				const h = grown(), s = scalp(has);
				h.mesh.strandUniforms.hsMapAt.has = has;
				const scene = new THREE.Scene();
				scene.add(h.mesh, s.head);
				const fx = view(scene);
				fx.scan();
				expect(wgsl(h.mesh.material, h.mesh.geometry).vertex.includes('2.51327')).toBe(has);
				expect(wgsl(s.head.material, s.head.geometry).fragment.includes('2.51327')).toBe(has);
				expect(fx.handJobs(async () => {})).toHaveLength(0); // nothing is made beside the drawing, with or without
				h.dispose();
			}
		});
		it('the first colour: made under the key the head then asks for, plain till then, and kept when the colours go', async () => {
			const h = grown(), s = scalp(false);
			const scene = new THREE.Scene();
			scene.add(h.mesh, s.head);
			const fx = view(scene);
			fx.scan();
			const before = [h.mesh, s.head].map((o) => ({ key: o.material.customProgramCacheKey(), colour: o.material.colorNode, place: o.material.positionNode, version: o.material.version }));
			h.mesh.strandUniforms.hsMapAt.value.x = s.raw.hrMapAt.value.x = 1;
			fx.scan();
			const made = [];
			const jobs = fx.handJobs(async (o) => void made.push(o));
			expect(jobs).toHaveLength(2);
			for (const j of jobs) await j.prepare();
			[h.mesh, s.head].forEach((o, i) => {
				expect(o.material.customProgramCacheKey()).toBe(before[i].key);
				expect(o.material.version).toBe(before[i].version);
			});
			for (const j of jobs) j.put();
			/** what three tells programs apart by, in its order (RenderObject.js getMaterialCacheKey) */
			const key = (m) => m.customProgramCacheKey() + Object.entries(m).filter(([k]) => !/^(is[A-Z]|_)|^(visible|version|uuid|name|opacity|userData|iridescenceThicknessRange)$/.test(k)).map(([k, v]) => k + (v && typeof v === 'object' ? (v.isNode ? v.id : '{}') : String(v))).join();
			for (const o of [h.mesh, s.head]) {
				const twin = made.find((t) => t.geometry === o.geometry);
				expect(twin.material).not.toBe(o.material);
				expect(key(twin.material)).toBe(key(o.material));
			}
			[h.mesh, s.head].forEach((o, i) => {
				expect(o.material.customProgramCacheKey()).not.toBe(before[i].key);
				expect(o.material.positionNode).toBe(before[i].place); // its shadow and its outline keep the program they have
				expect(o.material.colorNode).toBe(before[i].colour); // and what the rain laid over it stays
			});
			expect(wgsl(h.mesh.material, h.mesh.geometry).vertex).toContain('2.51327');
			expect(wgsl(s.head.material, s.head.geometry).fragment).toContain('2.51327');
			h.mesh.strandUniforms.hsMapAt.value.x = s.raw.hrMapAt.value.x = 0;
			const versions = [h.mesh, s.head].map((o) => o.material.version);
			fx.scan();
			expect(fx.handJobs(async () => {})).toHaveLength(0);
			expect([h.mesh, s.head].map((o) => o.material.version)).toEqual(versions);
			for (const j of jobs) j.drop();
			// and the standard view gets its material back
			fx.undo();
			for (const k of ['handColours', 'colorNode', 'positionNode']) expect(h.mesh.material[k]).toBeUndefined();
			h.dispose();
		});
		it('a head that goes, or gets wet, while they are made', async () => {
			const h = grown();
			const scene = new THREE.Scene();
			scene.add(h.mesh);
			const fx = view(scene);
			fx.scan();
			h.mesh.strandUniforms.hsMapAt.value.x = 1;
			const [job] = fx.handJobs(async () => {});
			await job.prepare();
			expect(job.stale()).toBe(false);
			h.mesh.material.needsUpdate = true;
			expect(job.stale()).toBe(true);
			scene.remove(h.mesh);
			fx.scan();
			job.put();
			expect(h.mesh.material.positionNode).toBeUndefined();
			job.drop();
			h.dispose();
		});
	});
});
