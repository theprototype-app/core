// Invite joins under failed dials, the kind an invite gives, and guests' use of the host's mesh provider.
// Each row's old behaviour is named in its title; the row fails on that behaviour.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, withdrawn, peersStore, userdataStore, writable, jobs, limitStore } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		writable,
		/** the host cards shown, with their buttons */
		cards: /** @type {{id?: string, text: string, actions: {label: string, action: () => void}[], sub?: string}[]} */ ([]),
		withdrawn: /** @type {string[]} */ ([]),
		peersStore: writable(/** @type {any} */ (null)),
		userdataStore: writable(/** @type {any[]} */ ([])),
		/** generateMesh calls */
		jobs: /** @type {any[]} */ ([]),
		limitStore: writable(5)
	};
});

vi.mock('../../src/stores/appStore.js', () => ({
	peers: peersStore,
	userdata: userdataStore,
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	// the Allow card is an ask card (#776): one per request, withdrawn when the wait runs out
	showAskToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions, /** @type {any} */ _close, /** @type {any} */ opts) =>
		cards.push({ id, text, actions: actions ?? [], ...(opts?.sub ? { sub: opts.sub } : {}) }),
	withdrawAskToast: (/** @type {string} */ id) => withdrawn.push(id)
}));
vi.mock('$lib/cloudHooks', () => ({ knownRoleOf: () => null }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('$lib/ai/meshProviders.js', () => ({ meshGenReady: () => true, peerMeshLimit: limitStore }));
vi.mock('$lib/ai/meshJobs', () => ({ generateMesh: (/** @type {any} */ o) => (jobs.push(o), Promise.resolve()) }));

import { createJoinGate, INVITE_LIMITS as L } from '../../src/lib/inviteLimits.js';
import { createInvite, tokenOf, verifyInviteDial, isAgentPeer, resetInviteJoinGate, inviteJoinsPaused, admittedAgent, admittedInviteOf, noteAdmittedLeft, inviteIdOf } from '../../src/lib/inviteStore.js';
import { dialInvite } from '../../src/lib/inviteCore.js';
import { handleHostRelay as handleMeshRelay, refuseReason, requestHostMesh, ACK_TIMEOUT_MS, ALLOW_WAIT_MS } from '../../src/lib/agent/hostRelay.js';
const { clampPeerMeshLimit, PEER_MESH_LIMIT_DEFAULT } = /** @type {typeof import('../../src/lib/ai/meshProviders.js')} */ (
	await vi.importActual('../../src/lib/ai/meshProviders.js')
);

const T0 = 1_800_000_000_000;
const HOST = 'hostaaaa1111';

describe('join gate: dials naming no invite never pause invite joins', () => {
	it('thirty uncounted failures in a minute do not pause (they did: any eleven paused)', () => {
		const g = createJoinGate();
		for (let i = 0; i < 30; i++) g.fail('junk' + i, 'unknown', { counted: false }, T0 + i * 100);
		expect(g.paused(T0 + 3100)).toBe(false);
		expect(g.summary().count).toBe(30); // still shown in the collapsed row
	});
	it('counted failures still pause past the limit (unchanged)', () => {
		const g = createJoinGate();
		let tipped = 0;
		for (let i = 0; i <= L.failMax; i++) if (g.fail('bad' + i, 'bad-proof', {}, T0 + i * 100).justPaused) tipped++;
		expect(tipped).toBe(1);
		expect(g.paused(T0 + L.failMax * 100 + 1)).toBe(true);
	});
});

describe('verifyInviteDial', () => {
	beforeEach(() => {
		resetInviteJoinGate();
	});
	/** @param {'agent'|'person'} kind */
	const mint = (kind) => {
		const r = createInvite({ hostId: HOST, kind, role: 'edit', maxUses: 25 });
		expect(r.refused).toBe(null);
		const token = /** @type {string} */ (tokenOf(/** @type {any} */ (r.record).id));
		return { record: /** @type {any} */ (r.record), dial: (/** @type {string} */ peer) => dialInvite(token, peer, HOST) };
	};

	it('thirty junk dials (an invite id this host never made), then a valid invite joins', () => {
		const inv = mint('agent');
		for (let i = 0; i < 30; i++) {
			const res = verifyInviteDial('junk' + i, { v: 1, i: 'ffffffffffff', p: '00' }, HOST);
			expect(res.ok).toBe(false);
			expect(/** @type {any} */ (res).reason).toBe('unknown');
		}
		expect(inviteJoinsPaused()).toBe(false);
		const ok = verifyInviteDial('agentpeer01', inv.dial('agentpeer01'), HOST, { kind: 'agent' });
		expect(ok.ok).toBe(true);
	});

	it('a valid proof is let in during a pause (it heard "paused" before); a bad one still hears it', () => {
		const target = mint('person');
		const other = mint('agent');
		const good = /** @type {any} */ (target.dial('peerbad'));
		for (let i = 0; i <= L.failMax; i++) verifyInviteDial('peerbad' + i, { ...good, p: '0'.repeat(good.p.length) }, HOST);
		expect(inviteJoinsPaused()).toBe(true);
		const bad = /** @type {any} */ (verifyInviteDial('peerbadx', { ...good, p: '1'.repeat(good.p.length) }, HOST));
		expect(bad.ok).toBe(false);
		expect(bad.reason).toBe('paused');
		const res = verifyInviteDial('agentpeer02', other.dial('agentpeer02'), HOST, { kind: 'agent' });
		expect(res.ok).toBe(true);
	});

	it('an AGENT invite makes the peer an agent even when its dial claims nothing (it was the dial\'s word only)', () => {
		const inv = mint('agent');
		expect(isAgentPeer('quietagent1')).toBe(false);
		const res = verifyInviteDial('quietagent1', inv.dial('quietagent1'), HOST, {});
		expect(res.ok).toBe(true);
		expect(isAgentPeer('quietagent1')).toBe(true);
		const use = inv.record && /** @type {any} */ (res).inviteId;
		expect(use).toBe(inv.record.id);
	});

	it('a PERSON invite with no claim stays a person; a claim to be an agent is still kept', () => {
		const inv = mint('person');
		expect(verifyInviteDial('person0001', inv.dial('person0001'), HOST, {}).ok).toBe(true);
		expect(isAgentPeer('person0001')).toBe(false);
		expect(verifyInviteDial('claimant01', inv.dial('claimant01'), HOST, { kind: 'agent' }).ok).toBe(true);
		expect(isAgentPeer('claimant01')).toBe(true);
	});

	it('settings-map-114: admittedAgent is the invite record\'s kind, never the dial\'s word, and only while that connection lasts', () => {
		const person = mint('person');
		expect(verifyInviteDial('claimant02', person.dial('claimant02'), HOST, { kind: 'agent' }).ok).toBe(true);
		expect(isAgentPeer('claimant02')).toBe(true);
		expect(admittedAgent('claimant02')).toBe(false);
		expect(admittedInviteOf('claimant02')).toBe(null);
		expect(admittedAgent('nobody00001')).toBe(false);
		const agent = mint('agent');
		expect(verifyInviteDial('quietagent2', agent.dial('quietagent2'), HOST, {}).ok).toBe(true);
		expect(admittedAgent('QuietAgent2')).toBe(true);
		expect(admittedInviteOf('quietagent2')).toBe(agent.record.id);
		noteAdmittedLeft('quietagent2');
		expect(admittedAgent('quietagent2')).toBe(false);
		expect(admittedInviteOf('quietagent2')).toBe(null);
		expect(inviteIdOf('quietagent2')).toBe(agent.record.id); // the Users row and the roles check keep theirs
		// a new checked dial is a new row
		expect(verifyInviteDial('quietagent2', agent.dial('quietagent2'), HOST, {}).ok).toBe(true);
		expect(admittedAgent('quietagent2')).toBe(true);
	});
});

describe('guests and the host mesh provider', () => {
	/** @type {any[]} */
	let sent;
	beforeEach(() => {
		cards.length = 0;
		withdrawn.length = 0;
		jobs.length = 0;
		sent = [];
		limitStore.set(5);
		userdataStore.set([['guestaa11bb22', 'Ana']]);
		const conn = { open: true, send: (/** @type {any} */ m) => sent.push(m) };
		// a fresh host peer id per test = a fresh session (the count and the Allow are per session)
		peersStore.set({ peer: { id: 'host-' + Math.random().toString(36).slice(2) }, connections: { guestaa11bb22: conn, hostx: conn } });
	});
	const ask = (/** @type {string} */ id, prompt = 'a stone well') => handleMeshRelay('guestaa11bb22', { type: 'meshgenreq', id, prompt });
	const acks = (/** @type {string} */ id) => sent.filter((m) => m.type === 'meshgenack' && m.id === id);
	const flush = () => new Promise((r) => setTimeout(r, 0));

	it('the first request waits for the host\'s Allow, nothing runs before (it ran at once)', async () => {
		await ask('r1');
		expect(jobs.length).toBe(0);
		expect(acks('r1')).toEqual([expect.objectContaining({ ok: false, waiting: true })]);
		expect(cards.length).toBe(1);
		expect(cards[0].text).toMatch(/^Ana wants to generate a mesh/);
		expect(cards[0].sub).toBe('GUESTA');
		cards[0].actions.find((a) => a.label === 'Allow')?.action();
		await flush();
		expect(jobs.length).toBe(1);
		expect(acks('r1').at(-1)).toEqual(expect.objectContaining({ ok: true }));
	});

	it('an Allow card nobody answers is withdrawn after the wait and the asker hears no', async () => {
		vi.useFakeTimers();
		try {
			await ask('r9');
			expect(cards.length).toBe(1);
			await vi.advanceTimersByTimeAsync(ALLOW_WAIT_MS + 1);
			expect(withdrawn).toEqual([cards[0].id]);
			expect(acks('r9').at(-1)).toEqual(expect.objectContaining({ ok: false, error: 'the host did not allow mesh generation' }));
			cards[0].actions.find((a) => a.label === 'Allow')?.action();
			expect(jobs.length).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('Deny refuses and runs nothing', async () => {
		await ask('d1');
		cards[0].actions.find((a) => a.label === 'Deny')?.action();
		await flush();
		expect(jobs.length).toBe(0);
		expect(acks('d1').at(-1)).toEqual(expect.objectContaining({ ok: false, error: expect.stringMatching(/did not allow/) }));
	});

	it('once allowed, later requests run without a card, up to the session count, then refuse saying which', async () => {
		limitStore.set(2);
		await ask('a1');
		cards[0].actions.find((a) => a.label === 'Allow')?.action();
		await flush();
		await flush();
		await ask('a2');
		await flush();
		expect(cards.filter((c) => c.actions.length).length).toBe(1);
		expect(jobs.length).toBe(2);
		await ask('a3');
		expect(jobs.length).toBe(2);
		expect(acks('a3').at(-1)).toEqual(expect.objectContaining({ ok: false, error: expect.stringMatching(/used the 2 meshes .*Settings ▸ AI/) }));
	});

	it('a count of 0 refuses every guest request without a card', async () => {
		limitStore.set(0);
		await ask('z1');
		expect(cards.length).toBe(0);
		expect(acks('z1').at(-1)).toEqual(expect.objectContaining({ ok: false, error: expect.stringMatching(/does not let guests/) }));
	});

	it('refuseReason: the count and the 0 setting; absent count = unchanged', () => {
		const base = { ready: true, role: null, runningForAsker: 0, prompt: 'x' };
		expect(refuseReason(base)).toBe(null);
		expect(refuseReason({ ...base, used: 4, limit: 5 })).toBe(null);
		expect(refuseReason({ ...base, used: 5, limit: 5 })).toMatch(/used the 5 meshes/);
		expect(refuseReason({ ...base, used: 0, limit: 0 })).toMatch(/does not let guests/);
	});

	it('the asker waits for the Allow card instead of timing out at the short ack wait', async () => {
		vi.useFakeTimers();
		try {
			const answer = requestHostMesh('hostx', { prompt: 'a cart' });
			const id = sent.find((m) => m.type === 'meshgenreq')?.id;
			await handleMeshRelay('hostx', { type: 'meshgenack', id, ok: false, waiting: true });
			let settled = false;
			void answer.then(() => (settled = true));
			await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 1000);
			expect(settled).toBe(false);
			await handleMeshRelay('hostx', { type: 'meshgenack', id, ok: true });
			await expect(answer).resolves.toEqual({ ok: true });
			const late = requestHostMesh('hostx', { prompt: 'a barrel' });
			const id2 = sent.filter((m) => m.type === 'meshgenreq').at(-1)?.id;
			await handleMeshRelay('hostx', { type: 'meshgenack', id: id2, ok: false, waiting: true });
			await vi.advanceTimersByTimeAsync(ALLOW_WAIT_MS + 6000);
			await expect(late).resolves.toEqual(expect.objectContaining({ ok: false }));
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('the setting', () => {
	it('clamps to 0..50 and reads junk as the default', () => {
		expect(clampPeerMeshLimit('3')).toBe(3);
		expect(clampPeerMeshLimit(-2)).toBe(0);
		expect(clampPeerMeshLimit(999)).toBe(50);
		expect(clampPeerMeshLimit(null)).toBe(PEER_MESH_LIMIT_DEFAULT);
		expect(clampPeerMeshLimit('lots')).toBe(PEER_MESH_LIMIT_DEFAULT);
	});
});

// plan 90 A6: the take-jobs switch, the host's own pre-answer in this tab's memory
describe('take jobs (plan 90 A6)', async () => {
	const S = await import('../../src/lib/inviteStore.js');
	beforeEach(() => resetInviteJoinGate());
	/** @param {'agent'|'person'} kind @param {'view'|'edit'} role */
	const mint = (kind, role) => {
		const r = createInvite({ hostId: HOST, kind, role, maxUses: 5 });
		const token = /** @type {string} */ (tokenOf(/** @type {any} */ (r.record).id));
		return { id: /** @type {any} */ (r.record).id, dial: (/** @type {string} */ peer) => dialInvite(token, peer, HOST) };
	};
	it('only an Edit agent invite takes the switch; a View agent invite or a person invite never does', async () => {
		const { get } = await import('svelte/store');
		const view = mint('agent', 'view');
		const person = mint('person', 'edit');
		S.setTakeJobs(view.id, true);
		S.setTakeJobs(person.id, true);
		expect([...get(S.takeJobsInvites)]).toEqual([]);
		expect(S.takeJobsOffered(view.id)).toBe(false);
		expect(S.takeJobsOffered(person.id)).toBe(false);
	});
	it('covers only the agent this tab admitted by that invite, and ends on Revoke; never saved', async () => {
		const { get } = await import('svelte/store');
		const inv = mint('agent', 'edit');
		expect(verifyInviteDial('jobagent01', inv.dial('jobagent01'), HOST, { kind: 'agent' }).ok).toBe(true);
		expect(S.takesJobs('jobagent01')).toBe(false);
		S.setTakeJobs(inv.id, true);
		expect(S.takesJobs('jobagent01')).toBe(true);
		expect(S.takesJobs('someoneelse')).toBe(false);
		// nothing of it is in storage (page memory only)
		expect(JSON.stringify(get(S.invites))).not.toMatch(/take|jobs/i); // the saved records carry nothing of it
		S.revokeInvite(inv.id);
		expect(get(S.takeJobsInvites).has(inv.id)).toBe(false);
		expect(S.takesJobs('jobagent01')).toBe(false);
		S.setTakeJobs(inv.id, true); // a revoked invite cannot take it again
		expect(S.takesJobs('jobagent01')).toBe(false);
	});
	it('a second agent on the same link does not take tasks: only the first one it let in', async () => {
		// this file mints past the 10-in-10-minutes limit: mint as if 11 minutes later
		const r = createInvite({ hostId: HOST, kind: 'agent', role: 'edit', maxUses: 5, now: Date.now() + 11 * 60_000 });
		const token = /** @type {string} */ (tokenOf(/** @type {any} */ (r.record).id));
		const inv = { id: /** @type {any} */ (r.record).id, dial: (/** @type {string} */ peer) => dialInvite(token, peer, HOST) };
		expect(verifyInviteDial('jobfirst01', inv.dial('jobfirst01'), HOST, { kind: 'agent' }).ok).toBe(true);
		expect(verifyInviteDial('jobsecond1', inv.dial('jobsecond1'), HOST, { kind: 'agent' }).ok).toBe(true);
		S.setTakeJobs(inv.id, true);
		expect(S.takesJobs('jobfirst01')).toBe(true);
		expect(S.takesJobs('jobsecond1')).toBe(false);
	});
});
