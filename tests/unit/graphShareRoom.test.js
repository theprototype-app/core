// Graphs and the node library go only to peers the room allows: a scene open privately sends no
// graphs (also not one queued while a connection was still opening), a library share asks the same
// per-peer rules a broadcast does, and the join handshake names no library while private.
// Counterfactual for each row is its twin: the same call with the scene shared, or the peer allowed, delivers.
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { flowGraphs, SCENE_GRAPH } from '../../src/stores/flowStore.js';
import { peers } from '../../src/stores/appStore.js';
import { sendNodes, shareNodeLibrary } from '../../src/lib/nodesHandler.js';
import { setPrivateSceneProbe } from '../../src/lib/privateHold.js';
import { handshakeSource } from './helpers/wireSource.js';

const peerSrc = handshakeSource(); // NET-14: the join handshake is wire/handshake.js

/** @type {string | null} */
let privateScene = null;
/** @param {string[]} ids @param {(peerId: string, payload: any) => boolean} [withholdFrom] */
function fakePeer(ids, withholdFrom) {
	/** @type {Record<string, any>} */ const connections = {};
	/** @type {Record<string, any[]>} */ const got = {};
	for (const id of ids) {
		got[id] = [];
		connections[id] = { open: true, send: (/** @type {any} */ m) => got[id].push(m) };
	}
	peers.set(/** @type {any} */ ({ connections, peer: { id: 'me' }, ...(withholdFrom ? { withholdFrom } : {}) }));
	return { connections, got };
}
const graphsOf = (/** @type {any[]} */ list) => list.filter((m) => m?.type === 'nodes');

beforeEach(() => {
	privateScene = null;
	setPrivateSceneProbe(() => privateScene);
	flowGraphs.set(/** @type {any} */ ({ [SCENE_GRAPH]: { nodes: [{ id: 'n1', type: 'script', position: { x: 0, y: 0 }, data: { code: 'MARK' } }], edges: [] } }));
	vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	setPrivateSceneProbe(() => null);
	flowGraphs.set(/** @type {any} */ ({}));
	peers.set(/** @type {any} */ (null));
});

describe('a private scene sends no graphs', () => {
	test('shared: a snapshot is delivered', () => {
		const { got } = fakePeer(['a']);
		sendNodes('a');
		expect(graphsOf(got.a)).toHaveLength(1);
		expect(JSON.stringify(got.a)).toContain('MARK');
	});
	test('private: nothing is sent', () => {
		const { got } = fakePeer(['a']);
		privateScene = 'mine';
		sendNodes('a');
		expect(got.a).toEqual([]);
	});
	test('a snapshot queued while the connection opens is judged when it goes', () => {
		vi.useFakeTimers();
		const { connections, got } = fakePeer(['a', 'b']);
		connections.a.open = false;
		connections.b.open = false;
		sendNodes('b'); // the twin: stays shared, is delivered once open
		connections.b.open = true;
		vi.advanceTimersByTime(600);
		expect(graphsOf(got.b)).toHaveLength(1);
		sendNodes('a');
		privateScene = 'mine';
		connections.a.open = true;
		vi.advanceTimersByTime(11000);
		expect(got.a).toEqual([]);
	});
});

describe('a library share obeys the per-peer rules', () => {
	test('only a peer the room allows gets it', () => {
		/** @type {any[]} */ const asked = [];
		const { got } = fakePeer(['here', 'elsewhere'], (peerId, payload) => (asked.push([peerId, payload?.type]), peerId === 'elsewhere'));
		shareNodeLibrary();
		expect(graphsOf(got.here)).toHaveLength(1);
		expect(got.elsewhere).toEqual([]);
		expect(asked).toEqual([['here', 'nodes'], ['elsewhere', 'nodes']]);
	});
	test('private: nobody gets it', () => {
		const { got } = fakePeer(['here', 'there'], () => false);
		privateScene = 'mine';
		shareNodeLibrary();
		expect(got.here).toEqual([]);
		expect(got.there).toEqual([]);
	});
});

test('the join handshake names the library only when the scene is shared', () => {
	const line = peerSrc.split('\n').find((l) => l.includes("type: 'modules'") && l.includes('sendToPeer(conn'));
	expect(line).toBeTruthy();
	expect(line).toContain('...(hostsPrivate ? {} : { libraryDigest: myLibraryDigest() })');
	expect(/** @type {string} */ (line).replace('{ libraryDigest: myLibraryDigest() }', '')).not.toContain('libraryDigest');
});
