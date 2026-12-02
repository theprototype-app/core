// mac-remote-bodies-1fps (card 141.99156): a watching page that draws ~1 frame a second must not
// make a remote physics body crawl. Each `move` used to rewind the body to the last DRAWN pose, so
// with no frame between packets every ease restarted from the same stale pose.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { noteRemoteMove, tickMoveSmoothing, clearMoveSmoothing, moveSmoothingDebug } from '../../src/lib/moveSmoothing.js';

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
	new THREE.Group().add(o); // the tick re-finds a parentless object in the scene, which has none here
	return o;
};
const pose = (/** @type {THREE.Object3D} */ o) => ({ pos: o.position.clone(), quat: o.quaternion.clone() });
/** what peerHandler does on a `move`: capture, write the authority pose, hand both over */
/** @param {THREE.Object3D} o @param {number} x */
function receive(o, x) {
	const before = pose(o);
	o.position.set(x, 0, 0);
	return noteRemoteMove('u1', o, before);
}

describe('moveSmoothing on a page that draws ~1 frame a second', () => {
	it('keeps up with a 10 Hz stream when no frame runs between packets', () => {
		const o = body();
		const speed = 4; // m/s on the stepper, 0.4 m per 100 ms packet
		let x = 0;
		receive(o, x); // first packet: no cadence yet, snaps
		const lags = [];
		// five seconds of a 10 Hz stream, ONE frame a second (no tickMoveSmoothing() between packets)
		for (let i = 1; i <= 50; i++) {
			clock += 100;
			x = speed * (i / 10);
			receive(o, x);
			if (i % 10 === 0) {
				tickMoveSmoothing();
				// the bound comes from the product's own measured stream: the ease spans one interval, so
				// the drawn body may trail the newest authority pose by at most speed x interval
				const interval = moveSmoothingDebug().intervals[0];
				lags.push({ lag: x - o.position.x, bound: (speed * interval) / 1000 + 0.01 });
			}
		}
		// before the fix: 0.8, 0.8, ... with a teleport every 3 m (the body crawled from one stale pose
		// until the SNAP_DISTANCE rule gave up and jumped it)
		for (const { lag, bound } of lags) {
			expect(lag).toBeGreaterThanOrEqual(0);
			expect(lag).toBeLessThanOrEqual(bound);
		}
	});

	it('still eases (does not snap) at full frame rate', () => {
		const o = body();
		receive(o, 0);
		clock += 100;
		receive(o, 0.4);
		expect(o.position.x).toBe(0); // rewound: the eye last saw 0
		clock += 50;
		tickMoveSmoothing();
		expect(o.position.x).toBeGreaterThan(0);
		expect(o.position.x).toBeLessThan(0.4);
		const drawn = o.position.x;
		clock += 50;
		receive(o, 0.8);
		// the new ease starts where the running one is NOW, which is ahead of the last frame
		expect(o.position.x).toBeGreaterThanOrEqual(drawn);
		expect(o.position.x).toBeLessThanOrEqual(0.4 + 1e-9);
	});

	it('respects a pose something else wrote (a knock prediction ending) over the running ease', () => {
		const o = body();
		receive(o, 0);
		clock += 100;
		receive(o, 0.4);
		clock += 100;
		o.position.set(-1, 0, 0); // another writer moved the body since smoothing last drew it
		receive(o, 0.8);
		expect(o.position.x).toBe(-1);
	});

	it('the landing timer still puts it on the exact target when frames never come', () => {
		const o = body();
		receive(o, 0);
		clock += 100;
		receive(o, 0.4);
		clock += 100;
		receive(o, 0.8);
		vi.advanceTimersByTime(1000);
		expect(o.position.x).toBe(0.8);
	});
});
