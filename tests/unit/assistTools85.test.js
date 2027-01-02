// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 85 (owner's 85a additions): history, set_pivot, set_pivot, add_image.
// Handlers on a real objectsGroup, the real history and a recording peer; the A8 recorder driven through
// its observer seam exactly as executeAiTool drives it. Mocked only because they reach
// `geometries.svelte.js` (runes need the svelte compiler): createGroup, objectActions, physics, tools.js.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get, writable } from 'svelte/store';

const sim = writable(null);
const shapeChanged = vi.fn();
let observer = null;
vi.mock('$lib/physics', () => ({ physicsShapeChanged: (u) => shapeChanged(u), remoteSimulating: sim }));
vi.mock('../../src/lib/physics.js', () => ({ physicsShapeChanged: (u) => shapeChanged(u), remoteSimulating: sim }));
vi.mock('../../src/lib/ai/tools.js', () => ({ setAiToolObserver: (fn) => (observer = fn) }));
vi.mock('../../src/lib/agent/agentInbox.js', () => ({ agentInbox: () => ({ state: () => ({}) }) }));
// 85b R6b: the Allow / Deny question (agent/confirmGate.js) — asked once, then applied on the call with confirmId
const asked = [];
vi.mock('$lib/agent/confirmGate.js', () => ({
	gateScenewide: async (tool, args, change) => {
		if (args.confirmId === undefined) {
			asked.push({ tool, summary: change.summary });
			return { needsConfirm: true, confirmId: 'c1', summary: change.summary };
		}
		return change.apply();
	}
}));
vi.mock('$lib/geometries.svelte.js', () => ({
	createGroup: () => {
		const g = new THREE.Group();
		get(objectsGroup).add(g);
		return g.uuid;
	},
	// protocol 2 (NET-10): the made group goes out as its record
	sendCreated: (uuid) => (get(peers)?.send({ type: 'group', uuid, name: 'Group' }), true)
}));
vi.mock('$lib/objectActions', () => ({
	renameObject: (uuid, name) => (get(objectsGroup).getObjectByProperty('uuid', uuid).name = name),
	moveObjectToGroup: (uuid, target) => {
		const root = get(objectsGroup);
		const o = root.getObjectByProperty('uuid', uuid);
		const from = o.parent.uuid;
		root.getObjectByProperty('uuid', target).attach(o);
		get(peers).send({ type: 'group', uuid, group: target });
		history.recordEntry({ kind: 'group', uuid, before: { parent: from }, after: { parent: target } });
	}
}));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { agentLog } = await import('../../src/lib/agentLog.js');
const { notePeerActivity, dropPeerFacts } = await import('../../src/lib/peerFacts.js');
const recorder = await import('../../src/lib/agentLogRecorder.js');
const { assistTool, ASSIST_AI_TOOLS, ASSIST_TOOL_NAMES } = await import('../../src/lib/ai/assistTools.js');
const { aboutOriginPosition, originWorld, setOriginFor, groupTurnPoint } = await import('../../src/lib/objectOrigin.js');
const core = await import('../../src/lib/undoLastCore.js');
const img = await import('../../src/lib/ai/imageToolCore.js');
const { summarizeToolCall, touchedUuids } = await import('../../src/lib/agentLogSummary.js');
const { createAgentCore } = await import('../../src/lib/agent/agentCore.js');
const { TOOL_ANNOTATIONS, connectorInstructions } = await import('../../tools/agent/src/catalog.js');

history.registerHistoryKind('group', (entry, state) => {
	const root = get(objectsGroup);
	const o = root.getObjectByProperty('uuid', entry.uuid);
	const to = state.parent === root.uuid ? root : root.getObjectByProperty('uuid', state.parent);
	to.attach(o);
	return true;
});
// the 'props' kind lives in objectActions (mocked): the origin half of it
history.registerHistoryKind('props', (entry, state) => {
	const o = get(objectsGroup).getObjectByProperty('uuid', entry.uuid);
	if (state.origin) o.userData.origin = state.origin;
	else delete o.userData.origin;
	return true;
});

let sent = [];
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'agent' }, send: (m) => sent.push(m) });
	history.undoStack.set([]);
	agentLog.set([]);
	recorder.resetAgentRecorder();
	shapeChanged.mockClear();
	dropPeerFacts('host');
	sim.set(null);
});

const box = (name = 'Box', pos = [0, 0, 0]) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	m.position.fromArray(pos);
	group.add(m);
	return m;
};
const live = (uuid) => group.getObjectByProperty('uuid', uuid);
const close = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 1e-6);

/** one exec: the batch + the observer, what agentCore + executeAiTool do */
async function call(tool, args, body) {
	const done = observer?.(tool, args);
	history.beginHistoryBatch();
	const result = await body();
	history.endHistoryBatch('Agent: ' + tool);
	await done?.(result);
	return result;
}
const move = (m, to) => {
	const before = { pos: m.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] };
	m.position.fromArray(to);
	history.recordTransform({ uuid: m.uuid, before, after: { pos: to, rot: [0, 0, 0], scale: [1, 1, 1] } });
};
const moveCall = (m, to) => call('update_objects', { updates: [{ uuid: m.uuid, position: to }] }, () => (move(m, to), { updated: [{ uuid: m.uuid, ok: true }] }));
const undoLast = (args = { action: 'undo' }) => call('history', args, () => assistTool('history', args));

describe('history on the A8 recorder', () => {
	beforeEach(() => {
		recorder.stopAgentRecorder();
		recorder.startAgentRecorder();
	});

	it('gaps-tools-2: a partly applied create_flow_nodes (partial + errors) is undone like any call', async () => {
		const a = box('A');
		const res = { graph: 'scene', created: [{ id: 'n1', type: 'spin' }], edges: 0, partial: true, warning: 'only part of this call was applied', errors: ['unknown node type "On Enter"'] };
		await call('create_flow_nodes', { graph: 'scene', text: 'x' }, () => (move(a, [3, 0, 0]), res));
		const r = await undoLast();
		expect(r.undone).toEqual([{ tool: 'create_flow_nodes', text: 'added 1 node (spin) to the scene' }]);
		expect(a.position.x).toBe(0);
	});

	it('takes back only the last call, newest first; the line is marked undone', async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		await moveCall(a, [2, 0, 0]);
		const r = await undoLast();
		expect(r.undone.length).toBe(1);
		expect(a.position.x).toBe(1);
		const again = await undoLast();
		expect(again.undone.length).toBe(1);
		expect(a.position.x).toBe(0);
		expect(get(agentLog).filter((l) => l.tool === 'update_objects').every((l) => l.undone)).toBe(true);
	});

	it('count takes back several as one call, with one log line of its own', async () => {
		const a = box('A');
		for (const x of [1, 2, 3]) await moveCall(a, [x, 0, 0]);
		const before = get(agentLog).length;
		const r = await undoLast({ action: 'undo', count: 2 });
		expect(r.count).toBe(2);
		expect(a.position.x).toBe(1);
		expect(get(agentLog).filter((l) => l.tool === 'history').length).toBe(1);
		expect(get(agentLog).length).toBe(before + 1);
		expect(get(agentLog).find((l) => l.tool === 'history').undoable).toBe(false);
	});

	it('COUNTERFACTUAL: a peer who edited the object since refuses it, whole; nothing changes', async () => {
		const a = box('Lamp');
		const b = box('Rock');
		await moveCall(b, [5, 0, 0]);
		await moveCall(a, [1, 0, 0]);
		await new Promise((r) => setTimeout(r, 5));
		notePeerActivity('host', { type: 'color', uuid: b.uuid });
		// the newest call touched only the lamp: alone it goes through…
		const r1 = await undoLast({ action: 'undo', count: 2 });
		expect(r1.refused).toBe(true);
		expect(r1.conflicts[0]).toMatchObject({ uuid: b.uuid, name: 'Rock', what: 'recoloured' });
		expect(r1.error).not.toContain(b.uuid); // said out loud
		expect(a.position.x).toBe(1); // …but this asked for both, and a refusal is all or nothing
		expect(b.position.x).toBe(5);
		const r2 = await undoLast();
		expect(r2.undone.length).toBe(1);
		expect(a.position.x).toBe(0);
	});

	it('an edit from BEFORE the call is no conflict; nor is the host simulation streaming moves', async () => {
		const a = box('A');
		notePeerActivity('host', { type: 'color', uuid: a.uuid });
		await new Promise((r) => setTimeout(r, 5));
		await moveCall(a, [1, 0, 0]);
		await new Promise((r) => setTimeout(r, 5));
		sim.set('host');
		notePeerActivity('host', { type: 'move', uuid: a.uuid });
		expect((await undoLast()).undone.length).toBe(1);
	});

	it('a person at this tab who edited the same object since (connector) refuses too; a different object does not', async () => {
		const a = box('A');
		const other = box('Other');
		await moveCall(a, [1, 0, 0]);
		move(other, [9, 0, 0]);
		await moveCall(a, [2, 0, 0]);
		move(a, [7, 0, 0]); // the person
		const r = await undoLast();
		expect(r.refused).toBe(true);
		expect(a.position.x).toBe(7);
		history.undo(); // they took their own edit back
		const ok = await undoLast();
		expect(ok.undone.length).toBe(1);
		expect(other.position.x).toBe(9);
	});

	it('steps the person already undid (Ctrl+Z) are skipped, never undone twice', async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		await moveCall(a, [2, 0, 0]);
		history.undo();
		expect(a.position.x).toBe(1);
		await undoLast();
		expect(a.position.x).toBe(0);
		expect((await undoLast()).undone).toEqual([]);
	});

	it('a viewer-safe answer when there is nothing: no error, no log line', async () => {
		const r = await undoLast();
		expect(r.undone).toEqual([]);
		expect(get(agentLog).length).toBe(0);
	});

	it('a call right before it counts: its line may still be settling', async () => {
		const a = box('A');
		const done = observer('update_objects', {});
		history.beginHistoryBatch();
		move(a, [1, 0, 0]);
		history.endHistoryBatch('Agent: update_objects');
		done({ updated: [{ uuid: a.uuid, ok: true }] }); // not awaited: the result went out
		const r = await assistTool('history', { action: 'undo' });
		expect(r.undone?.length).toBe(1);
		expect(a.position.x).toBe(0);
	});
});

describe('85b R6b named checkpoints (history {checkpoint, restore})', () => {
	beforeEach(() => {
		recorder.stopAgentRecorder();
		recorder.startAgentRecorder();
		asked.length = 0;
	});
	const tick = () => new Promise((r) => setTimeout(r, 3));

	it('restore takes back every call since the checkpoint, and only those', async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		await tick();
		expect((await undoLast({ action: 'checkpoint', name: 'before roof' })).saved).toBe(true);
		await tick();
		await moveCall(a, [2, 0, 0]);
		await moveCall(a, [3, 0, 0]);
		const r = await undoLast({ action: 'restore', name: 'before roof' });
		expect(r).toMatchObject({ restored: 'before roof', count: 2 });
		expect(a.position.x).toBe(1);
		expect(get(agentLog).filter((l) => l.tool === 'update_objects').map((l) => !!l.undone)).toEqual([false, true, true]);
		// nothing since: a calm answer, no error
		expect((await undoLast({ action: 'restore', name: 'before roof' })).undone).toEqual([]);
	});

	it('refuses, whole, when someone edited those objects since; an unknown name lists the real ones', async () => {
		const a = box('Lamp');
		await undoLast({ action: 'checkpoint', name: 'cp' });
		await tick();
		await moveCall(a, [2, 0, 0]);
		await tick();
		notePeerActivity('host', { type: 'color', uuid: a.uuid });
		const r = await undoLast({ action: 'restore', name: 'cp' });
		expect(r.refused).toBe(true);
		expect(r.error).toMatch(/Lamp/);
		expect(a.position.x).toBe(2);
		expect((await undoLast({ action: 'restore', name: 'nope' })).error).toMatch(/there are: cp/);
		expect((await undoLast({ action: 'list', checkpoints: true })).checkpoints.map((c) => c.name)).toEqual(['cp']);
	});

	it('with other people here the host is asked first; the call with confirmId applies it', async () => {
		const a = box('A');
		await undoLast({ action: 'checkpoint', name: 'cp' });
		await tick();
		await moveCall(a, [2, 0, 0]);
		peers.set({ peer: { id: 'agent' }, send: (m) => sent.push(m), openedPeers: new Set(['host']) });
		const q = await undoLast({ action: 'restore', name: 'cp' });
		expect(q.needsConfirm).toBe(true);
		expect(asked[0].summary).toMatch(/^go back to a checkpoint "cp" \(undo its last 1 change\)/); // mcp-diorama2 17
		expect(a.position.x).toBe(2); // nothing yet
		const r = await undoLast({ action: 'restore', name: 'cp', confirmId: q.confirmId });
		expect(r.restored).toBe('cp');
		expect(a.position.x).toBe(0);
	});

	it('names: 1-40 characters; at most CHECKPOINT_MAX kept, the oldest goes', async () => {
		expect((await undoLast({ action: 'checkpoint', name: '' })).error).toBeTruthy();
		expect((await undoLast({ action: 'checkpoint', name: 'x'.repeat(41) })).error).toBeTruthy();
		for (let i = 0; i <= core.CHECKPOINT_MAX; i++) await undoLast({ action: 'checkpoint', name: 'n' + i });
		const names = (await undoLast({ action: 'list', checkpoints: true })).checkpoints.map((c) => c.name);
		expect(names.length).toBe(core.CHECKPOINT_MAX);
		expect(names[0]).toBe('n1');
	});

	it('the in-app assistant has no checkpoints', async () => {
		recorder.stopAgentRecorder();
		expect((await assistTool('history', { action: 'checkpoint', name: 'x' })).error).toMatch(/agent/);
	});
});

describe('several apps in one tab: history and checkpoints are each app\'s own', () => {
	const A = 'connector:g_1';
	const B = 'connector:g_2';
	beforeEach(() => {
		recorder.stopAgentRecorder();
		recorder.startAgentRecorder({ accept: (_by, owner) => typeof owner === 'string' && owner.startsWith('connector:') });
	});
	const tick = () => new Promise((r) => setTimeout(r, 3));
	/** one exec as a connector app: the observer and the tool both get the call's own owner */
	async function callAs(owner, tool, args, body) {
		const done = observer?.(tool, args, owner === A ? 'Claude' : 'ChatGPT', owner);
		history.beginHistoryBatch();
		const result = await body();
		history.endHistoryBatch('Agent: ' + tool);
		await done?.(result);
		return result;
	}
	const moveAs = (owner, m, to) => callAs(owner, 'update_objects', { updates: [{ uuid: m.uuid, position: to }] }, () => (move(m, to), { updated: [{ uuid: m.uuid, ok: true }] }));
	const undoAs = (owner, args = { action: 'undo' }) => callAs(owner, 'history', args, () => assistTool('history', args, { owner }));

	it('an app\'s history takes back its own call, never the other app\'s', async () => {
		const a = box('A');
		const b = box('B');
		await moveAs(A, a, [1, 0, 0]);
		await moveAs(B, b, [5, 0, 0]);
		const r = await undoAs(A);
		expect(r.undone?.length).toBe(1);
		expect(a.position.x).toBe(0);
		expect(b.position.x).toBe(5);
		// nothing of A's is left; B's call is not A's to take back
		expect((await undoAs(A)).undone).toEqual([]);
		expect(b.position.x).toBe(5);
		expect((await undoAs(B)).undone?.length).toBe(1);
		expect(b.position.x).toBe(0);
	});

	it('another app\'s step above yours on the same object is someone else\'s edit: not undone', async () => {
		const a = box('Lamp');
		await moveAs(A, a, [1, 0, 0]);
		await moveAs(B, a, [2, 0, 0]);
		const r = await undoAs(A);
		expect(r.refused).toBe(true);
		expect(a.position.x).toBe(2);
	});

	it('checkpoints: an app sees, restores and lists only its own', async () => {
		const a = box('A');
		await undoAs(A, { action: 'checkpoint', name: 'mine' });
		await tick();
		await moveAs(A, a, [1, 0, 0]);
		expect((await undoAs(B, { action: 'list', checkpoints: true })).checkpoints).toEqual([]);
		const other = await undoAs(B, { action: 'restore', name: 'mine' });
		expect(other.error).toMatch(/no checkpoint named "mine"/);
		expect(other.error).not.toMatch(/there are/);
		expect(a.position.x).toBe(1);
		// B's own checkpoint of the same name takes back only B's calls since
		await undoAs(B, { action: 'checkpoint', name: 'mine' });
		await tick();
		const b = box('B');
		await moveAs(B, b, [3, 0, 0]);
		expect((await undoAs(B, { action: 'restore', name: 'mine' })).count).toBe(1);
		expect(a.position.x).toBe(1);
		expect(b.position.x).toBe(0);
		expect((await undoAs(A, { action: 'list', checkpoints: true })).checkpoints.map((c) => c.name)).toEqual(['mine']);
		expect((await undoAs(A, { action: 'restore', name: 'mine' })).count).toBe(1);
		expect(a.position.x).toBe(0);
	});
});

describe('history for the in-app assistant (no recorder)', () => {
	beforeEach(() => recorder.stopAgentRecorder());
	const prompt = (m, to) => {
		history.beginHistoryBatch();
		move(m, to);
		history.endHistoryBatch('AI: move it');
	};

	it('takes back the last prompt; a person\'s edit above it of the same object refuses', async () => {
		const a = box('A');
		prompt(a, [1, 0, 0]);
		move(a, [4, 0, 0]);
		const r = await assistTool('history', { action: 'undo' });
		expect(r.refused).toBe(true);
		expect(r.conflicts[0].by).toBe('you');
		history.undo();
		expect((await assistTool('history', { action: 'undo' })).undone[0].text).toBe('move it');
		expect(a.position.x).toBe(0);
	});

	it('never touches a person\'s own steps', async () => {
		const a = box('A');
		move(a, [4, 0, 0]);
		expect((await assistTool('history', { action: 'undo' })).undone).toEqual([]);
		expect(a.position.x).toBe(4);
	});
});

describe('agentCore runs history with no batch of its own', () => {
	it('COUNTERFACTUAL: begin/end batch wrap an edit, not history', async () => {
		const begun = [];
		const c = createAgentCore({
			appVersion: 't', getTools: () => [], runTool: async () => ({ ok: 1 }), resolveName: (n, a) => ({ name: n, args: a }), systemPrompt: () => '', summarize: () => ({}),
			beginBatch: () => begun.push('begin'), endBatch: (l) => begun.push(l), peerId: () => 'a', role: () => 'editor', rolesSettled: () => true, host: () => null, behaviourErrors: () => [],
			hostAway: () => null, loading: () => null, room: () => null, waiting: () => false, openPeers: () => [], inVR: () => false, missingTools: () => [], missingModules: () => [],
			onSceneChange: () => () => {}, screenshot: async () => null, leave: async () => {}, extraTools: {}, inSession: () => true
		});
		await c.agent.exec('history', { action: 'undo' });
		expect(begun).toEqual([]);
		await c.agent.exec('update_objects', {});
		expect(begun).toEqual(['begin', 'Agent: update_objects']);
	});
});

describe('set_pivot', () => {
	it('at: a world point, through the origin message; the object does not move; one undo clears it', async () => {
		const m = box('Head', [0, 2, 0]);
		history.beginHistoryBatch();
		const r = await assistTool('set_pivot', { updates: [{ uuid: m.uuid, at: [0, 1.5, 0] }] });
		history.endHistoryBatch('Agent: set_pivot');
		expect(r.updated[0]).toMatchObject({ ok: true, pivot: [0, 1.5, 0], local: [0, -0.5, 0] });
		expect(m.position.toArray()).toEqual([0, 2, 0]);
		expect(sent.find((s) => s.type === 'objectparams')).toMatchObject({ parameter: 'origin', uuid: m.uuid, origin: [0, -0.5, 0] });
		expect(shapeChanged).toHaveBeenCalledWith(m.uuid);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(m.userData.origin).toBeUndefined();
	});

	it('preset, local, reset; a row with two answers, a bad preset and a gone object each say so', async () => {
		const m = box('Lamp');
		expect((await assistTool('set_pivot', { updates: [{ uuid: m.uuid, preset: 'bottom' }] })).updated[0].local).toEqual([0, -0.5, 0]);
		expect((await assistTool('set_pivot', { updates: [{ uuid: m.uuid, local: [0.5, 0, 0] }] })).updated[0].local).toEqual([0.5, 0, 0]);
		expect((await assistTool('set_pivot', { updates: [{ uuid: m.uuid, reset: true }] })).updated[0].local).toBe(null);
		const r = await assistTool('set_pivot', { updates: [{ uuid: m.uuid, at: [0, 0, 0], local: [0, 0, 0] }, { uuid: m.uuid, preset: 'nose' }, { uuid: 'gone', at: [0, 0, 0] }] });
		expect(r.error).toMatch(/exactly one/);
		expect(r.updated[1].error).toMatch(/preset/);
		expect(r.updated[2].error).toMatch(/no object/);
		expect((await assistTool('set_pivot', { updates: [{ uuid: m.uuid, at: [0, 'x', 0] }] })).error).toMatch(/\[x, y, z\]/);
	});

	it('COUNTERFACTUAL: turning an object with a pivot keeps the pivot where it was (the head nods at the neck)', () => {
		const m = box('Head', [0, 2, 0]);
		m.scale.set(2, 2, 2);
		setOriginFor(m.uuid, [0, -0.5, 0]); // the neck, 1 m under its centre at scale 2
		const had = [m.quaternion.clone(), m.scale.clone()];
		const neck = originWorld(m).toArray();
		m.rotation.set(Math.PI / 2, 0, 0);
		m.scale.set(3, 3, 3);
		aboutOriginPosition(m, had[0], had[1]);
		expect(close(originWorld(m).toArray(), neck)).toBe(true);
		expect(m.position.y).not.toBe(2);
	});

	it('gaps-tools-2: a group made at world 0 around parts 5 m away turns about their bottom-centre', () => {
		const g = new THREE.Group();
		group.add(g);
		const a = box('Hull', [5, 0.5, 0]);
		const b = box('Chief', [5, 1.5, 0]);
		g.attach(a);
		g.attach(b);
		const tp = groupTurnPoint(g);
		expect(close(tp, [5, 0, 0])).toBe(true);
		const foot = () => new THREE.Vector3(...tp).applyMatrix4(g.matrixWorld).toArray();
		g.updateMatrixWorld(true);
		const before = foot();
		const had = [g.quaternion.clone(), g.scale.clone()];
		g.rotation.set(0, Math.PI / 2, 0);
		aboutOriginPosition(g, had[0], had[1], tp);
		g.updateMatrixWorld(true);
		// COUNTERFACTUAL (no turnAt): the parts swing to z = -5 round the world origin
		expect(close(foot(), before)).toBe(true);
		expect(new THREE.Box3().setFromObject(g).getCenter(new THREE.Vector3()).x).toBeCloseTo(5, 6);
	});

	it('gaps-tools-2: no turn point for a group around its own origin, a mesh, or a group with a pivot', () => {
		const g = new THREE.Group();
		group.add(g);
		g.add(box('Seat', [0, 0.5, 0]));
		expect(groupTurnPoint(g)).toBeNull();
		expect(groupTurnPoint(box('M', [9, 0, 0]))).toBeNull();
		const far = new THREE.Group();
		group.add(far);
		far.add(box('P', [8, 0, 0]));
		expect(groupTurnPoint(far)).not.toBeNull();
		setOriginFor(far.uuid, [1, 0, 0]);
		expect(groupTurnPoint(far)).toBeNull();
	});

	it('no pivot: a rotation moves nothing', () => {
		const m = box('A', [1, 2, 3]);
		const had = [m.quaternion.clone(), m.scale.clone()];
		m.rotation.set(1, 0, 0);
		aboutOriginPosition(m, had[0], had[1]);
		expect(m.position.toArray()).toEqual([1, 2, 3]);
	});
});

describe('set_pivot', () => {
	it('a group at the point holding the objects, which stay put in the world; ids returned; one undo', async () => {
		const a = box('Upper', [1, 2, 0]);
		const b = box('Lower', [1, 1, 0]);
		history.beginHistoryBatch();
		const r = await assistTool('set_pivot', { group: true, objects: [a.uuid, b.uuid, a.uuid], at: [1, 2.5, 0], name: 'Shoulder' });
		history.endHistoryBatch('Agent: set_pivot');
		const g = live(r.groupUuid);
		expect(g.name).toBe('Shoulder');
		expect(g.position.toArray()).toEqual([1, 2.5, 0]);
		expect(a.parent).toBe(g);
		expect(close(a.getWorldPosition(new THREE.Vector3()).toArray(), [1, 2, 0])).toBe(true);
		expect(r.members).toEqual([a.uuid, b.uuid]);
		expect(sent.find((s) => s.type === 'move' && s.uuid === r.groupUuid).pos).toEqual([1, 2.5, 0]);
		// turning the group swings them about that point
		g.rotation.z = Math.PI;
		g.updateMatrixWorld(true);
		expect(close(a.getWorldPosition(new THREE.Vector3()).toArray(), [1, 3, 0])).toBe(true);
		expect(get(history.undoStack).length).toBe(1);
		g.rotation.z = 0;
		history.undo();
		expect(a.parent).toBe(group);
		expect(live(r.groupUuid)).toBeUndefined();
	});

	it('named points measure the objects; parts of one model stay inside it', async () => {
		const lamp = new THREE.Group();
		group.add(lamp);
		const a = box('Shade', [0, 2, 0]);
		lamp.attach(a);
		const r = await assistTool('set_pivot', { objects: [a.uuid], at: 'bottom' });
		expect(r.at).toEqual([0, 1.5, 0]);
		expect(r.parentUuid).toBe(lamp.uuid);
		expect(live(r.groupUuid).parent).toBe(lamp);
	});

	it('mcp-shapes: local = the point in the group the parts are in (a turned model)', async () => {
		const fox = new THREE.Group();
		group.add(fox);
		fox.position.set(-0.9, 0, 0.9);
		fox.rotation.set(0, -Math.PI / 2, 0);
		fox.updateMatrixWorld(true);
		const tail = box('Tail');
		fox.add(tail);
		tail.position.set(0, 0.3, -0.6); // local, as list_scene shows it
		const r = await assistTool('set_pivot', { objects: [tail.uuid], local: [0, 0.3, -0.4], name: 'TailRoot' });
		const g = live(r.groupUuid);
		expect(g.parent).toBe(fox);
		expect(close(g.position.toArray(), [0, 0.3, -0.4])).toBe(true);
		expect(close(r.local, [0, 0.3, -0.4])).toBe(true);
		// world: -90 deg about y maps local (x, y, z) to (-z, y, x), plus the group's position
		expect(close(r.at, [-0.5, 0.3, 0.9])).toBe(true);
		expect(close(tail.getWorldPosition(new THREE.Vector3()).toArray(), [-0.3, 0.3, 0.9])).toBe(true);
		expect((await assistTool('set_pivot', { objects: [tail.uuid], local: [0, 0, 0], at: [0, 0, 0] })).error).toMatch(/not both/);
		expect((await assistTool('set_pivot', { objects: [tail.uuid], local: [0, 0] })).error).toMatch(/local:/);
		// at the scene root, local is world space
		const a = box('Free', [2, 0, 0]);
		expect((await assistTool('set_pivot', { objects: [a.uuid], local: [2, 1, 0] })).at).toEqual([2, 1, 0]);
	});

	it('refuses with nothing to hold or nowhere to go, and makes no group', async () => {
		const a = box('A');
		const count = group.children.length;
		expect((await assistTool('set_pivot', { objects: ['gone'], at: [0, 0, 0] })).error).toMatch(/no object/);
		expect((await assistTool('set_pivot', { objects: [a.uuid] })).error).toMatch(/at:/);
		expect((await assistTool('set_pivot', { objects: [a.uuid], at: 'elsewhere' })).error).toMatch(/at:/);
		expect(group.children.length).toBe(count);
	});
});

describe('add_image: the rules', () => {
	const png = (w = 2, h = 2) => {
		const b = new Uint8Array(40);
		b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
		new DataView(b.buffer).setUint32(16, w);
		new DataView(b.buffer).setUint32(20, h);
		return b;
	};
	const text = (s) => new TextEncoder().encode(s);

	it('COUNTERFACTUAL: https only, no logins, nothing on this machine or its network', () => {
		expect(img.checkImageUrl('https://example.com/a.png')).toEqual({ url: 'https://example.com/a.png' });
		for (const bad of ['http://example.com/a.png', 'data:image/png;base64,AAAA', 'file:///etc/passwd', 'javascript:alert(1)', 'nope', 'https://me:pw@example.com/a.png', 'https://localhost/a.png', 'https://127.0.0.1/a.png', 'https://10.0.0.8/a.png', 'https://192.168.1.1/a.png', 'https://172.16.0.1/a.png', 'https://169.254.169.254/latest', 'https://[::1]/a.png', 'https://printer.local/a.png']) // leakcheck: allow (test vector)
			expect(img.checkImageUrl(bad).error, bad).toBeTruthy();
		expect(img.checkImageUrl('https://172.32.0.1/a.png').url).toBeTruthy(); // leakcheck: allow (test vector)
	});

	it('the bytes decide: a web page, an SVG and an empty file are refused by name', () => {
		expect(img.sniffImage(png())).toEqual({ mime: 'image/png' });
		expect(img.sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')).error).toMatch(/SVG/);
		expect(img.sniffImage(text('<!doctype html><html>login</html>')).error).toMatch(/web page/);
		expect(img.sniffImage(text('hello there, a plain text')).error).toMatch(/not a PNG/);
		expect(img.sniffImage(new Uint8Array(0)).error).toMatch(/empty/);
		expect(img.sniffImage(new Uint8Array(img.MAX_INPUT_BYTES + 1)).error).toMatch(/limit/);
	});

	it('a decompression bomb is refused from its header, before it is decoded', () => {
		expect(img.pixelRefusal(png(), 'image/png')).toBe(null);
		expect(img.pixelRefusal(png(20000, 20000), 'image/png')).toMatch(/megapixels/);
		const jpeg = new Uint8Array(30);
		jpeg.set([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x4e, 0x20, 0x4e, 0x20]);
		expect(img.pixelRefusal(jpeg, 'image/jpeg')).toMatch(/megapixels/);
		const gif = new Uint8Array(30);
		gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x4e, 0x20, 0x4e]);
		expect(img.pixelRefusal(gif, 'image/gif')).toMatch(/megapixels/);
	});

	it('the long side is capped, the aspect kept', () => {
		expect(img.outputSize(100, 50)).toEqual({ w: 100, h: 50, scaled: false });
		expect(img.outputSize(8192, 4096)).toEqual({ w: 4096, h: 2048, scaled: true });
	});

	it('the provenance keeps no query string (it can hold a token)', () => {
		expect(img.sourceOfUrl('https://cdn.example.com/a/b.png?token=SECRET#x')).toBe('https://cdn.example.com/a/b.png');
	});
});

describe('add_image: the canvas is data', () => {
	it('colours are hex or names, never a function', () => {
		expect(img.canvasColor('#336699')).toBe('#336699');
		expect(img.canvasColor('white')).toBe('white');
		for (const bad of ['url(javascript:alert(1))', 'rgb(1,2,3)', '#12', 7, null]) expect(img.canvasColor(bad)).toBe(null);
	});

	it('each bad op is named; the caps hold', () => {
		expect(img.parseCanvas({ width: 4096, height: 4 }).error).toMatch(/2048/);
		expect(img.parseCanvas({ width: 4, height: 4 }).error).toMatch(/nothing to draw/);
		expect(img.parseCanvas({ width: 4, height: 4, ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, fill: 'url(x)' }] }).error).toMatch(/ops\[0\]: fill/);
		expect(img.parseCanvas({ width: 4, height: 4, ops: [{ op: 'script', code: 'alert(1)' }] }).error).toMatch(/unknown op/);
		expect(img.parseCanvas({ width: 4, height: 4, ops: Array(501).fill({ op: 'checker', colors: ['red', 'blue'] }) }).error).toMatch(/at most 500/);
		expect(img.parseCanvas({ width: 4, height: 4, ops: Array(5).fill({ op: 'noise' }) }).error).toMatch(/noise/);
		expect(img.parseCanvas({ width: 4, height: 4, background: 'white' }).ops).toEqual([]);
	});

	it('noise is seeded (the same on every machine), differs by seed, and tiles at the edges', () => {
		const o = { scale: 4, octaves: 3, seed: 7 };
		const a = img.noiseField(64, 64, o);
		expect(img.noiseField(64, 64, o)).toEqual(a);
		expect(img.noiseField(64, 64, { ...o, seed: 8 })).not.toEqual(a);
		expect(Math.max(...a)).toBeLessThanOrEqual(1);
		// the step across the seam is no larger than the steps beside it
		const row = (x) => a[10 * 64 + x];
		const seam = Math.abs(row(63) - row(0));
		const inside = Math.max(...Array.from({ length: 62 }, (_, i) => Math.abs(row(i) - row(i + 1))));
		expect(seam).toBeLessThanOrEqual(inside * 1.5);
	});

	it('draws the ops in order on a context', () => {
		const calls = [];
		const ctx = new Proxy(
			{ fillStyle: '' },
			{
				get: (t, k) => (k in t ? t[k] : (...a) => calls.push([k, ...a])),
				set: (t, k, v) => ((t[k] = v), true)
			}
		);
		const spec = img.parseCanvas({ width: 8, height: 8, background: '#000', ops: [{ op: 'checker', cols: 2, rows: 2, colors: ['red', 'blue'] }, { op: 'circle', x: 4, y: 4, r: 2, fill: 'red' }, { op: 'text', text: 'Hi', x: 1, y: 1 }] });
		img.drawCanvas(ctx, spec);
		expect(calls.filter((c) => c[0] === 'fillRect').length).toBe(5);
		expect(calls.some((c) => c[0] === 'arc')).toBe(true);
		expect(calls.find((c) => c[0] === 'fillText')).toEqual(['fillText', 'Hi', 1, 1]);
	});
});

describe('the tool contract', () => {
	it('every tool has a schema in the shared registry, limits and catalog words', () => {
		expect(ASSIST_AI_TOOLS.map((t) => t.function.name)).toEqual(ASSIST_TOOL_NAMES);
		for (const n of ASSIST_TOOL_NAMES) expect(TOOL_ANNOTATIONS[n]?.title, n).toBeTruthy();
		expect(connectorInstructions(['history'])).toMatch(/history/);
		expect(connectorInstructions(['status'])).not.toMatch(/history/);
	});

	it('one A8 line each, in words; a part of an upload and an empty undo get none', () => {
		expect(summarizeToolCall('history', { action: 'undo' }, { undone: [{ text: 'moved Lamp' }] })).toBe('undid “moved Lamp”');
		expect(summarizeToolCall('history', { action: 'undo' }, { undone: [{}, {}] })).toBe('undid 2 of its calls');
		expect(summarizeToolCall('history', { action: 'undo' }, { undone: [] })).toBe(null);
		expect(summarizeToolCall('history', { action: 'undo' }, { error: 'not undone: x', undone: [] })).toMatch(/^tried history undo — not undone/);
		expect(summarizeToolCall('set_pivot', {}, { updated: [{ uuid: 'a', ok: true }] }, () => 'Head')).toBe('set the pivot of 1 object (Head)');
		expect(summarizeToolCall('set_pivot', {}, { name: 'Neck', members: ['a', 'b'] })).toBe('made a pivot (Neck) for 2 objects');
		expect(summarizeToolCall('add_image', {}, { name: 'wood.png' })).toBe('added the image wood.png');
		expect(summarizeToolCall('add_image', {}, { partial: true, received: 1, of: 3 })).toBe(null);
		expect(touchedUuids('set_pivot', {}, { groupUuid: 'g', members: ['a'] })).toEqual(['g', 'a']);
	});
});

describe('undoLastCore', () => {
	it('entryUuids walks composites and sets', () => {
		const e = { kind: 'aibatch', entries: [{ uuid: 'a' }, { kind: 'transformSet', items: [{ uuid: 'b' }] }, { kind: 'gesture', entries: [{ uuid: 'c' }] }] };
		expect([...core.entryUuids(e)].sort()).toEqual(['a', 'b', 'c']);
	});
	it('undoCount clamps', () => {
		expect([core.undoCount(undefined), core.undoCount(0), core.undoCount(3.7), core.undoCount(999)]).toEqual([1, 1, 3, core.UNDO_LAST_MAX]);
	});
	it('conflictWords caps the list and names no uuid', () => {
		const list = ['a', 'b', 'c', 'd'].map((uuid) => ({ uuid, name: 'N' + uuid, by: 'Sam', what: 'moved' }));
		const w = core.conflictWords(list);
		expect(w).toMatch(/Na \(Sam moved it\)/);
		expect(w).toMatch(/and 1 more/);
		expect(w).not.toMatch(/Nd/);
	});
});

// mesh-tools-tail (6 Dec): history {action: "redo"} = the agent's own undone call(s) again
describe('history {action: "redo"} (mesh-tools-tail)', () => {
	beforeEach(() => {
		recorder.stopAgentRecorder();
		recorder.startAgentRecorder();
	});

	it('brings the last undone call back, as a new undoable line; undo takes it back again', async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		await undoLast();
		expect(a.position.x).toBe(0);
		const r = await undoLast({ action: 'redo' });
		expect(r.redone).toHaveLength(1);
		expect(a.position.x).toBe(1);
		const line = get(agentLog).find((l) => /^redo: /.test(l.text));
		expect(line).toMatchObject({ tool: 'update_objects', undoable: true, undone: false });
		expect(sent.some((m) => m.type === 'agentlog' && m.entry.id === line.id)).toBe(true);
		const again = await undoLast();
		expect(again.undone).toHaveLength(1);
		expect(a.position.x).toBe(0);
	});

	it('count: several, in the order Redo would take them; preview changes nothing', async () => {
		const a = box('A');
		for (const x of [1, 2, 3]) await moveCall(a, [x, 0, 0]);
		await undoLast({ action: 'undo', count: 2 });
		expect(a.position.x).toBe(1);
		const p = await undoLast({ action: 'redo', count: 2, preview: true });
		expect(p).toMatchObject({ preview: true, count: 2 });
		expect(a.position.x).toBe(1);
		const r = await undoLast({ action: 'redo', count: 2 });
		expect(r.count).toBe(2);
		expect(a.position.x).toBe(3);
	});

	it('COUNTERFACTUAL: nothing undone = nothing to redo; a newer change at this tab ends it', async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		const none = await undoLast({ action: 'redo' });
		expect(none.redone).toEqual([]);
		expect(a.position.x).toBe(1);
		await undoLast();
		move(box('B'), [0, 0, 9]); // the person's own edit clears Redo
		const r = await undoLast({ action: 'redo' });
		expect(r.redone).toEqual([]);
		expect(a.position.x).toBe(0);
	});

	it('a peer who changed the object since the undo refuses it; nothing changes', async () => {
		const a = box('Lamp');
		await moveCall(a, [1, 0, 0]);
		await undoLast();
		await new Promise((r) => setTimeout(r, 5));
		notePeerActivity('host', { type: 'color', uuid: a.uuid });
		const r = await undoLast({ action: 'redo' });
		expect(r.refused).toBe(true);
		expect(r.error).toMatch(/^not redone/);
		expect(a.position.x).toBe(0);
	});

	it("never passes another caller's undone call, and never redoes the person's own undo", async () => {
		const a = box('A');
		await moveCall(a, [1, 0, 0]);
		move(a, [2, 0, 0]);
		history.undo(); // the person's Ctrl+Z: on the redo stack, not the agent's
		const r = await undoLast({ action: 'redo' });
		expect(r.redone).toEqual([]);
		expect(a.position.x).toBe(1);
	});

	it('the schema takes the redo action, and the old redo field is gone (2.0 AGEN-25)', () => {
		const t = ASSIST_AI_TOOLS.find((x) => x.function.name === 'history');
		expect(t.function.parameters.properties.action.enum).toContain('redo');
		expect(t.function.parameters.properties.redo).toBe(undefined);
		expect(t.function.parameters.required).toEqual(['action']);
	});
});

// 2.0 AGEN-19: create_pivot is gone; set_pivot {group: true} is the pivot group
describe('set_pivot {group: true} (2.0 AGEN-19)', () => {
	it('create_pivot is no tool any more, and group: true without objects says what it needs', async () => {
		expect((await assistTool('create_pivot', { objects: ['x'], at: [0, 0, 0] })).error).toMatch(/unknown tool/);
		expect((await assistTool('set_pivot', { group: true })).error).toMatch(/no objects/);
		expect((await assistTool('set_pivot', {})).error).toMatch(/group: true/);
	});
});
