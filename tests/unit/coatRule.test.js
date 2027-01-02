import { describe, expect, it } from 'vitest';
import { coatByRule, eyesOf, pieces, roleOf } from '../../src/lib/fur/coatRule.js';
import { shareShort, growCoat, LOCK } from '../../src/lib/fur/coatCore.js';
import { fringeOf, FLUFF } from '../../src/lib/fur/furFringe.js';
import { furOf } from '../../src/lib/fur/furCore.js';
import { bareParts } from '../../src/lib/fur/furParts.js';

/** A plain animal: a rod of points along every bone. Turned and moved as asked, since a rule must not lean on an axis or a place. */
function animal({ turn = 0, move = [0, 0, 0], legs = true, mane = 0, jaw = false } = {}) {
	const at = (/** @type {number[]} */ p) => [p[0] * Math.cos(turn) + p[2] * Math.sin(turn) + move[0], p[1] + move[1], -p[0] * Math.sin(turn) + p[2] * Math.cos(turn) + move[2]];
	const way = (/** @type {number[]} */ p) => [p[0] * Math.cos(turn) + p[2] * Math.sin(turn), p[1], -p[0] * Math.sin(turn) + p[2] * Math.cos(turn)];
	/** @type {[string, number, number[]][]} */
	const list = [['Hips', -1, [-0.2, 0.4, 0]], ['Spine', 0, [0, 0.4, 0]], ['Neck', 1, [0.2, 0.42, 0]], ['Head', 2, [0.3, 0.5, 0]], ['EarL', 3, [0.3, 0.55, -0.03]], ['Tail1', 0, [-0.25, 0.4, 0]], ['Tail2', 5, [-0.4, 0.35, 0]]];
	if (legs) for (const [n, x, p] of /** @type {[string, number, number][]} */ ([['F', 0.18, 1], ['H', -0.18, 0]])) for (const [s, z] of /** @type {[string, number][]} */ ([['L', -0.05], ['R', 0.05]])) list.push([n + 'Upper' + s, p, [x, 0.33, z]], [n + 'Toe' + s, list.length, [x, 0.03, z]]);
	if (jaw) list.push(['Jaw', 3, [0.34, 0.47, 0]]);
	const ends = { Head: jaw ? [0.38, 0.52, 0] : [0.5, 0.48, 0], Jaw: [0.5, 0.47, 0], EarL: [0.3, 0.63, -0.05], Tail2: [-0.6, 0.25, 0], Neck: [0.3, 0.5, 0], Spine: [0.2, 0.42, 0], Hips: [0, 0.4, 0] };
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
	const count = position.length / 3;
	const parts = { lock: new Float32Array(count), close: new Float32Array(count), hair: /** @type {Float32Array | null} */ (null), tone: 0 };
	const out = coatByRule({ parts, areas: { mane }, position: new Float32Array(position), normal: new Float32Array(normal), index, skinIndex, skinWeight, bones: list.map(([n, parent, a]) => ({ name: n, parent, at: at(a) })) });
	const mean = (/** @type {string} */ n, /** @type {number} */ k) => { const l = name.flatMap((x, i) => (x[0] === n && x[1] > 0.2 && x[1] < 0.8 ? [out?.[i * 4 + k] ?? NaN] : [])); return l.reduce((a, b) => a + b, 0) / l.length; };
	/** length at each tenth along a bone's rod */
	const run = (/** @type {string} */ n) => Array.from({ length: 11 }, (_, e) => { const l = name.flatMap((x, i) => (x[0] === n && x[1] === e / 10 ? [out?.[i * 4 + 3] ?? NaN] : [])); return l.reduce((a, b) => a + b, 0) / l.length; });
	/** how much of one kind a bone's points have */
	const part = (/** @type {'lock' | 'close'} */ k, /** @type {string} */ n) => { const l = name.flatMap((x, i) => (x[0] === n ? [parts[k][i]] : [])); return l.reduce((a, b) => a + b, 0) / l.length; };
	/** the longest of the long hairs on a bone, in the model's own units */
	const hair = (/** @type {string} */ n) => Math.max(0, ...name.flatMap((x, i) => (x[0] === n && parts.hair ? [parts.hair[i * 4 + 3]] : [])));
	return { out, run, part, hair, len: (/** @type {string} */ n) => mean(n, 3), dir: (/** @type {string} */ n) => { const d = [0, 1, 2].map((k) => mean(n, k)); return [d[0] * Math.cos(turn) - d[2] * Math.sin(turn), d[1], d[0] * Math.sin(turn) + d[2] * Math.cos(turn)]; } };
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
	it('a muzzle that hangs on the jaw still ends in a bare nose, and no brow is bare', () => {
		const a = animal({ jaw: true });
		expect(a.run('Jaw')[10]).toBeLessThan(0.005);
		expect(a.run('Jaw')[5]).toBeGreaterThan(0.01);
		expect(Math.min(...a.run('Head'))).toBeGreaterThan(0.01);
	});
	it('a leg gets shorter hair little by little, and its shank still has a coat', () => {
		const run = animal().run('FUpperL');
		for (let i = 1; i < run.length; i++) expect(run[i - 1] - run[i]).toBeLessThan(0.09);
		expect(shareShort(run[8])).toBeGreaterThan(0.25);
	});
	it('locks on the body, close short hairs on the legs and the face, no locks there', () => {
		const a = animal();
		expect(a.part('lock', 'Spine')).toBeGreaterThan(0.4);
		expect(a.part('close', 'FUpperL')).toBeGreaterThan(0.3);
		expect(a.part('close', 'Head')).toBeGreaterThan(0.4);
		expect(a.part('lock', 'Head') + a.part('lock', 'FToeL')).toBe(0);
	});
	it('a mane and a long tail only for an animal that is said to have them', () => {
		expect(animal().hair('Neck')).toBe(0);
		const a = animal({ mane: 1 });
		expect(a.hair('Neck')).toBeGreaterThan(0.05);
		expect(a.hair('Tail2')).toBeGreaterThan(a.hair('Neck'));
		expect(a.hair('FUpperL') + a.hair('Spine') + a.hair('EarL')).toBe(0);
		expect(furOf({ rule: 'animal', areas: { mane: 1, tail: 1 } })?.areas).toEqual({ mane: 1 });
		expect(furOf({ rule: 'animal', areas: { mane: 0 } })).not.toHaveProperty('areas');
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
		const all = (/** @type {number} */ v) => new Float32Array((n + 1) ** 2).fill(v);
		const near = (/** @type {number} */ w) => {
			const [was, c] = [growCoat(s, o), growCoat(s, { ...o, parts: { lock: all(w), close: all(0), hair: null, tone: 0 } })];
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
		const [a, b] = [near(0), near(1)];
		expect(Math.abs(a.middle - a.outer)).toBeLessThan(0.1);
		expect(b.middle - b.outer).toBeGreaterThan(0.25);
		expect([a.down, Math.abs(b.down - LOCK.down) < 0.03]).toEqual([0, true]);
		// long hair comes on top of the coat, and the first half of the list has its half of it
		const hair = new Float32Array((n + 1) ** 2 * 4);
		for (let i = 0; i < 200; i++) hair.set([1, 0, 0, 3], i * 4);
		const c = growCoat(s, { ...o, unit: 0.5, parts: { lock: all(0), close: all(0), hair, tone: 7 } });
		const long = Array.from({ length: c.count }, (_, i) => c.root[i * 4 + 3] > 1);
		expect(c.count - long.filter(Boolean).length).toBe(6000);
		expect(long.every((x, i) => !x || c.tone[i] === 7)).toBe(true);
		expect(Math.max(...c.root.filter((_, i) => i % 4 === 3))).toBe(6);
		expect(long.slice(0, c.count / 2).filter(Boolean).length / long.filter(Boolean).length).toBeCloseTo(0.5, 1);
	});
	it('the soft edge: two thin ends for every second hair and for each long one, fluff between them but not on a face', () => {
		const n = 1000;
		const v = (/** @type {number} */ k) => new Float32Array(n * k).fill(0.5);
		const root = v(4);
		for (let i = 0; i < n; i++) root[i * 4 + 3] = i < 400 ? 0.5 : i < 800 ? 0.05 : 4;
		const f = fringeOf(2, { count: n, root, normal: v(3), lay: v(3), tuft: v(3), rand: v(4), uv: v(2) });
		const of = (/** @type {number} */ from, /** @type {number} */ to, /** @type {boolean} */ fluff) => f.soft.filter((x, k) => (x === FLUFF) === fluff && f.from[k] >= from && f.from[k] < to).length;
		expect([of(0, 400, false), of(0, 400, true), of(400, 800, false), of(400, 800, true), of(800, 1000, false), of(800, 1000, true)]).toEqual([400, 200, 400, 0, 200, 0]);
		f.soft.forEach((x, k) => x === FLUFF && expect(f.root[k * 4 + 3]).toBeLessThan(0.5));
		expect(f.from.every((x, k) => !k || x >= f.from[k - 1])).toBe(true);
	});
	it('a whisker is a small piece however long it is, and two eyes are two', () => {
		const thin = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0.001, 0]);
		expect(pieces(thin, null).size[0]).toBeLessThan(0.1);
		const eye = (/** @type {number} */ x) => [x, 0, 0, x + 1, 0, 0, x, 1, 0, x, 0, 0, x, 1, 0, x, 0, 1];
		expect(eyesOf(new Float32Array([...eye(0), ...eye(5)]), null)).toHaveLength(2);
	});
});
