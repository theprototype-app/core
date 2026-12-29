// The chase wall's front: its keeper (the authority) moves it, a player only asks for room, and it stays on or near the path.
import { beforeEach, describe, expect, it } from 'vitest';
import { createKit } from '../../src/lib/kit/core.js';
import chase from '../../src/lib/kit/chase.js';
import * as W from '../../src/lib/chase/chaseWallCore.js';
import { createChaseHost } from '../../src/lib/chase/chaseHost.js';

const NOW = 100000;
const cfg = W.wallConfig({});
/** @type {any} */ let kit;
/** @type {any[]} */ let sent;
let rid = 0;
const run = () => kit.impls.chase.host.state().run;
/** a request of player B, as it arrives on B's connection; `from` = the player it names */
const ask = (/** @type {string} */ op, /** @type {any[]} */ args, /** @type {string | undefined} */ from) =>
	kit.receive({ type: 'kitreq', rid: `r${++rid}`, piece: 'chase', op, args, ...(from === undefined ? {} : { from }) }, 'B');

beforeEach(() => {
	sent = [];
	kit = createKit(/** @type {any} */ ({ me: () => 'A', now: () => NOW, send: (/** @type {any} */ m) => sent.push(m), isAuthority: () => true, authorityId: () => 'A' }), /** @type {any} */ ([{ name: 'chase', piece: chase }]));
	kit.impls.chase.host.run({ at: NOW, s: 0, v: 30 });
});

describe('a run comes from its keeper', () => {
	it.each([['the player itself', 'B'], ['an earlier keeper', 'OLD'], ['nobody', ''], ['no name at all', undefined], ['the keeper', 'A']])('a request that names %s does not move the front', (_name, from) => {
		ask('run', [{ at: NOW, s: 333, v: 1 }], from);
		expect(run()).toEqual({ at: NOW, s: 0, v: 30 });
	});

	it('the keeper moves it, never with a time that is still to come', () => {
		kit.impls.chase.host.run({ at: NOW + 60000, s: 40, v: 20 });
		expect(run()).toEqual({ at: NOW, s: 40, v: 20 });
	});

	it('a run with a time still to come starts now', () => {
		expect(W.nextRun({ at: 1e300, s: 50, v: 30 }, NOW, 5000, cfg)).toEqual({ at: NOW, s: 50, v: 30 });
	});

	it('the front is a place on any run', () => {
		const track = W.makeTrack([[0, 0, 0], [0, 0, 100], [50, 0, 200]]);
		const p = W.trackPoint(/** @type {any} */ (track), W.wallAt({ at: -1.7e308, s: 0, v: 240 }, NOW));
		expect([p.x, p.z].every(Number.isFinite)).toBe(true);
		expect(W.wallAt({ at: -1e15, s: 0, v: 240 }, NOW)).toBeLessThanOrEqual(1e6);
	});
});

describe('room for a player who starts again', () => {
	it('goes back no further than the start and the largest room', () => {
		kit.impls.chase.host.run({ at: NOW, s: 1000, v: 30 });
		ask('back', ['', { at: 0, s: -1e6, v: 0 }, true], 'B');
		expect(run().s).toBeGreaterThanOrEqual(-(W.TRACK_SLACK + 4 * cfg.back));
		expect(run().s).toBeLessThan(0);
	});

	it('leaves the pace to the wall: asked for again and again, the front runs no faster than by itself', () => {
		let now = NOW;
		kit = createKit(/** @type {any} */ ({ me: () => 'A', now: () => now, send: () => {}, isAuthority: () => true, authorityId: () => 'A' }), /** @type {any} */ ([{ name: 'chase', piece: chase }]));
		const wall = kit.impls.chase.host;
		wall.run({ at: now, s: 0, v: 30 });
		for (let i = 0; i < 600; i++) {
			now += 100;
			const here = W.wallAt(/** @type {any} */ (W.asRun(run())), now);
			if (i % 5 === 0) ask('back', ['', { at: now, s: 1e6, v: 240 }, false], 'B');
			expect(run().v).toBeLessThanOrEqual(39);
			const next = W.nextRun(/** @type {any} */ (W.asRun(run())), now + 16, here + 100, cfg);
			if (next) wall.run(next);
		}
		expect(W.wallAt(/** @type {any} */ (W.asRun(run())), now)).toBeLessThanOrEqual(60 * 39);
	});

	it.each([['slowest', 0.5], ['fastest', 120]])('an honest player gets room and the same pace at the %s wall', (_name, speed) => {
		const own = W.wallConfig({ speed });
		kit.impls.chase.extra.configure({ speed });
		kit.impls.chase.host.run({ at: NOW, s: 1000, v: speed });
		for (const again of [0, 6]) {
			const asked = W.setBack(/** @type {any} */ (W.asRun(run())), NOW, 900, own, again);
			ask('back', ['', asked, true], 'B');
			expect(run().s).toBe(asked.s);
			expect(run().v).toBeCloseTo(asked.v, 6);
		}
	});

	it('names the player who asked, whoever the request names', () => {
		ask('back', ['C', { at: NOW, s: -10, v: 0 }, true], 'C');
		const named = JSON.stringify(sent);
		expect(named).toContain('"by":"B"');
		expect(named).not.toContain('"by":"C"');
	});

	it('a player far before the start pulls the front no further than the path allows', () => {
		let now = 10000;
		let st = { off: false, run: { at: 0, s: 900, v: 30 } };
		const wall = {
			config: () => ({ points: [[0, 0, 0], [0, 0, 2000]] }),
			state: () => st,
			run: (/** @type {any} */ r) => (st = { ...st, run: r }),
			feel: () => {},
			back: (/** @type {any} */ r) => (st = { ...st, run: { at: now, s: Math.min(W.wallAt(st.run, now), r.s), v: r.v } })
		};
		const host = createChaseHost(/** @type {any} */ (wall), /** @type {any} */ ({ now: () => now, isAuthority: () => true, me: () => [0, 0, 1500], others: () => [{ id: 'guest', at: [0, 0, -900000] }], held: () => false, points: (/** @type {any} */ c) => c.points, restart: () => false, calm: () => true }));
		for (let i = 0; i < 400; i++) {
			now += 16;
			host.tick();
		}
		expect(W.wallAt(st.run, now)).toBeGreaterThan(-5000);
	});
});
