// Two module seams (parametric-part-12): a module's own text in a Code tab (api.openDocument:
// Apply hands the text to the module, an error stays inline) and module object actions shown
// as Inspector buttons (`where`).
import { describe, expect, test } from 'vitest';
import { get } from 'svelte/store';
import { objectActionsFor, moduleAddItems, addAddItem, addItemGroups, moduleRecipeMakers, addRecipeMaker, recipeMakerFor } from '../../src/lib/moduleWorldItems.js';
import { tabMatches } from '../../src/lib/codeTabs.js';

const ws = await import('../../src/lib/codeWorkspace.js');

describe('api.openDocument (codeWorkspace module documents)', () => {
	test('opens one tab per module + key, raises it again, a clean tab follows new text', () => {
		const id = ws.openModuleDocument('mod-a', { key: 'part-1', title: 'Part recipe', text: 'box', apply: () => null });
		const again = ws.openModuleDocument('mod-a', { key: 'part-1', title: 'Part recipe', text: 'cyl', apply: () => null });
		expect(again).toBe(id);
		const tab = ws.tabById(/** @type {string} */ (id));
		expect(tab).toMatchObject({ kind: 'moduledoc', moduleId: 'mod-a', docKey: 'part-1', code: 'cyl', saved: 'cyl', lang: 'text' });
		// another module's same key is another tab
		const other = ws.openModuleDocument('mod-b', { key: 'part-1', text: 'x', apply: () => null });
		expect(other).not.toBe(id);
		// raise: false never opens a new tab
		expect(ws.openModuleDocument('mod-a', { key: 'nope', text: 'x', apply: () => null, raise: false })).toBeNull();
		expect(tabMatches(/** @type {any} */ (tab), { kind: 'moduledoc', moduleId: 'mod-b', docKey: 'part-1' })).toBe(false);
	});

	test('Save hands the text to apply; an error answer keeps the edit dirty with the line', async () => {
		/** @type {string[]} */
		const got = [];
		const id = /** @type {string} */ (
			ws.openModuleDocument('mod-c', {
				key: 'k',
				text: 'box',
				apply: (/** @type {string} */ text) => {
					got.push(text);
					return text.includes('bad') ? { error: { message: 'unknown shape', line: 2 } } : { ok: true };
				}
			})
		);
		ws.setTabCode(id, 'box\nbad');
		const r1 = await ws.saveCodeTab(id);
		expect(r1).toMatchObject({ ok: false, error: { message: 'unknown shape', line: 2 } });
		expect(ws.tabById(id)).toMatchObject({ code: 'box\nbad', saved: 'box' });
		ws.setTabCode(id, 'cyl');
		expect(await ws.saveCodeTab(id)).toEqual({ ok: true });
		expect(ws.tabById(id)).toMatchObject({ code: 'cyl', saved: 'cyl', error: null });
		expect(got).toEqual(['box\nbad', 'cyl']);
	});

	test('a throwing apply is an inline error; unload closes the tabs and the hook', async () => {
		const id = /** @type {string} */ (ws.openModuleDocument('mod-d', { key: 'k', text: 'a', apply: () => { throw new Error('boom'); } }));
		ws.setTabCode(id, 'b');
		expect(await ws.saveCodeTab(id)).toMatchObject({ ok: false, error: { message: 'boom', line: 1 } });
		ws.closeModuleDocuments('mod-d');
		expect(get(ws.codeTabs).some((t) => t.moduleId === 'mod-d')).toBe(false);
	});
});

describe('module object actions: menu vs Inspector', () => {
	const open = () => {};
	const list = /** @type {any[]} */ ([
		{ key: 'm:menu', label: 'Menu only', open },
		{ key: 'm:insp', label: 'Inspector only', open, where: 'inspector', when: (/** @type {string} */ u) => u === 'part' },
		{ key: 'm:both', label: 'Both', open, where: 'both' },
		{ key: 'm:bad', label: 'Throws', open, where: 'both', when: () => { throw new Error('x'); } }
	]);
	test('where picks the place, when the object, a throwing when hides the row', () => {
		expect(objectActionsFor(list, 'part', 'inspector').map((a) => a.key)).toEqual(['m:insp', 'm:both']);
		expect(objectActionsFor(list, 'other', 'inspector').map((a) => a.key)).toEqual(['m:both']);
		expect(objectActionsFor(list, 'part', 'menu').map((a) => a.key)).toEqual(['m:menu', 'm:both']);
	});
});

describe('module Add items + recipe makers (parametric-part-12)', () => {
	test('Add items group by their group in order; the remover takes only its own row', () => {
		const place = () => 'made';
		const offA = addAddItem({ key: 'pm:mug', moduleId: 'pm', id: 'mug', group: 'Parametric part', label: 'Mug', place });
		addAddItem({ key: 'pm:bolt', moduleId: 'pm', id: 'bolt', group: 'Parametric part', label: 'Bolt', place });
		addAddItem({ key: 'x:one', moduleId: 'x', id: 'one', group: 'Other', label: 'One', place });
		// the same key replaces, never doubles
		addAddItem({ key: 'pm:bolt', moduleId: 'pm', id: 'bolt', group: 'Parametric part', label: 'Bolt 2', place });
		const groups = addItemGroups(get(moduleAddItems));
		expect(groups.map((g) => [g.group, g.items.map((i) => i.label)])).toEqual([
			['Parametric part', ['Mug', 'Bolt 2']],
			['Other', ['One']]
		]);
		offA();
		expect(get(moduleAddItems).map((i) => i.key)).toEqual(['x:one', 'pm:bolt']);
		moduleAddItems.set([]);
	});

	test('one maker per module; by stamp or the first one; the remover takes only its own', () => {
		const a = { moduleId: 'pm', label: 'A', create: async () => ({ uuid: 'u' }), edit: async () => ({}) };
		const b = { moduleId: 'other', label: 'B', create: async () => ({}), edit: async () => ({}) };
		addRecipeMaker(a);
		const offB = addRecipeMaker(b);
		const a2 = { ...a, label: 'A2' };
		const offA2 = addRecipeMaker(a2);
		expect(get(moduleRecipeMakers).length).toBe(2);
		expect(recipeMakerFor(get(moduleRecipeMakers), 'pm')?.label).toBe('A2');
		expect(recipeMakerFor(get(moduleRecipeMakers))?.moduleId).toBe('other');
		expect(recipeMakerFor(get(moduleRecipeMakers), 'nope')).toBeNull();
		offB();
		expect(recipeMakerFor(get(moduleRecipeMakers))?.label).toBe('A2');
		offA2();
		expect(get(moduleRecipeMakers)).toEqual([]);
	});
});
