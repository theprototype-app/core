// A question on the person's screen belongs to the call that asked it (its owner: a connector call's own connection,
// else this tab's own assistant). Only its owner reads the answer; another owner's confirmId reads exactly as one that
// does not exist; the open questions a call is shown are its own; ids cannot be guessed.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, writable } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return { writable, cards: /** @type {{text: string, actions: {label: string, action: () => void}[]}[]} */ ([]) };
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: writable(null),
	userdata: writable([]),
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	// decision-toasts-sweep: askPerson's card is a sticky ask now (same text and buttons)
	showAskToast: (/** @type {string} */ _id, /** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	withdrawAskToast: () => {},
	dismissToastById: () => {}
}));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable(null) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('$lib/inviteStore', () => ({ isAgentPeer: () => false }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => false }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));

import { askPerson, askKnown, openPersonQuestions, foreignConfirm } from '../../src/lib/ai/personAsk.js';
import { gateScenewide, setConnectorCallProbe, openQuestions } from '../../src/lib/agent/confirmGate.js';
import { questionId, callerOf } from '../../src/lib/agent/confirmCore.js';
import { callAppOf } from '../../src/lib/connector/appName.js';
import * as grants from '../../src/lib/ai/showGrants.js';

const A = 'connector:g_1';
const B = 'connector:g_2';
/** press a button on the newest card @param {string} label */
const press = (label) => {
	const b = cards[cards.length - 1]?.actions.find((x) => x.label === label);
	if (!b) throw new Error('no button ' + label);
	b.action();
};
/** the refusal of an id, with the id itself blanked: another owner's must read exactly as a made-up one's @param {any} r */
const refusal = (r, /** @type {string} */ id) => String(r?.error ?? '').replace(id, '<id>');

describe('a person question is its owner\'s', () => {
	beforeEach(() => {
		cards.length = 0;
	});
	it('another app presenting the id before and after the answer is refused both times; the owner\'s apply runs once', async () => {
		const applied = /** @type {string[]} */ ([]);
		const q = (/** @type {string} */ owner) => ({
			owner,
			summary: 'press your Undo',
			prompt: 'Let Claude press your Undo?',
			choices: [{ label: 'This time', value: 'session' }, { label: 'No', value: 'no', cancel: true }],
			apply: () => (applied.push(owner), { undone: ['x'] })
		});
		const asked = await askPerson('history', { action: 'undo', person: true }, q(A));
		expect(asked.needsConfirm).toBe(true);
		const id = asked.confirmId;
		const madeUp = await askPerson('history', { action: 'undo', person: true, confirmId: 'p0123456789abcdef0123456789abcdef' }, q(B));
		// before the person answers
		const before = await askPerson('history', { action: 'undo', person: true, confirmId: id, wait: 0 }, q(B));
		expect(before.needsConfirm).toBeUndefined();
		expect(refusal(before, id)).toBe(refusal(madeUp, 'p0123456789abcdef0123456789abcdef'));
		expect(askKnown('history', id, B)).toBe(false);
		expect(askKnown('history', id, A)).toBe(true);
		// B's list never shows A's question; A's does
		expect(openPersonQuestions(B).map((x) => x.confirmId)).not.toContain(id);
		expect(openPersonQuestions(A).map((x) => x.confirmId)).toContain(id);
		// the same call from B is B's own new question, never A's id handed back
		const bSame = await askPerson('history', { action: 'undo', person: true }, q(B));
		expect(bSame.confirmId).not.toBe(id);
		expect(bSame.reused).toBeUndefined();
		// the person answers A's card (the first one)
		cards.splice(1);
		press('This time');
		const after = await askPerson('history', { action: 'undo', person: true, confirmId: id, wait: 0 }, q(B));
		expect(refusal(after, id)).toBe(refusal(madeUp, 'p0123456789abcdef0123456789abcdef'));
		expect(applied).toEqual([]);
		const mine = await askPerson('history', { action: 'undo', person: true, confirmId: id, wait: 0 }, q(A));
		expect(mine.undone).toEqual(['x']);
		expect(applied).toEqual([A]);
		const again = await askPerson('history', { action: 'undo', person: true, confirmId: id, wait: 0 }, q(B));
		expect(refusal(again, id)).toBe(refusal(madeUp, 'p0123456789abcdef0123456789abcdef'));
		expect(applied).toEqual([A]);
	});
	it('the tab\'s own assistant (no owner) keeps working, and a connector call cannot read its question', async () => {
		let runs = 0;
		const q = { summary: 'delete "a"', prompt: 'The assistant wants to delete "a".', choices: [{ label: 'Delete', value: 'yes' }, { label: 'Keep', value: 'no', cancel: true }], apply: () => (runs++, { deleted: true }) };
		const asked = await askPerson('files', { action: 'delete', path: 'a' }, q);
		press('Delete');
		expect(await askPerson('files', { action: 'delete', path: 'a', confirmId: asked.confirmId }, { ...q, owner: A })).toHaveProperty('error');
		expect(openPersonQuestions(A).map((x) => x.confirmId)).not.toContain(asked.confirmId);
		const r = await askPerson('files', { action: 'delete', path: 'a', confirmId: asked.confirmId }, q);
		expect(r.deleted).toBe(true);
		expect(runs).toBe(1);
	});
	it('ids are unguessable: a kind letter and 128 random bits, never time + counter', async () => {
		const id = questionId('p');
		expect(id).toMatch(/^p[0-9a-f]{32}$/);
		expect(new Set(Array.from({ length: 200 }, () => questionId('c'))).size).toBe(200);
		const r = await askPerson('scene', { open: 'x' }, { owner: A, summary: 's', prompt: 'p', choices: [{ label: 'Open', value: 'y' }], apply: () => ({}) });
		expect(r.confirmId).toMatch(/^p[0-9a-f]{32}$/);
	});
});

describe('a scene-wide look question is its owner\'s too', () => {
	beforeEach(() => {
		cards.length = 0;
		grants.revokeAllGrants();
	});
	it('another app presenting the id before and after Allow is refused; the owner\'s change applies once', async () => {
		/** @type {any} */ let running = { who: 'Claude', owner: A };
		setConnectorCallProbe(() => running);
		let applies = 0;
		const change = { summary: 'a vignette', apply: () => (applies++, { applied: true }) };
		const asked = await gateScenewide('set_post', { effects: [{ kind: 'vignette' }] }, change);
		expect(asked.needsConfirm).toBe(true);
		const id = asked.confirmId;
		expect(id).toMatch(/^c[0-9a-f]{32}$/);
		running = { who: 'ChatGPT', owner: B };
		const madeUp = await gateScenewide('set_post', { confirmId: 'c-none' }, change);
		const before = await gateScenewide('set_post', { confirmId: id }, change);
		expect(refusal(before, id)).toBe(refusal(madeUp, 'c-none'));
		expect(openQuestions(B).map((x) => x.confirmId)).not.toContain(id);
		expect(openQuestions(A).map((x) => x.confirmId)).toContain(id);
		cards.splice(1);
		press('Allow');
		const after = await gateScenewide('set_post', { confirmId: id }, change);
		expect(refusal(after, id)).toBe(refusal(madeUp, 'c-none'));
		expect(applies).toBe(0);
		running = { who: 'Claude', owner: A };
		expect((await gateScenewide('set_post', { confirmId: id }, change)).applied).toBe(true);
		expect(applies).toBe(1);
		running = { who: 'ChatGPT', owner: B };
		expect(refusal(await gateScenewide('set_post', { confirmId: id }, change), id)).toBe(refusal(madeUp, 'c-none'));
		expect(applies).toBe(1);
		setConnectorCallProbe(() => false);
	});
});

describe('who a call is comes from the call itself', () => {
	beforeEach(() => {
		cards.length = 0;
		grants.revokeAllGrants();
	});
	it('callerOf reads the call\'s own options: a connector owner and app, else this tab\'s own assistant', () => {
		expect(callerOf({ owner: B, by: 'ChatGPT' })).toEqual({ connector: true, owner: B, who: 'ChatGPT' });
		expect(callerOf({ person: true })).toEqual({ connector: false, owner: 'self' });
		// a path that handed no options on, or rebuilt them without saying who calls, is not taken for the
		// assistant: the gate keeps its fallback (the running connector call)
		expect(callerOf(undefined)).toBeUndefined();
		expect(callerOf(/** @type {any} */ ({ physics: true }))).toBeUndefined();
		expect(callerOf({ by: 'ChatGPT' })).toBeUndefined();
		expect(callerOf({ owner: '', by: 'ChatGPT' })).toBeUndefined();
	});
	it('the person\'s own assistant is never taken for a connector call running beside it', async () => {
		// ChatGPT (Always for post effects) is waiting on a question of its own: the probe says a connector call runs
		grants.setAlways('post', true, 'ChatGPT');
		setConnectorCallProbe(() => ({ who: 'ChatGPT', owner: B }));
		let applied = 0;
		const r = await gateScenewide('set_post', { effects: [] }, { summary: 'no effects', apply: () => (applied++, { applied: true }) }, callerOf({ person: true }));
		// the assistant alone in its tab applies as it always did: no card, no question owned by ChatGPT, no grant borrowed
		expect(r).toEqual({ applied: true });
		expect(applied).toBe(1);
		expect(cards.length).toBe(0);
		expect(openQuestions(B)).toEqual([]);
		// and a connector call that says who it is asks as ITSELF, whatever the probe says
		const c = await gateScenewide('set_post', { effects: [{ kind: 'vignette' }] }, { summary: 'a vignette', apply: () => ({}) }, callerOf({ owner: A, by: 'Claude' }));
		expect(c.needsConfirm).toBe(true);
		expect(cards.at(-1)?.text).toMatch(/^Claude /);
		expect(openQuestions(A).map((x) => x.confirmId)).toContain(c.confirmId);
		expect(openQuestions(B).map((x) => x.confirmId)).not.toContain(c.confirmId);
		setConnectorCallProbe(() => false);
	});
	it('a grant the tab was never told about is an unnamed AI app, never the link\'s own app', () => {
		const s = { connection: { id: 'g_1', app: 'Claude' }, connections: [{ id: 'g_1', app: 'Claude' }] };
		expect(callAppOf(s, 'g_1')).toBe('Claude');
		expect(callAppOf(s, 'g_2')).toBe('AI app');
		// a frame with no grant id (a Worker before per-app grants) is the link's
		expect(callAppOf(s, null)).toBe('Claude');
		expect(callAppOf(s, '')).toBe('Claude');
		expect(callAppOf({ connection: { app: 'ChatGPT' } }, 'g_9')).toBe('ChatGPT');
	});
});

describe('a confirmId is checked where the call comes in, before any standing answer of the caller\'s own', () => {
	beforeEach(() => {
		cards.length = 0;
		grants.revokeAllGrants();
	});
	it('another app\'s id (a person question or a scene-wide one) reads exactly as a made-up one; the owner\'s own passes', async () => {
		const p = (await askPerson('history', { action: 'undo', person: true }, { owner: A, summary: 's', prompt: 'p', choices: [{ label: 'This time', value: 'session' }], apply: () => ({}) })).confirmId;
		setConnectorCallProbe(() => ({ who: 'Claude', owner: A }));
		const c = (await gateScenewide('set_post', { effects: [{ kind: 'vignette' }] }, { summary: 'a vignette', apply: () => ({}) })).confirmId;
		setConnectorCallProbe(() => false);
		const made = 'p0123456789abcdef0123456789abcdef';
		const madeUp = await foreignConfirm('history', { action: 'undo', person: true, confirmId: made }, { owner: B, by: 'ChatGPT' });
		expect(madeUp?.error).toMatch(/^no question /);
		for (const id of [p, c]) {
			const r = await foreignConfirm('history', { action: 'undo', person: true, confirmId: id }, { owner: B, by: 'ChatGPT' });
			expect(refusal(r, id)).toBe(refusal(madeUp, made));
			// the person's own assistant cannot read an app's question either
			expect(refusal(await foreignConfirm('history', { action: 'undo', confirmId: id }, { person: true }), id)).toBe(refusal(madeUp, made));
			expect(await foreignConfirm('history', { action: 'undo', person: true, confirmId: id }, { owner: A, by: 'Claude' })).toBeNull();
		}
		// no confirmId, or a caller that does not say who it is (an agent page: its tools keep their own checks)
		expect(await foreignConfirm('history', { action: 'undo', person: true }, { owner: B, by: 'ChatGPT' })).toBeNull();
		expect(await foreignConfirm('history', { action: 'undo', confirmId: p }, /** @type {any} */ ({ physics: true }))).toBeNull();
	});
});
