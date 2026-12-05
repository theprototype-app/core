// @ts-nocheck — summaries built ad hoc (the checkJs rule for test fixtures)
// list-scene-repeat (GAP 5): list_scene {since} answers only what changed after a kept read; an identical read with an
// identical answer says so. The leaf on plain summaries; the tool calls run in tests/e2e/agent-list-since.cjs.
import { describe, it, expect, beforeEach } from 'vitest';
import { keepRead, sinceAnswer, countCall, noteRepeat, resetSceneSince, KEEP_READS } from '../../src/lib/ai/sceneSince.js';

const row = (uuid, name, x = 0) => ({ uuid, name, type: 'Mesh', position: [x, 0, 0] });
const scene = (...rows) => ({ objects: rows });

beforeEach(() => resetSceneSince());

describe('list_scene since', () => {
	it('a plain read carries since; the same scene keeps the same token', () => {
		const s = scene(row('a', 'A'), row('b', 'B'));
		const one = keepRead('agent', s);
		const two = keepRead('agent', scene(row('a', 'A'), row('b', 'B')));
		expect(one.since).toMatch(/^r\d+$/);
		expect(two.since).toBe(one.since);
		expect(one.objects).toEqual(s.objects);
	});
	it('nothing changed: one short line, not the scene', () => {
		const { since } = keepRead('agent', scene(row('a', 'A')));
		const ans = sinceAnswer('agent', since, scene(row('a', 'A')));
		expect(ans).toEqual({ unchanged: 'nothing changed since that read', since, count: 1 });
	});
	it('added and changed rows come whole, removed by uuid and name, and a new token', () => {
		const { since } = keepRead('agent', scene(row('a', 'A'), row('b', 'B'), row('c', 'C')));
		const ans = sinceAnswer('agent', since, scene(row('a', 'A'), row('b', 'B', 2), row('d', 'D')));
		expect(ans.added).toEqual([row('d', 'D')]);
		expect(ans.changed).toEqual([row('b', 'B', 2)]);
		expect(ans.removed).toEqual([{ uuid: 'c', name: 'C' }]);
		expect(ans.count).toBe(3);
		expect(ans.since).not.toBe(since);
		expect(ans.objects).toBeUndefined();
		// the new token reads from there on
		expect(sinceAnswer('agent', ans.since, scene(row('a', 'A'), row('b', 'B', 2), row('d', 'D'))).unchanged).toBeTruthy();
	});
	it('a scene-wide change (joints, layers, behaviours) is in the answer', () => {
		const { since } = keepRead('agent', { ...scene(row('a', 'A')), joints: [] });
		const ans = sinceAnswer('agent', since, { ...scene(row('a', 'A')), joints: [{ id: 'j', kind: 'weld', a: 'a', b: 'a' }] });
		expect(ans.joints).toHaveLength(1);
		expect(ans.unchanged).toBeUndefined();
	});
	it('an unknown or forgotten token answers the whole scene with a note, never an error', () => {
		const first = keepRead('agent', scene(row('a', 'A'))).since;
		for (let i = 0; i < KEEP_READS; i++) keepRead('agent', scene(row('a', 'A', i + 1)));
		const ans = sinceAnswer('agent', first, scene(row('a', 'A', 9)));
		expect(ans.note).toMatch(/not one of your last 3 reads/);
		expect(ans.objects).toEqual([row('a', 'A', 9)]);
		expect(ans.error).toBeUndefined();
		expect(sinceAnswer('agent', 'nope', scene()).note).toBeTruthy();
	});
	it('tokens are per caller: another AI\'s token is not yours', () => {
		const mine = keepRead('agent', scene(row('a', 'A'))).since;
		expect(sinceAnswer('connector:other', mine, scene(row('a', 'A'))).note).toBeTruthy();
	});
	it('a read cut short keeps every row for the diff', () => {
		const full = scene(row('a', 'A'), row('b', 'B'));
		const out = keepRead('agent', { objects: [row('a', 'A')], truncated: 1 }, () => full);
		expect(out.objects).toHaveLength(1);
		expect(sinceAnswer('agent', out.since, full).unchanged).toBeTruthy();
	});
});

describe('repeat note', () => {
	it('an identical read with an identical answer says how many calls ago, and is never refused', () => {
		const ans = { objects: [row('a', 'A')], since: 'r1' };
		countCall('agent');
		expect(noteRepeat('agent', 'list_scene', {}, ans)).toBe(ans);
		countCall('agent');
		countCall('agent');
		countCall('agent');
		const again = noteRepeat('agent', 'list_scene', {}, { ...ans });
		expect(again.repeat).toBe('same answer as your identical read 3 calls ago: the scene reads the same');
		expect(again.objects).toEqual(ans.objects);
		countCall('agent');
		expect(noteRepeat('agent', 'list_scene', {}, { ...ans }).repeat).toMatch(/1 call ago/);
	});
	it('a changed answer, other arguments, another caller or an error carry no note', () => {
		const ans = { objects: [row('a', 'A')] };
		noteRepeat('agent', 'list_scene', {}, ans);
		countCall('agent');
		expect(noteRepeat('agent', 'list_scene', {}, { objects: [row('a', 'A', 1)] }).repeat).toBeUndefined();
		expect(noteRepeat('agent', 'list_scene', { brief: true }, ans).repeat).toBeUndefined();
		expect(noteRepeat('other', 'list_scene', {}, ans).repeat).toBeUndefined();
		const err = { error: 'x' };
		noteRepeat('agent', 'list_scene', { flow: 'q' }, err);
		expect(noteRepeat('agent', 'list_scene', { flow: 'q' }, err)).toBe(err);
	});
});

describe('fw-mcp-enhance M6: who called, how long ago', () => {
	it('answers the kind only, the newest call per kind', async () => {
		const { countCall, callerAges } = await import('../../src/lib/ai/sceneSince.js');
		countCall('connector:Some App');
		countCall('connector:Other App');
		countCall('');
		const rows = callerAges(Date.now() + 12_000);
		const conn = rows.find((r) => r.kind === 'connector');
		expect(conn?.calls).toBeGreaterThanOrEqual(2);
		expect(conn?.lastCallAgo).toBe(12);
		expect(rows.some((r) => r.kind === 'agent')).toBe(true);
		expect(JSON.stringify(rows)).not.toMatch(/Some App|Other App/);
	});
});
