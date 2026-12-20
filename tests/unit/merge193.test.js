// @ts-nocheck
// 193-int: one row per hunk hand-merged where #857 (114-allow-all review fixes) met #865 (113-consent, ai-together-3).
import { describe, it, expect, afterEach, vi } from 'vitest';
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
import fs from 'node:fs';
import { setTogether3ForTest, TOGETHER3_WORDS as W } from '../../src/lib/ai/together3.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { GRANT_KINDS } from '../../src/lib/ai/showGrants.js';
import { ALL_SHOW_KINDS } from '../../src/lib/ai/allowAll.js';

const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');
const { showToolResetForTest, gateOwnKind, ownKindAllowed, ownKindAllowedAnyConn } = await import('../../src/lib/ai/showTool.js');
const ok = () => ({ ok: true });

afterEach(() => {
	showToolResetForTest();
	setTogether3ForTest(null);
});

describe('193-int: #857 x #865 hand-merged hunks', () => {
	it('showCore KIND_WORDS: both sides\' kinds keep their words (dialog, chat, lock from #865; all from #857)', () => {
		setTogether3ForTest(true);
		expect([KIND_WORDS.dialog, KIND_WORDS.chat, KIND_WORDS.lock]).toEqual([W.dialog, W.chat, W.lock]);
		expect(KIND_WORDS.all).toBe('change your preferences and screen without asking');
	});
	it('showGrants GRANT_KINDS: #865\'s three kinds, then #857\'s all last; allow everything never covers dialog / chat / lock', () => {
		expect(GRANT_KINDS.slice(-6)).toEqual(['dialog', 'chat', 'lock', 'agents', 'modules', 'all']);
		for (const k of ['dialog', 'chat', 'lock', 'agents']) expect(ALL_SHOW_KINDS).not.toContain(k);
	});
	it('showTool gateOwnKind: an unnamed app\'s This time is its own connection\'s (#857), not another unnamed app\'s', async () => {
		setTogether3ForTest(true);
		const r = await gateOwnKind('chat', 'show.say', {}, 'An AI app', ok, { owner: 'conn-a' });
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['This time', 'No']); // no Always for an unnamed app
		answerNewestAsk('This time');
		expect(await gateOwnKind('chat', 'show.say', { confirmId: r.confirmId }, 'An AI app', ok, { owner: 'conn-a' })).toMatchObject({ ok: true });
		expect(await gateOwnKind('chat', 'show.say', {}, 'An AI app', ok, { owner: 'conn-a' })).toEqual({ ok: true });
		expect(ownKindAllowed('chat', 'An AI app', 'conn-a')).toBe(true);
		expect(ownKindAllowed('chat', 'An AI app', 'conn-b')).toBe(false);
		expect((await gateOwnKind('chat', 'show.say', {}, 'An AI app', ok, { owner: 'conn-b' })).needsConfirm).toBe(true);
	});
	it('showTool gateOwnKind: a No from one unnamed connection does not refuse another; a named app\'s answer is per name', async () => {
		setTogether3ForTest(true);
		const r = await gateOwnKind('lock', 'update_objects', {}, 'An AI app', ok, { owner: 'conn-a' });
		answerNewestAsk('No');
		await gateOwnKind('lock', 'update_objects', { confirmId: r.confirmId }, 'An AI app', ok, { owner: 'conn-a' });
		expect((await gateOwnKind('lock', 'update_objects', {}, 'An AI app', ok, { owner: 'conn-a' })).denied).toBe(true);
		expect((await gateOwnKind('lock', 'update_objects', {}, 'An AI app', ok, { owner: 'conn-b' })).needsConfirm).toBe(true);
		const c = await gateOwnKind('lock', 'update_objects', {}, 'Claude', ok, { owner: 'conn-c' });
		answerNewestAsk('This time');
		await gateOwnKind('lock', 'update_objects', { confirmId: c.confirmId }, 'Claude', ok, { owner: 'conn-c' });
		expect(await gateOwnKind('lock', 'update_objects', {}, 'Claude', ok, { owner: 'conn-d' })).toEqual({ ok: true });
	});
	it('showTool lock sweep: an unnamed app keeps its locks while any of its connections holds lock; none, or the flag off, ends them', async () => {
		setTogether3ForTest(true);
		expect(ownKindAllowedAnyConn('lock', 'An AI app')).toBe(false);
		const r = await gateOwnKind('lock', 'update_objects', {}, 'An AI app', ok, { owner: 'conn-a' });
		answerNewestAsk('This time');
		await gateOwnKind('lock', 'update_objects', { confirmId: r.confirmId }, 'An AI app', ok, { owner: 'conn-a' });
		expect(ownKindAllowedAnyConn('lock', 'An AI app')).toBe(true);
		expect(ownKindAllowedAnyConn('chat', 'An AI app')).toBe(false); // per kind
		expect(ownKindAllowedAnyConn('lock', 'Claude')).toBe(false); // a named app never borrows an unnamed one's answer
		setTogether3ForTest(false);
		expect(ownKindAllowedAnyConn('lock', 'An AI app')).toBe(false);
	});
	it('tools.js update_objects: #865\'s applyRows (lock path) keeps #851\'s folded errors', () => {
		const src = fs.readFileSync(new URL('../../src/lib/ai/tools.js', import.meta.url), 'utf8');
		const body = src.slice(src.indexOf("case 'update_objects': {"), src.indexOf("case 'delete_objects': {"));
		expect(body).toMatch(/const applyRows = async/);
		expect(body).toMatch(/updated: foldSameErrors\(results\), warning:/);
		expect(body).toMatch(/args\?\.lock !== undefined/);
	});
	it('agentInbox: #865\'s Chat seams sit beside 113\'s one-connection sendTo', () => {
		const src = fs.readFileSync(new URL('../../src/lib/agent/agentInbox.js', import.meta.url), 'utf8');
		for (const k of ['together3: together3On', 'sendChat:', 'chatAllowed:', 'chatAsk:', 'sendTo: (id, msg)']) expect(src).toContain(k);
	});
});
