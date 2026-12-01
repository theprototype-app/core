// mac-pane-menu-rows: the target-path walk that decides whether a right-click in a pane's top band is the PANE's
// (Hide / Switch sidebar side / Lock sidebars) or belongs to the row / control under the pointer.
import { describe, it, expect } from 'vitest';
import { paneMenuVerdict, ownsContextMenu, paneMenuApplies, PANE_BAND } from '../../src/lib/ui/paneMenuTarget.js';

const EVENTS = Symbol('events'); // what svelte/internal's `delegated()` writes on an element
/**
 * a fake element: tag + attributes, no DOM needed
 * @param {string} tag @param {any} [o]
 * @returns {any}
 */
function el(tag, o = {}) {
	const { attrs = {}, dataset = {}, delegated = null, prop = null } = o;
	const n = /** @type {any} */ ({ nodeType: 1, tagName: tag.toUpperCase(), dataset: { ...dataset }, oncontextmenu: prop });
	n.matches = (/** @type {string} */ sel) =>
		sel.split(',').some((/** @type {string} */ s) => {
			s = s.trim();
			if (s === tag) return true;
			const m = s.match(/^\[contenteditable="(.*)"\]$/);
			return !!m && attrs.contenteditable === m[1];
		});
	if (delegated) n[EVENTS] = { contextmenu: delegated };
	return n;
}

describe('ownsContextMenu', () => {
	it('sees a svelte delegated oncontextmenu, a DOM property and the data-own-menu marker', () => {
		expect(ownsContextMenu(el('button', { delegated: () => {} }))).toBe(true);
		expect(ownsContextMenu(el('div', { prop: () => {} }))).toBe(true);
		expect(ownsContextMenu(el('div', { dataset: { ownMenu: '' } }))).toBe(true);
	});
	it('a delegated handler for another event, a plain element and a text node are not owners', () => {
		const other = el('button');
		other[EVENTS] = { click: () => {} };
		expect(ownsContextMenu(other)).toBe(false);
		expect(ownsContextMenu(el('div'))).toBe(false);
		expect(ownsContextMenu({ nodeType: 3 })).toBe(false);
		expect(ownsContextMenu(null)).toBe(false);
	});
});

describe('paneMenuVerdict', () => {
	const pane = el('div');
	const shell = el('div', { delegated: () => {} }); // an ancestor ABOVE the pane with its own menu: never reached
	it('a row with its own menu inside the band keeps it (the O2 card)', () => {
		const label = el('span');
		const row = el('button', { delegated: () => {} });
		expect(paneMenuVerdict([label, row, el('div'), pane, shell], pane)).toBe('own');
	});
	it('the empty strip, or a plain control with no menu of its own, is the pane menu', () => {
		expect(paneMenuVerdict([pane, shell], pane)).toBe('pane');
		expect(paneMenuVerdict([el('span'), el('button'), pane, shell], pane)).toBe('pane');
	});
	it('a header marked data-pane-strip defers to the pane menu even though it has a handler', () => {
		const head = el('div', { dataset: { paneStrip: '' }, delegated: () => {} });
		expect(paneMenuVerdict([el('button'), head, pane], pane)).toBe('pane');
		expect(paneMenuVerdict([head, pane], pane)).toBe('pane');
	});
	it('the nearest owner wins: a row inside a strip-marked header keeps its menu', () => {
		const head = el('div', { dataset: { paneStrip: '' } });
		expect(paneMenuVerdict([el('button', { delegated: () => {} }), head, pane], pane)).toBe('own');
	});
	it('a text field keeps the browser menu', () => {
		expect(paneMenuVerdict([el('input'), pane], pane)).toBe('typing');
		expect(paneMenuVerdict([el('span'), el('div', { attrs: { contenteditable: 'true' } }), pane], pane)).toBe('typing');
	});
	it('a path that never reaches the pane is not the pane menu', () => {
		expect(paneMenuVerdict([el('div'), el('div')], pane)).toBe('outside');
	});
	it('skips non-elements (text nodes, document, window) on the way', () => {
		expect(paneMenuVerdict([{ nodeType: 3 }, pane], pane)).toBe('pane');
	});
});

describe('paneMenuApplies', () => {
	const pane = el('div');
	pane.getBoundingClientRect = () => ({ top: 100 });
	const ev = (/** @type {number} */ y, /** @type {any[]} */ path, prevented = false) => ({ clientY: y, defaultPrevented: prevented, composedPath: () => path, target: path[0] });
	it('opens on the strip inside the band, not below it, not when already prevented', () => {
		expect(paneMenuApplies(/** @type {any} */ (ev(110, [pane])), pane)).toBe(true);
		expect(paneMenuApplies(/** @type {any} */ (ev(100 + PANE_BAND + 1, [pane])), pane)).toBe(false);
		expect(paneMenuApplies(/** @type {any} */ (ev(110, [pane], true)), pane)).toBe(false);
	});
	it('does not open over a row that owns its menu, even though nothing has prevented it yet', () => {
		expect(paneMenuApplies(/** @type {any} */ (ev(110, [el('button', { delegated: () => {} }), pane])), pane)).toBe(false);
	});
	it('falls back to the parent chain when composedPath is empty', () => {
		const child = el('span');
		child.parentNode = pane;
		const e = { clientY: 110, defaultPrevented: false, composedPath: () => [], target: child };
		expect(paneMenuApplies(/** @type {any} */ (e), pane)).toBe(true);
	});
});
