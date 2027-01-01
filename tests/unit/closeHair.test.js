// Fine curls near on a phone: the picture is raised only with room, goes back within about 2 s under 58 and is not raised again while the head stays.
import { describe, it, expect } from 'vitest';
import {
	createGovernor,
	phoneThresholds,
	overridesAt,
	HAIR_LEVEL
} from '../../src/lib/qualityGovernorCore.js';
import { createCloseHair, GONE_AFTER } from '../../src/lib/hair/closeHair.js';
import { fineWatch } from '../../src/lib/hair/strandsCore.js';

const B = 1000 / 60;
const scale = (/** @type {number} */ level) => overridesAt(level).dprScale;
/** 57.6 pictures a second, 4 % late: under 58, and too few late frames for the ladder's own rule (over 5 %) */
const slow = (/** @type {number} */ i) => (i % 24 === 0 ? 2 * B : B);
/** 56.5, 6 % late, as measured on the phone */
const slower = (/** @type {number} */ i) => (i % 16 === 0 ? 2 * B : B);
const smooth = () => B;

/** @param {any} g @param {number} from s @param {number} to s @param {(level: number, i: number) => number} cost @param {'fine'|'near'|''} hair @param {any} [more] */
function run(g, from, to, cost, hair, more = {}) {
	/** @type {{ t: number, level: number, step?: string }[]} */
	const moves = [];
	let next = 0;
	for (let t = from * 1000, i = 1; t < to * 1000; i++) {
		const ms = cost(g.level(), i);
		t += ms;
		g.noteFrame(ms, t);
		if (t < next) continue;
		next = t + 250;
		const d = g.decide(t, { profile: 'desktop', heavy: true, calls: 60, hair, ...more });
		if (d.moved) moves.push({ t: t / 1000, level: d.level, step: d.step });
	}
	return moves;
}
const phone = (level = HAIR_LEVEL, hz = 60) => {
	const g = createGovernor();
	g.setThresholds(phoneThresholds(hz));
	g.setLevel(level, 0);
	return g;
};
/** curls: too much at the whole resolution only */
const curls = (/** @type {number} */ level, /** @type {number} */ i) =>
	scale(level) === 1 ? slow(i) : B;

describe('the picture and fine hair near', () => {
	it('the premise: without the guard 57.6 a second stays for good', () => {
		const g = phone();
		run(g, 0, 60, curls, '');
		expect(scale(g.level())).toBe(1);
	});
	it('goes back in one step within about 2 s, and does not try again while the head stays', () => {
		const g = phone(),
			moves = run(g, 0, 300, curls, 'fine');
		const up = moves.findIndex((m) => scale(m.level) === 1),
			back = moves[up + 1];
		expect(up).toBeGreaterThan(0);
		expect(back).toMatchObject({ level: HAIR_LEVEL, step: 'hair' });
		expect(back.t - moves[up].t).toBeLessThan(2.6);
		expect(moves.length).toBe(up + 2);
	});
	it('so it does at the 56.5 a second of the phone', () => {
		const g = phone(),
			moves = run(g, 0, 120, (level, i) => (scale(level) === 1 ? slower(i) : B), 'fine');
		expect(moves.at(-1)).toMatchObject({ level: HAIR_LEVEL, step: 'hair' });
		expect(moves.filter((m) => m.step === 'hair').length).toBe(1);
	});
	it('raises it again once the head has left', () => {
		const g = phone();
		run(g, 0, 60, curls, 'fine');
		expect(g.level()).toBe(HAIR_LEVEL);
		run(g, 60, 120, smooth, '');
		expect(scale(g.level())).toBe(1);
	});
	it('stays down when fine ends but the head stays', () => {
		const g = phone();
		run(g, 0, 60, curls, 'fine');
		expect(run(g, 60, 160, smooth, 'near')).toEqual([]);
	});
	it('raises only with room: 3 % late is enough without hair, not with it', () => {
		const some = (/** @type {number} */ _, /** @type {number} */ i) => (i % 33 === 0 ? 2 * B : B);
		expect(run(phone(), 0, 30, some, '').length).toBeGreaterThan(0);
		expect(run(phone(), 0, 60, some, 'fine')).toEqual([]);
	});
	it('a phone that keeps up gets the whole picture', () => {
		const g = phone();
		run(g, 0, 60, smooth, 'fine');
		expect(scale(g.level())).toBe(1);
	});
	it('a picture that was high before the hair came goes to 61 %', () => {
		const g = phone(0),
			moves = run(g, 0, 8, (_, i) => slow(i), 'fine');
		expect(moves[0].level).toBe(HAIR_LEVEL);
		expect(moves[0].t).toBeLessThan(2.6);
	});
	it('one long hitch is not a slow picture', () => {
		const g = phone(0);
		expect(run(g, 0, 10, (_, i) => (i === 240 ? 120 : B), 'fine')).toEqual([]);
	});
	it('a browser held at 30 or 50 a second is on time', () => {
		for (const hz of [30, 50])
			expect(run(phone(0, hz), 0, 20, () => 1000 / hz, 'fine')).toEqual([]);
	});
	it('leaves "Keep full quality" alone', () => {
		expect(
			run(phone(0), 0, 20, (_, i) => slow(i), 'fine', { snoozed: true, heavy: false })
		).toEqual([]);
	});
});

describe('is the hair near', () => {
	it('from a third of the picture, until it is small or out of sight for 3 s', () => {
		const c = createCloseHair();
		c.seen(0, 0.3, true);
		expect(c.state(0)).toBe('');
		c.seen(100, 0.5, true);
		c.seen(200, 0.3, false);
		expect(c.state(200)).toBe('near');
		c.seen(300, 0.1, false);
		expect(c.state(300)).toBe('near');
		c.seen(200 + GONE_AFTER + 1, 0.3, true);
		expect(c.state(200 + GONE_AFTER + 1)).toBe('');
	});
});

describe('fine hair while the picture gives way', () => {
	const ready = () => {
		const w = fineWatch();
		let on = false;
		for (let t = 0; t < 6000; t += B) (w.frame(B, t), (on = w.decide(t, 2)));
		expect(on).toBe(true);
		return w;
	};
	it('stays fine when the picture was lowered for it, not when it fell for another reason', () => {
		expect(ready().decide(6000, 1.2, { canGive: false, gave: true })).toBe(true);
		expect(ready().decide(6000, 1.2, { canGive: false, gave: false })).toBe(false);
	});
	it('late frames wait for a lower picture, but not for ever', () => {
		const until = (/** @type {any} */ picture) => {
			const w = ready();
			for (let t = 6000; t < 20000; t += 25) {
				w.frame(25, t);
				if (!w.decide(t, 2, picture)) return t - 6000;
			}
		};
		expect(until(undefined)).toBeLessThan(1000);
		expect(until({ canGive: true, gave: false })).toBeGreaterThan(3500);
		expect(until({ canGive: true, gave: false })).toBeLessThan(5500);
	});
});
