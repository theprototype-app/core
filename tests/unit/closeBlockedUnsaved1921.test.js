// @ts-nocheck — the show tool's test setup (the checkJs rule for test fixtures)
// 1.92.1 bug 3 (owner session, 3 Dec 2026): the agent closed the Code window while a tab had unsaved changes. The
// window asked the person "Save changes?" and stayed open, and the agent was told `state: 'closed', changed: true`
// (with an undo step for a close that never happened). Now a close the window refused answers blocked: 'unsaved'
// with the files, nothing is recorded, and the person's own question stays theirs.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { codeWorkspaceClose } = await import('../../src/stores/appStore');
const { codeTabs, dirtyTabs } = await import('../../src/lib/codeWorkspace.js');
const { registerDockCloser } = await import('../../src/lib/dockMenu.js');
const { showTool, showToolResetForTest } = await import('../../src/lib/ai/showTool.js');
const { setAlways } = await import('../../src/lib/ai/showGrants.js');

/** what CodeWorkspace.svelte registers: with unsaved tabs it ASKS (Save all / Don't save / Cancel) and stays open */
let asked = 0;
registerDockCloser('code', () => {
	if (!dirtyTabs().length) return void codeWorkspaceClose.set(true);
	asked++;
});

const tab = (id, title, code, saved) => ({ id, title, kind: 'script', code, saved });
const by = { by: 'Claude' };

beforeEach(() => {
	showToolResetForTest?.();
	asked = 0;
	codeWorkspaceClose.set(false);
	// the person said Always for this app's panels and view (no first-use card in the way)
	for (const k of ['panel', 'camera', 'code']) setAlways(k, true, 'Claude');
});

describe('1.92.1 (3): a close the window refused is not reported as closed', () => {
	it('unsaved tabs: blocked "unsaved" + the files, the window still open, nothing to undo', async () => {
		codeTabs.set([tab('a', 'game.js', 'let a = 2', 'let a = 1'), tab('b', 'hud.js', 'x', 'x'), tab('c', 'npc.js', 'y()', '')]);
		const r = await showTool({ action: 'panel', panel: { name: 'Code', state: 'close' } }, by);
		expect(asked).toBe(1);
		expect(get(codeWorkspaceClose)).toBe(false);
		expect(r.state).not.toBe('closed');
		expect(r.changed).toBe(false);
		expect(r.blocked).toBe('unsaved');
		expect(r.files).toEqual(['game.js', 'npc.js']);
		expect(String(r.say ?? '')).toMatch(/Save changes/);
		// the refused close left no step behind: Back has nothing of it to undo
		const back = await showTool({ action: 'back' }, by);
		expect(JSON.stringify(back)).not.toMatch(/reopened Code/);
	});

	it('arrange {name: "Code", close: true}: the same refusal fails the step with blocked + files', async () => {
		codeTabs.set([tab('a', 'game.js', 'let a = 2', 'let a = 1')]);
		const r = await showTool({ action: 'arrange', arrange: { moves: [{ name: 'Code', close: true }] } }, by);
		expect(get(codeWorkspaceClose)).toBe(false);
		expect('arranged' in r).toBe(false);
		expect(r.blocked).toBe('unsaved');
		expect(r.files).toEqual(['game.js']);
		expect(String(r.error ?? '')).toMatch(/still open/);
	});

	it('COUNTERFACTUAL: with every tab saved the same call closes and says so', async () => {
		codeTabs.set([tab('b', 'hud.js', 'x', 'x')]);
		const r = await showTool({ action: 'panel', panel: { name: 'Code', state: 'close' } }, by);
		expect(get(codeWorkspaceClose)).toBe(true);
		expect(r).toMatchObject({ state: 'closed', changed: true });
		expect('blocked' in r).toBe(false);
	});
});
