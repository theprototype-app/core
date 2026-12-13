import { describe, it, expect, beforeEach } from 'vitest';
import {
	GRANT_KINDS,
	GRANTS_KEY,
	MARKS_KEY,
	sessionAnswers,
	showGrants,
	revokeGrant,
	revokeAllGrants,
	alwaysAllowed,
	setAlways,
	marksEnabled,
	setMarksEnabled,
	firstMarks,
	marksApps,
	marksToastText,
	marksOffReason
} from '../../src/lib/ai/showGrants.js';
import { KIND_WORDS, SHOW_KINDS } from '../../src/lib/ai/showCore.js';
import { GRANT_WORDS } from '../../src/lib/ai/uiStateCore.js';
import { showTool, showToolResetForTest, combinedKinds, gateReadKind, marksGate, READ_PROMPT_TAIL } from '../../src/lib/ai/showTool.js';
import { answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { PERSON_AI_TOOLS, personToolReads } from '../../src/lib/ai/personTools.js';
import { readTree, pointAt, setReadGate, setPointGate, uiTreeResetForTest, controlResolver } from '../../src/lib/ai/uiTree.js';
import { READ_KIND } from '../../src/lib/ai/uiTreeCore.js';
import { FAMILY_ACTIONS } from '../../src/lib/agent/toolFamilies.js';
import { toastStore } from '../../src/stores/appStore.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { get } from 'svelte/store';

// 108 (lane 108-grants-read, claude:9 ruling 29 Nov): the `read` first-use kind (ui_tree) and the Guide marks switch
// (show {point} and guide marks ask no question; one switch per app, a one-time toast).

/** what a 1.87.0 "Allow everything" Always wrote (show's three kinds) plus that release's own undo */
const SAVED_ON_187 = JSON.stringify({ Claude: ['panel', 'camera', 'code', 'undo'] });

const toastTexts = () => get(toastStore).map((/** @type {any} */ t) => (typeof t === 'string' ? t : t?.text));

function reset() {
	// close every question an earlier test left open (the same call would get that question back)
	while (answerNewestAsk('No')) {}
	showToolResetForTest();
	uiTreeResetForTest();
	sessionAnswers.clear();
	safeStorage.removeItem(GRANTS_KEY);
	safeStorage.removeItem(MARKS_KEY);
	for (const k of ['panel', 'camera', 'code', 'undo', 'read']) safeStorage.removeItem('show:allow:' + k);
	toastStore.set([]);
}

describe('108: the read kind', () => {
	beforeEach(reset);
	it('is its own kind, in the card words, and none of its words is a refused surface', () => {
		expect(READ_KIND).toBe('read');
		expect(GRANT_KINDS).toContain('read');
		expect(SHOW_KINDS).not.toContain('read');
		expect(KIND_WORDS.read).toBe('see the names and values of controls in your open panels');
		expect(GRANT_WORDS.read).toBe(KIND_WORDS.read);
		expect(KIND_WORDS.read).not.toMatch(/sign|account|setting|consent|publish|connected|payment/i);
	});
	it('a grant saved on 1.87.0 (Allow everything + undo) does NOT cover it: the first read asks', async () => {
		safeStorage.setItem(GRANTS_KEY, SAVED_ON_187);
		for (const k of ['panel', 'camera', 'code', 'undo']) expect(alwaysAllowed(k, 'Claude')).toBe(true);
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
		let ran = 0;
		const r = await gateReadKind('read', {}, 'Claude', async () => ({ ran: ++ran }));
		expect(ran).toBe(0);
		expect(r.needsConfirm).toBe(true);
		expect(r.summary).toBe('see the names and values of controls in your open panels');
		expect(r.choices).toEqual(['Always', 'This time', 'No']);
		const card = toastTexts().at(-1);
		expect(card).toBe('Let Claude see the names and values of controls in your open panels?' + READ_PROMPT_TAIL);
	});
	it('an old per-kind key for read is never moved over as an Always', () => {
		safeStorage.setItem('show:allow:read', 'always');
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
		expect(safeStorage.getItem('show:allow:read')).toBe('always'); // not an old kind: left alone, never read
	});
	it("show's combined question never names read, and its Always never grants it", async () => {
		expect(combinedKinds('panel', 'Claude')).toEqual(['panel', 'camera', 'code']);
		const ask = await showTool({ action: 'panel', panel: { name: 'Explorer' } }, { by: 'Claude' });
		expect(ask.needsConfirm).toBe(true);
		expect(ask.summary).not.toMatch(/names and values/);
		expect(answerNewestAsk('Always')).toBe(true);
		await showTool({ action: 'panel', panel: { name: 'Explorer' }, confirmId: ask.confirmId }, { by: 'Claude' });
		expect(alwaysAllowed('panel', 'Claude')).toBe(true);
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
	});
	it('107b-int-3: the read question is the call\'s own (1.88.1): another owner reads its confirmId as unknown', async () => {
		let ran = 0;
		const run = async () => ({ ran: ++ran });
		const ask = await gateReadKind('read', {}, 'Claude', run, 'conn:a');
		expect(ask.needsConfirm).toBe(true);
		expect(answerNewestAsk('This time')).toBe(true);
		const other = await gateReadKind('read', { confirmId: ask.confirmId }, 'Claude', run, 'conn:b');
		expect(String(other.error ?? other?.result?.error ?? '')).toMatch(/no question/);
		expect(ran).toBe(0);
		const mine = await gateReadKind('read', { confirmId: ask.confirmId }, 'Claude', run, 'conn:a');
		expect(mine.ran).toBe(1);
	});
	it('Always: stored for that app only, listed with Revoke, and Revoke asks again', async () => {
		let ran = 0;
		const run = async () => ({ ran: ++ran });
		const ask = await gateReadKind('read', {}, 'Claude', run);
		expect(answerNewestAsk('Always')).toBe(true);
		const done = await gateReadKind('read', { confirmId: ask.confirmId }, 'Claude', run);
		expect(done.ran).toBe(1);
		expect(done.answer).toBe('Always');
		expect(alwaysAllowed('read', 'Claude')).toBe(true);
		expect(alwaysAllowed('read', 'ChatGPT')).toBe(false);
		expect((await gateReadKind('read', {}, 'Claude', run)).ran).toBe(2); // no second question
		expect((await gateReadKind('read', {}, 'ChatGPT', run)).needsConfirm).toBe(true);
		expect(showGrants().filter((g) => g.kind === 'read' && g.answer === 'always')).toEqual([{ kind: 'read', what: KIND_WORDS.read, answer: 'always', app: 'Claude' }]);
		revokeGrant('read', 'Claude');
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
		expect((await gateReadKind('read', {}, 'Claude', run)).needsConfirm).toBe(true);
	});
	it('This time lasts this page; No refuses and says so; an unnamed app gets no Always', async () => {
		let ran = 0;
		const run = async () => ({ ran: ++ran });
		const ask = await gateReadKind('read', {}, 'Claude', run);
		answerNewestAsk('This time');
		await gateReadKind('read', { confirmId: ask.confirmId }, 'Claude', run);
		expect(ran).toBe(1);
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
		expect(showGrants().find((g) => g.kind === 'read')?.answer).toBe('this time');
		sessionAnswers.clear();
		const no = await gateReadKind('read', {}, 'ChatGPT', run);
		answerNewestAsk('No');
		expect((await gateReadKind('read', { confirmId: no.confirmId }, 'ChatGPT', run)).cancelled).toBe(true);
		const after = await gateReadKind('read', {}, 'ChatGPT', run);
		expect(after.denied).toBe(true);
		expect(after.error).toMatch(/said no/);
		expect(ran).toBe(1);
		const anon = await gateReadKind('read', {}, 'An AI app', run);
		expect(anon.choices).toEqual(['This time', 'No']);
	});
	it('ui_tree goes through the gate: no tree before the answer', async () => {
		setReadGate(gateReadKind);
		const r = await readTree({}, { by: 'Claude' });
		expect(r.needsConfirm).toBe(true);
		expect(r.nodes).toBeUndefined();
		expect(personAskDebug().open.at(-1)?.summary).toBe(KIND_WORDS.read);
	});
	it('Revoke all takes read back with the rest', async () => {
		setAlways('read', true, 'Claude');
		revokeAllGrants();
		expect(alwaysAllowed('read', 'Claude')).toBe(false);
	});
});

describe('108: the Guide marks switch (no question)', () => {
	beforeEach(reset);
	it('is on by default for every app, per app, and is not a grant', () => {
		expect(marksEnabled('Claude')).toBe(true);
		expect(marksEnabled('ChatGPT')).toBe(true);
		expect(marksApps()).toEqual([{ app: 'Claude', on: true }]);
		setMarksEnabled('ChatGPT', false);
		expect(marksEnabled('ChatGPT')).toBe(false);
		expect(marksEnabled('Claude')).toBe(true);
		expect(marksApps()).toEqual([
			{ app: 'Claude', on: true },
			{ app: 'ChatGPT', on: false }
		]);
		expect(showGrants()).toEqual([]); // not in the grants list
		revokeAllGrants(); // and Revoke all leaves the switch
		expect(marksEnabled('ChatGPT')).toBe(false);
		expect(safeStorage.getItem(GRANTS_KEY)).toBeNull();
	});
	it('the first marks of an app show the toast once, on this device', () => {
		expect(marksGate('Claude')).toBeNull();
		expect(toastTexts()).toEqual([]); // a check alone spends nothing
		expect(marksGate('Claude', 'draw')).toBeNull();
		expect(toastTexts()).toEqual([marksToastText('Claude')]);
		expect(marksToastText('Claude')).toBe('Claude can draw guide marks. Turn off in Settings ▸ Privacy.');
		toastStore.set([]);
		expect(marksGate('Claude', 'draw')).toBeNull();
		expect(toastTexts()).toEqual([]);
		expect(firstMarks('Claude')).toBe(false);
		expect(marksGate('ChatGPT', 'draw')).toBeNull(); // another app: its own toast
		expect(toastTexts()).toEqual([marksToastText('ChatGPT')]);
		expect(marksApps().map((m) => m.app)).toEqual(['Claude', 'ChatGPT']);
	});
	it('off: show {point} refuses and says so, with no question and no toast', async () => {
		setMarksEnabled('Claude', false);
		const why = marksOffReason('Claude');
		expect(why).toMatch(/turned Guide marks off for Claude in Settings ▸ Privacy/);
		expect(marksGate('Claude')).toBe(why);
		expect(marksGate('Claude', 'draw')).toBe(why);
		expect(toastTexts()).toEqual([]);
		setPointGate(marksGate);
		const asked = personAskDebug().asked;
		const r = await pointAt({ id: 'inspector#snap' }, { by: 'Claude' });
		expect(r.refused).toBe(true);
		expect(r.marksOff).toBe(true);
		expect(r.error).toBe(why);
		expect(personAskDebug().asked).toBe(asked);
		setMarksEnabled('Claude', true);
		expect(marksGate('Claude')).toBeNull();
	});
	it('on: a made-up id is refused (only ids a read on this page issued), and spends no toast', async () => {
		setPointGate(marksGate);
		const r = await pointAt({ id: 'settings#ai-key' }, { by: 'Claude' });
		expect(r.refused).toBe(true);
		expect(r.unknown).toBe(true);
		expect(toastTexts()).toEqual([]);
		expect(firstMarks('Claude')).toBe(true); // still the first
	});
});

describe('108: guide marks anchor only on ui_tree ids', () => {
	it('a made-up id or a refused-looking one is refused, with no element', () => {
		uiTreeResetForTest();
		for (const id of ['inspector#snap', 'settings#ai-key', 'connect#claude', '', 'x'.repeat(300)]) {
			expect(controlResolver.check(id)).toMatch(/no control/);
			expect(controlResolver.element(id)).toBeNull();
		}
	});
});

describe('108: the listing', () => {
	it('ui_tree is a person tool, inspect {tree}; the ring is show {point}; the tree reads, the ring needs the edit scope', () => {
		const names = PERSON_AI_TOOLS.map((t) => t.function.name);
		expect(names).toContain('ui_tree');
		expect(names).not.toContain('point' + '_at');
		expect(FAMILY_ACTIONS.inspect.tree).toBe('ui_tree');
		expect(FAMILY_ACTIONS.inspect.point).toBeUndefined();
		expect(personToolReads('ui_tree', {})).toBe(true);
		expect(personToolReads('show', { action: 'point', point: { id: 'x' } })).toBe(false);
		const tree = PERSON_AI_TOOLS.find((t) => t.function.name === 'ui_tree');
		expect(tree.function.description).toMatch(/call again with the confirmId/);
		expect(Object.keys(tree.function.parameters.properties)).toEqual(['panel', 'since', 'confirmId', 'wait']);
	});
});
