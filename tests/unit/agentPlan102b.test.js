// @ts-nocheck
// 102b-agent-plan: the plan as data and one sentence, the turn, and the person's press for clear / big deletes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable } from 'svelte/store';

/** the cards shown, newest last: {id, text, buttons} */
const cards = [];
vi.mock('../../src/stores/appStore.js', () => ({
	showAskToast: (id, text, buttons) => cards.push({ id, text, buttons }),
	withdrawAskToast: () => {}
}));
const group = { children: /** @type {any[]} */ ([]) };
vi.mock('../../src/stores/sceneStore', () => ({ objectsGroup: writable(group) }));
const saved = [];
const restored = [];
vi.mock('$lib/agentLogRecorder.js', () => ({
	recordingThisCall: () => true,
	saveCheckpoint: async (name, owner) => saved.push([name, owner]),
	restoreCheckpoint: async (name, owner) => (restored.push([name, owner]), { restored: name, undone: [{ tool: 'create_objects', text: 'added 3 boxes' }], count: 1 })
}));

let agentPage = false;
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage }));
const host = writable(/** @type {string | null} */ (null));
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: host }));
const relayed = [];
vi.mock('../../src/lib/agent/confirmGate.js', () => ({
	gateScenewide: async (tool, args, change) => (relayed.push({ tool, summary: change.summary, apply: change.apply }), { needsConfirm: true, confirmId: 'c-relay' })
}));

const core = await import('../../src/lib/agent/planCore.js');
const turn = await import('../../src/lib/ai/planTurn.js');
const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');

const press = (label) => cards[cards.length - 1].buttons.find((b) => b.label === label).action();
const A = { by: 'Claude', owner: 'connector:a' };
const B = { by: 'Claude', owner: 'connector:b' };
const ids = (n) => Array.from({ length: n }, (_, i) => 'u' + i);

beforeEach(() => {
	cards.length = saved.length = restored.length = relayed.length = 0;
	agentPage = false;
	host.set(null);
	group.children = [];
	turn.planTurnResetForTest();
});

describe('planCore', () => {
	it('cleans a plan and says it as ONE sentence (counts, names, shots)', () => {
		const p = core.normalizePlan({ request: 'a small house', add: ['Roof', 'Door', 'Window'], change: ['Wall'], delete: ['Old shed'], shots: 2 });
		expect('error' in p).toBe(false);
		const s = core.planSentence(/** @type {any} */ (p), 'Claude');
		expect(s).toBe('Claude plans, for "a small house", to add 3 objects (Roof, Door, Window), change 1 object (Wall), delete 1 object (Old shed) and take 2 screenshots.');
		expect(s.split(/[.!?]\s/).length).toBe(1);
	});
	it('refuses an empty plan and one with no request', () => {
		expect(core.normalizePlan({ request: 'x' })).toHaveProperty('error');
		expect(core.normalizePlan({ add: ['A'] })).toHaveProperty('error');
		expect(core.normalizePlan(null)).toHaveProperty('error');
	});
	it('a long name list keeps 12 names and says how many more', () => {
		const p = /** @type {any} */ (core.normalizePlan({ request: 'trees', add: ids(20) }));
		expect(core.planSentence(p)).toContain('and 8 more');
	});
	it('names the turn "Before: <request>" in at most 40 characters', () => {
		expect(core.turnName(/** @type {any} */ ({ request: 'a roof' }))).toBe('Before: a roof');
		expect(core.turnName(/** @type {any} */ ({ request: 'x'.repeat(80) })).length).toBe(40);
	});
	it('N: a delete of more than PLAN_DELETE_N objects, and a clear of a scene with anything in it, need the press', () => {
		expect(core.PLAN_DELETE_N).toBe(10);
		expect(core.pressNeeded('delete_objects', { uuids: ids(10) }, 0)).toBe(0);
		expect(core.pressNeeded('delete_objects', { uuids: ids(11) }, 0)).toBe(11);
		// joints / notes / layers are not objects
		expect(core.pressNeeded('delete_objects', { uuids: [...ids(10), 'joint:j', 'note:n', 'layer:l'] }, 0)).toBe(0);
		expect(core.pressNeeded('clear_scene', { confirm: true }, 0)).toBe(0);
		expect(core.pressNeeded('clear_scene', { confirm: true }, 3)).toBe(3);
		expect(core.pressNeeded('create_objects', {}, 99)).toBe(0);
	});
});

describe('the plan card and the turn', () => {
	it('shows the plan in the tab; OK opens the turn and its checkpoint; plain undo_last takes the turn back', async () => {
		const plan = { request: 'a roof', add: ['Roof'] };
		const r = await turn.planTool({ plan }, A);
		expect(r.needsConfirm).toBe(true);
		expect(r.say).toBe('Claude plans, for "a roof", to add 1 object (Roof).');
		expect(cards[0].text).toBe(r.say);
		expect(cards[0].buttons.map((b) => b.label)).toEqual(['OK', 'Change', 'No']);
		expect(turn.isPlanCall({ confirmId: r.confirmId })).toBe(true);
		press('OK');
		const ok = await turn.planTool({ plan, confirmId: r.confirmId, wait: 1 }, A);
		expect(ok).toMatchObject({ ok: true, turn: 'Before: a roof', answer: 'OK' });
		expect(saved).toEqual([['Before: a roof', 'connector:a']]);
		expect(turn.openTurnName(A.owner)).toBe('Before: a roof');
		// another caller has no turn: its undo_last is the old one
		expect(await turn.undoTurn(B)).toBeNull();
		const back = await turn.undoTurn(A);
		expect(back).toMatchObject({ restored: 'Before: a roof', turn: 'Before: a roof' });
		expect(restored).toEqual([['Before: a roof', 'connector:a']]);
		expect(turn.openTurnName(A.owner)).toBe('');
	});
	it('Change and No change nothing and open no turn', async () => {
		const plan = { request: 'paint it', change: ['Wall'] };
		const r1 = await turn.planTool({ plan }, A);
		press('Change');
		expect(await turn.planTool({ plan, confirmId: r1.confirmId }, A)).toMatchObject({ change: true });
		const r2 = await turn.planTool({ plan: { ...plan, request: 'paint it red' } }, A);
		press('No');
		expect(await turn.planTool({ plan, confirmId: r2.confirmId }, A)).toMatchObject({ cancelled: true });
		expect(saved).toEqual([]);
		expect(turn.openTurnName(A.owner)).toBe('');
	});
	it('the agent log has a line for the plan, the answer and the turn taken back', () => {
		expect(summarizeToolCall('undo_last', { plan: {} }, { needsConfirm: true, plan: 'Claude plans, for "x", to add 1 object (A).' })).toBe('proposed a plan: Claude plans, for "x", to add 1 object (A).');
		expect(summarizeToolCall('undo_last', { confirmId: 'p1' }, { ok: true, status: 'ok', turn: 'Before: x', answer: 'OK' })).toBe('the person said OK to the plan (Before: x)');
		expect(summarizeToolCall('undo_last', { plan: {}, confirmId: 'p1' }, { cancelled: true, status: 'cancelled', answer: 'No' })).toBe('the person said no to the plan');
		expect(summarizeToolCall('undo_last', {}, { restored: 'Before: x', turn: 'Before: x', undone: [{}, {}] })).toBe('took back the whole turn “Before: x” (2 calls)');
	});
});

describe('the press for clear and big deletes (roadmap 110 tier)', () => {
	it('a small delete and an empty clear run at once', async () => {
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, A, async () => ({}))).toBeNull();
		expect(await turn.pressGate('clear_scene', { confirm: true }, A, async () => ({}))).toBeNull();
		expect(cards.length).toBe(0);
	});
	it("the AI's own confirm: true does not clear: a card asks, and only the press runs it", async () => {
		group.children = ids(3).map((uuid) => ({ uuid }));
		let ran = 0;
		const run = async () => ({ cleared: ++ran && 3 });
		const r = await turn.pressGate('clear_scene', { confirm: true }, A, run);
		expect(r.needsConfirm).toBe(true);
		expect(ran).toBe(0);
		expect(cards[0].text).toBe('Claude wants to clear the scene (3 objects). Only you can allow a delete this big.');
		// the AI answering its own question is not a press: pending until the person presses
		expect((await turn.pressGate('clear_scene', { confirm: true, confirmId: r.confirmId }, A, run)).needsConfirm).toBe(true);
		press('Clear');
		expect(await turn.pressGate('clear_scene', { confirm: true, confirmId: r.confirmId }, A, run)).toMatchObject({ cleared: 3 });
		expect(ran).toBe(1);
	});
	it('Cancel deletes nothing', async () => {
		let ran = 0;
		const r = await turn.pressGate('delete_objects', { uuids: ids(11) }, A, async () => ++ran);
		press('Cancel');
		expect(await turn.pressGate('delete_objects', { uuids: ids(11), confirmId: r.confirmId }, A, async () => ++ran)).toMatchObject({ cancelled: true });
		expect(ran).toBe(0);
	});
	it("an OK'd plan is the press: it covers the deletes it listed, and only its own caller's", async () => {
		const plan = { request: 'clear out', delete: ids(14) };
		const r = await turn.planTool({ plan }, A);
		press('OK');
		await turn.planTool({ plan, confirmId: r.confirmId }, A);
		expect(await turn.pressGate('delete_objects', { uuids: ids(12) }, A, async () => ({}))).toBeNull();
		// 2 left in the plan: a further 11 asks again
		expect((await turn.pressGate('delete_objects', { uuids: ids(11) }, A, async () => ({}))).needsConfirm).toBe(true);
		// another app's call is not covered by A's plan
		expect((await turn.pressGate('delete_objects', { uuids: ids(12) }, B, async () => ({}))).needsConfirm).toBe(true);
	});
	it('a plan covers clear only when it says clear: true', async () => {
		group.children = ids(4).map((uuid) => ({ uuid }));
		const p1 = { request: 'tidy', delete: ids(2) };
		const r1 = await turn.planTool({ plan: p1 }, A);
		press('OK');
		await turn.planTool({ plan: p1, confirmId: r1.confirmId }, A);
		expect((await turn.pressGate('clear_scene', {}, A, async () => ({}))).needsConfirm).toBe(true);
		const p2 = { request: 'start over', clear: true };
		const r2 = await turn.planTool({ plan: p2 }, A);
		press('OK');
		await turn.planTool({ plan: p2, confirmId: r2.confirmId }, A);
		expect(await turn.pressGate('clear_scene', {}, A, async () => ({}))).toBeNull();
	});
});

describe('an agent page: the person is the host', () => {
	it("relays the plan to the host's card (the confirm gate, Allow / Deny), not a card nobody sees", async () => {
		agentPage = true;
		host.set('host-peer');
		const r = await turn.planTool({ plan: { request: 'a roof', add: ['Roof'] } }, A);
		expect(r).toMatchObject({ needsConfirm: true, confirmId: 'c-relay' });
		expect(cards.length).toBe(0);
		expect(relayed[0]).toMatchObject({ tool: 'undo_last', summary: 'do this for "a roof": add 1 object (Roof).' });
		expect(turn.isPlanCall({ confirmId: 'c-relay' })).toBe(true);
		// the host's Allow runs the OK: the turn opens
		await relayed[0].apply();
		expect(turn.openTurnName(A.owner)).toBe('Before: a roof');
	});
	it('with no host nobody can press: refused, nothing runs', async () => {
		agentPage = true;
		group.children = ids(2).map((uuid) => ({ uuid }));
		let ran = 0;
		expect(await turn.pressGate('clear_scene', {}, A, async () => ++ran)).toHaveProperty('error');
		expect(ran).toBe(0);
	});
});
