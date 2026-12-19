// gaps G2 — kit.race on the logic sim: gates in order, laps, the derived clock, the shared start,
// the device best, touch by the player's own position.
import { describe, it, expect } from 'vitest';
import { createSim, agree } from './logicSim.js';
import { passGate, orderedGates } from '../../../src/lib/kit/race.js';
import { hudFormat, hudClock } from '../../../src/lib/hudFormat.js';

const R = (/** @type {any} */ sim, /** @type {string} */ id) => sim.peer(id).kit.impls.race;
const GATES = [
	{ id: 'g1', order: 1 },
	{ id: 'g2', order: 2 },
	{ id: 'fin', order: 3 }
];
/** the same gates and rules on every peer @param {any} sim @param {any} [rules] */
const setup = (sim, rules) => {
	for (const p of sim.peers.values()) {
		for (const g of GATES) p.kit.impls.race.extra.register(g);
		if (rules) p.kit.impls.race.extra.configure(rules);
	}
};

describe('kit.race — pure', () => {
	it('orders gates by number, then id', () => {
		const reg = new Map([['b', { order: 2, radius: 3 }], ['z', { order: 1, radius: 3 }], ['a', { order: 2, radius: 3 }]]);
		expect(orderedGates(reg).map((g) => g.id)).toEqual(['z', 'a', 'b']);
	});
	it('only the next gate counts; the last gate ends a lap and the last lap ends the race', () => {
		const row = { at: 1000, gate: 0, lap: 0, lapAt: 1000, laps: [], end: 0, place: 0 };
		expect(passGate(row, 1, 2, 2, 2000)).toBe(null);
		const a = passGate(row, 0, 2, 2, 2000);
		expect(a?.row.gate).toBe(1);
		const b = passGate(a?.row, 1, 2, 2, 4000);
		expect(b?.lap).toEqual({ n: 1, time: 3 });
		expect(b?.finished).toBe(null);
		const c = passGate(passGate(b?.row, 0, 2, 2, 5000)?.row, 1, 2, 2, 9500);
		expect(c?.lap).toEqual({ n: 2, time: 5.5 });
		expect(c?.finished).toEqual({ time: 8.5 });
		expect(passGate(c?.row, 0, 2, 2, 9900)).toBe(null);
	});
	it('{t} shows seconds as a clock', () => {
		expect(hudClock(65.321)).toBe('1:05.32');
		expect(hudClock(0)).toBe('0:00.00');
		expect(hudClock(3725.5)).toBe('1:02:05.50');
		expect(hudFormat('Time {t}', 9.5, 0)).toBe('Time 0:09.50');
		expect(hudFormat('{v}s', 9.5, 1)).toBe('9.5s');
	});
});

describe('kit.race — gates in order', () => {
	it('a wrong gate counts nothing; in order finishes, the clock stops, everyone agrees', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		setup(sim);
		R(sim, 'b').extra.enter();
		sim.settle();
		sim.advance(1000);
		R(sim, 'b').gate('g2');
		R(sim, 'b').gate('fin');
		sim.settle();
		expect(R(sim, 'b').nextGate()).toBe(1);
		R(sim, 'b').gate('g1');
		sim.advance(2000);
		R(sim, 'b').gate('g2');
		sim.advance(1500);
		let finish = /** @type {any} */ (null);
		R(sim, 'a').on('finish', (/** @type {any} */ e) => (finish = e));
		R(sim, 'b').gate('fin');
		sim.settle();
		expect(R(sim, 'b').finished()).toBe(true);
		expect(R(sim, 'b').place()).toBe(1);
		const t = R(sim, 'b').time();
		expect(t).toBeGreaterThanOrEqual(4.5);
		expect(finish?.by).toBe('b');
		sim.advance(5000);
		expect(R(sim, 'b').time()).toBe(t);
		expect(R(sim, 'b').lapTime()).toBe(t);
		// another peer has not raced: its own values stay at the start
		expect(R(sim, 'a').finished()).toBe(false);
		expect(R(sim, 'a').extra.standings()[0]).toMatchObject({ id: 'b', finished: true, place: 1 });
		// a gate after the finish counts nothing
		R(sim, 'b').gate('g1');
		sim.settle();
		expect(R(sim, 'b').nextGate()).toBe(0);
		expect(agree(sim)).toBe(true);
	});
	it('laps: the gates again, lap times kept, best lap is the fastest', () => {
		const sim = createSim({ peers: ['a'] });
		setup(sim, { laps: 2 });
		R(sim, 'a').extra.enter();
		for (const ms of [3000, 2000]) {
			for (const g of GATES) {
				sim.advance(ms / 3);
				R(sim, 'a').gate(g.id);
			}
			sim.settle();
		}
		expect(R(sim, 'a').finished()).toBe(true);
		expect(R(sim, 'a').laps()).toBe(2);
		expect(R(sim, 'a').bestLap()).toBeLessThan(R(sim, 'a').extra.standings()[0].laps[0]);
		expect(R(sim, 'a').lap()).toBe(2);
	});
	it('a Race gate node seen by every peer passes once, for the peer whose event it was', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		setup(sim);
		for (const id of ['a', 'b']) sim.peer(id).kit.runNodeAction('kit-race-gate', { gate: 'g1', order: 1, respawn: false }, { rid: 'node:n:5', from: 'b' });
		sim.settle();
		expect(R(sim, 'b').nextGate()).toBe(2);
		expect(R(sim, 'a').nextGate()).toBe(1);
		expect(agree(sim)).toBe(true);
	});
	it('a passed gate with respawn on becomes the racer\'s own start', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		setup(sim);
		R(sim, 'b').gate('g1');
		sim.settle();
		expect(sim.peer('a').kit.impls.starts.extra.current().start.b).toBe('g1');
	});
});

describe('kit.race — the shared start and the best time', () => {
	it('Start race puts everyone back to gate 1 on one clock; "Finish wins" wins the round once', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		setup(sim, { win: true });
		R(sim, 'b').gate('g1');
		sim.settle();
		sim.peer('a').kit.impls.round.start();
		sim.settle();
		R(sim, 'a').start();
		sim.settle();
		expect(R(sim, 'b').nextGate()).toBe(1);
		sim.advance(4000);
		// entering Play after the shared start joins its clock
		R(sim, 'b').extra.enter();
		sim.settle();
		expect(R(sim, 'b').time()).toBeGreaterThanOrEqual(4);
		for (const g of GATES) R(sim, 'b').gate(g.id);
		sim.settle();
		expect(R(sim, 'b').place()).toBe(1);
		expect(['won', 'results']).toContain(sim.peer('a').kit.impls.round.phase());
	});
	it('the device best: kept by the racer\'s own device, beaten only by a faster run', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		setup(sim);
		const heard = { a: 0, b: 0 };
		R(sim, 'a').on('newBest', () => heard.a++);
		R(sim, 'b').on('newBest', () => heard.b++);
		const run = (/** @type {number} */ ms) => {
			R(sim, 'a').start();
			sim.settle();
			sim.advance(ms);
			for (const g of GATES) R(sim, 'b').gate(g.id);
			sim.settle();
		};
		run(5000);
		const first = R(sim, 'b').best();
		expect(first).toBeGreaterThanOrEqual(5);
		expect(R(sim, 'a').best()).toBe(0);
		run(8000);
		expect(R(sim, 'b').best()).toBe(first);
		run(2000);
		expect(R(sim, 'b').best()).toBeLessThan(first);
		expect(heard).toEqual({ a: 0, b: 2 });
	});
	it('touch asks only for the next gate, within its radius', () => {
		const sim = createSim({ peers: ['a'] });
		setup(sim);
		const at = { g1: [0, 0, 0], g2: [20, 0, 0], fin: [40, 0, 0] };
		const pos = (/** @type {string} */ id) => /** @type {any} */ (at)[id] ?? null;
		expect(R(sim, 'a').extra.touchCheck([20, 1.6, 0], pos)).toBe('');
		expect(R(sim, 'a').extra.touchCheck([1, 1.6, 0], pos)).toBe('g1');
		sim.settle();
		expect(R(sim, 'a').extra.touchCheck([1, 1.6, 0], pos)).toBe('');
		expect(R(sim, 'a').extra.touchCheck([21, 1.6, 1], pos)).toBe('g2');
	});
});
