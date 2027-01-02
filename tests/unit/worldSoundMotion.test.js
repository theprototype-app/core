// World sounds: steps and hits read out of movement (worldSound/motion.js).
import { describe, it, expect } from 'vitest';
import { arrival, footfall, kinks, paces, strengthOf, pitchOf, strideAt } from '../../src/lib/worldSound/motion.js';

const DT = 1 / 60;
/** walk for `seconds` at `speed`, count what is heard @param {ReturnType<typeof paces>} pace @param {number} speed @param {number} seconds @param {number} [dt] */
function walk(pace, speed, seconds, dt = DT) {
	const out = [];
	for (let t = 0; t < seconds; t += dt) {
		const s = pace(speed * dt, dt, true, 0);
		if (s) out.push(s.kind);
	}
	return out;
}

describe('this player, by the distance walked', () => {
	it('a stroll and a run step at a person s pace, whatever the frame rate', () => {
		for (const dt of [1 / 90, 1 / 60, 1 / 25]) {
			const slow = walk(paces(), 1.4, 10, dt);
			expect(slow.length).toBeGreaterThan(14);
			expect(slow.length).toBeLessThan(22);
			expect(new Set(slow)).toEqual(new Set(['walk']));
			const fast = walk(paces(), 5, 10, dt);
			expect(fast.length).toBeGreaterThan(30);
			expect(fast.filter((k) => k === 'run').length).toBeGreaterThan(30);
		}
	});
	it('standing still, a teleport and flying are silent; the first step comes early', () => {
		const pace = paces();
		expect(walk(pace, 0, 5)).toEqual([]);
		expect(pace(8, DT, true, 0)).toBe(null);
		for (let i = 0; i < 120; i++) expect(pace(0.05, DT, false, 0)).toBe(null);
		const p = paces();
		walk(p, 0, 1);
		let t = 0;
		while (!p(1.4 * DT, DT, true, 0)) t += DT;
		expect(t).toBeLessThan((strideAt(1.4) / 1.4) * 0.95);
	});
	it('coming down lands once; off a kerb it is no landing', () => {
		const pace = paces();
		for (let v = 0; v > -6; v -= 9.81 * DT) expect(pace(0, DT, false, v)).toBe(null);
		expect(pace(0, DT, true, 0)).toMatchObject({ kind: 'land' });
		expect(pace(0, DT, true, 0)).toBe(null);
		pace(0, DT, false, -1.5);
		expect(pace(0, DT, true, 0)).toBe(null);
	});
});

describe('one foot', () => {
	/** a step cycle: on the ground, then a half sine up @param {number} t @param {number} period @param {number} lift */
	const foot = (t, period, lift) => Math.max(0, Math.sin((2 * Math.PI * t) / period)) * lift;
	it('is heard once a cycle, within 50 ms of the ground, for a mouse, a person and an elephant, at 60 and at 25 frames', () => {
		for (const [size, period, lift] of [[0.08, 0.3, 0.01], [1.7, 1, 0.15], [1.7, 0.6, 0.35], [3.5, 1.6, 0.3]])
			for (const dt of [1 / 60, 1 / 25]) {
				const down = footfall();
				/** @type {number[]} */
				const at = [];
				for (let t = 0; t < period * 12; t += dt) if (down(foot(t, period, lift), t * 1000, size)) at.push(t);
				expect(at.length).toBeGreaterThanOrEqual(11);
				expect(at.length).toBeLessThanOrEqual(12);
				// it touches down at half the period
				for (const t of at) expect(Math.abs((t % period) - period / 2)).toBeLessThan(0.05);
			}
	});
	it('a sleeper s breathing is no step', () => {
		const down = footfall();
		let n = 0;
		for (let t = 0; t < 20; t += DT) if (down(Math.sin(t * 2) * 0.004, t * 1000, 1.7)) n++;
		expect(n).toBe(0);
	});
});

describe('a hit read from a stream of positions', () => {
	/** drop from h with a bounce, sampled at hz @param {number} h @param {number} hz @param {number} bounce */
	function drop(h, hz, bounce) {
		const read = kinks();
		const hits = [];
		let y = h, v = 0;
		const sub = 1 / 600;
		for (let i = 0; i < 600 * 3; i++) {
			v -= 9.81 * sub;
			y += v * sub;
			if (y < 0) {
				y = 0;
				v = Math.abs(v) > 0.3 ? -v * bounce : 0;
			}
			if (i % Math.round(600 / hz) === 0) {
				const hit = read({ x: i * 0.0004, y, z: 0 }, (i * 1000) / 600);
				if (hit) hits.push(hit);
			}
		}
		return hits;
	}
	it('a drop is heard with about the speed it had, first hit loudest, then silence', () => {
		for (const hz of [20, 60]) {
			const hits = drop(2, hz, 0.4);
			expect(hits.length).toBeGreaterThanOrEqual(1);
			expect(hits.length).toBeLessThanOrEqual(5);
			expect(Math.abs(hits[0].speed - Math.sqrt(2 * 9.81 * 2))).toBeLessThan(1.6);
			expect(hits[0].push.y).toBeGreaterThan(0.95);
			expect(Math.max(...hits.map((h) => h.speed))).toBe(hits[0].speed);
		}
	});
	it('heard from the ~10 Hz stream, eased between two poses, it is as strong as for who steps it, wherever the bounce falls', () => {
		const g = -9.81;
		for (const h of [1, 1.75, 4])
			for (let shift = 0; shift < 100; shift += 10) {
				const real = Math.sqrt(-2 * g * h);
				const down = real / -g; // when it lands, s
				/** @param {number} t s */
				const y = (t) => (t < 0 ? h : t < down ? h + (g * t * t) / 2 : Math.max(0, 0.3 * real * (t - down) + (g * (t - down) ** 2) / 2));
				const read = kinks();
				let hit = null;
				for (let ms = 0; ms < 2000 && !hit; ms += 1000 / 60) {
					const i = Math.floor(ms / 100), f = ms / 100 - i;
					const [a, b] = [y((i * 100 - shift) / 1000), y(((i + 1) * 100 - shift) / 1000)];
					hit = read({ x: 0, y: a + (b - a) * f, z: 0 }, ms);
				}
				expect(hit?.push.y).toBeGreaterThan(0.95);
				expect(Math.abs(strengthOf(arrival(/** @type {any} */ (hit), g)) - strengthOf(real))).toBeLessThan(0.1);
			}
	});
	it('gravity adds to a fall, takes from a throw at the ceiling, and leaves a wall and a carried thing alone', () => {
		/** @param {number} x @param {number} y */
		const at = (x, y) => ({ speed: 4, push: { x, y, z: 0 } });
		expect(arrival(at(0, 1), -10)).toBeCloseTo(5);
		expect(arrival(at(0, -1), -10)).toBeCloseTo(3);
		expect(arrival(at(1, 0), -10)).toBeCloseTo(4);
		expect(arrival(at(0, 1), 0)).toBeCloseTo(4);
	});
	it('a thing at rest, one that is carried smoothly and one that is put somewhere else hit nothing', () => {
		const rest = kinks(), carried = kinks(), put = kinks();
		for (let i = 0; i < 200; i++) {
			const t = i * 50;
			expect(rest({ x: Math.sin(i) * 0.002, y: 0, z: 0 }, t)).toBe(null);
			expect(carried({ x: Math.sin(i * 0.05) * 1.5, y: 1, z: 0 }, t)).toBe(null);
			expect(put({ x: i < 100 ? 0 : 50, y: 0, z: 0 }, t)).toBe(null);
		}
	});
});

it('strength and pitch stay in their range and in order', () => {
	expect(strengthOf(0)).toBe(0);
	expect(strengthOf(1.2)).toBeLessThan(0.3);
	expect(strengthOf(4)).toBeGreaterThan(strengthOf(2));
	expect(strengthOf(500)).toBe(1);
	expect(pitchOf(0.05)).toBeGreaterThan(pitchOf(2));
	expect(pitchOf(NaN)).toBe(1);
});
