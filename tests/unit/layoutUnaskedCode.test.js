// @ts-nocheck
// fable-read-931: a layout that would close a Code window holding unsaved tabs, when that window never mounted to
// ask (its lazy load failed): the layout applies, Code stays open with its tabs, and the person is told.
import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
let answer = 'unasked';
vi.mock('../../src/lib/codeWorkspace', () => ({ askCloseCode: () => Promise.resolve(answer), dirtyTabs: () => [{ id: 't1' }, { id: 't2' }] }));
import { get } from 'svelte/store';
const { codeWorkspaceClose, toastStore } = await import('../../src/stores/appStore');
const { applyLayoutRecord } = await import('../../src/lib/uiLayouts.js');

const layout = { open: { code: false }, storage: {}, chrome: {} };
const toastTexts = () => JSON.stringify(get(toastStore) ?? []);

describe('a named layout over unsaved Code tabs nobody could be asked about', () => {
	beforeEach(() => codeWorkspaceClose.set(false));
	it('unasked: applied, Code stays open, one line says so', async () => {
		answer = 'unasked';
		expect(await applyLayoutRecord(layout, null, { askCode: true })).toBe(true);
		expect(get(codeWorkspaceClose)).toBe(false);
		expect(toastTexts()).toContain('Code stayed open: it has 2 unsaved tabs');
	});
	it('counterfactual: a yes from the window closes Code as before', async () => {
		answer = true;
		expect(await applyLayoutRecord(layout, null, { askCode: true })).toBe(true);
		expect(get(codeWorkspaceClose)).toBe(true);
	});
	it('counterfactual: Cancel applies nothing', async () => {
		answer = false;
		expect(await applyLayoutRecord(layout, null, { askCode: true })).toBe(false);
		expect(get(codeWorkspaceClose)).toBe(false);
	});
});
