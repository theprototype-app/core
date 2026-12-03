// 107b G1 — permissions round 2: a session-long Allow for the scene-wide look kinds (sky, light, post, bake, preset).
//   policy  the kind comes from the TOOL, never from a field; no refused surface is a kind; the same call = the same key
//   grants  This session / Always / a host's grant for a guest: listed, revocable, a guest's grant goes when they leave
//   gate    only the person's buttons grant (the card); a grant answers the next call with no card; a repeat of an open
//           call gets the same question back; Revoke asks again; a guest's question to a host that allowed it is
//           answered by the host's tab with no card and applies in ONE call on the asker
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, peersStore, hostStore, writable } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		writable,
		/** the cards shown, with their buttons */
		cards: /** @type {{id?: string, withdrawn?: boolean, text: string, actions: {label: string, action: () => void}[]}[]} */ ([]),
		peersStore: writable(/** @type {any} */ (null)),
		hostStore: writable(/** @type {string | null} */ (null))
	};
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: peersStore,
	userdata: writable([['GUEST', 'Ana']]),
	// decision-toasts-sweep-2: the gate's prompt is a sticky ask now (same card capture)
	showAskToast: (/** @type {string} */ id, /** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ id, text, actions: actions ?? [] }),
	withdrawAskToast: (/** @type {string} */ id) => cards.forEach((c) => c.id === id && (c.withdrawn = true))
}));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable(null) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: hostStore }));
vi.mock('$lib/inviteStore', () => ({ isAgentPeer: () => false }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));

import { lookKindOf, askKey, LOOK_GRANT_KINDS, LOOK_KIND_WORDS, LOOK_KIND_OF_TOOL } from '../../src/lib/agent/confirmCore.js';
import * as grants from '../../src/lib/ai/showGrants.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { gateScenewide, handleConfirmRelay, setConnectorCallProbe, openQuestions } from '../../src/lib/agent/confirmGate.js';
import { CONFIRM_TTL_MS } from '../../src/lib/agent/confirmCore.js';

const press = (/** @type {string} */ label) => {
	const card = cards[cards.length - 1];
	const b = card?.actions.find((a) => a.label === label);
	if (!b) throw new Error('no button ' + label + ' on ' + JSON.stringify(card?.actions.map((a) => a.label)));
	b.action();
};

describe('policy', () => {
	it('every look tool has a kind from the five; other tools have none', () => {
		expect([...LOOK_GRANT_KINDS]).toEqual(['sky', 'light', 'post', 'bake', 'preset']);
		for (const [tool, kind] of Object.entries(LOOK_KIND_OF_TOOL)) expect(lookKindOf(tool)).toBe(kind);
		for (const t of ['edit_shader', 'create_shader', 'undo_last', 'set_quality', 'show', 'files', 'toString', '__proto__', '', null]) expect(lookKindOf(t)).toBe(null);
	});
	it('no kind or its words is a refused surface', () => {
		const all = [...LOOK_GRANT_KINDS, ...Object.values(LOOK_KIND_WORDS)].join(' ');
		expect(all).not.toMatch(/sign|account|setting|consent|publish|connected|payment/i);
	});
	it('the same call is the same key whatever the key order, the confirmId or the wait', () => {
		expect(askKey('set_sky', { a: 1, b: { y: 2, x: 1 } })).toBe(askKey('set_sky', { b: { x: 1, y: 2 }, a: 1, confirmId: 'c1', wait: 30 }));
		expect(askKey('set_sky', { a: 1 })).not.toBe(askKey('set_sky', { a: 2 }));
		expect(askKey('set_sky', { a: 1 })).not.toBe(askKey('set_light', { a: 1 }));
	});
});

describe('the grants list', () => {
	beforeEach(() => {
		grants.revokeAllGrants();
		grants.sessionAnswers.clear();
		safeStorage.removeItem(grants.GRANTS_KEY);
	});
	it('This session, Always and a guest grant are listed, each in the words the card used', () => {
		grants.allowForSession('sky', 'Claude');
		grants.setAlways('post', true, 'Claude');
		grants.grantGuest('light', 'GUEST', "Ana's Claude");
		const rows = grants.showGrants().map((g) => g.kind + ':' + g.answer + ':' + g.app + ':' + g.what);
		expect(rows).toEqual([
			'post:always:Claude:' + LOOK_KIND_WORDS.post,
			'sky:this time:Claude:' + LOOK_KIND_WORDS.sky,
			"light:this time:Ana's Claude:" + LOOK_KIND_WORDS.light
		]);
	});
	it('a refused surface or an unknown kind is never stored, whatever is asked', () => {
		grants.setAlways('settings', true, 'Claude');
		grants.allowForSession('payment', 'Claude');
		grants.grantGuest('account', 'GUEST', 'x');
		safeStorage.setItem(grants.GRANTS_KEY, JSON.stringify({ Claude: ['consent', 'sky'] }));
		expect(grants.showGrants().map((g) => g.kind)).toEqual(['sky']);
	});
	it('Revoke takes a kind back; a guest grant goes when the guest leaves', () => {
		grants.allowForSession('sky', 'Claude');
		grants.grantGuest('sky', 'GUEST', "Ana's Claude");
		grants.grantGuest('bake', 'GUEST', "Ana's Claude");
		grants.revokeGrant('sky', 'Claude');
		expect(grants.sessionAllowed('sky', 'Claude')).toBe(false);
		expect(grants.guestAllowed('sky', 'GUEST')).toBe(true);
		grants.revokeGrant('sky', "Ana's Claude");
		expect(grants.guestAllowed('sky', 'GUEST')).toBe(false);
		grants.dropGuest('GUEST');
		expect(grants.guestAllowed('bake', 'GUEST')).toBe(false);
		expect(grants.showGrants()).toEqual([]);
	});
});

describe('the gate, in the person’s own tab (the connector)', () => {
	let applied = 0;
	// each test's calls are its own (an open question from an earlier test is not reused)
	let t = 0;
	const A = (/** @type {any} */ o) => ({ ...o, t });
	const change = () => ({ summary: 'the sky to sunset', apply: () => ({ ok: true, n: ++applied }) });
	beforeEach(() => {
		grants.revokeAllGrants();
		grants.sessionAnswers.clear();
		safeStorage.removeItem(grants.GRANTS_KEY);
		cards.length = 0;
		applied = 0;
		t++;
		hostStore.set(null);
		setConnectorCallProbe(() => true);
	});
	it('decision-toasts-sweep-2 (claude:9 row 1): a sticky ask, withdrawn a second before the wait ends; a late press allows nothing', async () => {
		vi.useFakeTimers();
		try {
			const asked = await gateScenewide('set_sky', A({ preset: 'dawn' }), change());
			const card = cards[cards.length - 1];
			expect(card.id).toMatch(/^agent-confirm:/);
			vi.advanceTimersByTime(CONFIRM_TTL_MS - 1001);
			expect(card.withdrawn).toBeUndefined(); // still up: it waits as long as the asker does
			vi.advanceTimersByTime(1);
			expect(card.withdrawn).toBe(true);
			// a stale press (the bell, a card still painted) after the withdrawal answers nothing
			card.actions.find((a) => a.label === 'Allow')?.action();
			vi.advanceTimersByTime(2000);
			const r = await gateScenewide('set_sky', { confirmId: asked.confirmId }, change());
			expect(r.expired).toBe(true);
			expect(applied).toBe(0);
			// and a press inside the wait still counts once, the second press nothing
			const b = await gateScenewide('set_sky', A({ preset: 'noon' }), change());
			const two = cards[cards.length - 1];
			two.actions.find((a) => a.label === 'Deny')?.action();
			two.actions.find((a) => a.label === 'Allow')?.action();
			expect((await gateScenewide('set_sky', { confirmId: b.confirmId }, change())).denied).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
	it('a call asks with four buttons; no argument the app sends answers it', async () => {
		const asked = await gateScenewide('set_sky', A({ preset: 'sunset' }), change());
		expect(asked.needsConfirm).toBe(true);
		expect(cards.length).toBe(1);
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Allow', 'This session', 'Always', 'Deny']);
		// the app's own "answers": a made-up id, its own confirmId with allow args, a re-call with the real id
		const madeUp = await gateScenewide('set_sky', { confirmId: 'c-made-up', allow: true }, change());
		expect(madeUp.error).toMatch(/no question/);
		const again = await gateScenewide('set_sky', { confirmId: asked.confirmId, allow: true, answer: 'Always', grant: 'session' }, change());
		expect(again.needsConfirm).toBe(true);
		expect(applied).toBe(0);
		expect(grants.showGrants()).toEqual([]);
	});
	it('the same call while it is open gets the same question back, not a second card; status lists it', async () => {
		const a = await gateScenewide('set_sky', A({ preset: 'sunset' }), change());
		const b = await gateScenewide('set_sky', A({ preset: 'sunset' }), change());
		expect(b.confirmId).toBe(a.confirmId);
		expect(b.reused).toBe(true);
		expect(cards.length).toBe(1);
		expect(openQuestions('connector:').map((q) => q.confirmId)).toContain(a.confirmId);
		expect(openQuestions('connector:').find((q) => q.confirmId === a.confirmId)?.waitingFor).toBe('the person');
		const c = await gateScenewide('set_sky', A({ preset: 'night' }), change());
		expect(c.confirmId).not.toBe(a.confirmId);
		expect(cards.length).toBe(2);
	});
	it('This session: the call applies, the next sky call applies with no card, other kinds still ask; Revoke asks again', async () => {
		const a = await gateScenewide('set_sky', A({ preset: 'sunset' }), change());
		press('This session');
		const done = await gateScenewide('set_sky', { confirmId: a.confirmId }, change());
		expect(done.ok).toBe(true);
		expect(done.allowedFor).toBe('this session');
		expect(grants.sessionAllowed('sky', 'Claude')).toBe(true);
		expect(grants.alwaysAllowed('sky', 'Claude')).toBe(false);
		const next = await gateScenewide('set_sky', A({ preset: 'noon' }), change());
		expect(next.ok).toBe(true);
		expect(next.allowedFor).toBe('this session');
		expect(cards.length).toBe(1);
		const light = await gateScenewide('set_light', A({ sun: 1 }), change());
		expect(light.needsConfirm).toBe(true);
		expect(cards.length).toBe(2);
		grants.revokeGrant('sky');
		const asked = await gateScenewide('set_sky', A({ preset: 'dusk' }), change());
		expect(asked.needsConfirm).toBe(true);
		expect(cards.length).toBe(3);
	});
	it('Always is stored on this device for this app; another app is asked', async () => {
		const a = await gateScenewide('bake_light', A({ do: 'bake' }), change());
		press('Always');
		await gateScenewide('bake_light', { confirmId: a.confirmId }, change());
		expect(grants.alwaysAllowed('bake', 'Claude')).toBe(true);
		const next = await gateScenewide('bake_light', A({ do: 'bake', again: 1 }), change());
		expect(next.allowedFor).toBe('always');
		expect(grants.alwaysAllowed('bake', 'ChatGPT')).toBe(false);
	});
	it('a tool with no look kind (the scene-default shader) keeps Allow / Deny only, and a grant never covers it', async () => {
		grants.allowForSession('post', 'Claude');
		const a = await gateScenewide('edit_shader', A({ key: 'scene' }), change());
		expect(a.needsConfirm).toBe(true);
		expect(cards[cards.length - 1].actions.map((x) => x.label)).toEqual(['Allow', 'Deny']);
	});
	it('Deny grants nothing', async () => {
		const a = await gateScenewide('set_post', A({ effects: [] }), change());
		press('Deny');
		const r = await gateScenewide('set_post', { confirmId: a.confirmId }, change());
		expect(r.denied).toBe(true);
		expect(grants.showGrants()).toEqual([]);
	});
});

describe('a guest asks the host', () => {
	beforeEach(() => {
		grants.revokeAllGrants();
		cards.length = 0;
	});
	/** a fake host page: what it sends back @returns {{sent: any[], conn: any}} */
	const link = () => {
		const sent = /** @type {any[]} */ ([]);
		return { sent, conn: { open: true, send: (/** @type {any} */ m) => sent.push(m) } };
	};
	it('host side: "This session" answers this and later questions of that kind from that guest with no card', () => {
		const g = link();
		peersStore.set({ peer: { id: 'HOST' }, connections: { GUEST: g.conn } });
		handleConfirmRelay('GUEST', { type: 'agentconfirmreq', id: 'c1', tool: 'set_sky', summary: 'the sky to sunset', kind: 'sky', who: 'Claude' });
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Allow', 'This session', 'Deny']);
		press('This session');
		expect(g.sent[0]).toEqual({ type: 'agentconfirmans', id: 'c1', allow: true, grant: 'session' });
		expect(grants.showGrants().map((r) => r.app + ':' + r.kind)).toEqual(["Ana's Claude:sky"]);
		handleConfirmRelay('GUEST', { type: 'agentconfirmreq', id: 'c2', tool: 'set_sky', summary: 'the sky to noon', kind: 'sky', who: 'Claude' });
		expect(cards.length).toBe(1);
		expect(g.sent[1]).toEqual({ type: 'agentconfirmans', id: 'c2', allow: true, grant: 'session' });
		// another kind still asks; a `kind` field that does not match its tool is refused, never granted
		handleConfirmRelay('GUEST', { type: 'agentconfirmreq', id: 'c3', tool: 'set_light', summary: 'the sun', kind: 'light', who: 'Claude' });
		expect(cards.length).toBe(2);
		handleConfirmRelay('GUEST', { type: 'agentconfirmreq', id: 'c4', tool: 'set_light', summary: 'the sun', kind: 'sky', who: 'Claude' });
		expect(g.sent[g.sent.length - 1]).toMatchObject({ id: 'c4', allow: false });
		// an older guest (no kind field) still gets the card with This session
		handleConfirmRelay('GUEST', { type: 'agentconfirmreq', id: 'c5', tool: 'set_post', summary: 'bloom' });
		expect(cards[cards.length - 1].actions.map((a) => a.label)).toEqual(['Allow', 'This session', 'Deny']);
	});
	it('asker side: a host that answers at once with a session grant applies in the same call', async () => {
		/** @type {any} */
		const h = link();
		let applied = 0;
		h.conn.send = (/** @type {any} */ m) => {
			h.sent.push(m);
			// the host's tab answers by itself (it holds a session grant for us)
			if (m.type === 'agentconfirmreq') queueMicrotask(() => handleConfirmRelay('HOST', { type: 'agentconfirmans', id: m.id, allow: true, grant: 'session' }));
		};
		peersStore.set({ peer: { id: 'GUEST' }, connections: { HOST: h.conn } });
		hostStore.set('HOST');
		setConnectorCallProbe(() => true);
		const r = await gateScenewide('set_sky', { preset: 'sunset' }, { summary: 'the sky to sunset', apply: () => ({ ok: true, n: ++applied }) });
		expect(h.sent[0]).toMatchObject({ type: 'agentconfirmreq', tool: 'set_sky', kind: 'sky', who: 'Claude' });
		expect(r.ok).toBe(true);
		expect(r.allowedFor).toBe('this session');
		expect(applied).toBe(1);
		hostStore.set(null);
	});
	it('asker side: a host that refuses at once is said in the same call, never as pending', async () => {
		/** @type {any} */
		const h = link();
		h.conn.send = (/** @type {any} */ m) => {
			h.sent.push(m);
			if (m.type === 'agentconfirmreq') queueMicrotask(() => handleConfirmRelay('HOST', { type: 'agentconfirmans', id: m.id, allow: false, error: 'view-only peers cannot change the look of this scene' }));
		};
		peersStore.set({ peer: { id: 'GUEST' }, connections: { HOST: h.conn } });
		hostStore.set('HOST');
		let applied = 0;
		const r = await gateScenewide('set_sky', { preset: 'dusk' }, { summary: 'the sky to dusk', apply: () => ({ ok: true, n: ++applied }) });
		expect(r.denied).toBe(true);
		expect(r.error).toMatch(/view-only/);
		expect(applied).toBe(0);
		hostStore.set(null);
	});
});
