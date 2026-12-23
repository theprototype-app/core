// 110 reference-trace (row 1): THE PICTURE GATE. A reference image's picture leaves the device only after its holder's
// yes, once per reference per app. The rule (pictureVerdict), the kept answers, the card in this tab, and the relay to
// another person's tab (confirmGate.gateOwner -> handleConfirmRelay -> referenceAsk.ownerPictureAsk).
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, sent, peersStore, rows, agentPage, people, writable } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		writable,
		/** the cards shown, with their buttons */
		cards: /** @type {{text: string, actions: {label: string, action: () => void}[], sub?: string}[]} */ ([]),
		/** what went over the wire: [peer, message] */
		sent: /** @type {[string, any][]} */ ([]),
		peersStore: writable(/** @type {any} */ (null)),
		rows: writable(/** @type {any[]} */ ([])),
		people: writable(/** @type {any[]} */ ([])),
		agentPage: { on: false }
	};
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: peersStore,
	userdata: people,
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	// 110-int: on 1.91 personAsk's question is a sticky ask card (decision-toasts-sweep, #776)
	showAskToast: (/** @type {string} */ _id, /** @type {string} */ text, /** @type {any[]} */ actions, /** @type {any} */ _close, /** @type {any} */ opts) =>
		cards.push({ text, actions: actions ?? [], ...(opts?.sub ? { sub: opts.sub } : {}) }),
	withdrawAskToast: () => {},
	dismissToastById: () => {}
}));
vi.mock('../../src/lib/underlays', () => ({ underlays: rows }));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable({ roleOf: () => 'viewer' }) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('$lib/inviteStore', () => ({ isAgentPeer: () => false }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage.on }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));

import { pictureVerdict, gateReferencePicture, referenceGrants, revokeReferenceGrants, referenceGrantsVersion, grantAppName, referenceAskDebug, ownerPictureAsk, pictureSummary, REFERENCE_GRANTS_KEY } from '../../src/lib/ai/referenceAsk.js';
import { callerOf, CONFIRM_SUMMARY_MAX } from '../../src/lib/agent/confirmCore.js';
import { callerApp, gateOwner, handleConfirmRelay, askLine } from '../../src/lib/agent/confirmGate.js';
import { VALIDATORS } from '../../src/lib/wireValidate.js';
import { refusedEl, refusedText } from '../../src/lib/ai/uiTreeCore.js';
import fs from 'node:fs';
import path from 'node:path';

const validWire = (/** @type {any} */ m) => VALIDATORS[m.type](m) === true;
import { safeStorage } from '../../src/lib/safeStorage';
import { trustLevelResetForTest, setTrustAppResolver, setPerApp, setTrustLevel, setTrustSafety } from '../../src/lib/ai/trustLevel.js';

const press = (/** @type {string} */ label) => {
	const card = cards[cards.length - 1];
	const b = card?.actions.find((a) => a.label === label);
	if (!b) throw new Error('no button ' + label + ' on ' + JSON.stringify(card?.actions.map((a) => a.label)));
	b.action();
};
/** module state outlives a test (open questions, a guest's open cards): every test is its own connection and its own guest */
let run = 0;
let GUEST = 'GUEST0';
/** a connector call's identity, as tpAgent's optsFor builds it @param {string} by @param {string} [grant] */
const app = (by, grant = 'g') => {
	grant += '-' + run;
	const caller = callerOf({ by, owner: 'connector:' + grant });
	return { app: callerApp(caller), caller };
};
const PLAN = { id: 'r-plan', name: 'Floor plan', visible: true, shared: false };
const LOGO = { id: 'r-logo', name: 'Logo', visible: true, shared: true };
const THEIRS = { id: 'r-ana', name: 'Ana side view', visible: true, shared: true, owner: 'OWNER' };

beforeEach(() => {
	run++;
	GUEST = 'GUEST' + run;
	people.set([
		['OWNER', 'Ana'],
		[GUEST, 'Ben']
	]);
	cards.length = 0;
	sent.length = 0;
	agentPage.on = false;
	safeStorage.removeItem(REFERENCE_GRANTS_KEY);
	referenceAskDebug({ reset: true });
	rows.set([PLAN, LOGO, THEIRS]);
	peersStore.set({
		peer: { id: 'ME' },
		connections: Object.fromEntries(['OWNER', GUEST, 'HOST'].map((id) => [id, { open: true, send: (/** @type {any} */ m) => sent.push([id, m]) }]))
	});
});

describe('the rule', () => {
	it('truth table: whose row decides who is asked; a yes allows; a No refuses; an agent page shows its own', () => {
		/** @type {Record<string, string>} */
		const table = {};
		for (const mine of [true, false])
			for (const agentPage of [true, false])
				for (const always of [true, false])
					for (const granted of [true, false])
						for (const saidNo of [true, false]) table[[mine, agentPage, always, granted, saidNo].map((b) => (b ? 1 : 0)).join('')] = pictureVerdict({ mine, agentPage, always, granted, saidNo });
		for (const [k, v] of Object.entries(table)) {
			const [mine, agentPage, always, granted, saidNo] = [...k].map((c) => c === '1');
			// another person's row: only a remembered yes of ITS owner allows; my Always and my No say nothing about it
			if (!mine) expect(v, k).toBe(granted ? 'allow' : 'ask-owner');
			else if (agentPage) expect(v, k).toBe('allow');
			else if (always || granted) expect(v, k).toBe('allow');
			else expect(v, k).toBe(saidNo ? 'refused' : 'ask-here');
		}
		expect(Object.keys(table).length).toBe(32);
	});
});

describe('my reference, an AI app in my tab', () => {
	it('the first call hands over nothing and asks once: Yes / Always for my references / No', async () => {
		const g = await gateReferencePicture({ reference: PLAN.id }, { rows: [PLAN] }, app('Claude'));
		expect('answer' in g && g.answer.needsConfirm).toBe(true);
		expect(cards.length).toBe(1);
		expect(cards[0].text).toBe('Let Claude see your reference image "Floor plan"? The picture leaves this device.');
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Yes', 'Always for my references', 'No']);
		// the same call again (another size, a lost confirmId): the same question, no second card
		const again = await gateReferencePicture({ reference: { id: PLAN.id, size: 512 } }, { rows: [PLAN] }, app('Claude'));
		expect('answer' in again && again.answer.confirmId).toBe('answer' in g && g.answer.confirmId);
		expect(cards.length).toBe(1);
	});

	it('Yes: this reference, this app, kept on the device; another reference and another app still ask', async () => {
		const g = await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		const read = await gateReferencePicture({ confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [PLAN] }, app('Claude'));
		expect(read).toEqual({ ok: true, ids: [PLAN.id], notShown: [] });
		expect(referenceGrants()).toEqual([{ app: 'connector:Claude', always: false, references: [PLAN.id] }]);
		// later calls: no card, no confirmId
		expect(await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'))).toEqual({ ok: true, ids: [PLAN.id], notShown: [] });
		expect(cards.length).toBe(1);
		// the same app, another connection of it: the answer is the APP's
		expect('ok' in (await gateReferencePicture({}, { rows: [PLAN] }, app('Claude', 'g2')))).toBe(true);
		expect('answer' in (await gateReferencePicture({}, { rows: [LOGO] }, app('Claude')))).toBe(true);
		expect('answer' in (await gateReferencePicture({}, { rows: [PLAN] }, app('ChatGPT', 'g3')))).toBe(true);
		expect(cards.length).toBe(3);
	});

	it('the yes is kept at the press, whether or not the app reads the answer', async () => {
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		expect('ok' in (await gateReferencePicture({}, { rows: [PLAN] }, app('Claude')))).toBe(true);
	});

	it('Always: every reference I hold, for this app only; never another person\'s', async () => {
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Always for my references');
		expect(await gateReferencePicture({}, { rows: [LOGO] }, app('Claude'))).toEqual({ ok: true, ids: [LOGO.id], notShown: [] });
		expect('answer' in (await gateReferencePicture({}, { rows: [LOGO] }, app('ChatGPT', 'g3')))).toBe(true);
		const theirs = await gateReferencePicture({}, { rows: [THEIRS] }, app('Claude'));
		expect('answer' in theirs && theirs.answer.refused).toBe(true); // no relay handed in: refused, never shown
	});

	it('No: nothing is kept, the answer is cancelled, and the app is not asked again on this page', async () => {
		const g = await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('No');
		const read = await gateReferencePicture({ confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [PLAN] }, app('Claude'));
		expect('answer' in read && read.answer.denied).toBe(true);
		const next = await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		expect('answer' in next && next.answer.refused && next.answer.denied).toBe(true);
		expect(/** @type {any} */ (next).answer.error).toMatch(/said no/);
		expect(cards.length).toBe(1);
		expect(referenceGrants()).toEqual([]);
	});

	it('a confirmId answers its own question only: a yes for one reference never opens another', async () => {
		const g = await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		const other = await gateReferencePicture({ confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [LOGO] }, app('Claude'));
		expect('answer' in other && other.answer.needsConfirm).toBe(true);
		expect('answer' in other && other.answer.confirmId).not.toBe(/** @type {any} */ (g).answer.confirmId);
		// and another app's call cannot read it at all
		const foreign = await gateReferencePicture({ confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [LOGO] }, app('ChatGPT', 'g3'));
		expect('answer' in foreign && typeof foreign.answer.error).toBe('string');
	});

	it('an app without a name: no Always, and its yes is this page\'s only', async () => {
		const anon = { app: callerApp(callerOf({ owner: 'connector:anon' + run })), caller: callerOf({ owner: 'connector:anon' + run }) };
		await gateReferencePicture({}, { rows: [PLAN] }, anon);
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Yes', 'No']);
		expect(cards[0].text).toMatch(/^Let an AI app see your reference image/);
		press('Yes');
		expect('ok' in (await gateReferencePicture({}, { rows: [PLAN] }, anon))).toBe(true);
		expect(referenceGrants()).toEqual([]);
		expect(safeStorage.getItem(REFERENCE_GRANTS_KEY)).toBe(null);
	});

	it('taking it back asks again', async () => {
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Always for my references');
		revokeReferenceGrants('connector:Claude');
		expect('answer' in (await gateReferencePicture({}, { rows: [PLAN] }, app('Claude')))).toBe(true);
		expect(referenceGrants()).toEqual([]);
	});

	it('the kept answers survive junk in storage and stay small', async () => {
		safeStorage.setItem(REFERENCE_GRANTS_KEY, '{"connector:Claude": {"refs": [1, "", "r-plan", null], "always": "yes"}, "x": 5, "": {"always": true}}');
		expect(referenceGrants()).toEqual([{ app: 'connector:Claude', always: false, references: ['r-plan'] }]);
		safeStorage.setItem(REFERENCE_GRANTS_KEY, 'not json');
		expect(referenceGrants()).toEqual([]);
	});
});

describe('an agent page', () => {
	it('shows its own reference with no question (nobody is at its screen), and asks the owner of another person\'s', async () => {
		agentPage.on = true;
		const who = { app: callerApp(callerOf({})), caller: callerOf({}) };
		expect(who.app).toBe('agent');
		expect(await gateReferencePicture({}, { rows: [PLAN] }, who)).toEqual({ ok: true, ids: [PLAN.id], notShown: [] });
		/** @type {any[]} */
		const asked = [];
		const g = await gateReferencePicture({}, { rows: [THEIRS] }, who, { askOwner: async (_a, u) => (asked.push(u.id), { needsConfirm: true, confirmId: 'r1' }) });
		expect(asked).toEqual([THEIRS.id]);
		expect('answer' in g && g.answer.confirmId).toBe('r1');
		expect(cards.length).toBe(0);
	});
});

describe('screenshot {references: true}: the frame with the references in it', () => {
	it('my references that were not asked for are asked in ONE card; another person\'s is left out and named', async () => {
		const g = await gateReferencePicture({ references: true }, { rows: [PLAN, LOGO, THEIRS], all: true }, app('Claude'));
		expect('answer' in g && g.answer.needsConfirm).toBe(true);
		expect(cards.length).toBe(1);
		expect(cards[0].text).toBe('Let Claude see your reference images "Floor plan", "Logo"? The pictures leave this device.');
		press('Yes');
		const read = await gateReferencePicture({ references: true, confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [PLAN, LOGO, THEIRS], all: true }, app('Claude'));
		expect('ok' in read && read.ids).toEqual([PLAN.id, LOGO.id]);
		expect('ok' in read && read.notShown).toEqual([{ id: THEIRS.id, name: THEIRS.name, why: 'held by Ana: screenshot {reference: "r-ana"} asks them' }]);
		expect(sent.length).toBe(0); // the frame never asks another person by itself
	});

	it('after a No the frame is drawn without them, and says so', async () => {
		await gateReferencePicture({ references: true }, { rows: [PLAN], all: true }, app('Claude'));
		press('No');
		expect(await gateReferencePicture({ references: true }, { rows: [PLAN], all: true }, app('Claude'))).toEqual({ ok: true, ids: [], notShown: [{ id: PLAN.id, name: PLAN.name, why: 'the person said no in this session' }] });
	});

	it('no reference here: an ordinary frame, nobody asked', async () => {
		expect(await gateReferencePicture({ references: true }, { rows: [], all: true }, app('Claude'))).toEqual({ ok: true, ids: [], notShown: [] });
		expect(cards.length).toBe(0);
	});
});

describe('another person\'s reference: its owner is asked, in their own tab', () => {
	const change = { summary: pictureSummary('Claude', [THEIRS]), apply: () => ({ allowed: true }) };
	const me = () => callerOf({ by: 'Claude', owner: 'connector:g-' + run });

	it('the summary reads right on an owner build before 110 too, and fits the relay', () => {
		expect(change.summary).toBe('show Claude the reference image "Ana side view" (the picture goes to that AI app)');
		expect('Ben' + askLine('screenshot', change.summary)).toBe('Ben wants to change the whole scene: show Claude the reference image "Ana side view" (the picture goes to that AI app)');
		expect(pictureSummary('x'.repeat(40), [{ name: 'y'.repeat(200) }]).length).toBeLessThanOrEqual(CONFIRM_SUMMARY_MAX);
	});

	it('asker: one message, to the owner only, with the additive ref; pending until they answer', async () => {
		const r = await gateOwner('screenshot', {}, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		expect(r.needsConfirm).toBe(true);
		expect(r.confirmId).toMatch(/^r[0-9a-f]{32}$/);
		expect(r.note).toMatch(/^No picture was sent: the reference image is Ana's/);
		expect(sent.length).toBe(1);
		expect(sent[0][0]).toBe('OWNER');
		expect(sent[0][1]).toEqual({ type: 'agentconfirmreq', id: r.confirmId, tool: 'screenshot', summary: change.summary, who: 'Claude', ref: THEIRS.id });
		expect(validWire(sent[0][1])).toBe(true);
		expect(validWire({ ...sent[0][1], ref: 5 })).toBe(false);
		// the same call while it is open: the same question, nothing sent twice
		const again = await gateOwner('screenshot', {}, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		expect(again.confirmId).toBe(r.confirmId);
		expect(sent.length).toBe(1);
		// only the owner's answer counts
		handleConfirmRelay(GUEST, { type: 'agentconfirmans', id: r.confirmId, allow: true });
		expect((await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: THEIRS.id })).needsConfirm).toBe(true);
		handleConfirmRelay('OWNER', { type: 'agentconfirmans', id: r.confirmId, allow: true });
		expect(await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: THEIRS.id })).toEqual({ allowed: true, status: 'allowed' });
	}, 10000);

	it('asker: a confirmId is about ONE reference of ONE owner', async () => {
		const r = await gateOwner('screenshot', {}, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		handleConfirmRelay('OWNER', { type: 'agentconfirmans', id: r.confirmId, allow: true });
		expect((await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: 'r-other' })).error).toMatch(/^no question/);
		expect((await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: GUEST, ref: THEIRS.id })).error).toMatch(/^no question/);
		expect((await gateOwner('screenshot', { confirmId: r.confirmId }, change, callerOf({ by: 'ChatGPT', owner: 'connector:g3' }), { peer: 'OWNER', ref: THEIRS.id })).error).toMatch(/^no question/);
	}, 10000);

	it('R2: an answer to an owner question is taken ONLY from the owner peer it was sent to; another peer\'s is dropped', async () => {
		const r = await gateOwner('screenshot', {}, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		expect(sent.map((m) => m[0])).toEqual(['OWNER']);
		// a third peer's yes, and a third peer's no, for that very id: neither settles it
		handleConfirmRelay(GUEST, { type: 'agentconfirmans', id: r.confirmId, allow: true, grant: 'session' });
		handleConfirmRelay('HOST', { type: 'agentconfirmans', id: r.confirmId, allow: false, error: 'not yours to answer' });
		const still = await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		expect(still.needsConfirm).toBe(true);
		expect(still.denied).toBeUndefined();
		// the owner's own answer counts, and nothing a third peer sent came with it (no session grant)
		handleConfirmRelay('OWNER', { type: 'agentconfirmans', id: r.confirmId, allow: true });
		expect(await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: THEIRS.id })).toEqual({ allowed: true, status: 'allowed' });
	}, 10000);

	it('asker: a No, and an owner who is not connected', async () => {
		const r = await gateOwner('screenshot', {}, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		handleConfirmRelay('OWNER', { type: 'agentconfirmans', id: r.confirmId, allow: false, error: 'they said no' });
		const no = await gateOwner('screenshot', { confirmId: r.confirmId }, change, me(), { peer: 'OWNER', ref: THEIRS.id });
		expect(no.denied).toBe(true);
		expect(no.error).toMatch(/did not allow it/);
		expect((await gateOwner('screenshot', {}, change, me(), { peer: 'GONE', ref: THEIRS.id })).error).toMatch(/not connected/);
	}, 10000);

	it('the whole way through the gate: asked, allowed, then remembered for this page', async () => {
		const deps = { askOwner: (/** @type {any} */ args, /** @type {any} */ u, /** @type {any} */ ctx) => gateOwner('screenshot', args, { summary: pictureSummary(ctx.label, [u]), apply: () => ({ allowed: true }) }, ctx.caller, { peer: u.owner, ref: u.id }) };
		const g = await gateReferencePicture({}, { rows: [THEIRS] }, app('Claude'), deps);
		expect('answer' in g && g.answer.needsConfirm).toBe(true);
		handleConfirmRelay('OWNER', { type: 'agentconfirmans', id: /** @type {any} */ (g).answer.confirmId, allow: true });
		expect(await gateReferencePicture({ confirmId: /** @type {any} */ (g).answer.confirmId }, { rows: [THEIRS] }, app('Claude'), deps)).toEqual({ ok: true, ids: [THEIRS.id], notShown: [] });
		expect(await gateReferencePicture({}, { rows: [THEIRS] }, app('Claude'), deps)).toEqual({ ok: true, ids: [THEIRS.id], notShown: [] });
		expect(sent.length).toBe(1);
		expect(referenceGrants()).toEqual([]); // another person's yes is never kept on this device
	}, 10000);

	const ask = (/** @type {any} */ over = {}) => handleConfirmRelay(GUEST, { type: 'agentconfirmreq', id: 'r' + '1'.repeat(32), tool: 'screenshot', summary: 'anything the asker wrote', who: 'Claude', ref: LOGO.id, ...over });
	const answers = () => sent.filter(([to, m]) => to === GUEST && m.type === 'agentconfirmans').map(([, m]) => m);

	it('owner: the card names the image from this tab\'s own record; a view-only peer may ask to see', () => {
		ask();
		expect(cards.length).toBe(1);
		// the name reads as the person chose it; the peer code (names are self-chosen) is the card's muted second line
		expect(cards[0].text).toBe('Ben\'s Claude wants to see your reference image "Logo". The picture goes from here to that AI app.');
		expect(cards[0].sub).toBe('GUEST2');
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Yes', 'All my shared references (this session)', 'No']);
		expect(answers()).toEqual([]);
		press('Yes');
		expect(answers()).toEqual([{ type: 'agentconfirmans', id: 'r' + '1'.repeat(32), allow: true }]);
		// asked again by the same guest and app: answered by this tab, no card
		ask({ id: 'r' + '2'.repeat(32) });
		expect(cards.length).toBe(1);
		expect(answers()[1]).toEqual({ type: 'agentconfirmans', id: 'r' + '2'.repeat(32), allow: true });
		// another app of the same guest, and another guest, are asked for themselves
		ask({ who: 'ChatGPT', id: 'r' + '3'.repeat(32) });
		expect(cards.length).toBe(2);
		expect(cards[1].text).toMatch(/^Ben's ChatGPT wants to see/);
		expect(cards[1].sub).toBe('GUEST2');
	});

	it('owner: a reference that is not shared, not mine, or not there is refused in one sentence, with no card', () => {
		for (const ref of [PLAN.id, THEIRS.id, 'nope', '', 7, {}]) ask({ ref });
		expect(cards.length).toBe(0);
		expect(answers().map((m) => [m.allow, m.error])).toEqual(Array(6).fill([false, 'that reference image is not shared with the session']));
	});

	it('owner: No is kept for the session; All my shared references covers the next one', () => {
		ask();
		press('No');
		expect(answers()[0]).toEqual({ type: 'agentconfirmans', id: 'r' + '1'.repeat(32), allow: false, error: 'they said no' });
		ask();
		expect(cards.length).toBe(1);
		expect(answers()[1].allow).toBe(false);
		rows.set([PLAN, LOGO, { ...PLAN, id: 'r-two', name: 'Second', shared: true }]);
		ask({ ref: 'r-two' });
		press('All my shared references (this session)');
		expect(answers()[2].allow).toBe(true);
		ask({ ref: LOGO.id, id: 'r' + '4'.repeat(32) });
		expect(cards.length).toBe(2);
		expect(answers()[3].allow).toBe(true); // "all" is the later answer: it covers the one refused before
		// never a row that is not shared, whatever was allowed
		ask({ ref: PLAN.id });
		expect(answers()[4]).toMatchObject({ allow: false, error: 'that reference image is not shared with the session' });
	});

	it('owner: the cap on open questions holds, and a question with no ref is the old one (a view-only asker is refused)', () => {
		rows.set([1, 2, 3, 4].map((n) => ({ id: 'r' + n, name: 'R' + n, visible: true, shared: true })));
		for (const n of [1, 2, 3, 4]) ask({ ref: 'r' + n, id: 'r' + String(n).repeat(32) });
		expect(cards.length).toBe(3);
		expect(answers()).toEqual([{ type: 'agentconfirmans', id: 'r' + '4'.repeat(32), allow: false, busy: true, error: 'too many questions are already waiting for an answer' }]);
		press('No'); // frees a slot
		ask({ ref: 'r4', id: 'r' + '5'.repeat(32) });
		expect(cards.length).toBe(4);
		handleConfirmRelay(GUEST, { type: 'agentconfirmreq', id: 'c9', tool: 'set_sky', summary: 'a red sky' });
		expect(answers().pop()).toMatchObject({ allow: false, error: 'view-only peers cannot change the look of this scene' });
	});

	it('owner half alone: the callback is called once, synchronously when no card is needed', () => {
		/** @type {any[]} */
		const got = [];
		expect(ownerPictureAsk({ from: GUEST, fromName: 'Ben', who: 'agent', ref: LOGO.id }, (allow, error) => got.push([allow, error]))).toBe(true);
		expect(cards[0].text).toMatch(/^Ben wants to see your reference image "Logo"/); // an agent page speaks for itself
		press('Yes');
		expect(ownerPictureAsk({ from: GUEST, fromName: 'Ben', who: 'agent', ref: LOGO.id }, (allow, error) => got.push([allow, error]))).toBe(false);
		expect(got).toEqual([[true, undefined], [true, undefined]]);
	});
});

describe('R1: Settings ▸ Privacy lists the kept picture answers per app, with Revoke and Revoke all', () => {
	it('grant -> listed, per app, in a person\'s words; every change bumps the version the list re-reads on', async () => {
		const seen = [];
		const off = referenceGrantsVersion.subscribe((v) => seen.push(v));
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		await gateReferencePicture({}, { rows: [LOGO] }, app('ChatGPT'));
		press('Always for my references');
		off();
		expect(referenceGrants()).toEqual([
			{ app: 'connector:Claude', always: false, references: [PLAN.id] },
			{ app: 'connector:ChatGPT', always: true, references: [] }
		]);
		expect(seen.length).toBeGreaterThanOrEqual(3);
		expect(referenceGrants().map((g) => grantAppName(g.app))).toEqual(['Claude', 'ChatGPT']);
		expect(grantAppName('assistant')).toBe('The assistant');
		expect(grantAppName('connector:')).toBe('An AI app');
	});

	it('Revoke -> that app asks again; the other app keeps its answer', async () => {
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		await gateReferencePicture({}, { rows: [PLAN] }, app('ChatGPT'));
		press('Yes');
		revokeReferenceGrants('connector:Claude');
		expect(referenceGrants().map((g) => g.app)).toEqual(['connector:ChatGPT']);
		expect('answer' in (await gateReferencePicture({}, { rows: [PLAN] }, app('Claude')))).toBe(true);
		expect(await gateReferencePicture({}, { rows: [PLAN] }, app('ChatGPT'))).toEqual({ ok: true, ids: [PLAN.id], notShown: [] });
	});

	it('Revoke all -> every app\'s answers are gone, kept and page-only, and the key leaves storage', async () => {
		await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
		press('Yes');
		await gateReferencePicture({}, { rows: [LOGO] }, app('ChatGPT'));
		press('Always for my references');
		revokeReferenceGrants();
		expect(referenceGrants()).toEqual([]);
		expect(safeStorage.getItem(REFERENCE_GRANTS_KEY)).toBeNull();
		expect('answer' in (await gateReferencePicture({}, { rows: [PLAN] }, app('Claude')))).toBe(true);
		expect('answer' in (await gateReferencePicture({}, { rows: [LOGO] }, app('ChatGPT')))).toBe(true);
	});

	it('NEVER tier: the list is Settings-only (its ids are ui_tree\'s refused set; no tool or connector module imports it)', () => {
		expect(refusedEl({ id: 'privacy-reference-revoke-claude', text: 'Revoke' })).toBe(true);
		expect(refusedEl({ id: 'privacy-reference-grant-claude', text: 'Claude may see your reference images' })).toBe(true);
		// and the whole of Settings is a modal, never under a ui_tree root; a pointer to it is refused text
		expect(refusedText('Settings ▸ Privacy')).toBe(true);
		const root = path.resolve(__dirname, '../../src');
		/** @type {string[]} */
		const users = [];
		const walk = (/** @type {string} */ d) => {
			for (const e of fs.readdirSync(d, { withFileTypes: true })) {
				const f = path.join(d, e.name);
				if (e.isDirectory()) walk(f);
				else if (/\.(js|svelte)$/.test(e.name) && /referenceGrants|revokeReferenceGrants|REFERENCE_GRANTS_KEY|reference:pictureGrants/.test(fs.readFileSync(f, 'utf8'))) users.push(path.relative(root, f));
			}
		};
		walk(root);
		// settings-export-import (1.96): settingsFile.js names the key only on its NEVER_EXPORT list (never exported, never imported)
		expect(users.sort()).toEqual(['components/menu/settings/AssistantViewSettings.svelte', 'lib/ai/referenceAsk.js', 'lib/settings/settingsFile.js']);
		// nor the agent package (the connector's tool list)
		const agent = path.resolve(__dirname, '../../tools/agent/src');
		for (const f of fs.readdirSync(agent)) if (f.endsWith('.js')) expect(fs.readFileSync(path.join(agent, f), 'utf8')).not.toMatch(/referenceGrants|pictureGrants/);
	});
});

// ai trust level (19 Dec): the asker's level answers the pictures question (Safety: pictures row off) for THIS
// call only: the picture goes, nothing is kept for the page, so the level ending asks again
describe('my reference under an AI trust level', () => {
	it('Bypass with the pictures row off: shown at once, no card, nothing kept; after Ask the card comes back', async () => {
		trustLevelResetForTest();
		setPerApp(true);
		setTrustAppResolver((o) => (String(o).startsWith('connector:') ? 'Claude' : ''));
		try {
			setTrustLevel('Claude', 'bypass', 'hour');
			setTrustSafety('Claude', 'pictures', false);
			expect(await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'))).toEqual({ ok: true, ids: [PLAN.id], notShown: [] });
			expect(cards.length).toBe(0);
			expect(referenceGrants()).toEqual([]);
			setTrustLevel('Claude', 'ask', 'session');
			const again = await gateReferencePicture({}, { rows: [PLAN] }, app('Claude'));
			expect('answer' in again && again.answer.needsConfirm).toBe(true);
		} finally {
			trustLevelResetForTest();
			setTrustAppResolver(() => '');
		}
	});
});
