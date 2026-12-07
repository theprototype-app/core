import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { createRosterKinds, stampRows, appliedRows, hostKindOf } from '../../src/lib/rosterKindCore.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { createInbox } from '../../src/lib/agent/agentInboxCore.js';
import { isAgentPeer, rosterRowsIn, rosterRowsOut, resetRosterKinds } from '../../src/lib/inviteStore.js';
import { sessionHost } from '../../src/lib/connectionState.js';
import { userdata } from '../../src/stores/appStore';
import { mergeRowMeta } from '../../src/lib/peoplePresence.js';

/** the roster applier's kind-relevant part (commandsHandler `userData`, which a unit test cannot import) @param {any[]} rows */
function userData(rows) {
	const users = /** @type {any[]} */ (get(userdata));
	for (const el of rows) {
		const i = users.findIndex((u) => u[0] === el[0]);
		if (i < 0) users.push(el);
		else if (el[6] && typeof el[6] === 'object') users[i][6] = mergeRowMeta(users[i][6], el[6], { self: el[0] === 'me1' });
	}
	userdata.set(/** @type {any} */ (users));
}

// session list: a peer's kind comes from the host

const stamped = (/** @type {string} */ id, /** @type {string} */ hostKind, /** @type {any} */ extra = {}) => [id, '', '', null, null, null, { kind: hostKind, hostKind, ...extra }];

describe('rosterKindCore: the rows a page sends', () => {
	it('a page that may host gives every row the kind it holds, a bare row included', () => {
		const rows = [['h1', 'Ana', ''], ['x1', 'X', '', null, null, null, { kind: 'person', presence: 'busy', presenceAt: 5 }]];
		const out = stampRows(rows, { stamp: true, kindOf: (id) => (id === 'x1' ? 'agent' : 'person') });
		expect(out[0]).toEqual(['h1', 'Ana', '', null, null, null, { kind: 'person', hostKind: 'person' }]);
		expect(out[1][6]).toEqual({ kind: 'person', presence: 'busy', presenceAt: 5, hostKind: 'agent' });
		// the rows handed in are untouched
		expect(rows[0].length).toBe(3);
		expect(/** @type {any} */ (rows[1][6]).hostKind).toBeUndefined();
	});

	it("an agent's page sends its rows without the field, a held one included", () => {
		const out = stampRows([stamped('p1', 'person'), ['a1', '', '']], { stamp: false, kindOf: () => 'person' });
		expect(hostKindOf(out[0])).toBeUndefined();
		expect(out[0][6]).toEqual({ kind: 'person' });
		expect(out[1]).toEqual(['a1', '', '']);
	});
});

describe('rosterKindCore: who a peer is', () => {
	it("on a page that joined a host, the host's row decides; the peer's own word does not", () => {
		const k = createRosterKinds();
		k.setHost('h1');
		k.note('h1', [stamped('h1', 'person'), stamped('x1', 'agent'), stamped('p1', 'person')]);
		expect(k.isAgent('x1', false)).toBe(true);
		// a later roster from x1 itself (it does not speak for the session, so it is never noted) changes nothing
		expect(appliedRows([['x1', 'X', '', null, null, null, { kind: 'person' }]], { self: 'me', selfKind: 'agent', kindOf: (id, d) => (k.isAgent(id, d) ? 'agent' : 'person') })[0][6].kind).toBe('agent');
		// a bare row of its own gets the slot, so the list shows what the gates use
		expect(appliedRows([['x1', 'X', '']], { self: 'me', selfKind: 'agent', kindOf: (id, d) => (k.isAgent(id, d) ? 'agent' : 'person') })[0][6]).toEqual({ kind: 'agent' });
		// the other way round: the host says person, the peer says agent
		expect(k.isAgent('p1', true)).toBe(false);
	});

	it("before the host's row for a peer arrives, that peer counts as an agent", () => {
		const k = createRosterKinds();
		k.setHost('h1');
		expect(k.isAgent('x1', false)).toBe(true); // no roster from the host at all yet
		k.note('h1', [stamped('h1', 'person')]);
		expect(k.isAgent('x1', false)).toBe(true); // a roster, but no row for x1
		expect(k.isAgent('h1', false)).toBe(false);
		k.note('h1', [stamped('x1', 'person')]);
		expect(k.isAgent('x1', false)).toBe(false);
	});

	it('a host that sends no kind of its own (an older build): the row decides, as before', () => {
		const k = createRosterKinds();
		k.setHost('h1');
		k.note('h1', [['h1', 'Ana', ''], ['x1', '', ''], ['a2', '', '', null, null, null, { kind: 'agent' }]]);
		expect(k.fromHost()).toBe(false);
		expect(k.isAgent('x1', false)).toBe(false);
		expect(k.isAgent('a2', true)).toBe(true);
		const rows = [['x1', 'X', '', null, null, null, { kind: 'person' }]];
		expect(appliedRows(rows, { self: 'me', selfKind: 'person', kindOf: (id, d) => (k.isAgent(id, d) ? 'agent' : 'person') })[0]).toBe(rows[0]);
	});

	it('a page with no host (it hosts, or is alone) reads what it knows itself', () => {
		const k = createRosterKinds();
		expect(k.isAgent('x1', false)).toBe(false);
		expect(k.isAgent('x1', true)).toBe(true);
		// what a peer writes into its rows is never noted on the host, and would not count if it were
		k.note('x1', [stamped('x1', 'person'), stamped('a2', 'person')]);
		expect(k.isAgent('a2', true)).toBe(true);
	});

	it('a roster heard while still asking counts once that peer is the host', () => {
		const k = createRosterKinds();
		k.note('h1', [stamped('h1', 'person'), stamped('x1', 'agent'), stamped('p1', 'person')]);
		k.note('other', [stamped('x1', 'person')]);
		k.setHost('h1');
		expect(k.fromHost()).toBe(true);
		expect(k.isAgent('x1', false)).toBe(true);
		expect(k.isAgent('p1', true)).toBe(false);
	});

	it('a peer that is not the host can only add "agent", and only when it approved us', () => {
		const k = createRosterKinds();
		k.setHost('h1');
		k.note('h1', [stamped('x1', 'agent'), stamped('p1', 'person'), stamped('p2', 'person')]);
		k.note('h2', [stamped('x1', 'person'), stamped('p1', 'agent')], { approved: true });
		k.note('h3', [stamped('p2', 'agent')], { approved: false });
		expect(k.isAgent('x1', false)).toBe(true);
		expect(k.isAgent('p1', false)).toBe(true);
		expect(k.isAgent('p2', false)).toBe(false);
	});

	it('what the host said outlives the host; reset forgets it', () => {
		const k = createRosterKinds();
		k.setHost('h1');
		k.note('h1', [stamped('x1', 'agent')]);
		k.setHost(null);
		expect(k.isAgent('x1', false)).toBe(true);
		k.reset();
		expect(k.isAgent('x1', false)).toBe(false);
	});
});

describe('the wire check', () => {
	it('takes a roster with or without the field and refuses any other word whole', () => {
		expect(validateWireMessage({ type: 'userdata', userdata: [['h1', 'Ana', ''], stamped('x1', 'agent'), stamped('p1', 'person')] })).toBe(true);
		expect(validateWireMessage({ type: 'userdata', userdata: [['a', '', '', null, null, null, { kind: 'agent' }]] })).toBe(true);
		for (const bad of ['host', '', null, 1, true, {}, ['agent']])
			expect(validateWireMessage({ type: 'userdata', userdata: [['h1', 'Ana', ''], ['x1', '', '', null, null, null, { kind: 'person', hostKind: bad }]] })).toBe(false);
	});
});

describe('the stores: a page that joined a host', () => {
	beforeEach(() => {
		sessionHost.set(null);
		resetRosterKinds();
		userdata.set(/** @type {any} */ ([['me1', 'Builder', '']]));
	});

	/** apply a roster the way the connection handler does */
	const arrive = (/** @type {string} */ from, /** @type {any[]} */ rows, speaks = false) =>
		userData(rosterRowsIn(rows, { from, self: 'me1', speaks, approved: get(sessionHost) === from }));
	const kindInList = (/** @type {string} */ id) => /** @type {any[]} */ (get(userdata)).find((r) => r[0] === id)?.[6]?.kind;

	it("a peer the host calls an agent stays one whatever its own row says", () => {
		sessionHost.set(/** @type {any} */ ('h1'));
		arrive('h1', [stamped('h1', 'person'), stamped('x1', 'agent'), stamped('p1', 'person'), stamped('me1', 'agent')], true);
		expect(isAgentPeer('x1')).toBe(true);
		arrive('x1', [['x1', 'Totally a person', '', null, null, null, { kind: 'person' }]]);
		expect(isAgentPeer('x1')).toBe(true);
		expect(kindInList('x1')).toBe('agent');
		expect(isAgentPeer('p1')).toBe(false);
		// its own row is this page's own business
		expect(isAgentPeer('me1')).toBe(false);
		// and nothing of the host's field is kept in the list
		expect(/** @type {any[]} */ (get(userdata)).some((r) => r[6]?.hostKind !== undefined)).toBe(false);
	});

	it('a peer the host has not named yet counts as an agent', () => {
		sessionHost.set(/** @type {any} */ ('h1'));
		arrive('x1', [['x1', 'X', '']]);
		expect(isAgentPeer('x1')).toBe(true);
		expect(kindInList('x1')).toBe('agent');
		arrive('h1', [stamped('h1', 'person'), stamped('x1', 'person')], true);
		expect(isAgentPeer('x1')).toBe(false);
		expect(kindInList('x1')).toBe('person');
	});

	it('with an older host the row decides, as before', () => {
		sessionHost.set(/** @type {any} */ ('h1'));
		arrive('h1', [['h1', 'Ana', ''], ['x1', '', '', null, null, null, { kind: 'agent' }]], true);
		expect(isAgentPeer('x1')).toBe(true);
		arrive('x1', [['x1', 'X', '', null, null, null, { kind: 'person' }]]);
		expect(isAgentPeer('x1')).toBe(false);
	});

	it('what this page sends: a person page states the kind it holds, and reads none of it back from a non-host', () => {
		sessionHost.set(/** @type {any} */ ('h1'));
		arrive('h1', [stamped('h1', 'person'), stamped('x1', 'agent')], true);
		const out = rosterRowsOut(/** @type {any[]} */ (get(userdata)), 'me1');
		expect(hostKindOf(out.find((r) => r[0] === 'x1'))).toBe('agent');
		expect(hostKindOf(out.find((r) => r[0] === 'me1'))).toBe('person');
	});
});

describe('the inbox: history rows say who wrote them, from the list', () => {
	it('you | agent | host | person | gone, never the stored row', async () => {
		const roster = [
			{ id: 'host1', name: 'Ana', kind: 'person' },
			{ id: 'guest1', name: 'Ben', kind: 'person' },
			{ id: 'agent2', name: 'Voice', kind: 'agent' }
		];
		const inbox = createInbox({
			selfId: () => 'agent1',
			roleOf: () => 'editor',
			host: () => 'host1',
			nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
			myName: () => 'Builder',
			peerList: () => roster,
			together3: () => true,
			send: () => {},
			sendTo: () => true,
			readChat: async () => ({
				messages: [
					{ id: 'o1', from: 'left9', text: 'old line', at: 1, fromKind: 'host' },
					{ id: 'o2', from: 'agent1', text: 'my answer', at: 2 }
				]
			}),
			now: () => 1000,
			setTimer: () => 0,
			clearTimer: () => {},
			makeId: (() => {
				let n = 0;
				return () => 'm' + ++n;
			})()
		});
		inbox.receive('guest1', { type: 'agentchat', id: 'g1', chatId: 'c1', to: 'agent1', from: 'guest1', text: 'hello' });
		inbox.receive('agent2', { type: 'agentchat', id: 'a1', chatId: 'c1', to: 'someone', from: 'agent2', text: 'not for you', kind: 'person', fromKind: 'person' });
		inbox.receive('host1', { type: 'agentchat', id: 'h1', chatId: 'c1', to: 'agent1', from: 'host1', text: 'build a tree' });
		const t = await inbox.thread({ chatId: 'c1', limit: 50 });
		const by = Object.fromEntries(t.messages.map((/** @type {any} */ m) => [m.id, m.fromKind]));
		expect(by).toEqual({ o1: 'gone', o2: 'you', g1: 'person', a1: 'agent', h1: 'host' });
		const first = await inbox.next(10, 'w');
		expect(first.history?.every((/** @type {any} */ m) => typeof m.fromKind === 'string')).toBe(true);
	});
});
