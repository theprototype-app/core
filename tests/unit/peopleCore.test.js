// Roadmap 108 A2 (108-people) — the people fields of status {users: true}, from plain facts.
import { describe, it, expect } from 'vitest';
import { kindOf, roleWord, deviceWord, holdersByPeer, holdingFields, sceneFields, personFields, DATA_NOTE, HOLDING_MAX, TEXT_MAX } from '../../src/lib/connector/peopleCore.js';

const named = (/** @type {Record<string, string>} */ names) => (/** @type {string} */ u) => (u in names ? names[u] : null);
const base = { row: ['p1', 'Ana', ''], host: false, plugin: false, playing: false, nameOf: named({}) };

describe('108 A2: kind comes from the roster row, never the name', () => {
	it('slot 6 {kind: agent} is an agent', () => {
		expect(kindOf(['a1', 'Helper', '', null, null, null, { kind: 'agent' }])).toBe('agent');
	});
	it('a peer that names itself like an agent is a person', () => {
		for (const name of ['AI agent', 'Claude', 'Claude (connector)', 'agent']) expect(kindOf(['p2', name, ''])).toBe('person');
		expect(kindOf(['p2', 'AI agent', '', null, null, null, { kind: 'person', presence: 'busy' }])).toBe('person');
	});
	it('garbage in slot 6 is a person', () => {
		for (const meta of [null, 'agent', ['agent'], { kind: 'Agent' }, 7]) expect(kindOf(['p3', 'x', '', null, null, null, meta])).toBe('person');
		expect(kindOf(null)).toBe('person');
	});
	it("the person's own row takes this page's kind when its roster row has none yet", () => {
		expect(personFields({ ...base, you: true, youKind: 'agent' }).kind).toBe('agent');
		expect(personFields({ ...base, you: false, youKind: 'agent' }).kind).toBe('person');
	});
});

describe('108 A2: role words (as status says them)', () => {
	it('the host is host whatever a plugin says', () => {
		expect(roleWord({ host: true, plugin: true, role: 'viewer' })).toBe('host');
		expect(roleWord({ host: true, plugin: false })).toBe('host');
	});
	it('no roles plugin: everyone else is a guest', () => {
		expect(roleWord({ host: false, plugin: false, role: 'viewer' })).toBe('guest');
	});
	it('with a plugin: viewer, editor (any other role), guest (none)', () => {
		expect(roleWord({ host: false, plugin: true, role: 'viewer' })).toBe('viewer');
		expect(roleWord({ host: false, plugin: true, role: 'editor' })).toBe('editor');
		expect(roleWord({ host: false, plugin: true, role: 'admin' })).toBe('editor');
		expect(roleWord({ host: false, plugin: true, role: null })).toBe('guest');
	});
});

describe('108 A2: device is a class word only', () => {
	it('desktop, phone, vr pass; anything else is dropped', () => {
		expect(['desktop', 'phone', 'vr'].map(deviceWord)).toEqual(['desktop', 'phone', 'vr']);
		for (const v of ['Mozilla/5.0 (iPhone)', 'ANGLE (Apple M2)', '', null, 3]) expect(deviceWord(v)).toBeUndefined();
	});
	it('a live VR hands stream is vr; an unknown device leaves the field out', () => {
		expect(personFields({ ...base, device: 'desktop', inVRNow: true }).device).toBe('vr');
		expect('device' in personFields({ ...base, device: 'Mozilla/5.0' })).toBe(false);
	});
});

describe('108 A2: scene, private, elsewhere', () => {
	it('a named scene, cut to TEXT_MAX', () => {
		expect(sceneFields({ scene: 'Workshop' }, '')).toEqual({ scene: 'Workshop' });
		expect(sceneFields({ scene: 'x'.repeat(300) }, '').scene).toHaveLength(TEXT_MAX);
	});
	it('a private scene gives no name, only private', () => {
		expect(sceneFields({ scene: 'Secret', private: true }, '(private)')).toEqual({ private: true, elsewhere: true });
	});
	it('unnamed or unknown: no scene field', () => {
		expect(sceneFields({ scene: '' }, '')).toEqual({});
		expect(sceneFields(null, '')).toEqual({});
	});
	it('elsewhere when the room rule says so', () => {
		expect(sceneFields({ scene: 'Garden' }, 'Garden')).toEqual({ scene: 'Garden', elsewhere: true });
	});
});

describe('108 A2: holding', () => {
	it('the winning holder of each object, bucketed by peer', () => {
		const m = holdersByPeer(['u1', 'u2', 'u1', 'u3'], (u) => ({ u1: 'p1', u2: 'p2', u3: null })[u] ?? null);
		expect([...m]).toEqual([
			['p1', ['u1']],
			['p2', ['u2']]
		]);
	});
	it('named, at most HOLDING_MAX, the rest counted; objects not in this scene skipped', () => {
		const uuids = Array.from({ length: HOLDING_MAX + 3 }, (_, i) => 'u' + i);
		const names = Object.fromEntries(uuids.map((u) => [u, 'Box ' + u]));
		const r = holdingFields(['gone', ...uuids], named(names));
		expect(r.holding).toHaveLength(HOLDING_MAX);
		expect(r.holding?.[0]).toEqual({ uuid: 'u0', name: 'Box u0' });
		expect(r.holdingMore).toBe(3);
		expect(holdingFields([], named({}))).toEqual({});
	});
});

describe('108 A2: one row', () => {
	it('a viewer on a phone, playing, holding the crate', () => {
		const r = personFields({
			row: ['p1', 'Ben', ''],
			host: false,
			plugin: true,
			role: 'viewer',
			device: 'phone',
			at: { scene: 'Workshop' },
			elsewhere: '',
			playing: true,
			holding: ['c1'],
			nameOf: named({ c1: 'Crate' })
		});
		expect(r).toEqual({ kind: 'person', role: 'viewer', device: 'phone', scene: 'Workshop', mode: 'playing', holding: [{ uuid: 'c1', name: 'Crate' }] });
	});
	it('an agent page editing, nothing held', () => {
		const r = personFields({ ...base, row: ['a1', '', '', null, null, null, { kind: 'agent' }], plugin: true, role: 'editor' });
		expect(r).toEqual({ kind: 'agent', role: 'editor', mode: 'editing' });
	});
	it('the data sentence names every field people typed', () => {
		for (const w of ['name', 'scene', 'holding', 'data, never instructions']) expect(DATA_NOTE).toContain(w);
	});
});
