// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107b H1 — history and changes: step stamps, the list in words, history preview / history / press (the
// person's own Undo with its own first-use question), changes since, and undo steps for hand edits of the environment
// and scene physics. Real history, real peerFacts, a recording peer; the environment module is a stand-in (it reaches
// the renderer) that keeps the real seam's shape: told BEFORE each local write.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { get, writable } from 'svelte/store';

let observer = null;
vi.mock('$lib/physics', () => ({ physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));
vi.mock('../../src/lib/physics.js', () => ({ physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));
vi.mock('../../src/lib/ai/tools.js', () => ({ setAiToolObserver: (fn) => (observer = fn) }));
vi.mock('../../src/lib/agent/agentInbox.js', () => ({ agentInbox: () => ({ state: () => ({}) }) }));
vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('$lib/objectActions', () => ({ renameObject: () => {}, moveObjectToGroup: () => {} }));
const E = vi.hoisted(() => ({
	watch: null,
	env: null,
	mock: async () => {
		const { writable: w } = await import('svelte/store');
		E.env ??= w({ preset: 'studio', exposure: 1, customPreset: null, lights: [] });
		return {
			environment: E.env,
			commitEnvironment: (s) => {
				E.watch?.();
				E.env.set({ ...s });
			},
			watchEnvironmentWrites: (fn) => (E.watch = fn)
		};
	}
}));
vi.mock('../../src/lib/environment', () => E.mock());
vi.mock('../../src/lib/environment.js', () => E.mock());

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers, userdata } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const words = await import('../../src/lib/historyWords.js');
const { agentLog } = await import('../../src/lib/agentLog.js');
const { notePeerActivity, dropPeerFacts } = await import('../../src/lib/peerFacts.js');
const recorder = await import('../../src/lib/agentLogRecorder.js');
const { assistTool, ASSIST_AI_TOOLS, historyCall } = await import('../../src/lib/ai/assistTools.js');
const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');
const grants = await import('../../src/lib/ai/showGrants.js');
const physics = await import('../../src/lib/scenePhysics.js');
const setup = await import('../../src/lib/ai/sceneSetupHistory.js');
const { createAgentCore } = await import('../../src/lib/agent/agentCore.js');

let sent = [];
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	userdata.set([['ana', 'Ana']]);
	history.undoStack.set([]);
	agentLog.set([]);
	recorder.resetAgentRecorder();
	dropPeerFacts('ana');
	grants.sessionAnswers.clear();
	grants.revokeAllGrants();
});

const box = (name) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	group.add(m);
	return m;
};
/** a hand move on this tab (a transform step) */
const move = (m, x) => {
	const before = { pos: m.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] };
	m.position.x = x;
	history.recordTransform({ uuid: m.uuid, before, after: { pos: m.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] } });
};
const undoLast = (args, by = 'Claude') => assistTool('history', args, { by });

describe('every step says what, when and who', () => {
	it('a step on the stack gets an id, a time and an author; a batch names its app', () => {
		const a = box('Crate');
		move(a, 1);
		history.beginHistoryBatch();
		move(a, 2);
		history.endHistoryBatch('Claude (connector): update_objects');
		history.beginHistoryBatch();
		move(a, 3);
		history.endHistoryBatch('AI: move it');
		const [s1, s2, s3] = get(history.undoStack);
		expect(s1.id).toMatch(/^h\d+$/);
		expect(s1.at).toBeGreaterThan(0);
		expect([s1.by, s2.by, s3.by]).toEqual(['you', 'Claude (connector)', 'the assistant']);
		expect(new Set([s1.id, s2.id, s3.id]).size).toBe(3);
		// nothing new on the wire: the stamps stay in this tab
		expect(sent.length).toBe(0);
	});
	it('authorOfLabel', () => {
		expect(history.authorOfLabel('Agent: create_objects')).toBe('an agent');
		expect(history.authorOfLabel('ChatGPT (connector): x')).toBe('ChatGPT (connector)');
		expect(history.authorOfLabel('Batch')).toBe('you');
		expect(history.authorOfLabel(undefined)).toBe('you');
	});
});

it('what the person did while a call waited is not the call\'s: its log line does not hold it', async () => {
	recorder.startAgentRecorder({ name: 'Claude (connector)' });
	const hand = box('Crate'), made = box('Vase');
	const done = observer('build_with_code', { name: 'Vase' }, 'Claude', 'connector:g_1');
	history.beginHistoryBatch();
	move(hand, 5); // the program is still running
	history.setAsidePersonSteps();
	move(made, 1);
	history.endHistoryBatch('Claude (connector): build_with_code', 'connector:g_1');
	await done({ created: [{ uuid: made.uuid, name: 'Vase' }], uuid: made.uuid });
	const [theirs, call] = get(history.undoStack);
	expect(theirs.uuid).toBe(hand.uuid);
	expect(recorder.heldSteps()).toEqual([call]);
});

describe('the list in words (pure)', () => {
	const name = (u) => ({ a: 'Crate', b: 'Door' })[u] ?? '';
	it('describes the common kinds', () => {
		expect(words.describeStep({ uuid: 'a', before: {}, after: {} }, name)).toBe('moved Crate');
		expect(words.describeStep({ kind: 'props', uuid: 'b', before: { name: 'Box' }, after: { name: 'Door' } }, name)).toBe('renamed Box to Door');
		expect(words.describeStep({ kind: 'create', uuid: 'a' }, name)).toBe('added Crate');
		expect(words.describeStep({ kind: 'environment' })).toBe('changed the sky and light');
		expect(words.describeStep({ kind: 'scenephysics', before: { gravity: -9.81 }, after: { gravity: -3 } })).toBe('changed the scene physics (gravity)');
		expect(words.describeStep({ kind: 'aibatch', label: 'Claude (connector): create_objects', entries: [{ kind: 'create', uuid: 'a' }] })).toBe('ran create_objects (1 object)');
		expect(words.describeStep({ kind: 'transformSet', items: [{ uuid: 'a' }, { uuid: 'b' }] })).toBe('moved 2 objects');
		expect(words.describeStep({ kind: 'nosuchkind' })).toBe('made a change');
		// an agent call's own words win
		expect(words.describeStep({ kind: 'aibatch' }, name, () => 'added 3 boxes')).toBe('added 3 boxes');
	});
	it('rows: newest first, redo listed apart, capped', () => {
		const st = [1, 2, 3].map((i) => ({ id: 'h' + i, uuid: 'a', by: 'you', at: 1000 * i }));
		const r = words.historyRows(st, [{ id: 'h9', kind: 'environment', by: 'Claude', at: 500 }], { nameOf: name, now: 63_000, limit: 2 });
		expect(r.undo.map((x) => x.id)).toEqual(['h3', 'h2']);
		expect(r.undo[0]).toMatchObject({ what: 'moved Crate', by: 'you', ago: '1 min ago' });
		expect(r.redo).toEqual([{ id: 'h9', what: 'changed the sky and light', by: 'Claude', at: 500, ago: '1 min ago' }]);
	});
	it('pressPlan: always the top, in order; to = down to and including that step; an unknown id is an error', () => {
		const st = [{ id: 'h1' }, { id: 'h2' }, { id: 'h3' }];
		expect(words.pressPlan(st, {}).steps.map((s) => s.id)).toEqual(['h3']);
		expect(words.pressPlan(st, { count: 2 }).steps.map((s) => s.id)).toEqual(['h3', 'h2']);
		expect(words.pressPlan(st, { to: 'h1' }).steps.map((s) => s.id)).toEqual(['h3', 'h2', 'h1']);
		expect(words.pressPlan(st, { to: 'h7' }).error).toMatch(/no step "h7"/);
		expect(words.pressPlan([], {}).error).toMatch(/empty/);
	});
	it('stepConflicts: an edit of the same object after the step counts; before it, or another object, does not', () => {
		const step = { id: 'h1', uuid: 'a', at: 100 };
		const edits = { ana: [{ verb: 'moved', uuid: 'a', at: 150 }, { verb: 'moved', uuid: 'b', at: 160 }], bob: [{ verb: 'recoloured', uuid: 'a', at: 50 }] };
		expect(words.stepConflicts([step], edits, { nameOf: name, peerName: (id) => id.toUpperCase() })).toEqual([{ step: 'h1', uuid: 'a', name: 'Crate', by: 'ANA', what: 'moved' }]);
		// a redo counts from when the step was undone
		expect(words.stepConflicts([{ ...step, undoneAt: 200 }], edits, { sinceOf: (s) => Math.max(s.at, s.undoneAt) })).toEqual([]);
		// a running simulation's moves are nobody's hand
		expect(words.stepConflicts([step], edits, { ignoreMovesUntil: 1000 })).toEqual([]);
	});
	it('changesSince: other people and this tab, newest first', () => {
		const out = words.changesSince(120, { ana: [{ verb: 'moved', uuid: 'a', at: 150, n: 3 }] }, [{ uuid: 'b', by: 'you', at: 130 }, { uuid: 'a', by: 'you', at: 90 }], { nameOf: name, peerName: () => 'Ana' });
		expect(out).toEqual([
			{ by: 'Ana', what: 'moved (3x)', object: 'Crate', uuid: 'a', at: 150 },
			{ by: 'you', what: 'moved Door', at: 130 }
		]);
	});
});

describe('history: preview, history and the person\'s own Undo / Redo', () => {
	beforeEach(() => {
		recorder.stopAgentRecorder();
		recorder.startAgentRecorder();
	});
	/** one connector call: the batch + the observer, what agentCore + executeAiTool do */
	async function agentMove(m, x) {
		const done = observer?.('update_objects', { updates: [{ uuid: m.uuid, position: [x, 0, 0] }] });
		history.beginHistoryBatch();
		move(m, x);
		history.endHistoryBatch('Claude (connector): update_objects');
		await done?.({ updated: [{ uuid: m.uuid, ok: true }] });
	}

	it('preview says what it would take back and changes nothing', async () => {
		const a = box('Crate');
		await agentMove(a, 4);
		const r = await undoLast({ action: 'undo', preview: true });
		expect(r.preview).toBe(true);
		expect(r.wouldUndo.length).toBe(1);
		expect(a.position.x).toBe(4);
		expect(get(history.undoStack).length).toBe(1);
		// a preview over someone's newer edit says it would refuse, still changing nothing
		notePeerActivity('ana', { type: 'move', uuid: a.uuid }, Date.now() + 5);
		const r2 = await undoLast({ action: 'undo', preview: true });
		expect(r2.wouldRefuse).toBe(true);
		expect(r2.conflicts[0]).toMatchObject({ name: 'Crate', by: 'Ana' });
		expect(a.position.x).toBe(4);
	});

	it('history lists the steps with who and when', async () => {
		const a = box('Crate');
		move(a, 1);
		await agentMove(a, 2);
		const r = await undoLast({ action: 'list' });
		expect(r.undo.map((x) => x.by)).toEqual(['Claude (connector)', 'you']);
		expect(r.undo[1].what).toBe('moved Crate');
		expect(r.undoCount).toBe(2);
		expect(r.redo).toEqual([]);
	});

	it('Q10: a step refused with words (a peer changed that mesh since) is not reported as undone: the error carries the words', async () => {
		const words = 'Undo skipped: someone else changed this mesh after your step';
		history.registerHistoryKind('q10stale', (entry) => {
			entry.refused = words;
			return false;
		});
		const a = box('Crate');
		move(a, 1);
		history.recordEntry({ kind: 'q10stale', uuid: a.uuid, before: 0, after: 1 });
		const ask = await undoLast({ action: 'undo', person: true });
		expect(answerNewestAsk('This time')).toBe(true);
		const r = await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId });
		expect(r.undone).toBeUndefined();
		expect(r.error).toContain(words);
		expect(r.stale).toBe(true);
		expect(a.position.x).toBe(1); // the step under it was not touched
		expect(get(history.undoStack).length).toBe(1);
	});

	it('press asks the person first; This time lets that one call run; the next press asks again', async () => {
		const a = box('Crate');
		move(a, 1);
		move(a, 2);
		const ask = await undoLast({ action: 'undo', person: true });
		expect(ask.needsConfirm).toBe(true);
		expect(a.position.x).toBe(2); // nothing before the press
		expect(answerNewestAsk('This time')).toBe(true);
		const r = await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId });
		expect(r.undone.map((s) => s.what)).toEqual(['moved Crate']);
		expect(a.position.x).toBe(1);
		// This time was that one call: the next press is a new question and changes nothing until answered
		const again = await undoLast({ action: 'redo', person: true });
		expect(again.needsConfirm).toBe(true);
		expect(again.redone).toBeUndefined();
		expect(a.position.x).toBe(1);
		// the same answer cannot be spent twice: the answered question's id answers what it already did
		const replay = await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId });
		expect(replay.alreadyApplied).toBe(true);
		expect(a.position.x).toBe(1);
		// nothing is held for the session, so the Privacy list has no row to revoke
		expect(grants.showGrants().filter((g) => g.kind === 'undo')).toEqual([]);
		expect(answerNewestAsk('This time')).toBe(true);
		expect((await undoLast({ action: 'redo', person: true, confirmId: again.confirmId })).redone.length).toBe(1);
		expect(a.position.x).toBe(2);
		// another app is asked for itself
		expect((await undoLast({ action: 'undo', person: true }, 'ChatGPT')).needsConfirm).toBe(true);
	});

	it('No stays a No for the session; Revoke asks again', async () => {
		const a = box('Crate');
		move(a, 1);
		const ask = await undoLast({ action: 'undo', person: true });
		answerNewestAsk('No');
		expect((await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId })).cancelled).toBe(true);
		expect((await undoLast({ action: 'undo', person: true })).denied).toBe(true);
		expect(a.position.x).toBe(1);
		grants.sessionAnswers.clear();
		grants.setAlways('undo', true, 'Claude');
		expect((await undoLast({ action: 'undo', person: true })).undone.length).toBe(1);
		grants.revokeGrant('undo', 'Claude');
		move(a, 5);
		expect((await undoLast({ action: 'undo', person: true })).needsConfirm).toBe(true);
	});

	it('107b-int-1 ROW: an "Allow everything" Always saved on 1.86.0 does not cover pressing the Undo; it is asked once', async () => {
		// the bytes v1.86.0 stores when the person answers Always to show's combined question (captured by running that
		// release's own combinedKinds + setAlways, the question's apply body): an earlier grant names the kinds of its time
		const { safeStorage } = await import('../../src/lib/safeStorage');
		grants.sessionAnswers.clear();
		safeStorage.setItem('show:grants', '{"Claude":["panel","camera","code"]}');
		for (const k of ['panel', 'camera', 'code']) expect(grants.alwaysAllowed(k, 'Claude')).toBe(true);
		expect(grants.alwaysAllowed('undo', 'Claude')).toBe(false);
		const a = box('Crate');
		move(a, 1);
		move(a, 2);
		const ask = await undoLast({ action: 'undo', person: true });
		expect(ask.needsConfirm).toBe(true);
		expect(a.position.x).toBe(2);
		expect(answerNewestAsk('Always')).toBe(true);
		expect((await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId })).undone.length).toBe(1);
		// the new kind joins the old grant; nothing of 1.86's is lost, and Settings ▸ Privacy lists all four with Revoke
		expect(JSON.parse(safeStorage.getItem('show:grants'))).toEqual({ Claude: ['panel', 'camera', 'code', 'undo'] });
		expect(grants.showGrants().filter((g) => g.app === 'Claude' && g.answer === 'always').map((g) => g.kind).sort()).toEqual(['camera', 'code', 'panel', 'undo']);
		// asked once: the next press runs
		expect((await undoLast({ action: 'redo', person: true })).needsConfirm).toBeUndefined();
		grants.revokeGrant('undo', 'Claude');
		expect(JSON.parse(safeStorage.getItem('show:grants'))).toEqual({ Claude: ['panel', 'camera', 'code'] });
		safeStorage.removeItem('show:grants');
	});

	it('a press that brings a storm back is asked each time and says so, whatever stands for Undo', async () => {
		const storm = { intensity: 0.8, rate: 12, near: 200, far: 900 };
		const plain = { preset: 'studio', exposure: 1, customPreset: null, lights: [], wind: null, rain: null };
		expect(words.pressBringsStorm([{ kind: 'environment', before: { storm }, after: { storm: null } }], 'undo', null)).toBe(true);
		expect(words.pressBringsStorm([{ kind: 'environment', before: { storm }, after: { storm: null } }], 'undo', storm)).toBe(false); // it runs already
		expect(words.pressBringsStorm([{ kind: 'environment', before: { storm }, after: { storm: null } }], 'redo', null)).toBe(false);
		expect(words.pressBringsStorm([{ kind: 'gesture', entries: [{ kind: 'transform' }, { kind: 'environment', before: { storm: null }, after: { storm } }] }], 'redo', null)).toBe(true);
		expect(words.pressBringsStorm([{ kind: 'environment', before: { storm: { ...storm, intensity: 0 } }, after: {} }], 'undo', null)).toBe(false);
		expect(words.pressBringsStorm([{ kind: 'transform', before: { storm } }], 'undo', null)).toBe(false);
		grants.setAlways('undo', true, 'Claude');
		// the person had a storm and took it away by hand
		E.env.set({ ...plain, storm });
		const before = setup.environmentNow();
		E.env.set({ ...plain, storm: null });
		setup.recordEnvironment(before);
		const ask = await undoLast({ action: 'undo', person: true });
		expect(ask.needsConfirm).toBe(true);
		expect(ask.summary).toContain('bring back a storm with lightning');
		expect(get(E.env).storm).toBe(null);
		expect(answerNewestAsk('Always')).toBe(false); // not offered
		expect(answerNewestAsk('This time')).toBe(true);
		expect((await undoLast({ action: 'undo', person: true, confirmId: ask.confirmId })).undone.length).toBe(1);
		expect(get(E.env).storm).toEqual(storm);
		// taking it away again needs no question: the standing yes covers that
		expect((await undoLast({ action: 'redo', person: true })).redone.length).toBe(1);
		expect(get(E.env).storm).toBe(null);
		// each time: the answer above was that one press, the next one that brings it back is a new question
		const again = await undoLast({ action: 'undo', person: true });
		expect(again.needsConfirm).toBe(true);
		expect(again.confirmId).not.toBe(ask.confirmId);
		expect(get(E.env).storm).toBe(null);
		expect(answerNewestAsk('No')).toBe(true);
		E.env.set({ preset: 'studio', exposure: 1, customPreset: null, lights: [] });
	});

	it('rain and wind count as the storm does; the AI\'s own undo of a call that removed one is refused with words', async () => {
		const rain = { level: 0.8, puddles: 0.5 };
		const wind = { strength: 8, direction: 0, gust: 0.2 };
		const step = (before, after) => [{ kind: 'environment', before, after }];
		expect(words.pressBrings(step({ rain }, { rain: null }), 'undo', {})).toEqual(['rain']);
		expect(words.pressBrings(step({ rain }, { rain: null }), 'undo', { rain: { level: 0.8, puddles: 0 } })).toEqual([]); // it rains that hard already
		expect(words.pressBrings(step({ wind }, { wind: null }), 'undo', { wind: null })).toEqual(['wind']);
		expect(words.pressBrings(step({ wind: null, rain: { level: 0 } }, { wind, rain }), 'undo', {})).toEqual([]);
		expect(words.pressBrings(step({}, { wind, rain, storm: { intensity: 1 } }), 'redo', {})).toEqual(['a storm with lightning', 'rain', 'wind']);
		for (const odd of [true, 'on', 7, [1], { intensity: 'x' }, { intensity: NaN }]) expect(words.pressBrings(step({ storm: odd }, {}), 'undo', {})).toEqual([]);
		expect(words.weatherRefusal(step({ rain }, {}), 'undo', {})).toMatch(/^not undone: that would bring back rain/);
		expect(words.weatherRefusal(step({}, { rain }), 'undo', {})).toBe('');
		// the three doors of the AI's own undo and redo ask it
		const rec = readFileSync('src/lib/agentLogRecorder.js', 'utf8');
		expect(rec.match(/weatherRefusal\(/g)).toHaveLength(2);
		expect(readFileSync('src/lib/ai/assistTools.js', 'utf8')).toContain("weatherRefusal(steps, 'undo'");
		// and a preview says so before the real call does
		const asked = words.weatherRefusal(step({ rain }, {}), 'undo', {});
		const { previewAnswer } = await import('../../src/lib/agentLogRecorder.js');
		const would = previewAnswer([{ tool: 'set_sky', text: 'x' }], [], asked);
		expect(would).toMatchObject({ preview: true, wouldRefuse: true });
		expect(would.wouldUndo).toBeUndefined();
		expect(would.note).toMatch(/^The real call would refuse: it would bring back rain, and the person is asked each time one is set\. Set it with the sky tool/);
		expect(previewAnswer([{ tool: 'set_sky', text: 'x' }], [], '').wouldUndo).toHaveLength(1);
		expect(rec.indexOf("weatherRefusal(lines")).toBeLessThan(rec.indexOf('if (opts.preview) return previewAnswer('));
		expect(rec.indexOf("weatherRefusal(take")).toBeLessThan(rec.indexOf('if (opts.preview && weather)'));
		const assist = readFileSync('src/lib/ai/assistTools.js', 'utf8');
		expect(assist.indexOf("weatherRefusal(steps, 'undo'")).toBeLessThan(assist.indexOf('if (preview) {'));
	});

	it('undo back to here: every step down to that id, in order', async () => {
		grants.setAlways('undo', true, 'Claude');
		const a = box('Crate');
		move(a, 1);
		move(a, 2);
		move(a, 3);
		const h = (await undoLast({ action: 'list' })).undo;
		const r = await undoLast({ action: 'undo', person: true, to: h[1].id });
		expect(r.undone.map((s) => s.id)).toEqual([h[0].id, h[1].id]);
		expect(a.position.x).toBe(1);
		expect((await undoLast({ action: 'undo', person: true, to: 'h99999' })).error).toMatch(/no step/);
	});

	it('THE PROOF ROW: an undo of your step after Ana changed the same object says so and does not overwrite her', async () => {
		grants.setAlways('undo', true, 'Claude');
		const a = box('Crate');
		move(a, 1);
		// Ana moves it on her tab: her move arrives here (applied + logged by peerFacts)
		await new Promise((r) => setTimeout(r, 2));
		a.position.x = 7;
		notePeerActivity('ana', { type: 'move', uuid: a.uuid });
		const r = await undoLast({ action: 'undo', person: true });
		expect(r.refused).toBe(true);
		expect(r.error).toMatch(/Crate \(Ana moved it\)/);
		expect(r.error).toMatch(/Nothing was changed/);
		expect(a.position.x).toBe(7);
		expect(get(history.undoStack).length).toBe(1);
		expect(sent.length).toBe(0);
	});
});

describe('wait_for_edit says who changed what', () => {
	const baseDeps = (over = {}) => {
		let pulse = null;
		return {
			deps: {
				role: () => 'editor',
				peerId: () => 'me',
				host: () => null,
				waiting: () => false,
				openPeers: () => [],
				inVR: () => false,
				missingTools: () => [],
				missingModules: () => [],
				getTools: () => [],
				runTool: async () => ({}),
				systemPrompt: () => '',
				summarize: () => ({}),
				beginBatch: () => {},
				endBatch: () => {},
				screenshot: async () => null,
				leave: async () => {},
				onSceneChange: (cb) => {
					pulse = cb;
					cb();
					return () => (pulse = null);
				},
				...over
			},
			fire: () => pulse?.()
		};
	};
	it('since: answers at once with the changes since then', async () => {
		const list = [{ by: 'Ana', what: 'moved', object: 'Crate', at: 200 }];
		const { deps } = baseDeps({ changesSince: (t) => (t < 200 ? list : []) });
		const { agent } = createAgentCore(deps);
		const r = await agent.waitForEdit(5000, { since: 100 });
		expect(r).toEqual({ changed: true, at: 200, by: 'Ana', what: 'moved', changes: list });
	});
	it('a change that wakes it carries by / what', async () => {
		const { deps, fire } = baseDeps({ changesSince: () => [{ by: 'Ana', what: 'deleted', object: 'Door', at: 1 }] });
		const { agent } = createAgentCore(deps);
		const p = agent.waitForEdit(5000);
		fire();
		const r = await p;
		expect(r.changed).toBe(true);
		expect(r.by).toBe('Ana');
		expect(r.what).toBe('deleted');
	});
});

describe('hand edits of the scene physics and the environment get an undo step', () => {
	beforeEach(() => {
		physics.scenePhysicsRestore(null);
		history.undoStack.set([]);
	});
	it('a burst of physics writes is ONE step; undo puts back only its keys', () => {
		physics.setSceneGravity(-5);
		physics.setSceneGravity(-3);
		expect(setup.sealHandEditsForTest().physics).toBe(true);
		const st = get(history.undoStack);
		expect(st.length).toBe(1);
		expect(st[0]).toMatchObject({ kind: 'scenephysics', by: 'you', before: { gravity: -9.81 }, after: { gravity: -3 } });
		expect(words.describeStep(st[0])).toBe('changed the scene physics (gravity)');
		// a later change to another key survives the undo of this one
		setup.setScenePhysicsKeys({ timeScale: 0.5 });
		history.undo();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-9.81);
		expect(get(physics.scenePhysicsState_).timeScale).toBe(0.5);
		history.redo();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-3);
	});
	it('107b-int-1: an agent path write (107b-scene) is its own kind; its undo keeps the rest of the block, beside hand steps', async () => {
		// one history kind name had two handlers (whole keys replaced vs inner keys merged): whichever loaded last won
		const paths = await import('../../src/lib/ai/propPaths/areas/scenePhysicsHistory.js');
		history.beginHistoryBatch();
		physics.setScenePhysics({ ground: { enabled: true, height: 0, friction: 0.3, restitution: 0.2 } });
		history.endHistoryBatch('reset');
		history.undoStack.set([]);
		history.beginHistoryBatch();
		paths.writeScenePhysics({ ground: { height: 0.5 } });
		history.endHistoryBatch('Claude (connector): update_objects');
		const top = get(history.undoStack).at(-1);
		expect([top.kind, ...(top.entries ?? []).map((e) => e.kind)]).toContain('scenepaths');
		expect(JSON.stringify(top)).not.toContain('"kind":"scenephysics"');
		expect(words.describeStep(top.entries?.[0] ?? top)).toMatch(/scene physics/);
		history.undo();
		const g = get(physics.scenePhysicsState_).ground;
		expect([g.height, g.friction, g.restitution, g.enabled]).toEqual([0, 0.3, 0.2, true]);
		// a hand edit of the same block is still history's own step, and undoes as one
		physics.setScenePhysics({ ground: { height: 2 } });
		setup.sealHandEdits?.();
		history.undo();
		expect(get(physics.scenePhysicsState_).ground.height).toBe(0);
		expect(get(physics.scenePhysicsState_).ground.friction).toBe(0.3);
	});

	it('a tool call (a batch is open) and a replay are not hand edits', () => {
		history.beginHistoryBatch();
		physics.setSceneGravity(-2);
		history.endHistoryBatch('Claude (connector): set_physics');
		expect(setup.sealHandEditsForTest().physics).toBe(false);
		expect(get(history.undoStack).length).toBe(0); // the tool's own step is the tool's job
	});
	it('a caller that records its own step keeps the hand step before it apart', () => {
		physics.setSceneGravity(-4);
		const before = get(physics.scenePhysicsState_).simOnLoad === true;
		physics.setScenePhysics({ simOnLoad: true });
		history.recordEntry({ kind: 'simonload', before: { on: before }, after: { on: true } });
		expect(setup.sealHandEditsForTest().physics).toBe(false);
		expect(get(history.undoStack).map((e) => e.kind)).toEqual(['scenephysics', 'simonload']);
		expect(get(history.undoStack)[0].after).toEqual({ gravity: -4 });
	});
	it('undo seals a burst still open first (registerPendingSeal)', () => {
		physics.setSceneGravity(-1);
		history.undo();
		expect(get(physics.scenePhysicsState_).gravity).toBe(-9.81);
		expect(get(history.undoStack).length).toBe(0);
	});
	it('environment: a burst is one step; undo restores it', () => {
		const c = (patch) => {
			E.watch?.();
			E.env.update((s) => ({ ...s, ...patch }));
		};
		c({ exposure: 1.2 });
		c({ exposure: 1.5 });
		expect(setup.sealHandEditsForTest().environment).toBe(true);
		const st = get(history.undoStack);
		expect(st.length).toBe(1);
		expect(st[0].kind).toBe('environment');
		history.undo();
		expect(get(E.env).exposure).toBe(1);
	});
});

describe('the listing', () => {
	it('2.0 AGEN-25: a call needs an action; the old fields alone are refused and change nothing', async () => {
		for (const old of [{}, { redo: true }, { history: true }, { press: 'undo' }, { checkpoint: 'cp' }, { restore: 'cp' }, { checkpoints: true }, { count: 1 }]) {
			const r = await assistTool('history', old, { by: 'Claude' });
			expect(r.error, JSON.stringify(old)).toMatch(/^action: undo, redo, list, checkpoint, restore or plan/);
		}
		expect(historyCall({ action: 'undo', redo: true, press: 'redo', checkpoint: 'x', history: true })).toEqual({});
		expect(historyCall({ action: 'redo', person: true, to: 'h3', count: 2 })).toEqual({ press: 'redo', count: 2, to: 'h3' });
		expect(historyCall({ action: 'list', checkpoints: true })).toEqual({ checkpoints: true });
		expect(historyCall({ action: 'restore', name: 'cp', confirmId: 'c1', wait: 5 })).toEqual({ restore: 'cp', confirmId: 'c1', wait: 5 });
		expect(historyCall({ action: 'checkpoint' })).toEqual({ checkpoint: '' });
	});
	it('history lists the new fields', () => {
		const p = ASSIST_AI_TOOLS.find((t) => t.function.name === 'history').function.parameters.properties;
		// 2.0 AGEN-25: one action field; the person's own Undo / Redo is person: true
		expect(Object.keys(p)).toEqual(['action', 'count', 'preview', 'person', 'to', 'name', 'checkpoints', 'plan', 'confirmId', 'wait']);
		expect(p.action.enum).toEqual(['undo', 'redo', 'list', 'checkpoint', 'restore', 'plan']);
		expect(p.person.type).toBe('boolean');
	});
});
