// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// Roadmap 114 (lane 114-allow-all) — ONE QUESTION, "allow everything": show {action: "preference", name: "all"} asks the
// person once (This session / Always / No, a card on their screen, not a toast) and then the app changes the ask-once
// preference rows and uses show's panel / camera / code kinds without asking each time. What must stay true: it is
// behind the flag ai-allow-all (off = nothing new exists); only the person's press writes the grant; it never covers the
// questions of their own (undo, play, press, read, assistant), a never row, or a row added after an Always; an unnamed
// app gets no Always; a No is not asked again this session; This session ends when the connector disconnects.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { PREFS } from '../../src/lib/ai/prefsCore.js';
import { showTool, showToolResetForTest, gateShowKind } from '../../src/lib/ai/showTool.js';
import { GRANT_KINDS, GRANTS_KEY, alwaysAllowed, showGrants, revokeGrant } from '../../src/lib/ai/showGrants.js';
import { answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { ALL_KIND, ALL_ROWS_KEY, ALLOW_ALL_WORDS, ALLOW_ALL_OPEN, allowAllCard, allowAllOn, setAllowAllFlag, askOnceRows, allowAllGroups } from '../../src/lib/ai/allowAll.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { toastStore } from '../../src/stores/appStore';
import { connectorState, CONNECTOR_IDLE } from '../../src/lib/connector/connectorStore.js';
import { gizmoStyle } from '../../src/lib/gizmo/gizmoPrefs';
import { panEnabled, pinchZoomEnabled, reversePan } from '../../src/lib/trackpadNav';

/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (args, by = 'Claude') => showTool(shaped('preference', args), { by });
const askAll = (by = 'Claude', extra = {}) => pref({ name: 'all', ...extra }, by);
/** ask "all", press, read the answer */
const allowAll = async (label, by = 'Claude') => {
	const ask = await askAll(by);
	expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
	expect(answerNewestAsk(label)).toBe(true);
	return askAll(by, { confirmId: ask.confirmId, wait: 1 });
};
const toastCount = () => get(toastStore).length;

beforeEach(() => {
	showToolResetForTest();
	safeStorage.removeItem(GRANTS_KEY);
	safeStorage.removeItem(ALL_ROWS_KEY);
	toastStore.set([]);
	gizmoStyle.set('B');
	panEnabled.set(true);
	pinchZoomEnabled.set(true);
	reversePan.set(false);
	connectorState.set(CONNECTOR_IDLE);
	setAllowAllFlag(true);
});
afterEach(() => setAllowAllFlag(false));

describe('114: the flag', () => {
	it('is off by default, and off means nothing new: "all" is no preference and nobody is asked', async () => {
		setAllowAllFlag(false);
		safeStorage.removeItem('flag:ai-allow-all');
		expect(allowAllOn()).toBe(false);
		const r = await askAll();
		expect(r.needsConfirm).toBeUndefined();
		expect(r.error).toMatch(/no preference "all"/);
		expect(personAskDebug().open.some((q) => q.summary === 'change your preferences and screen without asking')).toBe(false);
		expect(get(allowAllCard)).toBe(null);
	});
	it('the one question is named by the preference list only while the flag is on (off: no word of it)', async () => {
		setAllowAllFlag(false);
		const off = await pref({});
		expect(off.note).toMatch(/^Change one: /);
		expect(JSON.stringify(off)).not.toMatch(/"all\\?"|name all|without asking/);
		setAllowAllFlag(true);
		const on = await pref({});
		expect(on.note).toMatch(/^Change one: /);
		expect(on.note).toMatch(/One question for the ask-once rows plus panels, the view and code: show \{"action": "preference", "preference": \{"name": "all"\}\}\.$/);
		// a group list says it too; a refused name does not change
		expect((await pref({ name: 'gizmo' })).note).toMatch(/"name": "all"/);
	});
	it('the connector listing does not name it (the flag is a device\'s own; the list above does, while it is on)', async () => {
		const fs = await import('node:fs');
		const cat = JSON.parse(fs.readFileSync(new URL('../../tools/agent/catalog.json', import.meta.url), 'utf8'));
		const show = cat.connector.tools.find((t) => t.name === 'show');
		expect(show.description).toMatch(/preference \(a Settings row by name; name \+ value changes it if its tier allows\) \| publish/);
		expect(show.description).not.toMatch(/name all|"all"/);
	});
});

describe('114: the words (master Q1, verbatim, one table)', () => {
	it('the question, the buttons and the Settings row are Q1\'s words', () => {
		expect(ALLOW_ALL_WORDS.question('Claude', ['Quality', 'Controls', 'Gizmo', 'Layout'])).toBe(
			'Let Claude change your preferences without asking each time? It covers: Quality, Controls, Gizmo, Layout, and opening your panels, moving your view and opening code. It never covers sign-in, account, privacy, payment, publishing or sharing; anything that needs your press still waits for you. An app shown only as "an AI app" (no name) is never offered Always, and an earlier Always does not count for it.'
		);
		expect(ALLOW_ALL_WORDS.buttons).toEqual({ session: 'This session', always: 'Always', no: 'No' });
		expect(ALLOW_ALL_WORDS.settingsRow('Claude')).toBe('Claude: preferences and screen without asking');
		// the two open points carry the proposals until the owner answers (claude:2 relays)
		expect(ALLOW_ALL_OPEN).toEqual({ laterRowsAskOnce: true, overridesEarlierNo: true });
	});
	it('the groups named are the groups of the ask-once rows', () => {
		expect(askOnceRows().length).toBeGreaterThan(0);
		expect(askOnceRows().every((r) => PREFS.includes(r))).toBe(true);
		// derived from the table (114-settings-map renames the groups to the approved page's), never written twice
		const groups = [...new Set(askOnceRows().map((r) => r.group))].map((g) => g.charAt(0).toUpperCase() + g.slice(1));
		expect(allowAllGroups()).toEqual(groups);
	});
});

describe('114: show {preference, name: "all"}', () => {
	it('asks ONE question on a card of its own (not a toast), This session / Always / No, and changes nothing before the press', async () => {
		const before = toastCount();
		const ask = await askAll();
		expect(ask.needsConfirm).toBe(true);
		expect(ask.choices).toEqual(['This session', 'Always', 'No']);
		expect(toastCount()).toBe(before);
		const card = get(allowAllCard);
		expect(card.prompt).toBe(ALLOW_ALL_WORDS.question('Claude', allowAllGroups()));
		expect(card.choices.map((c) => c.label)).toEqual(['This session', 'Always', 'No']);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
		// the same call again gets the same question back, never a second card
		expect((await askAll()).confirmId).toBe(ask.confirmId);
		expect(personAskDebug().open.length).toBe(1);
	});
	it('This session: the ask-once rows and panel / camera / code change with no further question, each with its line and Back', async () => {
		const ok = await allowAll('This session');
		expect(ok).toMatchObject({ allowed: true, answer: 'This session', for: 'this session' });
		expect(get(allowAllCard)).toBe(null);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
		const a = await pref({ name: 'gizmo_style', value: 'box' });
		expect(a.needsConfirm).toBeUndefined();
		expect(a).toMatchObject({ preference: 'gizmo_style', value: 'box' });
		expect(a.undo).toMatch(/back/);
		expect(get(toastStore).some((t) => /Claude set Gizmo style to box on this device/.test(String(t?.text ?? t)))).toBe(true);
		const b = await pref({ name: 'two_finger_pan', value: false });
		expect(b.needsConfirm).toBeUndefined();
		expect(get(panEnabled)).toBe(false);
		for (const kind of ['panel', 'camera', 'code']) {
			const r = await gateShowKind(kind, {}, 'Claude', async () => ({ ran: kind }));
			expect(r, kind).toEqual({ ran: kind });
		}
		// the list says it holds
		expect(showGrants()).toContainEqual(expect.objectContaining({ kind: ALL_KIND, app: 'Claude', answer: 'this time' }));
		// another app is asked for itself
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'ChatGPT')).needsConfirm).toBe(true);
	});
	it('never covers the questions of their own: undo, play, press, read and assistant still ask', async () => {
		await allowAll('This session');
		for (const kind of ['undo', 'play', 'press', 'read', 'assistant']) {
			const r = await gateShowKind(kind, {}, 'Claude', async () => ({ ran: kind }));
			expect(r.needsConfirm, kind).toBe(true);
		}
	});
	it('never covers a never row: privacy, AI keys, connection and account are refused by name, with no question', async () => {
		await allowAll('Always');
		for (const name of ['privacy', 'ai key', 'connection', 'account']) {
			const r = await pref({ name, value: true });
			expect(r.refused, name).toBe(true);
			expect(r.needsConfirm).toBeUndefined();
		}
	});
	it('Always: stored for this app on this device, listed in Settings ▸ Privacy, Revoke asks again', async () => {
		const ok = await allowAll('Always');
		expect(ok).toMatchObject({ allowed: true, answer: 'Always', for: 'this app on this device' });
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(true);
		expect(showGrants()).toContainEqual(expect.objectContaining({ kind: ALL_KIND, app: 'Claude', answer: 'always' }));
		expect((await pref({ name: 'gizmo_style', value: 'box' })).needsConfirm).toBeUndefined();
		expect((await askAll())).toMatchObject({ allowed: true, answer: 'Always' });
		revokeGrant(ALL_KIND, 'Claude');
		expect((await pref({ name: 'two_finger_pan', value: false })).needsConfirm).toBe(true);
		expect(get(panEnabled)).toBe(true);
	});
	it('an unnamed app ("an AI app") is never offered Always, and a stored Always does not count for it', async () => {
		const ask = await askAll('An AI app');
		expect(ask.choices).toEqual(['This session', 'No']);
		const store = { 'An AI app': [ALL_KIND] };
		safeStorage.setItem(GRANTS_KEY, JSON.stringify(store));
		safeStorage.setItem(ALL_ROWS_KEY, JSON.stringify({ 'An AI app': PREFS.map((p) => p.name) }));
		expect((await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app')).needsConfirm).toBe(true);
		expect(get(gizmoStyle)).toBe('B');
	});
	it('No: nothing granted, and that app cannot ask again this session (no prompt loops)', async () => {
		const no = await allowAll('No');
		expect(no.cancelled).toBe(true);
		const open = personAskDebug().open.length;
		const again = await askAll();
		expect(again).toMatchObject({ refused: true, denied: true });
		expect(again.needsConfirm).toBeUndefined();
		expect(personAskDebug().open.length).toBe(open);
		expect(get(allowAllCard)).toBe(null);
		// each row still asks on its own question
		expect((await pref({ name: 'gizmo_style', value: 'box' })).needsConfirm).toBe(true);
	});
	it('open point 1 (proposal): Always does not cover a row added later; that row asks once', async () => {
		await allowAll('Always');
		// an Always stored before pinch_zoom existed
		const rows = JSON.parse(safeStorage.getItem(ALL_ROWS_KEY));
		rows.Claude = rows.Claude.filter((n) => n !== 'pinch_zoom');
		safeStorage.setItem(ALL_ROWS_KEY, JSON.stringify(rows));
		expect((await pref({ name: 'two_finger_pan', value: false })).needsConfirm).toBeUndefined();
		const later = await pref({ name: 'pinch_zoom', value: false });
		expect(later.needsConfirm).toBe(true);
		expect(get(pinchZoomEnabled)).toBe(true);
	});
	it('open point 2 (proposal): the grant overturns an earlier No for one kind', async () => {
		const ask = await pref({ name: 'reverse_trackpad_pan', value: true });
		expect(answerNewestAsk('No')).toBe(true);
		await pref({ name: 'reverse_trackpad_pan', value: true, confirmId: ask.confirmId, wait: 1 });
		expect((await pref({ name: 'reverse_trackpad_pan', value: true })).denied).toBe(true);
		await allowAll('This session');
		expect((await pref({ name: 'reverse_trackpad_pan', value: true })).needsConfirm).toBeUndefined();
		expect(get(reversePan)).toBe(true);
	});
	it('This session ends when the connector disconnects (Always stays)', async () => {
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'connected', who: 'Claude' });
		await allowAll('This session');
		expect((await pref({ name: 'gizmo_style', value: 'box' })).needsConfirm).toBeUndefined();
		connectorState.set({ ...CONNECTOR_IDLE, phase: 'idle' });
		expect((await pref({ name: 'two_finger_pan', value: false })).needsConfirm).toBe(true);
		expect(get(panEnabled)).toBe(true);
	});
	it('a confirm re-call without the name reads its own question (and a No there is the grant\'s No, not a row\'s)', async () => {
		const ask = await askAll('Gemini');
		expect(answerNewestAsk('No')).toBe(true);
		const r = await pref({ confirmId: ask.confirmId, wait: 1 }, 'Gemini');
		expect(r.cancelled).toBe(true);
		expect((await askAll('Gemini')).denied).toBe(true);
		const row = await pref({ name: 'pen_only_draws', value: true }, 'Gemini');
		expect(row.needsConfirm).toBe(true);
	});
	it('the grant is a kind of its own in the one list of kinds, and no tool argument writes it', async () => {
		expect(GRANT_KINDS).toContain(ALL_KIND);
		// a made-up answer field on the call grants nothing
		const r = await askAll('Claude', { answer: 'always', value: 'always' });
		expect(r.needsConfirm).toBe(true);
		expect(alwaysAllowed(ALL_KIND, 'Claude')).toBe(false);
	});
});
