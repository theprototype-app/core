// @ts-nocheck — the ui state tool's test setup (the checkJs rule for test fixtures)
// 1.92.1 bug 1 (owner session, 3 Dec 2026): the refresh rate read 90 in one place and 60 in another. Three readers
// each measured the display their own way: status sceneBudget.vsync snapped the 5th percentile of its frame ring,
// the governor (and ui state device.refreshHz, a phone only) snapped the 20th percentile of a ring of its own, and
// the vsync sentence itself said "a steady 16.7 ms is a 60 Hz cap" whatever rate it had just named. On a 60-90 Hz
// panel the same frames read 90 in status and 60 in ui state. Now ONE reading (sceneBudget.displayRefreshHz) and
// every reader uses it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const sb = await import('../../src/lib/sceneBudget.js');
const { measureRefreshHz } = await import('../../src/lib/qualityGovernorCore.js');

/** an LTPO panel: mostly 60 Hz frames, one in ten at 90 Hz (the p05 says 90, the p20 says 60) */
const ltpo = Array.from({ length: 240 }, (_, i) => (i % 10 === 0 ? 11.1 : 16.7));

beforeEach(() => {
	sb.resetFramesForTest();
});

describe('1.92.1 (1): one refresh rate, every reader uses it', () => {
	it('status vsync names the same rate the governor judges against', () => {
		for (const ms of ltpo) sb.noteFrame(ms);
		const one = sb.displayRefreshHz();
		expect(one).toBe(measureRefreshHz(ltpo));
		const v = sb.vsyncVerdict(sb.frameStats());
		expect(v.hz).toBe(one);
		expect(sb.agentBudgetReport(undefined, sb.frameStats()).vsync?.hz ?? one).toBe(one);
	});

	it('the vsync sentence names the rate it measured, never a fixed 60 Hz', () => {
		for (let i = 0; i < 240; i++) sb.noteFrame(11.1);
		const v = sb.vsyncVerdict(sb.frameStats());
		expect(v).toMatchObject({ onVsync: true, hz: 90 });
		expect(v.say).not.toMatch(/60 Hz/);
		expect(v.say).toMatch(/90 Hz/);
	});

	it('ui state device.refreshHz is that same reading (desktop too, not only a phone)', async () => {
		for (const ms of ltpo) sb.noteFrame(ms);
		const { uiState } = await import('../../src/lib/ai/uiStateTool.js');
		const r = await uiState({});
		expect(r.device.refreshHz).toBe(sb.displayRefreshHz());
	});

	it('no reading before enough frames: null everywhere, never a default 60', async () => {
		for (let i = 0; i < 10; i++) sb.noteFrame(11.1);
		expect(sb.displayRefreshHz()).toBe(null);
		const { uiState } = await import('../../src/lib/ai/uiStateTool.js');
		const r = await uiState({});
		expect('refreshHz' in r.device).toBe(false);
	});
});
