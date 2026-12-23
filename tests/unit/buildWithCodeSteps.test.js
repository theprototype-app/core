// The person's own edits while a build_with_code call waits for its answer, or while its program runs, are steps of their
// own: undoing the model never takes them back. Real history, gate and tool; the runner and the import are stand-ins.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';

const at = vi.hoisted(() => ({ run: () => {}, place: () => {}, cards: /** @type {any[]} */ ([]) }));
vi.mock('$lib/sandbox/buildCodeRun.js', () => ({ runBuildCode: async () => (at.run(), { glb: new Uint8Array(4), triangles: 1, vertices: 3, textures: [], bounds: {}, loose: null, totalMs: 1 }) }));
vi.mock('../../src/lib/ai/importShape.js', () => ({ importShapeTool: async () => (at.place(), { created: [], uuid: 'model', parts: [] }) }));
vi.mock('../../src/stores/appStore.js', async (real) => ({
	.../** @type {any} */ (await real()),
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => void at.cards.push({ text, actions: actions ?? [] })
}));

import { buildWithCodeTool } from '../../src/lib/ai/buildWithCode.js';
import { beginHistoryBatch, endHistoryBatch, recordEntry, undoStack } from '../../src/lib/history.js';

const step = (/** @type {string} */ uuid) => recordEntry({ kind: 'transform', uuid, before: {}, after: {} });
/** the stack in short: a step of the person's own has a star, a call's step lists what it holds */
const stack = () => /** @type {any[]} */ (get(undoStack)).map((e) => (e.kind === 'aibatch' ? '[' + e.entries.map((/** @type {any} */ x) => x.uuid) + ']' : e.uuid + (e.person ? '*' : '')));
const tick = () => new Promise((r) => setTimeout(r, 20));
let n = 0;
/** one call the way agentCore runs it: inside its own batch @param {any} args @param {any} opts @param {string[]} [held] */
async function call(args, opts, held = []) {
	beginHistoryBatch();
	held.forEach(step);
	try {
		return await buildWithCodeTool(args, opts);
	} finally {
		endHistoryBatch('Claude (connector): build_with_code');
	}
}
/** ask, call again with the confirmId, edit while it waits, press Allow @param {{wait?: string, run?: string, held?: string[]}} how */
async function build({ wait, run, held }) {
	const opts = { connector: true, by: 'App ' + ++n, owner: 'connector:s_' + n };
	const q = await call({ code: 'add(box(1, 1, 1));', name: 'Box' }, opts);
	expect(q.needsConfirm).toBe(true);
	at.run = () => run && step(run);
	at.place = () => step('model');
	const done = call({ confirmId: q.confirmId, wait: 30 }, opts, held);
	await tick();
	if (wait) step(wait);
	at.cards.at(-1).actions.find((/** @type {any} */ a) => a.label === 'Allow').action();
	expect((await done).uuid).toBe('model');
	return stack();
}

describe('whose step is it', () => {
	beforeEach(() => undoStack.set([]));
	it('an edit while the program runs', async () => expect(await build({ run: 'h' })).toEqual(['h*', '[model]']));
	it('an edit while the call waits for the answer', async () => expect(await build({ wait: 'h' })).toEqual(['h*', '[model]']));
	it('edits in both', async () => expect(await build({ wait: 'h1', run: 'h2' })).toEqual(['h1*', 'h2*', '[model]']));
	it('a hand-over run that already holds steps stays one step', async () => expect(await build({ held: ['a'], run: 'h' })).toEqual(['[a,h,model]']));
});
