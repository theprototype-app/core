// @ts-nocheck
// test-health-layouts: a layout over an unsaved Code tab must not close it unasked just because the lazily
// loaded Code window has not mounted yet (workspace-layouts section 9, intermittent red on slow hosts).
import { describe, it, expect, vi } from 'vitest';
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
import { get } from 'svelte/store';
const cw = await import('../../src/lib/codeWorkspace.js');
const { codeWorkspaceClose } = await import('../../src/stores/appStore');

describe('askCloseCode waits for the Code window to mount', () => {
	it('with unsaved text and no mounted window it asks once the window mounts (not an instant yes)', async () => {
		codeWorkspaceClose.set(false);
		cw.codeTabs.set([{ id: 't1', kind: 'file', title: 'a.js', code: 'unsaved', saved: 'saved' }]);
		expect(cw.dirtyTabs().length).toBe(1);
		let answered = null;
		const p = cw.askCloseCode().then((v) => (answered = v));
		await new Promise((r) => setTimeout(r, 50));
		expect(answered).toBe(null); // before: resolved true at once, closing the tab unasked
		const off = cw.hostCodeCloseAsk(); // the window mounts
		await new Promise((r) => setTimeout(r, 20));
		const ask = get(cw.codeCloseAsk);
		expect(ask).toBeTruthy();
		ask.resolve(false); // Cancel
		await p;
		expect(answered).toBe(false);
		off();
	});
	it('nothing unsaved: answers at once, no window needed', async () => {
		codeWorkspaceClose.set(false);
		cw.codeTabs.set([]);
		expect(await Promise.race([cw.askCloseCode(), new Promise((r) => setTimeout(() => r('hung'), 200))])).not.toBe('hung');
	});
});
