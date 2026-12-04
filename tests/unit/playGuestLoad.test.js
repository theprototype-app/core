// @ts-nocheck
// boot-diet-190-fix — THE PLAY GUEST GATE LOADS WHEN THIS PEER ENTERS PLAY WITH A POLICY (claude:9's security rule).
// playGuestGate.js is not in the boot: playGuest.js loads it when THIS peer is in Play and a policy is installed.
// Until it is loaded a refused message is dropped (null, no queue, no default allow); a failed load stays closed
// until the next Play; a load that lands in Play starts the gate THEN (load time); a Stop before it lands keeps it shut.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ctl = vi.hoisted(() => ({ loads: 0, fail: 0, now: 0, gates: [], releases: [] }));

vi.mock('../../src/stores/sceneStore', async () => {
	const { writable } = await import('svelte/store');
	return { isLocked: writable(null) };
});
vi.mock('../../src/lib/gamePresence', () => ({ playModeOf: () => 'playing' }));
vi.mock('../../src/lib/peerScenes', () => ({ sameRoomOrUnknown: () => true }));
vi.mock('../../src/lib/peerRateGate', () => ({ chargePlayGuest: () => true }));
vi.mock('../../src/lib/geometries.svelte', () => ({ peerPoseOf: () => null }));
vi.mock('../../src/lib/kit/runtime', () => ({ kitPickupTouchFacts: () => null }));
vi.mock('../../src/lib/flowRuntime', () => ({ playerContactFacts: () => null, triggerStampAge: () => null }));
// registered per test with vi.doMock (a vi.mock factory runs once per file, so a second load would not wait)
const gateFactory = async () => {
	ctl.loads++;
	await new Promise((r) => ctl.releases.push(r));
	if (ctl.fail > 0) {
		ctl.fail--;
		throw new TypeError('Failed to fetch dynamically imported module: playGuestGate.js');
	}
	return {
		createPlayGuestGate: () => {
			const g = {
				starts: [],
				session: null,
				start() {
					g.starts.push(ctl.now);
					if (!g.session) g.session = { at: ctl.now };
				},
				stop() {
					g.session = null;
				},
				open: () => !!g.session,
				admit: vi.fn(() => ({ type: 'kitreq', rebuilt: true })),
				poseArrived() {},
				leave() {},
				stats: () => ({ asked: 0 })
			};
			ctl.gates.push(g);
			return g;
		}
	};
};

const settle = () => new Promise((r) => setTimeout(r, 0));
const release = async () => {
	for (const r of ctl.releases.splice(0)) r();
	await settle();
	await settle();
};
const msg = () => ({ type: 'kitreq', rid: 'r1' });

/** @type {any} */
let last = null;
async function fresh() {
	// the last test's modules may still listen to a shared store: take their policy away first
	if (last) {
		last.setPolicy(null);
		last.isLocked.set(null);
	}
	vi.resetModules();
	vi.doMock('../../src/lib/playGuestGate', gateFactory);
	Object.assign(ctl, { loads: 0, fail: 0, now: 0, gates: [], releases: [] });
	const store = await import('../../src/stores/sceneStore');
	const hooks = await import('../../src/lib/cloudHooks.js');
	const guest = await import('../../src/lib/playGuest.js');
	last = { isLocked: store.isLocked, setPolicy: hooks.setPlayGuestPolicy, ...guest };
	return last;
}

describe('the play guest gate loads on entering Play with a policy', () => {
	let t;
	beforeEach(async () => {
		t = await fresh();
	});

	it('is not loaded at boot, nor by Play without a policy, nor by a message', async () => {
		t.isLocked.set(true);
		await settle();
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toBe(null);
		expect(ctl.loads).toBe(0);
		t.isLocked.set(false);
		t.setPolicy(() => true);
		await settle();
		expect(ctl.loads).toBe(0); // a policy outside Play loads nothing
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toBe(null);
		expect(ctl.loads).toBe(0);
	});

	it('while held: a refused message is dropped (null, nothing admitted); landing in Play starts it at LOAD time', async () => {
		t.setPolicy(() => true);
		ctl.now = 5;
		t.isLocked.set(true);
		await settle();
		expect(ctl.loads).toBe(1);
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toBe(null);
		expect(t.playGuestGateLoaded()).toBe(false);
		ctl.now = 9;
		await release();
		const g = ctl.gates[0];
		expect(g.starts).toEqual([9]); // the session is stamped when the gate loaded, not at the Play press
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toEqual({ type: 'kitreq', rebuilt: true });
		expect(g.admit).toHaveBeenCalledTimes(1); // the held message was never kept for later
	});

	it('the policy arriving while in Play loads it', async () => {
		t.isLocked.set(true);
		await settle();
		expect(ctl.loads).toBe(0);
		t.setPolicy(() => true);
		await settle();
		expect(ctl.loads).toBe(1);
		await release();
		expect(ctl.gates[0].open()).toBe(true);
	});

	it('Stop during the load: it does not open afterwards; the next Play opens it', async () => {
		t.setPolicy(() => true);
		t.isLocked.set(true);
		await settle();
		t.isLocked.set(false);
		await release();
		const g = ctl.gates[0];
		expect(t.playGuestGateLoaded()).toBe(true);
		expect(g.starts).toEqual([]);
		expect(g.open()).toBe(false);
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toBe(null);
		expect(g.admit).not.toHaveBeenCalled();
		t.isLocked.set(true);
		expect(g.open()).toBe(true);
	});

	it('a failed load stays closed in this Play and is tried again at the next Play', async () => {
		ctl.fail = 1;
		const err = vi.spyOn(console, 'error').mockImplementation(() => {});
		t.setPolicy(() => true);
		t.isLocked.set(true);
		await settle();
		await release();
		expect(t.playGuestGateLoaded()).toBe(false);
		expect(t.admitPlayGuest('viewer', msg(), () => {})).toBe(null);
		t.setPolicy(null); // the policy again in the same Play: still closed, no second load
		t.setPolicy(() => true);
		await settle();
		expect(ctl.loads).toBe(1);
		t.isLocked.set(false);
		t.isLocked.set(true);
		await settle();
		expect(ctl.loads).toBe(2);
		await release();
		expect(t.playGuestGateLoaded()).toBe(true);
		expect(ctl.gates[0].open()).toBe(true);
		err.mockRestore();
	});
});
