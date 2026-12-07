import { describe, it, expect } from 'vitest';
import { createInbox } from '../../src/lib/agent/agentInboxCore.js';

// relay-no-agent (1.94 union card): the owner's answer on #870's card (Allow once / No / no answer) reaches the AGENT
// that asked, as an answer to its request on that agent's own link, with told: true. In 1.93 the No went out as a new
// message (no replyTo), Allow once told it nothing, and when the asker's link was down at answer time the No was
// dropped (told: false) — or, with the asker gone from the peer list, broadcast as a PERSON's reply (told: true, heard
// by nobody).

/** an agent page (agent1) whose links the test opens and closes @param {{down?: Set<string>, roster?: any[]}} [o] */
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
		now: () => 1000,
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
		a.inbox.linkOpened('agent2');
		expect(toAsker(a)[0]).toMatchObject({ to: 'agent2', replyTo: 'r2' });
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
