// a menu style as data: the checker (vr/menuStyleCheck.js). Every row here stages one thing a style file may try.
import { describe, it, expect } from 'vitest';
import { checkMenuStyle, readMenuStyle, STYLE_MAX_TEXT } from '../../src/lib/vr/menuStyleCheck.js';

const IDS = ['undo', 'redo', 'objects', 'chat', 'box', 'sphere', 'nav:add', 'nav:scene', 'obj:delete'];
/** a whole good style, as text: every test starts from a fresh parse */
const GOOD = JSON.stringify({
	format: 1, name: 'My menu', base: 'tablet',
	size: { width: 0.28, height: 0.2 },
	colours: { plate: '#11151C', button: '#2c3544', lit: '#2f81f7', words: '#f2f5f9' },
	shape: 'rounded', shapes: { undo: 'round', 'obj:delete': 'kite' },
	outlines: { kite: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]] },
	icons: { 'nav:add': 'plus-circle' },
	side: ['objects', 'nav:add', 'nav:scene'], top: ['undo', 'redo'],
	pages: { add: { columns: 3, order: ['box', 'sphere'] } },
	button: { height: 0.03, gap: 0.012, words: 0.011 }
});
/** the good style with one change @param {(s: any) => void} change */
const with_ = (change) => { const s = JSON.parse(GOOD); change(s); return checkMenuStyle(s, IDS); };
/** refused, and the note names `word` @param {any} r @param {string | RegExp} word */
const refused = (r, word) => { expect(r.ok).toBe(false); expect(r.style).toBe(null); expect(r.notes.length).toBe(1); expect(r.notes[0]).toMatch(word); };

describe('a good style', () => {
	it('passes, as a new frozen object built key by key', () => {
		const input = JSON.parse(GOOD);
		const r = checkMenuStyle(input, IDS);
		expect(r.ok).toBe(true);
		expect(r.notes).toEqual([]);
		expect(r.style).not.toBe(input);
		expect(r.style.side).not.toBe(input.side);
		expect(r.style.outlines.kite).not.toBe(input.outlines.kite);
		expect(r.style.colours.plate).toBe('#11151c');
		expect(r.style.shapes['obj:delete']).toBe('kite');
		for (const part of [r.style, r.style.size, r.style.colours, r.style.shapes, r.style.outlines, r.style.outlines.kite, r.style.outlines.kite[0], r.style.icons, r.style.side, r.style.top, r.style.pages, r.style.pages.add, r.style.pages.add.order, r.style.button])
			expect(Object.isFrozen(part)).toBe(true);
		input.side.push('chat'); // the input changing later changes nothing
		expect(r.style.side).toEqual(['objects', 'nav:add', 'nav:scene']);
	});
	it('the least style is format, name and base', () => {
		expect(checkMenuStyle({ format: 1, name: 'A', base: 'round' }, IDS)).toMatchObject({ ok: true, style: { format: 1, name: 'A', base: 'round' } });
	});
	it('an id the menu does not have now is left out with a note, the style stays', () => {
		const r = with_((s) => { s.side.push('gone:item'); s.shapes['gone:other'] = 'pill'; s.pages.add.order.push('gone:third'); });
		expect(r.ok).toBe(true);
		expect(r.style.side).toEqual(['objects', 'nav:add', 'nav:scene']);
		expect(Object.keys(r.style.shapes)).toEqual(['undo', 'obj:delete']);
		expect(r.notes.length).toBe(3);
		expect(r.notes.join()).toMatch(/gone:item.*gone:other.*gone:third|gone/);
	});
	it('an icon the app does not ship keeps the item\'s own, with a note', () => {
		const s = JSON.parse(GOOD);
		const r = checkMenuStyle(s, IDS, { icons: ['plus'] });
		expect(r.ok).toBe(true);
		expect(r.style.icons).toEqual({});
		expect(r.notes[0]).toMatch(/plus-circle/);
		expect(checkMenuStyle(JSON.parse(GOOD), IDS, { icons: ['plus-circle'] }).style.icons['nav:add']).toBe('plus-circle');
	});
});

describe('what a style may not hold', () => {
	it('an unknown key refuses the whole style and is named', () => {
		refused(with_((s) => (s.script = 'alert(1)')), /unknown key "script"/);
		refused(with_((s) => (s.size.depth = 1)), /unknown key "depth"/);
		refused(with_((s) => (s.pages.add.onpress = 'x')), /unknown key "onpress"/);
		refused(with_((s) => (s.colours.glow = '#ffffff')), /unknown key "glow"/);
	});
	it('__proto__, constructor and prototype are refused anywhere, as keys and as ids', () => {
		refused(readMenuStyle(GOOD.replace('"format":1', '"format":1,"__proto__":{"base":"round"}'), IDS), /__proto__/);
		refused(readMenuStyle(GOOD.replace('"undo":"round"', '"__proto__":"round"'), IDS), /__proto__/);
		refused(with_((s) => (s.shapes.constructor = 'round')), /constructor/);
		refused(with_((s) => (s.pages.prototype = { columns: 2 })), /prototype/);
		refused(with_((s) => s.side.push('constructor')), /not an id/);
		refused(with_((s) => (s.outlines.constructor = [[0, 0], [1, 0], [1, 1]])), /constructor/);
		expect(/** @type {any} */ ({}).base).toBe(undefined); // nothing reached Object.prototype
	});
	it('inherited keys do not count: only own keys are read', () => {
		const made = Object.create({ format: 1, name: 'Inherited', base: 'tablet' });
		refused(checkMenuStyle(made, IDS), /plain object/);
		class Styled { format = 1; name = 'Class'; base = 'tablet'; }
		refused(checkMenuStyle(new Styled(), IDS), /plain object/);
		refused(checkMenuStyle([1], IDS), /plain object/);
		refused(checkMenuStyle(null, IDS), /plain object/);
		refused(checkMenuStyle('text', IDS), /plain object/);
	});
	it('a getter that throws, or a proxy, refuses the style and never throws out', () => {
		const trap = { format: 1, base: 'tablet', get name() { throw new Error('boom'); } };
		refused(checkMenuStyle(trap, IDS), /could not be read/);
		const proxy = new Proxy({}, { ownKeys() { throw new Error('boom'); } });
		expect(checkMenuStyle(proxy, IDS).ok).toBe(false);
	});
	it('wrong format, base, name', () => {
		refused(with_((s) => (s.format = 2)), /format 1/);
		refused(with_((s) => (s.base = 'cube')), /base/);
		refused(with_((s) => delete s.name), /name/);
		refused(with_((s) => (s.name = '   ')), /name/);
		refused(with_((s) => (s.name = 'x'.repeat(41))), /name/);
		refused(with_((s) => (s.name = 'Menu\u202egnp.exe')), /name/); // a mark that turns the text's direction
		refused(with_((s) => (s.name = 'two\nlines')), /name/);
		refused(with_((s) => (s.name = 'zero\u0000')), /name/);
		expect(with_((s) => (s.name = '  Ünïcode 菜单 ')).style.name).toBe('Ünïcode 菜单');
	});
	it('numbers: finite and inside their range', () => {
		for (const bad of [NaN, Infinity, -1, 0, 5, '0.3', null]) refused(with_((s) => (s.size.width = bad)), /size.width/);
		refused(with_((s) => (s.button.height = 0.021)), /button.height/); // under 22 mm
		refused(with_((s) => (s.button.gap = 0.011)), /button.gap/); // under 12 mm
		refused(with_((s) => (s.pages.add.columns = 2.5)), /whole number/);
		refused(with_((s) => (s.pages.add.columns = 9)), /columns/);
	});
	it('colours are #rrggbb and nothing else', () => {
		for (const bad of ['red', '#fff', 'url(x)', '#12345g', 'rgb(1,2,3)', 7]) refused(with_((s) => (s.colours.lit = bad)), /colours.lit/);
	});
	it('limits: pages, ids, lists, no id twice', () => {
		refused(with_((s) => (s.side = Array.from({ length: 9 }, (_, i) => 'a' + i))), /more than 8/);
		refused(with_((s) => (s.top = ['undo', 'redo', 'box', 'chat', 'sphere'])), /more than 4/);
		refused(with_((s) => (s.side = ['undo', 'undo'])), /twice/);
		refused(with_((s) => { for (let i = 0; i < 41; i++) s.pages['p' + i] = {}; }), /more than 40/);
		refused(with_((s) => (s.pages.add.order = Array.from({ length: 201 }, (_, i) => 'id' + i))), /more than 200/);
		refused(with_((s) => { s.pages.b = { order: Array.from({ length: 120 }, (_, i) => 'x' + i) }; s.pages.c = { order: Array.from({ length: 120 }, (_, i) => 'y' + i) }; }), /more than 200 ids/);
		refused(with_((s) => (s.side = 'objects')), /not a list/);
		refused(with_((s) => (s.side = [{ id: 'objects' }])), /not an id/);
		refused(with_((s) => (s.side = ['x'.repeat(65)])), /not an id/);
	});
	it('shapes: the app\'s names or this style\'s own outlines', () => {
		refused(with_((s) => (s.shape = 'star')), /shape/);
		refused(with_((s) => (s.shapes.undo = 'toString')), /shapes "undo"/); // an inherited name is not an outline
		refused(with_((s) => (s.shapes.undo = 5)), /shapes "undo"/);
		expect(with_((s) => (s.shape = 'kite')).style.shape).toBe('kite');
	});
	it('own outlines: named plainly, 3 to 32 points inside the box, not crossing, at least half filled', () => {
		const put = (/** @type {any} */ points, name = 'kite') => with_((s) => { s.outlines = { [name]: points }; delete s.shapes['obj:delete']; });
		expect(put([[0, 0], [1, 0], [1, 1], [0, 1]]).ok).toBe(true);
		refused(put([[0, 0], [1, 0]]), /3 to 32 points/);
		refused(put(Array.from({ length: 33 }, (_, i) => [i / 40, 0])), /3 to 32 points/);
		refused(put([[0, 0], [1.2, 0], [1, 1]]), /outside 0 to 1/);
		refused(put([[0, 0], [1, 0], [1, NaN]]), /not a number/);
		refused(put([[0, 0], [1, 0], [1]]), /not \[x, y\]/);
		refused(put([[0, 0], [1, 1], [1, 0], [0, 1]]), /crosses itself/); // a bow tie
		refused(put([[0, 0], [1, 0], [0.5, 0.2]]), /less than half/); // a sliver: what is seen is too little to press
		refused(put([[0, 0], [1, 0], [1, 1], [0, 1]], 'Round'), /not allowed/);
		refused(put([[0, 0], [1, 0], [1, 1], [0, 1]], 'round'), /not allowed/); // the app's own names stay the app's
		refused(put([[0, 0], [1, 0], [1, 1], [0, 1]], 'a b'), /not allowed/);
		refused(with_((s) => { for (let i = 0; i < 17; i++) s.outlines['o' + i] = [[0, 0], [1, 0], [1, 1], [0, 1]]; }), /more than 16/);
	});
	it('icons are plain names, never a link or a picture', () => {
		for (const bad of ['https://x.example/a.svg', 'data:image/png;base64,AAAA', '../x', 'Plus', '<svg>', 'x'.repeat(41), 3]) refused(with_((s) => (s.icons['nav:add'] = bad)), /icon name/);
	});
});

describe('from text', () => {
	it('reads a good style, refuses too large, not JSON, not text', () => {
		expect(readMenuStyle(GOOD, IDS).ok).toBe(true);
		refused(readMenuStyle(GOOD.replace('"My menu"', '"My menu"' + ' '.repeat(STYLE_MAX_TEXT)), IDS), /larger than 16 KB/);
		refused(readMenuStyle('{"format":1,', IDS), /not JSON/);
		refused(readMenuStyle(/** @type {any} */ ({ format: 1 }), IDS), /not text/);
	});
});
