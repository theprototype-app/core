import { describe, it, expect } from 'vitest';
import { createChatRelay, acceptRelayed, RELAY_PER_SENDER, RELAY_PER_TARGET, RELAY_TEXT_MAX } from '../../src/lib/agentChatRelay.js';
import { createInbox, RELAY_STICKY_MS } from '../../src/lib/agent/agentInboxCore.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

// agentchat-via-host: in a star session (every page linked to the host only) an agent's whole message to another
// agent goes sender -> host (`relayTo`) -> target (`relayed`, `from` stamped by the host from the connection).

/** a host page: agents a1, a2, a3 and a person p1 linked @param {{muted?: Set<string>, unlinked?: Set<string>, clock?: {t: number}, hosting?: boolean}} [o] */
function host(o = {}) {
	const agents = new Set(['a1', 'a2', 'a3']);
	return createChatRelay(
		{
			hosting: () => o.hosting ?? true,
			selfId: () => 'host1',
			isAgent: (id) => agents.has(id),
			linked: (id) => !o.unlinked?.has(id) && (agents.has(id) || id === 'p1'),
			muted: (id) => !!o.muted?.has(id)
		},
		() => o.clock?.t ?? 1000
	);
}
const hop1 = (/** @type {any} */ extra = {}) => ({ type: 'agentchat', id: 'm1', chatId: 'c1', from: 'a1', to: 'a2', text: 'hello', relayTo: 'a2', ...extra });

describe('agentchat-via-host: the host forwards', () => {
	it('forwards a whole message to the target, rebuilt, with the sender stamped from the connection', () => {
		const r = host().forward('A1', hop1({ replyTo: 'r9', ownerAnswer: 'denied', name: 'Anything' }));
		expect(r).toEqual({ ok: true, to: 'a2', msg: { type: 'agentchat', id: 'm1', chatId: 'c1', from: 'a1', to: 'a2', text: 'hello', relayed: true, replyTo: 'r9', ownerAnswer: 'denied' } });
	});
	it('stamps the sender when the message has no from at all', () => {
		const m = hop1();
		delete m.from;
		const r = host().forward('a1', m);
		expect(r.ok && r.msg.from).toBe('a1');
	});
	it('refuses a forged from (never rewrites it)', () => {
		const h = host();
		expect(h.forward('a1', hop1({ from: 'a3' }))).toEqual({ ok: false, why: 'forged from' });
		expect(h.stats()).toMatchObject({ forwarded: 0, refused: 1 });
	});
	it('a page that is not the host forwards nothing', () => {
		expect(host({ hosting: false }).forward('a1', hop1()).ok).toBe(false);
	});
	it('only between agents, never to the sender itself or the host', () => {
		const h = host();
		expect(h.forward('p1', hop1({ from: 'p1' })).ok).toBe(false); // a person asks
		expect(h.forward('a1', hop1({ to: 'p1', relayTo: 'p1' })).ok).toBe(false); // to a person
		expect(h.forward('a1', hop1({ to: 'a1', relayTo: 'a1' })).ok).toBe(false);
		expect(h.forward('a1', hop1({ to: 'host1', relayTo: 'host1' })).ok).toBe(false);
		expect(h.forward('a1', hop1({ to: 'a3' })).ok).toBe(false); // `to` names another peer than the target
		expect(h.forward('a1', hop1({ to: 'agents' })).ok).toBe(true); // to every agent: one copy per target
	});
	it('whole text only: any other field, an empty or an over-long text is refused', () => {
		const h = host();
		for (const extra of [{ images: [] }, { partial: true }, { halt: true }, { mute: true }, { cancel: 'r1' }, { status: 'working' }, { ask: {} }, { via: 'cli' }, { role: 'admin' }, { relayed: true }, { backlog: [] }])
			expect(h.forward('a1', hop1(extra)).ok, JSON.stringify(extra)).toBe(false);
		expect(h.forward('a1', hop1({ text: '' })).ok).toBe(false);
		expect(h.forward('a1', hop1({ text: 'x'.repeat(RELAY_TEXT_MAX + 1) })).ok).toBe(false);
		expect(h.forward('a1', hop1({ text: 'x'.repeat(RELAY_TEXT_MAX) })).ok).toBe(true);
		expect(h.forward('a1', hop1({ ownerAnswer: 'yes' })).ok).toBe(false);
		expect(h.forward('a1', hop1({ id: 'bad id' })).ok).toBe(false);
	});
	it('nothing to or from a muted agent, nothing to an agent with no link to the host', () => {
		expect(host({ muted: new Set(['a1']) }).forward('a1', hop1())).toEqual({ ok: false, why: 'muted' });
		expect(host({ muted: new Set(['a2']) }).forward('a1', hop1())).toEqual({ ok: false, why: 'muted' });
		expect(host({ unlinked: new Set(['a2']) }).forward('a1', hop1())).toEqual({ ok: false, why: 'target not linked' });
	});
	it('rate: 30 a minute per sender, and the window moves', () => {
		const clock = { t: 1000 };
		const h = host({ clock });
		for (let i = 0; i < RELAY_PER_SENDER; i++) expect(h.forward('a1', hop1({ id: 'm' + i })).ok).toBe(true);
		expect(h.forward('a1', hop1({ id: 'over' }))).toEqual({ ok: false, why: 'sender rate' });
		expect(h.forward('a3', hop1({ from: 'a3' })).ok).toBe(true); // another sender is not held by it
		clock.t += 60_001;
		expect(h.forward('a1', hop1({ id: 'later' })).ok).toBe(true);
	});
	it('rate: 120 a minute per target from all senders together', () => {
		const agents = Array.from({ length: 6 }, (_, i) => 's' + i);
		const h = createChatRelay({ hosting: () => true, selfId: () => 'host1', isAgent: () => true, linked: () => true, muted: () => false }, () => 1000);
		let ok = 0;
		for (const s of agents) for (let i = 0; i < 25; i++) if (h.forward(s, hop1({ from: s, id: s + '-' + i })).ok) ok++;
		expect(ok).toBe(RELAY_PER_TARGET);
		expect(h.stats().why['target rate']).toBe(150 - RELAY_PER_TARGET);
	});
	it('order: copies come out in the order they came in', () => {
		const h = host();
		const out = ['x1', 'x2', 'x3'].map((id) => h.forward('a1', hop1({ id })));
		expect(out.map((r) => r.ok && r.msg.id)).toEqual(['x1', 'x2', 'x3']);
	});
});

describe('agentchat-via-host: the receiver believes a forwarded copy only from its host', () => {
	const hop2 = (/** @type {any} */ extra = {}) => ({ type: 'agentchat', id: 'm1', chatId: 'c1', from: 'a1', to: 'a2', text: 'hello', relayed: true, ...extra });
	it('from the host this page joined: the stamped sender', () => {
		expect(acceptRelayed('HOST1', hop2(), 'host1', 'a2')).toBe('a1');
	});
	it('from any other link, or on the host itself: dropped', () => {
		expect(acceptRelayed('a3', hop2(), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('a3', hop2(), null, 'host1')).toBe(null);
	});
	it('never as the host or as this page; never with another field', () => {
		expect(acceptRelayed('host1', hop2({ from: 'host1' }), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('host1', hop2({ from: 'a2' }), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('host1', hop2({ mute: true }), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('host1', hop2({ halt: true }), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('host1', hop2({ relayTo: 'a3' }), 'host1', 'a2')).toBe(null);
		expect(acceptRelayed('host1', hop2({ relayed: 1 }), 'host1', 'a2')).toBe(null);
	});
});

/** an agent page in a star: its only link is the host; `direct` = the agents it has its own link to */
function page(/** @type {string} */ me, /** @type {{direct?: Set<string>, clock?: {t: number}, hostUp?: {v: boolean}}} */ o = {}) {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const direct = [];
	/** @type {any[]} */ const via = [];
	const links = o.direct ?? new Set();
	const all = ['a1', 'a2', 'a3'].filter((id) => id !== me);
	const deps = {
		selfId: () => me,
		roleOf: (/** @type {string} */ id) => (id === 'host1' ? 'admin' : 'editor'),
		host: () => 'host1',
		nameOf: () => '',
		myName: () => me,
		peerList: () => [{ id: 'host1', name: 'Ana', kind: 'person' }, ...all.map((id) => ({ id, name: id, kind: 'agent', ...(links.has(id) ? {} : { via: 'host' }) }))],
		send: (/** @type {any} */ m) => sent.push(m),
		sendTo: (/** @type {string} */ id, /** @type {any} */ m) => (links.has(id) ? (direct.push({ id, m }), true) : false),
		sendVia: (/** @type {string} */ id, /** @type {any} */ m) => (o.hostUp?.v === false ? false : (via.push({ id, m: { ...m, relayTo: id } }), true)),
		now: () => o.clock?.t ?? 1000,
		setTimer: () => 0,
		clearTimer: () => {},
		makeId: (() => {
			let n = 0;
			return () => me + '-m' + ++n;
		})()
	};
	return { inbox: createInbox(deps), sent, direct, via, links };
}

describe('agentchat-via-host: an agent page sends and takes forwarded messages', () => {
	it('no link to the agent: the message goes to the host with relayTo, and the result says via host', () => {
		const a = page('a1');
		const r = a.inbox.reply({ to: 'a2', text: 'paint the roof' });
		expect(r).toMatchObject({ ok: true, to: 'a2', via: 'host' });
		expect(a.direct).toHaveLength(0);
		expect(a.via).toHaveLength(1);
		expect(a.via[0].m).toMatchObject({ to: 'a2', relayTo: 'a2', from: 'a1', text: 'paint the roof' });
	});
	it('its own link: direct, as before (no via)', () => {
		const a = page('a1', { direct: new Set(['a2']) });
		const r = a.inbox.reply({ to: 'a2', text: 'x' });
		expect(r.ok).toBe(true);
		expect(r.via).toBeUndefined();
		expect(a.via).toHaveLength(0);
		expect(a.direct).toHaveLength(1);
	});
	it('neither path: nothing was sent', () => {
		const a = page('a1', { hostUp: { v: false } });
		expect(a.inbox.reply({ to: 'a2', text: 'x' }).ok).toBe(false);
	});
	it('to "agents": the broadcast, and one forwarded copy for each agent without a link', () => {
		const a = page('a1', { direct: new Set(['a3']) });
		expect(a.inbox.reply({ to: 'agents', text: 'all' }).ok).toBe(true);
		expect(a.sent.filter((m) => m.text === 'all')).toHaveLength(1);
		expect(a.via.map((v) => v.id)).toEqual(['a2']);
		expect(a.via[0].m.to).toBe('agents');
	});
	it('end to end through the host rules: delivered as an agent message from the stamped sender, answer and all', async () => {
		const a = page('a1');
		const b = page('a2');
		const h = host();
		const sentMsg = a.inbox.reply({ to: 'a2', text: 'what colour is the roof?' });
		const f = h.forward('a1', a.via[0].m);
		expect(f.ok).toBe(true);
		if (!f.ok) return;
		expect(acceptRelayed('host1', f.msg, 'host1', 'a2')).toBe('a1');
		b.inbox.receive('a1', f.msg);
		const got = await b.inbox.next(10);
		expect(got).toMatchObject({ id: sentMsg.id, from: 'a1', fromKind: 'agent', text: 'what colour is the roof?' });
		expect(got.sender).toMatchObject({ id: 'a1', kind: 'agent' });
		// the answer goes back the same way, and a1 keeps its replyTo (it names a message a1 sent to a2)
		const ans = b.inbox.reply({ to: 'a1', text: 'red' });
		expect(ans.via).toBe('host');
		const back = h.forward('a2', b.via[0].m);
		expect(back.ok && back.msg.replyTo).toBe(sentMsg.id);
		if (!back.ok) return;
		a.inbox.receive('a2', back.msg);
		const heard = await a.inbox.next(10);
		expect(heard).toMatchObject({ from: 'a2', replyTo: sentMsg.id, text: 'red' });
	});
	it('dedupe: a second copy of the same (sender, id) is dropped, forwarded then direct or the reverse', async () => {
		const b = page('a2');
		/** @type {any[]} */ const arrived = [];
		b.inbox.onArrive((m) => arrived.push(m.from + ':' + m.id));
		const m = { type: 'agentchat', id: 'dup1', chatId: 'c1', from: 'a1', to: 'a2', text: 'once' };
		b.inbox.receive('a1', { ...m, relayed: true });
		expect(await b.inbox.next(10)).toMatchObject({ id: 'dup1' });
		b.inbox.reply({ to: 'a1', text: 'done', final: true }); // dup1 is no longer the running request
		b.inbox.receive('a1', { ...m, id: 'dup2' });
		b.inbox.receive('a1', m); // the direct copy of dup1, after the forwarded one was taken
		b.inbox.receive('a1', { ...m, relayed: true });
		b.inbox.receive('a1', { ...m, id: 'dup2', relayed: true }); // the forwarded copy of dup2, after the direct one
		b.inbox.receive('a3', { ...m, from: 'a3', id: 'dup2' }); // another sender's own id space: not a copy
		expect(arrived).toEqual(['a1:dup1', 'a1:dup2']);
	});
	it("a forwarded copy that is not an agent's whole message to us is dropped", () => {
		const b = page('a2');
		/** @type {any[]} */ const arrived = [];
		b.inbox.onArrive((m) => arrived.push(m.id));
		b.inbox.receive('host1', { type: 'agentchat', id: 'p1', chatId: 'c1', from: 'host1', to: 'a2', text: 'as a person', relayed: true });
		b.inbox.receive('a1', { type: 'agentchat', id: 'p2', chatId: 'c1', from: 'a1', to: 'a3', text: 'not to us', relayed: true });
		b.inbox.receive('a1', { type: 'agentchat', id: 'p3', chatId: 'c1', from: 'a1', to: 'a2', text: 'partial', partial: true, relayed: true });
		b.inbox.receive('a1', { type: 'agentchat', id: 'p4', chatId: 'c1', from: 'a1', to: 'a2', text: 'whole', relayed: true });
		expect(arrived).toEqual(['p4']);
	});
	it('order across a path change: the host path is kept for a while after a forwarded send, then the link is used', () => {
		const clock = { t: 1000 };
		const a = page('a1', { clock });
		a.inbox.reply({ to: 'a2', text: 'one' });
		a.links.add('a2'); // a link of its own opens right after
		clock.t += RELAY_STICKY_MS - 1;
		expect(a.inbox.reply({ to: 'a2', text: 'two' }).via).toBe('host'); // a direct copy could overtake "one"
		expect(a.direct).toHaveLength(0);
		clock.t += RELAY_STICKY_MS + 1;
		expect(a.inbox.reply({ to: 'a2', text: 'three' }).via).toBeUndefined();
		expect(a.via.map((v) => v.m.text)).toEqual(['one', 'two']);
		expect(a.direct.map((d) => d.m.text)).toEqual(['three']);
	});
	it('the host path gone inside that while: the link is used at once', () => {
		const hostUp = { v: true };
		const a = page('a1', { hostUp });
		a.inbox.reply({ to: 'a2', text: 'one' });
		a.links.add('a2');
		hostUp.v = false;
		expect(a.inbox.reply({ to: 'a2', text: 'two' }).ok).toBe(true);
		expect(a.direct.map((d) => d.m.text)).toEqual(['two']);
	});
	it('the owner answer of the relay card goes through the host when the asker has no link: told, not held', async () => {
		const b = page('a2');
		b.inbox.receive('a1', { type: 'agentchat', id: 'r2', chatId: 'c1', from: 'a1', to: 'a2', text: 'delete everything', relayed: true });
		await b.inbox.next(10);
		const g = b.inbox.gate('clear_scene', true, {});
		expect(g?.relayConfirm).toBe(true);
		const r = b.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r).toMatchObject({ ok: true, allowed: false, told: true, held: false });
		expect(b.via).toHaveLength(1);
		expect(b.via[0].m).toMatchObject({ to: 'a1', relayTo: 'a1', replyTo: 'r2', ownerAnswer: 'denied' });
		const f = host().forward('a2', b.via[0].m);
		expect(f.ok && f.msg.ownerAnswer).toBe('denied');
	});
});

describe('agentchat-via-host: the wire check is strict about the two new fields', () => {
	const base = { type: 'agentchat', id: 'm1', chatId: 'c1', from: 'a1', to: 'a2', text: 'hello' };
	it('relayTo is a peer id (1..64 characters)', () => {
		expect(validateWireMessage({ ...base, relayTo: 'a2' })).toBe(true);
		for (const bad of ['', 'x'.repeat(65), 7, null, true, ['a2'], { id: 'a2' }]) expect(validateWireMessage({ ...base, relayTo: bad }), JSON.stringify(bad)).toBe(false);
	});
	it('relayed is only ever true, and then from is a peer id', () => {
		expect(validateWireMessage({ ...base, relayed: true })).toBe(true);
		for (const bad of [false, 1, 'true', null, {}]) expect(validateWireMessage({ ...base, relayed: bad }), JSON.stringify(bad)).toBe(false);
		expect(validateWireMessage({ ...base, from: undefined, relayed: true })).toBe(false);
		expect(validateWireMessage({ ...base, from: 7, relayed: true })).toBe(false);
	});
	it('never both on one message; a message with neither is as before', () => {
		expect(validateWireMessage({ ...base, relayTo: 'a2', relayed: true })).toBe(false);
		expect(validateWireMessage(base)).toBe(true);
	});
});
