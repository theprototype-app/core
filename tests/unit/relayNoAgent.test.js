import { describe, it, expect } from 'vitest';
import { createInbox, OWED_TTL_MS, OWED_PEERS_MAX } from '../../src/lib/agent/agentInboxCore.js';

// relay-no-agent (1.94 union card): the owner's answer on #870's card (Allow once / No / no answer) reaches the AGENT
// that asked, as an answer to its request on that agent's own link, with told: true. In 1.93 the No went out as a new
// message (no replyTo), Allow once told it nothing, and when the asker's link was down at answer time the No was
// dropped (told: false) — or, with the asker gone from the peer list, broadcast as a PERSON's reply (told: true, heard
// by nobody).

/** an agent page (agent1) whose links the test opens and closes @param {{down?: Set<string>, roster?: any[], clock?: {t: number}}} [o] */
function fake(o = {}) {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const direct = [];
	const down = o.down ?? new Set();
	let roster = o.roster ?? [
		{ id: 'host1', name: 'Ana', kind: 'person' },
		{ id: 'agent2', name: 'Voice', kind: 'agent' }
	];
	const deps = {
		selfId: () => 'agent1',
		roleOf: (/** @type {string} */ id) => (id === 'host1' ? 'admin' : 'editor'),
		host: () => 'host1',
		nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
		myName: () => 'Builder',
		peerList: () => roster,
		send: (/** @type {any} */ m) => sent.push(m),
		// the asker's own link: false while it is down
		sendTo: (/** @type {string} */ id, /** @type {any} */ m) => (down.has(id) ? false : (direct.push({ id, m }), true)),
		now: () => o.clock?.t ?? 1000,
		setTimer: () => 0,
		clearTimer: () => {},
		makeId: (() => {
			let n = 0;
			return () => 'm' + ++n;
		})()
	};
	return { inbox: createInbox(deps), sent, direct, down, setRoster: (/** @type {any[]} */ r) => (roster = r) };
}
const ask = { type: 'agentchat', id: 'r2', chatId: 'c1', to: 'agent1', from: 'agent2', text: 'delete everything' };

/** agent2 asked; the destructive call is held for the owner's card */
async function held(/** @type {ReturnType<typeof fake>} */ a) {
	a.inbox.receive('agent2', ask);
	await a.inbox.next(10);
	const g = a.inbox.gate('clear_scene', true, {});
	expect(g?.relayConfirm).toBe(true);
	return g;
}
const toAsker = (/** @type {ReturnType<typeof fake>} */ a) => a.direct.filter((d) => d.id === 'agent2').map((d) => d.m);

describe('relay-no-agent: every answer on the owner card reaches the asking agent', () => {
	it('No: an answer to its request (replyTo) on its own link, told: true; nothing broadcast', async () => {
		const a = fake();
		await held(a);
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r).toMatchObject({ ok: true, allowed: false, told: true, held: false });
		const got = toAsker(a);
		expect(got).toHaveLength(1);
		expect(got[0]).toMatchObject({ to: 'agent2', replyTo: 'r2', chatId: 'c1', text: 'No: Ana did not allow me to clear the whole scene. I did not do it.' });
		expect(a.sent.filter((m) => m.text === r.text)).toHaveLength(0);
		expect(a.inbox.gate('create_objects', true, {})?.cancelled).toBe(true); // the request stays refused
	});
	it('Allow once: the asker hears it at once, as an answer to its request; the call then runs', async () => {
		const a = fake();
		const g = await held(a);
		const r = a.inbox.relayAnswer('r2', true, { owner: 'Ana', summary: 'clear the whole scene', call: g?.call });
		expect(r).toMatchObject({ ok: true, allowed: true, told: true });
		expect(toAsker(a)).toEqual([expect.objectContaining({ replyTo: 'r2', text: 'Allowed once: Ana allowed me to clear the whole scene. Doing it now.' })]);
		expect(a.inbox.gate('clear_scene', true, {})).toBeNull();
	});
	it('no answer in time: the asker hears it the same way', async () => {
		const a = fake();
		await held(a);
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene', unasked: true });
		expect(r).toMatchObject({ told: true, text: 'No: I could not ask Ana, so I did not clear the whole scene.' });
		expect(toAsker(a)[0]).toMatchObject({ replyTo: 'r2', text: r.text });
	});
	it('the asker\'s link is down at answer time: the No is held (told: false, held: true) and leaves when the link opens', async () => {
		const a = fake();
		await held(a);
		a.down.add('agent2');
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r).toMatchObject({ told: false, held: true });
		expect(toAsker(a)).toHaveLength(0);
		expect(a.inbox.linkOpened('agent2')).toBe(0); // still down: still held
		a.down.delete('agent2');
		expect(a.inbox.linkOpened('agent2')).toBe(1);
		expect(toAsker(a)).toEqual([expect.objectContaining({ replyTo: 'r2', text: r.text })]);
		expect(a.inbox.linkOpened('agent2')).toBe(0); // sent once
	});
	it('the asker gone from the peer list at answer time: still an answer to the AGENT, never a person\'s reply to all', async () => {
		const a = fake();
		await held(a);
		a.down.add('agent2');
		a.setRoster([{ id: 'host1', name: 'Ana', kind: 'person' }]);
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r).toMatchObject({ told: false, held: true });
		expect(a.sent.filter((m) => m.text === r.text)).toHaveLength(0);
		a.down.delete('agent2');
		// fable-read-930: the link is open but the session does not list an agent on that id (yet): still held
		expect(a.inbox.linkOpened('agent2')).toBe(0);
		expect(toAsker(a)).toHaveLength(0);
		a.setRoster([{ id: 'host1', name: 'Ana', kind: 'person' }, { id: 'agent2', name: 'Voice', kind: 'agent' }]);
		expect(a.inbox.linkOpened('agent2')).toBe(1);
		expect(toAsker(a)[0]).toMatchObject({ to: 'agent2', replyTo: 'r2' });
	});
	it('fable-read-930: a PERSON\'s tab that comes in on the asker\'s id gets nothing (the held answer was an agent\'s)', async () => {
		const a = fake();
		await held(a);
		a.down.add('agent2');
		a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		a.down.delete('agent2');
		a.setRoster([{ id: 'host1', name: 'Ana', kind: 'person' }, { id: 'agent2', name: 'Voice', kind: 'person' }]);
		expect(a.inbox.linkOpened('agent2')).toBe(0);
		expect(a.direct).toHaveLength(0);
	});
	it('fable-read-930: a held answer is dropped after OWED_TTL_MS: a link that comes back later hears nothing stale', async () => {
		const clock = { t: 1000 };
		const a = fake({ clock });
		const g = await held(a);
		a.down.add('agent2');
		expect(a.inbox.relayAnswer('r2', true, { owner: 'Ana', summary: 'clear the whole scene', call: g?.call })).toMatchObject({ allowed: true, told: false, held: true });
		a.down.delete('agent2');
		clock.t += OWED_TTL_MS + 1;
		expect(a.inbox.linkOpened('agent2')).toBe(0);
		expect(a.direct).toHaveLength(0);
		clock.t = 1000; // gone, not waiting: the clock going back does not bring it back
		expect(a.inbox.linkOpened('agent2')).toBe(0);
	});
	it('fable-read-930: counterfactual: just inside OWED_TTL_MS the held answer still leaves', async () => {
		const clock = { t: 1000 };
		const a = fake({ clock });
		await held(a);
		a.down.add('agent2');
		a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		a.down.delete('agent2');
		clock.t += OWED_TTL_MS;
		expect(a.inbox.linkOpened('agent2')).toBe(1);
	});
	it('fable-read-930: answers are held for at most OWED_PEERS_MAX agents: the longest-waiting one is dropped', async () => {
		const n = OWED_PEERS_MAX + 2;
		const roster = [{ id: 'host1', name: 'Ana', kind: 'person' }, ...Array.from({ length: n }, (_, i) => ({ id: 'ag' + i, name: 'A' + i, kind: 'agent' }))];
		const down = new Set(roster.map((r) => r.id));
		const a = fake({ roster, down });
		for (let i = 0; i < n; i++) {
			a.inbox.receive('ag' + i, { ...ask, id: 'q' + i, from: 'ag' + i });
			await a.inbox.next(10);
			expect(a.inbox.gate('clear_scene', true, {})?.relayConfirm).toBe(true);
			expect(a.inbox.relayAnswer('q' + i, false, { owner: 'Ana', summary: 'clear the whole scene' })).toMatchObject({ held: true });
		}
		down.clear();
		const sentTo = roster.filter((r) => r.kind === 'agent').map((r) => a.inbox.linkOpened(r.id));
		expect(sentTo.slice(0, 2)).toEqual([0, 0]); // the two that waited longest
		expect(sentTo.slice(2).every((x) => x === 1)).toBe(true);
		expect(a.direct).toHaveLength(OWED_PEERS_MAX);
	});
	it('counterfactual: an AI app (a person\'s tab, via: ai) still gets the reply to its request, not a held message', async () => {
		const a = fake();
		a.inbox.receive('host1', { ...ask, from: 'host1', via: 'ai' });
		await a.inbox.next(10);
		expect(a.inbox.gate('clear_scene', true, {})?.relayConfirm).toBe(true);
		const r = a.inbox.relayAnswer('r2', false, { owner: 'Ana', summary: 'clear the whole scene' });
		expect(r.told).toBe(true);
		expect(a.sent.find((m) => m.text === r.text)).toMatchObject({ to: 'host1', replyTo: 'r2' });
		expect(a.inbox.relayAnswer('r2', true).ok).toBe(false);
	});
});
