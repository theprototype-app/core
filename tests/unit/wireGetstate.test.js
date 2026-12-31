// @ts-nocheck
// The `getstate` FEATURE (wireProto.FEATURES): one ask that stands for the requests in STATE_PULLS.
// What a unit test can hold: the list, its order, the gates of each kind, and that the answer side sends each kind back
// through the whole dispatch chain. The live exchange is tests/e2e/wire-getstate.test.cjs.
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { WIRE, STATE_PULLS } from '../../src/lib/wire/registry.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { canApply, isFloorMessage } from '../../src/lib/cloudHooks.js';
import { myFeatures, featuresOf, setPeerFeatures, peerHas, dropPeerFeatures } from '../../src/lib/wireProto.js';
import { FEATURES } from '../../src/lib/wireFeatures.js';
import { wireSource } from './helpers/wireSource.js';

const handler = wireSource();
// an applier or a class method (one tab in), or a handshake function (NET-14: wire/handshake.js)
const body = (/** @type {string} */ name) => {
	const a = handler.indexOf('\n\t' + name + '(');
	const fn = handler.indexOf('\nexport function ' + name + '(');
	if (fn >= 0) return handler.slice(fn, handler.indexOf('\n}', fn));
	return handler.slice(a, handler.indexOf('\n\t}', a));
};

describe('the getstate feature', () => {
	test('the feature row: announced by every build, and a sender falls back toward a peer without it', () => {
		expect(FEATURES.find((f) => f.id === 'getstate')).toEqual(expect.objectContaining({ since: '2.0', without: 'fallback' }));
		expect(myFeatures()).toContain('getstate');
		expect(myFeatures({ fc: true })).toEqual(['askprogram', 'fc', 'getmissed', 'getstate']);
	});

	test('a link has it only when it said so; an id nobody knows is kept and changes nothing', () => {
		setPeerFeatures('p-old', ['fc']);
		setPeerFeatures('p-new', ['fc', 'getstate', 'some-later-feature']);
		setPeerFeatures('p-odd', ['some-later-feature']);
		expect(peerHas('p-old', 'getstate')).toBe(false);
		expect(peerHas('p-new', 'getstate')).toBe(true);
		expect(peerHas('p-odd', 'getstate')).toBe(false);
		expect(peerHas('p-never-heard', 'getstate')).toBe(false);
		expect([...featuresOf(['some-later-feature'])]).toEqual(['some-later-feature']);
		for (const p of ['p-old', 'p-new', 'p-odd']) dropPeerFeatures(p);
	});

	test('every kind it stands for is a registered request with no fields of its own (getnodes: the echoed ask)', () => {
		expect(new Set(STATE_PULLS).size).toBe(STATE_PULLS.length);
		for (const type of STATE_PULLS) {
			expect(WIRE[type], type).toBeTruthy();
			expect(WIRE[type].ask, type).toBe(true);
			expect(validateWireMessage({ type }), type).toBe(true);
		}
		expect(STATE_PULLS).not.toContain('getobjects');
		expect(STATE_PULLS).not.toContain('getstate');
		// the trigger history is asked for ahead of the nodes it belongs to
		expect(STATE_PULLS.indexOf('gettriggers')).toBeLessThan(STATE_PULLS.indexOf('getnodes'));
	});

	test('the sender: one ask in place of exactly the requests the burst sends, in the same order', () => {
		const burst = body('requestFullState');
		const sent = [...burst.matchAll(/sendToPeer\(conn, \{type: '([a-z]+)'/g)].map((m) => m[1]);
		// the burst is the list itself, sent one by one (NET-05): no second hand-kept copy of the order
		expect(sent).toEqual(['getobjects', 'getstate', 'getnodes']);
		expect(burst).toContain('for (const type of STATE_PULLS) {');
		expect(burst).toContain('sendToPeer(conn, {type})');
		expect(burst.indexOf("sendToPeer(conn, {type: 'getstate'")).toBeLessThan(burst.indexOf('for (const type of STATE_PULLS) {'));
		expect(burst).toContain("if (peerHas(conn.peer, 'getstate') && myFeatures().includes('getstate')) {");
	});

	test('the late-join PUSH list is one list: the handshake and the objects reply send its rows, never a document by hand', () => {
		const a = handler.indexOf('\nconst WORLD_PUSH = Object.freeze([');
		const list = handler.slice(a, handler.indexOf('\n]);', a));
		const rows = [...list.matchAll(/\{ name: '([a-z ]+)',( late: true,)?( handshakeOnly: true,)? msgs:/g)].map((m) => m[1] + (m[2] ? ' late' : '') + (m[3] ? ' handshakeOnly' : ''));
		expect(rows).toEqual(['environment', 'music', 'sound edits', 'scene panels', 'physics', 'transport handshakeOnly', 'patch handshakeOnly', 'looks', 'bake', 'game late', 'kit late', 'kit entities late', 'behaviours late', 'torn cloth late', 'broken things late']);
		// each document is built in the list and nowhere else in the file
		for (const call of ['environmentState()', 'musicState()', 'scenePhysicsState()', 'transportState()', 'patchState()', 'scenePostStates()', 'gameStatePayload()', 'kitPayload()', 'kitEntityPayloads()', 'behaviourPayloads()'])
			expect(handler.split(call).length - 1, call).toBe(1);
		const shake = body('sendHandshake');
		const early = shake.indexOf('if (!holdContent && !joining) pushWorldRows(conn, (row) => !row.late)');
		const asks = shake.indexOf('self.requestFullState(conn');
		const late = shake.indexOf('if (!holdContent && !joining) pushWorldRows(conn, (row) => !!row.late)');
		expect(early).toBeGreaterThan(0);
		expect(asks).toBeGreaterThan(early);
		expect(late).toBeGreaterThan(asks);
		const reply = handler.slice(handler.indexOf('\nexport function pushWorldState('));
		expect(reply).toContain('pushWorldRows(conn, (row) => !row.handshakeOnly);');
	});

	test('the ask itself opens nothing: it is on the floor exactly because every kind it stands for is', () => {
		expect(isFloorMessage('getstate')).toBe(true);
		expect(STATE_PULLS.filter((t) => !isFloorMessage(t))).toEqual([]);
		expect(canApply('anybody', 'getstate')).toBe(true);
		// no gate column of its own: each kind is gated as itself (an agent page, a peer in another scene)
		expect(WIRE.getstate).toEqual({ ask: true });
	});

	test('the answer side puts each kind back through the whole dispatch chain and sends nothing itself', () => {
		const applier = body('getstate');
		expect(applier).toContain('for (const type of STATE_PULLS)');
		expect(applier).toContain('dispatch(item);');
		expect(applier).not.toMatch(/conn\.send|sendToPeer|APPLY\[|APPLY\./);
	});

	test('the shape: an ask id like getnodes, nothing else read', () => {
		expect(validateWireMessage({ type: 'getstate' })).toBe(true);
		expect(validateWireMessage({ type: 'getstate', ask: 3 })).toBe(true);
		expect(validateWireMessage({ type: 'getstate', ask: {} })).toBe(false);
	});
});
