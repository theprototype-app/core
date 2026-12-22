// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { refineSheet, normalsOf, quarter, ropeCurve, tubePlan, tubeIndex, writeTube, chainPlan, linkMatrix, linkShape } from '../../src/lib/softbody/softDraw.js';
import { sheet } from '../../src/lib/softbody/clothCore.js';
import { frames, hang } from '../../src/lib/softbody/ropeCore.js';

/** does every triangle face the way its corners' normals point? */
const facing = (p, n, idx) => {
	let bad = 0;
	for (let t = 0; t < idx.length; t += 3) {
		const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
		const u = [0, 1, 2].map((q) => p[b + q] - p[a + q]);
		const v = [0, 1, 2].map((q) => p[c + q] - p[a + q]);
		const x = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
		if (Math.hypot(...x) < 1e-12) continue;
		if (x[0] * (n[a] + n[b] + n[c]) + x[1] * (n[a + 1] + n[b + 1] + n[c + 1]) + x[2] * (n[a + 2] + n[b + 2] + n[c + 2]) <= 0) bad++;
	}
	return bad;
};

describe('the drawn sheet', () => {
	it('a finer flat sheet is the same flat sheet, and keeps the simulated points', () => {
		const s = sheet(2, 1, 5, 4);
		const out = refineSheet(s.positions, 5, 4, new Float32Array(9 * 7 * 3));
		const want = sheet(2, 1, 9, 7).positions;
		for (let i = 0; i < want.length; i++) expect(out[i]).toBeCloseTo(want[i], 5);
	});
	it('a fold is rounded: the points between lie off the straight chord', () => {
		const s = sheet(2, 1, 5, 4);
		for (let i = 0; i < 20; i++) s.positions[i * 3 + 2] = i % 5 === 2 ? 0.3 : 0;
		const out = refineSheet(s.positions, 5, 4, new Float32Array(9 * 7 * 3));
		expect(out[3 * 3 + 2]).toBeGreaterThan(0.16);
		expect(out[4 * 3 + 2]).toBeCloseTo(0.3, 6);
	});
	it('normals of a sheet point one way', () => {
		const s = sheet(2, 1, 5, 4);
		const n = normalsOf(s.positions, s.index, new Float32Array(60));
		for (let i = 2; i < 60; i += 3) expect(n[i]).toBeCloseTo(1, 6);
	});
	it('quarter: four times the triangles, in order, same area, no doubled points', () => {
		const s = sheet(1, 1, 2, 2);
		const q = quarter(s.positions, s.uvs, s.index);
		expect(q.index.length).toBe(24);
		expect(q.positions.length / 3).toBe(9);
		expect(q.uvs.length / 2).toBe(9);
		expect(facing(q.positions, new Float32Array(27).map((_, i) => (i % 3 === 2 ? 1 : 0)), q.index)).toBe(0);
	});
});

describe('the drawn rope', () => {
	const pts = hang([0, 2, 0], [3, 2, 0], 4, 12);
	it('the curve starts and ends on the rope and stays smooth', () => {
		const c = ropeCurve(pts, 60, new Float32Array(180));
		expect([...c.slice(0, 3)]).toEqual([...pts.slice(0, 3)]);
		for (let q = 0; q < 3; q++) expect(c[177 + q]).toBeCloseTo(pts[33 + q], 5);
	});
	for (const [style, low] of [['rope', false], ['rope', true], ['cable', false]])
		it(`${style}${low ? ' on a phone' : ''}: a closed tube of its radius, facing out`, () => {
			const plan = tubePlan(style, 0.02, 4, low);
			const c = ropeCurve(pts, plan.rings, new Float32Array(plan.rings * 3));
			const size = plan.rings * (plan.sides + 1) * 3;
			const [pos, nrm] = [new Float32Array(size), new Float32Array(size)];
			writeTube(c, frames(c), 0.02, plan, pos, nrm);
			const idx = tubeIndex(plan.rings, plan.sides);
			expect(facing(pos, nrm, idx)).toBe(0);
			let far = 0;
			for (let i = 0; i < pos.length / 3; i++) {
				const r = Math.floor(i / (plan.sides + 1)) * 3;
				far = Math.max(far, Math.hypot(pos[i * 3] - c[r], pos[i * 3 + 1] - c[r + 1], pos[i * 3 + 2] - c[r + 2]));
			}
			expect(far).toBeCloseTo(0.02, 4);
		});
	it('strand normals lean the way the surface leans', () => {
		// on a straight rope the true normal is square to the outline: compare with the outline's own slope
		const plan = { ...tubePlan('rope', 0.1, 1, false), sides: 96 }; // many sides, so a chord is the slope
		const straight = Float32Array.from({ length: plan.rings * 3 }, (_, i) => (i % 3 === 0 ? i / 3 / (plan.rings - 1) : 0));
		const size = plan.rings * 97 * 3;
		const [pos, nrm] = [new Float32Array(size), new Float32Array(size)];
		writeTube(straight, frames(straight), 0.1, plan, pos, nrm);
		for (let s = 1; s < 96; s++) {
			const chord = [0, 1, 2].map((q) => pos[(s + 1) * 3 + q] - pos[(s - 1) * 3 + q]);
			const l = Math.hypot(...chord);
			expect(Math.abs(chord.reduce((a, v, q) => a + (v / l) * nrm[s * 3 + q], 0))).toBeLessThan(0.02);
		}
	});
	it('a very long rope stays inside its ring cap and never twists faster than its rings', () => {
		const plan = tubePlan('rope', 0.01, 200, false);
		expect(plan.rings).toBe(700);
		expect((plan.rings - 1) / plan.turns).toBeGreaterThanOrEqual(8);
	});
	it('chain links: true pitch, capped count, right-handed, every second one turned', () => {
		const plan = chainPlan(0.03, 4, false);
		expect(plan.count).toBe(22);
		expect(plan.size).toBeCloseTo(1, 1);
		expect(chainPlan(0.002, 200, true).count).toBe(160);
		const c = ropeCurve(pts, 60, new Float32Array(180));
		const f = frames(c);
		for (const turned of [false, true]) {
			const m = linkMatrix(c, f, 0.4, turned, 1, []);
			const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
			expect(det).toBeCloseTo(1, 4);
		}
		const l = linkShape(0.03, false);
		expect(facing(l.positions, l.normals, l.index)).toBe(0);
	});
});

describe('the drawn sheet is smoother than its grid', () => {
	it('a one-cell zigzag goes, a long fold stays, pins do not move', async () => {
		const { softenSheet, softenMesh } = await import('../../src/lib/softbody/softDraw.js');
		const [nu, nv] = [17, 9];
		const p = new Float32Array(nu * nv * 3);
		for (let j = 0; j < nv; j++)
			for (let i = 0; i < nu; i++) p.set([i * 0.1, -j * 0.1, 0.05 * Math.sin((i / 16) * Math.PI * 2) + (i & 1 ? 0.01 : -0.01)], (j * nu + i) * 3);
		const out = softenSheet(p, nu, nv, new Float32Array(p.length), [5]);
		const z = (/** @type {ArrayLike<number>} */ a, /** @type {number} */ i) => a[(4 * nu + i) * 3 + 2];
		for (let i = 2; i < nu - 2; i++) expect(Math.abs(z(out, i) - 0.05 * Math.sin((i / 16) * Math.PI * 2))).toBeLessThan(0.003);
		expect([...out.slice(15, 18)]).toEqual([...p.slice(15, 18)]);
		expect(out[(4 * nu) * 3]).toBeCloseTo(0);
		// a sheet folded over an edge: the fold keeps at least three quarters of its height
		const fold = new Float32Array(p.length);
		for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) fold.set([i * 0.1, -Math.abs(i - 8) * 0.1, j * 0.1], (j * nu + i) * 3);
		expect(softenSheet(fold, nu, nv, new Float32Array(p.length), [])[(4 * nu + 8) * 3 + 1]).toBeGreaterThan(-0.0251);
		const flat = softenMesh(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), [0, 1, 2], new Float32Array(9), [0, 1, 2]);
		expect([...flat]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
	});
	it('the corners of a leaning sheet are its corners', async () => {
		const { pinned } = await import('../../src/lib/softbody/clothCore.js');
		const { sheet } = await import('../../src/lib/softbody/clothCore.js');
		const s = sheet(2, 1, 9, 5);
		for (let i = 0; i < s.positions.length; i += 3) s.positions[i + 2] = -s.positions[i + 1] * 3;
		expect(pinned(s.positions, 'corners', [])).toEqual([0, 8, 36, 44]);
	});
});

describe('the hem', () => {
	it('runs once round a sheet, outside it, facing out; a closed mesh has none', async () => {
		const { hemLoops, hemIndex, writeHem, normalsOf, HEM_SIDES } = await import('../../src/lib/softbody/softDraw.js');
		const { sheet } = await import('../../src/lib/softbody/clothCore.js');
		const s = sheet(2, 1, 5, 4);
		const loops = hemLoops(s.index);
		expect(loops.map((l) => l.length)).toEqual([14]);
		const normals = normalsOf(s.positions, s.index, new Float32Array(s.positions.length));
		const pos = new Float32Array(14 * HEM_SIDES * 3);
		const nrm = new Float32Array(pos.length);
		writeHem(loops, s.positions, normals, 0.01, pos, nrm, 0);
		let wide = 0;
		for (let i = 0; i < pos.length; i += 3) wide = Math.max(wide, Math.abs(pos[i]));
		expect(wide).toBeGreaterThan(1.006);
		expect(wide).toBeLessThan(1.011);
		const idx = hemIndex(loops, 0);
		const at = (/** @type {Float32Array} */ a, /** @type {number} */ i) => [...a.slice(i * 3, i * 3 + 3)];
		for (let t = 0; t < idx.length; t += 3) {
			const [a, b, c] = [at(pos, idx[t]), at(pos, idx[t + 1]), at(pos, idx[t + 2])];
			const [u, v] = [b.map((x, q) => x - a[q]), c.map((x, q) => x - a[q])];
			const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
			expect(at(nrm, idx[t]).reduce((sum, x, q) => sum + x * f[q], 0)).toBeGreaterThan(0);
		}
		expect(hemLoops([0, 1, 2, 0, 3, 1, 1, 3, 2, 2, 3, 0])).toEqual([]);
	});
});
