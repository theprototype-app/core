// @ts-nocheck — plain fixtures
// decision-toasts-sweep-2 (claude:9 row 2): AN AGENT PAGE THAT HOLDS A LOCK MUST NOT STRAND A PERSON.
// The take-control ask is offer kind take-control (the agent answers for its own lock). On an agent page, when the
// asker is a person who may edit and nobody answers within AGENT_LOCK_ASK_MS, the lock is released to them.
// An agent asker, a viewer, or a person's own page: the ask just stays (sticky) until answered or withdrawn.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => ({ agentPage: true, agents: new Set() }));
vi.mock('../../src/lib/geometries.svelte', () => ({ lockGeometry: () => {} }));
vi.mock('../../src/lib/objectActions', () => ({ selectObject: () => {}, applySelectionSet: () => {}, deselectObject: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => h.agentPage }));
vi.mock('../../src/lib/inviteStore', () => ({ isAgentPeer: (id) => h.agents.has(id) }));

const lc = await import('../../src/lib/lockControl.js');
const app = await import('../../src/stores/appStore.js');
const { myLocks } = await import('../../src/lib/lockHeld.js');
const { lockedObjects } = await import('../../src/stores/sceneStore.js');
const { rolesInfo } = await import('../../src/lib/cloudHooks.js');

const card = (id) => get(app.toastStore).find((t) => t && typeof t === 'object' && t.id === id);
let n = 0;

describe('take-control ask to an agent page (claude:9 row 2)', () => {
	/** @type {any[]} */
	let sent;
	let uuid;
	beforeEach(() => {
		vi.useFakeTimers();
		sent = [];
		uuid = 'obj-' + ++n; // the request limiter is per asker and object: a fresh object per case
		h.agentPage = true;
		h.agents.clear();
		rolesInfo.set(null);
		app.toastStore.set([]);
		app.notificationActions.set({});
		app.peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => sent.push(m) });
		lockedObjects.set([]);
		myLocks.set(new Map([[uuid, 1]]));
	});
	afterEach(() => vi.useRealTimers());
	const unlocks = () => sent.filter((m) => m.type === 'unlock' && m.uuid === uuid);

	it('the ask is an offer of kind take-control that an agent page may answer', () => {
		lc.applyLockRequest({ uuid }, 'ana');
		const row = card(lc.lockAskId('ana', uuid));
		expect(row?.ask).toBe(true);
		expect(row?.offer).toBe('take-control');
		expect(app.agentMayAnswer(row)).toBe(true);
	});

	it('unanswered for 60 s, the lock goes to a person who may edit (the card is withdrawn)', () => {
		lc.applyLockRequest({ uuid }, 'ana');
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS - 1);
		expect(unlocks()).toEqual([]);
		expect(card(lc.lockAskId('ana', uuid))).toBeTruthy();
		vi.advanceTimersByTime(1);
		expect(unlocks().length).toBe(1);
		expect(card(lc.lockAskId('ana', uuid))).toBeUndefined();
		expect(get(myLocks).has(uuid)).toBe(false);
	});

	it('the agent\'s answer stands: Deny before 60 s keeps the lock, and nothing is released later', () => {
		lc.applyLockRequest({ uuid }, 'ana');
		card(lc.lockAskId('ana', uuid)).actions.find((a) => a.label === 'Deny').action();
		expect(sent.some((m) => m.type === 'lockdenied' && m.to === 'ana')).toBe(true);
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS * 2);
		expect(unlocks()).toEqual([]);
		expect(get(myLocks).has(uuid)).toBe(true);
	});

	it('an answered ask\'s wait does not release a later ask from the same person early', () => {
		lc.applyLockRequest({ uuid }, 'ana');
		card(lc.lockAskId('ana', uuid)).actions.find((a) => a.label === 'Deny').action();
		vi.advanceTimersByTime(4000); // past the request limiter's 3 s
		lc.applyLockRequest({ uuid }, 'ana');
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS - 4000); // the FIRST ask's 60 s are up
		expect(unlocks()).toEqual([]);
		expect(card(lc.lockAskId('ana', uuid))).toBeTruthy();
		vi.advanceTimersByTime(4000); // the second ask's 60 s
		expect(unlocks().length).toBe(1);
	});

	it('an agent asker or a viewer is not released to: the ask stays for the agent to answer', () => {
		h.agents.add('bot');
		rolesInfo.set({ roleOf: (id) => (id === 'vic' ? 'viewer' : 'editor') });
		lc.applyLockRequest({ uuid }, 'bot');
		lc.applyLockRequest({ uuid }, 'vic');
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS * 2);
		expect(unlocks()).toEqual([]);
		expect(card(lc.lockAskId('bot', uuid))).toBeTruthy();
		expect(card(lc.lockAskId('vic', uuid))).toBeTruthy();
	});

	it('a person\'s own page never releases by itself: their ask waits for them', () => {
		h.agentPage = false;
		lc.applyLockRequest({ uuid }, 'ana');
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS * 2);
		expect(unlocks()).toEqual([]);
		expect(card(lc.lockAskId('ana', uuid))).toBeTruthy();
	});

	it('a lock already let go another way is not released again', () => {
		lc.applyLockRequest({ uuid }, 'ana');
		lc.releaseLock(uuid);
		expect(unlocks().length).toBe(1);
		vi.advanceTimersByTime(lc.AGENT_LOCK_ASK_MS);
		expect(unlocks().length).toBe(1);
	});
});
