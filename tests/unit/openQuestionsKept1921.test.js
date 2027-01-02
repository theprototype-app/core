// @ts-nocheck — the confirm gate's test setup (the checkJs rule for test fixtures)
// 1.92.1 bug 4 (owner session, 3 Dec 2026): status openQuestions dropped a question that was still unanswered. A
// scene-wide question asked in this tab keeps its buttons in the notification history until the person presses one,
// but after CONFIRM_TTL_MS (10 min) the gate called it expired: the list lost it, its confirmId read "nobody answered
// in time", and a later Allow from the history did nothing. Now a question asked here stays open until it is answered
// or dismissed (the history cleared); a question that does expire (the person-ask card, a host's answer) says when.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { notificationActions } = await import('../../src/stores/appStore.js');
const { gateScenewide, openQuestions } = await import('../../src/lib/agent/confirmGate.js');
const { CONFIRM_TTL_MS, callerOf } = await import('../../src/lib/agent/confirmCore.js');
const { askPerson, openPersonQuestions, ASK_TTL_MS } = await import('../../src/lib/ai/personAsk.js');
const grants = await import('../../src/lib/ai/showGrants.js');

const A = 'connector:conn-A'; // a connector call's own connection (callerOf: an owner that starts with connector:)
const me = () => callerOf({ owner: A, by: 'Claude' });
let clock = 1_000_000;

/** press a button of the question's history entry (what the person does from the bell) @param {string} label */
function pressInHistory(label) {
	const m = get(notificationActions);
	const ids = Object.keys(m);
	const acts = m[ids[ids.length - 1]];
	acts.find((a) => a.label === label).action();
}

beforeEach(() => {
	grants.revokeAllGrants();
	notificationActions.set({});
	vi.spyOn(Date, 'now').mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

describe('1.92.1 (4): a question waits until it is answered or dismissed', () => {
	it('still open past the old 10-minute life; a late Allow from the history applies it', async () => {
		let applies = 0;
		const change = { summary: 'a vignette', apply: () => (applies++, { applied: true }) };
		const asked = await gateScenewide('set_post', { effects: [{ kind: 'vignette' }] }, change, me());
		expect(asked.needsConfirm).toBe(true);
		clock += CONFIRM_TTL_MS + 60_000;
		const open = openQuestions(A);
		expect(open.map((q) => q.confirmId)).toContain(asked.confirmId);
		const row = open.find((q) => q.confirmId === asked.confirmId);
		expect('expiresInSeconds' in row).toBe(false); // it does not expire: it waits for the person
		const still = await gateScenewide('set_post', { confirmId: asked.confirmId }, change, me());
		expect(still.status).toBe('pending');
		pressInHistory('Allow');
		const done = await gateScenewide('set_post', { confirmId: asked.confirmId }, change, me());
		expect(done.applied).toBe(true);
		expect(applies).toBe(1);
		expect(openQuestions(A).map((q) => q.confirmId)).not.toContain(asked.confirmId);
	});

	it('dismissed (the history cleared without a press): gone from the list, and its confirmId says so', async () => {
		const change = { summary: 'a grade', apply: () => ({ applied: true }) };
		const asked = await gateScenewide('set_post', { effects: [{ kind: 'grade' }] }, change, me());
		expect(openQuestions(A).map((q) => q.confirmId)).toContain(asked.confirmId);
		notificationActions.set({}); // Clear all in the notification center
		expect(openQuestions(A).map((q) => q.confirmId)).not.toContain(asked.confirmId);
		const r = await gateScenewide('set_post', { confirmId: asked.confirmId }, change, me());
		expect(r.status).toBe('dismissed');
		expect(String(r.error)).toMatch(/dismissed/);
	});

	it('a question with a life of its own shows it: expiresInSeconds counts down', async () => {
		const asked = await askPerson('files', {}, { owner: A, summary: 'open a file', prompt: 'Open it?', choices: [{ label: 'Open', value: 'open' }, { label: 'Cancel', value: 'cancel', cancel: true }], apply: () => ({}) });
		const first = openPersonQuestions(A).find((q) => q.confirmId === asked.confirmId);
		expect(first.expiresInSeconds).toBe(Math.round(ASK_TTL_MS / 1000));
		clock += 30_000;
		const later = openPersonQuestions(A).find((q) => q.confirmId === asked.confirmId);
		expect(later.expiresInSeconds).toBe(Math.round(ASK_TTL_MS / 1000) - 30);
	});
});
