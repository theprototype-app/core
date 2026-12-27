import { describe, it, expect, afterEach } from 'vitest';
import { fine, samplesNow } from '../../src/lib/render/view.js';

describe('samples for head hair in the normal view', () => {
	afterEach(() => Object.assign(fine, { samples: 0, headAt: -1e9 }));
	it('none while no head is drawn large', () => expect(samplesNow(5000)).toBe(0));
	it('four for two seconds after a large head was drawn', () => {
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
