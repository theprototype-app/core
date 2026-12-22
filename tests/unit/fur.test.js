// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { furOf, furPresetOf, furStart, furGovernor, FUR_PRESETS, FUR_DEFAULTS, FUR_LEVELS } from '../../src/lib/fur/furCore.js';
import { growCoat, nearestTuft, weldNormals, layOn, share } from '../../src/lib/fur/coatCore.js';
import { coatVertex, coatFragment, shellVertex, shellFragment } from '../../src/lib/fur/furShader.js';

describe('the record', () => {
	it('clamps what a peer or a file says', () => {
		expect(furOf(null)).toBe(null);
		expect(furOf([1])).toBe(null);
		expect(furOf({})).toEqual({ ...FUR_DEFAULTS });
		const f = furOf({ kind: 'x', length: 1e9, density: NaN, lie: -4, comb: '__proto__', color: 'url(x)', tip: '#ABCDEF', extra: 1 });
		expect(f).toMatchObject({ kind: 'fur', length: 0.5, density: FUR_DEFAULTS.density, lie: 0, comb: 'back', color: null, tip: '#abcdef' });
		expect('extra' in f).toBe(false);
	});
	it('knows its presets', () => {
		for (const p of FUR_PRESETS) expect(furPresetOf(p.fur)).toBe(p.value);
		expect(furPresetOf({ ...FUR_PRESETS[0].fur, lie: 0.123 })).toBe('');
		expect(furPresetOf(undefined)).toBe('none');
	});
});

describe('levels', () => {
	it('a headset grows none, a phone nobody measured is a simple one', () => {
		expect(furStart('quest', 'Adreno (TM) 740')).toBe('off');
		expect(furStart('phone', 'ANGLE (Qualcomm, Adreno (TM) 840, OpenGL ES 3.2)')).toBe('low');
		expect(furStart('phone', 'Adreno (TM) 750')).toBe('simple');
		expect(furStart('phone', '')).toBe('simple');
		expect(FUR_LEVELS.off.coats).toBe(0);
	});
	it('drops while frames stay slow, not for one hitch, and stops at off', () => {
		const g = furGovernor('low');
		for (let i = 0; i < 300; i++) g.frame(16);
		g.frame(200);
		for (let i = 0; i < 300; i++) g.frame(16);
		expect(g.level).toBe('low');
		for (let i = 0; i < 1000; i++) g.frame(60);
		expect(g.level).toBe('off');
	});
});

describe('the coat', () => {
	const g = new THREE.BoxGeometry(1, 1, 1);
	const s = { position: g.attributes.position.array, normal: g.attributes.normal.array, uv: g.attributes.uv.array, index: g.index.array };
	const o = { count: 3000, seed: 1, painted: null, way: [0, 0, -1], thin: false, perTuft: 20 };
	it('covers the mesh, the same on every screen', () => {
		const a = growCoat(s, o);
		expect(a.count).toBe(3000);
		expect(a.root).toEqual(growCoat(s, o).root);
		for (const k of ['root', 'normal', 'lay', 'tuft', 'rand']) expect(a[k].every(Number.isFinite)).toBe(true);
	});
	it('grows none where the painted length is 0', () => {
		const painted = new Float32Array(g.attributes.position.count * 4);
		for (let i = 0; i < painted.length; i += 4) painted.set([0, 1, 0, s.position[(i / 4) * 3 + 1] > 0 ? 1 : 0], i);
		const a = growCoat(s, { ...o, painted, thin: true });
		expect(a.count).toBeGreaterThan(500);
		expect(a.count).toBeLessThan(2000);
	});
	it('short coats have fewer long hairs', () => expect([share(0), share(0.2) < 0.4, share(1)]).toEqual([0, true, 1]));
	it('the grid finds the same tuft as asking every one', () => {
		const p = Float32Array.from({ length: 1500 }, (_, i) => Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1));
		const got = nearestTuft(p, 40, 500);
		for (let i = 0; i < 500; i++) {
			const d = (j) => Math.hypot(p[j * 3] - p[i * 3], p[j * 3 + 1] - p[i * 3 + 1], p[j * 3 + 2] - p[i * 3 + 2]);
			let best = 0;
			for (let j = 1; j < 40; j++) if (d(j) < d(best)) best = j;
			expect(d(got[i])).toBeCloseTo(d(best), 6);
		}
	});
	it('a box has no seam, and fur lies along the skin', () => {
		const n = weldNormals(s.position, s.normal);
		expect(Math.abs(n[0])).toBeCloseTo(Math.sqrt(1 / 3), 4);
		expect(layOn([0, 0, 1], [0, 0, -1]).every(Number.isFinite)).toBe(true);
	});
});

it('every place in three\'s shader the coat hooks into is still there', () => {
	const { vertexShader: v, fragmentShader: f } = THREE.ShaderLib.physical;
	for (const s of [coatVertex(v, true), shellVertex(v)]) expect(s).toMatch(/hsStrand\(\);\nvec3 objectNormal = hsN;[\s\S]*vec3 transformed = hsP;/);
	expect(coatVertex(THREE.ShaderLib.depth.vertexShader, false)).toContain('vec3 transformed = hsP;');
	for (const s of [coatFragment(f), shellFragment(f)]) {
		expect(s).toContain('fuTip.a');
		expect(s).toContain('hrOpen = mix(');
	}
	expect(shellFragment(f)).toContain('diffuseColor.a = fuCover;');
	expect(shellFragment(f)).not.toContain('vHsR');
});
