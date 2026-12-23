// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { tearOf, ripsOf, tearSheet, threads, overloads, seamShare, seamsOf, wornRips, bladeRip, dropLoose, tearLimit, MAX_RIPS } from '../../src/lib/softbody/tearCore.js';
import { sheet, gridFor, pinned } from '../../src/lib/softbody/clothCore.js';

const make = (w = 2, h = 1, detail = 2, cap = 1024) => {
	const { nu, nv } = gridFor(w, h, detail, cap);
	const s = sheet(w, h, nu, nv);
	return { nu, nv, p: s.positions, t: s.index };
};
/** the middle x of every piece */
const pieces = (s) => {
	const at = [...s.particles.keys()].filter((i) => i % 3 === 0).map((i) => i / 3);
	const root = at.slice();
	const find = (i) => (root[i] === i ? i : (root[i] = find(root[i])));
	for (let c = 0; c < s.triangles.length; c += 3) for (const k of [1, 2]) root[find(s.triangles[c + k])] = find(s.triangles[c]);
	return new Set(at.map(find)).size;
};

describe('the setting', () => {
	it('is nothing until it tears or is damaged', () => {
		for (const raw of [null, 5, [], {}, { strength: 0.2 }, { worn: 'x' }]) expect(tearOf(raw)).toBe(null);
		expect(tearOf({ on: true })).toEqual({ on: true, strength: 0.5, seam: 'none', lines: [], worn: 0, cuts: [], fray: 0.5, blades: [] });
		expect(tearOf({ worn: 0.4 }).on).toBe(false);
	});
	it('keeps known, finite, capped values only', () => {
		const t = tearOf({ on: true, strength: 9, seam: '__proto__', worn: NaN, extra: 1, blades: ['a', 'a', '<x>', 7, ...Array.from({ length: 20 }, (_, i) => 'b' + i)], cuts: Array(500).fill([0, 0, 0, 1, 0, 0]) });
		expect(t.strength).toBe(1);
		expect(t.seam).toBe('none');
		expect(t.worn).toBe(0);
		expect('extra' in t).toBe(false);
		expect(t.blades.length).toBeLessThanOrEqual(8);
		expect(t.cuts.length).toBe(48);
		expect(tearOf(JSON.parse(JSON.stringify(t)))).toEqual(t);
	});
	it('drops rips that are not rips', () => {
		expect(ripsOf([[0, 0, 0, 1, 0, 0], [0, 0, 0, 0, 0, 0], [1, 2], [0, 0, 0, Infinity, 0, 0], [0, 0, 0, 1e9, 0, 0], 'x', null], MAX_RIPS)).toEqual([[0, 0, 0, 1, 0, 0]]);
		expect(ripsOf('x', 5)).toEqual([]);
	});
});

describe('a rip', () => {
	it('changes nothing when there is none', () => {
		const { p, t } = make();
		const s = tearSheet(p, t, []);
		expect(s.pieces).toBe(1);
		expect([...s.triangles]).toEqual([...t]);
		expect(s.torn.length).toBe(0);
	});
	it('right across makes two pieces, on a fine sheet and on a coarse one', () => {
		for (const cap of [1024, 400, 60]) {
			const { p, t } = make(2, 1, 2, cap);
			for (const r of [[0.13, 0.5, 0, 0.13, -0.5, 0], [-1, 0.21, 0, 1, -0.3, 0]]) {
				const s = tearSheet(p, t, [r]);
				expect(s.pieces).toBe(2);
				expect(pieces(s)).toBe(2);
				expect(s.triangles.length).toBe(t.length);
			}
		}
	});
	it('in many short parts is the same as in one', () => {
		const { p, t } = make();
		const many = Array.from({ length: 20 }, (_, i) => [0.13, 0.5 - i / 20, 0, 0.13, 0.5 - (i + 1) / 20, 0]);
		expect([...tearSheet(p, t, many).triangles]).toEqual([...tearSheet(p, t, [[0.13, 0.5, 0, 0.13, -0.5, 0]]).triangles]);
	});
	it('part of the way opens a slit and keeps one piece', () => {
		const { p, t } = make();
		const s = tearSheet(p, t, [[0.1, 0.5, 0, 0.1, 0, 0]]);
		expect(s.pieces).toBe(1);
		expect(s.particles.length).toBeGreaterThan(p.length);
		expect(s.torn.length).toBeGreaterThan(10);
		// every new particle starts where the old one was
		s.from.forEach((v, i) => expect(s.particles[i * 3]).toBe(p[v * 3]));
	});
	it('keeps the numbers of the old particles, so pins stay put', () => {
		const { p, t } = make();
		const s = tearSheet(p, t, [[0.1, 0.5, 0, 0.1, -0.5, 0]]);
		for (const i of pinned(p, 'top', [])) expect(s.from[i]).toBe(i);
	});
	it('a mesh with islands that meet in a point, or three faces on an edge, stays number for number as it was', () => {
		const p = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0, 0, -1, 0, 0, 0, 1, 1, 1, 0]);
		for (const t of [[0, 1, 2, 0, 3, 4], [0, 1, 2, 0, 1, 5, 0, 1, 6]]) expect([...tearSheet(p, new Uint32Array(t), []).triangles]).toEqual(t);
	});
	it('damage takes no island that never had a pin', () => {
		const { p, t } = make(1, 1, 1);
		const n = p.length / 3;
		const both = new Float32Array([...p, ...p.map((v, i) => (i % 3 === 0 ? v + 3 : v))]);
		const tris = new Uint32Array([...t, ...t.map((v) => v + n)]);
		const s = dropLoose(tearSheet(both, tris, [[-0.5, 0.1, 0, 0.5, 0.1, 0]]), pinned(p, 'top', []), tris);
		expect(s.pieces).toBe(2);
		expect(s.triangles.length).toBeGreaterThan(t.length * 1.2);
	});
	it('stays on its own layer of a folded mesh', () => {
		const { p, t } = make(1, 1, 1);
		const n = p.length / 3;
		const both = new Float32Array([...p, ...p.map((v, i) => (i % 3 === 2 ? v + 0.5 : v))]);
		const s = tearSheet(both, new Uint32Array([...t, ...t.map((v) => v + n)]), [[0.1, 0.5, 0, 0.1, -0.5, 0]]);
		expect(s.pieces).toBe(3);
	});
	it('is quick on the biggest sheet with the most rips', () => {
		const { p, t } = make(2, 2, 3);
		const rips = Array.from({ length: MAX_RIPS }, (_, i) => [Math.sin(i), Math.cos(i * 1.7), 0, Math.sin(i) + 0.1, Math.cos(i * 1.7) + 0.05, 0]);
		// the best of a few: a busy machine says nothing about the work. About 25 ms on a free one, 68 on a loaded one
		const took = Array.from({ length: 8 }, () => {
			const t0 = performance.now();
			tearSheet(p, t, rips);
			return performance.now() - t0;
		});
		expect(Math.min(...took)).toBeLessThan(120);
	});
});

describe('where it gives', () => {
	const flat = (p) => p.map((v, i) => (i % 3 === 2 ? 1 : 0));
	const pull = (o, sx, sy, times = 8) => {
		const { p, t } = o;
		const web = threads(p, t);
		const cell = 2 / 24;
		const seams = o.seams ?? [];
		let out = [];
		for (let i = 0; i < times; i++) out = overloads({ particles: p, triangles: t }, web, p.map((v, k) => v * (k % 3 === 0 ? sx : k % 3 === 1 ? sy : 1)), { limit: 0.4, share: seamShare(p, web, seams, cell), seams, cell, tips: o.tips ?? [], most: 4, scale: [1, 1, 1], normals: flat(p) });
		return out;
	};
	it('nowhere under its limit, nor from one bad step', () => {
		expect(pull(make(), 1.3, 1)).toEqual([]);
		expect(pull(make(), 1.5, 1, 1)).toEqual([]);
	});
	it('square to the pull, a few at a time', () => {
		const r = pull(make(), 1.6, 1);
		expect(r.length).toBe(4);
		for (const [ax, ay, , bx, by] of r) expect(Math.abs(by - ay)).toBeGreaterThan(Math.abs(bx - ax));
	});
	it('first along a weak seam, and the rip lies on it', () => {
		const o = make();
		o.seams = seamsOf(o.p, tearOf({ on: true, seam: 'down' }));
		const r = pull(o, 1.25, 1);
		expect(r.length).toBeGreaterThan(0);
		for (const [ax, , , bx] of r) expect(Math.abs(ax) + Math.abs(bx)).toBeLessThan(1e-3);
	});
	it('carries on from the end of a tear', () => {
		const o = make();
		const first = pull(o, 1.6, 1)[0];
		o.tips = [[first[0] + 0.03, first[1] + 0.02, 0]];
		expect(pull(o, 1.6, 1).some((r) => r.slice(0, 3).join() === o.tips[0].map((k) => Math.round(k * 1e4) / 1e4).join())).toBe(true);
	});
	it('a stronger or stretchier fabric holds longer', () => {
		expect(tearLimit(0.08, 0)).toBeLessThan(tearLimit(0.08, 0.5));
		expect(tearLimit(0.08, 0.5)).toBeLessThan(tearLimit(0.7, 0.5));
	});
});

describe('damage it is made with', () => {
	it('grows with the setting, is the same every time, and starts at the loose edge', () => {
		const { p, t } = make(1, 2);
		const a = wornRips(p, 0.3, 'top');
		expect(wornRips(p, 0.3, 'top')).toEqual(a);
		expect(wornRips(p, 0, 'top')).toEqual([]);
		const torn = (w) => tearSheet(p, t, wornRips(p, w, 'top')).torn.length;
		expect(torn(0.3)).toBeGreaterThan(0);
		expect(torn(1)).toBeGreaterThan(torn(0.3));
		for (const [, y] of a) expect(y).toBeLessThan(0.3);
		// a flag's loose edge is the one away from its pole
		for (const [x] of wornRips(p, 0.3, 'left')) expect(x).toBeGreaterThan(-0.2);
	});
	it('leaves the pinned edge whole at its worst', () => {
		const { p, t } = make(1, 2);
		const s = tearSheet(p, t, wornRips(p, 1, 'top'));
		for (const i of pinned(p, 'top', [])) expect(s.from.filter((v) => v === i).length).toBe(1);
		// what came right off is a hole, not a scrap that falls when the scene opens
		expect(s.pieces + s.scraps).toBeGreaterThan(1);
		const left = dropLoose(s, pinned(p, 'top', []), t);
		expect(left.pieces).toBe(1);
		expect(pieces(left)).toBe(1);
		expect(left.triangles.length).toBeLessThan(t.length);
		expect(left.kept.length).toBe(left.triangles.length / 3);
		left.triangles.forEach((v, c) => expect(left.from[v]).toBe(t[left.kept[(c / 3) | 0] * 3 + (c % 3)]));
	});
});

describe('a blade', () => {
	it('cuts where it went through', () => {
		const { p, t } = make();
		// a vertical edge moving across the sheet from left to right at height 0
		const { rip: r } = bladeRip(p, t, p, [[-0.4, 0.1, -0.2], [-0.4, 0.1, 0.2], [0.4, 0.1, -0.2], [0.4, 0.1, 0.2]]);
		expect(Math.abs(Math.min(r[0], r[3]) + 0.4)).toBeLessThan(0.09);
		expect(Math.abs(Math.max(r[0], r[3]) - 0.4)).toBeLessThan(0.09);
		expect(r[1]).toBeCloseTo(0.1, 3);
	});
	it('cuts nothing beside it', () => {
		const { p, t } = make();
		expect(bladeRip(p, t, p, [[-0.4, 0.1, 0.2], [-0.4, 0.1, 0.5], [0.4, 0.1, 0.2], [0.4, 0.1, 0.5]]).rip).toBe(null);
	});
	it('that goes slowly leaves no gap', () => {
		const { p, t } = make();
		const rips = [];
		let last = null;
		for (let x = -1.05; x < 1.05; x += 0.013) {
			const got = bladeRip(p, t, p, [[x, 0.1, -0.2], [x, 0.1, 0.2], [x + 0.013, 0.1, -0.2], [x + 0.013, 0.1, 0.2]], last, 0.25);
			last = got.last;
			if (got.rip) rips.push(got.rip);
		}
		expect(rips.length).toBeLessThan(MAX_RIPS);
		expect(tearSheet(p, t, rips).pieces).toBe(2);
	});
	it('meets cloth that swings towards it unevenly: what one look leaves, the next one takes', () => {
		// one triangle: its lower corner swings much further than its upper one while the blade comes on
		const rest = [1, 0, 0, 1, -0.1, 0, 0.9, 0, 0];
		const t = [0, 1, 2];
		for (let n = 0; n < 40; n++) {
			const x = 0.8 + n * 0.005; // where the blade is at the look between the two
			const at = (up, low) => [up, 0, 0, low, -0.1, 0, up - 0.1, 0, 0];
			const [one, two, three] = [at(0.95, 0.95), at(0.93, 0.86), at(0.92, 0.7)];
			const edge = (k) => [[k, -0.09, -0.5], [k, -0.09, 0.5]];
			const first = bladeRip(rest, t, two, [...edge(0.6), ...edge(x)], null, Infinity, one);
			const then = bladeRip(rest, t, three, [...edge(x), ...edge(1.2)], first.last, Infinity, two);
			const reached = [first.rip, then.rip].filter(Boolean).flatMap((r) => [r[0], r[3]]);
			expect(Math.max(...reached), 'the blade at ' + x).toBeCloseTo(1, 3);
		}
	});
});
