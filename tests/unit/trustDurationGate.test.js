// @ts-nocheck — fake stores and connections built ad hoc (the checkJs rule for test fixtures)
// settings-map-114 (lane trust-duration): THE GATE in the host's tab — handleConfirmRelay answers an invited agent's
// question from the host's own trust book, never from anything the question carries; and the wire rows are strict.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
import { handleConfirmRelay, trustGrant, trustRevoke, trustRevokeAll, trustStopped, trustView, trustLog, trustPeerLeft, resetTrustForTest } from '../../src/lib/agent/confirmGate.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { HOUR_MS, TASK_IDLE_MS } from '../../src/lib/agent/trustCore.js';

const press = (label) => {
	const card = cards[cards.length - 1];
	const b = card?.actions.find((a) => a.label === label);
	if (!b) throw new Error('no button ' + label + ' on ' + JSON.stringify(card?.actions.map((a) => a.label)));
	b.action();
};
const labels = () => cards[cards.length - 1]?.actions.map((a) => a.label);
let sent = {};
let n = 0;
/** one question from a peer; returns its answer (undefined = a card is up, nobody answered yet) */
const ask = (from, tool, extra = {}) => {
	const id = 'c' + ++n;
	handleConfirmRelay(from, { type: 'agentconfirmreq', id, tool, summary: 'a change', who: 'agent', ...extra });
	return sent[from].find((m) => m.id === id);
};

beforeEach(() => {
	vi.useFakeTimers({ now: 1_800_000_000_000 });
	cards.length = 0;
	sent = { bot1: [], bot2: [], ana: [] };
	world.agents = new Set(['bot1', 'bot2']);
	world.inviteOf = { bot1: 'inv1', bot2: 'inv1' };
	world.claims = new Set();
	world.left = new Set();
	world.agentPage = false;
	hostStore.set(null);
	invitesStore.set([{ id: 'inv1', label: 'Build crew', revoked: false, expiresAt: Date.now() + 24 * HOUR_MS, createdAt: Date.now(), uses: [], maxUses: 5 }]);
	peersStore.set({ peer: { id: 'host' }, connections: Object.fromEntries(Object.keys(sent).map((id) => [id, { open: true, send: (m) => sent[id].push(m) }])) });
});
afterEach(() => {
	resetTrustForTest();
	for (const id of ['bot1', 'bot2', 'ana']) grants.dropGuest(id);
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
});

describe('the card', () => {
	it('an agent\'s look question offers This task and 1 hour beside This session; a person\'s assistant keeps the old card', () => {
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(labels()).toEqual(['Allow', 'This task', '1 hour', 'This session', 'Deny']);
		ask('ana', 'set_sky', { kind: 'sky', who: 'Claude' });
		expect(labels()).toEqual(['Allow', 'This session', 'Deny']);
		ask('bot1', 'create_shader');
		expect(labels()).toEqual(['Allow', 'Deny']); // no kind: the card grants nothing standing
	});
	it('1 hour: later questions of that kind are a yes with no card, until the hour is over', () => {
		ask('bot1', 'set_sky', { kind: 'sky' });
		press('1 hour');
		expect(sent.bot1[0]).toMatchObject({ allow: true, grant: 'hour' });
		const shown = cards.length;
		vi.advanceTimersByTime(HOUR_MS - 60_000);
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toMatchObject({ allow: true, grant: 'hour', until: 60 });
		expect(ask('bot1', 'set_light', { kind: 'light' })).toBe(undefined); // another kind is a card
		expect(ask('bot2', 'set_sky', { kind: 'sky' })).toBe(undefined); // another agent is a card
		expect(cards.length).toBe(shown + 2);
		vi.advanceTimersByTime(60_000);
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(cards.length).toBe(shown + 3);
		expect(trustLog().map((l) => l.text)).toContain('Builder: back to asking for change the sky, fog and exposure (the time is over)');
	});
	it('This task: ends when the agent goes quiet, and at the host\'s Stop', () => {
		ask('bot1', 'set_post', { kind: 'post' });
		press('This task');
		expect(ask('bot1', 'set_post', { kind: 'post' })).toMatchObject({ allow: true, grant: 'task' });
		vi.advanceTimersByTime(TASK_IDLE_MS);
		expect(ask('bot1', 'set_post', { kind: 'post' })).toBe(undefined);
		press('This task');
		expect(ask('bot1', 'set_post', { kind: 'post' })).toMatchObject({ allow: true });
		expect(trustStopped('bot1')).toBe(true);
		expect(ask('bot1', 'set_post', { kind: 'post' })).toBe(undefined);
	});
	it('This session stays where it was (Settings ▸ Privacy lists it) and leaves its line', () => {
		ask('bot1', 'set_sky', { kind: 'sky' });
		press('This session');
		expect(sent.bot1[0]).toMatchObject({ allow: true, grant: 'session' });
		expect(grants.guestAllowed('sky', 'bot1')).toBe(true);
		expect(trustView('bot1')).toMatchObject({ standing: true, text: 'Without asking: change the sky, fog and exposure, this session' });
		expect(trustLog()[0].text).toBe('Builder: allowed change the sky, fog and exposure without asking, for this session');
		trustRevoke('bot1');
		expect(grants.guestAllowed('sky', 'bot1')).toBe(false);
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
	});
});

describe('the gate reads the host\'s record, never the question', () => {
	it('no field of the question grants anything', () => {
		for (const extra of [{ trust: 'all' }, { level: 'all', duration: 'session' }, { grant: 'session' }, { until: 3600 }, { kind: 'sky', trusted: true }]) {
			const before = cards.length;
			const msg = { type: 'agentconfirmreq', id: 'x' + before, tool: 'set_sky', summary: 'a change', who: 'agent', ...extra };
			handleConfirmRelay('bot1', msg);
			expect(sent.bot1.some((m) => m.allow === true)).toBe(false);
			expect(cards.length).toBe(before + 1); // a card, as ever
			press('Deny'); // (the cap of 3 open questions per asker is not what this row is about)
		}
	});
	it('the tool\'s kind is this tab\'s: a sky grant never answers a question that only SAYS it is sky', () => {
		trustGrant('bot1', { level: 'kind', kind: 'sky', duration: 'hour' });
		expect(ask('bot1', 'set_light', { kind: 'sky' })).toMatchObject({ allow: false });
		expect(ask('bot1', 'history', { action: 'undo', kind: 'sky' })).toBe(undefined);
		expect(labels()).toEqual(['Allow', 'Deny']);
	});
	it('all: the table\'s tools are a yes; history (undo, a plan, a mass delete), the relay, Chat and a reference picture never', () => {
		expect(trustGrant('bot1', { level: 'all', duration: 'session' })).toBe(true);
		for (const tool of ['set_sky', 'set_light', 'set_post', 'bake_light', 'set_look_preset', 'create_shader', 'edit_shader', 'shader_code', 'update_objects']) expect(ask('bot1', tool), tool).toMatchObject({ allow: true, grant: 'session' });
		expect(ask('bot1', 'history')).toBe(undefined);
		expect(labels()).toEqual(['Allow', 'Deny']);
		expect(ask('bot1', 'delete_objects', { relay: { asker: 'Painter' } })).toBe(undefined);
		expect(labels()).toEqual(['Allow once', 'No']);
		// a relay question that names a covered tool is still the owner's Allow once
		expect(ask('bot1', 'set_sky', { relay: { asker: 'Painter' } })).toBe(undefined);
		expect(labels()).toEqual(['Allow once', 'No']);
		expect(ask('bot1', 'set_sky', { ref: 'ref-1' })?.allow).not.toBe(true);
		expect(ask('bot1', 'set_sky', { own: 'chat' })?.allow).not.toBe(true);
	});
	it('a person\'s assistant, and a peer the host\'s record does not call an agent, get nothing from the book', () => {
		expect(trustGrant('ana', { level: 'all', duration: 'session' })).toBe(false);
		trustGrant('bot1', { level: 'all', duration: 'session' });
		world.agents.delete('bot1');
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
	});
	it('only the host\'s tab holds a book: a guest\'s tab and an agent page grant nothing', () => {
		hostStore.set('someone');
		expect(trustGrant('bot1', { level: 'all', duration: 'session' })).toBe(false);
		expect(trustRevoke('bot1')).toBe(false);
		hostStore.set(null);
		world.agentPage = true;
		expect(trustGrant('bot1', { level: 'all', duration: 'session' })).toBe(false);
		world.agentPage = false;
		// granted as host, then this tab stops hosting: the book answers nothing
		expect(trustGrant('bot1', { level: 'all', duration: 'session' })).toBe(true);
		hostStore.set('someone');
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
	});
	it('a view-only agent is refused before the book is read', () => {
		// (rolesInfo is null here: the refusal row is confirmCore.askRefusal's; the order is what this pins)
		trustGrant('bot1', { level: 'all', duration: 'session' });
		expect(ask('bot1', 'set_sky', { kind: 'sky', summary: '' })).toMatchObject({ allow: false });
	});
});

describe('per invite, revoke, leaving', () => {
	it('an invite grant covers both of its agents; Revoke on one pins that one at ask', () => {
		expect(trustGrant('bot1', { level: 'all', duration: 'hour', invite: true })).toBe(true);
		expect(ask('bot1', 'edit_shader')).toMatchObject({ allow: true, grant: 'hour' });
		expect(ask('bot2', 'edit_shader')).toMatchObject({ allow: true, grant: 'hour' });
		expect(trustView('bot2').text).toMatch(/^Without asking \(its invite\): every look and shader change, 1 hour \(\d+ min left\)$/);
		trustRevoke('bot2');
		expect(ask('bot2', 'edit_shader')).toBe(undefined);
		expect(ask('bot1', 'edit_shader')).toMatchObject({ allow: true });
		trustRevoke('bot1', { invite: true });
		expect(ask('bot1', 'edit_shader')).toBe(undefined);
		expect(trustLog().map((l) => l.text)).toContain('Every agent on the invite "Build crew": back to asking (you took it back)');
	});
	it('an agent with no admission record cannot be given an invite grant; a revoked invite covers nothing', () => {
		world.inviteOf.bot2 = null;
		expect(trustGrant('bot2', { level: 'all', duration: 'hour', invite: true })).toBe(false);
		expect(trustGrant('bot1', { level: 'all', duration: 'hour', invite: true })).toBe(true);
		expect(ask('bot2', 'edit_shader')).toBe(undefined);
		invitesStore.update((l) => l.map((r) => ({ ...r, revoked: true })));
		expect(ask('bot1', 'edit_shader')).toBe(undefined);
	});
	it('Revoke all ends everything at once', () => {
		trustGrant('bot1', { level: 'all', duration: 'session' });
		trustGrant('bot2', { level: 'all', duration: 'hour', invite: true });
		trustRevokeAll();
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(ask('bot2', 'set_sky', { kind: 'sky' })).toBe(undefined);
	});
	it('an agent that left: its grant is gone when the same id is seen again', () => {
		trustGrant('bot1', { level: 'all', duration: 'session' });
		const all = { ...peersStoreValue().connections };
		peersStore.set({ peer: { id: 'host' }, connections: { ...all, bot1: { open: false, send: () => {} } } });
		vi.advanceTimersByTime(6000); // the book's own look every 5 s
		peersStore.set({ peer: { id: 'host' }, connections: all });
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(trustLog().map((l) => l.text)).toContain('Builder: back to asking (it left)');
	});
	it('an agent whose connection closed and opened again before the book looked: its grant is gone at once', () => {
		trustGrant('bot1', { level: 'all', duration: 'session' });
		const all = { ...peersStoreValue().connections };
		const { bot1, ...rest } = all;
		peersStore.set({ peer: { id: 'host' }, connections: rest });
		trustPeerLeft('bot1');
		peersStore.set({ peer: { id: 'host' }, connections: all }); // no timer ran in between
		world.left.delete('bot1'); // it proved its invite again
		expect(ask('bot1', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(trustLog().map((l) => l.text)).toContain('Builder: back to asking (it left)');
	});
	it('a relayed leave for a peer this tab still holds open changes nothing', () => {
		trustGrant('bot1', { level: 'all', duration: 'session' });
		trustPeerLeft('bot1');
		expect(ask('bot1', 'set_sky', { kind: 'sky' })?.allow).toBe(true);
	});
	it('a peer that only SAYS it is an agent gets the plain card and no grant, alone or by an invite', () => {
		world.claims.add('ana');
		world.inviteOf.ana = 'inv1';
		trustGrant('bot1', { level: 'all', duration: 'session', invite: true });
		expect(ask('bot2', 'set_sky', { kind: 'sky' })?.allow).toBe(true);
		expect(ask('ana', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(labels()).not.toContain('This task');
		expect(labels()).not.toContain('1 hour');
		expect(trustGrant('ana', { level: 'all', duration: 'session' })).toBe(false);
		expect(trustGrant('ana', { level: 'all', duration: 'session', invite: true })).toBe(false);
		expect(trustView('ana').eligible).toBe(false);
	});
	it('an admission row from before the peer left does not count for the invite when the same id is back another way', () => {
		trustGrant('bot1', { level: 'all', duration: 'session', invite: true });
		const all = { ...peersStoreValue().connections };
		const { bot2, ...rest } = all;
		peersStore.set({ peer: { id: 'host' }, connections: rest });
		trustPeerLeft('bot2');
		peersStore.set({ peer: { id: 'host' }, connections: all }); // back, with no new admission row
		expect(ask('bot2', 'set_sky', { kind: 'sky' })).toBe(undefined);
		expect(ask('bot1', 'set_sky', { kind: 'sky' })?.allow).toBe(true);
	});
});
function peersStoreValue() {
	let v;
	peersStore.subscribe((x) => (v = x))();
	return v;
}

describe('wire rows (strict)', () => {
	const req = { type: 'agentconfirmreq', id: 'c1', tool: 'set_sky', summary: 'the sky' };
	const ans = { type: 'agentconfirmans', id: 'c1', allow: true };
	it('a question carries no trust field', () => {
		expect(validateWireMessage({ ...req, kind: 'sky', who: 'agent' })).toBe(true);
		expect(validateWireMessage({ ...req, relay: { asker: 'Painter' } })).toBe(true);
		expect(validateWireMessage({ ...req, ref: 'r1' })).toBe(true);
		expect(validateWireMessage({ ...req, own: 'chat' })).toBe(true);
		for (const bad of [{ grant: 'session' }, { until: 10 }, { trust: 'all' }, { level: 'all' }, { duration: 'hour' }, { kind: 5 }, { kind: 'x'.repeat(25) }, { who: {} }, { who: 'w'.repeat(81) }, { relay: 'Painter' }, { relay: [] }, { relay: { asker: 5 } }, { own: 'trust' }])
			expect(validateWireMessage({ ...req, ...bad }), JSON.stringify(bad)).toBe(false);
	});
	it('an answer names one of three durations, only on a yes, with a bounded time', () => {
		for (const good of [{}, { grant: 'session' }, { grant: 'task', until: 120 }, { grant: 'hour', until: 3600 }, { grant: 'hour', until: 0 }]) expect(validateWireMessage({ ...ans, ...good }), JSON.stringify(good)).toBe(true);
		expect(validateWireMessage({ ...ans, allow: false, error: 'no' })).toBe(true);
		for (const bad of [{ grant: 'always' }, { grant: 'all' }, { grant: true }, { grant: 'hour', until: 3601 }, { grant: 'hour', until: -1 }, { grant: 'hour', until: NaN }, { grant: 'hour', until: '60' }, { until: 60 }, { allow: false, grant: 'hour' }])
			expect(validateWireMessage({ ...ans, ...bad }), JSON.stringify(bad)).toBe(false);
	});
});
