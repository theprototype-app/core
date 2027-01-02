import { describe, it, expect } from 'vitest';
import { isOwnStyleFile, myChoice, myIdOf, mayRedraw, afterRead, myOptions, QUIET_MS } from '../../src/lib/vr/myStylesCore.js';

describe('which Explorer file may be a person\'s own menu style', () => {
	const file = { id: 'f1', name: 'my menu.json', kind: 'text', hash: 'h' };
	it('a private .json file is offered', () => {
		expect(isOwnStyleFile(file)).toBe(true);
		expect(isOwnStyleFile({ ...file, name: 'MENU.JSON' })).toBe(true);
	});
	it('anything shared, from a peer, once from a peer, or carried by a scene is not', () => {
		for (const mark of [{ share: 'mine' }, { share: 'peer' }, { share: 'no' }, { sharedBy: { name: 'x' } }, { wasShared: true }, { owner: { name: 'x' } }, { sceneShare: true }])
			expect(isOwnStyleFile({ ...file, ...mark }), JSON.stringify(mark)).toBe(false);
	});
	it('other kinds of file, and rows without an id, are not', () => {
		expect(isOwnStyleFile({ ...file, name: 'menu.js' })).toBe(false);
		expect(isOwnStyleFile({ ...file, name: 'menu.json.txt' })).toBe(false);
		expect(isOwnStyleFile({ name: 'a.json' })).toBe(false);
		expect(isOwnStyleFile(null)).toBe(false);
	});
});

describe('the choice is tied to the file', () => {
	it('a choice value carries the file id and nothing else reads as one', () => {
		expect(myIdOf(myChoice('abc'))).toBe('abc');
		for (const v of ['tablet', 'round', 'my:', '', null, 5, 'xmy:abc']) expect(myIdOf(v)).toBe('');
	});
});

describe('nothing moves under a finger', () => {
	it('no redraw while a press is held, nor sooner than the quiet time after one', () => {
		expect(mayRedraw(10_000, 1, 0)).toBe(false);
		expect(mayRedraw(10_000, 2, 0)).toBe(false);
		expect(mayRedraw(1000 + QUIET_MS - 1, 0, 1000)).toBe(false);
		expect(mayRedraw(1000 + QUIET_MS, 0, 1000)).toBe(true);
	});
});

describe('a new read of the chosen file', () => {
	const good = { hash: 'h2', ok: true, style: { name: 'B' }, notes: [] };
	const bad = { hash: 'h3', ok: false, style: null, notes: ['"shape" is not a shape the app knows', 'more'] };
	it('a good read replaces the style', () => {
		expect(afterRead({ id: 'f', hash: 'h1', style: { name: 'A' }, problem: 'old' }, 'f', good)).toEqual({ id: 'f', hash: 'h2', style: { name: 'B' }, problem: '' });
	});
	it('a faulty save keeps the last good style and names the first fault', () => {
		const a = afterRead({ id: 'f', hash: 'h1', style: { name: 'A' }, problem: '' }, 'f', bad);
		expect(a).toEqual({ id: 'f', hash: 'h3', style: { name: 'A' }, problem: '"shape" is not a shape the app knows' });
	});
	it('another file\'s last good style is never kept for this one', () => {
		expect(afterRead({ id: 'other', hash: 'h1', style: { name: 'A' }, problem: '' }, 'f', bad)?.style).toBe(null);
	});
	it('a file that is gone ends the choice', () => {
		expect(afterRead({ id: 'f', hash: 'h1', style: { name: 'A' }, problem: '' }, 'f', null)).toBe(null);
	});
});

describe('the selector\'s entries', () => {
	it('names each file as the person\'s own, a faulty one with its fault, in name order', () => {
		const o = myOptions([
			{ id: '2', name: 'zebra.json', ok: false, problem: 'the style is not JSON' },
			{ id: '1', name: 'file.json', ok: true, title: 'Big buttons' }
		]);
		expect(o).toEqual([
			{ value: 'my:1', label: 'Big buttons, my file', problem: '' },
			{ value: 'my:2', label: 'zebra, my file', problem: 'the style is not JSON' }
		]);
	});
});

describe('only the person picks a style', () => {
	it('the AI settings table names the style and its file as never, with the reason', async () => {
		const { SETTINGS_MAP, findSetting, findPref } = await import('../../src/lib/ai/prefsCore.js');
		for (const label of ['Menu style', 'Menu style file']) {
			const row = SETTINGS_MAP.find((r) => r.label === label);
			expect(row?.tier, label).toBe('never');
			expect(row?.reason, label).toBe('the person picks it in Settings');
			expect(findSetting(label)?.tier, label).toBe('never');
			expect(findPref(label), label).toBeFalsy(); // and no bound row exists that could write it
		}
	});
	it('the settings file a person can import carries neither key', async () => {
		const text = (await import('node:fs')).readFileSync(new URL('../../src/lib/settings/settingsFile.js', import.meta.url), 'utf8');
		expect(text).not.toMatch(/vrMenuStyle|vrMyStyle/);
	});
});

describe('words of the row', () => {
	it('a fault with no good look yet says the plain tablet is shown, not that a look stays', async () => {
		const { styleNote } = await import('../../src/lib/vr/myStylesCore.js');
		expect(styleNote({ problem: 'x is wrong', hasLook: false, away: false })).toBe('This style file has a fault, so the plain tablet is shown: x is wrong');
		expect(styleNote({ problem: 'x is wrong', hasLook: true, away: false })).toMatch(/last good look stays: x is wrong/);
		expect(styleNote({ problem: '', hasLook: true, away: true })).toMatch(/file is not there now, so Round is shown. Your choice is kept/);
		expect(styleNote({ problem: '', hasLook: true, away: false })).toBe('');
	});
	it('a faulty file is listed by a cleaned name: no control or direction characters, 40 letters at most', async () => {
		const { myOptions, plainName } = await import('../../src/lib/vr/myStylesCore.js');
		expect(plainName('a\u202eb\u0007c.json')).toBe('abc');
		expect([...plainName('x'.repeat(90) + '.json')].length).toBe(40);
		expect(plainName('\u202e.json')).toBe('Style file');
		expect(myOptions([{ id: '1', name: 'evil\u202egnp.json', ok: false, problem: 'p' }])[0].label).toBe('evilgnp, my file');
	});
});

describe('a style read before the menu has its items', () => {
	it('keeps the shapes and icons of ids the menu does not have yet', async () => {
		const { readMenuStyle } = await import('../../src/lib/vr/menuStyleCheck.js');
		const text = JSON.stringify({ format: 1, name: 'S', base: 'tablet', shapes: { undo: 'round', 'late:module': 'hexagon' }, icons: { undo: 'star' } });
		const early = readMenuStyle(text, null);
		expect(early.ok).toBe(true);
		expect(early.style.shapes).toEqual({ undo: 'round', 'late:module': 'hexagon' });
		expect(early.style.icons).toEqual({ undo: 'star' });
		// against a list (the old way) both were dropped when the list was still empty
		expect(readMenuStyle(text, []).style.shapes ?? {}).toEqual({});
		// an id that is not well formed is still refused or left out without a list
		const odd = readMenuStyle(JSON.stringify({ format: 1, name: 'S', base: 'tablet', shapes: { '__proto__': 'round' } }), null);
		expect(odd.ok && Object.hasOwn(odd.style.shapes ?? {}, '__proto__')).toBe(false);
	});
});

describe('styles a module brings', () => {
	it('the choice value names the module and the place, and nothing else reads as one', async () => {
		const { modChoice, modOf } = await import('../../src/lib/vr/myStylesCore.js');
		expect(modOf(modChoice('my.module-1', 2))).toEqual({ moduleId: 'my.module-1', n: 2 });
		for (const v of ['mod:', 'mod:a', 'mod:a:', 'mod:a:4', 'mod:a:-1', 'mod:a:1.5', 'mod:a b:0', 'mod::0', 'my:abc', 'tablet', null, 3]) expect(modOf(v), String(v)).toBe(null);
	});
	it('a module\'s list: good styles are taken, a faulty one is left out with a note, too many or no list takes none', async () => {
		const { moduleStylesOf, MODULE_STYLES_MAX } = await import('../../src/lib/vr/myStylesCore.js');
		const { checkMenuStyle } = await import('../../src/lib/vr/menuStyleCheck.js');
		const check = (/** @type {any} */ o) => checkMenuStyle(o, null);
		const good = { format: 1, name: 'Neon', base: 'tablet', shape: 'hexagon' };
		const got = moduleStylesOf([good, { format: 1, name: 'Bad', base: 'tablet', shape: 'nope' }, { ...good, name: 'Second' }], check);
		expect(got.styles.map((s) => [s.n, s.style.name])).toEqual([[0, 'Neon'], [2, 'Second']]);
		expect(got.notes.length).toBe(1);
		expect(got.notes[0]).toMatch(/^style 2: /);
		expect(Object.isFrozen(got.styles[0].style)).toBe(true); // the checker's own new object, not the module's
		expect(moduleStylesOf(Array.from({ length: MODULE_STYLES_MAX + 1 }, () => good), check).styles).toEqual([]);
		expect(moduleStylesOf({ 0: good }, check).styles).toEqual([]);
		expect(moduleStylesOf('x', check).styles).toEqual([]);
	});
	it('a style cannot carry code or unknown keys into the app', async () => {
		const { moduleStylesOf } = await import('../../src/lib/vr/myStylesCore.js');
		const { checkMenuStyle } = await import('../../src/lib/vr/menuStyleCheck.js');
		const check = (/** @type {any} */ o) => checkMenuStyle(o, null);
		const base = { format: 1, name: 'X', base: 'tablet' };
		for (const extra of [{ onPress: () => {} }, { action: 'delete' }, { shapes: { undo: () => 'round' } }, { url: 'https://example.com/x.json' }])
			expect(moduleStylesOf([{ ...base, ...extra }], check).styles, Object.keys(extra)[0]).toEqual([]);
	});
	it('labels say which module a style is from, with cleaned names; the offer names both', async () => {
		const { moduleOptions, offerWords } = await import('../../src/lib/vr/myStylesCore.js');
		expect(moduleOptions([{ moduleId: 'm', n: 1, module: 'Neon\u202e kit', style: { name: 'Glow' } }])).toEqual([{ value: 'mod:m:1', label: 'Glow, from Neon kit' }]);
		expect(offerWords('Neon kit', 'Glow')).toBe('"Neon kit" brings a menu style for the headset: "Glow". Try it?');
	});
	it('the row\'s note for a module that is not loaded', async () => {
		const { styleNote } = await import('../../src/lib/vr/myStylesCore.js');
		expect(styleNote({ problem: '', hasLook: false, away: true, module: true })).toBe("The chosen style's module is not loaded now, so Round is shown. Your choice is kept");
		expect(styleNote({ problem: '', hasLook: false, away: true })).toBe("The chosen style's file is not there now, so Round is shown. Your choice is kept");
	});
});
