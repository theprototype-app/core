// @ts-nocheck — hand-made fake DOM elements
// 53 A3: which key presses belong to the 3D view. Tab is Edit Mesh ONLY there; on any control it
// is the browser's focus navigation (a fresh load used to trap Tab on <body> forever).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { isViewportTarget, tabEditsMesh, rovingStart, revertsOnEscape, ownsEscape, SEG_ROW } from '../../src/lib/keyboardNav.js';

const body = { tagName: 'BODY', closest: () => null };
const html = { tagName: 'HTML', closest: () => null };
const viewport = { tagName: 'DIV', id: 'viewport', closest: () => null };
/** an element whose ancestor chain is `chain` (ids) */
const inside = (tag, chainIds) => ({ tagName: tag, id: '', closest: (sel) => (sel === '#viewport' && chainIds.includes('viewport') ? viewport : null) });

let saved;
beforeAll(() => {
	saved = globalThis.document;
	globalThis.document = { body, documentElement: html };
});
afterAll(() => {
	globalThis.document = saved;
});

describe('isViewportTarget', () => {
	it('body, the document element and the viewport itself are the view', () => {
		expect(isViewportTarget(body)).toBe(true);
		expect(isViewportTarget(html)).toBe(true);
		expect(isViewportTarget(viewport)).toBe(true);
	});
	it('the canvas inside the viewport is the view', () => {
		expect(isViewportTarget(inside('CANVAS', ['viewport']))).toBe(true);
	});
	it('a canvas anywhere else (a preview, the UV editor) is not', () => {
		expect(isViewportTarget(inside('CANVAS', []))).toBe(false);
	});
	it('a focused control is never the view', () => {
		expect(isViewportTarget(inside('BUTTON', []))).toBe(false);
		expect(isViewportTarget(inside('P', []))).toBe(false);
		expect(isViewportTarget(inside('A', []))).toBe(false);
	});
	it('a synthetic dispatch on window / document (no element) reads as the view, as before', () => {
		expect(isViewportTarget(null)).toBe(true);
		expect(isViewportTarget({})).toBe(true);
	});
});

describe('tabEditsMesh', () => {
	it('<body> (a press on the canvas, a blur) keeps Tab as Edit Mesh until a Tab wraps past the last control', () => {
		expect(tabEditsMesh(body)).toBe(true);
	});
	it('the focused viewport, its canvas and a synthetic window dispatch keep Tab as Edit Mesh', () => {
		expect(tabEditsMesh(viewport)).toBe(true);
		expect(tabEditsMesh(inside('CANVAS', ['viewport']))).toBe(true);
		expect(tabEditsMesh(null)).toBe(true);
	});
	it('a control never edits', () => {
		expect(tabEditsMesh(inside('BUTTON', []))).toBe(false);
	});
});

// mac-keyboard-path (G5): a pill row's one tab stop, and Escape in a plain text field
describe('rovingStart', () => {
	it('the selected pill holds the stop', () => {
		expect(rovingStart(4, 2)).toBe(2);
	});
	it('nothing selected (or a stale index) = the first pill', () => {
		expect(rovingStart(4, -1)).toBe(0);
		expect(rovingStart(4, 9)).toBe(0);
	});
	it('an empty row has no stop', () => {
		expect(rovingStart(0, 0)).toBe(-1);
	});
});

describe('revertsOnEscape', () => {
	it('an edited field goes back to what it held when it took focus', () => {
		expect(revertsOnEscape('Box', 'Boxy')).toBe(true);
		expect(revertsOnEscape('', 'tag')).toBe(true);
	});
	it('an unedited field has nothing to revert (it is only left)', () => {
		expect(revertsOnEscape('Box', 'Box')).toBe(false);
		expect(revertsOnEscape('', undefined)).toBe(false);
	});
	it('a field the panel never saw take focus is not touched', () => {
		expect(revertsOnEscape(undefined, 'x')).toBe(false);
	});
});

// mac-keyboard-path-2: the other windows. A field with an Escape of its own is left to it; a tp-seg row's options.
describe('ownsEscape', () => {
	/** a field whose ancestors match `hits` (selectors closest() answers for) and that itself matches `self` */
	const field = (hits = [], self = []) => ({
		tagName: 'INPUT',
		closest: (sel) => (sel.split(',').some((s) => hits.includes(s.trim())) ? {} : null),
		matches: (sel) => self.includes(sel)
	});
	it('a plain field is escapeReverts’ to put back', () => {
		expect(ownsEscape(field())).toBe(false);
		expect(ownsEscape(field(), '.sf-input')).toBe(false);
	});
	it('the code editor keeps its Escape (autocomplete, its own keymap)', () => {
		expect(ownsEscape(field(['.cm-editor']))).toBe(true);
	});
	it('a field (or an ancestor) marked data-own-escape keeps it: an inline rename that cancels', () => {
		expect(ownsEscape(field(['[data-own-escape]']))).toBe(true);
	});
	it('a field the action skips keeps it: Settings’ search clears and stays', () => {
		expect(ownsEscape(field([], ['.sf-input']), '.sf-input')).toBe(true);
	});
	it('no element = nothing to keep', () => {
		expect(ownsEscape(null)).toBe(false);
		expect(ownsEscape({})).toBe(false);
	});
});

describe('SEG_ROW', () => {
	it('is the pill-row shape: tp-seg buttons, the pressed one holds the stop, arrows wrap in visual order', () => {
		expect(SEG_ROW).toEqual({ item: '.tp-seg-btn', axis: 'both', wrap: true, selected: '[aria-pressed="true"]' });
		expect(Object.isFrozen(SEG_ROW)).toBe(true);
	});
});
