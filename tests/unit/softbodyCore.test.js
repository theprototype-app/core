// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { clothOf, gridFor, sheet, weld, pinned, gatherPins, windForces, MAX_PIN_POINTS } from '../../src/lib/softbody/clothCore.js';
import { ropeOf, hang, frames } from '../../src/lib/softbody/ropeCore.js';

const lengthOf = (p) => {
	let s = 0;
	for (let i = 3; i < p.length; i += 3) s += Math.hypot(p[i] - p[i - 3], p[i + 1] - p[i - 2], p[i + 2] - p[i - 1]);
	return s;
};

describe('cloth data', () => {
	it('is null for anything that is not a block', () => {
		for (const bad of [null, undefined, 1, 'x', []]) expect(clothOf(bad)).toBeNull();
	});
	it('drops what it does not know and keeps numbers in range', () => {
		const c = clothOf({ fabric: '__proto__', pin: 'nope', weight: Infinity, stretch: 9, wind: -4, detail: 99, evil: 1 });
		expect(c.fabric).toBe('cotton');
		expect(c.pin).toBe('top');
		expect(c.weight).toBe(0.18);
		expect(c.stretch).toBe(1);
		expect(c.wind).toBe(0);
		expect(c.detail).toBe(3);
		expect(c).not.toHaveProperty('evil');
	});
	it('caps pin points and refuses broken ones', () => {
		const points = Array.from({ length: 500 }, () => [0, 0, 0]);
		points[0] = [NaN, 0, 0];
		points[1] = [1e9, 0, 0];
		expect(clothOf({ points }).points).toHaveLength(MAX_PIN_POINTS - 2);
	});
	it('attaches only with a whole matrix', () => {
		expect(clothOf({ to: { uuid: 'a', rel: [1, 2] } }).to).toBeNull();
		expect(clothOf({ to: { uuid: 'a b', rel: Array(16).fill(1) } }).to).toBeNull();
		expect(clothOf({ to: { uuid: 'a', bone: 'neck', rel: Array(16).fill(1) } }).to.bone).toBe('neck');
	});
	it('is stable: its own output comes back the same', () => {
		const c = clothOf({ fabric: 'silk', pin: 'points', points: [[1, 2, 3]] });
		expect(clothOf(c)).toEqual(c);
	});
});

describe('cloth shape', () => {
	it('fits the cap at any shape', () => {
		for (const [w, h] of [[2, 1], [100, 0.01], [0.5, 9], [0, 0]])
			for (const cap of [300, 1024]) {
				const { nu, nv } = gridFor(w, h, 3, cap);
				expect(nu * nv).toBeLessThanOrEqual(cap);
				expect(Math.min(nu, nv)).toBeGreaterThanOrEqual(2);
			}
	});
	it('a finer detail has more particles', () => {
		const at = (d) => gridFor(2, 1, d, 1024).nu;
		expect(at(1)).toBeLessThan(at(2));
		expect(at(2)).toBeLessThan(at(3));
	});
	it('a sheet faces +z', () => {
		const { positions: p, index } = sheet(2, 1, 3, 3);
		const [a, b, c] = index;
		const nz = (p[b * 3] - p[a * 3]) * (p[c * 3 + 1] - p[a * 3 + 1]) - (p[b * 3 + 1] - p[a * 3 + 1]) * (p[c * 3] - p[a * 3]);
		expect(nz).toBeGreaterThan(0);
	});
	it('says which drawn corner each simulated corner is, whatever faces it left out', () => {
		// a front, its back (the same face again), one without area, one more
		const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
		const index = [0, 1, 2, 2, 1, 0, 0, 0, 1, 1, 3, 2];
		const w = weld(p, index);
		expect(w.from).toEqual([0, 1, 2, 1, 3, 2]);
		expect(w.from.map((v) => w.of[v])).toEqual([...w.triangles]);
	});
	it('seams weld and flat triangles go', () => {
		const p = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0];
		const w = weld(p, null);
		expect(w.particles.length / 3).toBe(4);
		expect(w.triangles).toHaveLength(6);
		expect(w.of[1]).toBe(w.of[3]);
	});
	it('pins the edge that was asked for', () => {
		const { positions } = sheet(2, 1, 5, 4);
		expect(pinned(positions, 'top', [])).toEqual([0, 1, 2, 3, 4]);
		expect(pinned(positions, 'left', [])).toEqual([0, 5, 10, 15]);
		expect(pinned(positions, 'corners', [])).toEqual([0, 4, 15, 19]);
		expect(pinned(positions, 'topcorners', [])).toEqual([0, 4]);
		expect(pinned(positions, 'none', [])).toEqual([]);
		expect(pinned(positions, 'points', [[1, 0.5, 0], [1, 0.49, 0]])).toEqual([4]);
	});
	it('a sheet lying flat has its far edge as the top', () => {
		const { positions } = sheet(2, 1, 3, 3);
		const flat = positions.map((v, i) => (i % 3 === 1 ? 0 : i % 3 === 2 ? -positions[i - 1] : v));
		expect(pinned(flat, 'top', [])).toEqual([0, 1, 2]);
	});
});

describe('wind on cloth', () => {
	const { positions, index } = sheet(1, 1, 4, 4);
	const push = (wind, vel = new Float32Array(48)) => {
		const f = new Float32Array(48);
		windForces(positions, vel, index, (x, y, z, out) => ((out[0] = wind[0]), (out[1] = wind[1]), (out[2] = wind[2]), out), 1, f);
		return [0, 1, 2].map((k) => f.reduce((s, v, i) => (i % 3 === k ? s + v : s), 0));
	};
	it('pushes a sheet it meets and hardly one edge on', () => {
		expect(push([0, 0, 5])[2]).toBeGreaterThan(10);
		expect(push([0, 0, -5])[2]).toBeLessThan(-10);
		const side = push([5, 0, 0]);
		expect(side[0]).toBeGreaterThan(0);
		expect(side[0]).toBeLessThan(2);
	});
	it('stops pushing cloth that moves with it', () => {
		const vel = new Float32Array(48).map((_, i) => (i % 3 === 2 ? 5 : 0));
		expect(Math.abs(push([0, 0, 5], vel)[2])).toBeLessThan(1e-6);
	});
});

describe('rope data', () => {
	it('a loose end carries no load, a broken end is loose', () => {
		expect(ropeOf({ load: true }).load).toBe(false);
		expect(ropeOf({ load: true, b: { at: [0, NaN, 0] } }).b).toBeNull();
		expect(ropeOf({ load: true, b: { uuid: 'x', at: [0, 0, 0] } }).load).toBe(true);
		expect(ropeOf({ length: 1e9 }).length).toBe(200);
	});
});

describe('hanging rope', () => {
	for (const [name, a, b, L] of [
		['level', [0, 2, 0], [3, 2, 4], 7],
		['one end higher', [0, 5, 0], [2, 1, 0], 6],
		['nearly taut', [0, 2, 0], [4, 2, 0], 4.01],
		['very slack', [0, 9, 0], [0.5, 9, 0], 12],
		['ends over one another', [0, 5, 0], [0, 3, 0], 6]
	])
		it(name + ': meets both ends and keeps its length', () => {
			const p = hang(a, b, L, 200);
			expect([...p].every(Number.isFinite)).toBe(true);
			for (let k = 0; k < 3; k++) {
				expect(p[k]).toBeCloseTo(a[k], 2);
				expect(p[p.length - 3 + k]).toBeCloseTo(b[k], 2);
			}
			expect(Math.abs(lengthOf(p) - L)).toBeLessThan(L * 0.012);
		});
	it('sags below its ends, and is straight when too short', () => {
		expect(Math.min(...hang([0, 2, 0], [4, 2, 0], 5, 21).filter((_, i) => i % 3 === 1))).toBeLessThan(1);
		const taut = hang([0, 2, 0], [4, 2, 0], 3, 5);
		expect(taut[2 * 3 + 1]).toBeCloseTo(2, 6);
	});
	it('its frames are square and do not flip', () => {
		const { t, u, v } = frames(hang([0, 5, 0], [0.4, 5, 0], 8, 60));
		for (let i = 0; i < 60; i++) {
			const at = (m) => [m[i * 3], m[i * 3 + 1], m[i * 3 + 2]];
			const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
			expect(Math.abs(dot(at(t), at(u)))).toBeLessThan(1e-5);
			expect(dot(at(v), at(v))).toBeCloseTo(1, 4);
			if (i) expect(dot(at(u), [u[i * 3 - 3], u[i * 3 - 2], u[i * 3 - 1]])).toBeGreaterThan(0);
		}
	});
});

describe('a gathered edge', () => {
	it('is narrower, in folds, and about as long as it was', () => {
		const row = Array.from({ length: 25 }, (_, i) => [i / 12 - 1, 2, 0]);
		const g = gatherPins(row.map((p) => p.slice()), 0.4);
		expect(g[24][0] - g[0][0]).toBeCloseTo(1.2, 6);
		expect(Math.max(...g.map((p) => p[2]))).toBeGreaterThan(0.03);
		let long = 0;
		for (let i = 1; i < 25; i++) long += Math.hypot(...[0, 1, 2].map((q) => g[i][q] - g[i - 1][q]));
		expect(long).toBeGreaterThan(1.6);
		expect(long).toBeLessThan(2.1);
		expect(g.every((p) => p[1] === 2)).toBe(true);
	});
	it('no gather, or too few pins to fold: as it was', () => {
		const row = [[0, 0, 0], [1, 0, 0]];
		expect(gatherPins(row, 0.5)).toEqual([[0, 0, 0], [1, 0, 0]]);
	});
});
