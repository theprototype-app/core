// @ts-nocheck
// 102b-agent-plan: the plan as data and one sentence, the turn, and the person's press for what an agent removes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable } from 'svelte/store';

/** the cards shown, newest last: {id, text, buttons} */
const cards = [];
vi.mock('../../src/stores/appStore.js', () => ({
	showAskToast: (id, text, buttons) => cards.push({ id, text, buttons }),
	withdrawAskToast: () => {}
}));
/** a scene of plain nodes: {uuid, name, isMesh | isGroup, visible, scale, position, children, parent} */
const group = {
	children: /** @type {any[]} */ ([]),
	getObjectByProperty(key, value) {
		const find = (list) => {
			for (const o of list) {
				if (o[key] === value) return o;
				const inner = find(o.children ?? []);
				if (inner) return inner;
			}
			return null;
		};
		return find(this.children);
	}
};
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
	gateScenewide: async (tool, args, change, caller, only) => (relayed.push({ tool, summary: change.summary, apply: change.apply, only }), { needsConfirm: true, confirmId: 'c-relay' })
}));

const core = await import('../../src/lib/agent/planCore.js');
const turn = await import('../../src/lib/ai/planTurn.js');
const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');
const { confirmTargets, cleanSummary } = await import('../../src/lib/agent/confirmCore.js');

const press = (label) => cards[cards.length - 1].buttons.find((b) => b.label === label).action();
const A = { by: 'Claude', owner: 'connector:a' };
const B = { by: 'Claude', owner: 'connector:b' };
const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => 'u' + (from + i));
const mesh = (uuid, name = uuid) => ({ uuid, name, isMesh: true, visible: true, scale: { x: 1, y: 1, z: 1 }, position: { x: 0, y: 0, z: 0 }, children: [], parent: null });
/** put n meshes u0.. in the scene */
const fill = (n) => (group.children = ids(n).map((u) => mesh(u, 'Tree ' + u.slice(1))));
/** a group node holding the given nodes */
const box = (uuid, kids) => {
	const g = { ...mesh(uuid, 'Group'), isMesh: false, isGroup: true, children: kids };
	for (const k of kids) k.parent = g;
	return g;
};
const run = async () => ({});
const okPlan = async (plan, who = A) => {
	const r = await turn.planTool({ plan }, who);
	press('OK');
	return turn.planTool({ plan, confirmId: r.confirmId }, who);
};

beforeEach(() => {
	cards.length = saved.length = restored.length = relayed.length = 0;
	agentPage = false;
	host.set(null);
	group.children = [];
	turn.planTurnResetForTest();
	vi.useRealTimers();
});

describe('planCore', () => {
	const scene = { lookup: (u) => (/^u\d+$/.test(u) ? { name: 'Tree ' + u.slice(1), count: 1 } : u === 'g' ? { name: 'Forest', count: 21 } : null), objects: 40 };
	it('says a plan as ONE sentence: what goes first (the scene\'s names and counts), the request last', () => {
		const plan = core.normalizePlan({ request: '  a small   house ', add: ['Roof', 'Door', 'Window'], change: 2, delete: ['u1'], hide: ['g'], shots: 1 }, scene);
		expect(plan).toMatchObject({ request: 'a small house', add: { count: 3 }, change: { count: 2, names: [] }, delete: { count: 1, names: ['Tree 1'], uuids: ['u1'] }, hide: { count: 21, names: ['Forest'] }, shots: 1 });
		expect(core.planSentence(plan, 'Claude')).toBe('Claude plans to delete 1 object (Tree 1), hide 21 objects (Forest and 20 more), add 3 objects (Roof, Door, Window), change 2 objects and take 1 screenshot, for "a small house".');
	});
	it('refuses an empty plan and one with no request', () => {
		expect(core.normalizePlan({ request: 'x' })).toHaveProperty('error');
		expect(core.normalizePlan({ add: ['A'] })).toHaveProperty('error');
		expect(core.normalizePlan('add a roof')).toHaveProperty('error');
	});
	it('item 3: what a plan deletes or hides is uuids of the scene; names, a count or an unknown uuid are refused', () => {
		expect(core.normalizePlan({ request: 'x', delete: 12 }, scene).error).toMatch(/uuids/);
		expect(core.normalizePlan({ request: 'x', delete: { count: 2, names: ['one old box'] } }, scene).error).toMatch(/uuids/);
		expect(core.normalizePlan({ request: 'x', delete: ['one old box'] }, scene).error).toMatch(/no object "one old box"/);
		expect(core.normalizePlan({ request: 'x', hide: ['nope'] }, scene).error).toMatch(/no object/);
		// the count is the scene's: a group of 20 is 21, whatever the agent calls it
		expect(core.normalizePlan({ request: 'x', delete: ['g', 'g'] }, scene).delete).toMatchObject({ count: 21, uuids: ['g'] });
	});
	it('a long name list keeps 12 names and says how many more', () => {
		const plan = core.normalizePlan({ request: 'trees', add: Array.from({ length: 30 }, (_, i) => 'Tree ' + i) });
		expect(core.planSentence(plan)).toContain('add 30 objects (Tree 0, Tree 1, Tree 2, Tree 3, Tree 4, Tree 5, Tree 6, Tree 7, Tree 8, Tree 9, Tree 10, Tree 11 and 18 more)');
	});
	it('names the turn "Before: <request>" in at most 40 characters', () => {
		expect(core.turnName({ request: 'a roof' })).toBe('Before: a roof');
		expect(core.turnName({ request: 'x'.repeat(100) }).length).toBe(40);
	});
	it('item 2: on a card cut at 160 characters every count of what goes still shows, whatever the request and names', () => {
		const long = { lookup: (u) => ({ name: 'A very long object name number ' + u, count: 1 }), objects: 40 };
		const plan = core.normalizePlan({ request: 'r'.repeat(120), add: Array.from({ length: 12 }, (_, i) => 'Added thing with a long name ' + i), delete: ids(30), hide: ids(5, 100), clear: true }, long);
		const card = cleanSummary(core.planSummary(plan));
		expect(card.length).toBe(160);
		expect(card.startsWith('clear the whole scene (40 objects), delete 30 objects and hide 5 objects (')).toBe(true);
		// a plan that removes nothing reads as before, request last
		expect(core.planSummary(core.normalizePlan({ request: 'a roof', add: ['Roof'] }))).toBe('add 1 object (Roof), for "a roof"');
	});
	it('item 1: an object counts with everything inside it', () => {
		expect(core.treeCount(mesh('a'))).toBe(1);
		expect(core.treeCount(box('g', ids(20).map((u) => mesh(u))))).toBe(21);
		expect(core.treeCount(box('g', [box('h', [mesh('a'), mesh('b')])]))).toBe(4);
		// the pieces of one imported mesh, and bones, are not objects
		expect(core.treeCount({ children: [{ isMesh: true, userData: { gltfPrimitive: true } }, { isBone: true, children: [] }] })).toBe(1);
	});
	it('item 1: hidden, shrunk to nothing and moved far away are out of view; an ordinary edit is not', () => {
		const now = { visible: true, scale: [1, 1, 1], position: [0, 0, 0] };
		expect(core.outOfSight({ visible: false }, now)).toBe('hidden');
		expect(core.outOfSight({ scale: [0, 0, 0] }, now)).toBe('shrunk');
		expect(core.outOfSight({ scale: [1, 0.0001, 1] }, now)).toBe('shrunk');
		expect(core.outOfSight({ resize: 0.0001 }, now)).toBe('shrunk');
		expect(core.outOfSight({ resize: 0.01 }, { ...now, scale: [0.05, 0.05, 0.05] })).toBe('shrunk');
		expect(core.outOfSight({ position: [0, -5000, 0] }, now)).toBe('moved');
		expect(core.outOfSight({ move: [900, 0, 0] }, now)).toBe('moved');
		expect(core.outOfSight({ position: [3, 0, 2], scale: [2, 2, 2], visible: true, color: '#ff0000' }, now)).toBe('');
		expect(core.outOfSight({ position: [1000, 0, 0] }, { ...now, position: [990, 0, 0] })).toBe('');
		// what is already out of view does not go a second time
		expect(core.outOfSight({ visible: false, scale: [0, 0, 0] }, { ...now, visible: false })).toBe('');
	});
	it('item 1: the press is needed past PLAN_DELETE_N in all, and always for a clear', () => {
		expect(core.PLAN_DELETE_N).toBe(10);
		expect(core.pressNeeded('delete_objects', 10, 0)).toBe(false);
		expect(core.pressNeeded('delete_objects', 11, 0)).toBe(true);
		expect(core.pressNeeded('delete_objects', 1, 10)).toBe(true);
		expect(core.pressNeeded('update_objects', 3, 8)).toBe(true);
		expect(core.pressNeeded('clear_scene', 1, 0)).toBe(true);
		expect(core.pressNeeded('clear_scene', 0, 0)).toBe(false);
		expect(core.deleteUuids({ uuids: ['a', 'a', 'joint:j1', 'note:n1', 'layer:Walls', 7] })).toEqual(['a']);
	});
	it('67 S3: a scene panel press by the AI spends the same own-word budget, per caller', () => {
		expect(turn.spendPanelRemoval('app-a', 6)).toBe(true);
		expect(turn.spendPanelRemoval('app-a', 5)).toBe(false); // 6 + 5 > 10: the person presses it
		expect(turn.spendPanelRemoval('app-a', 4)).toBe(true);
		expect(turn.spendPanelRemoval('app-a', 1)).toBe(false);
		expect(turn.spendPanelRemoval('app-b', 10)).toBe(true); // another caller has its own count
		expect(turn.spendPanelRemoval('app-a', 0)).toBe(true);
	});
});

describe('the plan card and the turn', () => {
	it('shows the plan in the tab; OK opens the turn and its checkpoint', async () => {
		const plan = { request: 'a roof', add: ['Roof'] };
		const r = await turn.planTool({ plan }, A);
		expect(r.needsConfirm).toBe(true);
		expect(r.say).toBe('Claude plans to add 1 object (Roof), for "a roof".');
		expect(cards[0].text).toBe(r.say);
		expect(cards[0].buttons.map((b) => b.label)).toEqual(['OK', 'Change', 'No']);
		expect(turn.isPlanCall({ confirmId: r.confirmId })).toBe(true);
		press('OK');
		const ok = await turn.planTool({ plan, confirmId: r.confirmId, wait: 1 }, A);
		expect(ok).toMatchObject({ ok: true, turn: 'Before: a roof', answer: 'OK' });
		expect(saved).toEqual([['Before: a roof', 'connector:a']]);
		expect(turn.openTurnName(A.owner)).toBe('Before: a roof');
	});
	it('item 5: plain history takes the turn back through the checkpoint restore (the host question), never around it', async () => {
		await okPlan({ request: 'a roof', add: ['Roof'] });
		const asked = [];
		// another caller has no turn: its history is the old one
		expect(await turn.undoTurn({}, B, async (a) => asked.push(a))).toBeNull();
		// other people are here: the restore asks the host, so nothing is taken back and the turn stays open
		const wait = await turn.undoTurn({}, A, async (a) => (asked.push(a), { needsConfirm: true, confirmId: 'c1' }));
		expect(wait).toMatchObject({ needsConfirm: true, confirmId: 'c1', turn: 'Before: a roof' });
		expect(restored).toEqual([]);
		expect(turn.openTurnName(A.owner)).toBe('Before: a roof');
		// the host allowed: the answer is read with the confirmId, and the turn is over
		const back = await turn.undoTurn({ confirmId: 'c1', wait: 5 }, A, async (a) => (asked.push(a), { restored: a.restore, undone: [{}] }));
		expect(back).toMatchObject({ restored: 'Before: a roof', turn: 'Before: a roof' });
		expect(asked).toEqual([{ restore: 'Before: a roof' }, { restore: 'Before: a roof', confirmId: 'c1', wait: 5 }]);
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
	it('item 3: the card names what goes in the scene\'s words, and a plan naming an object that is not there is refused', async () => {
		fill(3);
		group.children[1].name = 'The whole village';
		const r = await turn.planTool({ plan: { request: 'remove one old box', delete: ['u1'] } }, A);
		expect(cards[0].text).toBe('Claude plans to delete 1 object (The whole village), for "remove one old box".');
		expect(r.say).toBe(cards[0].text);
		expect(await turn.planTool({ plan: { request: 'x', delete: ['gone'] } }, A)).toHaveProperty('error');
		expect(cards.length).toBe(1);
	});
	it('the agent log has a line for the plan, the answer and the turn taken back', () => {
		expect(summarizeToolCall('history', { action: 'plan', plan: {} }, { needsConfirm: true, plan: 'Claude plans to add 1 object (A), for "x".' })).toBe('proposed a plan: Claude plans to add 1 object (A), for "x".');
		expect(summarizeToolCall('history', { action: 'undo', confirmId: 'p1' }, { ok: true, status: 'ok', turn: 'Before: x', answer: 'OK' })).toBe('the person said OK to the plan (Before: x)');
		expect(summarizeToolCall('history', { action: 'plan', plan: {}, confirmId: 'p1' }, { cancelled: true, status: 'cancelled', answer: 'No' })).toBe('the person said no to the plan');
		expect(summarizeToolCall('history', { action: 'undo' }, { restored: 'Before: x', turn: 'Before: x', undone: [{}, {}] })).toBe('took back the whole turn “Before: x” (2 calls)');
	});
});

describe('the press for what an agent removes (roadmap 110 tier)', () => {
	it('a small delete and an empty clear run at once', async () => {
		fill(10);
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, A, run)).toBeNull();
		group.children = [];
		expect(await turn.pressGate('clear_scene', { confirm: true }, A, run)).toBeNull();
		expect(cards.length).toBe(0);
	});
	it('item 1: the count adds up over calls: two deletes of 10 are 20, and the second asks', async () => {
		fill(30);
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, A, run)).toBeNull();
		let ran = 0;
		const r = await turn.pressGate('delete_objects', { uuids: ids(10, 10) }, A, async () => ({ deleted: ++ran && 10 }));
		expect(r.needsConfirm).toBe(true);
		expect(ran).toBe(0);
		expect(cards[0].text).toBe('Claude wants to delete 10 objects (Tree 10, Tree 11, Tree 12, Tree 13, Tree 14, Tree 15, Tree 16, Tree 17, Tree 18, Tree 19). It has already removed 10. Only you can allow this.');
		expect(cards[0].buttons.map((b) => b.label)).toEqual(['Delete', 'Cancel']);
		// one by one is no way round it either
		expect((await turn.pressGate('delete_objects', { uuids: ['u25'] }, A, run)).needsConfirm).toBe(true);
		// another app's count is its own
		expect(await turn.pressGate('delete_objects', { uuids: ids(10, 10) }, B, run)).toBeNull();
		// the person presses: that call runs, and the count starts again
		cards.length = 1;
		press('Delete');
		expect(await turn.pressGate('delete_objects', { uuids: ids(10, 10), confirmId: r.confirmId }, A, run)).toMatchObject({ deleted: 10 });
		expect(ran).toBe(1);
		expect(await turn.pressGate('delete_objects', { uuids: ['u26'] }, A, run)).toBeNull();
	});
	it('item 1: group them, then delete the group: the group counts with all inside it', async () => {
		group.children = [box('g', ids(20).map((u) => mesh(u))), mesh('other')];
		const r = await turn.pressGate('delete_objects', { uuids: ['g'] }, A, run);
		expect(r.needsConfirm).toBe(true);
		expect(cards[0].text).toBe('Claude wants to delete 21 objects (Group and 20 more). Only you can allow this.');
		// a member listed beside its group is counted once
		turn.planTurnResetForTest();
		group.children = [box('g', ids(9).map((u) => mesh(u)))];
		expect(await turn.pressGate('delete_objects', { uuids: ['g', 'u0', 'u1'] }, A, run)).toBeNull();
	});
	it('item 1: hiding, shrinking to nothing or moving away many objects asks like a delete, and shares its count', async () => {
		fill(30);
		const hide = (list) => ({ updates: list.map((uuid) => ({ uuid, visible: false })) });
		// an ordinary edit of many objects is free
		expect(await turn.pressGate('update_objects', { updates: ids(30).map((uuid) => ({ uuid, color: '#ff0000', position: [1, 0, 1] })) }, A, run)).toBeNull();
		const r = await turn.pressGate('update_objects', hide(ids(11)), A, run);
		expect(r.needsConfirm).toBe(true);
		expect(cards[0].text).toMatch(/^Claude wants to hide 11 objects \(Tree 0, .* Tree 10\)\. Only you can allow this\.$/);
		expect(cards[0].buttons.map((b) => b.label)).toEqual(['Hide', 'Cancel']);
		expect((await turn.pressGate('update_objects', { updates: ids(11).map((uuid) => ({ uuid, scale: [0, 0, 0] })) }, A, run)).needsConfirm).toBe(true);
		expect(cards[1].text).toMatch(/^Claude wants to hide 11 objects \(.*\): moved far away or shrunk to nothing\. Only you can allow this\.$/);
		expect((await turn.pressGate('update_objects', { updates: ids(11).map((uuid) => ({ uuid, move: [0, -900, 0] })) }, A, run)).needsConfirm).toBe(true);
		// 6 hidden + 5 deleted = 11: the delete asks
		expect(await turn.pressGate('update_objects', hide(ids(6)), A, run)).toBeNull();
		expect((await turn.pressGate('delete_objects', { uuids: ids(5, 20) }, A, run)).needsConfirm).toBe(true);
		// a "scene" row's own question is not this gate's: the tool reads it
		expect(await turn.pressGate('update_objects', { updates: [{ uuid: 'scene' }], confirmId: 'c-scene' }, A, run)).toBeNull();
	});
	it("the AI's own confirm: true does not clear: a card asks, and only the press runs it", async () => {
		fill(3);
		let ran = 0;
		const clear = async () => ({ cleared: ++ran && 3 });
		const r = await turn.pressGate('clear_scene', { confirm: true }, A, clear);
		expect(r.needsConfirm).toBe(true);
		expect(ran).toBe(0);
		expect(cards[0].text).toBe('Claude wants to clear the scene (3 objects). Only you can allow this.');
		// the AI answering its own question is not a press: pending until the person presses
		expect((await turn.pressGate('clear_scene', { confirm: true, confirmId: r.confirmId }, A, clear)).needsConfirm).toBe(true);
		// a confirmId nobody gave is no press
		expect(await turn.pressGate('clear_scene', { confirmId: 'p-made-up' }, A, clear)).toHaveProperty('error');
		press('Clear');
		expect(await turn.pressGate('clear_scene', { confirm: true, confirmId: r.confirmId }, A, clear)).toMatchObject({ cleared: 3 });
		expect(ran).toBe(1);
	});
	it('Cancel deletes nothing', async () => {
		fill(11);
		let ran = 0;
		const r = await turn.pressGate('delete_objects', { uuids: ids(11) }, A, async () => ++ran);
		press('Cancel');
		expect(await turn.pressGate('delete_objects', { uuids: ids(11), confirmId: r.confirmId }, A, async () => ++ran)).toMatchObject({ cancelled: true });
		expect(ran).toBe(0);
	});
	it("the person's own assistant (person: true) is asked like any app: a card, no run before the press, its own count", async () => {
		const me = { person: true };
		fill(12);
		let ran = 0;
		const go = async () => ({ deleted: ++ran && 12 });
		// within its own word: runs, and counts for it alone (not for a connector app)
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, me, run)).toBeNull();
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, A, run)).toBeNull();
		const r = await turn.pressGate('delete_objects', { uuids: ids(12) }, me, go);
		expect(r.needsConfirm).toBe(true);
		expect(ran).toBe(0);
		expect(cards[0].text).toMatch(/^The assistant wants to delete 12 objects \(Tree 0, .*\)\. It has already removed 10\. Only you can allow this\.$/);
		// its own "yes" is no press
		expect((await turn.pressGate('delete_objects', { uuids: ids(12), confirmId: r.confirmId }, me, go)).needsConfirm).toBe(true);
		expect(ran).toBe(0);
		const c = await turn.pressGate('clear_scene', { confirm: true }, me, go);
		expect(c.needsConfirm).toBe(true);
		expect(cards[1].text).toMatch(/^The assistant wants to clear the scene \(12 objects\)/);
		expect(ran).toBe(0);
		cards[0].buttons.find((b) => b.label === 'Delete').action();
		expect(await turn.pressGate('delete_objects', { uuids: ids(12), confirmId: r.confirmId }, me, go)).toMatchObject({ deleted: 12 });
		expect(ran).toBe(1);
	});
	it("item 3: an OK'd plan is the press for the objects it LISTS, not for as many others, and only its own caller's", async () => {
		fill(40);
		await okPlan({ request: 'clear out', delete: ids(14) });
		// 14 others: the plan's count is not a budget
		expect((await turn.pressGate('delete_objects', { uuids: ids(14, 20) }, A, run)).needsConfirm).toBe(true);
		// another app's call is not covered by A's plan
		expect((await turn.pressGate('delete_objects', { uuids: ids(14) }, B, run)).needsConfirm).toBe(true);
		expect(await turn.pressGate('delete_objects', { uuids: ids(14) }, A, run)).toBeNull();
		// a listed object to delete may be hidden instead; a plan to hide does not delete
		turn.planTurnResetForTest();
		await okPlan({ request: 'tuck away', hide: ids(12), delete: ids(12, 20) });
		expect(await turn.pressGate('update_objects', { updates: ids(12, 20).map((uuid) => ({ uuid, visible: false })) }, A, run)).toBeNull();
		expect((await turn.pressGate('delete_objects', { uuids: ids(12) }, A, run)).needsConfirm).toBe(true);
	});
	it("item 4: an OK'd plan covers each listed object once, a clear once, and for 10 minutes", async () => {
		fill(40);
		await okPlan({ request: 'clear out', delete: ids(12) });
		expect(await turn.pressGate('delete_objects', { uuids: ids(12) }, A, run)).toBeNull();
		// the same uuids again (made again, say): the plan is used up
		expect((await turn.pressGate('delete_objects', { uuids: ids(12) }, A, run)).needsConfirm).toBe(true);
		turn.planTurnResetForTest();
		await okPlan({ request: 'start over', clear: true });
		expect(await turn.pressGate('clear_scene', {}, A, run)).toBeNull();
		expect((await turn.pressGate('clear_scene', {}, A, run)).needsConfirm).toBe(true);
		// an old OK lends nothing: the turn can still be taken back, its press is over
		turn.planTurnResetForTest();
		vi.useFakeTimers();
		await okPlan({ request: 'later', delete: ids(12), clear: true });
		vi.advanceTimersByTime(core.PLAN_COVER_MS + 1000);
		expect(turn.openTurnName(A.owner)).toBe('Before: later');
		expect((await turn.pressGate('delete_objects', { uuids: ids(12) }, A, run)).needsConfirm).toBe(true);
		expect((await turn.pressGate('clear_scene', {}, A, run)).needsConfirm).toBe(true);
	});
	it('a plan covers clear only when it says clear: true', async () => {
		fill(4);
		await okPlan({ request: 'tidy', delete: ids(2) });
		expect((await turn.pressGate('clear_scene', {}, A, run)).needsConfirm).toBe(true);
		await okPlan({ request: 'start over', clear: true });
		expect(cards[cards.length - 1].text).toBe('Claude plans to clear the whole scene (4 objects), for "start over".');
		expect(await turn.pressGate('clear_scene', {}, A, run)).toBeNull();
	});
	it('item 7: the tool words say who is asked on an agent page too, and promise no press "in the tab" there', () => {
		expect(turn.PLAN_RULE_WORDS).toMatch(/in all/);
		expect(turn.PLAN_RULE_WORDS).toMatch(/on an agent page, the host/);
		expect(turn.PRESS_WORDS).toMatch(/on an agent page, the host/);
		expect(turn.PLAN_RULE_WORDS + turn.PRESS_WORDS).not.toMatch(/presses? (Delete|Clear) in the tab/);
	});
});

describe('the re-read of the press (no way round it)', () => {
	const hide = (list) => ({ updates: list.map((uuid) => ({ uuid, visible: false })) });
	it('an unknown confirmId on update_objects does not skip the press', async () => {
		fill(30);
		const r = await turn.pressGate('update_objects', { ...hide(ids(11)), confirmId: 'c-not-ours' }, A, run);
		expect(r.needsConfirm).toBe(true);
		expect(cards[0].text).toMatch(/^Claude wants to hide 11 objects /);
		// within its own word the call goes on, and is counted
		turn.planTurnResetForTest();
		expect(await turn.pressGate('update_objects', { ...hide(ids(4)), confirmId: 'c-scene' }, A, run)).toBeNull();
		expect(turn.planTurnDebug().gone['connector:a']).toBe(4);
		// the other two tools have one question only: an unknown confirmId is an error, as before
		expect((await turn.pressGate('delete_objects', { uuids: ['u0'], confirmId: 'c-not-ours' }, A, run)).error).toMatch(/no question/);
	});
	it('hiding by the Inspector path (set object.visible) and numbers written as strings count the same', () => {
		const now = { visible: true, scale: [1, 1, 1], position: [0, 0, 0] };
		expect(core.outOfSight({ set: { 'object.visible': false } }, now)).toBe('hidden');
		expect(core.outOfSight({ set: { object: { visible: false } } }, now)).toBe('hidden');
		expect(core.outOfSight({ set: { 'object.visible': true, 'light.angle': 30 } }, now)).toBe('');
		expect(core.outOfSight({ position: ['100000', 0, 0] }, now)).toBe('moved');
		expect(core.outOfSight({ move: [0, '-900', 0] }, now)).toBe('moved');
		expect(core.outOfSight({ scale: ['0', '0', '0'] }, now)).toBe('shrunk');
		expect(core.outOfSight({ resize: '0' }, now)).toBe('shrunk');
		expect(core.outOfSight({ position: ['1', 0, 0], scale: ['2', 2, 2] }, now)).toBe('');
	});
	it('the gate reads the rows the tool will read (body units already metres), and asks with the call as sent', async () => {
		fill(30);
		const sent = { updates: ids(11).map((uuid) => ({ uuid, position: ['900 reach', 0, 0] })) };
		const seen = { updates: ids(11).map((uuid) => ({ uuid, position: [630, 0, 0] })) };
		expect(await turn.pressGate('update_objects', sent, B, run)).toBeNull(); // unread, it looks like no move at all
		expect((await turn.pressGate('update_objects', sent, A, run, seen)).needsConfirm).toBe(true);
		expect(cards[0].text).toMatch(/^Claude wants to hide 11 objects .*moved far away or shrunk to nothing/);
	});
	it("an OK'd plan does not hand back the ten: what went on the AI's own word still counts", async () => {
		fill(30);
		expect(await turn.pressGate('delete_objects', { uuids: ids(10) }, A, run)).toBeNull();
		expect((await okPlan({ request: 'add a tree', add: 1 })).ok).toBe(true);
		expect((await turn.pressGate('delete_objects', { uuids: ['u10'] }, A, run)).needsConfirm).toBe(true);
	});
	it("an OK'd plan covers a listed object as the person saw it: one that holds more now is asked for", async () => {
		const g = box('g', ids(3).map((u) => mesh(u)));
		group.children = [g, ...ids(20, 100).map((u) => mesh(u))];
		expect((await okPlan({ request: 'drop the small group', delete: ['g'] })).ok).toBe(true);
		expect(cards[0].text).toMatch(/delete 4 objects \(Group and 3 more\)/);
		// the rest of the scene is moved inside the listed group, then the group is deleted
		const rest = group.children.slice(1);
		for (const o of rest) o.parent = g;
		g.children = [...g.children, ...rest];
		group.children = [g];
		const r = await turn.pressGate('delete_objects', { uuids: ['g'] }, A, run);
		expect(r.needsConfirm).toBe(true);
		expect(cards[cards.length - 1].text).toMatch(/^Claude wants to delete 24 objects /);
	});
	it('a card is the press for what it said: if the call would remove more by then, nothing runs', async () => {
		const g = box('g', ids(11).map((u) => mesh(u)));
		group.children = [g, ...ids(20, 100).map((u) => mesh(u))];
		let ran = 0;
		const r = await turn.pressGate('delete_objects', { uuids: ['g'] }, A, async () => ({ deleted: ++ran }));
		expect(cards[0].text).toMatch(/^Claude wants to delete 12 objects /);
		const rest = group.children.slice(1);
		for (const o of rest) o.parent = g;
		g.children = [...g.children, ...rest];
		group.children = [g];
		press('Delete');
		const after = await turn.pressGate('delete_objects', { uuids: ['g'], confirmId: r.confirmId }, A, run);
		expect(after.error).toMatch(/the scene changed while the person was asked \(12 objects then, 32 now\): nothing changed/);
		expect(ran).toBe(0);
		// the count did not start again either
		expect(turn.planTurnDebug().gone['connector:a'] ?? 0).toBe(0);
		expect((await turn.pressGate('delete_objects', { uuids: ['g'] }, A, run)).needsConfirm).toBe(true);
	});
});

describe('an agent page: the person is the host', () => {
	it("relays the plan to the host's card (the confirm gate, Allow / Deny), not a card nobody sees", async () => {
		agentPage = true;
		host.set('host-peer');
		const r = await turn.planTool({ plan: { request: 'a roof', add: ['Roof'] } }, A);
		expect(r).toMatchObject({ needsConfirm: true, confirmId: 'c-relay' });
		expect(cards.length).toBe(0);
		expect(relayed[0]).toMatchObject({ tool: 'history', summary: 'add 1 object (Roof), for "a roof"' });
		expect(turn.isPlanCall({ confirmId: 'c-relay' })).toBe(true);
		// the host's Allow runs the OK: the turn opens
		await relayed[0].apply();
		expect(turn.openTurnName(A.owner)).toBe('Before: a roof');
	});
	it('item 6: the plan and the removal card go to the HOST alone, not to every admin', async () => {
		agentPage = true;
		host.set('host-peer');
		fill(12);
		await turn.planTool({ plan: { request: 'thin out', delete: ids(12) } }, A);
		await turn.pressGate('delete_objects', { uuids: ids(12) }, B, run);
		expect(relayed.map((r) => r.only)).toEqual([{ hostOnly: true }, { hostOnly: true }]);
		expect(relayed[1].summary).toBe('delete 12 objects (Tree 0, Tree 1, Tree 2, Tree 3, Tree 4, Tree 5, Tree 6, Tree 7, Tree 8, Tree 9, Tree 10, Tree 11)');
		const facts = { host: 'h', me: 'agent', open: ['h', 'admin1', 'admin2', 'guest'], roleOf: (id) => (id.startsWith('admin') ? 'admin' : 'editor') };
		expect(confirmTargets({ ...facts, hostOnly: true })).toEqual(['h']);
		// a look change still asks the host and the admins, as before
		expect(confirmTargets(facts)).toEqual(['h', 'admin1', 'admin2']);
		// the host is not connected: nobody else may answer for them
		expect(confirmTargets({ ...facts, open: ['admin1'], hostOnly: true })).toEqual([]);
	});
	// #870 x #866 (decided by claude:2, 7 Dec): #870's Allow once is the press only when the host pressGate asks gave it
	it("#870's card names the size; the host's Allow once is the relayed call's press (#866 does not ask again)", async () => {
		agentPage = true;
		host.set('host-peer');
		fill(12);
		expect(turn.relayRemoveWords('delete_objects', { uuids: ids(12) })).toBe('delete 12 objects');
		expect(turn.relayRemoveWords('clear_scene', {})).toBe('clear the whole scene (12 objects)');
		expect(turn.relayRemoveWords('update_objects', { updates: [] })).toBe('');
		turn.grantRelayPress('clear_scene', {}, 'host-peer');
		expect(await turn.pressGate('clear_scene', {}, undefined, run)).toBe(null);
		expect(relayed.length).toBe(0);
		expect(turn.planTurnDebug().relayGranted).toBe(1);
		// one use: the same call again asks
		expect((await turn.pressGate('clear_scene', {}, undefined, run)).needsConfirm).toBe(true);
	});
	it('the guard: a grant from a peer that is not the host (or a host that changed) leaves the host\'s #866 card', async () => {
		agentPage = true;
		host.set('host-peer');
		fill(12);
		turn.grantRelayPress('clear_scene', {}, 'joiner-peer');
		expect((await turn.pressGate('clear_scene', {}, undefined, run)).needsConfirm).toBe(true);
		expect(relayed[0]).toMatchObject({ tool: 'history', only: { hostOnly: true } });
		turn.grantRelayPress('delete_objects', { uuids: ids(12) }, 'host-peer');
		host.set('new-host');
		expect((await turn.pressGate('delete_objects', { uuids: ids(12) }, undefined, run)).needsConfirm).toBe(true);
		expect(relayed.length).toBe(2);
		expect(turn.planTurnDebug().relayGranted).toBe(0);
	});
	it('a grant covers what its card counted: a call that removes more now asks again', async () => {
		agentPage = true;
		host.set('host-peer');
		fill(12);
		turn.grantRelayPress('clear_scene', {}, 'host-peer');
		fill(20);
		expect((await turn.pressGate('clear_scene', {}, undefined, run)).needsConfirm).toBe(true);
	});
	it('with no host nobody can press: refused, nothing runs', async () => {
		agentPage = true;
		fill(2);
		let ran = 0;
		expect(await turn.pressGate('clear_scene', {}, A, async () => ++ran)).toHaveProperty('error');
		expect(ran).toBe(0);
	});
});
