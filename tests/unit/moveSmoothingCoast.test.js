// SR2 (2.0.2): a remote throw keeps flying across a LATE packet (dead-reckoning, up to COAST_MS on the
// velocity measured from the last two authority poses), and a coast that runs out settles back onto the
// last authority pose, so smoothing never changes WHICH pose a body ends on.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { noteRemoteMove, tickMoveSmoothing, clearMoveSmoothing, moveSmoothingDebug, COAST_MS } from '../../src/lib/moveSmoothing.js';

let clock = 0;
beforeEach(() => {
	clock = 1000;
	vi.spyOn(performance, 'now').mockImplementation(() => clock);
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	clearMoveSmoothing();
});
afterEach(() => {
	clearMoveSmoothing();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const body = () => {
	const o = new THREE.Object3D();
	o.userData.physics = { mode: 'dynamic' };
	new THREE.Group().add(o);
	return o;
};
/** what peerHandler does on a `move`: capture, write the authority pose, hand both over
 * @param {THREE.Object3D} o @param {number} x @param {number} [yaw] */
function receive(o, x, yaw = 0) {
	const before = { pos: o.position.clone(), quat: o.quaternion.clone() };
	o.position.set(x, 0, 0);
	o.rotation.set(0, yaw, 0);
	return noteRemoteMove('u1', o, before);
}
/** run frames at 60 Hz for `ms` @param {number} ms */
function frames(ms) {
	for (let t = 0; t < ms; t += 16) {
		clock += 16;
		tickMoveSmoothing();
	}
}
/** a 10 Hz stream at `speed` m/s for `n` packets, frames between; returns the last authority x
 * @param {THREE.Object3D} o @param {number} speed @param {number} n @param {number} [spin] */
function stream(o, speed, n, spin = 0) {
	let x = 0;
	receive(o, x);
	for (let i = 1; i <= n; i++) {
		frames(100);
		x = speed * (i / 10);
		receive(o, x, spin * (i / 10));
	}
	return x;
}

describe('SR2 dead-reckoning on a remote throw', () => {
	it('keeps a fast body moving while the next packet is late, instead of stopping it', () => {
		const o = body();
		const last = stream(o, 10, 6);
		const interval = moveSmoothingDebug().intervals[0];
		// the ease reaches `last` after one interval; 100 ms later (packet late) the body is past it
		clock += interval + 100;
		tickMoveSmoothing();
		expect(moveSmoothingDebug().coasting).toBe(1);
		expect(o.position.x).toBeGreaterThan(last + 0.8); // ~1 m at 10 m/s
		expect(o.position.x).toBeLessThan(last + (10 * COAST_MS) / 1000 + 0.01);
	});

	it('eases on from the coasted pose when the late packet arrives (no jump back)', () => {
		const o = body();
		const last = stream(o, 10, 6);
		frames(200); // ~100 ms late: coasting
		const drawn = o.position.x;
		expect(drawn).toBeGreaterThan(last + 0.5);
		clock += 1;
		receive(o, last + 2.1); // the stepper's pose, where the body really is now
		expect(o.position.x).toBeCloseTo(drawn, 1); // rewound to what the eye saw, not to the old pose
	});

	it('settles back onto the last authority pose when the stream ends', () => {
		const o = body();
		const last = stream(o, 10, 6);
		frames(600);
		expect(o.position.x).toBeCloseTo(last, 6);
		expect(moveSmoothingDebug().active).toBe(0);
	});

	it('lands on the last authority pose by timer when no frame runs at all', () => {
		const o = body();
		const last = stream(o, 10, 6);
		vi.advanceTimersByTime(1000);
		expect(o.position.x).toBeCloseTo(last, 6);
	});

	it('does not coast a slow body (a place-down stops where it was put)', () => {
		const o = body();
		const last = stream(o, 0.2, 6);
		frames(300);
		expect(o.position.x).toBeCloseTo(last, 6);
		expect(moveSmoothingDebug().coasting).toBe(0);
	});

	it('carries the spin on through the coast', () => {
		const o = body();
		stream(o, 10, 6, 3); // 3 rad/s about Y
		const yawAt = 1.8; // the last authority yaw (3 rad/s x 0.6 s); o itself was rewound by the ease
		clock += moveSmoothingDebug().intervals[0] + 100;
		tickMoveSmoothing();
		const yaw = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').y;
		expect(yaw - yawAt).toBeGreaterThan(0.2); // ~0.3 rad in 100 ms
		expect(yaw - yawAt).toBeLessThan(0.5);
	});

	it('does not coast on ONE jump (a park after rest): the body stays where it was put', () => {
		const o = body();
		receive(o, 0);
		frames(100);
		receive(o, 0); // at rest, a stream
		frames(100);
		receive(o, 1.5); // the park: one 1.5 m jump in 100 ms (15 m/s, under SNAP_DISTANCE)
		frames(300);
		expect(o.position.x).toBeCloseTo(1.5, 6);
		expect(moveSmoothingDebug().coasting).toBe(0);
	});

	it('does not coast on a jump that turns the flight around (a park mid-roll)', () => {
		const o = body();
		const last = stream(o, 2, 4); // rolling +x at 2 m/s
		frames(100);
		const before = { pos: o.position.clone(), quat: o.quaternion.clone() };
		o.position.set(last - 1.5, 0, 0); // parked back the other way
		noteRemoteMove('u1', o, before);
		frames(100);
		expect(moveSmoothingDebug().coasting).toBe(0);
		frames(300);
		expect(o.position.x).toBeCloseTo(last - 1.5, 6);
	});
});
