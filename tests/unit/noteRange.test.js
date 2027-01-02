import { describe, it, expect } from 'vitest';
import { notePointInRange, NOTE_RANGE_M } from '../../src/lib/noteReplies.js';

describe('note placement range', () => {
	it('keeps points within the range and refuses the rest', () => {
		expect(notePointInRange([3, 0.5, 3])).toBe(true);
		expect(notePointInRange([NOTE_RANGE_M, 0, 0])).toBe(true);
		expect(notePointInRange([500000, 0, 0])).toBe(false);
		expect(notePointInRange([1, 2])).toBe(false);
		expect(notePointInRange([NaN, 0, 0])).toBe(false);
	});
});
