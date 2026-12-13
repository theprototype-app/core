// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// Follow-up to the 114 review: the Undo / Redo question (undo_last {press}) keeps its page answers per app, and an app
// with no name of its own (every such app shows the same name) keeps them per connection, as show's answers do.
// The Play, game-press and hand-over questions have the same rows in play107b.test.js and handover108.test.js.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { pressTool } from '../../src/lib/ai/historyTool.js';
import { sessionAnswers, showGrants, revokeGrant, GRANTS_KEY } from '../../src/lib/ai/showGrants.js';
import { answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { registerHistoryKind, recordEntry, undoStack } from '../../src/lib/history';
import { safeStorage } from '../../src/lib/safeStorage';
import { toastStore } from '../../src/stores/appStore';

const A = 'connector:g_a';
const B = 'connector:g_b';
const ANON = 'An AI app';
registerHistoryKind('t857', () => {});
const step = (n) => recordEntry({ kind: 't857', uuid: 'u' + n, before: 0, after: 1 });
const undoPress = (by, owner, extra = {}) => pressTool({ press: 'undo', ...extra }, { by, owner });

beforeEach(() => {
	sessionAnswers.clear();
	safeStorage.removeItem(GRANTS_KEY);
	toastStore.set([]);
	undoStack.set([]);
	for (let i = 0; i < 6; i++) step(i);
});

describe('857 follow-up: the Undo / Redo question, an app with no name of its own', () => {
	it('This time is one call: the same connection is asked again, and another connection for itself', async () => {
		const q = await undoPress(ANON, A);
		expect(q.needsConfirm, JSON.stringify(q)).toBe(true);
		expect(q.choices).toEqual(['This time', 'No']);
		expect(answerNewestAsk('This time')).toBe(true);
		await undoPress(ANON, A, { confirmId: q.confirmId, wait: 1 });
		expect(get(undoStack).length).toBe(5);
		// the answered connection is asked again for its next press: nothing undone
		const asked = personAskDebug().asked;
		const next = await undoPress(ANON, A);
		expect(next.needsConfirm, JSON.stringify(next)).toBe(true);
		expect(personAskDebug().asked).toBe(asked + 1);
		expect(get(undoStack).length).toBe(5);
		// another connection under the same shown name holds nothing: asked, nothing undone
		const other = await undoPress(ANON, B);
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
		expect(get(undoStack).length).toBe(5);
		// close both open questions unread, so the next row starts with none
		expect(answerNewestAsk('No')).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('a No to one connection is not a No to the other', async () => {
		const q = await undoPress(ANON, A);
		expect(answerNewestAsk('No')).toBe(true);
		expect((await undoPress(ANON, A, { confirmId: q.confirmId, wait: 1 })).cancelled).toBe(true);
		expect(await undoPress(ANON, A)).toMatchObject({ refused: true, denied: true });
		const other = await undoPress(ANON, B);
		expect(other.denied).toBeUndefined();
		expect(other.needsConfirm, JSON.stringify(other)).toBe(true);
		expect(get(undoStack).length).toBe(6);
	});
	it('This time leaves nothing in Settings: no row, and every connection is asked again', async () => {
		for (const owner of [A, B]) {
			const q = await undoPress(ANON, owner);
			expect(answerNewestAsk('This time')).toBe(true);
			await undoPress(ANON, owner, { confirmId: q.confirmId, wait: 1 });
		}
		expect(showGrants().filter((g) => g.kind === 'undo' && g.app === ANON)).toHaveLength(0);
		revokeGrant('undo', ANON);
		expect((await undoPress(ANON, A)).needsConfirm).toBe(true);
		expect((await undoPress(ANON, B)).needsConfirm).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
		expect(answerNewestAsk('No')).toBe(true);
	});
	it('a named app is one app on every connection (its Always is by name, as before); its This time is one call', async () => {
		const q = await undoPress('Claude', A);
		expect(q.choices).toEqual(['Always', 'This time', 'No']);
		expect(answerNewestAsk('This time')).toBe(true);
		await undoPress('Claude', A, { confirmId: q.confirmId, wait: 1 });
		expect(get(undoStack).length).toBe(5);
		const q2 = await undoPress('Claude', B);
		expect(q2.needsConfirm, JSON.stringify(q2)).toBe(true);
		expect(get(undoStack).length).toBe(5);
		expect(answerNewestAsk('Always')).toBe(true);
		await undoPress('Claude', B, { confirmId: q2.confirmId, wait: 1 });
		expect(get(undoStack).length).toBe(4);
		const asked = personAskDebug().asked;
		await undoPress('Claude', A);
		expect(personAskDebug().asked).toBe(asked);
		expect(get(undoStack).length).toBe(3);
	});
});
