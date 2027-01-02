// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// ai-trust-toast: a trust level per connected AI app (Ask / Allow everything / Bypass, this session / 1 hour / permanent).
// What must stay true: Allow everything answers every own-tab question except the destructive ones; Bypass answers those
// too; screenshot (my own reference pictures) and the Assistant hand-over ask at every level; a stored level runs out back to
// Ask; anything unreadable is Ask; a settings file never carries a level in; only the toast and Settings set one; the
// toast's "Allow everything" sets this session with no second question and answers the open question.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { get } from 'svelte/store';
import { decide, onceValue, readLevels, readEntries, readAssistantEntry, readSafety, untilFor, TRUST_LEVELS_KEY, TRUST_ASSISTANT_KEY, TRUST_GLOBAL_KEY, readGlobalEntry, TRUST_HOUR_MS, DESTRUCTIVE_TOOLS, ALWAYS_ASK_TOOLS, TRUST_WORDS, SAFETY_ROWS } from '../../src/lib/ai/trustLevelCore.js';
import { setTrustLevel, trustLevelOf, trustLevels, levelAnswer, setTrustAppResolver, trustLevelResetForTest, setTrustBadgeShown, trustBadgeShown, setTrustSafety, trustSafetyOf, setAssistantLevel, setAssistantSafety, assistantLevelOf, assistantSafetyOf, assistantTrust, stillAskedBySafety, setTrustConnectorBusy, setPerApp, perAppOn, setGlobalLevel, setGlobalSafety, globalLevelOf, globalTrust, trustSafetyFold, trustLevelTickForTest } from '../../src/lib/ai/trustLevel.js';
import { askPerson, answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { trustToastChoice } from '../../src/lib/ai/trustToast.js';
import { gateShowKind, gateReadKind, showToolResetForTest } from '../../src/lib/ai/showTool.js';
import { setSpokenAskHost, askVisibleDebug, answerBySpeech } from '../../src/lib/ai/askVisible.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { buildSettingsFile, validateSettingsFile, applyImport, isNeverExport, SECTIONS } from '../../src/lib/settings/settingsFile.js';
import { toastStore } from '../../src/stores/appStore';

const OWNER = 'connector:c1';
let now = 1_000_000;
beforeEach(() => {
	now = 1_000_000;
	trustLevelResetForTest(() => now);
	// the per-app rows (owner change 19 Dec: "Set per connected app" on); the one-level default has its own block below
	setPerApp(true);
	setTrustAppResolver((o) => (o === OWNER ? 'Claude' : o === 'connector:u1' || o === 'connector:u2' ? 'An AI app' : ''));
});

describe('trust level: the level x tier matrix (pure)', () => {
	const tiers = {
		plain: { tool: 'show' },
		look: { tool: 'set_sky' },
		destructiveTool: { tool: DESTRUCTIVE_TOOLS[0] },
		destructiveMark: { tool: 'delete_objects', destructive: true },
		alwaysAsk: { tool: ALWAYS_ASK_TOOLS[0] }
	};
	const want = {
		ask: { plain: 'ask', look: 'ask', destructiveTool: 'ask', destructiveMark: 'ask', alwaysAsk: 'ask' },
		all: { plain: 'go', look: 'go', destructiveTool: 'ask', destructiveMark: 'ask', alwaysAsk: 'ask' },
		bypass: { plain: 'go', look: 'go', destructiveTool: 'go', destructiveMark: 'go', alwaysAsk: 'ask' }
	};
	for (const [level, row] of Object.entries(want))
		for (const [tier, out] of Object.entries(row)) it(level + ' x ' + tier + ' = ' + out, () => expect(decide(level, tiers[tier])).toBe(out));
	it('every destructive tool still asks under all; hand-over and screenshot ask under bypass', () => {
		for (const t of ['files', 'history', 'scene']) expect(decide('all', { tool: t })).toBe('ask');
		for (const t of ['screenshot', 'show.assistant']) expect(decide('bypass', { tool: t })).toBe('ask');
	});
	it('an unknown level or a missing tool is ask', () => {
		for (const l of [undefined, null, '', 'everything', 'BYPASS', 1]) expect(decide(l, { tool: 'show' })).toBe('ask');
		expect(decide('bypass', null)).toBe('ask');
	});
	it('the answer a level gives is the narrowest allowing choice, never Always or a cancel', () => {
		expect(onceValue([{ value: 'always' }, { value: 'session' }, { value: 'no', cancel: true }])).toBe('session');
		expect(onceValue([{ value: 'always' }, { value: 'session' }, { value: 'one' }])).toBe('one');
		expect(onceValue([{ value: 'always' }, { value: 'no', cancel: true }])).toBe(null);
		expect(onceValue([{ value: 'yes', cancel: true }])).toBe(null);
		expect(onceValue([{ value: 'change' }])).toBe(null);
	});
});

describe('trust level: storage and expiry', () => {
	it('1 hour runs out back to Ask; only a permanent Bypass is stored; Allow everything is this session only (owner mock v7)', () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		expect(trustLevelOf('Claude')).toBe('bypass');
		now += TRUST_HOUR_MS - 1;
		expect(trustLevelOf('Claude')).toBe('bypass');
		now += 2;
		expect(trustLevelOf('Claude')).toBe('ask');
		// 1 hour is page memory: never stored, so a reload ends it
		setTrustLevel('Claude', 'bypass', 'hour');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
		setTrustLevel('Claude', 'bypass', 'always');
		now += 1e12;
		expect(trustLevelOf('Claude')).toBe('bypass');
		expect(JSON.parse(safeStorage.getItem(TRUST_LEVELS_KEY)).Claude).toEqual({ level: 'bypass', until: 0 });
		// Allow everything asked for permanently is this session all the same
		setTrustLevel('Claude', 'all', 'always');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
		expect(get(trustLevels).find((r) => r.app === 'Claude')).toMatchObject({ level: 'all', until: -1, session: true });
		setTrustLevel('ChatGPT', 'all', 'session');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY) ?? '').not.toContain('ChatGPT');
		expect(get(trustLevels).find((r) => r.app === 'ChatGPT')).toMatchObject({ level: 'all', session: true });
	});
	it('a stored row that is bad, unknown or past its time reads as Ask', () => {
		const raw = JSON.stringify({ A: { level: 'bypass', until: 5 }, B: { level: 'root', until: 0 }, C: { level: 'bypass', until: 'x' }, D: { level: 'bypass', until: -2 }, E: { level: 'bypass', until: 0 }, F: { level: 'all', until: 0 }, G: { level: 'bypass', until: 99 } });
		expect(Object.keys(readLevels(raw, 10))).toEqual(['E']);
		expect(readLevels('{bad', 10)).toEqual({});
		expect(readLevels('[1]', 10)).toEqual({});
		expect(readLevels(raw, NaN)).toEqual({});
		expect(untilFor('hour', 0)).toBe(TRUST_HOUR_MS);
		expect(untilFor('always', 9)).toBe(0);
		expect(untilFor('session', 9)).toBe(-1);
	});
	it('an unnamed app gets this session only, per connection', () => {
		setTrustLevel('An AI app', 'bypass', 'always', 'u1');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
		expect(trustLevelOf('An AI app', 'u1')).toBe('bypass');
		expect(trustLevelOf('An AI app', 'u2')).toBe('ask');
	});
	it('Ask clears a level; bad arguments change nothing', () => {
		setTrustLevel('Claude', 'bypass', 'always');
		expect(setTrustLevel('Claude', 'root', 'always')).toBe(false);
		expect(setTrustLevel('Claude', 'all', 'forever')).toBe(false);
		expect(trustLevelOf('Claude')).toBe('bypass');
		setTrustLevel('Claude', 'ask', 'always');
		expect(trustLevelOf('Claude')).toBe('ask');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
	});
	it('the badge switch: shown unless turned off', () => {
		expect(get(trustBadgeShown)).toBe(true);
		setTrustBadgeShown(false);
		expect(get(trustBadgeShown)).toBe(false);
		setTrustBadgeShown(true);
	});
});

describe('trust level: never from a file, a tool or a peer', () => {
	it('a settings file neither carries nor brings in a level', () => {
		expect(isNeverExport(TRUST_LEVELS_KEY)).toBe(true);
		expect(isNeverExport('ai:trust-badge')).toBe(true);
		const mem = new Map([[TRUST_LEVELS_KEY, JSON.stringify({ Claude: { level: 'bypass', until: 0 } })], ['theme', 'light']]);
		const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, String(v)), removeItem: (k) => void mem.delete(k), keys: () => [...mem.keys()] };
		const file = buildSettingsFile(st, { appVersion: '2.2.0' });
		expect(JSON.stringify(file)).not.toContain('trust-levels');
		// a hand-made file that puts it in a section: refused, never written
		const forged = JSON.parse(JSON.stringify(file));
		const first = Object.keys(forged.sections)[0];
		forged.sections[first][TRUST_LEVELS_KEY] = JSON.stringify({ Claude: { level: 'bypass', until: 0 } });
		const into = new Map();
		const st2 = { getItem: (k) => into.get(k) ?? null, setItem: (k, v) => void into.set(k, String(v)), removeItem: (k) => void into.delete(k), keys: () => [...into.keys()] };
		const v = validateSettingsFile(JSON.stringify(forged), { appVersion: '2.2.0' });
		expect(v.ok).toBe(true);
		applyImport(v.file, st2, { sections: SECTIONS.map((s) => s.id), secrets: null });
		expect(into.has(TRUST_LEVELS_KEY)).toBe(false);
	});
	it('the Assistant\'s level never comes in from a file either', () => {
		expect(isNeverExport(TRUST_ASSISTANT_KEY)).toBe(true);
		const mem = new Map([[TRUST_ASSISTANT_KEY, JSON.stringify({ level: 'bypass', until: 0, off: ['removing'] })], ['theme', 'light']]);
		const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, String(v)), removeItem: (k) => void mem.delete(k), keys: () => [...mem.keys()] };
		const file = buildSettingsFile(st, { appVersion: '2.2.0' });
		expect(JSON.stringify(file)).not.toContain('trust-assistant');
		const forged = JSON.parse(JSON.stringify(file));
		const first = Object.keys(forged.sections)[0];
		forged.sections[first][TRUST_ASSISTANT_KEY] = JSON.stringify({ level: 'bypass', until: 0 });
		forged.sections[first][TRUST_LEVELS_KEY] = JSON.stringify({ Claude: { off: ['credits', 'pictures'] } });
		const into = new Map();
		const st2 = { getItem: (k) => into.get(k) ?? null, setItem: (k, v) => void into.set(k, String(v)), removeItem: (k) => void into.delete(k), keys: () => [...into.keys()] };
		const v = validateSettingsFile(JSON.stringify(forged), { appVersion: '2.2.0' });
		applyImport(v.file, st2, { sections: SECTIONS.map((s) => s.id), secrets: null });
		expect(into.has(TRUST_ASSISTANT_KEY)).toBe(false);
		expect(into.has(TRUST_LEVELS_KEY)).toBe(false);
		expect(isNeverExport(TRUST_GLOBAL_KEY)).toBe(true);
	});
	it('only the toast helper and the Settings card import the setter (no tool, wire or connector path)', () => {
		const root = path.resolve(__dirname, '../../src');
		const hits = [];
		const walk = (d) => {
			for (const e of fs.readdirSync(d, { withFileTypes: true })) {
				const p = path.join(d, e.name);
				if (e.isDirectory()) walk(p);
				else if (/\.(js|svelte|ts)$/.test(e.name) && /\bsetTrustLevel\b|\ballowEverythingFromToast\b|\bsetTrustSafety\b|\bsetAssistantLevel\b|\bsetAssistantSafety\b|\bsetGlobalLevel\b|\bsetGlobalSafety\b|\bsetPerApp\b|\bsetTrustBadgeShown\b/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
			}
		};
		walk(root);
		expect(hits.sort()).toEqual(['components/menu/settings/AiTrustLevels.svelte', 'lib/ai/trustLevel.js', 'lib/ai/trustToast.js']);
	});
	it('an every-time question (Discard) is marked as removing work, so Allow everything still asks it', () => {
		const show = fs.readFileSync(path.resolve(__dirname, '../../src/lib/ai/showTool.js'), 'utf8');
		expect(show).toMatch(/o\.everyTime \? \{ destructive: true \} : \{\}/);
		// the rule the mark feeds: unmarked, a show question is answered by Allow everything; marked, it is asked
		expect(decide('all', { tool: 'show' })).toBe('go');
		expect(decide('all', { tool: 'show', destructive: true })).toBe('ask');
		expect(decide('bypass', { tool: 'show', destructive: true })).toBe('go');
	});
	it('no wire row carries a level', () => {
		const wire = fs.readFileSync(path.resolve(__dirname, '../../src/lib/wireValidate.js'), 'utf8');
		expect(wire).not.toMatch(/trust-?level|bypass/i);
	});
});

describe('trust level at the ask point (personAsk)', () => {
	const q = (tool, extra = {}) => ({ owner: OWNER, summary: tool, prompt: 'Claude wants ' + tool, choices: [{ label: 'Always', value: 'always' }, { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: (v) => ({ ok: true, v }), ...extra });
	it('Ask: the question is put, with an Allow everything button', async () => {
		const r = await askPerson('play', {}, q('play'));
		expect(r.needsConfirm).toBe(true);
		const t = get(toastStore).find((x) => x && String(x.id).startsWith('person-ask-'));
		expect(t.actions.map((a) => a.label)).toContain(TRUST_WORDS.everything);
	});
	it('Allow everything on the toast: this session at once, the question answered once, the answer toast (no suggestion toast)', async () => {
		const r = await askPerson('press', {}, q('press'));
		expect(answerNewestAsk('Allow everything')).toBe(true);
		expect(trustLevelOf('Claude')).toBe('all');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
		const done = await askPerson('press', { confirmId: r.confirmId }, q('press'));
		expect(done).toMatchObject({ ok: true, v: 'once' });
		expect(get(toastStore).some((x) => x && x.id === 'ai-trust-suggest')).toBe(false);
		const told = get(toastStore).find((x) => x && x.id === 'ai-trust-answered');
		expect(told.text).toBe('Allowed everything for Claude until you close this tab. It still asks before removing or replacing work.');
		expect(told.actions.map((a) => a.label)).toEqual([TRUST_WORDS.answered.link]);
		// the next question of that kind is answered by the level, no toast
		const asked = personAskDebug().asked;
		expect(await askPerson('play', { n: 2 }, q('play'))).toMatchObject({ ok: true, v: 'once', allowedBy: 'Allow everything' });
		expect(personAskDebug().asked).toBe(asked);
	});
	it('Allow everything still asks before a destructive question; Bypass does not', async () => {
		setTrustLevel('Claude', 'all', 'session');
		const del = { choices: [{ label: 'Delete', value: 'delete' }, { label: 'Keep', value: 'keep', cancel: true }] };
		expect((await askPerson('files', { a: 1 }, q('files', del))).needsConfirm).toBe(true);
		expect((await askPerson('delete_objects', { a: 1 }, q('delete_objects', { destructive: true, choices: [{ label: 'Delete', value: 'yes' }, { label: 'Cancel', value: 'cancel', cancel: true }] }))).needsConfirm).toBe(true);
		setTrustLevel('Claude', 'bypass', 'hour');
		expect(await askPerson('files', { a: 2 }, q('files', del))).toMatchObject({ ok: true, v: 'delete', allowedBy: 'Bypass' });
		expect(await askPerson('history', { a: 2 }, q('history'))).toMatchObject({ v: 'once', allowedBy: 'Bypass' });
		expect((await askPerson('screenshot', { a: 2 }, q('screenshot'))).needsConfirm).toBe(true);
	});
	it('a press-only question (a file leaves the app) is put at every level, with no Allow everything', async () => {
		const save = { pressOnly: true, choices: [{ label: 'Save scene and download', value: 'save' }, { label: 'Download without it', value: 'go' }, { label: 'Cancel', value: 'cancel', cancel: true }] };
		for (const level of ['all', 'bypass']) {
			setTrustLevel('Claude', level, 'always');
			const before = get(toastStore).length;
			const r = await askPerson('scene', { p: level }, q('scene', save));
			expect(r.needsConfirm).toBe(true);
			const toast = get(toastStore).slice(before).find((t) => /Claude wants scene/.test(String(t.message ?? t.text ?? '')));
			expect(JSON.stringify(toast ?? get(toastStore).at(-1))).not.toMatch(/Allow everything/);
		}
		// counterfactual: the same question without the mark is answered by Bypass (its first allowing value is "save")
		expect(await askPerson('scene', { p: 'plain' }, q('scene', { choices: save.choices }))).toMatchObject({ v: 'save', allowedBy: 'Bypass' });
		// the project export is such a question
		const src = fs.readFileSync(path.resolve(__dirname, '../../src/lib/ai/sceneTool.js'), 'utf8');
		const body = src.slice(src.indexOf('async function exportAction('), src.indexOf('/** unit / e2e */', src.indexOf('async function exportAction(')));
		expect(body).toMatch(/pressOnly: true/);
		expect(body).toMatch(/downloadProject\(\)/);
	});
	it('a level never answers another app, the in-app assistant, or a card question of its own', async () => {
		setTrustLevel('Claude', 'bypass', 'always');
		expect((await askPerson('play', { b: 1 }, q('play', { owner: 'connector:other' }))).needsConfirm).toBe(true);
		expect((await askPerson('play', { b: 2 }, q('play', { owner: undefined }))).needsConfirm).toBe(true);
		const present = () => () => {};
		expect((await askPerson('show', { b: 3 }, q('show', { present }))).needsConfirm).toBe(true);
		expect(levelAnswer('assistant', { tool: 'show' })).toBe(null);
		// the Assistant's own owner (self) reads the Assistant's level, never an outside app's
		expect(levelAnswer('self', { tool: 'show' })).toBe(null);
	});
	it('expiry: after its hour the next question is put again', async () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		expect((await askPerson('play', { c: 1 }, q('play'))).allowedBy).toBe('Bypass');
		now += TRUST_HOUR_MS + 1;
		expect((await askPerson('play', { c: 2 }, q('play'))).needsConfirm).toBe(true);
	});
});

describe('the Allow everything button', () => {
	beforeEach(() => {
		trustLevelResetForTest();
		setPerApp(true);
	});
	it('is offered while the app asks, and not once it holds a level (counterfactual: Ask offers it)', () => {
		const choices = [{ value: 'once' }, { value: 'no', cancel: true }];
		expect(trustToastChoice('connector:L1', 'show', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
		setTrustLevel('Claude', 'all', 'session');
		expect(trustToastChoice('connector:L1', 'history', choices, () => {}, 'Claude')).toBe(null);
		setTrustLevel('Claude', 'ask', 'session');
		expect(trustToastChoice('connector:L1', 'show', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
	});
});

// ---------------------------------------------------------------- owner 19 Dec: Safety rows + the Assistant's level
describe('Safety rows: level x tier x row matrix (pure)', () => {
	const tiers = { plain: { tool: 'show' }, removing: { tool: 'files' }, removingMark: { tool: 'delete_objects', destructive: true }, credits: { tool: 'show.assistant' }, pictures: { tool: 'screenshot' } };
	const rowOf = { plain: null, removing: 'removing', removingMark: 'removing', credits: 'credits', pictures: 'pictures' };
	for (const level of ['ask', 'all', 'bypass'])
		for (const [tier, q] of Object.entries(tiers))
			for (const on of [true, false]) {
				const row = rowOf[tier];
				const safety = { removing: true, credits: true, pictures: true, ...(row ? { [row]: on } : {}) };
				// the rule: ask asks; no row goes; removing: Allow everything asks while the row is on, Bypass never;
				// credits + pictures: ask at both levels while the row is on
				const want = level === 'ask' ? 'ask' : !row ? 'go' : row === 'removing' && level === 'bypass' ? 'go' : on ? 'ask' : 'go';
				it(level + ' x ' + tier + ' x row ' + (on ? 'on' : 'off') + ' = ' + want, () => expect(decide(level, q, safety)).toBe(want));
			}
	it('the master (every row off): nothing asks at Allow everything or Bypass; Ask still asks', () => {
		const off = readSafety(SAFETY_ROWS);
		for (const q of Object.values(tiers)) {
			expect(decide('all', q, off)).toBe('go');
			expect(decide('bypass', q, off)).toBe('go');
			expect(decide('ask', q, off)).toBe('ask');
		}
	});
	it('fails closed: no Safety, a bad one or unknown rows = every row on (today\'s behaviour)', () => {
		for (const s of [undefined, null, 'off', [], { removing: 0 }, { pictures: 'false' }]) {
			expect(decide('all', { tool: 'files' }, s)).toBe('ask');
			expect(decide('bypass', { tool: 'screenshot' }, s)).toBe('ask');
			expect(decide('bypass', { tool: 'show.assistant' }, s)).toBe('ask');
		}
		expect(readSafety('credits')).toEqual({ removing: true, credits: true, pictures: true });
		expect(readSafety(['credits', 'nope'])).toEqual({ removing: true, credits: false, pictures: true });
	});
	it('stored entries: a level that ran out drops its level, its Safety rows stay; corrupt = nothing', () => {
		const raw = JSON.stringify({ Claude: { level: 'bypass', until: 5, off: ['pictures', 'evil'] }, B: { off: 'all' }, C: { level: 'bypass', until: 0 } });
		expect(readEntries(raw, 10)).toEqual({ Claude: { off: ['pictures'] }, C: { level: 'bypass', until: 0 } });
		expect(readLevels(raw, 10)).toEqual({ C: { level: 'bypass', until: 0 } });
		expect(readEntries('{bad', 10)).toEqual({});
		expect(readAssistantEntry(JSON.stringify({ level: 'bypass', until: 0, off: ['credits', 'removing'] }), 10)).toEqual({ level: 'bypass', until: 0, off: ['removing'] });
		expect(readAssistantEntry('[1]', 10)).toBe(null);
	});
});

describe('Safety rows: per app, stored with the level', () => {
	it('defaults keep today\'s behaviour: credits + pictures ask under Bypass, removing under Allow everything', () => {
		setTrustLevel('Claude', 'bypass', 'always');
		expect(levelAnswer(OWNER, { tool: 'screenshot' })).toBe(null);
		expect(levelAnswer(OWNER, { tool: 'show.assistant' })).toBe(null);
		expect(levelAnswer(OWNER, { tool: 'files' })).toMatchObject({ level: 'bypass' });
		setTrustLevel('Claude', 'all', 'always');
		expect(levelAnswer(OWNER, { tool: 'files' })).toBe(null);
	});
	it('each row off lets its question go; on again asks again (counterfactual)', () => {
		setTrustLevel('Claude', 'all', 'always');
		for (const [row, tool] of [['removing', 'history'], ['credits', 'show.assistant'], ['pictures', 'screenshot']]) {
			expect(levelAnswer(OWNER, { tool })).toBe(null);
			expect(stillAskedBySafety(OWNER, { tool })).toBe(true);
			setTrustSafety('Claude', row, false);
			expect(levelAnswer(OWNER, { tool })).toMatchObject({ level: 'all', value: 'once' });
			expect(stillAskedBySafety(OWNER, { tool })).toBe(false);
			setTrustSafety('Claude', row, true);
			expect(levelAnswer(OWNER, { tool })).toBe(null);
		}
	});
	it('the master: on = every row off, off = every row back on; kept across a level change and a reload of the store', () => {
		setTrustSafety('Claude', 'all', false);
		expect(trustSafetyOf('Claude')).toEqual({ removing: false, credits: false, pictures: false });
		setTrustLevel('Claude', 'bypass', 'hour');
		setTrustLevel('Claude', 'ask', 'session');
		expect(JSON.parse(safeStorage.getItem(TRUST_LEVELS_KEY))).toEqual({ Claude: { off: ['removing', 'credits', 'pictures'] } });
		setTrustLevel('Claude', 'bypass', 'hour');
		now += TRUST_HOUR_MS + 1;
		expect(trustLevelOf('Claude')).toBe('ask');
		expect(trustSafetyOf('Claude').credits).toBe(false);
		setTrustSafety('Claude', 'all', true);
		expect(trustSafetyOf('Claude')).toEqual({ removing: true, credits: true, pictures: true });
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
	});
	it('Ask never goes, whatever the rows; another app keeps its own rows; an unnamed app keeps every row on', () => {
		setTrustSafety('Claude', 'all', false);
		expect(levelAnswer(OWNER, { tool: 'show' })).toBe(null);
		expect(trustSafetyOf('Other')).toEqual({ removing: true, credits: true, pictures: true });
		expect(setTrustSafety('An AI app', 'credits', false)).toBe(false);
		expect(setTrustSafety('Claude', 'evil', false)).toBe(false);
	});
	it('corrupt storage reads every row on', () => {
		safeStorage.setItem(TRUST_LEVELS_KEY, JSON.stringify({ Claude: { level: 'bypass', until: 0, off: 'credits' } }));
		expect(trustSafetyOf('Claude').credits).toBe(true);
		expect(levelAnswer(OWNER, { tool: 'show.assistant' })).toBe(null);
	});
	it('the Allow everything button: hidden on a credits / pictures question while that row is on, shown when off', () => {
		const choices = [{ value: 'once' }, { value: 'no', cancel: true }];
		expect(trustToastChoice('connector:L1', 'screenshot', choices, () => {}, 'Claude')).toBe(null);
		setTrustSafety('Claude', 'pictures', false);
		expect(trustToastChoice('connector:L1', 'screenshot', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
	});
	it('"Still asked" line on a question a row keeps above the level (and none at Ask)', async () => {
		const q = { owner: OWNER, summary: 'h', prompt: 'Claude wants to undo', choices: [{ label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: () => ({ ok: true }) };
		await askPerson('history', { s: 1 }, q);
		const sub = () => get(toastStore).filter((x) => x && String(x.id).startsWith('person-ask-')).pop()?.sub ?? '';
		expect(sub()).not.toContain('Still asked');
		setTrustLevel('Claude', 'all', 'session');
		await askPerson('history', { s: 2 }, q);
		// owner v10: a removing-work question under Allow everything says so in its own words
		expect(sub()).toBe("H. Allow everything doesn't cover removing work.");
		// a credits / pictures row keeps the general line
		setTrustLevel('Claude', 'bypass', 'session');
		await askPerson('screenshot', { s: 3 }, { ...q, prompt: 'Look at a picture?' });
		expect(sub()).toContain(TRUST_WORDS.safety.stillAsked);
	});
});

describe('the in-app Assistant\'s own level', () => {
	const ASK = { tool: 'files' };
	it('one level for the Assistant (owner self): Ask / Allow everything / Bypass x removing / pictures', () => {
		expect(assistantLevelOf()).toBe('ask');
		expect(levelAnswer('self', { tool: 'show' })).toBe(null);
		setAssistantLevel('all', 'session');
		expect(levelAnswer('self', { tool: 'show' })).toMatchObject({ level: 'all', app: 'assistant' });
		expect(levelAnswer('self', ASK)).toBe(null);
		expect(levelAnswer('self', { tool: 'screenshot' })).toBe(null);
		setAssistantSafety('removing', false);
		expect(levelAnswer('self', ASK)).toMatchObject({ level: 'all' });
		setAssistantLevel('bypass', 'hour');
		setAssistantSafety('removing', true);
		expect(levelAnswer('self', ASK)).toMatchObject({ level: 'bypass' });
		expect(levelAnswer('self', { tool: 'screenshot' })).toBe(null);
		setAssistantSafety('all', false);
		expect(levelAnswer('self', { tool: 'screenshot' })).toMatchObject({ level: 'bypass' });
		// the Assistant has no credits row: a hand-over question is never its own, and never answered for it
		expect(assistantSafetyOf().credits).toBe(true);
		expect(levelAnswer('self', { tool: 'show.assistant' })).toBe(null);
		expect(setAssistantSafety('credits', false)).toBe(false);
	});
	it('the Assistant\'s level is not an outside app\'s, and an outside app\'s is not the Assistant\'s', () => {
		setAssistantLevel('bypass', 'always');
		expect(levelAnswer(OWNER, { tool: 'show' })).toBe(null);
		expect(levelAnswer('connector:x', { tool: 'show', who: 'Assistant' })).toBe(null);
		trustLevelResetForTest(() => now);
		setPerApp(true);
		setTrustLevel('Claude', 'bypass', 'always');
		setTrustLevel('assistant', 'bypass', 'always');
		expect(levelAnswer('self', { tool: 'show' })).toBe(null);
	});
	it('never on an agent page (an invited agent\'s calls are owner self there too)', () => {
		setAssistantLevel('bypass', 'always');
		safeStorage.setItem('agentApi', '1');
		try {
			expect(levelAnswer('self', { tool: 'show' })).toBe(null);
		} finally {
			safeStorage.removeItem('agentApi');
		}
		expect(levelAnswer('self', { tool: 'show' })).toMatchObject({ level: 'bypass' });
	});
	it('never while an outside app\'s call runs (a connector path that lost its owner reads as self)', () => {
		setAssistantLevel('bypass', 'always');
		setTrustConnectorBusy(() => true);
		try {
			expect(levelAnswer('self', { tool: 'show' })).toBe(null);
		} finally {
			setTrustConnectorBusy(() => false);
		}
		expect(levelAnswer('self', { tool: 'show' })).toMatchObject({ level: 'bypass' });
	});
	it('durations: this session is page memory; 1 hour runs out; permanent is stored; corrupt reads Ask', () => {
		setAssistantLevel('all', 'session');
		expect(safeStorage.getItem(TRUST_ASSISTANT_KEY)).toBeNull();
		expect(get(assistantTrust)).toMatchObject({ level: 'all', session: true });
		setAssistantLevel('bypass', 'hour');
		expect(safeStorage.getItem(TRUST_ASSISTANT_KEY)).toBeNull();
		expect(get(assistantTrust)).toMatchObject({ level: 'bypass', until: now + TRUST_HOUR_MS, session: true });
		now += TRUST_HOUR_MS + 1;
		expect(assistantLevelOf()).toBe('ask');
		setAssistantLevel('bypass', 'always');
		expect(assistantLevelOf()).toBe('bypass');
		expect(JSON.parse(safeStorage.getItem(TRUST_ASSISTANT_KEY))).toEqual({ level: 'bypass', until: 0 });
		safeStorage.setItem(TRUST_ASSISTANT_KEY, '{"level":"everything","until":0}');
		expect(assistantLevelOf()).toBe('ask');
		safeStorage.setItem(TRUST_ASSISTANT_KEY, 'not json');
		expect(assistantLevelOf()).toBe('ask');
		expect(setAssistantLevel('root', 'always')).toBe(false);
		expect(setAssistantLevel('bypass', 'forever')).toBe(false);
	});
	it('at the ask point: a real Assistant question is answered by its level; the Still-asked line under Allow everything', async () => {
		const q = { summary: 'u', prompt: 'Undo your last change?', choices: [{ label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: (v) => ({ ok: true, v }) };
		expect((await askPerson('play', { z: 1 }, q)).needsConfirm).toBe(true);
		setAssistantLevel('all', 'session');
		expect(await askPerson('play', { z: 2 }, q)).toMatchObject({ ok: true, v: 'once', allowedBy: 'Allow everything' });
		expect((await askPerson('history', { z: 3 }, q)).needsConfirm).toBe(true);
		const t = get(toastStore).filter((x) => x && String(x.id).startsWith('person-ask-')).pop();
		expect(t.sub).toBe("U. Allow everything doesn't cover removing work.");
		// no Allow everything button on the Assistant's own questions (its level is set in Settings only)
		expect(t.actions.map((a) => a.label)).not.toContain(TRUST_WORDS.everything);
		setAssistantLevel('bypass', 'session');
		expect(await askPerson('history', { z: 4 }, q)).toMatchObject({ v: 'once', allowedBy: 'Bypass' });
	});
});

describe('Permissions: one level for every AI (the default, owner change 19 Dec)', () => {
	beforeEach(() => trustLevelResetForTest(() => now));
	it('default: per-app off; Ask everywhere; corrupt storage reads off + Ask + every row on', () => {
		expect(perAppOn()).toBe(false);
		expect(levelAnswer(OWNER, { tool: 'show' })).toBe(null);
		expect(levelAnswer('self', { tool: 'show' })).toBe(null);
		for (const raw of ['nope', '[1]', '{"perApp":"yes","level":"bypass"}', '{"level":"root","until":0,"off":"all"}']) {
			safeStorage.setItem(TRUST_GLOBAL_KEY, raw);
			expect(perAppOn()).toBe(false);
			expect(globalLevelOf()).toBe('ask');
		}
		expect(readGlobalEntry('{"level":"bypass","until":0,"off":["credits","x"],"perApp":true}', 1)).toEqual({ level: 'bypass', until: 0, off: ['credits'], perApp: true });
	});
	it('the one level answers every AI, the Assistant included; its rows apply to each', () => {
		setGlobalLevel('bypass', 'always');
		expect(levelAnswer(OWNER, { tool: 'show' })).toMatchObject({ level: 'bypass', app: 'Claude' });
		expect(levelAnswer('connector:other', { tool: 'show', who: 'ChatGPT' })).toMatchObject({ level: 'bypass' });
		expect(levelAnswer('self', { tool: 'files' })).toMatchObject({ level: 'bypass', app: 'assistant' });
		expect(levelAnswer(OWNER, { tool: 'screenshot' })).toBe(null);
		expect(levelAnswer(OWNER, { tool: 'show.assistant' })).toBe(null);
		setGlobalSafety('all', false);
		expect(levelAnswer(OWNER, { tool: 'screenshot' })).toMatchObject({ level: 'bypass' });
		expect(levelAnswer(OWNER, { tool: 'show.assistant' })).toMatchObject({ level: 'bypass' });
		expect(levelAnswer('self', { tool: 'screenshot' })).toMatchObject({ level: 'bypass' });
		// the Assistant never has the credits question answered, even with the master on
		expect(levelAnswer('self', { tool: 'show.assistant' })).toBe(null);
		setGlobalSafety('all', true);
		setGlobalLevel('all', 'session');
		expect(levelAnswer('self', { tool: 'history' })).toBe(null);
		expect(stillAskedBySafety('self', { tool: 'history' })).toBe(true);
		setGlobalSafety('removing', false);
		expect(levelAnswer(OWNER, { tool: 'history' })).toMatchObject({ level: 'all' });
	});
	it('per-app entries are kept but answer nothing while the switch is off; on = each AI its own, Ask unless set', () => {
		setPerApp(true);
		setTrustLevel('Claude', 'bypass', 'always');
		setPerApp(false);
		expect(levelAnswer(OWNER, { tool: 'show' })).toBe(null);
		setGlobalLevel('bypass', 'always');
		setPerApp(true);
		expect(levelAnswer(OWNER, { tool: 'files' })).toMatchObject({ level: 'bypass' });
		expect(levelAnswer('self', { tool: 'show' })).toBe(null);
		expect(levelAnswer('connector:other', { tool: 'show', who: 'ChatGPT' })).toBe(null);
		setPerApp(false);
		// the one level again (a permanent Bypass), Claude's own entry kept
		expect(levelAnswer(OWNER, { tool: 'screenshot' })).toBe(null);
		expect(JSON.parse(safeStorage.getItem(TRUST_LEVELS_KEY)).Claude).toEqual({ level: 'bypass', until: 0 });
		expect(JSON.parse(safeStorage.getItem(TRUST_GLOBAL_KEY))).toMatchObject({ level: 'bypass', until: 0 });
	});
	it('Allow everything on a toast sets the one level, this session; the answer toast names no badge', async () => {
		const q = { owner: OWNER, summary: 'p', prompt: 'Claude wants to press', choices: [{ label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: (v) => ({ ok: true, v }) };
		await askPerson('press', { g: 1 }, q);
		expect(answerNewestAsk('Allow everything')).toBe(true);
		expect(get(globalTrust)).toMatchObject({ level: 'all', session: true });
		expect(safeStorage.getItem(TRUST_GLOBAL_KEY)).toBeNull();
		const t = get(toastStore).find((x) => x && x.id === 'ai-trust-answered');
		expect(t.text).toBe('Allowed everything for every AI until you close this tab. It still asks before removing or replacing work.');
		for (const w of [...Object.values(TRUST_WORDS.answered), TRUST_WORDS.ended.hour, TRUST_WORDS.removingAsk]) expect(String(w)).not.toMatch(/badge/i);
		expect(levelAnswer('self', { tool: 'show' })).toMatchObject({ level: 'all' });
	});
	it('1 hour runs out back to Ask; the rows and the switch stay', () => {
		setGlobalSafety('pictures', false);
		setGlobalLevel('bypass', 'hour');
		now += TRUST_HOUR_MS + 1;
		expect(globalLevelOf()).toBe('ask');
		trustLevelResetForTest(() => now);
		setGlobalSafety('pictures', false);
		setPerApp(true);
		setGlobalLevel('bypass', 'hour');
		now += TRUST_HOUR_MS + 1;
		globalLevelOf();
		expect(readGlobalEntry(safeStorage.getItem(TRUST_GLOBAL_KEY), now)).toEqual({ off: ['pictures'], perApp: true });
	});
});

describe('owner mock v7: Change in Settings, Bypass durations', () => {
	const q = (extra = {}) => ({ owner: OWNER, summary: 's', prompt: 'Claude wants to', choices: [{ label: 'Always', value: 'always' }, { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: () => ({ ok: true }), ...extra });
	const told = () => get(toastStore).find((x) => x && x.id === 'ai-trust-answered');
	it('Change in Settings opens Settings with the Safety fold open', async () => {
		await askPerson('play', { k: 'fold' }, q());
		answerNewestAsk('Always');
		expect(get(trustSafetyFold)).toBe(false);
		told().actions[0].action();
		expect(get(trustSafetyFold)).toBe(true);
	});
	it('a Bypass of 1 hour or Until reload is never stored (a reload ends it); 1 hour runs out', () => {
		setGlobalLevel('bypass', 'session');
		expect(readGlobalEntry(safeStorage.getItem(TRUST_GLOBAL_KEY), now).level).toBeUndefined();
		expect(globalLevelOf()).toBe('bypass');
		setGlobalLevel('bypass', 'hour');
		expect(readGlobalEntry(safeStorage.getItem(TRUST_GLOBAL_KEY), now).level).toBeUndefined();
		now += TRUST_HOUR_MS + 1;
		expect(globalLevelOf()).toBe('ask');
		expect(Object.keys(TRUST_WORDS.durations)).toEqual(['hour', 'session', 'always']);
	});
});

describe('owner mock v10: the answer toasts, Bypass ended, spoken', () => {
	const told = () => get(toastStore).find((x) => x && x.id === 'ai-trust-answered');
	const qq = (extra = {}) => ({ owner: OWNER, summary: 'open your panels', prompt: 'Let Claude open your panels?', choices: [{ label: 'Always', value: 'always' }, { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: (v) => ({ ok: true, v }), ...extra });
	const clear = () => toastStore.update((l) => l.filter((x) => !(x && x.id === 'ai-trust-answered')));
	it('Allow once: no toast; Always: "<app> may always <action>." + link; No: names the action, no link', async () => {
		clear();
		await askPerson('press', { a: 1 }, qq());
		answerNewestAsk('This time');
		expect(told()).toBeUndefined();
		await askPerson('press', { a: 2 }, qq());
		answerNewestAsk('Always');
		expect(told().text).toBe('Claude may always open your panels.');
		expect(told().actions.map((a) => a.label)).toEqual([TRUST_WORDS.answered.link]);
		await askPerson('press', { a: 3 }, qq());
		answerNewestAsk('No');
		expect(told().text).toBe('Not allowed: open your panels. Claude was told no.');
		expect(told().actions ?? []).toEqual([]);
	});
	it('Allow everything names its scope: every AI (one level), the app, or this connection (unnamed)', async () => {
		setPerApp(false);
		await askPerson('press', { b: 1 }, qq());
		answerNewestAsk('Allow everything');
		expect(told().text).toBe('Allowed everything for every AI until you close this tab. It still asks before removing or replacing work.');
		trustLevelResetForTest(() => now);
		setPerApp(true);
		await askPerson('press', { b: 2 }, qq({ owner: 'connector:u1' }));
		answerNewestAsk('Allow everything');
		expect(told().text).toBe('Allowed everything for this connection until you close this tab. It still asks before removing or replacing work.');
	});
	it('a 1 hour Bypass that runs out says "Bypass ended" once (with the link); Permanent and Until reload never do', async () => {
		clear();
		setTrustLevel('Claude', 'bypass', 'hour');
		setAssistantLevel('bypass', 'session');
		now += TRUST_HOUR_MS + 1;
		trustLevelTickForTest();
		expect(told().text).toBe(TRUST_WORDS.ended.hour);
		expect(told().actions.map((a) => a.label)).toEqual([TRUST_WORDS.answered.link]);
		expect(assistantLevelOf()).toBe('bypass');
		clear();
		trustLevelTickForTest();
		expect(told()).toBeUndefined();
		setTrustLevel('Claude', 'bypass', 'always');
		now += 10 * TRUST_HOUR_MS;
		trustLevelTickForTest();
		expect(told()).toBeUndefined();
		// COUNTERFACTUAL: the same check sees a global 1 hour Bypass end
		setGlobalLevel('bypass', 'hour');
		now += TRUST_HOUR_MS + 1;
		trustLevelTickForTest();
		expect(told()?.text).toBe(TRUST_WORDS.ended.hour);
	});
	it('a hand-over names its own app (who): its level and credits row apply though the resolver does not know the call', async () => {
		const HO = 'connector:h1';
		const ho = { owner: HO, who: 'Claude', summary: 'give your Assistant a task', prompt: 'Hand over?', choices: [{ label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: (v) => ({ ok: true, v }) };
		setTrustLevel('Claude', 'bypass', 'session', 'h1');
		setTrustLevel('Claude', 'bypass', 'always');
		const r1 = await askPerson('show.assistant', { h: 1 }, ho);
		expect(r1.needsConfirm).toBe(true);
		expect(get(toastStore).filter((x) => x && String(x.id).startsWith('person-ask-')).pop().sub).toContain(TRUST_WORDS.safety.stillAsked);
		setTrustSafety('Claude', 'credits', false);
		expect(await askPerson('show.assistant', { h: 2 }, ho)).toMatchObject({ ok: true, allowedBy: 'Bypass' });
		// COUNTERFACTUAL: without who the resolver knows no app for this owner: asked
		const { who: _w, ...anon } = ho;
		expect((await askPerson('show.assistant', { h: 3 }, anon)).needsConfirm).toBe(true);
	});
	it('hands-free: the answer and ended toasts are read out; voice presses nothing from them', async () => {
		const said = [];
		setSpokenAskHost({ speak: (t) => said.push(t) });
		try {
			await askPerson('press', { c: 1 }, qq());
			answerNewestAsk('No');
			expect(said).toContain('Not allowed: open your panels. Claude was told no.');
			const open = askVisibleDebug().open.length;
			expect(answerBySpeech('yes', Date.now() + 1000)).toBe(false);
			expect(askVisibleDebug().open.length).toBe(open);
			setTrustLevel('Claude', 'bypass', 'hour');
			now += TRUST_HOUR_MS + 1;
			trustLevelTickForTest();
			expect(said).toContain(TRUST_WORDS.ended.hour);
		} finally {
			setSpokenAskHost(null);
		}
		// COUNTERFACTUAL: hands-free off, nothing is spoken
		const before = askVisibleDebug().notes;
		await askPerson('press', { c: 2 }, qq());
		answerNewestAsk('No');
		expect(askVisibleDebug().notes).toBe(before);
	});
});

// ---------------------------------------------------------------- follow-ups to the level (19 Dec)
describe('a level answer lasts as long as the level', () => {
	beforeEach(() => showToolResetForTest());
	const run = (tag) => async () => ({ ran: tag });
	it('Bypass 1 hour answers a panel / read question; when the hour ends the next one is asked again', async () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		expect(await gateShowKind('panel', { f2: 1 }, 'Claude', run('p1'), OWNER)).toMatchObject({ ran: 'p1', allowedBy: 'Bypass' });
		expect(await gateReadKind('read', { f2: 2 }, 'Claude', run('r1'), OWNER)).toMatchObject({ ran: 'r1', allowedBy: 'Bypass' });
		now += TRUST_HOUR_MS + 1;
		trustLevelTickForTest();
		expect((await gateShowKind('panel', { f2: 3 }, 'Claude', run('p2'), OWNER)).needsConfirm).toBe(true);
		expect((await gateReadKind('read', { f2: 4 }, 'Claude', run('r2'), OWNER)).needsConfirm).toBe(true);
	});
	it('lowering the level to Ask: asked again at once', async () => {
		setTrustLevel('Claude', 'all', 'session');
		expect(await gateShowKind('panel', { f2: 5 }, 'Claude', run('p1'), OWNER)).toMatchObject({ allowedBy: 'Allow everything' });
		setTrustLevel('Claude', 'ask', 'session');
		expect((await gateShowKind('panel', { f2: 6 }, 'Claude', run('p2'), OWNER)).needsConfirm).toBe(true);
	});
	it('counterfactual: the person\'s own This time still holds for the page', async () => {
		const q = await gateShowKind('panel', { f2: 7 }, 'Claude', run('p1'), OWNER);
		expect(answerNewestAsk('This time')).toBe(true);
		await gateShowKind('panel', { confirmId: q.confirmId }, 'Claude', run('p1'), OWNER);
		expect(await gateShowKind('panel', { f2: 8 }, 'Claude', run('p2'), OWNER)).toEqual({ ran: 'p2' });
	});
	it('the one level too: Until reload set back to Ask asks again', async () => {
		setPerApp(false);
		setGlobalLevel('bypass', 'session');
		expect(await gateShowKind('panel', { f2: 9 }, 'Claude', run('p1'), OWNER)).toMatchObject({ allowedBy: 'Bypass' });
		setGlobalLevel('ask', 'session');
		expect((await gateShowKind('panel', { f2: 10 }, 'Claude', run('p2'), OWNER)).needsConfirm).toBe(true);
	});
});

describe('a level-answered question tells onAnswer too', () => {
	it('onAnswer hears the level\'s value with the byLevel mark; apply gets the mark', async () => {
		setTrustLevel('Claude', 'all', 'session');
		const heard = [];
		const r = await askPerson('show-tour', { t: 1 }, { owner: OWNER, summary: 'tour', prompt: 'Tour?', choices: [{ label: 'Yes', value: 'tour' }, { label: 'No', value: 'no', cancel: true }], onAnswer: (v, how) => heard.push([v, how]), apply: (v, how) => ({ v, how }) });
		expect(heard).toEqual([['tour', { byLevel: 'all' }]]);
		expect(r).toMatchObject({ v: 'tour', how: { byLevel: 'all' }, allowedBy: 'Allow everything' });
	});
	it('an onAnswer that throws does not stop the answer', async () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		const r = await askPerson('show-tour', { t: 2 }, { owner: OWNER, summary: 'tour', prompt: 'Tour?', choices: [{ label: 'Yes', value: 'tour' }], onAnswer: () => { throw new Error('x'); }, apply: (v) => ({ v }) });
		expect(r).toMatchObject({ v: 'tour', allowedBy: 'Bypass' });
	});
});

describe('the pictures row words', () => {
	it('names my own reference pictures and that they leave the device (owner words)', () => {
		expect(TRUST_WORDS.safety.rows.pictures).toBe('Ask before an AI sees my reference pictures');
		expect(TRUST_WORDS.safety.rowSub.pictures).toBe('They leave this device.');
		expect(TRUST_WORDS.safety.rows.pictures).not.toMatch(/other people/i);
	});
});

describe('one level: an unnamed app reads only a level of this page', () => {
	beforeEach(() => setPerApp(false));
	it('a stored permanent Bypass answers a named app, not an unnamed one', () => {
		setGlobalLevel('bypass', 'always');
		expect(levelAnswer(OWNER, { tool: 'show' })).toMatchObject({ level: 'bypass' });
		expect(levelAnswer('connector:u1', { tool: 'show' })).toBe(null);
		expect(levelAnswer('connector:u2', { tool: 'show', who: 'An AI app' })).toBe(null);
		// and its question offers no Allow everything (that press would end the stored level for every AI)
		expect(trustToastChoice('connector:u1', 'show', [{ value: 'once' }], () => {}, 'An AI app')).toBe(null);
	});
	it('a page level (1 hour, Until reload, Allow everything) answers the unnamed app too', () => {
		for (const [level, d] of [['bypass', 'hour'], ['bypass', 'session'], ['all', 'session']]) {
			setGlobalLevel(level, d);
			expect(levelAnswer('connector:u1', { tool: 'show' })).toMatchObject({ level });
		}
	});
	it('at Ask the unnamed app keeps its Allow everything button (counterfactual)', () => {
		expect(trustToastChoice('connector:u1', 'show', [{ value: 'once' }], () => {}, 'An AI app')?.label).toBe(TRUST_WORDS.everything);
	});
});

describe('no Allow everything on a removing-work question, at Ask too', () => {
	const choices = [{ value: 'yes' }, { value: 'cancel', cancel: true }];
	it('by tool name or the asker\'s mark: no button at Ask; a plain question keeps it', () => {
		for (const t of DESTRUCTIVE_TOOLS) expect(trustToastChoice(OWNER, t, choices, () => {}, 'Claude')).toBe(null);
		expect(trustToastChoice(OWNER, 'delete_objects', choices, () => {}, 'Claude', true)).toBe(null);
		expect(trustToastChoice(OWNER, 'delete_objects', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
	});
	it('the clear-scene card at Ask carries Clear and Cancel only', async () => {
		await askPerson('delete_objects', { f5: 1 }, { owner: OWNER, summary: 'clear the scene', prompt: 'Claude wants to clear the scene.', destructive: true, choices: [{ label: 'Clear', value: 'yes' }, { label: 'Cancel', value: 'cancel', cancel: true }], apply: () => ({ ok: true }) });
		const t = get(toastStore).filter((x) => x && String(x.id).startsWith('person-ask-')).pop();
		expect(t.actions.map((a) => a.label)).toEqual(['Clear', 'Cancel']);
	});
});
