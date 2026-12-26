// @ts-nocheck
// While an OK'd plan's turn is open, history {undo} with no count takes the whole turn back. A redo is one redo.
import { beforeEach, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
const seen = vi.hoisted(() => ({ calls: [], cards: [] }));
vi.mock('$lib/physics', () => physicsMock());
vi.mock('../../src/lib/physics.js', () => physicsMock());
function physicsMock() {
	return { physicsShapeChanged: () => {}, remoteSimulating: writable(null) };
}
vi.mock('../../src/lib/ai/tools.js', () => ({ setAiToolObserver: () => {} }));
vi.mock('../../src/lib/agent/agentInbox.js', () => ({ agentInbox: () => ({ state: () => ({}) }) }));
vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('$lib/objectActions', () => ({ renameObject: () => {}, moveObjectToGroup: () => {} }));
vi.mock('$lib/agentLogRecorder.js', () => ({
	recordingThisCall: () => true,
	saveCheckpoint: async (name) => ({ name }),
	planRestore: async () => ({ lines: [1, 2], undone: [] }),
	restoreCheckpoint: async () => (seen.calls.push('whole turn back'), { restored: 'x', undone: [] }),
	redoLastCalls: async (count) => (seen.calls.push('redo ' + count), { redone: ['x'] }),
	undoLastCalls: async (count) => (seen.calls.push('undo ' + count), {})
}));
vi.mock('../../src/stores/appStore.js', async (original) => ({ ...(await original()), showAskToast: (_id, _text, buttons) => seen.cards.push(buttons), withdrawAskToast: () => {} }));
const { planTool } = await import('../../src/lib/ai/planTurn.js');
const { assistTool } = await import('../../src/lib/ai/assistTools.js');
const app = { by: 'Claude', owner: 'connector:a' };

beforeEach(async () => {
	const plan = { request: 'a roof', add: ['Roof'] };
	const question = await planTool({ plan }, app);
	seen.cards.at(-1).find((b) => b.label === 'OK').action();
	await planTool({ plan, confirmId: question.confirmId }, app);
	seen.calls.length = 0;
});

it.each([
	[{ action: 'redo' }, 'redo 1'],
	[{ action: 'redo', count: 2 }, 'redo 2'],
	[{ action: 'undo', count: 1 }, 'undo 1'],
	[{ action: 'undo' }, 'whole turn back']
])('%o', async (args, want) => {
	await assistTool('history', args, app);
	expect(seen.calls).toEqual([want]);
});
