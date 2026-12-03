// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// 110-mesh-session-2 — claude:9's two rulings on edit_mesh {session}:
//  (a) "open" takes over the person's screen mode, so it rides show's EXISTING panel kind ask-once (Always / This time /
//      No); keep and close never ask; a No still runs the edit headless, and the answer says so.
//  (b) undo_last after a session the AI closed refuses when that one step also holds the person's own edits (one exact
//      sentence); with only the AI's ops inside it undoes as before.
// Real history, real faceEdit sessions, the real recorder (its tools.js observer seam caught here), real showTool gate.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get, writable } from 'svelte/store';

let observer = null;
vi.mock('../../src/lib/ai/tools.js', () => ({ setAiToolObserver: (fn) => (observer = fn) }));
vi.mock('../../src/lib/agent/agentInbox.js', () => ({ agentInbox: () => ({ state: () => ({}) }) }));
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null, renameObject: () => {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));
vi.mock('../../src/lib/physics.js', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {}, remoteSimulating: writable(null) }));

const { objectsGroup, isLocked, globalScene, TControls } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const fe = await import('../../src/lib/faceEdit.js');
const me = await import('../../src/lib/meshEdit.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');
const S = await import('../../src/lib/ai/showTool.js');
const grants = await import('../../src/lib/ai/showGrants.js');
const ask = await import('../../src/lib/ai/personAsk.js');
const recorder = await import('../../src/lib/agentLogRecorder.js');

const BY = 'Claude';
const OWNER = 'connector:test';
let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	TControls.set(new Proxy({ dragging: false }, { get: (t, k) => (k in t ? t[k] : () => {}) }));
	peers.set({ send: () => {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	S.showToolResetForTest();
	grants.revokeAllGrants();
	recorder.stopAgentRecorder();
	recorder.resetAgentRecorder();
	recorder.startAgentRecorder();
	await fe.loadKernelOps();
});
afterEach(() => {
	me.exitEditMode();
	fe.exitFaceEdit();
	isLocked.set(null);
});

function box(name = 'Crate') {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
/** one connector call as agentCore + executeAiTool run it: the observer, a history batch, the tool */
async function call(object, args) {
	const full = { object: object.uuid, ...args };
	const done = observer?.('edit_mesh', full, BY, OWNER);
	history.beginHistoryBatch();
	let r;
	try {
		r = await geometryTool('edit_mesh', full, () => null, { personTab: true, by: BY, owner: OWNER });
	} finally {
		history.endHistoryBatch('Claude (connector): edit_mesh');
	}
	await done?.(r);
	return r;
}
/** ask, press the person's answer, then repeat with the confirmId (what the agent does) */
async function askAndAnswer(object, args, label) {
	const q = await call(object, args);
	expect(q.needsConfirm).toBe(true);
	expect(q.choices).toEqual(['Always', 'This time', 'No']);
	expect(get(fe.faceEditObject)).toBe(null); // nothing opened before the answer
	expect(ask.answerNewestAsk(label)).toBe(true);
	return call(object, { ...args, confirmId: q.confirmId, wait: 1 });
}
const topoOf = (o) => {
	const { tris, partition } = fe.facePartitionOf(o.geometry);
	return words.meshTopo(tris, partition);
};
const OPEN = { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.2 }] };

describe('110-mesh-session-2 (a): open asks once, through show\'s panel kind', () => {
	it('Always: the edit runs in their Edit Mesh, and the next open does not ask (stored for this app)', async () => {
		const b = box();
		const r = await askAndAnswer(b, OPEN, 'Always');
		expect([r.updated?.[0]?.ok, r.session?.open, get(fe.faceEditObject)]).toEqual([true, true, b.uuid]);
		expect(grants.alwaysAllowed('panel', BY)).toBe(true);
		fe.exitFaceEdit();
		const again = await call(b, { session: 'open', ops: [] });
		expect([again.needsConfirm, again.session?.open]).toEqual([undefined, true]);
	});

	it('This time: the edit runs; the next open on this page does not ask; nothing is stored', async () => {
		const b = box();
		const r = await askAndAnswer(b, OPEN, 'This time');
		expect([r.updated?.[0]?.ok, r.session?.open]).toEqual([true, true]);
		expect(grants.alwaysAllowed('panel', BY)).toBe(false);
		const again = await call(b, { session: 'open', ops: [] });
		expect([again.needsConfirm, again.session?.open]).toEqual([undefined, true]);
	});

	it('No: the edit still runs headless and the answer says so; the next open does not ask again and stays headless', async () => {
		const b = box();
		const faces = topoOf(b).faces.length;
		const r = await askAndAnswer(b, OPEN, 'No');
		expect(r.updated?.[0]?.ok).toBe(true);
		expect(topoOf(b).faces.length).toBeGreaterThan(faces);
		expect(r.note).toMatch(/said No to opening their Edit Mesh/);
		expect([r.session, get(fe.faceEditObject)]).toEqual([undefined, null]);
		const again = await call(b, OPEN);
		expect([again.needsConfirm, again.updated?.[0]?.ok, get(fe.faceEditObject)]).toEqual([undefined, true, null]);
		expect(again.note).toMatch(/said No/);
	});

	it('keep and close never ask (no answer given at all)', async () => {
		const b = box();
		const k = await call(b, { session: 'keep', select: { normal: 'top' }, ops: [{ op: 'inset', amount: 0.3 }] });
		expect([k.needsConfirm, k.updated?.[0]?.ok, get(fe.faceEditObject)]).toEqual([undefined, true, b.uuid]);
		const c = await call(b, { session: 'close' });
		expect([c.needsConfirm, c.session?.open, get(fe.faceEditObject)]).toEqual([undefined, false, null]);
		expect(ask.personAskDebug().open.length).toBe(0);
	});

	it('a refusal comes before the question (nobody says Always to a move that cannot happen now)', async () => {
		const b = box();
		isLocked.set(true);
		const r = await call(b, OPEN);
		expect([r.refused, r.needsConfirm]).toEqual([true, undefined]);
		expect(ask.personAskDebug().open.length).toBe(0);
	});
});

describe('110-mesh-session-2 (b): undo_last after a session the AI closed', () => {
	beforeEach(() => grants.allowForSession('panel', BY));

	it('only the AI\'s ops inside: undo_last takes the session step back', async () => {
		const b = box();
		await call(b, OPEN);
		await call(b, { session: 'keep', ops: [{ op: 'inset', amount: 0.3 }] });
		await call(b, { session: 'close' });
		const r = await recorder.undoLastCalls(1, { owner: OWNER });
		expect(r.error).toBe(undefined);
		expect(r.undone.length).toBe(1);
		expect(topoOf(b).faces.length).toBe(6);
	});

	it('the person edited inside the session: refused with the ruling\'s sentence, nothing changed (also as a preview)', async () => {
		const b = box();
		await call(b, OPEN);
		// the person's own edit in the open session: they extrude what is picked, from the toolbox (no AI call)
		fe.commitFaceOp('extrude', 0.1);
		const mid = topoOf(b).faces.length;
		await call(b, { session: 'close' });
		const geo = b.geometry;
		const p = await recorder.undoLastCalls(1, { owner: OWNER, preview: true });
		expect([p.preview, p.wouldRefuse, p.note]).toEqual([true, true, recorder.PERSON_IN_STEP]);
		const r = await recorder.undoLastCalls(1, { owner: OWNER });
		expect(r.error).toBe('This step includes your own edits. Press Ctrl+Z to undo all of it, or tell me which change to reverse.');
		expect([r.refused, r.undone]).toEqual([true, []]);
		expect([b.geometry === geo, topoOf(b).faces.length]).toEqual([true, mid]);
		// the person's own Ctrl+Z still takes the whole session back
		history.undo();
		expect(topoOf(b).faces.length).toBe(6);
	});

	it('the person only picked (selection) inside the session: that is not an edit, the undo goes ahead', async () => {
		const b = box();
		await call(b, OPEN);
		const top = topoOf(b).faces.find((f) => f.normal[1] > 0.9);
		fe.pickFaceUnit(top.tris[0]);
		await call(b, { session: 'close' });
		const r = await recorder.undoLastCalls(1, { owner: OWNER });
		expect([r.error, r.undone?.length]).toEqual([undefined, 1]);
	});
});
