// @ts-nocheck — plain fixtures; the code under test is typed
// The natural look of a Flow path: bends without corners, water that speeds up in a fall, foam where
// it belongs, a spray cloud at the foot. All of it without a browser.
import { describe, it, expect } from 'vitest';
import { normalizeFlowPath, flowLine, flowLineOf, flowSolverLine, MAX_FLOW_WIDTH } from '../../src/lib/sim/flowPathCore.js';
import { inside, behind, wallBehind, meet, groundUnder, lieOn, bankStones, wetGrid, collars, standing, edgeSpray, waterRows, waterBreaks, layerGrid, leanBack, sprayFeet, sprayPuff, lipStones, lipBoulders, foamPixels, ripplePixels, MAX_ROWS, solidRows } from '../../src/lib/sim/flowWaterCore.js';

const valley = (extra = {}) =>
	normalizeFlowPath({ look: 'natural', smooth: true, width: 30, speed: 3, points: [[0, 300, 0], [200, 298, 60], [400, 295, 0], [404, 290, 0], [410, 90, 0], [430, 88, 0], [900, 80, 200]], ...extra });

describe('the line', () => {
	it('an old record keeps its corners; smooth goes through every point', () => {
		const pts = [[0, 0, 0], [10, 0, 0], [10, 0, 10]];
		expect(flowLine(normalizeFlowPath({ points: pts }))).toEqual(pts);
		const line = flowLine(normalizeFlowPath({ points: pts, smooth: true }));
		for (const p of pts) expect(line.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-9)).toBe(true);
		// no corner left: the way turns a little at a time (a corner is 90 degrees)
		let worst = 0;
		for (let i = 1; i + 1 < line.length; i++) {
			const a = Math.atan2(line[i][2] - line[i - 1][2], line[i][0] - line[i - 1][0]), b = Math.atan2(line[i + 1][2] - line[i][2], line[i + 1][0] - line[i][0]);
			worst = Math.max(worst, Math.abs(b - a));
		}
		expect(worst).toBeLessThan(0.3);
	});
	it('never runs uphill between falling points', () => {
		const line = flowLine(valley());
		for (let i = 1; i < line.length; i++) expect(line[i][1]).toBeLessThanOrEqual(line[i - 1][1] + 1e-9);
	});
	it('a fall does not swing back into the rock behind it', () => {
		// lip, two points down the wall, foot: with a plain curve x went back by more than a metre
		const line = flowLine(normalizeFlowPath({ smooth: true, width: 20, points: [[0, 200, 0], [300, 195, 0], [306, 150, 0], [310, 60, 0], [314, 5, 0], [600, 0, 0]] }), 1);
		const wall = line.filter((p) => p[0] > 299 && p[0] < 330);
		for (let i = 1; i < wall.length; i++) expect(wall[i][0]).toBeGreaterThanOrEqual(wall[i - 1][0] - 1e-9);
	});
	it('stays small for the particle solver, and is worked out once per record', () => {
		const spec = valley();
		expect(flowSolverLine(spec).length).toBeLessThanOrEqual(97);
		expect(flowLineOf(spec)).toBe(flowLineOf(spec));
	});
	it('a high fall carries its white water further than a low one', () => {
		const foamAfter = (/** @type {number} */ drop) => {
			const rows = waterRows(normalizeFlowPath({ look: 'natural', smooth: true, width: 20, speed: 3, points: [[0, drop, 0], [100, drop - 1, 0], [110, 1, 0], [130, 0.6, 0], [500, 0, 0]] }));
			return rows.reduce((best, r) => (Math.abs(r.p[0] - 200) < Math.abs(best.p[0] - 200) ? r : best)).foam;
		};
		expect(foamAfter(120)).toBeGreaterThan(foamAfter(15) * 1.5);
	});
	it('limits: wide valley rivers, foam and spray 0 to 1', () => {
		const f = normalizeFlowPath({ width: 999, foam: 7, spray: -1, look: 'lava', points: [[0, 0, 0], [9999, 0, 0]] });
		expect([f.width, f.foam, f.spray, f.look, f.points[1][0]]).toEqual([MAX_FLOW_WIDTH, 1, 0, 'simple', 5000]);
	});
});

describe('the water', () => {
	const rows = waterRows(valley());
	const fallRow = rows.reduce((a, b) => (b.speed > a.speed ? b : a));
	it('speeds up in the fall, slows down after it, and time always goes on', () => {
		expect(rows[0].speed).toBeCloseTo(3, 5);
		expect(fallRow.speed).toBeGreaterThan(25);
		expect(fallRow.speed).toBeLessThan(60); // a fall gains speed all the way down
		expect(rows.at(-1).speed).toBeLessThan(8);
		for (let i = 1; i < rows.length; i++) expect(rows[i].time).toBeGreaterThan(rows[i - 1].time);
		expect(rows.length).toBeLessThanOrEqual(MAX_ROWS + 1);
	});
	it('the pool below a fall flows at walking pace: its foam is not drawn out by the speed of the fall', () => {
		const pool = rows.filter((r) => r.fall === 0 && r.speed > 15);
		expect(pool.length).toBeGreaterThan(3);
		for (let i = 1; i < pool.length; i++) if (pool[i].s - pool[i - 1].s < 5 && i > 2) /* the first rows are still the bend at the foot */ expect((pool[i].s - pool[i - 1].s) / (pool[i].time - pool[i - 1].time)).toBeLessThan(9);
	});
	it('is white in the fall and just below it, calm far away', () => {
		const at = (x) => rows.reduce((a, b) => (Math.abs(b.p[0] - x) < Math.abs(a.p[0] - x) ? b : a));
		expect(at(407).fall).toBeGreaterThan(0.95);
		expect(at(440).foam).toBeGreaterThan(0.4);
		expect(at(850).foam).toBeLessThan(0.2);
		expect(at(850).fall).toBe(0);
	});
	it('a path straight down keeps its across and draws a wall', () => {
		const r = waterRows(normalizeFlowPath({ points: [[0, 0, 0], [5, 0, 0], [5, -20, 0]], width: 4 }));
		for (const q of r) expect(Math.abs(q.side[2])).toBeCloseTo(1, 5);
		expect(r.at(-1).fall).toBe(1);
	});
	it('layers: strands only in the fall, no alpha over 1, faces look up', () => {
		const spec = valley({ foam: 1, opacity: 1 });
		const body = layerGrid(rows, spec, 'body'), foam = layerGrid(rows, spec, 'foam'), falls = layerGrid(rows, spec, 'falls'), veil = layerGrid(rows, spec, 'veil');
		for (const g of [body, foam, falls, veil]) {
			for (let i = 3; i < g.color.length; i += 4) expect(g.color[i] >= 0 && g.color[i] <= 1).toBe(true);
			expect(g.position.every(Number.isFinite) && g.uv.every(Number.isFinite)).toBe(true);
		}
		expect(falls.index.length).toBeLessThan(body.index.length / 2);
		expect(falls.index.length).toBeGreaterThan(0);
		const [a, b, c] = body.index.slice(0, 3).map((k) => [...body.position.slice(k * 3, k * 3 + 3)]);
		const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
		expect(up).toBeGreaterThan(0);
	});
	it('calm water is clear in the middle and has patches of foam along the banks', () => {
		const g = layerGrid(rows, valley({ foam: 0.5 }), 'foam');
		const n = g.n;
		const calm = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.foam < 0.05 && r.fall === 0);
		expect(calm.length).toBeGreaterThan(20);
		const alpha = (c) => calm.map(({ i }) => g.color[(i * n + c) * 4 + 3]);
		const middle = alpha((n - 1) / 2).sort((a, b) => a - b);
		expect(middle[Math.floor(middle.length / 2)]).toBeLessThan(0.05);
		expect(Math.max(...alpha(1))).toBeGreaterThan(0.25);
		expect(Math.min(...alpha(1))).toBeLessThan(0.1);
	});
	it('breaks over stones: on calm water, inside the banks, the same every time, white behind them', () => {
		const spec = valley({ foam: 0.5 }), breaks = waterBreaks(rows, spec.width);
		expect(breaks.length).toBeGreaterThan(3);
		expect(waterBreaks(waterRows(valley({ foam: 0.5 })), spec.width)).toEqual(breaks);
		const g = layerGrid(rows, spec, 'foam'), n = g.n;
		for (const b of breaks) {
			const i = rows.findIndex((r) => r.s === b.s);
			expect(rows[i].fall).toBeLessThan(0.03);
			expect(Math.abs(b.x)).toBeLessThan(0.9);
			const near = Array.from({ length: n * 5 }, (_, c) => g.color[(i * n + c) * 4 + 3]); // the stone and the 10 m below it
			expect(Math.max(...near)).toBeGreaterThan(0.2);
		}
		expect(waterBreaks(rows, 2)).toEqual([]);
	});
	it('shallow at the banks: the bed shows through there, the middle stays deep', () => {
		const spec = valley(), g = layerGrid(rows, spec, 'body'), n = g.color.length / 4 / rows.length;
		const calm = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.foam < 0.05 && r.fall === 0);
		const mean = (c) => calm.reduce((a, { i }) => a + g.color[(i * n + c) * 4 + 3], 0) / calm.length;
		expect(mean(2)).toBeLessThan(mean((n - 1) / 2) * 0.8);
		expect(mean((n - 1) / 2)).toBeGreaterThan(spec.opacity * 0.9);
	});
	it('foam 0 = no foam at all', () => {
		expect(layerGrid(rows, valley({ foam: 0 }), 'foam').index.length).toBe(0);
	});
});

describe('spray', () => {
	const feet = sprayFeet(waterRows(valley()), 30);
	it('one cloud, at the foot, none on a flat river', () => {
		expect(feet.length).toBe(1);
		expect(feet[0].drop).toBeGreaterThan(180);
		expect(feet[0].p[1]).toBeLessThan(110);
		expect(feet[0].along[0]).toBeGreaterThan(0.9);
		expect(sprayFeet(waterRows(normalizeFlowPath({})), 1)).toEqual([]);
	});
	it('a fall that ends the path has a foot too', () => {
		expect(sprayFeet(waterRows(normalizeFlowPath({ points: [[0, 0, 0], [5, 0, 0], [5.1, -20, 0]], width: 4 })), 4).length).toBe(1);
	});
	it('a puff is the same for everybody, starts and ends unseen, stays above the foot', () => {
		expect(sprayPuff(feet[0], 3, 12.3, 1)).toEqual(sprayPuff(feet[0], 3, 12.3, 1));
		let last = sprayPuff(feet[0], 3, 0, 1);
		for (let t = 0.02; t < 40; t += 0.02) {
			const q = sprayPuff(feet[0], 3, t, 1);
			// where it jumps back to the foot nobody sees it
			if (Math.hypot(...q.p.map((v, a) => v - last.p[a])) > 3) expect(Math.min(q.alpha, last.alpha)).toBeLessThan(0.03);
			expect(q.p[1]).toBeGreaterThanOrEqual(feet[0].p[1]);
			last = q;
		}
	});
});

describe('pictures', () => {
	it('tile without a seam and are neither empty nor full', () => {
		for (const kind of ['foam', 'falls', 'lumps']) {
			const w = 64, h = 64, px = foamPixels(kind, w, h);
			let mean = 0, seam = 0, inside = 0;
			for (let j = 0; j < h; j++) {
				seam += Math.abs(px[(j * w) * 4 + 3] - px[(j * w + w - 1) * 4 + 3]);
				for (let i = 1; i < w; i++) inside += Math.abs(px[(j * w + i) * 4 + 3] - px[(j * w + i - 1) * 4 + 3]) / (w - 1); // the average step: one column alone may lie in a gap
				for (let i = 0; i < w; i++) mean += px[(j * w + i) * 4 + 3] / 255 / (w * h);
			}
			expect(mean, kind).toBeGreaterThan(0.15);
			expect(mean, kind).toBeLessThan(0.85);
			expect(seam, kind).toBeLessThan(inside * 3 + h * 12);
		}
		const n = ripplePixels(32);
		expect(n[2]).toBeGreaterThan(150);
	});
});

describe('a wide fall', () => {
	const at = (width) => ({ ...normalizeFlowPath({ look: 'natural', width, speed: 5, foam: 0.5, points: [[0, 100, 0], [0, 100, -40], [0, 0, -46], [0, 0, -120]] }) });
	const span = (width) => {
		const spec = at(width), rows = waterRows(spec), g = layerGrid(rows, spec, 'falls'), n = g.position.length / 3 / rows.length;
		const wide = rows.map((r, i) => (r.fall > 0.9 ? Math.abs(g.position[i * n * 3] - g.position[(i * n + n - 1) * 3]) : 0));
		return { n, extra: Math.max(...wide) - width };
	};
	it('spreads by metres, not by its own width, and has columns enough for its chutes', () => {
		const small = span(10), wide = span(90);
		expect(small.n).toBeGreaterThanOrEqual(13); // its own 13 and those of the surface
		expect(wide.n).toBeGreaterThan(40);
		expect(wide.extra).toBeLessThan(35); // was over 60: a sheet of 90 m landed 150 m wide
	});
});

describe('the edge of a fall', () => {
	const at = (width, extra = {}) => normalizeFlowPath({ look: 'natural', width, speed: 5, foam: 0.5, points: [[0, 100, 0], [0, 100, -80], [0, 60, -86], [0, 60, -200]], ...extra });
	const grid = (width, part) => {
		const spec = at(width), rows = waterRows(spec), g = layerGrid(rows, spec, part), n = g.position.length / 3 / rows.length;
		return { rows, g, n, i: rows.findIndex((r) => r.lip >= 0) };
	};
	it('the depth of a falling sheet starts on the water and leans back on its way down, without a jump', () => {
		const { rows, g, n } = grid(90, 'sheet'), was = g.position.slice();
		leanBack(g, rows);
		// how far back each row went: the water runs towards -z here
		const back = rows.map((r, i) => g.position[(i * n + (n >> 1)) * 3 + 2] - was[(i * n + (n >> 1)) * 3 + 2]), falls = rows.map((r, i) => i).filter((i) => rows[i].fall > 0.5);
		expect(Math.abs(back[falls[0]])).toBeLessThan(0.1);
		expect(back[falls[falls.length - 1]]).toBeGreaterThan(5);
		for (const i of falls.slice(1)) expect(back[i] - back[i - 1]).toBeGreaterThanOrEqual(0);
	});
	it('the water parts round 2 to 4 stones: 3 to 5 tongues, the same every time', () => {
		for (let no = 0; no < 12; no++) for (const w of [4, 9, 12, 23, 40]) {
			const k = lipStones(no, w);
			expect(k.length >= 2 && k.length <= 4).toBe(true);
			expect(lipStones(no, w)).toEqual(k);
			expect(k.every((q) => Math.abs(q.x) + q.size < 0.97)).toBe(true);
		}
		expect(lipStones(0, 2)).toEqual([]);
		const { g, n, i } = grid(23, 'sheet');
		const row = Array.from({ length: n }, (_, c) => g.color[((i + 1) * n + c) * 4 + 3]);
		// thinner behind a stone, not open to the rock: that was a row of brown holes under the edge
		const full = 0.72 * Math.max(...row), tongues = row.filter((a, c) => a > full && !(row[c - 1] > full)).length;
		expect(tongues >= 3 && tongues <= 5).toBe(true);
	});
	it('is no straight line: some water shoots further out', () => {
		const { g, n, i } = grid(23, 'body');
		const z = Array.from({ length: n }, (_, c) => g.position[(i * n + c) * 3 + 2]);
		expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(0.8);
	});
	it('the stones lie just before the edge, none hangs over it, inside the river; none on a flat one', () => {
		const spec = at(23), b = lipBoulders(waterRows(spec), 23);
		expect(b.length >= 2 && b.length <= 4).toBe(true);
		for (const q of b) expect(Math.abs(q.p[0]) < 11.5 && q.p[2] > -80 && q.p[2] < -66 && Math.abs(q.p[1] - 100) < 1.5).toBe(true);
		expect(lipBoulders(waterRows(at(23, { points: [[0, 1, 0], [0, 0.5, -80]] })), 23)).toEqual([]);
	});
	it('stones lie half in the water along both banks, more of them before the edge; none at a brook', () => {
		const spec = at(23, { points: [[0, 100, 0], [0, 100, -400], [0, 0, -406], [0, 0, -480]] }), rows = waterRows(spec), b = bankStones(rows, 23);
		expect(b).toEqual(bankStones(rows, 23));
		expect(b.some((q) => q.p[0] < 0) && b.some((q) => q.p[0] > 0)).toBe(true);
		for (const q of b) expect(q.p[1] < q.level && q.p[1] + q.size[1] > q.level && Math.abs(q.p[0]) > 7).toBe(true);
		const inside = (from, to) => b.filter((q) => -q.p[2] >= from && -q.p[2] < to).length;
		expect(inside(350, 400)).toBeGreaterThanOrEqual(6);
		expect(inside(350, 400) * 6).toBeGreaterThan(inside(50, 350));
		expect(bankStones(waterRows(at(4)), 4)).toEqual([]);
	});
	it('foam round a stone lies on the water: never on dry ground, never in the air behind the edge', () => {
		const spec = at(23, { points: [[0, 100, 0], [0, 97, -80], [0, 0, -86], [0, 0, -160]] }), rows = waterRows(spec), g = collars(rows, 23, [...lipBoulders(rows, 23), ...bankStones(rows, 23)], 1);
		const edge = rows.find((r) => r.lip >= 0), top = rows.filter((r) => r.lip < 0);
		let seen = 0;
		for (let k = 0; k < g.position.length / 3; k++) {
			if (g.color[k * 4 + 3] < 0.03) continue;
			seen++;
			const [x, y, z] = g.position.slice(k * 3, k * 3 + 3);
			expect(Math.abs(x)).toBeLessThan(11.5 * 1.16);
			if (y < 90) continue; // the stones of the lower river
			expect(-z).toBeLessThan(-edge.p[2] + 0.1);
			const r = top.reduce((a, b) => (Math.abs(b.p[2] - z) < Math.abs(a.p[2] - z) ? b : a));
			expect(Math.abs(y - r.p[1])).toBeLessThan(0.25); // follows the slope, no straight cut
		}
		expect(seen).toBeGreaterThan(200);
	});
	it('finds what stands in the water: a rock yes; the bed, a leaf, the bank and a branch high above no', () => {
		const rows = waterRows(at(23)), s = standing(rows, 23), y = 100;
		for (const dx of [-1, 1]) for (const dz of [-1.5, 0, 1.5]) for (const dy of [-1, 1]) s.add(3 + dx, y + dy, -40 + dz);
		for (let i = 0; i < 50; i++) (s.add(-5 + i * 0.01, y - 2, -20), s.add(11.4, y + 1, -20 - i * 0.1), s.add(-4 + i * 0.05, y + 8, -30));
		s.add(-6, y + 0.3, -50);
		const f = s.found();
		expect(f.length).toBe(1);
		expect(Math.hypot(f[0].p[0] - 3, f[0].p[2] + 40)).toBeLessThan(1.5);
		expect(f[0].size[0]).toBeCloseTo(1, 1);
		expect(f[0].size[2]).toBeCloseTo(1.5, 1);
	});
	it('a narrow side fall has a little spray at its edge, a wide river none', () => {
		expect(edgeSpray(waterRows(at(8)), 8).length).toBe(1);
		expect(edgeSpray(waterRows(at(23)), 23)).toEqual([]);
	});
	it('the wet strip lies beside the water, not on it, and stops at the fall', () => {
		const rows = waterRows(at(23)), g = wetGrid(rows, { width: 23 });
		for (let k = 0; k < g.position.length / 3; k++) if (g.color[k * 4 + 3] > 0.3) expect(Math.abs(g.position[k * 3])).toBeGreaterThan(9);
		for (const k of g.index) expect(g.position[k * 3 + 1]).toBeGreaterThan(-1);
		expect(g.index.length).toBeGreaterThan(100);
	});
	it('begins and ends softly, and a brook is clearer than a river', () => {
		const wide = grid(23, 'body'), brook = grid(7, 'body');
		for (const { g, n, rows } of [wide, brook]) for (const i of [0, rows.length - 1]) expect(g.color[(i * n + (n - 1) / 2) * 4 + 3]).toBeLessThan(0.05);
		const calm = ({ g, n, rows }) => g.color[(rows.findIndex((r) => r.s > 40) * n + (n - 1) / 2) * 4 + 3];
		expect(calm(brook)).toBeLessThan(calm(wide) * 0.8);
	});
});

describe('a wide side fall runs into the river', () => {
	const path = { look: 'natural', smooth: true, width: 80, speed: 6, foam: 0.8, points: [[-30, 200, 0], [0, 200, 0], [6, 120, 0], [10, 20, 0], [30, 18, 0], [200, 12, 0]] };
	const spec = normalizeFlowPath(path);
	it('gathers into one narrow stream and mixes with the river at its end', () => {
		const rows = waterRows(spec), last = rows[rows.length - 1];
		expect(rows[0].wide).toBe(1);
		expect(last.wide).toBeLessThan(0.3);
		expect(last.mouth).toBeGreaterThan(0.95);
	});
	it('over uneven land: above the ground, never uphill, at its own level where it meets the river', () => {
		const rows = waterRows(spec), end = rows[rows.length - 1].p[1], ground = groundUnder(rows, spec.width);
		// a low ridge across the stream, 1 m higher than its path
		ground.add([90, 16.4, -60, 90, 16.4, 60, 130, 15.4, 60]);
		ground.add([90, 16.4, -60, 130, 15.4, 60, 130, 15.4, -60]);
		expect(lieOn(rows, spec.width, ground.topAt)).toBe(true);
		const on = rows.filter((r) => r.p[0] > 94 && r.p[0] < 126);
		expect(on.length).toBeGreaterThan(2);
		for (const r of on) expect(r.p[1]).toBeGreaterThan(ground.topAt(r.p[0], r.p[2]));
		// the last row of a fall is a metre under its pool: the pool above it is no climb
		for (let i = 1; i < rows.length; i++) if (!(rows[i - 1].fall === 1 && rows[i].fall < 0.3)) expect(rows[i].p[1]).toBeLessThanOrEqual(rows[i - 1].p[1] + 0.02);
		expect(rows[rows.length - 1].p[1]).toBeCloseTo(end, 5);
	});
	it('ends beside another river: runs on into it, at its level; far from any river it ends by itself', () => {
		const main = { ...valley(), width: 24, points: [[215, 11, -300], [215, 11, 0], [215, 10, 300]] };
		const joined = meet(spec, [{ rows: waterRows(main), width: 24 }]), rows = waterRows(joined), last = rows[rows.length - 1];
		expect(joined.meets.width).toBe(24);
		expect(joined.joins.bank).toBe(1); // over the bank on the side the rows call plus
		expect(Math.abs(last.p[0] - 215)).toBeLessThan(12); // in the river, not on its bank
		expect(Math.abs(last.p[1] - 11)).toBeLessThan(0.5);
		expect(last.p[2]).toBeGreaterThan(2); // bent down along it
		expect(last.mouth).toBeGreaterThan(0.95);
		expect(meet(spec, [{ rows: waterRows({ ...main, points: main.points.map((q) => [q[0] + 400, q[1], q[2]]) }), width: 24 }])).toBe(null);
		expect(meet(spec, [])).toBe(null);
	});
});

describe('one surface, and a fall that drops', () => {
	const main = { look: 'natural', smooth: true, width: 20, foam: 0.6, opacity: 0.8, points: [[0, 2, 0], [0, 1, -200]] };
	it('a stream lies on the river it runs into, never under it, and none of it is left on the far bank', () => {
		const rows = waterRows(main), side = { look: 'natural', smooth: true, width: 8, foam: 0.6, opacity: 0.8, points: [[70, 4, -60], [40, 1, -70], [14, -3, -80]] };
		const spec = meet(side, [{ rows, width: 20 }]), own = waterRows(spec), g = layerGrid(own, spec, 'foam');
		let seen = 0;
		for (const i of new Set(g.index)) {
			if (g.color[i * 4 + 3] < 0.05 || i >= own.length * g.n) continue;
			const [x, y, z] = g.position.slice(i * 3, i * 3 + 3), deep = inside({ rows, width: 20 }, x, z);
			if (deep > 0.5) seen++, expect(y).toBeGreaterThan(2 + z / 200 - 0.01); // the river falls 1 m in 200
			expect(x).toBeGreaterThan(-12);
		}
		expect(seen).toBeGreaterThan(20);
	});
	it('a high fall goes straight down to its foot, also where the path bends out', () => {
		const far = (/** @type {number} */ high) => {
			const rows = waterRows({ ...main, points: [[0, high, 0], [0, high, -20], [0, high * 0.5, -24], [0, high * 0.1, -26], [0, 0, -34], [0, 0, -80]] });
			const end = rows.filter((r) => r.fall > 0.3).at(-1), before = rows.filter((r) => r.fall > 0.3 && r.p[1] > high * 0.2).at(-1);
			return Math.abs(end.p[2] - before.p[2]);
		};
		expect(far(100)).toBeLessThan(3);
	});
	it('a high fall ends UNDER its pool, and the pool begins right there', () => {
		const rows = waterRows({ ...main, points: [[0, 100, 0], [0, 100, -20], [0, 50, -24], [0, 10, -26], [0, 0, -34], [0, 0, -80]] });
		const last = rows.findLastIndex((r) => r.fall > 0.3), pool = rows.slice(last + 1).filter((r) => r.p[2] > -34);
		expect(rows[last].p[1]).toBeLessThan(-0.5);
		expect(pool[0].p[1]).toBeGreaterThan(-0.2);
		expect(Math.abs(pool[0].p[2] - rows[last].p[2])).toBeLessThan(2);
	});
	it('every column of the sheet goes all the way down: dropped from one row on, there was a ruler line across the fall', () => {
		const spec = { ...main, points: [[0, 100, 0], [0, 100, -60], [0, 0, -66], [0, 0, -140]] }, rows = waterRows(spec), g = layerGrid(rows, spec, 'sheet');
		const down = rows.map((r, i) => [r, i]).filter(([r]) => r.fall > 0.9 && r.lip > 5 && r.foot > 5).map(([, i]) => i), used = new Set(g.index);
		expect(down.length).toBeGreaterThan(10);
		for (const i of down) for (let c = 2; c < g.n - 2; c++) expect(used.has(i * g.n + c)).toBe(true);
	});
	it('below a fall its edges go down to the lower land beside it; a stream in its own bed keeps them', () => {
		const make = (low, past = 10) => {
			const spec = { ...main, speed: 3, width: 20, points: [[0, 6, 0], [0, 6, -200]] }, rows = waterRows(spec), ground = groundUnder(rows, 20);
			const quad = (x0, x1, y) => (ground.add([x0, y, 5, x1, y, 5, x1, y, -205]), ground.add([x0, y, 5, x1, y, -205, x0, y, -205]));
			rows.forEach((r) => (r.past = past));
			quad(-30, 7, 5.8), quad(7, 30, low);
			lieOn(rows, 20, ground.topAt);
			const g = layerGrid(rows, spec, 'body'), i = rows.findIndex((r) => r.s > 100);
			return [0, g.n >> 1, g.n - 1].map((c) => g.position[(i * g.n + c) * 3 + 1]).concat(rows[i].side[0]);
		};
		const [a, middle, b, side] = make(4), edge = side > 0 ? b : a, other = side > 0 ? a : b;
		expect(middle).toBeGreaterThan(5.8);
		expect(edge).toBeLessThan(4.4);
		expect(other).toBeGreaterThan(5.5);
		expect(Math.min(...make(5.8).slice(0, 3))).toBeGreaterThan(5.5);
		expect(Math.min(...make(4, 60).slice(0, 3))).toBeGreaterThan(5.5);
	});
	it('a stream that lies higher than its river tips over the bank little by little, without a crease', () => {
		const river = { ...main, width: 40, points: [[0, 0, 200], [0, -0.2, -200]] }, others = [{ rows: waterRows(river), width: 40 }];
		const spec = meet({ ...main, width: 12, points: [[120, 1.6, 0], [70, 1.5, 0], [10, 1.4, 0]] }, others), rows = waterRows(spec);
		// the land lifts it, and breaks off at the bank
		for (const q of rows) q.p[1] = q.p[0] > 26 ? 1.5 : Math.max(0.1, 1.1 - (26 - q.p[0]) * 0.2);
		const g = layerGrid(rows, spec, 'body'), y = rows.map((q, i) => g.position[(i * g.n + (g.n >> 1)) * 3 + 1]);
		const slopes = rows.map((q, i) => (i ? (y[i - 1] - y[i]) / Math.max(0.05, q.s - rows[i - 1].s) : 0));
		expect(y[0] - y[y.length - 1]).toBeGreaterThan(1);
		expect(Math.max(...slopes.map((v, i) => (i ? v - slopes[i - 1] : 0)))).toBeLessThan(0.15); // how suddenly it bends down from one row to the next
		rows.forEach((q, i) => expect(y[i]).toBeGreaterThanOrEqual(Math.min(q.p[1], 0.1) - 0.2)); // never under the river
	});
	it('a stream whose path runs on past its mouth turns in before it, it does not loop back over the land', () => {
		const river = { ...main, width: 40, points: [[0, 0, 200], [0, -2, -200]] }, others = [{ rows: waterRows(river), width: 40 }];
		const turns = (end) => {
			const m = meet({ ...main, width: 8, points: [[120, 5, 60], [70, 3, 40], end] }, others);
			return Math.min(...m.points.slice(2).map((q, i) => {
				const a = m.points[i], p = m.points[i + 1], u = [p[0] - a[0], p[2] - a[2]], v = [q[0] - p[0], q[2] - p[2]];
				return (u[0] * v[0] + u[1] * v[1]) / Math.hypot(...u) / Math.hypot(...v);
			}));
		};
		expect(turns([28, 0.2, 30])).toBeGreaterThan(-0.2);
		expect(turns([24, 0.2, -10])).toBeGreaterThan(-0.2);
		// beside the river it ran up against the stream
		expect(turns([26, 0.2, 52])).toBeGreaterThan(-0.2);
	});
	it('before the edge the surface and the falling sheet together cover as much as the river did: no rock shows through', () => {
		const spec = { ...main, opacity: 0.9, points: [[0, 100, 0], [0, 100, -60], [0, 0, -66], [0, 0, -240]] }, rows = waterRows(spec), body = layerGrid(rows, spec, 'body'), sheet = layerGrid(rows, spec, 'sheet'), mid = body.n >> 1;
		const both = rows.map((r, i) => [r.lip, 1 - (1 - body.color[(i * body.n + mid) * 4 + 3]) * (1 - sheet.color[(i * body.n + mid) * 4 + 3])]).filter(([lip]) => lip > -7 && lip < 0);
		expect(both.length).toBeGreaterThan(2);
		for (const [lip, whole] of both) expect(whole, `${lip} m`).toBeGreaterThan(0.85);
	});
	it('a stream is a whole surface along its course, not where it ends in the river', () => {
		const river = { ...main, width: 40, points: [[0, 0, 200], [0, -2, -200]] }, spec = meet({ ...main, width: 12, points: [[120, 5, 60], [70, 3, 40], [26, 0.2, 20]] }, [{ rows: waterRows(river), width: 40 }]), rows = waterRows(spec), own = solidRows(rows, spec);
		expect(own[0]).toBe(true);
		expect(own[Math.floor(rows.length * 0.3)]).toBe(true);
		expect(own[rows.length - 1]).toBe(false);
		expect(own.lastIndexOf(true)).toBeLessThan(own.indexOf(false));
	});
	it('at the edge of a wide fall no surface stands before the strands, and none ends in a straight visible edge', () => {
		for (const width of [40, 92]) {
			const spec = valley({ width, foam: 0.8 }), rows = waterRows(spec), sheet = layerGrid(rows, spec, 'sheet'), body = layerGrid(rows, spec, 'body');
			const near = (i) => rows[i].lip > -9 && rows[i].lip < 40;
			for (const layer of ['falls', 'veil']) {
				const g = layerGrid(rows, spec, layer);
				expect(g.n).toBe(sheet.n);
				let gap = 0;
				rows.forEach((r, i) => {
					if (near(i)) for (let c = 0; c < g.n; c++) gap = Math.max(gap, Math.hypot(...[0, 1, 2].map((q) => g.position[(i * g.n + c) * 3 + q] - sheet.position[(i * g.n + c) * 3 + q])));
				});
				expect(gap).toBeLessThan(0.02);
			}
			for (const g of [sheet, body]) {
				const uses = new Map();
				for (let k = 0; k < g.index.length; k += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
					const e = [g.index[k + a], g.index[k + b]].sort((x, y) => x - y).join();
					uses.set(e, (uses.get(e) ?? 0) + 1);
				}
				for (const [e, n] of uses) {
					const ends = e.split(',').map(Number);
					if (n === 1 && ends.every((k) => near(Math.floor(k / g.n)) && k % g.n > 0 && k % g.n < g.n - 1)) for (const k of ends) expect(g.color[k * 4 + 3]).toBeLessThan(0.02);
				}
			}
		}
	});
	it('where a stream turns sharply into the river it is not seen twice over itself', () => {
		// (a wide side fall of the valley scene and the river it runs into, 2.3 km away from the middle)
		const main = normalizeFlowPath({ look: 'natural', smooth: true, width: 23, speed: 3, points: [[52, 228.8, 35], [53.8, 185.5, 27.7], [56, 84.9, 18.6], [58.1, 28.4, 9.5], [65.8, 27.6, -26], [69.4, 27.2, -44], [72.7, 26.9, -61], [75.9, 26.5, -79], [93.6, 23, -236]] }), river = waterRows(main);
		const spec = meet(normalizeFlowPath({ look: 'natural', smooth: true, width: 92, speed: 3, foam: 0.8, points: [[35.6, 230.2, 51], [38.1, 229.9, 35], [41.6, 225.8, 20.3], [45.2, 186.4, 4.7], [47.2, 85.8, -4.4], [49.2, 28.2, -13.5], [52.9, 27.8, -31.5], [60.3, 27, -69.5], [64.7, 24.9, -95.5], [69.2, 19.7, -125.5]] }), [{ rows: river, width: 23 }]);
		expect(spec).toBeTruthy();
		const rows = waterRows(spec), g = layerGrid(rows, spec, 'boil');
		let folded = 0, seen = 0;
		for (let i = 1; i + 1 < rows.length; i++) for (let c = 0; c < g.n; c++) {
			const k = i * g.n + c, at = (q) => [g.position[q * 3], g.position[q * 3 + 2]], [a, b] = [at(k - g.n), at(k + g.n)], r = rows[i];
			if (rows[i].fall > 0 || inside(spec.meets, ...at(k)) < 1.6) continue;
			if ((b[0] - a[0]) * r.side[2] - (b[1] - a[1]) * r.side[0] > 0) {
				seen = Math.max(seen, g.color[k * 4 + 3]);
				continue;
			}
			folded++;
			expect(g.color[k * 4 + 3]).toBeLessThan(0.01);
		}
		expect(folded).toBeGreaterThan(0);
		expect(seen).toBeGreaterThan(0.03); // the rest of it stays
	});
	it('no water in the hollows behind a dry bank, and the river itself is as it was', () => {
		const spec = normalizeFlowPath({ look: 'natural', smooth: true, width: 24, speed: 3, foam: 0.8, points: [[0, 5, 0], [0, 4.9, 100], [0, 4.8, 300]] });
		const flat = waterRows(spec), rows = waterRows(spec), before = layerGrid(flat, spec, 'body');
		// a bank just out of the water from 8 m on, a hollow behind it from 12 m on
		lieOn(rows, spec.width, (x) => (Math.abs(x) > 12 ? 3.5 : Math.abs(x) > 7.5 ? 5.05 : 3.5));
		const g = layerGrid(rows, spec, 'body');
		let seen = 0;
		rows.forEach((r, i) => {
			if (r.s < 60 || r.left < 60) return;
			for (let c = 0; c < g.n; c++) {
				const k = i * g.n + c, x = Math.abs(g.position[k * 3]);
				if (x > 9.8) expect(g.color[k * 4 + 3]).toBe(0);
				if (x < 5) (seen++, expect(g.color[k * 4 + 3]).toBeCloseTo(before.color[k * 4 + 3], 2));
			}
		});
		expect(seen).toBeGreaterThan(100);
	});
	it('the splash is as wide as the water that lands', () => {
		const spec = { ...main, points: [[0, 100, 0], [0, 100, -60], [0, 0, -66], [0, 0, -240]] }, rows = waterRows(spec), [foot] = sprayFeet(rows, spec.width), i = rows.findLastIndex((r) => r.fall > 0.3);
		expect(foot.width).toBeGreaterThan(spec.width);
		expect(foot.width).toBeLessThan(spec.width * 2);
		expect(rows[i].open).toBeGreaterThan(0);
	});
	it('no ground stands above the water of a stream: across a slope, over humps, wide falls and brooks alike', () => {
		for (const width of [8, 20, 50]) for (const tilt of [-0.09, 0, 0.09]) {
			const spec = { ...main, speed: 3, width, points: [[0, 100, 0], [0, 100, -60], [0, 5, -66], [0, 3, -260]] }, rows = waterRows(spec), ground = groundUnder(rows, width);
			const land = (x, z) => 5 + ((z + 66) * 2) / 194 + tilt * x + 0.35 * Math.sin(z * 0.11) + 0.15 * Math.sin(x * 0.7);
			for (let x = -50; x < 50; x += 2) for (let z = -260; z < -70; z += 2) {
				const at = (i, j) => [x + i * 2, land(x + i * 2, z + j * 2), z + j * 2];
				ground.add([...at(0, 0), ...at(1, 0), ...at(1, 1)]), ground.add([...at(0, 0), ...at(1, 1), ...at(0, 1)]);
			}
			lieOn(rows, width, ground.topAt);
			const g = layerGrid(rows, spec, 'body');
			let least = Infinity, seen = 0;
			rows.forEach((r, i) => {
				if (!(r.past > 32) || r.left < 10) return;
				for (let c = 0; c < g.n; c++) {
					const [x, y, z] = g.position.slice((i * g.n + c) * 3, (i * g.n + c) * 3 + 3), out = Math.abs((x - r.p[0]) * r.side[0] + (z - r.p[2]) * r.side[2]) / ((width / 2) * r.wide);
					if (out < 0.8) (least = Math.min(least, y - land(x, z))), seen++;
				}
			});
			expect(seen, `${width} m`).toBeGreaterThan(200);
			expect(least, `${width} m wide, tilt ${tilt}`).toBeGreaterThan(0.05);
		}
	});
	it('the pool lies between the rocks a fall lands on, not on top of them', () => {
		const spec = { ...main, speed: 3, width: 20, points: [[0, 100, 0], [0, 100, -60], [0, 0, -66], [0, 0, -240]] }, rows = waterRows(spec), ground = groundUnder(rows, 20), foot = rows.find((r) => r.land > 0.9);
		// a heap, 3 m high, under half of the landing
		const z = foot.p[2];
		ground.add([-12, 3, z + 4, 1, 3, z + 4, 1, 3, z - 9]), ground.add([-12, 3, z + 4, 1, 3, z - 9, -12, 3, z - 9]);
		ground.add([1, 0, z + 4, 12, 0, z + 4, 12, 0, z - 9]), ground.add([1, 0, z + 4, 12, 0, z - 9, 1, 0, z - 9]);
		lieOn(rows, 20, ground.topAt);
		expect(foot.p[1]).toBeLessThan(1);
	});
	it('the pool is as wide as the fall that lands in it, and draws in from there', () => {
		const spec = { ...main, speed: 3, points: [[0, 100, 0], [0, 100, -60], [0, 0, -66], [0, 0, -240]] }, rows = waterRows(spec), g = layerGrid(rows, spec, 'boil');
		const wide = (i) => Math.hypot(g.position[i * g.n * 3] - g.position[((i + 1) * g.n - 1) * 3], g.position[i * g.n * 3 + 2] - g.position[((i + 1) * g.n - 1) * 3 + 2]);
		const foot = rows.findIndex((r, i) => i && r.fall <= 0.3 && rows[i - 1].fall > 0.3), fall = wide(foot - 1);
		expect(wide(foot + 1)).toBeGreaterThan(fall * 0.8);
		expect(wide(rows.length - 5)).toBeLessThan(fall * 0.8);
	});
	it('goes down a ledge in steps, and stays above the ground', () => {
		const spec = { ...main, speed: 3, width: 8, points: [[0, 6, 0], [0, 6, -200]] }, rows = waterRows(spec), before = rows.length, ground = groundUnder(rows, 8);
		// high ground that ends in a slope of 5 m
		const quad = (z0, y0, z1, y1) => (ground.add([-20, y0, z0, 20, y0, z0, 20, y1, z1]), ground.add([-20, y0, z0, 20, y1, z1, -20, y1, z1]));
		quad(5, 11, -90, 11), quad(-90, 11, -100, 6), quad(-100, 6, -205, 6);
		expect(lieOn(rows, 8, ground.topAt)).toBe(true);
		expect(rows.length).toBeGreaterThan(before);
		const on = rows.filter((r) => r.p[2] < -89 && r.p[2] > -101), falls = on.slice(1).map((r, i) => on[i].p[1] - r.p[1]);
		expect(falls.filter((d) => d > 0.3).length).toBeGreaterThan(2); // faces
		expect(falls.filter((d) => d < 0.05).length).toBeGreaterThan(2); // treads between them
		for (const r of rows) for (const v of [r.p, r.side, r.s, r.time, r.left].flat()) expect(Number.isFinite(v), JSON.stringify([r.p, r.side, r.s, r.time, r.left])).toBe(true);
		for (let i = 1; i < rows.length; i++) expect(rows[i].s).toBeGreaterThan(rows[i - 1].s);
	});
	it('a rock of the wall that stands out through a fall: the water goes round in front of it, and is where it was elsewhere', () => {
		const spec = { ...main, speed: 3, points: [[0, 100, 0], [0, 100, -60], [0, 0, -62], [0, 0, -140]] }, rows = waterRows(spec), f = wallBehind(rows, 20), at = rows.find((r) => r.fall > 0.9 && r.p[1] < 60), [, y, z] = at.p;
		const front = (g, x, i) => { let best = null; for (let c = 0; c < g.n; c++) { const k = (i * g.n + c) * 3; if (!best || Math.abs(g.position[k] - x) < Math.abs(best[0] - x)) best = g.position.slice(k, k + 3); } return best[2]; };
		const i = rows.indexOf(at), before = layerGrid(rows, spec, 'sheet'), far = rows.findIndex((r) => r.fall > 0.9 && r.p[1] < 25), top = rows.findIndex((r) => r.fall > 0.9 && r.p[1] < 97);
		f.add([1, y - 3, z + 1, 7, y - 3, z + 1, 4, y, z - 2]), f.add([1, y + 3, z + 1, 7, y + 3, z + 1, 4, y, z - 2]);
		expect(f.push()).toBe(true);
		const g = layerGrid(rows, spec, 'sheet');
		expect(front(g, 4, i)).toBeLessThan(z - 1.5);
		expect(Math.abs(front(g, -9, i) - front(before, -9, i))).toBeLessThan(0.5);
		expect(front(g, 4, far)).toBeLessThan(front(before, 4, far) - 1); // thrown out it does not come back
		expect(front(g, 4, top)).toBeCloseTo(front(before, 4, top), 0);
		expect(wallBehind(rows, 20).push()).toBe(false);
	});
	it('no stones under a wider river that goes over the same edge, and one surface', () => {
		const path = [[0, 100, 0], [0, 100, -200], [0, 0, -206], [0, 0, -260]], slim = waterRows({ ...main, width: 20, points: path }), wide = waterRows({ ...main, width: 80, points: path.map(([x, y, z]) => [x, y + 0.6, z]) });
		const edge = (b) => b.filter((q) => q.p[1] > 90 && q.p[2] < -160).length, before = edge(bankStones(slim, 20));
		expect(before).toBeGreaterThan(3);
		expect(behind(slim, { rows: wide, width: 80 })).toBe(true);
		expect(edge(bankStones(slim, 20))).toBe(0);
		const near = slim.filter((r) => r.covered);
		for (const r of near) expect(r.p[1]).toBeGreaterThan(100.4);
		// and it goes out under the wide one, slowly: a second edge in the water was a dark line before the lip
		expect(near.at(-1).lost).toBeGreaterThan(0.9);
		const later = waterRows({ ...main, width: 20, points: path }), short = waterRows({ ...main, width: 80, points: [[0, 100.6, -170], ...path.slice(1).map(([x, y, z]) => [x, y + 0.6, z])] });
		behind(later, { rows: short, width: 80 });
		const under = later.filter((r) => r.covered).map((r) => r.lost);
		expect(under[0]).toBeLessThan(0.1); // not before the wide one is there: the bed showed between them
		expect(under.some((v) => v > 0.1 && v < 0.9)).toBe(true);
		expect(under.at(-1)).toBeGreaterThan(0.9);
	});
});
