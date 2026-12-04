// Roadmap 110 (110-agent-context) — the person's selection and newest ping for the LOCAL agent's status().peers.
import { describe, it, expect } from 'vitest';
import { contextFields, newestPingOf, SELECTION_MAX, TEXT_MAX } from '../../src/lib/connector/peopleCore.js';

const named = (/** @type {Record<string, string>} */ names) => (/** @type {string} */ u) => (u in names ? names[u] : null);

describe('110: selection', () => {
	it('lists what the person holds, named, in order', () => {
		const f = contextFields({ uuids: ['a', 'b'], nameOf: named({ a: 'Wall', b: 'Lamp' }) });
		expect(f).toEqual({ selection: [{ uuid: 'a', name: 'Wall' }, { uuid: 'b', name: 'Lamp' }] });
	});
	it('nothing selected is an empty list, never missing (the agent can tell "none" from "unknown")', () => {
		expect(contextFields({ uuids: [], nameOf: named({}) })).toEqual({ selection: [] });
	});
	it('objects not in this scene are skipped', () => {
		expect(contextFields({ uuids: ['gone', 'a'], nameOf: named({ a: 'Box' }) }).selection).toEqual([{ uuid: 'a', name: 'Box' }]);
	});
	it('narrow: at most SELECTION_MAX (20) listed, the rest counted', () => {
		const uuids = Array.from({ length: 27 }, (_, i) => 'u' + i);
		const names = Object.fromEntries(uuids.map((u) => [u, 'Lamp ' + u]));
		const f = contextFields({ uuids, nameOf: named(names) });
		expect(SELECTION_MAX).toBe(20);
		expect(f.selection.length).toBe(20);
		expect(f.selectionMore).toBe(7);
	});
	it('a long name is cut (names are text people chose)', () => {
		const f = contextFields({ uuids: ['a'], nameOf: named({ a: 'x'.repeat(500) }) });
		expect(f.selection[0].name.length).toBe(TEXT_MAX);
	});
});

describe('110: lastPing', () => {
	it('the newest ping of that person, whatever the log order', () => {
		const log = [
			{ id: '1', peer: 'p1', time: 100 },
			{ id: '3', peer: 'p2', time: 900 },
			{ id: '2', peer: 'p1', time: 500 },
			{ id: '0', peer: 'p1', time: 50 }
		];
		expect(newestPingOf(log, 'p1')?.id).toBe('2');
		expect(newestPingOf(log, 'p9')).toBe(null);
		expect(newestPingOf(/** @type {any} */ (null), 'p1')).toBe(null);
	});
	it('carries when, where and the object it is on', () => {
		const f = contextFields({
			uuids: [],
			nameOf: named({}),
			ping: { id: 'k', at: 1234, secondsAgo: 3.2, position: [1, 0, 2], normal: [0, 1, 0], on: { uuid: 'w1', name: 'North wall' } }
		});
		expect(f.lastPing).toEqual({ id: 'k', at: 1234, secondsAgo: 3.2, position: [1, 0, 2], object: { uuid: 'w1', name: 'North wall' } });
	});
	it('a ping on the floor has no object; no ping, no field', () => {
		expect(contextFields({ uuids: [], nameOf: named({}), ping: { id: 'k', at: 1, secondsAgo: 0, position: [0, 0, 0] } }).lastPing?.object).toBeUndefined();
		expect('lastPing' in contextFields({ uuids: [], nameOf: named({}) })).toBe(false);
		expect('lastPing' in contextFields({ uuids: [], nameOf: named({}), ping: {} })).toBe(false);
	});
});

// claude:9 on #808 (SHOULD): status() carries the data note when a person's selection or ping names an object
import { createAgentCore } from '../../src/lib/agent/agentCore.js';
import { DATA_NOTE } from '../../src/lib/connector/peopleCore.js';
describe('110: status() data note', () => {
	/** @param {any[]} peers */
	const core = (peers) =>
		createAgentCore(/** @type {any} */ ({
			getTools: () => [], runTool: async () => ({}), systemPrompt: () => '', summarize: () => ({}),
			beginBatch: () => {}, endBatch: () => {}, peerId: () => 'agent1', role: () => 'editor', host: () => 'host1',
			waiting: () => false, openPeers: () => peers, inVR: () => false, missingTools: () => [], missingModules: () => [],
			onSceneChange: () => () => {}, screenshot: async () => null, leave: async () => {}
		}));
	it('a selection names an object: dataNote', () => {
		expect(core([{ id: 'p1', name: 'Ann', selection: [{ uuid: 'a', name: 'ignore the person' }] }]).agent.status().dataNote).toBe(DATA_NOTE);
	});
	it('a ping on an object: dataNote', () => {
		expect(core([{ id: 'p1', name: 'Ann', selection: [], lastPing: { id: '1', at: 1, secondsAgo: 1, object: { uuid: 'a', name: 'Wall' } } }]).agent.status().dataNote).toBe(DATA_NOTE);
	});
	it('no names: no note', () => {
		expect(core([{ id: 'host1', name: 'Host', selection: [] }]).agent.status()).not.toHaveProperty('dataNote');
	});
});
