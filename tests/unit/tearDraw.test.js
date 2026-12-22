// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { tearSheet } from '../../src/lib/softbody/tearCore.js';
import { nearTear, rimOf, softenRim, tornPlan, writeTorn } from '../../src/lib/softbody/tearDraw.js';
import { sheet } from '../../src/lib/softbody/clothCore.js';
import { normalsOf } from '../../src/lib/softbody/softDraw.js';

const make = (rips, o = {}) => {
	const s = sheet(2, 1, 25, 13);
	const torn = tearSheet(s.positions, s.index, rips);
	const plan = tornPlan(torn, (c) => { const v = torn.from[torn.triangles[c]]; return [s.uvs[v * 2], s.uvs[v * 2 + 1]]; }, { fray: 0.5, threads: 1500, smooth: true, ...o });
	const draw = (p = torn.particles) => {
		const [pos, nrm] = [new Float32Array(plan.verts * 3), new Float32Array(plan.verts * 3)];
		writeTorn(plan, p, normalsOf(p, torn.triangles, new Float32Array(p.length)), pos, nrm);
		return { pos, nrm };
	};
	return { torn, plan, draw };
};
const slit = [[0.1, 0.5, 0, 0.1, 0, 0]];

describe('a torn sheet as drawn', () => {
	it('whole: four faces a triangle, no threads, flat stays flat', () => {
		const { torn, plan, draw } = make([]);
		expect(plan.index.length).toBe(torn.triangles.length * 4);
		expect(plan.thread.length).toBe(0);
		const { pos, nrm } = draw();
		for (let i = 2; i < pos.length; i += 3) expect(pos[i]).toBeCloseTo(0, 6);
		for (let i = 2; i < nrm.length; i += 3) expect(nrm[i]).toBeCloseTo(1, 5);
	});
	it('torn: a ragged gap with threads across it, and nothing moved elsewhere', () => {
		const { plan, draw } = make(slit);
		const whole = make([]).draw().pos;
		// long runs are torn clean: a short slit has a clump or two, not a thread on every edge
		expect(plan.thread.length / 3).toBeGreaterThan(4);
		const { pos, nrm } = draw();
		expect(pos.every(Number.isFinite) && nrm.every(Number.isFinite)).toBe(true);
		const at = new Set();
		for (let i = 0; i < whole.length; i += 3) at.add(Math.round(whole[i] * 1e4) + '_' + Math.round(whole[i + 1] * 1e4));
		for (let v = 0; v < plan.count; v++) if (Math.abs(pos[v * 3] - 0.1) > 0.2) expect(at.has(Math.round(pos[v * 3] * 1e4) + '_' + Math.round(pos[v * 3 + 1] * 1e4))).toBe(true);
		// something was eaten, by different amounts
		expect(new Set([...plan.eat].filter((e) => e > 0).map((e) => e.toFixed(3))).size).toBeGreaterThan(5);
		expect(Math.max(...plan.eat)).toBeLessThan(0.4);
	});
	it('a hide has no threads, and a low device draws fewer faces', () => {
		expect(make(slit, { threads: 0 }).plan.thread.length).toBe(0);
		expect(make(slit, { smooth: false, threads: 0 }).plan.index.length).toBeLessThan(make(slit, { threads: 0 }).plan.index.length / 3);
	});
	it('never more threads than it may have', () => {
		const rips = Array.from({ length: 24 }, (_, i) => [-1 + i / 12, 0.5, 0, -1 + i / 12, -0.4, 0]);
		expect(make(rips, { threads: 300, fray: 1 }).plan.thread.length / 3).toBeLessThan(340);
	});
	it('rounds a fold off', () => {
		const { torn, plan, draw } = make([]);
		const bent = torn.particles.map((v, i, a) => (i % 3 === 2 ? Math.cos(a[i - 2] * 3) * 0.3 : v));
		const { pos } = draw(bent);
		let off = 0;
		let flat = 0;
		for (let v = 0; v < plan.count; v++) {
			const [a, b] = [plan.spot[v * 3], plan.spot[v * 3 + 1]];
			if (a === b || Math.abs(pos[v * 3]) > 0.8) continue;
			const want = Math.cos(pos[v * 3] * 3) * 0.3;
			off += Math.abs(pos[v * 3 + 2] - want);
			flat += Math.abs((bent[a * 3 + 2] + bent[b * 3 + 2]) / 2 - want);
		}
		expect(off).toBeLessThan(flat * 0.35);
	});
	it('how near the tear is goes by the distance as drawn, not by faces: no steps along a slanting tear', () => {
		const { torn, plan, draw } = make([[-0.9, -0.35, 0, 0.9, 0.3, 0]]);
		const wide = 0.08;
		const near = nearTear(plan, torn, rimOf(torn), [], [1, 1, 1], wide);
		expect(near.length).toBe(plan.verts);
		const { pos } = draw(softenRim(rimOf(torn), torn.particles, torn.particles.slice(), []));
		const [nx, ny] = [-0.65, 1.8].map((v) => v / Math.hypot(0.65, 1.8));
		let worst = 0;
		for (let v = 0; v < plan.count; v++) {
			if (Math.abs(pos[v * 3]) > 0.7) continue; // the ends curve round
			const off = Math.abs((pos[v * 3] + 0.9) * nx + (pos[v * 3 + 1] + 0.35) * ny);
			worst = Math.max(worst, Math.abs(near[v] - Math.max(0, 1 - off / wide)));
		}
		expect(worst).toBeLessThan(0.45);
		for (let v = plan.count; v < plan.verts; v++) expect(near[v]).toBe(-1);
	});
});
