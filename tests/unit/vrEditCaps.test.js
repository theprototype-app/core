// K9: the VR edit-cap defaults come from a Quest 3 measurement, and a stored OLD default
// (the cap stores save their value on load) follows the new one; a picked value stays.
import { describe, it, expect } from 'vitest';
import { editCapFromStored, VR_FACE_CAP } from '../../src/lib/faceEditState';
import { VR_VERTEX_CAP } from '../../src/lib/meshEdit';

describe('VR edit caps (K9)', () => {
	it('defaults are the Quest-measured ones', () => {
		expect(VR_FACE_CAP).toBe(5000);
		expect(VR_VERTEX_CAP).toBe(1600);
	});
	it('an empty or broken stored value gives the default', () => {
		expect(editCapFromStored(null, 5000, [2500])).toBe(5000);
		expect(editCapFromStored('', 5000, [2500])).toBe(5000);
		expect(editCapFromStored('abc', 1600, [500, 800])).toBe(1600);
		expect(editCapFromStored('0', 1600, [500, 800])).toBe(1600);
	});
	it('a stored old default follows the new default', () => {
		expect(editCapFromStored('2500', 5000, [2500])).toBe(5000);
		expect(editCapFromStored('800', 1600, [500, 800])).toBe(1600);
		expect(editCapFromStored('500', 1600, [500, 800])).toBe(1600);
	});
	it('a picked value is kept', () => {
		expect(editCapFromStored('1000', 5000, [2500])).toBe(1000);
		expect(editCapFromStored('10000', 5000, [2500])).toBe(10000);
		expect(editCapFromStored('3200', 1600, [500, 800])).toBe(3200);
	});
});
