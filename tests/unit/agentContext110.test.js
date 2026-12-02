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
