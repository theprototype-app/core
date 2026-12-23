import { describe, expect, it } from 'vitest';
import { coatByRule, eyesOf, pieces, roleOf } from '../../src/lib/fur/coatRule.js';
import { shareShort, growCoat, PLAIN, TUFTED } from '../../src/lib/fur/coatCore.js';
import { furOf, bareParts } from '../../src/lib/fur/furCore.js';

/** A plain animal: a rod of points along every bone. Turned and moved as asked, since a rule must not lean on an axis or a place. */
function animal({ turn = 0, move = [0, 0, 0], legs = true } = {}) {
	const at = (/** @type {number[]} */ p) => [p[0] * Math.cos(turn) + p[2] * Math.sin(turn) + move[0], p[1] + move[1], -p[0] * Math.sin(turn) + p[2] * Math.cos(turn) + move[2]];
	const way = (/** @type {number[]} */ p) => [p[0] * Math.cos(turn) + p[2] * Math.sin(turn), p[1], -p[0] * Math.sin(turn) + p[2] * Math.cos(turn)];
	/** @type {[string, number, number[]][]} */
	const list = [['Hips', -1, [-0.2, 0.4, 0]], ['Spine', 0, [0, 0.4, 0]], ['Neck', 1, [0.2, 0.42, 0]], ['Head', 2, [0.3, 0.5, 0]], ['EarL', 3, [0.3, 0.55, -0.03]], ['Tail1', 0, [-0.25, 0.4, 0]], ['Tail2', 5, [-0.4, 0.35, 0]]];
	if (legs) for (const [n, x, p] of /** @type {[string, number, number][]} */ ([['F', 0.18, 1], ['H', -0.18, 0]])) for (const [s, z] of /** @type {[string, number][]} */ ([['L', -0.05], ['R', 0.05]])) list.push([n + 'Upper' + s, p, [x, 0.33, z]], [n + 'Toe' + s, list.length, [x, 0.03, z]]);
	const ends = { Head: [0.5, 0.48, 0], EarL: [0.3, 0.63, -0.05], Tail2: [-0.6, 0.25, 0], Neck: [0.3, 0.5, 0], Spine: [0.2, 0.42, 0], Hips: [0, 0.4, 0] };
	const [position, normal, skinIndex, skinWeight, name] = [[], [], [], [], []].map((x) => /** @type {any[]} */ (x));
	list.forEach(([n, , a], b) => {
		const kid = list.findIndex((o) => o[1] === b);
		const z = /** @type {any} */ (ends)[n] ?? (kid >= 0 ? list[kid][2] : [a[0] + 0.04, 0.01, a[2]]);
		for (let i = 0; i <= 10; i++) for (const m of [[0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
			position.push(...at([0, 1, 2].map((k) => a[k] + ((z[k] - a[k]) * i) / 10 + m[k] * 0.01)));
			normal.push(...way(m));
			skinIndex.push(b, 0, 0, 0);
			skinWeight.push(1, 0, 0, 0);
			name.push([n, i / 10]);
		}
	});
	const index = [];
	for (let i = 0; i + 2 < position.length / 3; i++) index.push(i, i + 1, i + 2);
	const out = coatByRule({ position: new Float32Array(position), normal: new Float32Array(normal), index, skinIndex, skinWeight, bones: list.map(([n, parent, a]) => ({ name: n, parent, at: at(a) })) });
	const mean = (/** @type {string} */ n, /** @type {number} */ k) => { const l = name.flatMap((x, i) => (x[0] === n && x[1] > 0.2 && x[1] < 0.8 ? [out?.[i * 4 + k] ?? NaN] : [])); return l.reduce((a, b) => a + b, 0) / l.length; };
	/** length at each tenth along a bone's rod */
	const run = (/** @type {string} */ n) => Array.from({ length: 11 }, (_, e) => { const l = name.flatMap((x, i) => (x[0] === n && x[1] === e / 10 ? [out?.[i * 4 + 3] ?? NaN] : [])); return l.reduce((a, b) => a + b, 0) / l.length; });
	return { out, run, len: (/** @type {string} */ n) => mean(n, 3), dir: (/** @type {string} */ n) => { const d = [0, 1, 2].map((k) => mean(n, k)); return [d[0] * Math.cos(turn) - d[2] * Math.sin(turn), d[1], d[0] * Math.sin(turn) + d[2] * Math.cos(turn)]; } };
}

describe('fur by rule', () => {
	it('names say what a bone is', () => {
		expect(['EarL', 'Forearm_L', 'Tail3', 'HUpperL', 'mixamorigHead', 'FToeR', 'Spine', 'LeftFoot'].map(roleOf)).toEqual(['ear', 'leg', 'tail', 'leg', 'head', 'toe', 'body', 'leg']);
	});
	it('a tail is long, a back less, a face and a leg short, each combed its own way', () => {
		const a = animal();
		expect(a.len('Tail2')).toBeGreaterThan(a.len('Spine') * 1.4);
		expect(a.len('Head')).toBeLessThan(a.len('Spine') * 0.6);
		expect(a.len('FToeL')).toBeLessThan(a.len('Spine') * 0.4);
		expect(a.dir('Tail2')[0]).toBeLessThan(-0.4);
		expect(a.dir('Spine')[0]).toBeLessThan(-0.4);
		expect(a.dir('EarL')[1]).toBeGreaterThan(0.3);
		expect(a.dir('FUpperL')[1]).toBeLessThan(-0.3);
	});
	it('a leg gets shorter hair little by little, and its shank still has a coat', () => {
		const run = animal().run('FUpperL');
		for (let i = 1; i < run.length; i++) expect(run[i - 1] - run[i]).toBeLessThan(0.09);
		expect(shareShort(run[8])).toBeGreaterThan(0.25);
	});
	it('is the same coat for an animal that looks another way and is modelled elsewhere', () => {
		const [a, b] = [animal(), animal({ turn: 2.1, move: [40, 3, -7] })];
		for (const n of ['Tail2', 'Spine', 'Head', 'FUpperL', 'EarL']) {
			expect(b.len(n)).toBeCloseTo(a.len(n), 1);
			a.dir(n).forEach((x, k) => expect(b.dir(n)[k]).toBeCloseTo(x, 1));
		}
	});
	it('says so when there are no legs to go by', () => expect(animal({ legs: false }).out).toBeNull());
	it('a record is clamped, and only an animal has a rule', () => {
		expect(furOf({ rule: 'animal', areas: { tail: 9, legs: NaN, face: 1, nose: 2 } })).toMatchObject({ rule: 'animal', areas: { tail: 2 } });
		expect(furOf({ rule: 'x', areas: { tail: 2 } })).not.toHaveProperty('rule');
		expect(furOf({ kind: 'grass', rule: 'animal' })).not.toHaveProperty('rule');
	});
	it('tufts come to a point: the outer hairs are shorter, some are free, some are underfur', () => {
		const n = 40;
		const p = [], m = [], ix = [];
		for (let i = 0; i <= n; i++) for (let k = 0; k <= n; k++) (p.push(i / n, 0, k / n), m.push(0, 1, 0));
		for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { const a = i * (n + 1) + k; ix.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1); }
		const s = { position: new Float32Array(p), normal: new Float32Array(m), uv: null, index: ix };
		const o = { count: 6000, seed: 3, painted: null, way: [1, 0, 0], thin: false, tuft: 0.1 };
		const near = (/** @type {any} */ stand) => {
			const [was, c] = [growCoat(s, { ...o, stand: PLAIN }), growCoat(s, { ...o, stand })];
			const by = [[0, 0], [0, 0]];
			let down = 0;
			for (let i = 0; i < c.count; i++) {
				const far = Math.hypot(was.tuft[i * 3], was.tuft[i * 3 + 1], was.tuft[i * 3 + 2]) / o.tuft;
				if (c.root[i * 4 + 3] < 0.9) down++;
				const b = by[far < 0.25 ? 0 : far > 0.6 ? 1 : -1];
				if (b) (b[0] += c.rand[i * 4 + 2]), b[1]++;
			}
			return { middle: by[0][0] / by[0][1], outer: by[1][0] / by[1][1], down: down / c.count };
		};
		const [a, b] = [near(PLAIN), near(TUFTED)];
		expect(Math.abs(a.middle - a.outer)).toBeLessThan(0.1);
		expect(b.middle - b.outer).toBeGreaterThan(0.25);
		expect([a.down, Math.abs(b.down - TUFTED.down) < 0.03]).toEqual([0, true]);
	});
	it('a whisker is a small piece however long it is, and two eyes are two', () => {
		const thin = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0.001, 0]);
		expect(pieces(thin, null).size[0]).toBeLessThan(0.1);
		const eye = (/** @type {number} */ x) => [x, 0, 0, x + 1, 0, 0, x, 1, 0, x, 0, 0, x, 1, 0, x, 0, 1];
		expect(eyesOf(new Float32Array([...eye(0), ...eye(5)]), null)).toHaveLength(2);
	});
});
