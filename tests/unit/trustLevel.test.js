// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// ai-trust-toast: a trust level per connected AI app (Ask / Allow everything / Bypass, this session / 1 hour / permanent).
// What must stay true: Allow everything answers every own-tab question except the destructive ones; Bypass answers those
// too; screenshot (other people's pictures) and the Assistant hand-over ask at every level; a stored level runs out back to
// Ask; anything unreadable is Ask; a settings file never carries a level in; only the toast and Settings set one; the
// toast's "Allow everything" sets this session with no second question and answers the open question.
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { get } from 'svelte/store';
import { decide, onceValue, readLevels, untilFor, TRUST_LEVELS_KEY, TRUST_HOUR_MS, DESTRUCTIVE_TOOLS, ALWAYS_ASK_TOOLS, TRUST_WORDS } from '../../src/lib/ai/trustLevelCore.js';
import { setTrustLevel, trustLevelOf, trustLevels, levelAnswer, setTrustAppResolver, trustLevelResetForTest, setTrustBadgeShown, trustBadgeShown } from '../../src/lib/ai/trustLevel.js';
import { askPerson, answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { trustToastChoice } from '../../src/lib/ai/trustToast.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { buildSettingsFile, validateSettingsFile, applyImport, isNeverExport, SECTIONS } from '../../src/lib/settings/settingsFile.js';
import { toastStore } from '../../src/stores/appStore';

const OWNER = 'connector:c1';
let now = 1_000_000;
beforeEach(() => {
	now = 1_000_000;
	trustLevelResetForTest(() => now);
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
	it('1 hour runs out back to Ask; permanent stays; this session is page memory', () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		expect(trustLevelOf('Claude')).toBe('bypass');
		now += TRUST_HOUR_MS - 1;
		expect(trustLevelOf('Claude')).toBe('bypass');
		now += 2;
		expect(trustLevelOf('Claude')).toBe('ask');
		setTrustLevel('Claude', 'all', 'always');
		now += 1e12;
		expect(trustLevelOf('Claude')).toBe('all');
		expect(JSON.parse(safeStorage.getItem(TRUST_LEVELS_KEY)).Claude).toEqual({ level: 'all', until: 0 });
		setTrustLevel('ChatGPT', 'all', 'session');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).not.toContain('ChatGPT');
		expect(get(trustLevels).find((r) => r.app === 'ChatGPT')).toMatchObject({ level: 'all', session: true });
	});
	it('a stored row that is bad, unknown or past its time reads as Ask', () => {
		const raw = JSON.stringify({ A: { level: 'bypass', until: 5 }, B: { level: 'root', until: 0 }, C: { level: 'all', until: 'x' }, D: { level: 'all', until: -2 }, E: { level: 'all', until: 0 } });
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
	it('only the toast helper and the Settings card import the setter (no tool, wire or connector path)', () => {
		const root = path.resolve(__dirname, '../../src');
		const hits = [];
		const walk = (d) => {
			for (const e of fs.readdirSync(d, { withFileTypes: true })) {
				const p = path.join(d, e.name);
				if (e.isDirectory()) walk(p);
				else if (/\.(js|svelte|ts)$/.test(e.name) && /\bsetTrustLevel\b|\ballowEverythingFromToast\b/.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
			}
		};
		walk(root);
		expect(hits.sort()).toEqual(['components/menu/settings/AiTrustLevels.svelte', 'lib/ai/trustLevel.js', 'lib/ai/trustToast.js']);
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
	it('Allow everything on the toast: this session at once, the question answered once, a suggestion toast', async () => {
		const r = await askPerson('press', {}, q('press'));
		expect(answerNewestAsk('Allow everything')).toBe(true);
		expect(trustLevelOf('Claude')).toBe('all');
		expect(safeStorage.getItem(TRUST_LEVELS_KEY)).toBeNull();
		const done = await askPerson('press', { confirmId: r.confirmId }, q('press'));
		expect(done).toMatchObject({ ok: true, v: 'once' });
		expect(get(toastStore).some((x) => x && x.id === 'ai-trust-suggest' && /Bypass/.test(x.text))).toBe(true);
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
	it('a level never answers another app, the in-app assistant, or a card question of its own', async () => {
		setTrustLevel('Claude', 'bypass', 'always');
		expect((await askPerson('play', { b: 1 }, q('play', { owner: 'connector:other' }))).needsConfirm).toBe(true);
		expect((await askPerson('play', { b: 2 }, q('play', { owner: undefined }))).needsConfirm).toBe(true);
		const present = () => () => {};
		expect((await askPerson('show', { b: 3 }, q('show', { present }))).needsConfirm).toBe(true);
		expect(levelAnswer('assistant', { tool: 'show' })).toBe(null);
	});
	it('expiry: after its hour the next question is put again', async () => {
		setTrustLevel('Claude', 'bypass', 'hour');
		expect((await askPerson('play', { c: 1 }, q('play'))).allowedBy).toBe('Bypass');
		now += TRUST_HOUR_MS + 1;
		expect((await askPerson('play', { c: 2 }, q('play'))).needsConfirm).toBe(true);
	});
});

describe('the Allow everything button', () => {
	beforeEach(() => trustLevelResetForTest());
	it('is offered while the app asks, and not once it holds a level (counterfactual: Ask offers it)', () => {
		const choices = [{ value: 'once' }, { value: 'no', cancel: true }];
		expect(trustToastChoice('connector:L1', 'show', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
		setTrustLevel('Claude', 'all', 'session');
		expect(trustToastChoice('connector:L1', 'history', choices, () => {}, 'Claude')).toBe(null);
		setTrustLevel('Claude', 'ask', 'session');
		expect(trustToastChoice('connector:L1', 'history', choices, () => {}, 'Claude')?.label).toBe(TRUST_WORDS.everything);
	});
});
