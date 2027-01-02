import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

// EDIT-11: the `check:kit-controls` scanner. It must catch a raw select, checkbox or range and
// nothing that only looks like one (a text input, a comment, a kit component).
const require = createRequire(import.meta.url);
const { scanText } = require('../../scripts/check-kit-controls.cjs');

/** @param {string} text */
const kinds = (text) => scanText(text).map((/** @type {any} */ h) => h.kind + '@' + h.line);

describe('check:kit-controls scanText', () => {
	it('flags a raw select, checkbox and range', () => {
		expect(kinds('<select bind:value={a}></select>')).toEqual(['select@1']);
		expect(kinds('<input type="checkbox" bind:checked={a} />')).toEqual(['checkbox@1']);
		expect(kinds("<input type='range' min=0 />")).toEqual(['range@1']);
		expect(kinds('<input class="x" type=range />')).toEqual(['range@1']);
	});

	it('reads a tag that spans lines', () => {
		expect(kinds('<p></p>\n<input\n\tclass="a"\n\ttype="checkbox"\n/>')).toEqual(['checkbox@2']);
	});

	it('ignores other inputs, kit components and comments', () => {
		expect(kinds('<input type="text" /><input type="number" />')).toEqual([]);
		expect(kinds('<Slider bind:value={a} /><Checkbox /><ThemedSelect />')).toEqual([]);
		expect(kinds('<!-- <select> --> /* <input type="range"> */')).toEqual([]);
	});

	it('honours kit-ok with a reason, not without one', () => {
		expect(kinds('<select></select> <!-- kit-ok: native picker needed -->')).toEqual([]);
		expect(kinds('<select></select> kit-ok:')).toEqual(['select@1']);
	});
});
