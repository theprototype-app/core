// @ts-nocheck: plain fixtures
// Long hair: where it grows, the guides' motion (length kept, off the head, wind, wet), and the strands' shader on three's own.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { POINTS, scatterRoots, pickGuides, nearestThree, fieldOf, fieldAt, hairline, combAt, guidesOf, combGuides, stepGuides } from '../../src/lib/hair/strandsCore.js';
import { strandFragment, strandVertex } from '../../src/lib/hair/hairShader.js';
import { growHair } from '../../src/lib/hair/hairStrands.js';
import { hairOf, hairStyleOf, hairPresetOf, HAIR_STYLES } from '../../src/lib/hair/hairCore.js';

const ball = () => {
	const g = new THREE.SphereGeometry(0.5, 32, 24);
	return { position: g.attributes.position.array, normal: g.attributes.normal.array, uv: g.attributes.uv.array, index: g.index.array };
};
const all = () => true;
const MOVE = { hold: 0.2, gravity: 1, damping: 2, wind: [0, 0, 0], gap: 0.02 };

function head(count = 24, length = 1) {
	const roots = scatterRoots(ball(), 2000, 7, (x, y) => y > 0);
	const ids = pickGuides(roots, count);
	const field = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
	const g = guidesOf(ids.length);
	const to = new Float32Array(ids.length * 16);
	const place = (x) => {
		for (let i = 0; i < ids.length; i++) to.set(new THREE.Matrix4().makeTranslation(x, 2, 0).elements, i * 16);
	};
	const back = () => {
		const out = new Float32Array(to.length);
		for (let i = 0; i < ids.length; i++) out.set(new THREE.Matrix4().fromArray(to, i * 16).invert().elements, i * 16);
		return out;
	};
	place(0);
	combGuides(g, roots, ids, to, back(), field, { length, hold: 0.2, down: [0, -1, 0], gap: 0.02, height: 1, comb: (x, y, z) => combAt('down', x, z) }, length / (POINTS - 1));
	const run = (n, p = {}) => {
		const b = back();
		for (let i = 0; i < n; i++) stepGuides(g, to, b, field, { ...MOVE, ...p }, 1 / 90);
	};
	const tips = () => Array.from({ length: g.count }, (_, i) => [...g.points.subarray(((i + 1) * POINTS - 1) * 3, (i + 1) * POINTS * 3)]);
	return { g, run, tips, place, count: ids.length };
}
const mean = (list, k) => list.reduce((s, p) => s + p[k], 0) / list.length;

describe('a head scaled unevenly', () => {
	it('firm hair stands straight on every side of it', () => {
		const roots = scatterRoots(ball(), 2000, 7, (x, y) => y > 0);
		const ids = pickGuides(roots, 40);
		const field = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
		const g = guidesOf(ids.length);
		const m = new THREE.Matrix4().makeScale(0.8, 1, 0.9);
		const [to, back] = [m, m.clone().invert()].map((e) => Float32Array.from({ length: ids.length * 16 }, (_, i) => e.elements[i % 16]));
		combGuides(g, roots, ids, to, back, field, { length: 0.4, hold: 1, down: [0, -1, 0], gap: 0.02, height: 1, comb: (x, y, z) => combAt('back', x, z) }, (0.4 * Math.cbrt(0.72)) / (POINTS - 1));
		for (let i = 0; i < 200; i++) stepGuides(g, to, back, field, { ...MOVE, hold: 1 }, 1 / 90);
		// how far the hair goes, against how long it is: 1 is a straight line
		const straight = ids.map((_, i) => {
			const at = (k) => new THREE.Vector3().fromArray(g.points, (i * POINTS + k) * 3);
			let long = 0;
			for (let k = 1; k < POINTS; k++) long += at(k).distanceTo(at(k - 1));
			return at(0).distanceTo(at(POINTS - 1)) / long;
		});
		expect(Math.min(...straight)).toBeGreaterThan(0.97);
	});
});

describe('where hair grows', () => {
	it('only where it may, evenly, the same each time', () => {
		const a = scatterRoots(ball(), 500, 7, (x, y) => y > 0.1);
		expect(a.count).toBe(500);
		for (let i = 0; i < a.count; i++) expect(a.at[i * 3 + 1]).toBeGreaterThan(0.1);
		expect(scatterRoots(ball(), 500, 7, (x, y) => y > 0.1).at).toEqual(a.at);
		const left = [...Array(100).keys()].filter((i) => a.at[i * 3] < 0).length;
		expect(left).toBeGreaterThan(30); // the first part of the list is spread too
		expect(left).toBeLessThan(70);
	});
	it('nothing to grow on is nothing, not a crash', () => {
		expect(scatterRoots({ position: [], normal: [], uv: null, index: null }, 10, 1, all).count).toBe(0);
		expect(scatterRoots(ball(), 10, 1, () => false).count).toBe(0);
		expect(pickGuides({ count: 0 }, 5)).toEqual([]);
	});
	it('a face stays free when the hair is combed back', () => {
		expect((0.4 <= hairline(0.6, 'back', 1))).toBe(false);
		expect((0.4 <= hairline(0.6, 'back', -1))).toBe(true);
		expect((0.4 <= hairline(0.6, 'down', 1))).toBe(true);
	});
	it('a parting ends at the crown: the back stays closed', () => {
		expect(combAt('parted', 0.01, 0.1)[0] - combAt('parted', -0.01, 0.1)[0]).toBeGreaterThan(2);
		expect(combAt('parted', 0.01, -0.35)[0] - combAt('parted', -0.01, -0.35)[0]).toBeLessThan(0.1);
	});
	it('three guides share a strand, the nearest first', () => {
		const out = [];
		nearestThree([0, 0, 0, 1, 0, 0, 5, 0, 0, 9, 0, 0], 4, 0.9, 0, 0, out);
		expect(out.slice(0, 3)).toEqual([1, 0, 2]);
		expect(out[3] + out[4] + out[5]).toBeCloseTo(1);
		nearestThree([0, 0, 0], 1, 0.9, 0, 0, out);
		expect(out[3]).toBeCloseTo(1);
		expect(out.every(Number.isFinite)).toBe(true);
	});
});

describe('the guides', () => {
	it('the field knows inside from outside', () => {
		const f = fieldOf(scatterRoots(ball(), 700, 3, all), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
		const out = [];
		expect(fieldAt(f, 0, 0, 0, out)[0]).toBeLessThan(-0.4);
		expect(fieldAt(f, 0.55, 0, 0, out)[0]).toBeCloseTo(0.05, 1);
		expect(out[1]).toBeGreaterThan(0.95);
		expect(fieldAt(f, 9, 0, 0, out)[0]).toBeGreaterThan(1);
	});
	it('hangs, keeps its length and stays out of the head', () => {
		const h = head();
		h.run(300);
		const P = h.g.points;
		let long = 0;
		for (let i = 0; i < h.count; i++)
			for (let k = 1; k < POINTS; k++) {
				const q = (i * POINTS + k) * 3;
				long = Math.max(long, Math.hypot(P[q] - P[q - 3], P[q + 1] - P[q - 2], P[q + 2] - P[q - 1]) / h.g.step);
				expect(Math.hypot(P[q], P[q + 1] - 2, P[q + 2])).toBeGreaterThan(0.45);
			}
		expect(long).toBeLessThan(1.25);
		expect(mean(h.tips(), 1)).toBeLessThan(2 - 0.3);
	});
	it('lags behind a moving head, then comes to rest with it', () => {
		const h = head();
		h.run(200);
		const from = mean(h.tips(), 0);
		h.place(0.4);
		h.run(4);
		expect(mean(h.tips(), 0) - from).toBeLessThan(0.3);
		h.run(400);
		expect(mean(h.tips(), 0) - from).toBeCloseTo(0.4, 1);
	});
	it('a cut leaves each guide its own length, and the simulation keeps it', () => {
		const h = head();
		h.g.cut.fill(1);
		h.g.cut[0] = 0.5;
		h.run(120);
		const long = (i) => {
			let sum = 0;
			for (let k = 1; k < POINTS; k++) {
				const o = (i * POINTS + k) * 3;
				sum += Math.hypot(h.g.points[o] - h.g.points[o - 3], h.g.points[o + 1] - h.g.points[o - 2], h.g.points[o + 2] - h.g.points[o - 1]);
			}
			return sum;
		};
		expect(long(0) / long(1)).toBeCloseTo(0.5, 1);
	});
	it('blows with the wind', () => {
		const h = head();
		h.run(200);
		const from = mean(h.tips(), 0);
		h.run(200, { wind: [6, 0, 0] });
		expect(mean(h.tips(), 0) - from).toBeGreaterThan(0.05);
	});
	it('stays finite whatever it is told', () => {
		const h = head();
		h.run(200, { wind: [4000, -4000, 4000], hold: 1, damping: 100 });
		expect(h.g.points.every(Number.isFinite)).toBe(true);
	});
});

describe('the strands', () => {
	it('the shader goes into three\'s physical and depth shaders', () => {
		const v = strandVertex(THREE.ShaderLib.physical.vertexShader, true);
		for (const s of ['hsStrand();\nvec3 objectNormal = hsN;', 'vec3 transformed = hsP;', 'vHsK = hsK;', 'worldPosition.xyz += normalize(hsN)']) expect(v).toContain(s);
		const d = strandVertex(THREE.ShaderLib.depth.vertexShader, false);
		expect(d.match(/hsStrand\(\);/g).length).toBe(1);
		expect(d).toContain('vec3 transformed = hsP;');
		const f = strandFragment(THREE.ShaderLib.physical.fragmentShader);
		expect(f).toContain('#define TP_HAIR_STRANDS');
		expect(f).toContain('#define RE_Direct RE_Direct_Hair');
		expect(f).not.toContain('vHrFlow'); // the look's own varyings
	});
	it('a head grows them; density and the level say how many', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial({ color: '#803010' }));
		const pc = growHair(m, m, hairOf({ length: 1, density: 1 }), 'pc', 1);
		const quest = growHair(m, m, hairOf({ length: 1, density: 1 }), 'quest', 1);
		expect(pc.debug().strands).toBe(42000);
		expect(quest.debug().strands).toBe(3500);
		expect(pc.mesh.material.color.getHexString()).toBe('803010');
		expect(pc.mesh.userData.local).toBe(true);
		pc.dispose();
		quest.dispose();
		expect(growHair(new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)), m.material), m, hairOf({ length: 1 }), 'pc', 1)).toBe(null);
	});
	it('every hair belongs to a tuft nearer than its lock, all told', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 32, 24), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ length: 1, comb: 'parted' }), 'quest', 1);
		const { aTuft, aLock } = hair.mesh.geometry.attributes;
		const far = (a) => Array.from({ length: a.count }, (_, i) => Math.hypot(a.getX(i), a.getY(i), a.getZ(i))).reduce((x, y) => x + y) / a.count;
		expect(far(aTuft)).toBeGreaterThan(0);
		expect(far(aTuft)).toBeLessThan(far(aLock) * 0.7);
		expect(new Set(aTuft.array.filter((_, i) => i % 4 === 3)).size).toBeGreaterThan(100);
		hair.dispose();
	});
	it('a head made bigger has longer hair', () => {
		const m = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial());
		const hair = growHair(m, m, hairOf({ length: 1 }), 'quest', 1);
		const clock = vi.spyOn(performance, 'now');
		const show = (time) => {
			clock.mockReturnValue(time);
			m.updateMatrixWorld(true);
			hair.mesh.onBeforeRender({ getRenderTarget: () => ({ height: 600 }) }, null, new THREE.PerspectiveCamera());
		};
		const far = () => new THREE.Vector3().fromArray(hair.debug().tip).length();
		for (let i = 1; i < 60; i++) show(i * 30);
		const small = far();
		m.scale.setScalar(2);
		for (let i = 60; i < 200; i++) show(i * 30);
		clock.mockRestore();
		expect(far()).toBeGreaterThan(small * 1.7);
		hair.dispose();
	});
	it('styles are known again, and a look is still itself with strands on', () => {
		for (const s of HAIR_STYLES) expect(hairStyleOf({ ...s.hair })).toBe(s.value);
		expect(hairPresetOf({ length: 1, comb: 'back' })).toBe('natural');
		expect(hairOf({ length: 1e9, comb: 'x', cover: -1 })).toMatchObject({ length: 4, comb: 'down', cover: 0.05 });
	});
});
