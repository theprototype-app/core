// @ts-nocheck: plain fixtures
// Hair looks: the record's clamps, the clone they draw through, the shader that goes in, and what water does to a bone chain.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { vi } from 'vitest';
vi.mock('$lib/geometries.svelte', () => ({}));
import { hairOf, hairNumbers, hairPreset, hairPresetOf, HAIR_DEFAULTS, HAIR_PRESETS } from '../../src/lib/hair/hairCore.js';
import { hairFragment } from '../../src/lib/hair/hairShader.js';
import { scanHair, hairDebug, handProgram } from '../../src/lib/hair/hairRuntime.js';
import { colourRegion, emptyMap, writeMap } from '../../src/lib/hair/hairMap.js';
import { wetSpring } from '../../src/lib/weather/rainMath.js';
import { addDeformer, deformersOf } from '../../src/lib/vertexDeform.js';

const FRAG = THREE.ShaderLib.physical.fragmentShader;
const mesh = (material = new THREE.MeshStandardMaterial({ color: '#552200' })) => new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), material);
const compiled = (material) => {
	const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: FRAG };
	material.onBeforeCompile(shader, null);
	return shader;
};

describe('the record', () => {
	it('clamps what a peer or a file says', () => {
		expect(hairOf(null)).toBe(null);
		expect(hairOf('x')).toBe(null);
		expect(hairOf([1])).toBe(null);
		expect(hairOf({})).toEqual(HAIR_DEFAULTS);
		const h = hairOf({ shine: 9, spread: -1, shift: NaN, tint: 'url(x)', strands: 1e9, variation: '1', soft: Infinity, clump: 2, along: '__proto__', junk: 1 });
		expect(h).toEqual({ ...HAIR_DEFAULTS, shine: 1, spread: 0, strands: 2000, clump: 1 });
		expect(hairOf({ tint: '#FFaa00' }).tint).toBe('#ffaa00');
	});
	it('knows its presets, whatever way the hair grows', () => {
		for (const p of HAIR_PRESETS) {
			expect(hairOf(p.hair)).toEqual(p.hair);
			expect(hairPresetOf({ ...p.hair, along: 'v' })).toBe(p.value);
		}
		expect(hairPresetOf(undefined)).toBe('none');
		expect(hairPresetOf({ shine: 0.123 })).toBe('');
		expect(hairPreset('nope')).toBe(null);
	});
	it('Deep colour is the natural look with about a third of its shine, and the default stays', () => {
		expect(hairPreset('deep')).toEqual({ ...HAIR_DEFAULTS, shine: 0.3 });
		expect(hairNumbers(hairPreset('deep')).a[0] / hairNumbers(HAIR_DEFAULTS).a[0]).toBeCloseTo(0.36, 2);
		expect(hairPresetOf(HAIR_DEFAULTS)).toBe('natural');
	});
	it('the lobe never gets narrow enough to sparkle', () => {
		expect(hairNumbers(hairOf({ spread: 0 })).a[1]).toBeGreaterThanOrEqual(0.05);
	});
});

describe('the shader', () => {
	it('goes into three\'s physical shader at both places, and only there', () => {
		const out = hairFragment(FRAG, false);
		expect(out).toContain('#define TP_HAIR\n');
		expect(out).not.toContain('#define TP_HAIR_LOW');
		expect(out.indexOf('#include <lights_physical_pars_fragment>')).toBeLessThan(out.indexOf('#define RE_Direct RE_Direct_Hair'));
		expect(out.indexOf('hrT = normalize(hrT')).toBeLessThan(out.indexOf('#include <lights_fragment_begin>'));
		expect(out.match(/#include <lights_fragment_begin>/g).length).toBe(1);
		expect(hairFragment(FRAG, true)).toContain('#define TP_HAIR_LOW');
	});
	it("a crop's scalp is marked for the corner shadows as its hair is, on a phone nothing is", () => {
		const src = FRAG + '\n#include <dithering_fragment>';
		expect(hairFragment(src, false)).toMatch(/dithering_fragment>\n\tif \(hrMark < 1\.0 && hrCap\.w > 1\.3 && hrCap\.w < 1\.4\) gl_FragColor\.a \*=/);
		expect(hairFragment(src, false)).toContain('uniform float hrMark;');
		expect(hairFragment(src, true)).not.toContain('hrMark');
	});
	it('a head reads the shadow of its hair softly, on a phone nothing changes', () => {
		const src = '#include <shadowmap_pars_fragment>\n' + FRAG;
		const out = hairFragment(src, false);
		expect(out).toContain('cascadeShadow = hrGetShadow(');
		const soft = out.slice(out.indexOf('float hrGetShadow('), out.indexOf('#define hrGetShadow getShadow'));
		expect(soft.match(/textureLod\(/g)).toHaveLength(16);
		expect(soft).not.toMatch(/\bfor\b|\btexture\(/);
		expect(out.indexOf('float getShadow(')).toBeLessThan(out.indexOf('#define getShadow hrGetShadow'));
		expect(out.indexOf('#define getShadow hrGetShadow')).toBeLessThan(out.indexOf('#include <lights_fragment_begin>'));
		expect(hairFragment(src, true)).toContain('#include <shadowmap_pars_fragment>');
		expect(hairFragment(src, true)).not.toContain('hrGetShadow');
		// its reads weigh 52 each way, and lie the same way round the point asked for
		for (const s of [0, 0.3, 0.5, 1]) {
			const w = [6 - 5 * s, 28 - 11 * s, 17 + 11 * s, 1 + 5 * s], at = [5 - 4 * s, 16 - 4 * s, 5 + 7 * s, s].map((v, i) => v / w[i] + [-3.5, -1.5, 0.5, 2.5][i]);
			expect(w.reduce((a, b) => a + b)).toBeCloseTo(52);
			expect(w.reduce((a, v, i) => a + v * at[i], 0) / 52).toBeCloseTo(s - 0.5);
		}
	});
	it('three still has the pieces it stands on', () => {
		const C = THREE.ShaderChunk;
		for (const name of ['RE_Direct_Physical', 'RE_IndirectSpecular_Physical', 'diffuseContribution']) expect(C.lights_physical_pars_fragment).toContain(name);
		expect(C.envmap_physical_pars_fragment).toContain('vec3 getIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness )');
		expect(C.skinnormal_vertex).toContain('skinMatrix');
	});
});

describe('the runtime', () => {
	let root;
	beforeEach(() => (root = new THREE.Group()));
	afterEach(() => scanHair(null));

	it('covers every mesh inside, the nearest record wins, and lets go again', () => {
		const head = new THREE.Group();
		const [a, b] = [mesh(), mesh()];
		const plain = b.material;
		head.userData.hair = { shine: 1 };
		b.userData.hair = { shine: 0 };
		head.add(a, b);
		const out = mesh();
		root.add(head, out);
		scanHair(root);
		expect(hairDebug().map((x) => x.a[0])).toEqual([4, 0]);
		expect(deformersOf(out)).toEqual([]);
		const s = compiled(a.material);
		expect(s.fragmentShader).toContain('RE_Direct_Hair');
		expect(s.vertexShader).toContain('vHrFlow =');
		expect(s.uniforms.hrA.value.x).toBe(4);
		delete head.userData.hair;
		delete b.userData.hair;
		scanHair(root);
		expect(b.material).toBe(plain);
		expect(hairDebug()).toEqual([]);
	});
	it('leaves materials alone that are not lit physically', () => {
		const m = mesh(new THREE.MeshBasicMaterial());
		m.userData.hair = {};
		root.add(m);
		scanHair(root);
		expect(m.material.type).toBe('MeshBasicMaterial');
		expect(hairDebug()).toEqual([]);
	});
	it('falls down the object, not the mesh inside it', () => {
		const head = new THREE.Group();
		const m = mesh();
		m.rotation.x = Math.PI / 2; // a mesh made lying down
		head.add(m);
		head.userData.hair = {};
		root.add(head);
		scanHair(root);
		const down = new THREE.Vector3().fromArray(hairDebug()[0].down).applyQuaternion(m.quaternion);
		expect(down.y).toBeCloseTo(-1);
		expect(hairDebug()[0].span[1]).toBeGreaterThan(1.7);
	});
	it('shares the one clone with a sway or a wetness', () => {
		const m = mesh();
		m.userData.hair = {};
		root.add(m);
		addDeformer(m, 'wet', { kind: 'wet', prefix: 'wo', key: 'wetown2', decl: '', vertex: '#include <begin_vertex>', fragment: '#define TP_WET_OWN\nuniform vec3 woOwn;\n', uniforms: { woOwn: { value: new THREE.Vector2(1, 1) } } });
		scanHair(root);
		expect(deformersOf(m)).toEqual(['wet', 'hair']);
		const s = compiled(m.material);
		expect(s.fragmentShader).toContain('#define TP_WET_OWN');
		expect(s.fragmentShader).toContain('#define TP_HAIR');
	});
});

describe('water on a bone chain', () => {
	const p = { stiffness: 100, damping: 0.1, gravity: 0.3, maxOffset: 0.4, windFollow: 1 };
	it('dry is untouched', () => expect(wetSpring(p, 0)).toBe(p));
	it('soaked hangs heavier, slower, shorter, and out of the wind', () => {
		const w = wetSpring(p, 1);
		expect(w.gravity).toBeGreaterThan(p.gravity);
		expect(w.damping).toBeGreaterThan(p.damping);
		expect(w.stiffness).toBeLessThan(p.stiffness);
		expect(w.maxOffset).toBeLessThan(p.maxOffset);
		expect(w.windFollow).toBeCloseTo(0.35);
	});
});

describe('a tuned style keeps its name', () => {
	it('says which one it came from', async () => {
		const { hairStyleWords, HAIR_STYLES } = await import('../../src/lib/hair/hairCore.js');
		const style = (v) => HAIR_STYLES.find((s) => s.value === v).hair;
		expect(hairStyleWords(null)).toBe('none');
		for (const { value, hair } of HAIR_STYLES.slice(1)) expect(hairStyleWords(hair)).toBe(value);
		expect(hairStyleWords({ ...style('bob'), length: 1.3 })).toBe('custom (bob, tuned)');
		expect(hairStyleWords({ ...style('curly'), hold: 0.2 })).toBe('custom (curly, tuned)');
	});
});

describe('a scalp\'s program that reads colours by hand', () => {
	const has = (m) => 'HS_HAND' in m.defines;
	it('is all there is of them in the text: without it no map, no layers', () => {
		const text = hairFragment(FRAG, true), at = text.indexOf('#ifdef HS_HAND'), other = text.lastIndexOf('#else', text.indexOf('void hrPaint(vec3 own) {}')), end = text.indexOf('#endif', other);
		expect(text.slice(at, other)).toContain('hmAll(');
		const without = text.slice(0, at) + text.slice(other + 5, end) + text.slice(end + 6);
		expect(without).not.toMatch(/\bhm[A-Z]\w*|\bhrMap/);
		expect(without).toContain('void hrPaint(vec3 own) {}');
	});
	it('comes with a head that has colours from the start, and with no other', () => {
		const root = new THREE.Group(), [plain, colours] = [mesh(), mesh()], map = emptyMap(0.5);
		colourRegion(map, 'all', { colour: '#e6397c' });
		plain.userData.hair = { shine: 0.5 };
		colours.userData.hair = { shine: 0.5, map: writeMap(map) };
		root.add(plain, colours);
		scanHair(root);
		expect(has(plain.material)).toBe(false);
		expect(has(colours.material)).toBe(true);
		scanHair(null);
		expect(has(colours.material)).toBe(false); // hair off: the object's own material again
	});
	it('is made beside the drawing for one that gets its first colour later, and stays when they go', async () => {
		const o = mesh(), m = o.material, e = {}, made = [];
		handProgram(o, e, 0, false);
		expect(has(m)).toBe(false);
		handProgram(o, e, 1, false);
		handProgram(o, e, 1, false); // looked at again before the next picture
		expect(has(m)).toBe(false); // drawn without for now
		let ready;
		const renderer = { getRenderTarget: () => 'view', setRenderTarget() {}, compileAsync: (x) => (made.push(x.material), new Promise((r) => (ready = r))) };
		m.onBeforeRender(renderer, new THREE.Scene(), null);
		m.onBeforeRender(renderer, new THREE.Scene(), null);
		await vi.waitFor(() => expect(made.length).toBe(1));
		expect(made[0]).not.toBe(m);
		expect(has(made[0])).toBe(true);
		expect(made[0].customProgramCacheKey).toBe(m.customProgramCacheKey);
		expect([o.material === m, has(m)]).toEqual([true, false]);
		ready();
		await vi.waitFor(() => expect(has(m)).toBe(true));
		handProgram(o, e, 0, false);
		expect(has(m)).toBe(true);
	});
	it('is made once more when a layer over the first one comes, and the old one draws for that long', async () => {
		const o = mesh(), m = o.material, e = {}, made = [], waits = [];
		const layers = (x) => 'HS_LAYERS' in x.defines;
		const renderer = { getRenderTarget: () => null, setRenderTarget() {}, compileAsync: (x) => (made.push(x.material), new Promise((r) => waits.push(r))) };
		const look = (level) => (handProgram(o, e, level, false), m.onBeforeRender(renderer, new THREE.Scene(), null));
		look(1);
		await vi.waitFor(() => expect(made.length).toBe(1));
		expect([has(made[0]), layers(made[0])]).toEqual([true, false]);
		look(2); // the first highlight, while the first program is on its way
		waits[0]();
		await vi.waitFor(() => expect(has(m)).toBe(true));
		expect(layers(m)).toBe(false);
		look(2);
		await vi.waitFor(() => expect(made.length).toBe(2));
		expect([layers(made[1]), layers(m)]).toEqual([true, false]);
		waits[1]();
		await vi.waitFor(() => expect(layers(m)).toBe(true));
		look(1); // taken back: it keeps it
		expect([layers(m), made.length]).toEqual([true, 2]);
	});
	it('is another one while strands stand on a head with highlights, made beside the drawing both ways', async () => {
		const o = mesh(), m = o.material, e = {}, made = [];
		const which = (x) => ['HS_LAYERS', 'HS_LAID'].filter((d) => d in x.defines).join(' ');
		const renderer = { getRenderTarget: () => null, setRenderTarget() {}, compileAsync: (x) => (made.push(which(x.material)), Promise.resolve()) };
		const look = (laid) => (handProgram(o, e, 2, false, laid), m.onBeforeRender(renderer, new THREE.Scene(), null));
		handProgram(o, e, 2, true, false);
		expect(which(m)).toBe('HS_LAYERS'); // painted hair, its strands are on their way
		look(true);
		expect(which(m)).toBe('HS_LAYERS');
		await vi.waitFor(() => expect(which(m)).toBe('HS_LAID'));
		look(true);
		look(false); // no strands any more
		await vi.waitFor(() => expect(which(m)).toBe('HS_LAYERS'));
		expect(made).toEqual(['HS_LAID', 'HS_LAYERS']);
	});
	it('that comes too late, after another cut, is not put on', async () => {
		const o = mesh(), m = o.material, e = {}, waits = [];
		const renderer = { getRenderTarget: () => null, setRenderTarget() {}, compileAsync: () => new Promise((r) => waits.push(r)) };
		handProgram(o, e, 2, true, false);
		handProgram(o, e, 2, false, true); // strands stand on it
		m.onBeforeRender(renderer, new THREE.Scene(), null);
		await vi.waitFor(() => expect(waits.length).toBe(1));
		handProgram(o, e, 2, false, false); // cut, before that one is ready
		waits[0]();
		await new Promise((r) => setTimeout(r, 20));
		expect(['HS_LAYERS' in m.defines, 'HS_LAID' in m.defines]).toEqual([true, false]);
	});
	it('is asked for again when the material was off the mesh for a moment', async () => {
		const o = mesh(), m = o.material, e = {}, made = [];
		const renderer = { getRenderTarget: () => null, setRenderTarget() {}, compileAsync: (x) => (made.push(x.material), Promise.resolve()) };
		const draw = () => m.onBeforeRender(renderer, new THREE.Scene(), null);
		handProgram(o, e, 1, false);
		draw();
		o.material = new THREE.MeshStandardMaterial(); // before its turn came
		await new Promise((r) => setTimeout(r, 20));
		expect(made.length).toBe(0);
		o.material = m;
		handProgram(o, e, 1, false);
		draw();
		await vi.waitFor(() => expect(has(m)).toBe(true));
		expect(made.length).toBe(1);
	});
});
