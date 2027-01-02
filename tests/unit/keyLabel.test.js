import { describe, it, expect, afterEach } from 'vitest';
import { keyLabel, keyText, keyGlyphRun, keyHint, noEsc, setMacKeysForTest } from '../../src/lib/keyLabel.js';
import { readFileSync } from 'node:fs';

// the registry cannot be imported in node (it pulls the scene stack), so its combos are read as text
const REGISTRY = [...readFileSync(new URL('../../src/lib/shortcuts.js', import.meta.url), 'utf8').matchAll(/keys: '([^']+)'/g)].map((m) => m[1]);

// mac-shortcut-labels: ONE formatter. Off a Mac it must hand back the very same string (Linux and
// Windows labels unchanged by construction). On a Mac a LABEL (keyLabel) reads as the macOS glyphs
// (Control, Option, Shift, Command in Apple order, then the key, no plus signs) and PROSE (keyText)
// keeps the words Cmd / Option.

afterEach(() => setMacKeysForTest(null));

const PROSE = [
	'Save "Level 1" (Ctrl+S)',
	'Select 3 or 4 vertices (Ctrl+click adds) to create a face',
	'Click again to select behind, or Alt+click to cycle through everything here',
	'Snapping on (Alt drags freely)',
	'Everyone sees a pulse here (Ctrl+Alt+click pings anywhere)',
	'Redo (Ctrl+Shift+Z)',
	'Leave focus mode (Esc or Ctrl+Space)',
	'Ctrl A',
	'Deleted 2 measurements — Ctrl+Z brings them back',
	'Then Ctrl+V (or "Move here") on the folder',
	'Fewer triangles, same look (Ctrl+Alt+D)',
	'Click a vertex (ctrl-click for several), alt text stays'
];

describe('off a Mac: identity', () => {
	it('every registry combo and every prose sample is returned unchanged', () => {
		setMacKeysForTest(false);
		expect(REGISTRY.length).toBeGreaterThan(50);
		for (const k of REGISTRY) expect(keyLabel(k)).toBe(k);
		for (const t of PROSE) expect(keyText(t)).toBe(t);
		for (const t of PROSE) expect(keyLabel(t)).toBe(t);
		expect(keyLabel(undefined)).toBe(undefined);
		expect(keyText('')).toBe('');
	});
});

describe('on a Mac', () => {
	it('combos read as macOS glyphs, Apple order, no plus signs', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Ctrl+S')).toBe('\u2318S');
		expect(keyLabel('Ctrl+S')).toHaveLength(2);
		expect(keyLabel('Ctrl+Shift+Enter')).toBe('\u21E7\u2318Enter');
		expect(keyLabel('Ctrl+Alt+B')).toBe('\u2325\u2318B'); // Option-Command-B: three characters
		expect(keyLabel('Ctrl+Alt+B')).toHaveLength(3);
		expect(keyLabel('Alt+Shift+S')).toBe('\u2325\u21E7S');
		expect(keyLabel('Shift+Alt+Ctrl+K')).toBe('\u2325\u21E7\u2318K'); // order is Apple's, not the input's
		expect(keyLabel('Shift+Tab')).toBe('\u21E7Tab');
		expect(keyLabel('Ctrl++')).toBe('\u2318+');
		expect(keyLabel('Ctrl+-')).toBe('\u2318-');
		expect(keyLabel('G')).toBe('G');
		expect(keyLabel('Space (hold)')).toBe('Space (hold)');
	});
	it('every registry combo with a modifier is glyphs then the key', () => {
		setMacKeysForTest(true);
		const withMod = REGISTRY.filter((k) => /^(Ctrl|Alt|Shift)\+/.test(k));
		expect(withMod.length).toBeGreaterThan(20);
		for (const k of withMod) expect(keyLabel(k)).toMatch(/^\u2303?\u2325?\u21E7?\u2318?[^+\u2303\u2325\u21E7\u2318][^\u2303\u2325\u21E7\u2318]*$/);
		// text, not emoji: no variation selector is ever added
		for (const k of withMod) expect(keyLabel(k)).not.toMatch(/\uFE0F/);
	});
	it('combos macOS takes first keep the real Control', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Ctrl+Space')).toBe('\u2303Space');
		expect(keyLabel('Ctrl+Alt+D')).toBe('\u2303\u2325D');
	});
	it('a bare modifier or a gesture keeps the words in a label too', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Ctrl')).toBe('Cmd');
		expect(keyLabel('Alt+click')).toBe('Option+click');
		expect(keyLabel('Ctrl- or Shift-click to pick several')).toBe('Cmd- or Shift-click to pick several');
	});
	it('labels with text around the combo (tooltips, menu-row hints)', () => {
		setMacKeysForTest(true);
		expect(keyLabel('Save "Level 1" (Ctrl+S)')).toBe('Save "Level 1" (\u2318S)');
		expect(keyLabel('Redo (Ctrl+Shift+Z)')).toBe('Redo (\u21E7\u2318Z)');
		expect(keyLabel('Leave focus mode (Esc or Ctrl+Space)')).toBe('Leave focus mode (Esc or \u2303Space)');
		expect(keyLabel('Previous image ([ or Ctrl+\u2190)')).toBe('Previous image ([ or \u2318\u2190)');
		expect(keyLabel('Stop \u2014 Ctrl+Z restores the layout.')).toBe('Stop \u2014 \u2318Z restores the layout.');
		expect(keyLabel('Drag (Shift = square, Alt = from the centre)')).toBe('Drag (Shift = square, Option = from the centre)');
	});
	it('prose keeps the words', () => {
		setMacKeysForTest(true);
		expect(PROSE.map(keyText)).toEqual([
			'Save "Level 1" (Cmd+S)',
			'Select 3 or 4 vertices (Cmd+click adds) to create a face',
			'Click again to select behind, or Option+click to cycle through everything here',
			'Snapping on (Option drags freely)',
			'Everyone sees a pulse here (Cmd+Option+click pings anywhere)',
			'Redo (Cmd+Shift+Z)',
			'Leave focus mode (Esc or Ctrl+Space)',
			'Cmd A',
			'Deleted 2 measurements — Cmd+Z brings them back',
			'Then Cmd+V (or "Move here") on the folder',
			'Fewer triangles, same look (Ctrl+Option+D)',
			'Click a vertex (cmd-click for several), alt text stays'
		]);
	});
	it('text already written for both platforms is left alone', () => {
		setMacKeysForTest(true);
		expect(keyText('Ctrl-click (Cmd on a Mac) adds')).toBe('Ctrl-click (Cmd on a Mac) adds');
	});
	it('a menu hint splits into its glyph run and the key (the run is drawn in the sans stack)', () => {
		setMacKeysForTest(true);
		expect(keyGlyphRun(keyLabel('Ctrl+K'))).toEqual({ glyphs: '\u2318', rest: 'K' });
		expect(keyGlyphRun(keyLabel('Ctrl+Shift+S'))).toEqual({ glyphs: '\u21E7\u2318', rest: 'S' });
		expect(keyGlyphRun(keyLabel('Ctrl+Space'))).toEqual({ glyphs: '\u2303', rest: 'Space' });
		setMacKeysForTest(false);
		expect(keyGlyphRun(keyLabel('Ctrl+Shift+S'))).toEqual({ glyphs: '', rest: 'Ctrl+Shift+S' });
		expect(keyGlyphRun(undefined)).toEqual({ glyphs: '', rest: '' });
	});

	// mac-shortcut-labels-4: the one hint renderer. A stub element (the unit env has no DOM): what it ends up holding
	it('keyHint puts a Mac hint glyph run in .key-glyphs and leaves every other hint one plain text node', () => {
		/** @returns {any} */
		const fake = () => {
			/** @type {any} */
			const el = { textContent: '', kids: /** @type {any[]} */ ([]), ownerDocument: { createElement: () => ({ className: '', textContent: '' }) } };
			Object.defineProperty(el, 'textContent', { get: () => el.kids.map((/** @type {any} */ k) => (typeof k === 'string' ? k : k.textContent)).join(''), set: (v) => (el.kids = v ? [String(v)] : []) });
			/** @param {any} n */ el.prepend = (n) => el.kids.unshift(n);
			return el;
		};
		/** @param {any} el */ const shape = (el) => el.kids.map((/** @type {any} */ k) => (typeof k === 'string' ? k : `<${k.className}>${k.textContent}`));
		setMacKeysForTest(true);
		let el = fake();
		keyHint(keyLabel('Ctrl+Shift+S'))(el);
		expect(shape(el)).toEqual(['<key-glyphs>\u21E7\u2318', 'S']);
		keyHint(keyLabel('Ctrl+K'))(el); // a re-run (the label changed) replaces, never appends
		expect(shape(el)).toEqual(['<key-glyphs>\u2318', 'K']);
		keyHint('Press keys')(el);
		expect(shape(el)).toEqual(['Press keys']);
		setMacKeysForTest(false);
		el = fake();
		keyHint(keyLabel('Ctrl+Shift+S'))(el);
		expect(shape(el)).toEqual(['Ctrl+Shift+S']);
		el = fake();
		keyHint('\u21E71')(el); // a glyph written into a hint by hand is not split off a Mac either
		expect(shape(el)).toEqual(['\u21E71']);
		keyHint(undefined)(el);
		expect(shape(el)).toEqual([]);
	});
});

describe('a touch screen has no Esc', () => {
	it('the way out by key goes, the rest of the line stays', () => {
		for (const [from, to] of [
			['Esc or ✓ to finish', '✓ to finish'],
			['Click the scene to add · right-click removes · Esc or ✓ to finish', 'Click the scene to add · right-click removes · ✓ to finish'],
			['Click to look around · Esc to pause', 'Click to look around'],
			['Claude started Play. Esc stops it.', 'Claude started Play.'],
			['Press a key… (Esc cancels)', 'Press a key…'],
			['Bisect: click the other end of the cut line. Esc cancels', 'Bisect: click the other end of the cut line.'],
			['wheel: speed. Enter or click: keep view. Esc: cancel', 'wheel: speed. Enter or click: keep view.'],
			['. Click or Enter to place, Esc to cancel', '. Click or Enter to place'],
			['the microphone is ignored: press Esc, tap the line or press Stop to cut it.', 'the microphone is ignored: tap the line or press Stop to cut it.'],
			['Isolated. Press Esc to bring the scene back', 'Isolated.']
		]) {
			expect(noEsc(from, true)).toBe(to);
			expect(noEsc(from, false)).toBe(from);
		}
		expect(noEsc('Escort the cat', true)).toBe('Escort the cat');
		expect(noEsc(undefined, true)).toBe(undefined);
	});
});
