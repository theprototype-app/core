// 204: how an animal moves over the ground in the app. Red on 2.8.0: there it slid at slow speeds, at every start and at every stop.
import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { animal, walk, slides, LEGS } from './helpers/creatureWalker.js';
import { normalizeAnimGraph } from '../../src/lib/tpanim/animGraph.js';

const LIMIT = 5; // mm a picture, 30 pictures a second

describe.each(['wolf', 'cat'])('a %s over the ground', (name) => {
	const speeds = (/** @type {any} */ b) => [0.2, 0.25, 0.3, 0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.8, 2.1, 2.5, 3, 3.5, 4, 4.5, 5, 5.6, b.walkSpeed, b.runSpeed, b.sprintSpeed].filter((s) => s <= b.sprintSpeed);

	it('a standing paw stands, and a landing one comes straight down, at every speed', () => {
		const A = animal(name);
		for (const s of speeds(A.blend)) {
			const r = slides(walk(A, () => s, 7), A.H, 2);
			expect(r.pairs, s + ' m/s: paws do stand').toBeGreaterThan(20);
			expect(r.stand, s + ' m/s, standing').toBeLessThan(LIMIT);
			expect(r.land, s + ' m/s, landing').toBeLessThan(LIMIT);
		}
	});

	it('standing never mixes with moving feet, and a steady speed is one gait', () => {
		const A = animal(name);
		for (const s of speeds(A.blend)) {
			const w = walk(A, () => s, 3).at(-1)?.w ?? {}, gaits = new Set(Object.keys(w).filter((k) => w[k] > 0).map((k) => k.replace('Short', '')));
			expect([...gaits], s + ' m/s').toHaveLength(1);
			expect(gaits.has('Idle'), s + ' m/s').toBe(false);
		}
	});

	it('a slow walk takes shorter and fewer steps', () => {
		const A = animal(name), W = A.blend.walkSpeed, rate = (/** @type {number} */ s) => { const p = walk(A, () => s, 6); return (p[180].stride - p[90].stride) / 3; };
		const slow = rate(W * 0.4), own = rate(W);
		expect(slow).toBeLessThan(own * 0.8);
		expect((W * 0.4) / slow).toBeLessThan((W / own) * 0.8);
	});

	it('a start and a stop are steps, not slides, wherever in the stride it stops', () => {
		const A = animal(name), W = A.blend.walkSpeed;
		for (const s of [W * 0.5, W]) for (let k = 0; k < 8; k++) {
			const end = 4 + (k / 8) * (W / s), p = walk(A, (t) => (t > 1 && t < end ? s : 0), end + 2);
			const what = `${s.toFixed(2)} m/s, stop at ${end.toFixed(2)}`;
			expect(slides(p, A.H, 0.9, 2).stand, what + ': start').toBeLessThan(LIMIT);
			expect(slides(p, A.H, end - 0.1).stand, what + ': stop').toBeLessThan(LIMIT);
			// within a second every paw is back under the body
			const q = p.find((v) => v.t > end + 1.1), rest = walk(animal(name), () => 0, 0.1)[0];
			if (q) for (const l of LEGS) expect(Math.hypot(q.paw[l][0] - q.x - rest.paw[l][0], q.paw[l][2] - rest.paw[l][2]), what + ' ' + l).toBeLessThan(A.H * 0.08);
		}
	});

	it('turning on the spot and a peer whose place comes 20 times a second: the paws stand too', () => {
		const A = animal(name);
		expect(slides(walk(A, () => 0, 5, { turn: (t) => (t > 1 && t < 4 ? 1 : 0) }), A.H, 0.5).stand).toBeLessThan(LIMIT);
		const B = animal(name);
		expect(slides(walk(B, () => B.blend.walkSpeed, 6, { samples: 20 }), B.H, 2).stand).toBeLessThan(LIMIT);
	});

	it('each hind paw is followed by the front paw of its side, slow and at its own speed', () => {
		const A = animal(name);
		for (const s of [0.2, 0.3, A.blend.walkSpeed]) {
			const p = walk(A, () => s, 12, { fps: 60 }).filter((q) => q.t > 3), low = A.H * 0.006, order = [];
			for (let i = 1; i < p.length; i++) for (const l of LEGS) if (p[i].paw[l][1] < low && p[i - 1].paw[l][1] >= low && order.at(-1) !== l) order.push(l);
			const at = order.indexOf('HL');
			expect(order.slice(at, at + 8).join(' '), s + ' m/s').toBe('HL FL HR FR HL FL HR FR');
		}
	});

	it('an animal made before this has no short steps and no legs in its graph: it still never mixes standing with walking', () => {
		const A = animal(name, (g) => { const { legs, walkShort, runShort, ...blend } = g.states[0].blend; return { ...g, states: [{ ...g.states[0], blend }, ...g.states.slice(1)] }; });
		expect(A.feet).toBe(null);
		const p = walk(A, () => 0.3, 7), r = slides(p, A.H, 2);
		expect(p.at(-1)?.w).toEqual({ Walk: 1 });
		expect(r.pairs).toBeGreaterThan(20);
	});
});

/** what real animals do (plan 204, materials/creature-walk/README.md); only what we could measure on them */
const REAL = {
	wolf: { stride: [0.9, 1.05], front: [0.66, 0.76], hind: [0.62, 0.7], nose: [-0.16, 0] },
	cat: { stride: [0.74, 0.86], front: [0.56, 0.64], hind: [0.52, 0.6], nose: [-0.12, 0.05] }
};
describe.each(/** @type {['wolf' | 'cat', any][]} */ (Object.entries(REAL)))('the walk of a %s beside a real one', (name, real) => {
	const A = animal(name), back = A.H * 1.28, v = new Vector3(), w = new Vector3();
	const yaw = (/** @type {string} */ a, /** @type {string} */ b) => (A.by[a].getWorldPosition(v), A.by[b].getWorldPosition(w), Math.atan2(w.z - v.z, w.x - v.x));
	const lean = (/** @type {string} */ e) => (A.by[e + 'UpperL'].getWorldPosition(v), A.by[e + 'UpperR'].getWorldPosition(w), Math.atan2(v.y - w.y, w.z - v.z));
	const pictures = walk(A, () => A.blend.walkSpeed, 10, { fps: 60, seen: () => ({ hips: Math.atan2(...(/** @type {[number, number]} */ ((A.by.HUpperL.getWorldPosition(v), A.by.HUpperR.getWorldPosition(w), [v.x - w.x, w.z - v.z])))), tail: yaw('Tail2', 'Tail1'), tip: yaw('Tail5', 'Tail4'), chest: lean('F'), rump: lean('H'), nose: A.by.Head.localToWorld(v.copy(A.nose.at)).x }) }).filter((p) => p.t > 3);
	/** size and place in the stride of the once-a-stride part @param {string} k */
	const wave = (k) => {
		let c = 0, s = 0;
		const mean = pictures.reduce((a, p) => a + p.more[k], 0) / pictures.length;
		for (const p of pictures) (c += (p.more[k] - mean) * Math.cos(2 * Math.PI * p.stride)), (s += (p.more[k] - mean) * Math.sin(2 * Math.PI * p.stride));
		return { size: (2 * Math.hypot(c, s)) / pictures.length, at: Math.atan2(s, c) / (2 * Math.PI) };
	};
	const between = (/** @type {number} */ x, /** @type {number[]} */ [a, b], what = '') => (expect(x, what).toBeGreaterThan(a), expect(x, what).toBeLessThan(b));

	it('takes as long, and keeps its paws down as long', () => {
		between(A.durations.Walk / A.blend.strides.walk, real.stride);
		for (const l of LEGS) between(pictures.filter((p) => p.paw[l][1] < A.H * 0.006).length / pictures.length, l[0] === 'F' ? real.front : real.hind, l);
	});
	it('the front paws land just behind the nose', () => {
		let n = 0;
		for (let i = 1; i < pictures.length; i++) for (const l of ['FL', 'FR']) if (pictures[i].paw[l][1] < A.H * 0.006 && pictures[i - 1].paw[l][1] >= A.H * 0.006) n++, between((pictures[i].paw[l][0] - pictures[i].more.nose) / back, real.nose, l);
		expect(n).toBeGreaterThan(5);
	});
	it('the chest leans against the hips, and the tail follows the hips, its end later still', () => {
		expect(wave('chest').size).toBeGreaterThan(0.04);
		expect(wave('rump').size).toBeGreaterThan(0.08);
		const late = (/** @type {string} */ a, /** @type {string} */ b) => (((wave(a).at - wave(b).at) % 1) + 1) % 1;
		between(late('tail', 'hips'), [0.02, 0.25], 'root after the hips');
		between(late('tip', 'tail'), [0.05, 0.5], 'end after the root');
	});
});

describe('the legs in the graph', () => {
	const graph = () => animal('wolf').graph;
	it('are kept whole', () => {
		const g = graph();
		expect(normalizeAnimGraph(JSON.parse(JSON.stringify(g)))).toEqual(g);
		expect(g.states[0].blend.legs).toHaveLength(4);
	});
	it('are dropped when anything is wrong with them', () => {
		for (const bad of [null, [], 'x', [1, 2, 3, 4], [{ bones: ['a'] }, {}, {}, {}]]) {
			const g = graph();
			g.states[0].blend.legs = bad;
			expect(normalizeAnimGraph(g).states[0].blend.legs).toBe(undefined);
		}
	});
});
