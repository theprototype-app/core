import { describe, it, expect } from 'vitest';
import * as core from '../../src/lib/ai/panelsCore.js';
import { planStep, ARRANGE_MAX } from '../../src/lib/ai/showLayout.js';
import { registerSection, findSection, sectionList, sectionsIn, scopeOf } from '../../src/lib/inspectorSections.js';
import { PERSON_AI_TOOLS } from '../../src/lib/ai/personTools.js';
import { TOOL_BRIEF } from '../../src/lib/agent/toolBriefs.js';

// 107b L1 (roadmap 107 part 2, Layouts and docking): the arrange planner reads every step before anything moves,
// and the Inspector's sections answer by their own label inside the Inspector only.

describe('107b L1 arrange: the plan', () => {
	it('reads each step kind', () => {
		expect(planStep({ name: 'Explorer', to: 'left' }, core)).toEqual({ kind: 'move', ids: ['explorer'], to: 'left' });
		expect(planStep({ name: 'node editor', to: 'dock' }, core)).toEqual({ kind: 'move', ids: ['flow'], to: 'dock' });
		expect(planStep({ name: 'Code', close: true }, core)).toEqual({ kind: 'close', ids: ['code'] });
		expect(planStep({ split: ['Flow editor', 'Code'] }, core)).toEqual({ kind: 'split', ids: ['flow', 'code'], ratio: 0.5 });
		expect(planStep({ split: ['Flow editor', 'Code'], ratio: 0.6 }, core)).toMatchObject({ ratio: 0.6 });
		expect(planStep({ unsplit: 'Code' }, core)).toEqual({ kind: 'unsplit', ids: ['code'] });
		expect(planStep({ group: ['Statistics', 'Free assets', 'Statistics'] }, core)).toEqual({ kind: 'group', ids: ['stats', 'assets'] });
		expect(planStep({ ungroup: 'Statistics' }, core)).toEqual({ kind: 'ungroup', ids: ['stats'] });
		expect(planStep({ size: { dock: 360, left: 300 } }, core)).toEqual({ kind: 'size', ids: [], size: { dock: 360, left: 300 } });
	});
	it('an unknown name never substitutes and a refused surface says why', () => {
		const bad = /** @type {any} */ (planStep({ name: 'Animations window thing', to: 'left' }, core));
		expect(bad.error).toMatch(/no panel/);
		expect(bad.error).toMatch(/Explorer/);
		const refused = /** @type {any} */ (planStep({ name: 'Settings', to: 'left' }, core));
		expect(refused.error).toMatch(/not something show opens \(settings\)/);
		expect(/** @type {any} */ (planStep({ group: ['Statistics', 'Share a moment'] }, core)).error).toMatch(/sharing/);
		// 2.0 EDIT-07: a dialog (Publish / Export, Sessions, Film mode...) opens and closes; it is no part of a layout
		expect(/** @type {any} */ (planStep({ group: ['Statistics', 'Publish'] }, core)).error).toMatch(/dialog over the app/);
		expect(/** @type {any} */ (planStep({ name: 'Sessions', to: 'left' }, core)).error).toMatch(/dialog over the app/);
	});
	it('refuses malformed steps', () => {
		expect(/** @type {any} */ (planStep({ name: 'Explorer', to: 'top' }, core)).error).toMatch(/to: dock, left, right or floating/);
		expect(/** @type {any} */ (planStep({ split: ['Code'] }, core)).error).toMatch(/at least 2/);
		expect(/** @type {any} */ (planStep({ split: ['Code', 'Flow', 'Timeline'] }, core)).error).toMatch(/exactly two/);
		expect(/** @type {any} */ (planStep({ split: ['Code', 'Flow'], ratio: 0.95 }, core)).error).toMatch(/0.15 to 0.85/);
		expect(/** @type {any} */ (planStep({ size: { dock: -1 } }, core)).error).toMatch(/pixels/);
		expect(/** @type {any} */ (planStep({ size: {} }, core)).error).toMatch(/name dock, left or right/);
		expect(/** @type {any} */ (planStep('Explorer', core)).error).toMatch(/each move is an object/);
		expect(ARRANGE_MAX).toBe(12);
	});
});

/**
 * a fake mounted Section inside a pane (no DOM in node: closest + compareDocumentPosition by order)
 * @param {string} label @param {string | null} pane @param {number} order @param {{aliases?: string[], collapsed?: boolean}} [opts]
 */
function fakeSection(label, pane, order, { aliases = /** @type {string[]} */ ([]), collapsed = false } = {}) {
	let c = collapsed;
	const root = pane ? { getAttribute: (/** @type {string} */ a) => (a === 'aria-label' ? pane : null) } : null;
	const node = {
		order,
		closest: () => root,
		compareDocumentPosition: (/** @type {any} */ other) => (other.order > order ? 4 : 2)
	};
	const entry = { label, aliases, node: () => /** @type {any} */ (node), collapsed: () => c, setCollapsed: (/** @type {boolean} */ on) => (c = on) };
	return { entry, leave: registerSection(/** @type {any} */ (entry)) };
}

describe('107b L1 Inspector sections', () => {
	it('lists a pane\'s sections in page order, by its own label or an alias, never a Settings section', () => {
		const a = fakeSection('Physics', 'Configure Scene', 2, { collapsed: true });
		const b = fakeSection('Environment', 'Configure Scene', 1, { aliases: ['Fog', 'Background'] });
		const c = fakeSection('Material', 'Properties', 1);
		const d = fakeSection('Grid', null, 0); // a Section outside the Inspector (Settings)
		expect(scopeOf(/** @type {any} */ (d.entry))).toBe(null);
		expect(sectionList('scene')).toEqual([
			{ name: 'Environment', open: true },
			{ name: 'Physics', open: false }
		]);
		expect(sectionList('properties')).toEqual([{ name: 'Material', open: true }]);
		expect(findSection('scene', 'physics')?.label).toBe('Physics');
		expect(findSection('scene', 'Fog')?.label).toBe('Environment');
		expect(findSection('scene', 'Camera:Saved views')).toBe(null);
		expect(findSection('scene', 'Grid')).toBe(null);
		expect(findSection('properties', 'Physics')).toBe(null);
		findSection('scene', 'Physics')?.setCollapsed(false);
		expect(sectionList('scene')[1]).toEqual({ name: 'Physics', open: true });
		for (const s of [a, b, c, d]) s.leave();
		expect(sectionsIn('scene')).toEqual([]);
	});
});

describe('107b L1 the listing', () => {
	it('show lists arrange, the new states and fields; the brief names them', () => {
		const s = PERSON_AI_TOOLS.find((t) => t.function.name === 'show')?.function;
		expect(s.parameters.properties.action.enum).toContain('arrange');
		expect(s.parameters.properties.panel.properties.state.enum).toContain('popout');
		for (const st of ['list', 'delete', 'fullscreen']) expect(s.parameters.properties.layout.properties.state.enum).toContain(st);
		expect(s.parameters.properties.arrange.properties.moves).toBeTruthy();
		for (const f of ['section', 'filter']) expect(s.parameters.properties.panel.properties[f]).toBeTruthy();
		expect(s.description).toMatch(/all or nothing/);
		expect(s.description).toMatch(/Lock layout/);
		// 2.0 AGEN-03: the listed text names the action and the call that answers its rules; the rules are the full text's
		expect(TOOL_BRIEF.show).toMatch(/\| arrange \|/);
		expect(TOOL_BRIEF.show).toMatch(/what_can_you_do \{"tool": "show", "action": /);
		expect(s.description).toMatch(/arrange = several moves in ONE call and ONE Back/);
		expect(s.description).toMatch(/needs their click/);
	});
});
