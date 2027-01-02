// A phone scene at a steady 30 fps was read as a 30 Hz panel: its frames counted as on time and quality went UP
// to full. Driven through the real wiring (qualityGovernor.js), with invented frames on an invented clock.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { createPhoneRate, PHONE_CAP_FRAMES, FULL_QUALITY } from '../../src/lib/qualityGovernorCore.js';

const VSYNC = 1000 / 60;
/** @typedef {import('../../src/lib/qualityGovernorCore.js').QualityOverrides} Q */

/** a fresh page on a phone (or not) @param {{phone?: boolean, objects?: number}} [o] */
async function page({ phone = true, objects = 5 } = {}) {
	vi.resetModules();
	let t = 1000;
	vi.stubGlobal('performance', { now: () => t });
	vi.stubGlobal('window', {
		matchMedia: (/** @type {string} */ q) => ({ matches: q.includes('coarse') ? phone : !phone }),
		screen: { width: 719, height: 782 }
	});
	const g = await import('../../src/lib/qualityGovernor.js');
	const b = await import('../../src/lib/sceneBudget.js');
	const scene = (/** @type {number} */ n) => b.sceneMetrics.set(/** @type {any} */ ({ at: 0, profile: 'desktop', objects: n, triangles: 60000, calls: 40 }));
	scene(objects);
	return {
		g,
		scene,
		level: () => get(g.qualityState).level,
		/** draw for `secs`; `refreshes(quality, i)` = how many refreshes frame i takes; returns the levels it went through
		 * @param {number} secs @param {(q: Q, i: number) => number} refreshes */
		run(secs, refreshes) {
			const end = t + secs * 1000;
			const levels = [get(g.qualityState).level];
			for (let i = 0; t < end; i++) {
				const ms = VSYNC * refreshes(get(g.qualityOverrides), i);
				t += ms;
				b.noteFrame(ms);
				g.noteFrameForQuality(ms);
				const l = get(g.qualityState).level;
				if (l !== levels[levels.length - 1]) levels.push(l);
			}
			return levels;
		}
	};
}
afterEach(() => vi.unstubAllGlobals());

describe('a phone scene at a steady 30 fps', () => {
	it('steps down until it is smooth, and stays there', async () => {
		const p = await page();
		const levels = p.run(200, (q) => (q.dprScale > 0.65 ? 2 : 1));
		expect(p.g.phoneRefreshHz()).toBe(60);
		expect(Math.min(...levels)).toBe(4); // never above the phone's start level
		expect(p.level()).toBe(5); // resolution 61 %
		expect(p.run(120, (q) => (q.dprScale > 0.65 ? 2 : 1))).toEqual([5]);
	});
	it('gives quality back when no resolution step helps (a 30 fps low power mode)', async () => {
		const p = await page();
		const levels = p.run(200, () => 2);
		expect(Math.max(...levels)).toBeGreaterThanOrEqual(8);
		expect(p.level()).toBe(0);
		expect(p.g.phoneRefreshHz()).toBe(30);
		expect(p.run(120, () => 2)).toEqual([0]); // and does not try again
	});
	it('an empty scene already shows the low power rate: a scene added to it is never lowered', async () => {
		const p = await page({ objects: 0 });
		p.run(10, () => 2);
		p.scene(5);
		expect(Math.max(...p.run(120, () => 2))).toBe(4);
		expect(p.level()).toBe(0);
	});
});

describe('what must not change', () => {
	it('a steady 60 climbs from the start level to full and stays', async () => {
		const p = await page();
		expect(p.run(60, () => 1)).toEqual([4, 3, 2, 1, 0]);
		expect(p.run(180, () => 1)).toEqual([0]);
	});
	it('a computer at a steady 30 keeps full quality', async () => {
		const p = await page({ phone: false });
		expect(p.run(120, () => 2)).toEqual([0]);
	});
});

describe('createPhoneRate', () => {
	const at = { frames: 30, level: 4, empty: false };
	it('takes 60 and faster as measured, slower as 60, and nothing from no reading', () => {
		const r = createPhoneRate();
		for (const hz of [60, 90, 120]) expect(r.judge({ ...at, measured: hz })).toBe(hz);
		for (const hz of [30, 48, 50]) expect(r.judge({ ...at, measured: hz })).toBe(60);
		expect(r.judge({ ...at, measured: null })).toBe(null);
	});
	it('one try per scene: a 60 reading ends the cap, the steps cannot prove it again, a new scene can', () => {
		const r = createPhoneRate();
		const low = { frames: PHONE_CAP_FRAMES, level: 8, empty: false };
		expect(r.judge({ ...low, measured: 30 })).toBe(30);
		expect(r.judge({ ...at, measured: 30 })).toBe(30); // it holds while quality climbs back
		expect(r.judge({ ...at, measured: 60 })).toBe(60);
		expect(r.judge({ ...low, measured: 30 })).toBe(60);
		r.newScene();
		expect(r.judge({ ...low, measured: 30 })).toBe(30);
	});
	it('the resolution steps are what it waits for', () => {
		expect(FULL_QUALITY.dprScale).toBe(1);
		const r = createPhoneRate();
		expect(r.judge({ frames: PHONE_CAP_FRAMES, level: 7, empty: false, measured: 30 })).toBe(60);
	});
});
