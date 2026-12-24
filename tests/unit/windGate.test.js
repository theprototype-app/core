// @ts-nocheck: fake stores and connections built ad hoc
// set_sky with a wind asks as itself: an Always or This session given for the sky, before it could carry a wind, does
// not answer it, here or in the host's tab.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { cards, peersStore, hostStore, writable, world, invitesStore } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		writable,
		cards: [],
		peersStore: writable(null),
		hostStore: writable(null),
		invitesStore: writable([]),
		world: { agents: new Set(), inviteOf: {}, agentPage: false }
	};
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: peersStore,
	userdata: writable([['bot1', 'Builder'], ['bot2', 'Painter'], ['ana', 'Ana']]),
	showToast: (text, actions) => cards.push({ text, actions: actions ?? [] }),
	showAskToast: (id, text, actions) => cards.push({ text, actions: actions ?? [] }),
	withdrawAskToast: () => {},
	notificationActions: writable({})
}));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable(null) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: hostStore }));
// isAgentPeer = what a peer says of itself (world.claims); admittedAgent = the host's own admission row (world.agents)
vi.mock('$lib/inviteStore', () => ({
	isAgentPeer: (id) => world.agents.has(id) || !!world.claims?.has(id),
	inviteIdOf: (id) => world.inviteOf[id] ?? null,
	invites: invitesStore,
	admittedAgent: (id) => world.agents.has(id) && !world.left?.has(id),
	admittedInviteOf: (id) => (world.agents.has(id) && !world.left?.has(id) ? (world.inviteOf[id] ?? null) : null),
	noteAdmittedLeft: (id) => world.left?.add(id)
}));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => world.agentPage }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));

import * as grants from '../../src/lib/ai/showGrants.js';
import { gateScenewide, handleConfirmRelay, trustGrant } from '../../src/lib/agent/confirmGate.js';

const caller = { connector: true, owner: 'connector:g1', who: 'Claude' };
beforeEach(() => {
	cards.length = 0;
});

describe('a wind and the standing answers for the sky', () => {
	it('an Always for the sky answers the sky and still asks for a wind', async () => {
		grants.setAlways('sky', true, 'Claude');
		expect(await gateScenewide('set_sky', { exposure: 1 }, { summary: 'the sky', apply: () => ({ ok: 1 }) }, caller)).toMatchObject({ ok: 1 });
		expect(cards).toHaveLength(0);
		let applied = 0;
		const change = { summary: 'the sky: wind 8 m/s', apply: () => ({ ok: ++applied }) };
		const asked = await gateScenewide('set_sky', { wind: 'windy' }, change, caller, { askAs: 'set_wind' });
		expect(asked.needsConfirm).toBe(true);
		expect(applied).toBe(0);
		expect(cards[0].text).toContain('wind 8 m/s');
		// both sides are told why: the card offers no standing answer, and the waiting call says so and how to go on
		expect(cards[0].text).toContain('an Always for the sky does not cover wind');
		expect(asked).toMatchObject({ status: 'pending' });
		expect(asked.note).toMatch(/WAITING FOR THE PERSON/);
		expect(asked.note).toMatch(/carries wind is asked on its own, by design/);
		expect(asked.note).toContain('(Allow / Deny)');
		expect(asked.note).toContain(asked.confirmId);
		const labels = cards[0].actions.map((a) => a.label);
		expect(labels).not.toContain('Always');
		expect(labels).not.toContain('This session');
		cards[0].actions.find((a) => a.label === 'Allow').action();
		// the re-call may carry nothing but the id
		expect(await gateScenewide('set_sky', { confirmId: asked.confirmId }, change, caller)).toMatchObject({ ok: 1 });
	});
	it("the host's standing yes for an agent's sky does not cover its wind", () => {
		const sent = [];
		world.agents.add('bot1');
		peersStore.set({ peer: { id: 'me' }, connections: { bot1: { open: true, send: (m) => sent.push(m) } }, sendTo: (_id, m) => sent.push(m) });
		trustGrant('bot1', { level: 'kind', kind: 'sky', duration: 'hour' });
		handleConfirmRelay('bot1', { type: 'agentconfirmreq', id: 'c1', tool: 'set_sky', summary: 'a' });
		expect(cards).toHaveLength(0);
		handleConfirmRelay('bot1', { type: 'agentconfirmreq', id: 'c2', tool: 'set_wind', summary: 'b' });
		expect(cards).toHaveLength(1);
		// the tool name is the peer's word: a prototype key finds none of ours
		handleConfirmRelay('bot1', { type: 'agentconfirmreq', id: 'c3', tool: 'constructor', summary: 'c' });
		expect(cards.map((c) => c.text).join()).not.toMatch(/native code|does not cover function/);
	});
});
