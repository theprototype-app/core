// vr-teleport-recentre: after a frame where navigation stood down (the radial open, a grab, a panel), the teleport
// stick has to come back to centre before it aims again, as snap turn already does. Picking the radial's "Edit
// measurement" sector with the right stick (x 0.54, y -0.84 passes teleportArms) and letting go teleported ~4 m.
// teleportStickLatch is the gate vr/locomotion.js updateTeleport asks each frame (frame.js clears `ready` while
// navigation stands down); the e2e side is vr-measure-iwer (row E and the stick-pick row).
import { describe, it, expect } from 'vitest';
import { teleportArms, teleportStickLatch } from '../../src/lib/teleportRules.js';

/** run a sequence of sticks through the latch from `ready` @param {boolean} ready @param {Array<[number, number]>} sticks */
function run(ready, sticks) {
	const aims = [];
	for (const [x, y] of sticks) {
		const r = teleportStickLatch(ready, x, y, false, false);
		ready = r.ready;
		aims.push(r.aim);
	}
	return { ready, aims };
}

describe('teleportStickLatch (vr-teleport-recentre)', () => {
	it('the radial sector the stick still holds passes teleportArms (the premise)', () => {
		expect(teleportArms(0.54, -0.84)).toBe(true);
	});

	it('after a stand-down, a stick still pushed up does not aim, however long it is held', () => {
		const r = run(false, [[0.54, -0.84], [0.54, -0.84], [0.54, -0.84], [0.5, -0.5], [0, -1]]);
		expect(r.aims).toEqual([false, false, false, false, false]);
		expect(r.ready).toBe(false);
	});

	it('centre, then push up: it aims', () => {
		const r = run(false, [[0.54, -0.84], [0.1, -0.1], [0, -1]]);
		expect(r.aims).toEqual([false, false, true]);
		expect(r.ready).toBe(true);
	});

	it('ready (no stand-down): a push up aims at once, a sideways push does not (unchanged)', () => {
		expect(run(true, [[0, -1]]).aims).toEqual([true]);
		expect(run(true, [[0.9, -0.2]]).aims).toEqual([false]);
		expect(run(true, [[0, 0]]).aims).toEqual([false]);
	});

	it('one-handed: a press already held when navigation comes back does not aim; let go, press again: it aims', () => {
		expect(teleportStickLatch(false, 0, 0, true, true)).toEqual({ ready: false, aim: false });
		expect(teleportStickLatch(false, 0, 0, true, false)).toEqual({ ready: true, aim: false });
		expect(teleportStickLatch(true, 0, 0, true, true)).toEqual({ ready: true, aim: true });
	});
});
