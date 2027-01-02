// card-fixlists: scene {action: 'open', file: true} = a .tp project file from the person's device, PREPARE ONLY. The
// AI asks; the press on the card opens the person's own picker (in the press); the picked file goes through the
// app's Open project (its confirm is the person's). Cancel, a viewer, a guest and mixed arguments open nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable } from 'svelte/store';

const state = vi.hoisted(() => ({ viewer: false, loads: /** @type {string[]} */ ([]), inputs: /** @type {any[]} */ ([]) }));
const host = writable(/** @type {any} */ (null));
vi.mock('../../src/stores/appStore', () => ({ peers: writable({ openedPeers: new Set() }), showToastById: () => {}, showAskToast: () => {}, withdrawAskToast: () => {}, showToast: () => {}, pushNotification: () => '' }));
vi.mock('../../src/stores/appStore.js', () => ({ peers: writable({ openedPeers: new Set() }), showToastById: () => {}, showAskToast: () => {}, withdrawAskToast: () => {}, showToast: () => {}, pushNotification: () => '' }));
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: host }));
vi.mock('../../src/lib/objectPermissions', () => ({ isViewer: () => state.viewer }));
vi.mock('../../src/lib/fileHandler.svelte.js', () => ({ load: async (/** @type {any} */ f) => void state.loads.push(f.name) }));

globalThis.document = /** @type {any} */ ({
	createElement: () => {
		const input = /** @type {any} */ ({ style: {}, files: null, clicked: 0, removed: false, addEventListener: () => {} });
		input.click = () => input.clicked++;
		input.remove = () => (input.removed = true);
		state.inputs.push(input);
		return input;
	},
	body: { appendChild: () => {} }
});

const { sceneTool } = await import('../../src/lib/ai/sceneTool.js');
const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');

/** @param {any} input @param {string} name */
async function pick(input, name) {
	input.files = [{ name }];
	await input.onchange();
}

describe('scene open {file: true}: the person picks, the person confirms', () => {
	beforeEach(() => {
		state.viewer = false;
		state.loads.length = 0;
		state.inputs.length = 0;
		host.set(null);
	});

	it('asks first: no picker before the press', async () => {
		const ask = await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:a' });
		expect(ask.confirmId).toBeTruthy();
		expect(state.inputs.length).toBe(0);
		expect(answerNewestAsk('Cancel')).toBe(true);
	});

	it('the press opens a .tp picker in the press; the answer says picking, the file is not named', async () => {
		const ask = await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:b' });
		expect(answerNewestAsk('Choose file')).toBe(true);
		expect(state.inputs.length).toBe(1);
		expect(state.inputs[0].type).toBe('file');
		expect(state.inputs[0].accept).toBe('.tp');
		expect(state.inputs[0].clicked).toBe(1);
		const read = await sceneTool({ action: 'open', file: true, confirmId: ask.confirmId }, { by: 'Claude', owner: 'conn:b' });
		expect(read.picking).toBe(true);
		expect(read.note).toMatch(/Open project/);
		await pick(state.inputs[0], 'Garden.tp');
		expect(state.loads).toEqual(['Garden.tp']);
		expect(JSON.stringify(read)).not.toMatch(/Garden/);
	});

	it('a picked file that is not .tp goes nowhere', async () => {
		await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:c' });
		answerNewestAsk('Choose file');
		await pick(state.inputs[0], 'level.tpscene');
		expect(state.loads).toEqual([]);
	});

	it('a pick after the person became a guest opens nothing', async () => {
		await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:g' });
		answerNewestAsk('Choose file');
		host.set('host-peer');
		await pick(state.inputs[0], 'Garden.tp');
		expect(state.loads).toEqual([]);
	});

	it('Cancel opens no picker and nothing changes', async () => {
		const ask = await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:d' });
		answerNewestAsk('Cancel');
		const read = await sceneTool({ action: 'open', file: true, confirmId: ask.confirmId }, { by: 'Claude', owner: 'conn:d' });
		expect(read.cancelled).toBe(true);
		expect(state.inputs.length).toBe(0);
	});

	it('a viewer and a guest are refused without a question', async () => {
		state.viewer = true;
		const v = await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:e' });
		expect(v.refused).toBe(true);
		expect(v.confirmId).toBeFalsy();
		state.viewer = false;
		host.set('host-peer');
		const g = await sceneTool({ action: 'open', file: true }, { by: 'Claude', owner: 'conn:e' });
		expect(g.refused).toBe(true);
		expect(state.inputs.length).toBe(0);
	});

	it('file with a name / template, or file not true, is refused', async () => {
		expect((await sceneTool({ action: 'open', file: true, name: 'Yard' }, { owner: 'conn:f' })).error).toMatch(/not both/);
		expect((await sceneTool({ action: 'open', file: true, template: 'x' }, { owner: 'conn:f' })).error).toMatch(/not both/);
		expect((await sceneTool({ action: 'open', file: 'C:/a.tp' }, { owner: 'conn:f' })).error).toMatch(/file: true/);
		expect(state.inputs.length).toBe(0);
	});
});
