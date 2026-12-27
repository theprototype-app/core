import { describe, it, expect, afterEach } from 'vitest';
import { fine, samplesNow } from '../../src/lib/render/view.js';
import { createGovernor, overridesAt, THRESHOLDS } from '../../src/lib/qualityGovernorCore.js';

describe('samples for head hair in the normal view', () => {
	afterEach(() => Object.assign(fine, { samples: 0, headAt: -1e9 }));
	it('none while no head is drawn', () => expect(samplesNow(5000)).toBe(0));
	it('four for two seconds after a head was drawn', () => {
		fine.headAt = 5000;
		expect(samplesNow(5001)).toBe(4);
		expect(samplesNow(6999)).toBe(4);
		expect(samplesNow(7001)).toBe(0);
	});
	it('none on a machine the quality governor took resolution from', () => {
		fine.headAt = 5000;
		expect(samplesNow(5001, true)).toBe(0);
	});
	it("fur keeps its own samples there: that is fur's level to lower", () => {
		fine.samples = 4;
		expect(samplesNow(5001, true)).toBe(4);
	});
});

// QLAB922 (3): near its limit the governor must not turn the samples off and on again and again (each switch is a
// visible step in sharpness). Model of the worst machine: slow with full resolution + samples, calm without them.
describe('the quality governor does not swing head hair samples', () => {
	afterEach(() => Object.assign(fine, { samples: 0, headAt: -1e9 }));
	/** ten minutes of a head in the picture; returns when the samples switched (ms) @param {object} [timing] */
	function switches(timing) {
		const gov = createGovernor({ timing });
		const at = [];
		let was = -1;
		let level = 0;
		for (let now = 0; now < 600000;) {
			fine.headAt = now; // the head is drawn in every picture
			const samples = samplesNow(now, overridesAt(level).dprScale < 1);
			if (was >= 0 && samples !== was) at.push(now);
			was = samples;
			const ms = samples ? 40 : 18;
			now += ms;
			gov.noteFrame(ms, now);
			level = gov.decide(now, { profile: 'desktop', heavy: true }).level;
		}
		return { at, last: was };
	}
	it('off, one try to give them back, then off for good in that scene', () => {
		const { at, last } = switches();
		expect(last).toBe(0);
		expect(at.length).toBe(3); // off, back on (calm for 10 s), off again = the flap lock holds from here
		expect(at[2]).toBeLessThan(60000);
	});
	it('this row can fail: without the flap rule they would swing all the time', () => {
		expect(switches({ flapWindowMs: 0 }).at.length).toBeGreaterThan(20);
	});
	it('a small cost cannot swing them at all: giving back needs frames under 20 ms, taking away over 35', () => {
		expect(THRESHOLDS.desktop.overMs - THRESHOLDS.desktop.underMs).toBeGreaterThanOrEqual(15);
	});
});
