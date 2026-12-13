// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// Roadmap 114 (lane 114-allow-all), review fixes — what must stay true of "allow everything" besides the first suite
// (allowAll114.test.js): each connection of an app with no name of its own has its own answers; one question card at a
// time; switching a covered kind off in Settings ends the grant, and the switches read what is really allowed; the
// answer is written at the person's press (so Settings lists it at once and a Revoke holds), and a press counts only
// while the question is open.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { showTool, showToolResetForTest, gateShowKind } from '../../src/lib/ai/showTool.js';
import { GRANTS_KEY, alwaysAllowed, showGrants, revokeGrant, revokeAllGrants, setAlways, heldByAll } from '../../src/lib/ai/showGrants.js';
import { answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { ALL_KIND, ALL_ROWS_KEY, allowAllCard, setAllowAllFlag } from '../../src/lib/ai/allowAll.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { toastStore } from '../../src/stores/appStore';
import { connectorState, CONNECTOR_IDLE } from '../../src/lib/connector/connectorStore.js';
import { gizmoStyle } from '../../src/lib/gizmo/gizmoPrefs';

const A = 'connector:g_a';
const B = 'connector:g_b';
/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (args, by = 'Claude', owner) => showTool(shaped('preference', args), { by, ...(owner ? { owner } : {}) });
const askAll = (by = 'Claude', extra = {}, owner) => pref({ name: 'all', ...extra }, by, owner);
/** ask "all", press, read the answer */
const allowAll = async (label, by = 'Claude', owner) => {
	const ask = await askAll(by, {}, owner);
	expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
	expect(answerNewestAsk(label)).toBe(true);
	return askAll(by, { confirmId: ask.confirmId, wait: 1 }, owner);
};
const allQuestions = () => personAskDebug().open.filter((q) => /without asking/.test(q.summary));

beforeEach(() => {
	showToolResetForTest();
	safeStorage.removeItem(GRANTS_KEY);
	safeStorage.removeItem(ALL_ROWS_KEY);
	toastStore.set([]);
	gizmoStyle.set('B');
	connectorState.set(CONNECTOR_IDLE);
	setAllowAllFlag(true);
});
afterEach(() => {
	setAllowAllFlag(false);
	vi.useRealTimers();
});

describe('114 review: an app with no name of its own', () => {
	it('This session given to one connection is not another connection\'s: the other is asked for itself', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		expect((await allowAll('This session', 'An AI app', A)).allowed).toBe(true);
		// the connection that was answered goes on without a question
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app', A)).value).toBe('box');
		// another connection under the same shown name holds nothing
		const before = get(gizmoStyle);
		const other = await pref({ name: 'gizmo_style', value: 'separate' }, 'An AI app', B);
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
		expect(get(gizmoStyle)).toBe(before);
		let ran = false;
		const panel = await gateShowKind('panel', {}, 'An AI app', async () => ((ran = true), { ok: 1 }), B);
		expect(panel.needsConfirm).toBe(true);
		expect(ran).toBe(false);
	});
	it('This time for one kind is per connection too, and a No to one connection is not a No to the other', async () => {
		let ran = 0;
		const run = async () => (ran++, { ok: 1 });
		const q = await gateShowKind('panel', {}, 'An AI app', run, A);
		expect(answerNewestAsk('This time')).toBe(true);
		await gateShowKind('panel', { confirmId: q.confirmId, wait: 1 }, 'An AI app', run, A);
		expect(ran).toBe(1);
		const other = await gateShowKind('panel', {}, 'An AI app', run, B);
		expect(other.needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		await gateShowKind('panel', { confirmId: other.confirmId, wait: 1 }, 'An AI app', run, B);
		await gateShowKind('panel', {}, 'An AI app', run, A);
		expect(ran).toBe(2);
	});
	it('Settings lists the shown name once per kind, and its Revoke takes every connection\'s answer back', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		await allowAll('This session', 'An AI app', A);
		await allowAll('This session', 'An AI app', B);
		const rows = showGrants().filter((g) => g.kind === ALL_KIND && g.app === 'An AI app');
		expect(rows.length).toBe(1);
		revokeGrant(ALL_KIND, 'An AI app');
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app', A)).needsConfirm).toBe(true);
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app', B)).needsConfirm).toBe(true);
	});
	it('a named app keeps one answer for all its connections (as before)', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		await allowAll('This session', 'Claude', A);
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'Claude', B)).value).toBe('box');
	});
});

describe('114 review: one question card at a time', () => {
	it('while one app\'s card is up, another app\'s question waits: the card and its buttons do not change', async () => {
		const a = await askAll('Claude', {}, A);
		const first = get(allowAllCard);
		expect(first.prompt).toMatch(/^Let Claude /);
		const b = await askAll('An AI app', {}, B);
		expect(b.needsConfirm).toBeUndefined();
		expect(b.error).toMatch(/another question open/);
		expect(b.busy).toBe(true);
		expect(get(allowAllCard)).toBe(first);
		expect(allQuestions().length).toBe(1);
		// the press on the card answers the app the card names, and only it
		first.choices[0].press();
		expect((await askAll('Claude', { confirmId: a.confirmId }, A)).allowed).toBe(true);
		expect(get(allowAllCard)).toBe(null);
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app', B)).needsConfirm).toBe(true);
	});
	it('once the card is answered, the app that waited can ask', async () => {
		await askAll('Claude', {}, A);
		expect((await askAll('ChatGPT', {}, B)).error).toMatch(/another question open/);
		expect(answerNewestAsk('No')).toBe(true);
		const b = await askAll('ChatGPT', {}, B);
		expect(b.needsConfirm).toBe(true);
		expect(get(allowAllCard).prompt).toMatch(/^Let ChatGPT /);
	});
	it('the same app asking again gets its own open question back, not a second card', async () => {
		const a = await askAll('Claude', {}, A);
		const again = await askAll('Claude', { wait: 0 }, A);
		expect(again.confirmId).toBe(a.confirmId);
		expect(again.reused).toBe(true);
		expect(allQuestions().length).toBe(1);
	});
});

describe('114 review: the Settings switches and the grant', () => {
	it('switching a covered kind off ends "allow everything" for that app: it asks again', async () => {
		await allowAll('Always');
		revokeGrant('camera', 'Claude'); // the Settings switch, off
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
		let ran = false;
		const cam = await gateShowKind('camera', {}, 'Claude', async () => ((ran = true), { ok: 1 }));
		expect(cam.needsConfirm).toBe(true);
		expect(ran).toBe(false);
		const r = await pref({ name: 'gizmo_style', value: 'box' });
		expect(r.needsConfirm).toBe(true);
	});
	it('the same for the preferences switch (on, then off) and for a This session grant', async () => {
		await allowAll('This session');
		setAlways('prefs', true, 'Claude');
		revokeGrant('prefs', 'Claude');
		expect((await pref({ name: 'gizmo_style', value: 'box' })).needsConfirm).toBe(true);
		let ran = false;
		await gateShowKind('panel', {}, 'Claude', async () => ((ran = true), { ok: 1 }));
		expect(ran).toBe(false);
	});
	it('the four covered switches read On while it is held, for that app only, and Off once it is taken back', async () => {
		expect(heldByAll('camera', 'Claude')).toBe(false);
		await allowAll('Always');
		for (const kind of ['panel', 'camera', 'code', 'prefs']) expect(heldByAll(kind, 'Claude'), kind).toBe(true);
		for (const kind of ['undo', 'play', 'press', 'read', 'assistant', 'sky']) expect(heldByAll(kind, 'Claude'), kind).toBe(false);
		expect(heldByAll('camera', 'ChatGPT')).toBe(false);
		setAllowAllFlag(false);
		expect(heldByAll('camera', 'Claude')).toBe(false); // flag off: the stored answer is inert
		setAllowAllFlag(true);
		revokeGrant('code', 'Claude');
		for (const kind of ['panel', 'camera', 'code', 'prefs']) expect(heldByAll(kind, 'Claude'), kind).toBe(false);
	});
	it('a kind with a question of its own taken back leaves "allow everything" alone', async () => {
		await allowAll('Always');
		revokeGrant('undo', 'Claude');
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(true);
	});
});

describe('114 review: the answer is written at the press', () => {
	it('Always is listed in Settings as soon as it is pressed, before the app reads the answer', async () => {
		const ask = await askAll('Claude', {}, A);
		expect(answerNewestAsk('Always')).toBe(true);
		expect(showGrants().some((g) => g.kind === ALL_KIND && g.app === 'Claude' && g.answer === 'always')).toBe(true);
		expect((await askAll('Claude', { confirmId: ask.confirmId }, A)).allowed).toBe(true);
	});
	it('Revoke all before the app reads the answer holds: reading it later grants nothing', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const ask = await askAll('Claude', {}, A);
		expect(answerNewestAsk('Always')).toBe(true);
		revokeAllGrants();
		vi.setSystemTime(Date.now() + 60 * 1000);
		const r = await askAll('Claude', { confirmId: ask.confirmId }, A);
		expect(r.allowed).toBe(false);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'Claude', A)).needsConfirm).toBe(true);
	});
	it('This session pressed in one connector session is not carried into the next', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		const ask = await askAll('Claude', {}, A);
		expect(answerNewestAsk('This session')).toBe(true);
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'idle' });
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		const r = await askAll('Claude', { confirmId: ask.confirmId, wait: 1 }, A);
		expect(r.allowed).toBe(false);
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'Claude', A)).needsConfirm).toBe(true);
	});
	it('the card goes when the connector disconnects, and its question is over', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected' });
		const ask = await askAll('Claude', {}, A);
		expect(get(allowAllCard)).not.toBe(null);
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'idle' });
		expect(get(allowAllCard)).toBe(null);
		expect(allQuestions().length).toBe(0);
		expect((await askAll('Claude', { confirmId: ask.confirmId }, A)).expired).toBe(true);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
	});
	it('a press after the question\'s life is not an answer', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const ask = await askAll('Claude', {}, A);
		const card = get(allowAllCard);
		vi.setSystemTime(Date.now() + 3 * 60 * 1000);
		card.choices[1].press(); // Always, late
		expect(allQuestions().length).toBe(0);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
		expect((await askAll('Claude', { confirmId: ask.confirmId }, A)).expired).toBe(true);
	});
});
