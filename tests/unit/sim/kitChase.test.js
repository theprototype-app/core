// kit.chase + chase/chaseHost: the wall behind the players, on the logic sim (two peers, a real wire check).
import { describe, it, expect } from 'vitest';
import { createSim, agree } from './logicSim.js';
import { createChaseHost } from '../../../src/lib/chase/chaseHost.js';
import { wallAt } from '../../../src/lib/chase/chaseWallCore.js';

const CONFIG = { points: [[0, 10, 0], [0, 20, 2000]], speed: 30, start: 200, near: 40, far: 250, back: 150, mercy: 0 };
const api = (/** @type {any} */ sim, /** @type {string} */ id) => sim.peer(id).kit.impls.chase;

/** every peer flies along z at its own speed; restart = back to z 0 @param {Record<string, number | null>} speeds null = not playing @param {any} [config] */
function world(speeds, config = CONFIG) {
	const sim = createSim({ peers: Object.keys(speeds) });
	/** @type {Record<string, any>} */
	const p = {};
	for (const [id, v] of Object.entries(speeds)) {
		p[id] = { id, z: 0, v, held: false, home: true, restarts: 0, calm: false };
		api(sim, id).extra.configure(config);
		p[id].host = createChaseHost(api(sim, id).host, {
			now: sim.now,
			isAuthority: () => id === Object.keys(speeds)[0],
			me: () => (p[id].v === null ? null : [0, 10, p[id].z]),
			others: () => Object.values(p).filter((o) => o.id !== id && o.v !== null).map((o) => ({ id: o.id, at: [0, 10, o.z] })),
			held: () => p[id].held,
			points: (c) => c.points ?? null,
			restart: () => {
				p[id].restarts++;
				if (p[id].home) p[id].z = 0;
				return p[id].home;
			},
			calm: () => p[id].calm
		});
	}
	const run = (/** @type {number} */ seconds) => {
		for (let i = 0; i < seconds * 20; i++) {
			for (const o of Object.values(p)) {
				if (o.v !== null) o.z += o.v / 20;
				o.host.tick();
			}
			sim.advance(50);
		}
	};
	const front = (/** @type {string} */ id) => {
		const r = api(sim, id).host.state().run;
		return r ? wallAt(r, sim.now()) : null;
	};
	return { sim, p, run, front };
}

describe('kit.chase', () => {
	it('starts behind the first player to press Play and comes closer to a slow one', () => {
		const w = world({ a: null });
		w.run(1);
		expect(w.front('a')).toBe(null);
		w.p.a.v = 20;
		w.run(1);
		expect(w.front('a')).toBeLessThan(-140);
		const gap = api(w.sim, 'a').gap();
		w.run(6);
		expect(api(w.sim, 'a').gap()).toBeLessThan(gap - 20);
		expect(api(w.sim, 'a').chasing()).toBe(true);
		expect(api(w.sim, 'a').dark()).toBeGreaterThan(0);
		expect(w.sim.refused).toEqual([]);
	});

	it('two devices see the wall in one place, and few messages keep it there', () => {
		const w = world({ a: 28, b: 32 });
		w.run(20);
		expect(Math.abs(/** @type {number} */ (w.front('a')) - /** @type {number} */ (w.front('b')))).toBeLessThan(0.01);
		expect(agree(w.sim)).toBeTruthy();
		expect(w.sim.log.filter((/** @type {any} */ m) => m.msg.type === 'kit').length).toBeLessThan(25);
	});

	it('a guest it catches goes home, everybody hears it, and the front gives room', () => {
		const w = world({ a: 34, b: 34 });
		/** @type {any[]} */
		const heard = [];
		api(w.sim, 'a').on('caught', (/** @type {any} */ e) => heard.push(e.by));
		w.run(4);
		w.p.b.v = 3;
		w.run(14);
		expect(w.p.b.restarts).toBe(1);
		expect(w.p.a.restarts).toBe(0);
		expect(heard).toEqual(['b']);
		w.sim.settle();
		expect(/** @type {number} */ (w.front('a'))).toBeLessThan(60);
	});

	it('a player who may not ask (a play guest) still gets room from the authority', () => {
		const w = world({ a: 34, b: 34 });
		w.run(3);
		w.p.b.v = 0;
		w.p.b.host.tick = () => {};
		w.run(18);
		expect(/** @type {number} */ (w.front('a'))).toBeLessThan(w.p.b.z);
	});

	it('caught again at the same gate: more room each time', () => {
		const w = world({ a: 0 });
		const rooms = [];
		for (let i = 0, last = 0; i < 900 && rooms.length < 3; i++) {
			w.run(0.1);
			if (w.p.a.restarts > last) {
				last = w.p.a.restarts;
				rooms.push(-/** @type {number} */ (w.front('a')));
			}
		}
		expect(rooms.length).toBe(3);
		expect(rooms[1]).toBeGreaterThan(rooms[0] + 50);
		expect(rooms[2]).toBeGreaterThan(rooms[1] + 50);
	});

	it('nowhere to go back to: the wall still gives room and asks once', () => {
		const w = world({ a: 5 });
		w.p.a.home = false;
		w.run(12);
		expect(w.p.a.restarts).toBe(1);
		expect(api(w.sim, 'a').gap()).toBeGreaterThan(50);
	});

	it('a crash that puts you back at a gate behind the front is no catch, and there is room', () => {
		const w = world({ a: 34 });
		/** @type {any[]} */
		const heard = [];
		api(w.sim, 'a').on('caught', (/** @type {any} */ e) => heard.push(e));
		w.run(10);
		w.p.a.z = /** @type {number} */ (w.front('a')) + 30;
		w.run(0.1);
		expect(heard).toEqual([]);
		expect(w.p.a.restarts).toBe(0);
		expect(api(w.sim, 'a').gap()).toBeGreaterThan(130);
	});

	it('waits while the game is paused, goes on after, and starts fresh when everybody left Play', () => {
		const w = world({ a: 30 });
		w.run(5);
		w.p.a.held = true;
		w.p.a.v = 0;
		w.run(0.1);
		const at = w.front('a');
		w.run(5);
		expect(w.front('a')).toBe(at);
		w.p.a.held = false;
		w.p.a.v = 30;
		w.run(2);
		expect(w.front('a')).toBeGreaterThan(/** @type {number} */ (at) + 20);
		w.p.a.v = null;
		w.run(0.2);
		expect(w.front('a')).toBe(null);
		expect(api(w.sim, 'a').chasing()).toBe(false);
	});

	it('Stop takes it away until Start', () => {
		const w = world({ a: 30 });
		w.run(3);
		api(w.sim, 'a').stop();
		w.run(2);
		expect(w.front('a')).toBe(null);
		api(w.sim, 'a').start();
		w.run(1);
		expect(w.front('a')).toBeLessThan(0);
	});

	it('a guest cannot place the wall, only the authority; back never moves it forward', () => {
		const w = world({ a: 30, b: 30 });
		w.run(3);
		const before = /** @type {number} */ (w.front('a'));
		api(w.sim, 'b').host.run({ at: w.sim.now(), s: 900, v: 200 });
		api(w.sim, 'b').host.back({ at: w.sim.now(), s: 900, v: 0 }, false);
		w.sim.settle();
		expect(/** @type {number} */ (w.front('a'))).toBeLessThan(before + 20);
	});

	it('reduced motion: no shaking, the rest stays; the front stands on the path', () => {
		const w = world({ a: 2 }, { ...CONFIG, kind: 'snow' });
		w.run(5);
		expect(api(w.sim, 'a').shake()).toBeGreaterThan(0);
		w.p.a.calm = true;
		w.run(0.1);
		expect(api(w.sim, 'a').shake()).toBe(0);
		expect(api(w.sim, 'a').sound()).toBeGreaterThan(0);
		const [x, y] = api(w.sim, 'a').front();
		expect(x).toBe(0);
		expect(y).toBeGreaterThanOrEqual(10);
		expect(api(w.sim, 'a').heading()).toBeCloseTo(0);
	});
});
