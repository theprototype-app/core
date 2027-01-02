import { describe, it, expect } from 'vitest';
import { isOwnStyleFile, myChoice, myIdOf, mayRedraw, afterRead, myOptions, QUIET_MS } from '../../src/lib/vr/myStylesCore.js';

describe('which Explorer file may be a person\'s own menu style', () => {
	const file = { id: 'f1', name: 'my menu.json', kind: 'text', hash: 'h' };
	it('a private .json file is offered', () => {
		expect(isOwnStyleFile(file)).toBe(true);
		expect(isOwnStyleFile({ ...file, name: 'MENU.JSON' })).toBe(true);
	});
	it('anything shared, from a peer, once from a peer, or carried by a scene is not', () => {
		for (const mark of [{ share: 'mine' }, { share: 'peer' }, { share: 'no' }, { sharedBy: { name: 'x' } }, { wasShared: true }, { owner: { name: 'x' } }, { sceneShare: true }, { project: 'p' }])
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
		expect(mayRedraw(10_000, true, 0)).toBe(false);
		expect(mayRedraw(1000 + QUIET_MS - 1, false, 1000)).toBe(false);
		expect(mayRedraw(1000 + QUIET_MS, false, 1000)).toBe(true);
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
	it('the AI\'s preference tool has no row for the menu style or the chosen file', async () => {
		const { findPref, PREFS } = await import('../../src/lib/ai/prefsCore.js');
		for (const name of ['Menu style', 'menu style', 'menuStyle', 'vrMenuStyle', 'vrMyStyle', 'My styles']) expect(findPref(name), name).toBeFalsy();
		expect(JSON.stringify(PREFS)).not.toMatch(/menuStyle|vrMyStyle|Menu style/);
	});
	it('the settings file a person can import carries neither key', async () => {
		const text = (await import('node:fs')).readFileSync(new URL('../../src/lib/settings/settingsFile.js', import.meta.url), 'utf8');
		expect(text).not.toMatch(/vrMenuStyle|vrMyStyle/);
	});
});
