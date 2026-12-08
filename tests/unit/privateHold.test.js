// A privately opened scene: its custom node definitions and AI activity lines stay on this machine
// while it is open that way and after the person is back in the session, until that scene is shared.
// Counterfactual for each group is stated in its name: remove the entry / the hold and the row is red.
import { describe, test, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { customNodeDefs } from '../../src/stores/flowStore.js';
import { peers } from '../../src/stores/appStore.js';
import { saveNodeDef, sendNodeDefs, customNodeDefsRestore, holdSceneNodeDefs, unholdSceneNodeDefs, shareHeldNodeDefs } from '../../src/lib/customNodes.js';
import { agentLog, publishAgentEntry, sendAgentLogTo, shareHeldAgentLines } from '../../src/lib/agentLog.js';
import { setPrivateSceneProbe, isNodeDefHeld, isAgentLineHeld, takeHeldNodeDefs, takeHeldAgentLines } from '../../src/lib/privateHold.js';

const peerSrc = readFileSync(new URL('../../src/lib/peerHandler.svelte.js', import.meta.url), 'utf8');
const scenesSrc = readFileSync(new URL('../../src/lib/peerScenes.js', import.meta.url), 'utf8');

const def = (/** @type {string} */ id) => ({ id, name: 'N ' + id, params: [], code: 'object.position.y = 1;' });
const line = (/** @type {string} */ id) => ({ id, peer: 'me', name: 'App (connector)', tool: 'create_objects', text: 'Added ' + id, uuids: [], at: 1, ok: true, undoable: false });

/** a stand-in peer: records broadcasts and what goes down one open connection */
function fakePeer() {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const direct = [];
	const conn = { open: true, send: (/** @type {any} */ m) => direct.push(m) };
	peers.set(/** @type {any} */ ({ send: (/** @type {any} */ m) => sent.push(m), connections: { a: conn } }));
	return { sent, direct, conn };
}
/** @type {string | null} */
let privateScene = null;

beforeEach(() => {
	privateScene = null;
	setPrivateSceneProbe(() => privateScene);
	for (const s of ['S', 'T', '']) {
		takeHeldNodeDefs(s);
		takeHeldAgentLines(s);
	}
	customNodeDefs.set([]);
	agentLog.set([]);
});

describe('the four types are held while a scene is open privately', () => {
	const held = scenesSrc.slice(scenesSrc.indexOf('export const HELD_WHILE_PRIVATE'));
	const list = held.slice(held.indexOf('['), held.indexOf(']') + 1);
	test.each(['nodedef', 'nodedefs', 'nodedefdelete', 'agentlog'])('%s is in the held set', (type) => {
		expect(JSON.parse(list.replaceAll("'", '"'))).toContain(type);
	});
	test('withholdFrom refuses a held type for every peer while private', () => {
		const body = peerSrc.slice(peerSrc.indexOf('\twithholdFrom(peerId, payload) {'));
		const at = body.indexOf('if (HELD_WHILE_PRIVATE.has(payload?.type) && amPrivate()) return true;');
		expect(at).toBeGreaterThan(0);
		// right beside the room-scoped rule, before any per-peer reasoning: the answer does not depend on who asks
		const room = body.indexOf('if (roomScoped && amPrivate()) return true;');
		expect(room).toBeGreaterThan(0);
		expect(at - room).toBeGreaterThan(0);
		expect(at - room).toBeLessThan(80);
	});
	test('the direct replies do not pass withholdFrom, so each has its own check', () => {
		expect(peerSrc).toContain("if (!(amPrivate() && HELD_WHILE_PRIVATE.has('nodedefs'))) sendNodeDefs(data.sender);");
		expect(peerSrc).toContain("if (!(hostsPrivate && HELD_WHILE_PRIVATE.has('agentlog'))) sendAgentLogTo(conn);");
		expect(peerSrc.match(/sendNodeDefs\(/g)?.length).toBe(1);
		expect(peerSrc.match(/sendAgentLogTo\(/g)?.length).toBe(1);
	});
});

describe('custom node definitions of a privately opened scene', () => {
	test('an open definition is answered (the control)', () => {
		const { direct } = fakePeer();
		saveNodeDef(def('open'));
		sendNodeDefs('a');
		expect(direct[0]?.defs.map((/** @type {any} */ d) => d.id)).toEqual(['open']);
	});
	test('held by the private open: left out of the answer, also after the scene is left', () => {
		const { direct } = fakePeer();
		saveNodeDef(def('open'));
		customNodeDefsRestore([def('p1')]); // the load itself runs before the scene is marked private
		holdSceneNodeDefs([def('p1')], 'S');
		privateScene = null; // back in the session, not shared
		sendNodeDefs('a');
		expect(direct[0]?.defs.map((/** @type {any} */ d) => d.id)).toEqual(['open']);
	});
	test('saved while private: held; nothing is sent when every definition is held', () => {
		const { direct } = fakePeer();
		privateScene = 'S';
		saveNodeDef(def('p2'));
		privateScene = null;
		expect(isNodeDefHeld('p2')).toBe(true);
		sendNodeDefs('a');
		expect(direct).toEqual([]);
	});
	test('Share sends the shared scene\'s definitions and only those', () => {
		const { sent } = fakePeer();
		privateScene = 'S';
		saveNodeDef(def('s1'));
		privateScene = 'T';
		saveNodeDef(def('t1'));
		privateScene = null;
		sent.length = 0;
		expect(shareHeldNodeDefs('S')).toBe(1);
		expect(sent).toEqual([{ type: 'nodedefs', defs: [def('s1')] }]);
		expect(isNodeDefHeld('s1')).toBe(false);
		expect(isNodeDefHeld('t1')).toBe(true);
	});
	test('the same scene opened openly, or the definition saved in the session, ends the hold', () => {
		fakePeer();
		holdSceneNodeDefs([def('p1'), def('p2')], 'S');
		unholdSceneNodeDefs([def('p1')]);
		saveNodeDef(def('p2'));
		expect(isNodeDefHeld('p1') || isNodeDefHeld('p2')).toBe(false);
	});
});

describe('AI activity lines written in a privately opened scene', () => {
	test('a line written openly is in the late joiner\'s share (the control)', () => {
		const { direct, conn } = fakePeer();
		publishAgentEntry(line('me:1'));
		sendAgentLogTo(conn);
		expect(direct[0]?.entries.map((/** @type {any} */ e) => e.id)).toEqual(['me:1']);
	});
	test('a line written while private is not, also after the scene is left', () => {
		const { direct, conn } = fakePeer();
		publishAgentEntry(line('me:1'));
		privateScene = 'S';
		publishAgentEntry(line('me:2'));
		privateScene = null;
		expect(get(agentLog).length).toBe(2); // it still shows here
		expect(isAgentLineHeld('me:2')).toBe(true);
		sendAgentLogTo(conn);
		expect(direct[0]?.entries.map((/** @type {any} */ e) => e.id)).toEqual(['me:1']);
	});
	test('Share sends the shared scene\'s lines and only those', () => {
		const { sent } = fakePeer();
		privateScene = 'S';
		publishAgentEntry(line('me:2'));
		privateScene = 'T';
		publishAgentEntry(line('me:3'));
		privateScene = null;
		sent.length = 0;
		expect(shareHeldAgentLines('S')).toBe(1);
		expect(sent.map((m) => [m.type, m.entries.map((/** @type {any} */ e) => e.id)])).toEqual([['agentlog', ['me:2']]]);
		expect(isAgentLineHeld('me:3')).toBe(true);
	});
});
