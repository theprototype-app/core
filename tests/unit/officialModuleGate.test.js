// @ts-nocheck
// Plan 99 K7: a connected AI's tool that needs an OFFICIAL module (showTool.gateOfficialModule): the person's question
// (words B), the switched-off question (words D), the refusals the AI reads (words E), and what a level may answer.
import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const state = { listed: true, loaded: false, installed: false, official: false, off: false, installOk: true, why: '', installs: 0, toasts: [] };
vi.mock('../../src/lib/officialOffer.js', async (orig) => ({
	...(await orig()),
	appOfferDeps: async () => ({
		entry: () => (state.listed ? { name: 'Mesh booleans', version: '1.0.0' } : null),
		loaded: () => state.loaded,
		installed: () => state.installed,
		official: () => state.official,
		checked: () => state.loaded && state.checked !== false,
		off: () => state.off,
		auto: () => false,
		never: () => !!state.never,
		confirm: async () => false,
		install: async (id, onStatus) => {
			state.installs++;
			if (!state.installOk) {
				onStatus('error', 'failed', state.why);
				return false;
			}
			state.loaded = true;
			state.off = false;
			return true;
		},
		toast: (text) => state.toasts.push(text)
	})
}));

import { decide, MODULE_LOAD_TOOL, MODULE_ON_TOOL, EVERY_LEVEL_TOOLS, SAFETY_ROWS, safetyRowOf, onceValue } from '../../src/lib/ai/trustLevelCore.js';
import { aiOfferStep, AI_MODULE_WORDS as W } from '../../src/lib/officialOffer.js';
import { mismatchText, mismatchToolText } from '../../src/lib/moduleIntegrity.js';
import { GRANT_KINDS, alwaysAllowed, revokeGrant, GRANTS_KEY } from '../../src/lib/ai/showGrants.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { isNeverExport } from '../../src/lib/settings/settingsFile.js';
import { setTrustLevel, setTrustAppResolver, trustLevelResetForTest, setTrustSafety, setPerApp } from '../../src/lib/ai/trustLevel.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { answerNewestAsk } from '../../src/lib/ai/personAsk.js';
import { gateOfficialModule, showToolResetForTest } from '../../src/lib/ai/showTool.js';

const ID = 'mesh-booleans';
const OWNER = 'connector:c1';
const runs = [];
const run = (how) => {
	runs.push(how);
	return { ok: true, ...how };
};
const gate = (args = {}, by = 'Claude', owner = OWNER) => gateOfficialModule(ID, args, by, run, { owner });

beforeEach(() => {
	safeStorage.removeItem(GRANTS_KEY);
	showToolResetForTest();
	trustLevelResetForTest();
	setPerApp(true);
	setTrustAppResolver((o) => (o === OWNER ? 'Claude' : o === 'connector:u1' ? 'An AI app' : ''));
	Object.assign(state, { listed: true, loaded: false, installed: false, official: false, off: false, installOk: true, why: '', installs: 0, toasts: [] });
	runs.length = 0;
});

describe('99 K7: the step for an AI tool (aiOfferStep)', () => {
	const base = { listed: true, loaded: false, installed: false, official: false, off: false, failed: false };
	it('loaded = ready; not listed in this build or failed on this page = nothing to do', () => {
		expect(aiOfferStep({ ...base, loaded: true, off: true })).toBe('ready');
		// a running copy whose content did not pass the official check is never 'ready' for an AI
		expect(aiOfferStep({ ...base, loaded: true, checked: false })).toBe('unofficial');
		expect(aiOfferStep({ ...base, loaded: true, checked: true })).toBe('ready');
		expect(aiOfferStep({ ...base, listed: false })).toBe('none');
		expect(aiOfferStep({ ...base, failed: true })).toBe('none');
	});
	it('a copy with the id that is not the official one is never asked about, switched off or not', () => {
		expect(aiOfferStep({ ...base, installed: true })).toBe('unofficial');
		expect(aiOfferStep({ ...base, installed: true, off: true })).toBe('unofficial');
	});
	it('switched off = its own question; installed and not started = nothing; else the first-use question', () => {
		expect(aiOfferStep({ ...base, installed: true, official: true, off: true })).toBe('on');
		expect(aiOfferStep({ ...base, off: true })).toBe('on');
		expect(aiOfferStep({ ...base, installed: true, official: true })).toBe('none');
		expect(aiOfferStep(base)).toBe('ask');
	});
});

describe('99 K7: where the two questions stand among the levels (trustLevelCore)', () => {
	it('the official load has no Safety row: Allow everything and Bypass answer it, Ask does not', () => {
		expect(safetyRowOf({ tool: MODULE_LOAD_TOOL })).toBe(null);
		expect(decide('all', { tool: MODULE_LOAD_TOOL })).toBe('go');
		expect(decide('bypass', { tool: MODULE_LOAD_TOOL })).toBe('go');
		expect(decide('ask', { tool: MODULE_LOAD_TOOL })).toBe('ask');
	});
	it('a switched-off module is asked at every level, with every Safety row off too, and is not a row', () => {
		const allOff = Object.fromEntries(SAFETY_ROWS.map((r) => [r, false]));
		expect(EVERY_LEVEL_TOOLS).toContain(MODULE_ON_TOOL);
		for (const level of ['ask', 'all', 'bypass']) {
			expect(decide(level, { tool: MODULE_ON_TOOL })).toBe('ask');
			expect(decide(level, { tool: MODULE_ON_TOOL }, allOff)).toBe('ask');
		}
		expect(safetyRowOf({ tool: MODULE_ON_TOOL })).toBe(null);
		// its allowing choice is no value a level may give either
		expect(onceValue([{ label: W.turnOn, value: 'on' }, { label: W.no, value: 'no', cancel: true }])).toBe(null);
	});
	it('the kind is one of the person\'s grants, with the row\'s words, and never travels in a settings file', () => {
		expect(GRANT_KINDS).toContain('modules');
		expect(KIND_WORDS.modules).toBe('load official modules');
		expect(isNeverExport(GRANTS_KEY)).toBe(true);
	});
});

describe('99 K7: the gate (showTool.gateOfficialModule)', () => {
	it('loaded, or not listed in this build: the tool runs, nobody is asked, nothing is loaded', async () => {
		state.loaded = true;
		expect(await gate()).toEqual({ ok: true });
		state.loaded = false;
		state.listed = false;
		expect(await gate()).toEqual({ ok: true });
		expect(state.installs).toBe(0);
	});
	it('first use: the question in the owner\'s words; Allow once loads, runs, and stores nothing', async () => {
		const r = await gate();
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['Allow once', 'Always for official modules', 'No']);
		expect(W.ask('Claude', 'Mesh booleans')).toBe('Let Claude load the Mesh booleans module?');
		expect(runs.length).toBe(0);
		expect(state.installs).toBe(0);
		answerNewestAsk('Allow once');
		expect(await gate({ confirmId: r.confirmId })).toMatchObject({ ok: true, loaded: true });
		expect(state.installs).toBe(1);
		expect(alwaysAllowed('modules', 'Claude')).toBe(false);
		// read again: the same answer, the tool is not run twice
		expect((await gate({ confirmId: r.confirmId })).alreadyApplied).toBe(true);
		expect(runs.length).toBe(1);
	});
	it('Always for official modules: stored for that app; the next load asks nobody; Revoke asks again', async () => {
		const r = await gate();
		answerNewestAsk('Always for official modules');
		await gate({ confirmId: r.confirmId });
		expect(alwaysAllowed('modules', 'Claude')).toBe(true);
		expect(alwaysAllowed('modules', 'ChatGPT')).toBe(false);
		state.loaded = false;
		expect(await gate()).toMatchObject({ ok: true, loaded: true });
		expect(state.installs).toBe(2);
		state.loaded = false;
		expect((await gate({}, 'ChatGPT', 'connector:c2')).needsConfirm).toBe(true);
		answerNewestAsk('No');
		revokeGrant('modules', 'Claude');
		expect((await gate()).needsConfirm).toBe(true);
		answerNewestAsk('No');
	});
	it('No: the tool still runs, without the module, told why; not asked again in this session', async () => {
		const r = await gate();
		answerNewestAsk('No');
		const done = await gate({ confirmId: r.confirmId });
		expect(done).toMatchObject({ ok: true, module: 'The person said no.', answer: 'No' });
		expect(state.installs).toBe(0);
		expect(await gate()).toEqual({ ok: true, module: 'The person said no.' });
		expect(runs.length).toBe(2);
		// the No is read once: a second read of the same id does not run the tool again
		await gate({ confirmId: r.confirmId });
		expect(runs.length).toBe(2);
	});
	it('a No that is never read still holds: the next call asks nobody (written at the press)', async () => {
		await gate();
		answerNewestAsk('No');
		expect(await gate({ op: 'other' })).toEqual({ ok: true, module: 'The person said no.' });
		expect(state.installs).toBe(0);
	});
	it('Always is stored at the press, before the app reads the answer', async () => {
		await gate();
		answerNewestAsk('Always for official modules');
		expect(alwaysAllowed('modules', 'Claude')).toBe(true);
	});
	it('an answer covers the state it was asked about: switched off since = not turned on by a first-use answer', async () => {
		const r = await gate();
		answerNewestAsk('Allow once');
		Object.assign(state, { installed: true, official: true, off: true });
		const done = await gate({ confirmId: r.confirmId });
		expect(done.module).toBe('Mesh booleans changed in Modules since the person was asked.');
		expect(state.installs).toBe(0);
		// and a copy of the person's own installed since is not replaced
		Object.assign(state, { installed: false, official: false, off: false });
		const r2 = await gate({ op: 'two' });
		answerNewestAsk('Allow once');
		Object.assign(state, { installed: true, official: false });
		expect((await gate({ op: 'two', confirmId: r2.confirmId })).module).toBe(W.unofficial('Mesh booleans'));
		expect(state.installs).toBe(0);
	});
	it('the switched-off question has no Allow everything button', async () => {
		const { trustToastChoice } = await import('../../src/lib/ai/trustToast.js');
		const choices = [{ label: 'Yes', value: 'once' }, { label: 'No', value: 'no', cancel: true }];
		expect(trustToastChoice(OWNER, MODULE_ON_TOOL, choices, () => {}, 'Claude')).toBe(null);
		expect(trustToastChoice(OWNER, MODULE_LOAD_TOOL, choices, () => {}, 'Claude')).not.toBe(null);
	});
	it('an app the Worker could not name gets no Always, and its No is its own connection\'s', async () => {
		const r = await gate({}, 'An AI app', 'connector:u1');
		expect(r.choices).toEqual(['Allow once', 'No']);
		answerNewestAsk('No');
		await gate({ confirmId: r.confirmId }, 'An AI app', 'connector:u1');
		expect((await gate({}, 'An AI app', 'connector:u2')).needsConfirm).toBe(true);
		answerNewestAsk('No');
	});
	it('loaded for the call only when the RUNNING copy passed the official check', async () => {
		// the load ends with a running copy that is not in the checked list: not reported as loaded, not tried again
		state.checked = false;
		const r = await gate();
		answerNewestAsk('Allow once');
		const done = await gate({ confirmId: r.confirmId });
		expect(done.loaded).toBeUndefined();
		expect(done.module).toBe('Mesh booleans could not be loaded.');
		expect(state.installs).toBe(1);
		// and a copy that already runs unchecked is never called ready: the AI reads that it is not official
		expect(await gate()).toEqual({ ok: true, module: 'Mesh booleans is not an official module. Only the person can install it, in Modules.' });
		expect(state.installs).toBe(1);
		state.checked = true;
	});
	it('offers switched off on this device: the AI is not asked and the tool runs with what is loaded', async () => {
		state.never = true;
		expect(await gate()).toEqual({ ok: true });
		expect(state.installs).toBe(0);
		state.never = false;
	});
	it('a copy that is not official: never asked about, never loaded; the AI reads why', async () => {
		state.installed = true;
		expect(await gate()).toEqual({ ok: true, module: 'Mesh booleans is not an official module. Only the person can install it, in Modules.' });
		state.off = true;
		expect((await gate()).needsConfirm).toBeUndefined();
		expect(state.installs).toBe(0);
	});
	it('switched off: asked every time (Turn on / No), an Always does not cover it', async () => {
		Object.assign(state, { installed: true, official: true, off: true });
		safeStorage.setItem(GRANTS_KEY, JSON.stringify({ Claude: ['modules'] }));
		const r = await gate();
		expect(r.needsConfirm).toBe(true);
		expect(r.choices).toEqual(['Turn on', 'No']);
		expect(W.on('Claude', 'Mesh booleans')).toBe('Let Claude turn Mesh booleans back on?');
		answerNewestAsk('No');
		expect(await gate({ confirmId: r.confirmId })).toMatchObject({ ok: true, module: 'The person said no.' });
		// asked again on the next call: a No here is not kept
		const again = await gate();
		expect(again.needsConfirm).toBe(true);
		answerNewestAsk('Turn on');
		expect(await gate({ confirmId: again.confirmId })).toMatchObject({ ok: true, loaded: true });
		expect(state.installs).toBe(1);
	});
	it('Allow everything and Bypass answer the official load, never as Always; neither answers a switched-off module', async () => {
		for (const level of ['all', 'bypass']) {
			setTrustLevel('Claude', level, 'session');
			state.loaded = false;
			const r = await gate();
			expect(r).toMatchObject({ ok: true, loaded: true });
			expect(alwaysAllowed('modules', 'Claude')).toBe(false);
			Object.assign(state, { loaded: false, installed: true, official: true, off: true });
			setTrustSafety('Claude', Object.fromEntries(SAFETY_ROWS.map((row) => [row, false])));
			const off = await gate();
			expect(off.needsConfirm).toBe(true);
			answerNewestAsk('No');
			await gate({ confirmId: off.confirmId });
			Object.assign(state, { installed: false, official: false, off: false });
		}
	});
	it('a failed check: the person reads the toast, the AI the refusal; not tried again on this page', async () => {
		state.installOk = false;
		state.why = mismatchText('Mesh booleans');
		const r = await gate();
		answerNewestAsk('Allow once');
		expect(await gate({ confirmId: r.confirmId })).toMatchObject({ ok: true, module: mismatchToolText('Mesh booleans') });
		expect(state.toasts).toEqual([mismatchText('Mesh booleans')]);
		expect(await gate()).toEqual({ ok: true });
		expect(state.installs).toBe(1);
	});
});
