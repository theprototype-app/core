// @ts-nocheck: plain fixtures
// What a worker sends back has to be the coat growCoat made: packed small, but every hair in its place and on its bones.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { basisOf, buffersOf, growAll, growShared } from '../../src/lib/fur/furGrow.js';
import { growCoat, nearestTuft } from '../../src/lib/fur/coatCore.js';

const g = new THREE.SphereGeometry(0.5, 16, 12);
const n = g.attributes.position.count;
const job = (more = {}) => ({
	position: g.attributes.position.array.slice(), normal: g.attributes.normal.array.slice(), uv: g.attributes.uv.array.slice(), index: g.index.array, even: null, grass: false, paint: null, rule: null,
	skinIndex: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 === 0 ? 57 : i % 4)), skinWeight: Float32Array.from({ length: n * 4 }, (_, i) => [0.4, 0.3, 0.2, 0.1][i % 4]),
	bones: 60, colour: null, shells: true, fringe: 2, count: 4000, way: [0, -0.35, -1], unit: 0.05, lean: 0, tuft: 0.05, up: null, ...more
});

describe('a coat grown apart', () => {
	it('is the same coat, packed', () => {
		const j = job(), { normal, painted, parts } = basisOf(job());
		const full = growCoat({ position: j.position, normal, uv: j.uv, index: j.index }, { count: j.count, seed: 11, painted, way: j.way, thin: true, parts, unit: j.unit, lean: 0, tuft: j.tuft, up: null });
		const { coat, count, tuft, by, area } = growAll(j);
		expect([count, area]).toEqual([full.count, full.area]);
		expect(coat.aRoot).toEqual(full.root);
		let far = 0;
		for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) far = Math.max(far, Math.abs(coat.aOut[i * 4 + k] / 127 - full.normal[i * 3 + k]), Math.abs(coat.aLay[i * 4 + k] / 127 - full.lay[i * 3 + k]), Math.abs((coat.aTuft[i * 4 + k] / 32767) * tuft - full.tuft[i * 3 + k]) * 1000);
		expect(far).toBeLessThan(0.005);
		expect(by).toBe(255);
		expect([...coat.fuIndex.slice(0, 4)]).toEqual([57, 1, 2, 3]);
		for (let i = 0; i < count; i++) expect(coat.fuWeight[i * 4] + coat.fuWeight[i * 4 + 1] + coat.fuWeight[i * 4 + 2] + coat.fuWeight[i * 4 + 3]).toBe(255);
	});
	it('on a mesh with shapes each hair, its fringe too, says its nearest corner', () => {
		const { coat, soft, count } = growAll(job({ shapes: true }));
		expect(coat.aCorner).toHaveLength(count);
		const p = g.attributes.position;
		const gap = (i, v) => Math.hypot(coat.aRoot[i * 4] - p.getX(v), coat.aRoot[i * 4 + 1] - p.getY(v), coat.aRoot[i * 4 + 2] - p.getZ(v));
		for (let i = 0; i < count; i += 97) expect(gap(i, coat.aCorner[i])).toBeLessThan(0.2);
		expect(soft.aCorner).toHaveLength(soft.aRoot.length / 4);
		expect(growShared(job({ shapes: true })).coat.at.aCorner[1]).toBe(1);
		expect(growAll(job()).coat.aCorner).toBeUndefined();
	});
	it('shares buffers, every value where it is said to be', () => {
		const more = { colour: { array: new Float32Array(n * 3).fill(0.5), size: 3 } };
		const [raw, got] = [growAll(job(more)), growShared(job(more))];
		for (const part of ['coat', 'soft']) {
			const { many, buffers, at } = got[part];
			expect(buffers.length).toBeLessThanOrEqual(7); // and the ribbon itself
			expect(Object.keys(at).sort()).toEqual(Object.keys(raw[part]).sort());
			for (const [name, [k, size, start]] of Object.entries(at)) for (let i = 0; i < many; i += 97) for (let c = 0; c < size; c++) expect(buffers[k].array[i * buffers[k].wide + start + c]).toBe(raw[part][name][i * size + c]);
		}
	});
	it('by body part, no hair is drawn further than it is long, nor to the other side of the body', () => {
		const all = (x) => new Float32Array(n).fill(x);
		const painted = Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 0.2 : i % 4 === 1 ? -1 : 0)); // short hairs, few of them: the next tuft is far
		const c = growCoat({ position: g.attributes.position.array, normal: g.attributes.normal.array, uv: null, index: g.index.array }, { count: 600, seed: 3, painted, way: [0, -1, 0], thin: true, unit: 0.05, lean: 0, tuft: 0.3, up: null, parts: { lock: all(1), close: all(0), hair: null, tone: 0 } });
		expect(c.count).toBeGreaterThan(20);
		for (let i = 0; i < c.count; i++) expect(Math.hypot(c.tuft[i * 3], c.tuft[i * 3 + 1], c.tuft[i * 3 + 2])).toBeLessThanOrEqual(0.8 * c.root[i * 4 + 3] * 0.05 + 1e-6);
	});
	it('painted, a short hair on a thin leg is not stretched to a tuft on the thick one beside it', () => {
		const leg = (x) => new THREE.CylinderGeometry(0.02, 0.02, 0.3, 12, 20).translate(x, 0, 0);
		const two = [leg(0), leg(0.1)];
		const many = two[0].attributes.position.count;
		const join = (name) => Float32Array.from(two.flatMap((l) => [...l.attributes[name].array]));
		const painted = Float32Array.from({ length: many * 8 }, (_, i) => (i % 4 === 3 ? (i < many * 4 ? 1 : 0.1) : i % 4 === 1 ? -1 : 0)); // few hairs on the second: hardly a tuft is its own
		const unit = 0.065;
		const s = { position: join('position'), normal: join('normal'), uv: null, index: Uint32Array.from(two.flatMap((l, k) => [...l.index.array].map((i) => i + k * many))) };
		const c = growCoat(s, { count: 12000, seed: 11, painted, way: [0, -1, 0], thin: true, unit, lean: 0, tuft: unit * 0.38, up: null });
		let [most, thin] = [0, 0];
		for (let i = 0; i < c.count; i++) {
			if (c.root[i * 4 + 3] < 0.5) thin++;
			most = Math.max(most, Math.hypot(...c.tuft.subarray(i * 3, i * 3 + 3)) / (c.root[i * 4 + 3] * unit));
		}
		expect(thin).toBeGreaterThan(20);
		expect(most).toBeLessThanOrEqual(0.801);
	});
	it('takes about half the memory, and every buffer is handed over once', () => {
		const got = growAll(job());
		const bytes = Object.values(got.coat).reduce((s, a) => s + a.byteLength, 0) / got.count;
		expect(bytes).toBeLessThanOrEqual(52);
		const all = buffersOf(growShared(job()));
		expect(new Set(all).size).toBe(all.length);
		expect(got.soft.aSoft.length * 4).toBe(got.soft.aRoot.length);
		expect(got.under.aLay.length).toBe(n * 4);
	});
	it('a skeleton of more than 256 bones keeps its numbers', () => {
		const j = job({ bones: 300 });
		j.skinIndex.fill(299);
		const got = growAll(j);
		expect([got.by, got.coat.fuIndex[0]]).toEqual([65535, 299]);
	});
	it('the nearest tuft is the nearest, wherever one is less than a cell of the grid away', () => {
		let q = 7;
		const p = Float32Array.from({ length: 3000 }, () => (q = (q * 16807) % 2147483647) / 2147483647);
		const got = nearestTuft(p, 100, 1000);
		const d = (a, b) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
		let near = 0;
		for (let i = 0; i < 1000; i++) {
			const best = Math.min(...Array.from({ length: 100 }, (_, k) => d(k, i)));
			if (best > 0.16) continue; // a cell is 1 / sqrt(100 / 3) wide
			near++;
			expect(d(got[i], i)).toBeCloseTo(best, 6);
		}
		expect(near).toBeGreaterThan(700);
	});
});
