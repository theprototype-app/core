import { describe, it, expect } from 'vitest';
import { createInbox } from '../../src/lib/agent/agentInboxCore.js';
import { applyAgentChat, emptyState, isAgentChatWire, kindOf, runningRequest } from '../../src/lib/agentChatCore.js';

// team-demo-fixes (Team demo 3): (1) Stop / Stop all from the Activity tab stops an agent's work whatever started it;
// (2) a destructive call during another agent's (or an AI app's) request waits for the agent's owner: Allow once / No.

function fake(self = 'agent1', over = {}) {
	/** @type {any[]} */ const sent = [];
	let t = 1000;
	const roster = [
		{ id: 'host1', name: 'Alex', kind: 'person' },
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
		expect(held.note).toMatch(/^Sam pressed Stop in the Activity tab/);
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
		expect(inbox.state().current.cancelled).toBe(true);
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
