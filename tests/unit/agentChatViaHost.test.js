import { describe, it, expect } from 'vitest';
import { createChatRelay, acceptRelayed, relayShapeOk, hostsSession, acceptRefusal, refusalShapeOk, RELAY_REFUSED, RELAY_PER_SENDER, RELAY_PER_TARGET, RELAY_TEXT_MAX, RELAY_WINDOWS_MAX } from '../../src/lib/agentChatRelay.js';
import { createInbox, RELAY_STICKY_MS, NOTICE_WITHIN_MS } from '../../src/lib/agent/agentInboxCore.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

// agentchat-via-host: in a star session (every page linked to the host only) an agent's whole message to another
// agent goes sender -> host (`relayTo`) -> target (`relayed`, `from` stamped by the host from the connection).

/** an agent page whose host announced the capability, with a1..a3 listed as agents */
const SCOPE = { agentPage: true, hostAnnounced: true, listed: (/** @type {string} */ id) => ['a1', 'a2', 'a3'].includes(id) };
/** a host page: agents a1, a2, a3 and a person p1 linked @param {{muted?: Set<string>, unlinked?: Set<string>, clock?: {t: number}, hosting?: boolean, older?: Set<string>, agents?: Set<string>, noAnnounced?: boolean}} [o] */
function host(o = {}) {
	const agents = o.agents ?? new Set(['a1', 'a2', 'a3']);
	return createChatRelay(
		/** @type {any} */ ({
			...(o.noAnnounced ? {} : { announced: (/** @type {string} */ id) => !o.older?.has(id) }),
			hosting: () => o.hosting ?? true,
			selfId: () => 'host1',
			isAgent: (/** @type {string} */ id) => agents.has(id),
			linked: (/** @type {string} */ id) => !o.unlinked?.has(id) && (agents.has(id) || id === 'p1'),
			muted: (/** @type {string} */ id) => !!o.muted?.has(id)
		}),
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
		expect(host({ muted: new Set(['a1']) }).forward('a1', hop1())).toMatchObject({ ok: false, why: 'muted' });
		expect(host({ muted: new Set(['a2']) }).forward('a1', hop1())).toMatchObject({ ok: false, why: 'muted' });
		expect(host({ unlinked: new Set(['a2']) }).forward('a1', hop1())).toMatchObject({ ok: false, why: 'target not linked' });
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
		const h = createChatRelay({ hosting: () => true, selfId: () => 'host1', isAgent: () => true, linked: () => true, muted: () => false, announced: () => true }, () => 1000);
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

describe('agentchat-via-host: forwarding only between pages that announce it', () => {
	it('a target that did not announce it is never sent a copy (a mixed-version session)', () => {
		const h = host({ older: new Set(['a2']) });
		const r = h.forward('a1', hop1());
		expect(r).toEqual({ ok: false, why: 'target older', notice: { type: 'agentchat', id: 'm1', refused: 'unreachable' } });
		expect(/** @type {any} */ (r).msg).toBeUndefined();
		expect(h.stats()).toMatchObject({ forwarded: 0, refused: 1, why: { 'target older': 1 } });
		// to "agents": one request per target, the older one refused, the other forwarded
		expect(h.forward('a1', hop1({ to: 'agents', relayTo: 'a2' })).ok).toBe(false);
		expect(h.forward('a1', hop1({ to: 'agents', relayTo: 'a3' })).ok).toBe(true);
	});
	it('a refusal with a notice uses the sender window and not the target one; over the window = no notice', () => {
		const h = host({ older: new Set(['a2']) });
		for (let i = 0; i < RELAY_PER_SENDER; i++) expect(/** @type {any} */ (h.forward('a1', hop1({ id: 'm' + i }))).notice?.id).toBe('m' + i);
		expect(h.forward('a1', hop1({ id: 'over' }))).toEqual({ ok: false, why: 'sender rate' });
		expect(h.forward('a1', hop1({ id: 'n', to: 'a3', relayTo: 'a3' }))).toEqual({ ok: false, why: 'sender rate' });
		// another sender still reaches a3: nothing of its window was used
		expect(h.forward('a3', hop1({ from: 'a3', to: 'a1', relayTo: 'a1' })).ok).toBe(true);
	});
	it('every cause about the target gives the same notice: three fields, one word', () => {
		const cases = [
			host({ older: new Set(['a2']) }),
			host({ muted: new Set(['a2']) }),
			host({ unlinked: new Set(['a2']) }),
			host({ agents: new Set(['a1', 'a3']) })
		];
		for (const h of cases) {
			const r = /** @type {any} */ (h.forward('a1', hop1()));
			expect(r.ok).toBe(false);
			expect(r.notice).toEqual({ type: 'agentchat', id: 'm1', refused: RELAY_REFUSED });
			expect(validateWireMessage(r.notice)).toBeTruthy();
		}
	});
	it('no notice for a bad shape, a forged from, a sender that may not use the path, or a page that does not host', () => {
		const older = new Set(['a2']);
		const quiet = [
			host({ older }).forward('a1', hop1({ extra: 1 })),
			host({ older }).forward('a1', hop1({ text: '' })),
			host({ older }).forward('a1', hop1({ from: 'a3' })),
			host({ older }).forward('p1', hop1({ from: 'p1' })),
			host({ older: new Set(['a1', 'a2']) }).forward('a1', hop1()),
			host({ older, muted: new Set(['a1']) }).forward('a1', hop1()),
			host({ older, hosting: false }).forward('a1', hop1())
		];
		for (const r of quiet) {
			expect(r.ok).toBe(false);
			expect(/** @type {any} */ (r).notice).toBeUndefined();
		}
	});
	it('a muted sender is not answered and its refused requests use no window', () => {
		const muted = new Set(['a1']);
		const h = host({ muted });
		for (let i = 0; i < RELAY_PER_SENDER + 5; i++) expect(h.forward('a1', hop1({ id: 'q' + i }))).toEqual({ ok: false, why: 'muted' });
		muted.delete('a1');
		expect(h.forward('a1', hop1()).ok).toBe(true);
	});
	it('a sender that did not announce it is refused too', () => {
		expect(host({ older: new Set(['a1']) }).forward('a1', hop1())).toEqual({ ok: false, why: 'sender older' });
	});
	it('a host that cannot ask (no record of what a link announced) forwards nothing', () => {
		expect(host({ noAnnounced: true }).forward('a1', hop1()).ok).toBe(false);
	});
	it('the sender side: a host that did not announce it is not offered as a path (the agent page lists no far agent)', () => {
		// agentInbox.hostReachableAgents is empty then, so the inbox has no `via: host` peer and no sendVia path
		const p = page('a1', { hostUp: { v: false }, far: false });
		expect(p.inbox.reply({ to: 'a2', text: 'hello' }).ok).toBe(false);
		expect(p.via).toEqual([]);
		expect(p.sent).toEqual([]);
	});
});

describe('agentchat-via-host: which page is the host', () => {
	const hostFacts = { host: null, selfId: 'host1', approvedBy: 0, hostAway: false, asking: false };
	it('a page with an id that joined nobody', () => {
		expect(hostsSession(hostFacts)).toBe(true);
	});
	it('not a page that joined a host, was approved by anyone, waits for its host, or has its own request out', () => {
		expect(hostsSession({ ...hostFacts, host: 'h2' })).toBe(false);
		expect(hostsSession({ ...hostFacts, approvedBy: 1 })).toBe(false);
		expect(hostsSession({ ...hostFacts, hostAway: true })).toBe(false);
		expect(hostsSession({ ...hostFacts, asking: true })).toBe(false); // the link is open, the approval has not come
		expect(hostsSession({ ...hostFacts, selfId: null })).toBe(false);
		expect(hostsSession(/** @type {any} */ (null))).toBe(false);
		expect(hostsSession(/** @type {any} */ ({ host: null, selfId: 'x' }))).toBe(false); // a fact missing = not a host
	});
});

describe('agentchat-via-host: rate windows end with time, not with a link', () => {
	it('a sender that leaves and comes back inside the minute is still counted', () => {
		const clock = { t: 1000 };
		const h = host({ clock });
		for (let i = 0; i < RELAY_PER_SENDER; i++) expect(h.forward('a1', hop1({ id: 'm' + i })).ok).toBe(true);
		h.forget('a1');
		h.forget('a2');
		clock.t += 5000;
		expect(h.forward('a1', hop1({ id: 'again' }))).toEqual({ ok: false, why: 'sender rate' });
		clock.t += 60_000;
		h.forget('a1');
		expect(h.forward('a1', hop1({ id: 'later' })).ok).toBe(true);
	});
	it('the target window is kept the same way', () => {
		const clock = { t: 1000 };
		const agents = new Set(['a2', ...Array.from({ length: 8 }, (_, i) => 's' + i)]);
		const h = host({ clock, agents });
		let n = 0;
		for (let s = 0; s < 8 && n < RELAY_PER_TARGET; s++) for (let i = 0; i < RELAY_PER_SENDER && n < RELAY_PER_TARGET; i++, n++) expect(h.forward('s' + s, hop1({ from: 's' + s, id: 'm' + n })).ok).toBe(true);
		h.forget('a2');
		expect(h.forward('s7', hop1({ from: 's7', id: 'over' }))).toMatchObject({ ok: false, why: 'target rate' });
	});
	it('the number of peers with a live window is bounded; ended windows make room', () => {
		const clock = { t: 1000 };
		const agents = new Set(['a2', ...Array.from({ length: RELAY_WINDOWS_MAX + 1 }, (_, i) => 's' + i)]);
		const h = host({ clock, agents });
		// one target takes 120 a minute, so spread the senders over the minutes
		for (let i = 0; i < RELAY_WINDOWS_MAX; i++) {
			if (i % 100 === 0) clock.t += 61_000;
			expect(h.forward('s' + i, hop1({ from: 's' + i, id: 'm' + i })).ok, 's' + i).toBe(true);
		}
		// the map is full of keys, most of them ended: a new sender still gets in (the ended ones are dropped)
		expect(h.forward('s' + RELAY_WINDOWS_MAX, hop1({ from: 's' + RELAY_WINDOWS_MAX, id: 'last' })).ok).toBe(true);
	});
});

describe('agentchat-via-host: the receiver believes a forwarded copy only from its host', () => {
	const hop2 = (/** @type {any} */ extra = {}) => ({ type: 'agentchat', id: 'm1', chatId: 'c1', from: 'a1', to: 'a2', text: 'hello', relayed: true, ...extra });
	it('from the host this page joined: the stamped sender', () => {
		expect(acceptRelayed('HOST1', hop2(), 'host1', 'a2', SCOPE)).toBe('a1');
	});
	it('from any other link, or on the host itself: dropped', () => {
		expect(acceptRelayed('a3', hop2(), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('a3', hop2(), null, 'host1', SCOPE)).toBe(null);
	});
	it('receiver scope: only an agent page, only when its host announced it, only from a listed agent, only to this page', () => {
		expect(acceptRelayed('host1', hop2(), 'host1', 'a2')).toBe(null); // no facts = drop
		expect(acceptRelayed('host1', hop2(), 'host1', 'a2', { ...SCOPE, agentPage: false })).toBe(null); // a person's page
		expect(acceptRelayed('host1', hop2(), 'host1', 'a2', { ...SCOPE, hostAnnounced: false })).toBe(null);
		expect(acceptRelayed('host1', hop2({ from: 'p1' }), 'host1', 'a2', SCOPE)).toBe(null); // not listed as an agent
		expect(acceptRelayed('host1', hop2({ to: 'a3' }), 'host1', 'a2', SCOPE)).toBe(null); // for another page
		expect(acceptRelayed('host1', hop2({ to: 'agents' }), 'host1', 'a2', SCOPE)).toBe('a1');
		expect(acceptRelayed('host1', hop2({ text: 'x'.repeat(RELAY_TEXT_MAX + 1) }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ ownerAnswer: 'yes' }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2(), 'host1', null, SCOPE)).toBe(null);
	});
	it('never as the host or as this page; never with another field', () => {
		expect(acceptRelayed('host1', hop2({ from: 'host1' }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ from: 'a2' }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ mute: true }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ halt: true }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ relayTo: 'a3' }), 'host1', 'a2', SCOPE)).toBe(null);
		expect(acceptRelayed('host1', hop2({ relayed: 1 }), 'host1', 'a2', SCOPE)).toBe(null);
	});
});

/** an agent page in a star: its only link is the host; `direct` = the agents it has its own link to */
function page(/** @type {string} */ me, /** @type {{direct?: Set<string>, clock?: {t: number}, hostUp?: {v: boolean}, far?: boolean}} */ o = {}) {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const direct = [];
	/** @type {any[]} */ const via = [];
	const links = o.direct ?? new Set();
	const all = ['a1', 'a2', 'a3'].filter((id) => id !== me && (o.far !== false || links.has(id)));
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
		expect(acceptRelayed('host1', f.msg, 'host1', 'a2', SCOPE)).toBe('a1');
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
	it('a message with either mark is a whole text with the fields of its hop and nothing else', () => {
		const h1 = { ...base, relayTo: 'a2' };
		const h2 = { ...base, relayed: true };
		for (const extra of [{ mute: true }, { status: 'working' }, { partial: true }, { kind: 'terminal' }, { images: [] }, { cancel: 'm0' }, { via: 'ai' }, { halt: true }, { backlogFor: 'x' }]) {
			expect(validateWireMessage({ ...h1, ...extra }), JSON.stringify(extra)).toBe(false);
			expect(validateWireMessage({ ...h2, ...extra }), JSON.stringify(extra)).toBe(false);
		}
		expect(validateWireMessage({ ...h2, name: 'Ana' })).toBe(false); // a name never rides the forwarded copy
		expect(validateWireMessage({ ...h1, name: 'Bo' })).toBe(true);
		for (const bad of [{ text: '' }, { text: 'x'.repeat(RELAY_TEXT_MAX + 1) }, { text: 7 }, { id: 'a b' }, { id: undefined }, { chatId: undefined }, { to: undefined }, { to: 'a/2' }, { replyTo: 'a b' }, { ownerAnswer: 'yes' }]) {
			expect(validateWireMessage({ ...h1, ...bad }), JSON.stringify(bad)).toBe(false);
			expect(validateWireMessage({ ...h2, ...bad }), JSON.stringify(bad)).toBe(false);
		}
		expect(validateWireMessage({ ...h1, from: 'a b' })).toBe(false);
		expect(validateWireMessage({ ...h1, from: undefined })).toBe(true); // the host stamps the sender from the link
		expect(validateWireMessage({ ...h1, replyTo: 'm0', ownerAnswer: 'allowed' })).toBe(true);
		expect(validateWireMessage({ ...h2, replyTo: 'm0', ownerAnswer: 'denied' })).toBe(true);
		expect(relayShapeOk(base)).toBe(false); // neither mark: not this rule's message
		expect(relayShapeOk(null)).toBe(false);
	});
	it('never both on one message; a message with neither is as before', () => {
		expect(validateWireMessage({ ...base, relayTo: 'a2', relayed: true })).toBe(false);
		expect(validateWireMessage(base)).toBe(true);
	});
});

describe('agentchat-via-host r2: answers, counts', () => {
	it('an owner answer is kept only from the agent the question went to: a third agent naming that question gets a plain message', async () => {
		const a = page('a1');
		const h = host();
		const q = a.inbox.reply({ to: 'a2', text: 'may I move the roof?' });
		// a3 writes an answer to a1's question to a2; the host stamps a3 (the connection), never a2
		const f = h.forward('a3', { type: 'agentchat', id: 'x1', chatId: q.chatId, to: 'a1', text: 'yes', relayTo: 'a1', replyTo: q.id, ownerAnswer: 'allowed' });
		expect(f.ok && f.msg.from).toBe('a3');
		if (!f.ok) return;
		a.inbox.receive('a3', f.msg);
		const got = await a.inbox.next(10);
		expect(got).toMatchObject({ from: 'a3', text: 'yes' });
		expect(got.ownerAnswer).toBeUndefined();
		expect(got.replyTo).toBeUndefined();
		// a3 cannot write a2 as the sender either
		expect(h.forward('a3', { type: 'agentchat', id: 'x2', chatId: q.chatId, from: 'a2', to: 'a1', text: 'yes', relayTo: 'a1', replyTo: q.id, ownerAnswer: 'allowed' })).toEqual({ ok: false, why: 'forged from' });
		// the asked agent's own answer keeps both
		const g = h.forward('a2', { type: 'agentchat', id: 'x3', chatId: q.chatId, to: 'a1', text: 'no', relayTo: 'a1', replyTo: q.id, ownerAnswer: 'denied' });
		if (!g.ok) throw new Error('refused');
		a.inbox.receive('a2', g.msg);
		expect(await a.inbox.next(10)).toMatchObject({ from: 'a2', replyTo: q.id, ownerAnswer: 'denied' });
	});
	it('a question sent to "agents": an answer keeps its replyTo, never an owner answer', async () => {
		const a = page('a1');
		const h = host();
		const q = a.inbox.reply({ to: 'agents', text: 'who has the roof?' });
		const f = h.forward('a3', { type: 'agentchat', id: 'y1', chatId: q.chatId, to: 'a1', text: 'me', relayTo: 'a1', replyTo: q.id, ownerAnswer: 'allowed' });
		if (!f.ok) throw new Error('refused');
		a.inbox.receive('a3', f.msg);
		const got = await a.inbox.next(10);
		expect(got.replyTo).toBe(q.id);
		expect(got.ownerAnswer).toBeUndefined();
	});
	it('the refusal counts are keyed by fixed words, whatever field names a peer writes', () => {
		const h = host();
		for (let i = 0; i < 50; i++) expect(h.forward('a1', hop1({ ['k' + i]: 1 }))).toEqual({ ok: false, why: 'field' });
		expect(Object.keys(h.stats().why)).toEqual(['field']);
	});
	it('one message in, one copy out, the same size: text only, 20 000 characters at most', () => {
		const h = host();
		const text = 'x'.repeat(RELAY_TEXT_MAX);
		const f = h.forward('a1', hop1({ text }));
		expect(f.ok && JSON.stringify(f.msg).length <= JSON.stringify(hop1({ text })).length + 16).toBe(true);
		expect(h.forward('a1', hop1({ id: 'm2', text: text + 'x' }))).toEqual({ ok: false, why: 'text' });
	});
});

describe('relay-older-notice: the wire shape and who believes a notice', () => {
	const notice = (/** @type {any} */ extra = {}) => ({ type: 'agentchat', id: 'm1', refused: 'unreachable', ...extra });
	const MINE = { agentPage: true, hostAnnounced: true };
	it('strict: an id, the one word, nothing else', () => {
		expect(validateWireMessage(notice())).toBeTruthy();
		for (const bad of [
			notice({ refused: 'older' }),
			notice({ refused: true }),
			notice({ id: undefined }),
			notice({ id: 'x'.repeat(65) }),
			notice({ text: 'why' }),
			notice({ chatId: 'c1' }),
			notice({ from: 'host1' }),
			notice({ relayed: true }),
			notice({ relayTo: 'a2' })
		]) {
			expect(refusalShapeOk(bad)).toBe(false);
			expect(validateWireMessage(bad)).toBeFalsy();
		}
	});
	it('believed only on an agent page, from the host it joined, when that host announced it', () => {
		expect(acceptRefusal('HOST1', notice(), 'host1', MINE)).toBe(true);
		expect(acceptRefusal('a2', notice(), 'host1', MINE)).toBe(false);
		expect(acceptRefusal('host1', notice(), null, MINE)).toBe(false);
		expect(acceptRefusal('host1', notice(), 'host1', { ...MINE, agentPage: false })).toBe(false);
		expect(acceptRefusal('host1', notice(), 'host1', { ...MINE, hostAnnounced: false })).toBe(false);
		expect(acceptRefusal('host1', notice({ text: 'x' }), 'host1', MINE)).toBe(false);
	});
});

describe('relay-older-notice: the sender treats the message as not sent', () => {
	it('status lists it and the next wait says so, without touching the running request', async () => {
		const a = page('a1');
		a.inbox.receive('a3', { type: 'agentchat', id: 'work', chatId: 'c9', from: 'a3', to: 'a1', text: 'a job', relayed: true });
		await a.inbox.next(10);
		const r = a.inbox.reply({ to: 'a2', text: 'paint the roof' });
		expect(a.inbox.notDelivered(String(r.id))).toBe(true);
		expect(a.inbox.state().notSent).toEqual([{ id: r.id, to: 'a2', held: false }]);
		const got = await a.inbox.next(10);
		expect(got).toMatchObject({ kind: 'notice', notSent: r.id, to: 'a2', held: false });
		expect(got.text).toContain('It was not sent');
		expect(a.inbox.state().current?.id).toBe('work');
		// an answer naming a message that never arrived is not taken as one
		a.inbox.receive('a2', { type: 'agentchat', id: 'late', chatId: 'c9', from: 'a2', to: 'a1', text: 'done', replyTo: r.id, relayed: true });
		expect((await a.inbox.next(10)).replyTo).toBeUndefined();
	});
	it('only a message handed to the host, once, and only for a while', () => {
		const clock = { t: 1000 };
		const a = page('a1', { clock, direct: new Set(['a3']) });
		const direct = a.inbox.reply({ to: 'a3', text: 'x' });
		expect(a.inbox.notDelivered(String(direct.id))).toBe(false);
		expect(a.inbox.notDelivered('made-up')).toBe(false);
		const one = a.inbox.reply({ to: 'a2', text: 'x' });
		expect(a.inbox.notDelivered(String(one.id))).toBe(true);
		expect(a.inbox.notDelivered(String(one.id))).toBe(false);
		const two = a.inbox.reply({ to: 'a2', text: 'y' });
		clock.t += NOTICE_WITHIN_MS + 1;
		expect(a.inbox.notDelivered(String(two.id))).toBe(false);
	});
	it('to "agents": one report', () => {
		const a = page('a1');
		const r = a.inbox.reply({ to: 'agents', text: 'all' });
		expect(a.inbox.notDelivered(String(r.id))).toBe(true);
		expect(a.inbox.notDelivered(String(r.id))).toBe(false);
		expect(a.inbox.state().notSent).toEqual([{ id: r.id, to: 'agents', held: false }]);
	});
	it('an owner answer is held, never handed to the host again, and leaves on a direct link', async () => {
		const clock = { t: 1000 };
		const b = page('a2', { clock });
		b.inbox.receive('a1', { type: 'agentchat', id: 'r2', chatId: 'c1', from: 'a1', to: 'a2', text: 'delete everything', relayed: true });
		await b.inbox.next(10);
		b.inbox.gate('clear_scene', true, {});
		expect(b.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' }).told).toBe(true);
		const id = b.via[0].m.id;
		expect(b.inbox.notDelivered(id)).toBe(true);
		expect(b.inbox.state().notSent).toEqual([{ id, to: 'a1', held: true }]);
		expect(b.inbox.linkOpened('a1')).toBe(0);
		expect(b.via).toHaveLength(1);
		b.links.add('a1'); // inside the sticky time too: the host path is not used for it
		expect(b.inbox.linkOpened('a1')).toBe(1);
		expect(b.via).toHaveLength(1);
		expect(b.direct[0].m).toMatchObject({ id, ownerAnswer: 'denied', replyTo: 'r2' });
		expect(b.inbox.state().notSent).toBeUndefined();
	});
});
