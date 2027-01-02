import { describe, expect, it } from 'vitest';
import { cannotOpenText, isTooBigToWrite, overShareLimitNote, TOO_BIG_TO_WRITE_TEXT } from '../../src/lib/sessionSize.js';
import { inflateSharedGeometries } from '../../src/lib/sharedGeometry.js';

/** the error the engine really throws for text past its limit */
function engineError() {
	try {
		'x'.repeat(2 ** 29).repeat(4);
	} catch (e) {
		return e;
	}
	return null;
}

function refusedOpen() {
	const entry = { type: 'BufferGeometry', data: { attributes: { position: { array: Array(300).fill(1) } } } };
	const stub = { uuid: 'a', type: 'BoxGeometry', sharedGeometry: 0 };
	try {
		inflateSharedGeometries({ sharedGeometries: [entry], objects: [{ geometries: [stub, stub] }] }, 700);
	} catch (e) {
		return e;
	}
	return null;
}

describe('a scene too big to save says so', () => {
	it('knows the engine error for text that is too long', () => {
		expect(isTooBigToWrite(engineError())).toBe(true);
	});
	it('does not call other faults too big', () => {
		expect(isTooBigToWrite(new RangeError('Maximum call stack size exceeded'))).toBe(false);
		expect(isTooBigToWrite(new Error('Invalid string length'))).toBe(false);
		expect(isTooBigToWrite(null)).toBe(false);
	});
	it('says that the scene is kept', () => {
		expect(TOO_BIG_TO_WRITE_TEXT).toMatch(/still open/);
	});
});

describe('a scene that is not opened says why', () => {
	it('names the size when the file expands past the limit', () => {
		const e = refusedOpen();
		expect(e).toBeTruthy();
		expect(cannotOpenText('forest.tpscene', e)).toMatch(/"forest\.tpscene" was not opened: .*MB/);
	});
	it('stays general for any other fault and never shows the raw error', () => {
		const text = cannotOpenText('a.tpscene', new Error('secret-store-name'));
		expect(text).toMatch(/"a\.tpscene" was not opened/);
		expect(text).not.toMatch(/secret-store-name|MB/);
	});
	it('cleans the file name', () => {
		expect(cannotOpenText('a\u202eb\u0007' + 'x'.repeat(200), null)).not.toMatch(/[\u202e\u0007]|x{100}/);
	});
});

describe('a file too big to share', () => {
	it('is noted only past the limit', () => {
		expect(overShareLimitNote(25 * 1048576, 25 * 1048576)).toBe('');
		expect(overShareLimitNote(100 * 1048576, 25 * 1048576)).toMatch(/100 MB.*25 MB/);
	});
});
