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
	it('fable-read-931: the window never mounts (its load failed): no hang, and "unasked", never a yes nobody gave', async () => {
		vi.useFakeTimers();
		try {
			codeWorkspaceClose.set(false);
			cw.codeTabs.set([{ id: 't1', kind: 'file', title: 'a.js', code: 'unsaved', saved: 'saved' }]);
			let answered = null;
			cw.askCloseCode().then((v) => (answered = v));
			await vi.advanceTimersByTimeAsync(3900);
			expect(answered).toBe(null);
			await vi.advanceTimersByTimeAsync(200);
			expect(answered).toBe('unasked'); // before: true, and the layout closed Code over the unsaved tab without a word
			expect(cw.dirtyTabs().length).toBe(1); // the text is still there
			// a window that mounts after that is not handed a stale question
			const off = cw.hostCodeCloseAsk();
			expect(get(cw.codeCloseAsk)).toBe(null);
			off();
		} finally {
			vi.useRealTimers();
		}
	});
	it('fable-read-931: the tabs were saved while it waited for the window: a plain yes', async () => {
		vi.useFakeTimers();
		try {
			codeWorkspaceClose.set(false);
			cw.codeTabs.set([{ id: 't1', kind: 'file', title: 'a.js', code: 'unsaved', saved: 'saved' }]);
			let answered = null;
			cw.askCloseCode().then((v) => (answered = v));
			cw.codeTabs.set([]);
			await vi.advanceTimersByTimeAsync(4100);
			expect(answered).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
	it('nothing unsaved: answers at once, no window needed', async () => {
		codeWorkspaceClose.set(false);
		cw.codeTabs.set([]);
		expect(await Promise.race([cw.askCloseCode(), new Promise((r) => setTimeout(() => r('hung'), 200))])).not.toBe('hung');
	});
	it('the window never mounts (its chunk failed to load): the asker gives up after 4 s, it does not hang', async () => {
		vi.useFakeTimers();
		try {
			codeWorkspaceClose.set(false);
			cw.codeTabs.set([{ id: 't2', kind: 'file', title: 'b.js', code: 'unsaved', saved: 'saved' }]);
			let answered = null;
			cw.askCloseCode().then((v) => (answered = v));
			await vi.advanceTimersByTimeAsync(3900);
			expect(answered).toBe(null); // still waiting for the window
			await vi.advanceTimersByTimeAsync(200);
			expect(answered).toBe('unasked'); // gave up: no stuck promise, and never a yes nobody gave (fable-read-931)
		} finally {
			vi.useRealTimers();
		}
	});
});
