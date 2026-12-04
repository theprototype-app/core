// @ts-nocheck — the ui state tool's test setup (the checkJs rule for test fixtures)
// 1.92.1 bug 2 (owner session, 3 Dec 2026): Auto quality stayed HELD on an EMPTY scene. The flap lock (40 F12)
// keeps recovery off a level whose recovery once had to be undone, until a new scene; a phone (and a headset)
// governs every scene as heavy, so emptying the scene changed nothing and the lowered level stayed with frames
// on time. And the agent's answer said only `held: true`: not why, not how to let go. Now an empty scene is
// new evidence (the lock goes, calm frames give the level back), and the answer says why and how to release.
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { createGovernor, phoneThresholds } = await import('../../src/lib/qualityGovernorCore.js');

/** frames of `ms` every one, deciding every 250 ms with `ctx`; returns the last decision */
function run(g, from, dur, ms, ctx) {
	let t = from;
	let next = from + 250;
	let last = null;
	while (t < from + dur) {
		t += ms;
		g.noteFrame(ms, t);
		if (t >= next) {
			next = t + 250;
			last = g.decide(t, ctx);
		}
	}
	return { t, last };
}

/** a phone governor flap-locked at level 2: it walked down from 2, came back up to 2 within the flap window */
function flapLockedAt2() {
	const g = createGovernor();
	g.setThresholds(phoneThresholds(60));
	const heavy = { profile: 'desktop', heavy: true, calls: 80 };
	let { t } = run(g, 0, 8000, 33.3, heavy); // overloaded: up to 2 (or more)
	g.setLevel(2, t);
	t = run(g, t, 12000, 16.7, heavy).t; // calm: walks down to 1 (lastDownFrom = 2)
	t = run(g, t, 4000, 33.3, heavy).t; // overloaded again at once: back up to 2 = a flap
	expect(g.level()).toBe(2);
	expect(g.flapLock()).toBe(2);
	return { g, t };
}

describe('1.92.1 (2): an empty scene is not held', () => {
	it('COUNTERFACTUAL: the same calm frames on a scene with objects stay held at the flapped level', () => {
		const { g, t } = flapLockedAt2();
		// 200 s: past the longest recovery hold (maxRecoverHoldMs 80 s), so only the lock holds it
		const { last } = run(g, t, 200000, 16.7, { profile: 'desktop', heavy: true, calls: 80 });
		expect(g.level()).toBe(2);
		expect(last.reason).toBe('held (flapped)');
	});

	it('an EMPTY scene with calm frames recovers to full quality, and the flap lock is gone', () => {
		const { g, t } = flapLockedAt2();
		run(g, t, 60000, 16.7, { profile: 'desktop', heavy: true, calls: 3, empty: true });
		expect(g.level()).toBe(0);
		expect(g.flapLock()).toBe(-1);
	});

	it('an empty scene whose frames are still slow does not step back (recover when frames are fine)', () => {
		const { g, t } = flapLockedAt2();
		run(g, t, 30000, 40, { profile: 'desktop', heavy: true, calls: 3, empty: true });
		expect(g.level()).toBeGreaterThanOrEqual(2);
	});
});

describe('1.92.1 (2): the answer says why it is held and how to release it', () => {
	it('ui state quality: heldWhy + release when the flap lock holds a level', async () => {
		const q = await import('../../src/lib/qualityGovernor');
		const { uiState } = await import('../../src/lib/ai/uiStateTool.js');
		q.qualityState.update((s) => ({ ...s, level: 2, held: true, pinned: false, labels: ['Shadows off', 'Lower resolution'] }));
		const r = (await uiState({})).quality;
		expect(r.held).toBe(true);
		expect(r.heldWhy).toMatch(/level 2/);
		expect(r.heldWhy).toMatch(/flap|stepped back|undone/i);
		expect(r.release).toMatch(/set_quality/);
		expect(r.release).toMatch(/full/);
	});

	it('a held level by the person\'s own hold says so, and how to undo it', async () => {
		const q = await import('../../src/lib/qualityGovernor');
		const { uiState } = await import('../../src/lib/ai/uiStateTool.js');
		q.qualityState.update((s) => ({ ...s, level: 3, held: false, pinned: true, reason: 'pinned', labels: ['Shadows off'] }));
		const r = (await uiState({})).quality;
		expect(r.pinned).toBe(true);
		expect(r.heldWhy).toMatch(/level 3/);
		expect(r.release).toBeTruthy();
	});

	it('nothing held: no heldWhy, no release (the answer stays as small as before)', async () => {
		const q = await import('../../src/lib/qualityGovernor');
		const { uiState } = await import('../../src/lib/ai/uiStateTool.js');
		q.qualityState.update((s) => ({ ...s, level: 0, held: false, pinned: false, labels: [] }));
		const r = (await uiState({})).quality;
		expect('heldWhy' in r).toBe(false);
		expect('release' in r).toBe(false);
		expect(get(q.qualityState).level).toBe(0);
	});
});
