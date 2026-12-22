// A privately opened scene: its AI activity lines stay on this machine while it is open that way and
// after the person is back in the session, until that scene is shared. (A custom node is a code node
// of its graph since NODE-06: room-scoped scene content, no mesh-wide definition list is left to hold.)
// Counterfactual for each group is stated in its name: remove the entry / the hold and the row is red.
import { wireSet } from '$lib/wire/registry.js';
import { describe, test, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { get } from 'svelte/store';
import { peers } from '../../src/stores/appStore.js';
import { agentLog, publishAgentEntry, sendAgentLogTo, shareHeldAgentLines } from '../../src/lib/agentLog.js';
import { beginPrivateOpen, privateOpenInFlight, privateSceneNow, setPrivateSceneProbe, isAgentLineHeld, takeHeldAgentLines } from '../../src/lib/privateHold.js';
import { wireSource } from './helpers/wireSource.js';

const scenesSrc = readFileSync(new URL('../../src/lib/peerScenes.js', import.meta.url), 'utf8');
const peerSrc = wireSource();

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
	for (const s of ['S', 'T', '']) takeHeldAgentLines(s);
	agentLog.set([]);
});

describe('the AI activity line is held while a scene is open privately', () => {
	const list = wireSet('heldPrivate');
	test('agentlog is the held set', () => {
		expect([...list]).toEqual(['agentlog']);
	});
	test('no definition message is left on the wire (NODE-06): nothing to hold', () => {
		expect(peerSrc).not.toMatch(/nodedef/i);
		expect(scenesSrc).not.toMatch(/nodedef/i);
	});
	test('withholdFrom refuses a held type for every peer while private', () => {
		const body = peerSrc.slice(peerSrc.indexOf('\twithholdFrom(peerId, payload) {'));
		const at = body.indexOf('if (HELD_WHILE_PRIVATE.has(payload?.type) && holdsPrivate()) return true;');
		expect(at).toBeGreaterThan(0);
		// right beside the room-scoped rule, before any per-peer reasoning: the answer does not depend on who asks
		const room = body.indexOf('if (roomScoped && holdsPrivate()) return true;');
		expect(room).toBeGreaterThan(0);
		expect(at - room).toBeGreaterThan(0);
		expect(at - room).toBeLessThan(80);
	});
	test('the direct reply does not pass withholdFrom, so it has its own check', () => {
		expect(peerSrc).toContain("if (!(hostsPrivate && HELD_WHILE_PRIVATE.has('agentlog'))) sendAgentLogTo(conn);");
		expect(peerSrc.match(/sendAgentLogTo\(/g)?.length).toBe(1);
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

// A private open holds from before its content loads: the mark is up while the load runs and gone
// when it ends either way. Counterfactual: without the mark the gates read the record alone, which
// says private only after the load.
describe('a private open in flight', () => {
	const levelsSrc = readFileSync(new URL('../../src/lib/levels.js', import.meta.url), 'utf8');
	test('the mark names the scene until it is ended, and nests', () => {
		expect(privateOpenInFlight()).toBe(false);
		expect(privateSceneNow()).toBe(null);
		const endA = beginPrivateOpen('A');
		const endB = beginPrivateOpen('B');
		expect(privateOpenInFlight()).toBe(true);
		expect(privateSceneNow()).toBe('A');
		endA();
		endA();
		expect(privateSceneNow()).toBe('B');
		endB();
		expect(privateOpenInFlight()).toBe(false);
		expect(privateSceneNow()).toBe(null);
	});
	test('an AI line written while the open is in flight is held with that scene', () => {
		fakePeer();
		const end = beginPrivateOpen('S');
		publishAgentEntry(line('early'));
		end();
		expect(isAgentLineHeld('early')).toBe(true);
		expect(takeHeldAgentLines('S')).toEqual(['early']);
	});
	test('the open sets the mark before the scene is applied and ends it in finally', () => {
		const body = levelsSrc.slice(levelsSrc.indexOf('export async function travelToLevel('));
		const begin = body.indexOf('endPrivateOpen = beginPrivateOpen(');
		const apply = body.indexOf('await applySession(payload');
		expect(begin).toBeGreaterThan(0);
		expect(begin).toBeLessThan(apply);
		const fin = body.slice(body.indexOf('} finally {'));
		expect(fin.indexOf('endPrivateOpen?.(opened)')).toBeGreaterThan(0);
		expect(fin.indexOf('endPrivateOpen?.(opened)')).toBeLessThan(260);
	// half-built content is held: the mark knows its own load, and only a written record ends it outright
	expect(body).toContain('item.name, () => isLive(job), keepLook())');
	expect(body.indexOf('opened = true;')).toBeGreaterThan(body.indexOf('currentLevel.set({'));
	});
	test('the content gates ask the mark too', () => {
		expect(scenesSrc).toContain('return holdsPrivate() || isPeerPrivate(peerId);');
		expect(scenesSrc).toContain('return amPrivate() || privateOpenInFlight();');
	});
});

describe('leaving a private scene', () => {
	test('the history empties itself then', async () => {
		const { recordEntry, undoStack, canRedo } = await import('../../src/lib/history.js');
		const { privateLeft } = await import('../../src/lib/privateHold.js');
		recordEntry(/** @type {any} */ ({ kind: 'presence', uuid: 'u', snapshot: {}, before: { present: true }, after: { present: false } }));
		expect(get(undoStack).length).toBe(1);
		privateLeft();
		expect([get(undoStack).length, get(canRedo)]).toEqual([0, false]);
	});	test('what reopens a scene by itself asks whether it is kept private', () => {
		const read = (/** @type {string} */ p) => readFileSync(new URL('../../src/lib/' + p, import.meta.url), 'utf8');
		const tool = read('ai/sceneTool.js');
		expect(tool).toContain("travelToLevel(target.hash, '', { private: keptPrivate(target.name)");
		expect(tool).toContain('travelToScene(name, { private: keptPrivate(name) })');
		expect(tool).toContain('...(secret ? { private: true } : {})');
		expect(tool).not.toContain('private: false');
		expect(read('levels.js')).toContain('travelToLevel(key, scene, { private: keptPrivate(scene) })');
	});
});
