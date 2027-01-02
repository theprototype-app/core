// @ts-nocheck (plain arrays stand in for geometry)
// card ai-paint-rule: the pure half of "paint by rule" (edges, cavity, top) in meshPaintCore.js
import { describe, it, expect } from 'vitest';
import { sharpEdges, segmentGrid, nearestSegment, normalizeRule, ruleAlpha, unevenAt, PAINT_RULES } from '../../src/lib/meshPaintCore.js';

/** a quad as two triangles, corners in order (counter-clockwise seen from the front) */
const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];

/** a unit cube centred on 0, faces facing out */
function cube() {
	const h = 0.5;
	const v = (x, y, z) => [x * h, y * h, z * h];
	return [
		...quad(v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)), // +z
		...quad(v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1)), // -z
		...quad(v(1, -1, 1), v(1, -1, -1), v(1, 1, -1), v(1, 1, 1)), // +x
		...quad(v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)), // -x
		...quad(v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1)), // +y
		...quad(v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)) // -y
	];
}

/** an inside corner: a floor (+y) meeting a wall (+x) along the z axis */
function corner() {
	return [...quad([0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]), ...quad([0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1])];
}

describe('sharpEdges', () => {
	it('a cube has 12 outer edges and no inner one (face diagonals are flat)', () => {
		const e = sharpEdges(cube(), 30);
		expect(e.convex.length / 6).toBe(12);
		expect(e.concave.length).toBe(0);
	});
	it('a floor meeting a wall is one inner edge; open borders are no edge', () => {
		const e = sharpEdges(corner(), 30);
		expect(e.concave.length / 6).toBe(1);
		expect(e.convex.length).toBe(0);
		const s = e.concave;
		expect(s[0]).toBeCloseTo(0);
		expect(s[1]).toBeCloseTo(0);
		expect(s[3]).toBeCloseTo(0);
		expect(s[4]).toBeCloseTo(0);
	});
	it('an angle above the fold leaves the edge out', () => {
		expect(sharpEdges(cube(), 89).convex.length / 6).toBe(12);
		const flatFold = [...quad([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]), ...quad([1, 0, 0], [2, 0.1, 0], [2, 0.1, 1], [1, 0, 1])];
		expect(sharpEdges(flatFold, 30).convex.length + sharpEdges(flatFold, 30).concave.length).toBe(0);
	});
});

describe('nearestSegment', () => {
	it('finds the distance within r, Infinity beyond', () => {
		const g = segmentGrid([0, 0, 0, 1, 0, 0], 0.25);
		expect(nearestSegment(g, [0.5, 0.1, 0], 0.2)).toBeCloseTo(0.1);
		expect(nearestSegment(g, [0.5, 0.3, 0], 0.2)).toBe(Infinity);
		expect(nearestSegment(g, [1.1, 0, 0], 0.2)).toBeCloseTo(0.1);
	});
});

describe('normalizeRule', () => {
	it('fills defaults and refuses bad input', () => {
		expect(PAINT_RULES).toEqual(['edges', 'cavity', 'top', 'contact']);
		expect(normalizeRule({ rule: 'edges' })).toEqual({ rule: 'edges', width: 0.05, angle: 30, hardness: 0.3, uneven: 0, patch: 0 });
		expect(normalizeRule({ rule: 'rust' }).error).toMatch(/rule/);
		expect(normalizeRule({ rule: 'top', width: 0 }).error).toMatch(/width/);
		expect(normalizeRule({ rule: 'top', angle: 90 }).error).toMatch(/angle/);
		expect(normalizeRule({ rule: 'top', hardness: 2 }).error).toMatch(/hardness/);
	});
});

describe('ruleAlpha', () => {
	const edges = normalizeRule({ rule: 'edges', width: 0.1, hardness: 1 });
	const grid = segmentGrid(sharpEdges(cube(), 30).convex, 0.1);
	it('edges: full on an edge, nothing in the middle of a face', () => {
		expect(ruleAlpha(edges, [0.5, 0.5, 0], 0, grid, 0.1)).toBe(1);
		expect(ruleAlpha(edges, [0.45, 0, 0.5], 0, grid, 0.1)).toBe(1);
		expect(ruleAlpha(edges, [0, 0, 0.5], 0, grid, 0.1)).toBe(0);
	});
	it('a soft rule fades toward the width', () => {
		const soft = normalizeRule({ rule: 'edges', width: 0.1, hardness: 0 });
		const a = ruleAlpha(soft, [0.45, 0, 0.5], 0, grid, 0.1);
		expect(a).toBeGreaterThan(0);
		expect(a).toBeLessThan(1);
	});
	it('top: up-facing is full, sideways is nothing, a slope in between fades', () => {
		const top = normalizeRule({ rule: 'top', angle: 30 });
		expect(ruleAlpha(top, [0, 0, 0], 1, null, 0)).toBe(1);
		expect(ruleAlpha(top, [0, 0, 0], 0, null, 0)).toBe(0);
		const mid = ruleAlpha(top, [0, 0, 0], Math.cos((37 * Math.PI) / 180), null, 0);
		expect(mid).toBeGreaterThan(0);
		expect(mid).toBeLessThan(1);
	});
});

describe('segmentGrid bounds its work', () => {
	it('a long diagonal edge fills only the cells it passes, not its box', () => {
		const g = segmentGrid([0, 0, 0, 10, 10, 10], 0.1);
		expect(g.cells.size).toBeLessThan(400);
		expect(nearestSegment(g, [5, 5.05, 5], 0.2)).toBeCloseTo(Math.hypot(0.05 * Math.sqrt(2 / 3), 0), 3);
	});
	it('counts the distances it tested', () => {
		const g = segmentGrid([0, 0, 0, 1, 0, 0], 0.25);
		nearestSegment(g, [0.5, 0.1, 0], 0.2);
		expect(g.work).toBeGreaterThan(0);
	});
});

describe('uneven wear', () => {
	it('uneven 0 changes nothing; 1 leaves full patches and bare gaps, the same on every run', () => {
		const pts = [];
		for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) pts.push([x * 0.13, y * 0.13, 0.4]);
		expect(pts.every((p) => unevenAt(p, 0, 0.3) === 1)).toBe(true);
		const v = pts.map((p) => unevenAt(p, 1, 0.3));
		expect(v.filter((a) => a > 0.95).length).toBeGreaterThan(60);
		expect(v.filter((a) => a < 0.05).length).toBeGreaterThan(60);
		expect(pts.map((p) => unevenAt(p, 1, 0.3))).toEqual(v);
	});
	it('half uneven never drops below half', () => {
		for (let x = 0; x < 200; x++) expect(unevenAt([x * 0.07, 0.2, 0.1], 0.5, 0.2)).toBeGreaterThanOrEqual(0.5);
	});
	it('breaks an edge rule along the edge and checks its numbers', () => {
		const g = segmentGrid([0, 0, 0, 4, 0, 0], 0.25);
		const rule = normalizeRule({ rule: 'edges', uneven: 1, patch: 0.2 });
		const along = Array.from({ length: 80 }, (_, i) => ruleAlpha(rule, [i * 0.05, 0, 0], 0, g, 0.05, 0.2));
		expect(Math.max(...along)).toBeGreaterThan(0.9);
		expect(Math.min(...along)).toBeLessThan(0.1);
		expect(normalizeRule({ rule: 'edges', uneven: 2 }).error).toMatch(/uneven/);
		expect(normalizeRule({ rule: 'edges', patch: -1 }).error).toMatch(/patch/);
	});
	it('contact reads the grid\'s own distance', () => {
		const rule = normalizeRule({ rule: 'contact', hardness: 1 });
		const grid = { near: (p, r) => (Math.abs(p[1]) <= r ? Math.abs(p[1]) : Infinity) };
		expect(ruleAlpha(rule, [0, 0.01, 0], 0, grid, 0.05)).toBeGreaterThan(0.9);
		expect(ruleAlpha(rule, [0, 0.2, 0], 0, grid, 0.05)).toBe(0);
	});
});
