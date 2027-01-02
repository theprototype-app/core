// A MENU STYLE AS DATA: the checker. A style is one small JSON object (numbers, names and lists; see STYLE_KEYS). Nothing of it is
// ever run. The checker reads own keys only, refuses what it does not know, and builds a NEW frozen object key by key: the object
// that came in is never kept or passed on. A leaf: it draws nothing and knows no store.
import { MENU_SHAPES } from './menuShapeNames.js';
import { outlineFill } from './menuShapes.js';

/** the most text a style may be, in characters of its JSON */
export const STYLE_MAX_TEXT = 16384;
export const STYLE_BASES = /** @type {const} */ (['tablet', 'round', 'board']);
const STYLE_KEYS = ['format', 'name', 'base', 'size', 'colours', 'shape', 'shapes', 'outlines', 'icons', 'side', 'top', 'pages', 'button'];
const NEVER = new Set(['__proto__', 'constructor', 'prototype']);
const LIMITS = { pages: 40, ids: 200, side: 8, top: 4, outlines: 16, points: [3, 32], name: 40, id: 64, fill: 0.5 };
/** [least, most] in metres */
const RANGES = {
	size: { width: [0.2, 0.6], height: [0.15, 0.5] },
	button: { height: [0.022, 0.06], gap: [0.012, 0.04], words: [0.008, 0.02] }
};
const COLOURS = ['plate', 'button', 'lit', 'words'];
const OUTLINE_NAME = /^[a-z][a-z0-9-]{0,23}$/;
const ICON_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// control characters, line and paragraph separators, and the marks that turn the direction of text
const BAD_LETTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\u061c\ufeff]/;

/** a plain object: own keys, no class @param {any} v */
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

class Refused extends Error {}
/** @param {string} why @returns {never} */
const refuse = (why) => {
	throw new Refused(why);
};

/** the own keys of a plain object, each one allowed @param {any} v @param {string} where @param {string[] | null} allowed */
function keysOf(v, where, allowed) {
	if (!plain(v)) refuse(`${where} is not a plain object`);
	const keys = Object.keys(v);
	for (const k of keys) {
		if (NEVER.has(k)) refuse(`${where} holds the key "${k}"`);
		if (allowed && !allowed.includes(k)) refuse(`${where} holds the unknown key "${k.slice(0, 40)}"`);
	}
	return keys;
}

/** @param {any} v @param {number[]} range @param {string} where */
function number(v, [least, most], where) {
	if (typeof v !== 'number' || !Number.isFinite(v)) refuse(`${where} is not a number`);
	if (v < least || v > most) refuse(`${where} is outside ${least} to ${most}`);
	return v;
}

/** @param {any} v @param {string} where */
function idOf(v, where) {
	if (typeof v !== 'string' || !v || v.length > LIMITS.id || BAD_LETTERS.test(v) || NEVER.has(v)) refuse(`${where} is not an id`);
	return v;
}

/** do two segments cross (touching ends of neighbours do not count) @param {number[]} a @param {number[]} b @param {number[]} c @param {number[]} d */
function cross(a, b, c, d) {
	const side = (/** @type {number[]} */ p, /** @type {number[]} */ q, /** @type {number[]} */ r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
	return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

/** an own outline: 3 to 32 points inside the box, no crossing lines, at least half of the box filled @param {any} v @param {string} where */
function outlineOf(v, where) {
	if (!Array.isArray(v) || v.length < LIMITS.points[0] || v.length > LIMITS.points[1]) refuse(`${where} needs ${LIMITS.points[0]} to ${LIMITS.points[1]} points`);
	/** @type {number[][]} */
	const points = v.map((/** @type {any} */ p, /** @type {number} */ i) => {
		if (!Array.isArray(p) || p.length !== 2) refuse(`${where} point ${i} is not [x, y]`);
		return /** @type {number[]} */ (Object.freeze([number(p[0], [0, 1], `${where} point ${i} x`), number(p[1], [0, 1], `${where} point ${i} y`)]));
	});
	const n = points.length;
	for (let i = 0; i < n; i++)
		for (let j = i + 1; j < n; j++) {
			if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share an end
			if (cross(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) refuse(`${where} crosses itself`);
		}
	if (outlineFill(points) < LIMITS.fill) refuse(`${where} fills less than half of its button`);
	return Object.freeze(points);
}

/**
 * Check a style object. Never throws, never keeps `object`.
 * @param {any} object what JSON.parse gave
 * @param {Iterable<string> | null} knownIds the ids the menu's list has now; null keeps every well-formed id (the menu's
 *   list fills late, so a style read early is not cut down to what is there at that moment)
 * @param {{icons?: Iterable<string>}} [known] the icon names the app ships (left out: any well-formed name passes)
 * @returns {{ok: boolean, style: any, notes: string[]}} `style` is a new frozen object, or null with the reason as the one note
 */
export function checkMenuStyle(object, knownIds, known = {}) {
	/** @type {string[]} */ const notes = [];
	try {
		// null: no list to test against. Ids are then kept when well formed, and only an id that is drawn has any effect
		const ids = knownIds ? new Set(knownIds) : null;
		const icons = known.icons ? new Set(known.icons) : null;
		let count = 0;
		/** ids of a list the menu has now, none twice; the others are skipped with a note */
		const list = (/** @type {any} */ v, /** @type {string} */ where, /** @type {number} */ most) => {
			if (!Array.isArray(v)) refuse(`${where} is not a list`);
			if (v.length > most) refuse(`${where} holds more than ${most} ids`);
			const seen = new Set();
			/** @type {string[]} */ const out = [];
			v.forEach((/** @type {any} */ raw, /** @type {number} */ i) => {
				const id = idOf(raw, `${where} entry ${i}`);
				if (seen.has(id)) refuse(`${where} names "${id}" twice`);
				seen.add(id);
				if (++count > LIMITS.ids) refuse(`the style names more than ${LIMITS.ids} ids`);
				if (!ids || ids.has(id)) out.push(id);
				else notes.push(`${where}: "${id}" is not in the menu now, left out`);
			});
			return Object.freeze(out);
		};
		/** {id: value} with the ids the menu has now */
		const perId = (/** @type {any} */ v, /** @type {string} */ where, /** @type {(x: any, at: string) => any} */ value) => {
			/** @type {Record<string, any>} */ const out = Object.create(null);
			for (const raw of keysOf(v, where, null)) {
				const id = idOf(raw, `${where} key`);
				if (++count > LIMITS.ids) refuse(`the style names more than ${LIMITS.ids} ids`);
				const got = value(v[raw], `${where} "${id}"`);
				if (got === undefined) continue;
				if (!ids || ids.has(id)) out[id] = got;
				else notes.push(`${where}: "${id}" is not in the menu now, left out`);
			}
			return Object.freeze(out);
		};

		const keys = keysOf(object, 'the style', STYLE_KEYS);
		if (object.format !== 1) refuse('the style is not format 1');
		/** @type {Record<string, any>} */ const style = { format: 1 };

		const name = object.name;
		if (typeof name !== 'string' || !name.trim() || [...name].length > LIMITS.name || BAD_LETTERS.test(name)) refuse(`the name must be 1 to ${LIMITS.name} plain letters`);
		style.name = name.trim();
		if (!STYLE_BASES.includes(object.base)) refuse(`the base must be one of ${STYLE_BASES.join(', ')}`);
		style.base = object.base;

		for (const part of /** @type {const} */ (['size', 'button'])) {
			if (!keys.includes(part)) continue;
			/** @type {Record<string, number>} */ const out = {};
			for (const k of keysOf(object[part], part, Object.keys(RANGES[part]))) out[k] = number(object[part][k], /** @type {any} */ (RANGES[part])[k], `${part}.${k}`);
			style[part] = Object.freeze(out);
		}
		if (keys.includes('colours')) {
			/** @type {Record<string, string>} */ const out = {};
			for (const k of keysOf(object.colours, 'colours', COLOURS)) {
				const c = object.colours[k];
				if (typeof c !== 'string' || !/^#[0-9a-f]{6}$/i.test(c)) refuse(`colours.${k} is not a colour like #2f81f7`);
				out[k] = c.toLowerCase();
			}
			style.colours = Object.freeze(out);
		}

		/** @type {Record<string, any>} */ const outlines = Object.create(null);
		if (keys.includes('outlines')) {
			const names = keysOf(object.outlines, 'outlines', null);
			if (names.length > LIMITS.outlines) refuse(`outlines holds more than ${LIMITS.outlines}`);
			for (const n of names) {
				if (!OUTLINE_NAME.test(n) || MENU_SHAPES.includes(/** @type {any} */ (n))) refuse(`the outline name "${n.slice(0, 40)}" is not allowed`);
				outlines[n] = outlineOf(object.outlines[n], `the outline "${n}"`);
			}
			style.outlines = Object.freeze(outlines);
		}
		const shapeOf = (/** @type {any} */ v, /** @type {string} */ where) => {
			if (typeof v !== 'string' || !(MENU_SHAPES.includes(/** @type {any} */ (v)) || Object.hasOwn(outlines, v))) refuse(`${where} is not a shape of the app or an outline of this style`);
			return v;
		};
		if (keys.includes('shape')) style.shape = shapeOf(object.shape, 'shape');
		if (keys.includes('shapes')) style.shapes = perId(object.shapes, 'shapes', shapeOf);
		if (keys.includes('icons'))
			style.icons = perId(object.icons, 'icons', (v, where) => {
				if (typeof v !== 'string' || v.length > 40 || !ICON_NAME.test(v)) refuse(`${where} is not an icon name`);
				if (icons && !icons.has(v)) return void notes.push(`${where}: the icon "${v}" is not shipped, the item keeps its own`);
				return v;
			});
		if (keys.includes('side')) style.side = list(object.side, 'side', LIMITS.side);
		if (keys.includes('top')) style.top = list(object.top, 'top', LIMITS.top);
		if (keys.includes('pages')) {
			const pages = keysOf(object.pages, 'pages', null);
			if (pages.length > LIMITS.pages) refuse(`pages holds more than ${LIMITS.pages}`);
			/** @type {Record<string, any>} */ const out = Object.create(null);
			for (const raw of pages) {
				const page = idOf(raw, 'a page name');
				/** @type {Record<string, any>} */ const one = {};
				const has = keysOf(object.pages[raw], `page "${page}"`, ['columns', 'order']);
				if (has.includes('columns')) {
					const c = number(object.pages[raw].columns, [1, 4], `page "${page}" columns`);
					if (!Number.isInteger(c)) refuse(`page "${page}" columns is not a whole number`);
					one.columns = c;
				}
				if (has.includes('order')) one.order = list(object.pages[raw].order, `page "${page}"`, LIMITS.ids);
				out[page] = Object.freeze(one);
			}
			style.pages = Object.freeze(out);
		}
		return { ok: true, style: Object.freeze(style), notes };
	} catch (err) {
		// anything else (a getter that throws, a proxy) refuses the style the same way
		return { ok: false, style: null, notes: [err instanceof Refused ? err.message : 'the style could not be read'] };
	}
}

/**
 * From text: the size first, then JSON, then the checker. @param {string} text @param {Iterable<string> | null} knownIds
 * @param {{icons?: Iterable<string>}} [known] @returns {{ok: boolean, style: any, notes: string[]}}
 */
export function readMenuStyle(text, knownIds, known) {
	if (typeof text !== 'string') return { ok: false, style: null, notes: ['the style is not text'] };
	if (text.length > STYLE_MAX_TEXT) return { ok: false, style: null, notes: [`the style is larger than ${STYLE_MAX_TEXT / 1024} KB`] };
	let object;
	try {
		object = JSON.parse(text);
	} catch {
		return { ok: false, style: null, notes: ['the style is not JSON'] };
	}
	return checkMenuStyle(object, knownIds, known);
}
