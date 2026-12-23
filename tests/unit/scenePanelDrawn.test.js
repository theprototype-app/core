// @ts-nocheck
// audit follow-up: Allow counts for the panel that has been on screen, not for the one the scene holds at the press.
import { describe, expect, test, beforeEach, vi } from 'vitest';
// the object edit paths pull rune files that do not load in node: a panel write never calls them
vi.mock('../../src/lib/objectActions', () => ({ duplicateObject: () => null, deleteObjectsByUuid: () => {} }));
import fs from 'node:fs';

describe('what an Allow press may trust', () => {
	beforeEach(async () => {
		const panels = await import('../../src/lib/scenePanels.js');
		await import('../../src/lib/scenePanelRun.js');
		panels.setScenePanels([]);
		panels.scenePanelsMine.set([]);
	});
	test('a panel changed just before the press is not allowed by it; the one drawn for a while is', async () => {
		const run = await import('../../src/lib/scenePanelRun.js');
		const panels = await import('../../src/lib/scenePanels.js');
		const { get } = await import('svelte/store');
		let now = 0;
		const drawn = run.createDrawnPanels(() => now);
		const mk = (script) => ({ id: 'p1', spec: { title: 'Tool', controls: [{ id: 'go', type: 'button', label: 'Go' }] }, script });
		panels.setScenePanels([mk('first()')]);
		const list = () => get(panels.scenePanels).list;
		drawn.see(list());
		expect(drawn.shown(['p1'])).toEqual([]); // just drawn: no press counts yet
		now = run.ALLOW_DRAWN_MS;
		expect(drawn.shown(['p1']).length).toBe(1);
		// a room message swaps the script; the windows redraw; the press lands at once
		panels.setScenePanels([mk('swapped()')]);
		drawn.see(list());
		run.allowScenePanels(['p1'], drawn.shown(['p1']));
		expect(panels.isScenePanelMine(list()[0])).toBe(false);
		// the swap lands between the last draw and the press: the drawn hash is the old one, the scene's is new
		now += run.ALLOW_DRAWN_MS;
		const shown = drawn.shown(['p1']);
		panels.setScenePanels([mk('swapped again()')]);
		run.allowScenePanels(['p1'], shown);
		expect(panels.isScenePanelMine(list()[0])).toBe(false);
		// on screen unchanged for the wait: allowed
		drawn.see(list());
		now += run.ALLOW_DRAWN_MS;
		run.allowScenePanels(['p1'], drawn.shown(['p1']));
		expect(panels.isScenePanelMine(list()[0])).toBe(true);
		drawn.see([]);
		expect(drawn.shown(['p1'])).toEqual([]);
	});
	test('the windows pass the drawn hashes, never one computed at the press', () => {
		const s = fs.readFileSync(new URL('../../src/components/menu/AgentPanels.svelte', import.meta.url), 'utf8');
		expect(s.match(/allowScenePanels\(/g)?.length).toBe(3);
		expect(s.match(/allowScenePanels\([^;]*drawn\.shown\(/g)?.length).toBe(3);
		expect(s).not.toMatch(/allowScenePanels\([^;]*scenePanelHash/);
	});
});
