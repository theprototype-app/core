// 78 PL11 + PL22: phone frame limits, and frames the governor already answers read as a calm note
import { describe, it, expect } from 'vitest';
import { tierOf, footerTier, budgetSummary, setPhoneDevice, sceneMetrics, noteFrame } from '../../src/lib/sceneBudget.js';
import { isPhoneLike } from '../../src/lib/qualityGovernorCore.js';

describe('phone frame limits', () => {
	it('a steady 30 fps phone is green; the headset limits it was judged by called it red', () => {
		expect(tierOf('frameP95', 33.4, 'phone')).toBe('green');
		expect(tierOf('frameP95', 33.4, 'vr')).toBe('red');
		expect(tierOf('frameP95', 60, 'phone')).toBe('red');
	});
	it('rows with no phone limits keep the mobile (vr) ones, as before', () => {
		expect(tierOf('calls', 3000, 'phone')).toBe(tierOf('calls', 3000, 'vr'));
	});
});

describe('footerTier', () => {
	it('frame rows over while the governor lowers quality read as a note', () => {
		expect(footerTier({ frameP95: 60, longTasks: 30 }, 'desktop', true)).toBe('note');
		expect(footerTier({ frameP95: 60 }, 'desktop', false)).toBe('red');
	});
	it('a scene over on what it holds still warns', () => {
		expect(footerTier({ frameP95: 60, calls: 1e6 }, 'desktop', true)).toBe('red');
	});
	it('a scene within budget stays green', () => {
		expect(footerTier({ frameP95: 10 }, 'desktop', true)).toBe('green');
	});
});

// 1.89.1 (owner report, 1 Dec 2026): a problem report from an Android phone (UA "Android 10; K", viewport 691x634 @3.25,
// a steady 60 fps) said scene budget profile 'vr', tier red, frameP95 16.8 ms. The report's own summary skipped the
// phone verdict the Statistics window and the footer dot use, so the phone was held to a headset's 11-14 ms.
describe('the report judges the device the way the Statistics window does', () => {
	const OWNER_DEVICE = { coarse: true, hover: false, minSide: 634 };
	const sample = { at: 1, profile: 'vr', frameP95: 16.8, fps: 60, objects: 3, triangles: 500, calls: 12 };
	const frameRow = (/** @type {any} */ s) => s.budgets.find((/** @type {any} */ b) => b.key === 'frameP95');
	/** fill the whole frame ring @param {(i: number) => number} ms */
	const frames = (ms) => {
		for (let i = 0; i < 240; i++) noteFrame(ms(i));
	};

	it('the reported device is a phone (either side of 691x634)', () => {
		expect(isPhoneLike(OWNER_DEVICE)).toBe(true);
		expect(isPhoneLike({ ...OWNER_DEVICE, minSide: 691 })).toBe(true);
	});
	it('a phone is reported as a phone, and its steady 60 fps is green', () => {
		setPhoneDevice(isPhoneLike(OWNER_DEVICE));
		frames(() => 25); // frames that name no display refresh: the phone limits alone must carry this
		sceneMetrics.set(sample);
		const s = budgetSummary();
		setPhoneDevice(false);
		expect(s.profile).toBe('phone');
		expect(frameRow(s)).toMatchObject({ value: 16.8, tier: 'green' });
		expect(s.tier).toBe('green');
	});
	it('a frame time that IS the display refresh is never the scene red (a large touch tablet is not a phone)', () => {
		setPhoneDevice(false);
		frames((i) => (i % 20 === 0 ? 16.8 : 16.6));
		sceneMetrics.set(sample);
		const s = budgetSummary();
		expect(s.profile).toBe('vr');
		expect(s.tier).not.toBe('red');
		expect(frameRow(s).value).toBe(16.8);
		expect(frameRow(s).tier).toBe('unknown');
		expect(String(s.display)).toContain('60 Hz');
	});
	it('frames that MISS the refresh are still red against the headset limits', () => {
		setPhoneDevice(false);
		frames((i) => (i % 4 === 0 ? 33.3 : 16.6));
		sceneMetrics.set({ ...sample, frameP95: 33.3 });
		const s = budgetSummary();
		expect(frameRow(s).tier).toBe('red');
		expect(s.tier).toBe('red');
	});
});
