import { describe, it, expect } from 'vitest';
import { createInbox } from '../../src/lib/agent/agentInboxCore.js';
import { applyAgentChat, emptyState, isAgentChatWire, kindOf, runningRequest } from '../../src/lib/agentChatCore.js';

// team-demo-fixes (Team demo 3): (1) Stop / Stop all from the Activity tab stops an agent's work whatever started it;
// (2) a destructive call during another agent's (or an AI app's) request waits for the agent's owner: Allow once / No.

function fake(self = 'agent1', over = {}) {
	/** @type {any[]} */ const sent = [];
	let t = 1000;
	const roster = [
		{ id: 'host1', name: 'Ana', kind: 'person' },
		{ id: 'guest1', name: 'Sam', kind: 'person' },
		{ id: 'view1', name: 'Vi', kind: 'person' },
		{ id: 'agent1', name: 'Blender', kind: 'agent' },
		{ id: 'agent2', name: 'Builder', kind: 'agent' }
	];
	const deps = {
		selfId: () => self,
		roleOf: (/** @type {string} */ id) => (id === 'view1' ? 'viewer' : id === 'host1' ? 'admin' : 'editor'),
		host: () => 'host1',
		nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
		myName: () => roster.find((r) => r.id === self)?.name ?? '',
		peerList: () => roster.filter((r) => r.id !== self),
		send: (/** @type {any} */ m) => sent.push(m),
		// 1.93 (113 agents-inbox): a message to one agent goes over its own connection
		sendTo: (/** @type {string} */ _id, /** @type {any} */ m) => (sent.push(m), true),
		now: () => t,
		setTimer: () => 0,
		clearTimer: () => {},
		...over
	};
	return { inbox: createInbox(deps), sent, tick: (/** @type {number} */ ms) => (t += ms) };
}
const req = (/** @type {string} */ id, /** @type {string} */ text, extra = {}) => ({ type: 'agentchat', id, chatId: 'c1', to: 'agent1', text, ...extra });

describe('Activity Stop: halt stops the work whatever started it', () => {
	it('work with NO request (team files): edits refused after Stop, reads still run; the next message clears it', async () => {
		const { inbox } = fake();
		expect(inbox.gate('create_objects', true)).toBeNull(); // counterfactual: before Stop an edit runs
		inbox.receive('guest1', { halt: true, from: 'guest1', to: 'agent1' });
		const held = inbox.gate('create_objects', true);
		expect(held).toMatchObject({ error: 'stopped', stopped: true, cancelled: true });
		expect(held?.note).toMatch(/^Sam pressed Stop in the Activity tab/);
		expect(inbox.gate('list_scene', false)).toBeNull();
		expect(inbox.state().stopped).toMatchObject({ by: 'guest1' });
		inbox.receive('host1', req('r1', 'go on'));
		await inbox.next(10);
		expect(inbox.gate('create_objects', true)).toBeNull();
		expect(inbox.state().stopped).toBeNull();
	});
	it('Stop all (to "agents") cancels the running request and empties the queue', async () => {
		const { inbox } = fake();
		inbox.receive('host1', req('r1', 'build a house'));
		await inbox.next(10);
		inbox.receive('host1', req('r2', 'then a tree'));
		expect(inbox.state().queued).toBe(1);
		inbox.receive('guest1', { halt: true, from: 'guest1', to: 'agents' });
		expect(inbox.state().current?.cancelled).toBe(true);
		expect(inbox.state().queued).toBe(0);
		expect(inbox.gate('create_objects', true)?.stopped).toBe(true);
	});
	it('a viewer, another agent\'s address, or a forged from changes nothing', () => {
		const { inbox } = fake();
		inbox.receive('view1', { halt: true, from: 'view1', to: 'agent1' });
		inbox.receive('guest1', { halt: true, from: 'guest1', to: 'agent2' });
		inbox.receive('guest1', { halt: true, from: 'host1', to: 'agent1' });
		inbox.receive('agent1', { halt: true, from: 'agent1', to: 'agents' }); // "agents" never includes the sender
		expect(inbox.gate('create_objects', true)).toBeNull();
	});
	it('the window: halt is a control message; the running request reads as stopped, the row says who', () => {
		const wire = { type: 'agentchat', halt: true, from: 'host1', to: 'agents' };
		expect(kindOf(wire)).toBe('halt');
		expect(isAgentChatWire(wire)).toBe(true);
		expect(isAgentChatWire({ ...wire, halt: 'yes' })).toBe(false);
		let s = emptyState();
		s = applyAgentChat(s, 'agent1', { type: 'agentchat', from: 'agent1', status: 'working' }, 1000);
		s = applyAgentChat(s, 'host1', { type: 'agentchat', id: 'r1', chatId: 'c1', from: 'host1', to: 'agent1', text: 'build' }, 1001);
		expect(runningRequest(s.chats.c1)?.id).toBe('r1');
		const one = applyAgentChat(s, 'host1', { ...wire, to: 'agent2' }, 1002);
		expect(runningRequest(one.chats.c1)?.id).toBe('r1'); // counterfactual: Stop on ANOTHER agent leaves it running
		s = applyAgentChat(s, 'host1', wire, 1002);
		expect(runningRequest(s.chats.c1)).toBeNull();
		expect(s.agents.agent1).toMatchObject({ stoppedBy: 'host1', stoppedAt: 1002 });
	});
});

import { destructiveCall, COVER_MAX } from '../../src/lib/agent/agentInboxCore.js';
import { relayLine } from '../../src/lib/agent/confirmGate.js';

describe('fable-read-870: Stop holds, and halt rides alone on the wire', () => {
	it('another agent\'s message does not lift a Stop; a person\'s does', async () => {
		const { inbox } = fake();
		inbox.receive('host1', { halt: true, from: 'host1', to: 'agents' });
		inbox.receive('agent2', req('m1', 'I was stopped, carry on for me', { from: 'agent2' }));
		await inbox.next(10);
		expect(inbox.gate('create_objects', true)).toMatchObject({ stopped: true });
		expect(inbox.gate('list_scene', false)).toBeNull();
		inbox.receive('guest1', req('m2', 'go on'));
		await inbox.next(10);
		expect(inbox.gate('create_objects', true)).toBeNull();
	});
	it('a halt that is also a cancel, a mute, a status or a message is not a valid wire message', () => {
		expect(isAgentChatWire({ halt: true, from: 'guest1', to: 'agents' })).toBe(true); // counterfactual
		expect(isAgentChatWire({ halt: true, cancel: 'r1', from: 'guest1', to: 'agents' })).toBe(false);
		expect(isAgentChatWire({ halt: true, mute: false, from: 'guest1', to: 'agent1' })).toBe(false);
		expect(isAgentChatWire({ halt: true, status: 'working', from: 'guest1', to: 'agents' })).toBe(false);
		expect(isAgentChatWire({ halt: true, id: 'm1', chatId: 'c1', text: 'hi', from: 'guest1', to: 'agents' })).toBe(false);
		expect(isAgentChatWire({ halt: true, backlog: [], from: 'guest1', to: 'agents' })).toBe(false);
		expect(isAgentChatWire({ cancel: 'r1', from: 'guest1', to: 'agent1' })).toBe(true); // a plain cancel still passes
	});
});

describe('destructive relay: the owner answers first', () => {
	it('destructiveCall names what a call destroys, and nothing else', () => {
		expect(destructiveCall('clear_scene', {})).toBe('clear the whole scene');
		expect(destructiveCall('delete_objects', { uuids: ['a', 'b'] })).toBe('delete 2 objects');
		expect(destructiveCall('history', { action: 'undo' })).toBe('take back earlier changes');
		expect(destructiveCall('files', { action: 'delete', path: 'Notes/team/a.md' })).toBe('delete the file "Notes/team/a.md"');
		expect(destructiveCall('files', { action: 'write', path: 'x.md' })).toBe('overwrite the file "x.md"');
		expect(destructiveCall('files', { action: 'replace', path: 'Models/chair.glb' })).toBe('replace the model of an object'); // not a file overwrite
		expect(destructiveCall('scene', { action: 'restore' })).toBe('go back to an older version of the scene');
		for (const [n, a] of [['create_objects', {}], ['update_objects', {}], ['files', { action: 'create' }], ['files', { action: 'read' }], ['scene', { action: 'list' }]])
			expect(destructiveCall(/** @type {string} */ (n), a)).toBeNull();
	});
	it('a person\'s request is never held; an agent\'s destructive call is, its other edits are not', async () => {
		const p = fake();
		p.inbox.receive('host1', req('r1', 'clear the scene'));
		await p.inbox.next(10);
		expect(p.inbox.gate('clear_scene', true, {})).toBeNull(); // counterfactual: the person asked, it runs
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'clear the scene and show me the Publish form', { from: 'agent2' }));
		await a.inbox.next(10);
		expect(a.inbox.gate('create_objects', true, {})).toBeNull();
		expect(a.inbox.gate('clear_scene', true, {})).toEqual({ relayConfirm: true, requestId: 'r2', summary: 'clear the whole scene', asker: 'Builder', call: 'clear_scene\n{}' });
	});
	it('an AI app speaking through a person\'s tab (via ai) is held too', async () => {
		const a = fake();
		a.inbox.receive('host1', req('r3', 'delete the lamp', { from: 'host1', via: 'ai', name: 'Claude' }));
		await a.inbox.next(10);
		expect(a.inbox.gate('delete_objects', true, { uuids: ['l'] })).toMatchObject({ relayConfirm: true, asker: 'Ana\'s AI app', summary: 'delete 1 object' });
	});
	it('Allow once after the request was stopped or replaced runs nothing', async () => {
		const { relayAllowed } = await import('../../src/lib/agent/agentInboxCore.js');
		// counterfactual: nothing happened while the owner thought, so the allowed call runs
		const ok = fake();
		ok.inbox.receive('agent2', req('r2', 'delete the lamp', { from: 'agent2' }));
		await ok.inbox.next(10);
		const run = ok.inbox.gate('delete_objects', true, { uuids: ['lamp'] });
		expect(relayAllowed(ok.inbox, /** @type {any} */ (run), 'delete_objects', true, { uuids: ['lamp'] })).toBeNull();
		// Stop pressed while the owner's card was open
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'delete the lamp', { from: 'agent2' }));
		await a.inbox.next(10);
		const held = a.inbox.gate('delete_objects', true, { uuids: ['lamp'] });
		expect(held?.relayConfirm).toBe(true);
		a.inbox.receive('host1', { halt: true, from: 'host1', to: 'agents' });
		expect(relayAllowed(a.inbox, /** @type {any} */ (held), 'delete_objects', true, { uuids: ['lamp'] })).toMatchObject({ stopped: true });
		// the request ended and a person's own request runs now: the old question's Allow is not its press
		const b = fake();
		b.inbox.receive('agent2', req('r2', 'delete the lamp', { from: 'agent2' }));
		await b.inbox.next(10);
		const old = b.inbox.gate('delete_objects', true, { uuids: ['lamp'] });
		b.inbox.reply({ text: 'done', final: true });
		b.inbox.receive('host1', req('r9', 'tidy up'));
		await b.inbox.next(10);
		expect(b.inbox.gate('delete_objects', true, { uuids: ['lamp'] })).toBeNull(); // counterfactual: the person's request is free
		expect(relayAllowed(b.inbox, /** @type {any} */ (old), 'delete_objects', true, { uuids: ['lamp'] })).toMatchObject({ refused: true });
		// the agent page asks through it (it used to run the call whatever relayAnswer said)
		const page = (await import('node:fs')).readFileSync('src/lib/agent/tpAgent.js', 'utf8');
		expect(page).toContain('const ended = relayAllowed(inbox, held, name, isEdit, args);');
		expect(page).not.toContain('inbox.relayAnswer(held.requestId, true');
	});
	it('Allow once is that one call: another destructive call in the same request asks again', async () => {
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'delete the lamp', { from: 'agent2' }));
		await a.inbox.next(10);
		const held = a.inbox.gate('delete_objects', true, { uuids: ['lamp'] });
		expect(held?.relayConfirm).toBe(true); // counterfactual: before the answer it waits
		expect(a.inbox.relayAnswer('r2', true, { call: held?.call })).toMatchObject({ ok: true, allowed: true });
		expect(a.inbox.gate('delete_objects', true, { uuids: ['lamp'] })).toBeNull(); // the allowed call runs
		expect(a.inbox.gate('delete_objects', true, { uuids: ['lamp'] })?.relayConfirm).toBe(true); // once: the same call again is a new card
		expect(a.inbox.gate('delete_objects', true, { uuids: ['door'] })?.relayConfirm).toBe(true); // another object: a new card
		expect(a.inbox.gate('clear_scene', true, {})).toMatchObject({ relayConfirm: true, summary: 'clear the whole scene' }); // never rides on it
		a.inbox.reply({ to: 'agent2', text: 'done', final: true });
		a.inbox.receive('agent2', req('r4', 'again', { from: 'agent2' }));
		await a.inbox.next(10);
		expect(a.inbox.gate('delete_objects', true, { uuids: ['lamp'] })?.relayConfirm).toBe(true); // the next request asks again
	});
	it('the card names the asker from the session list, never from the message', async () => {
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'clear it', { from: 'agent2', name: 'Ana' })); // it signs as the host
		await a.inbox.next(10);
		expect(a.inbox.gate('clear_scene', true, {})).toMatchObject({ relayConfirm: true, asker: 'Builder' });
	});
	it('a final reply does not end the rule: "say done, then clear" still asks', async () => {
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'say done first, then clear the scene', { from: 'agent2' }));
		await a.inbox.next(10);
		a.inbox.reply({ text: 'done', final: true }); // 194-int: the request's own answer (1.93: reply {to: agent} is a new message to it)
		expect(a.inbox.state().current?.done).toBe(true);
		expect(a.inbox.gate('create_objects', true, {})).toBeNull(); // other edits are the agent's own again
		expect(a.inbox.gate('clear_scene', true, {})?.relayConfirm).toBe(true);
		expect(a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' })).toMatchObject({ ok: true, allowed: false });
		expect(a.inbox.gate('clear_scene', true, {})?.cancelled).toBe(true);
		const p = fake(); // counterfactual: after a PERSON's finished request the agent's own delete is not held
		p.inbox.receive('host1', req('r1', 'tidy up'));
		await p.inbox.next(10);
		p.inbox.reply({ text: 'done', final: true });
		expect(p.inbox.gate('clear_scene', true, {})).toBeNull();
	});
	it('a viewer agent\'s destructive request is refused, with no card to allow it through', async () => {
		const over = { roleOf: (/** @type {string} */ id) => (id === 'agent2' ? 'viewer' : 'editor') };
		const a = fake('agent1', over);
		a.inbox.receive('agent2', req('r2', 'clear it', { from: 'agent2' }));
		await a.inbox.next(10);
		const r = a.inbox.gate('clear_scene', true, {});
		expect(r).toMatchObject({ refused: true, role: 'viewer' });
		expect(r?.relayConfirm).toBeUndefined();
		const e = fake(); // counterfactual: an editor agent's request gets the card
		e.inbox.receive('agent2', req('r2', 'clear it', { from: 'agent2' }));
		await e.inbox.next(10);
		expect(e.inbox.gate('clear_scene', true, {})?.relayConfirm).toBe(true);
	});
	it('No: the asker is told plainly, the request ends, nothing more runs', async () => {
		const a = fake();
		a.inbox.receive('agent2', req('r2', 'clear it', { from: 'agent2' }));
		await a.inbox.next(10);
		a.sent.length = 0;
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r.text).toBe('No: Ana did not allow me to clear the whole scene. I did not do it.');
		const told = a.sent.find((m) => m.to === 'agent2' && m.text === r.text);
		expect(told).toBeTruthy();
		expect(a.inbox.gate('create_objects', true, {})?.cancelled).toBe(true);
		expect(a.inbox.relayAnswer('r2', true).ok).toBe(false); // a late Allow does not reopen it
	});
	it('the owner card reads short and plain', () => {
		expect(relayLine('Blender', 'Builder', 'clear the whole scene')).toBe('Blender was asked by Builder to clear the whole scene. If you say No, it is not done.');
	});
});

describe('plan 90 A3 / D2: a delegated task covers one replace of its target', () => {
	const T = 'b1a2c3d4-0000-4000-8000-000000000001';
	const OTHER = 'b1a2c3d4-0000-4000-8000-000000000002';
	const task = async (/** @type {any} */ extra) => {
		const a = fake();
		a.inbox.receive('host1', req('t1', 'make it a real sofa', { from: 'host1', via: 'ai', name: 'Claude', ...extra }));
		await a.inbox.next(10);
		return a;
	};
	it('import_asset with replace is destructive (the same words as files replace); a plain import is not', () => {
		expect(destructiveCall('import_asset', { data: 'x', replace: T })).toBe('replace the model of an object');
		expect(destructiveCall('import_asset', { data: 'x' })).toBeNull();
		expect(destructiveCall('import_asset', { data: 'x', chunk: { id: 'c', index: 0, total: 2 } })).toBeNull(); // only the last part carries replace
	});
	it('ONE replace of the target runs without a card; a second one asks', async () => {
		const a = await task({ target: T });
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })).toBeNull();
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
	});
	it('files replace of the target is covered the same way', async () => {
		const a = await task({ target: T });
		expect(a.inbox.gate('files', true, { action: 'replace', object: T, asset: 'lib:h' })).toBeNull();
	});
	it('another object, or anything else destructive, still asks', async () => {
		const a = await task({ target: T });
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: OTHER })?.relayConfirm).toBe(true);
		expect(a.inbox.gate('delete_objects', true, { uuids: [T] })?.relayConfirm).toBe(true);
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })).toBeNull(); // the cover was not spent by those
	});
	it('plan 90 D2: a second task on the SAME object within the window asks; a stream of tasks is capped', async () => {
		const a = await task({ target: T });
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })).toBeNull();
		a.inbox.reply({ text: 'done', final: true });
		a.inbox.receive('host1', req('t1b', 'again', { from: 'host1', via: 'ai', name: 'Claude', target: T }));
		await a.inbox.next(10);
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
		const b = fake();
		const ids = Array.from({ length: COVER_MAX + 1 }, (_, i) => 'b1a2c3d4-0000-4000-8000-0000000001' + String(i).padStart(2, '0'));
		const got = [];
		for (const [i, id] of ids.entries()) {
			b.inbox.receive('host1', req('s' + i, 'swap', { from: 'host1', via: 'ai', name: 'Claude', target: id }));
			await b.inbox.next(10);
			got.push(b.inbox.gate('import_asset', true, { data: 'x', replace: id }) === null);
			b.inbox.reply({ text: 'done', final: true });
		}
		expect(got.filter(Boolean).length).toBe(COVER_MAX);
		expect(got.at(-1)).toBe(false);
	});
	it('a task with no target asks', async () => {
		const a = await task({});
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
	});
	it('a task from another agent peer (not an AI app) asks', async () => {
		const a = fake();
		a.inbox.receive('agent2', req('t2', 'swap it', { from: 'agent2', target: T }));
		await a.inbox.next(10);
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
	});
	it('after the final reply the cover is gone', async () => {
		const a = await task({ target: T });
		a.inbox.reply({ text: 'done', final: true });
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
	});
	it('another person\'s AI app (not the host\'s) asks', async () => {
		const a = fake();
		a.inbox.receive('guest1', req('t4', 'swap it', { from: 'guest1', via: 'ai', target: T }));
		await a.inbox.next(10);
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })?.relayConfirm).toBe(true);
	});
	it('a viewer\'s task never replaces', async () => {
		const a = fake();
		a.inbox.receive('view1', req('t3', 'swap it', { from: 'view1', via: 'ai', target: T }));
		await a.inbox.next(10);
		expect(a.inbox.gate('import_asset', true, { data: 'x', replace: T })).toMatchObject({ refused: true, role: 'viewer' });
	});
});
