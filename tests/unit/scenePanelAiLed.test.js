// @ts-nocheck
// audit follow-up: a panel script the connected AI writes beside other people's code is not marked by the write.
import { describe, expect, test, beforeEach, vi } from 'vitest';
// the object edit paths pull rune files that do not load in node: a panel write never calls them
vi.mock('../../src/lib/objectActions', () => ({ duplicateObject: () => null, deleteObjectsByUuid: () => {} }));
import { madeHereDebug, originOf } from '../../src/lib/sandbox/madeHere.js';

const load = async () => {
	const run = await import('../../src/lib/scenePanelRun.js');
	const panels = await import('../../src/lib/scenePanels.js');
	return { run, panels };
};
const spec = (title) => ({ op: 'create', title, controls: [{ id: 'go', type: 'button', label: 'Go' }] });

beforeEach(async () => {
	const { run, panels } = await load();
	madeHereDebug.reset();
	run.scenePanelAiResetForTest();
	panels.setScenePanels([]);
	panels.scenePanelsMine.set([]);
});

describe('the AI\'s panel writes', () => {
	test('alone in the scene: what it writes is made here', async () => {
		const { run } = await load();
		const r = run.aiScenePanel({ ...spec('Mine'), script: 'api.log(1)' });
		expect(r.created).toMatchObject({ runs: true, madeHere: true });
	});
	test('beside a panel made elsewhere: a changed copy stays off, also after that panel is deleted, also by update', async () => {
		const { run, panels } = await load();
		const f = run.aiScenePanel({ ...spec('Theirs'), script: 'theirs()' }).created;
		panels.scenePanelsMine.set([]); // as a panel that arrived from someone else
		const copy = run.aiScenePanel({ ...spec('Copy'), script: 'theirs() // changed' });
		expect(copy.created).toMatchObject({ runs: false, madeHere: false });
		const up = run.aiScenePanel({ op: 'update', id: f.id, script: 'theirs(); more()' });
		expect(up.updated).toMatchObject({ runs: false, madeHere: false });
		run.aiScenePanel({ op: 'delete', id: f.id });
		run.aiScenePanel({ op: 'delete', id: copy.created.id });
		const again = run.aiScenePanel({ ...spec('Again'), script: 'theirs() // changed twice' });
		expect(again.created).toMatchObject({ runs: false, madeHere: false });
		// a panel with no script has nothing to hold
		expect(run.aiScenePanel({ ...spec('Plain') }).created.madeHere).toBe(true);
	});
	test('on a page that met foreign code: not marked', async () => {
		const { run } = await load();
		expect(originOf('peer.code()')).toBe('foreign');
		expect(run.aiScenePanel({ ...spec('Led'), script: 'peer.code() // x' }).created).toMatchObject({ runs: false, madeHere: false });
	});
	test('a panel made elsewhere that came and went before the AI wrote anything still counts', async () => {
		const { run, panels } = await load();
		const f = run.aiScenePanel({ ...spec('Theirs'), script: 'theirs()' }).created;
		run.scenePanelAiResetForTest();
		panels.scenePanelsMine.set([]); // as a panel that arrived from someone else
		panels.setScenePanels([...(await import('svelte/store')).get(panels.scenePanels).list]); // the arrival
		await Promise.resolve();
		panels.setScenePanels([]); // its sender takes it away again
		await Promise.resolve();
		expect(run.aiScenePanel({ ...spec('After'), script: 'theirs() // read earlier' }).created).toMatchObject({ runs: false, madeHere: false });
		expect(f.id).toBeTruthy();
	});
});
