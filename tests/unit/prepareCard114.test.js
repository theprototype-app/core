// Roadmap 114 (lane 114-settings-map, row 4): PREPARE rows. The agent fills the change, a card on the person's screen
// says master Q2's words, ONLY the person's press on Apply writes it. Behind the flag ai-prepare-card (off by default).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { SETTINGS_MAP, PREPARE_PREFS, PREPARE_WORDS, PREPARE_TTL_MS, findSetting } from '../../src/lib/ai/prefsCore.js';
import { PREPARE_BINDINGS, setPrepareFlag, prepareResetForTest, prepareDebug } from '../../src/lib/ai/prepareCard.js';
import { showTool, showToolResetForTest } from '../../src/lib/ai/showTool.js';
import { preparedCard } from '../../src/stores/appStore.js';
import { foreignConfirm } from '../../src/lib/ai/personAsk.js';

// the stores' own modules are scene code (runes): the test keeps their stores only
vi.mock('../../src/lib/autosave', async () => {
	const { writable } = await import('svelte/store');
	return { autosaveEnabled: writable(true), autoRestoreEnabled: writable(false) };
});
vi.mock('../../src/lib/checkpoints', async () => {
	const { writable } = await import('svelte/store');
	return { autoCheckpoints: writable(true), autoCheckpointsLarge: writable(false), autoCheckpointMinutes: writable(10) };
});
vi.mock('../../src/lib/projectManifest', async () => ({ keepVersionsSetting: (await import('svelte/store')).writable(20) }));
vi.mock('../../src/lib/sharedLibrary', async () => {
	const { writable } = await import('svelte/store');
	return { recycleBinEnabled: writable(true), keepRecycleBin: writable(false), deletedLogEnabled: writable(true) };
});
import { autosaveEnabled } from '../../src/lib/autosave';
import { autoCheckpointMinutes } from '../../src/lib/checkpoints';

/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (/** @type {any} */ args) => showTool(shaped('preference', args), { by: 'Claude' });
const card = () => /** @type {any} */ (get(preparedCard));

beforeEach(() => {
	showToolResetForTest();
	prepareResetForTest();
	setPrepareFlag(false);
	autosaveEnabled.set(true);
	autoCheckpointMinutes.set(10);
});
afterEach(() => {
	vi.useRealTimers();
	setPrepareFlag(false);
});

describe('114 row 4: the table', () => {
	it('master Q2 words, verbatim, in one table; the card stays 10 minutes', () => {
		expect(PREPARE_WORDS).toEqual({ prompt: '<agent name> prepared a change: <row> from <old> to <new>. Apply it?', apply: 'Apply', notNow: 'Not now', waiting: 'waiting for the person' });
		expect(PREPARE_TTL_MS).toBe(600000);
	});
	it('every fillable row is a prepare row of the map and has its own binding (and nothing else is bound)', () => {
		for (const p of PREPARE_PREFS) expect(findSetting(p.name)?.tier, p.name).toBe('prepare');
		expect(Object.keys(PREPARE_BINDINGS).sort()).toEqual(PREPARE_PREFS.map((p) => p.name).sort());
		expect(SETTINGS_MAP.filter((r) => r.tier === 'prepare').length).toBe(21);
	});
});

describe('114 row 4: flag off (the default)', () => {
	it('a prepare row answers "prepare is not on yet" and no card shows', async () => {
		const r = await pref({ name: 'autosave', value: false });
		expect(r.error).toMatch(/prepare is not on yet/);
		expect(card()).toBeNull();
		expect(get(autosaveEnabled)).toBe(true);
	});
});

describe('114 row 4: flag on', () => {
	beforeEach(() => setPrepareFlag(true));
	it('the card says Q2; the agent is told "waiting for the person"; nothing changes before the press', async () => {
		const r = await pref({ name: 'autosave', value: false });
		expect(r.status).toBe('pending');
		expect(r.waitingFor).toBe('the person');
		expect(r.note).toMatch(/^waiting for the person/);
		expect(card().text).toBe('Claude prepared a change: Autosave from on to off. Apply it?');
		expect([card().apply, card().notNow]).toEqual(['Apply', 'Not now']);
		expect(get(autosaveEnabled)).toBe(true);
		const again = await pref({ name: 'autosave', confirmId: r.confirmId });
		expect(again.status).toBe('pending');
		expect(get(autosaveEnabled)).toBe(true);
	});
	it('Apply is the person\'s press only: the press writes it, the agent then reads applied', async () => {
		const r = await pref({ name: 'automatic_checkpoint_every', value: 30 });
		expect(card().text).toBe('Claude prepared a change: Automatic checkpoint every from 10 to 30. Apply it?');
		card().press(true);
		expect(get(autoCheckpointMinutes)).toBe(30);
		expect(card()).toBeNull();
		const done = await pref({ name: 'automatic_checkpoint_every', confirmId: r.confirmId });
		expect(done.applied).toBe(true);
		expect(done.value).toBe('30');
		expect(prepareDebug().applied).toBe(1);
	});
	it('Not now changes nothing', async () => {
		const r = await pref({ name: 'autosave', value: false });
		card().press(false);
		expect(get(autosaveEnabled)).toBe(true);
		expect((await pref({ name: 'autosave', confirmId: r.confirmId })).cancelled).toBe(true);
	});
	it('a waiting read wakes on the press', async () => {
		const r = await pref({ name: 'autosave', value: false });
		const read = pref({ name: 'autosave', confirmId: r.confirmId, wait: 30 });
		setTimeout(() => card().press(true), 20);
		expect((await read).applied).toBe(true);
		expect(get(autosaveEnabled)).toBe(false);
	});
	it('no press in 10 minutes: the card goes, nothing changed', async () => {
		vi.useFakeTimers();
		const r = await pref({ name: 'autosave', value: false });
		vi.advanceTimersByTime(PREPARE_TTL_MS + 10);
		expect(card()).toBeNull();
		expect((await pref({ name: 'autosave', confirmId: r.confirmId })).expired).toBe(true);
		expect(get(autosaveEnabled)).toBe(true);
	});
	it('one card at a time; the same call gets its own card back', async () => {
		const r = await pref({ name: 'autosave', value: false });
		expect((await pref({ name: 'autosave', value: false })).reused).toBe(true);
		const other = await pref({ name: 'keep_a_recycle_bin', value: false });
		expect(other.error).toMatch(/already waiting for the person/);
		expect(card().id).toBe(r.confirmId);
	});
	it('a connector call reads its own card; another app\'s call with that id is refused where calls come in', async () => {
		const r = await showTool({ action: 'preference', preference: { name: 'autosave', value: false } }, { by: 'Claude', owner: 'conn-a' });
		expect(r.waitingFor).toBe('the person');
		const read = { action: 'preference', preference: { name: 'autosave' }, confirmId: r.confirmId };
		expect(await foreignConfirm('show', read, { owner: 'conn-a', by: 'Claude' })).toBeNull();
		expect((await foreignConfirm('show', read, { owner: 'conn-b', by: 'ChatGPT' }))?.error).toMatch(/no question/);
		expect((await showTool(read, { by: 'ChatGPT', owner: 'conn-b' })).error).toMatch(/no prepared change/);
		expect((await showTool(read, { by: 'Claude', owner: 'conn-a' })).status).toBe('pending');
	});
	it('a made-up confirmId changes nothing; a prepare row with no binding says so', async () => {
		expect((await pref({ name: 'autosave', confirmId: 'prep-zzz' })).error).toMatch(/no prepared change/);
		const r = await pref({ name: 'session_size', value: 4 });
		expect(r.error).toMatch(/an app cannot prepare it yet/);
		expect(card()).toBeNull();
	});
	it('a bad value is refused before any card', async () => {
		expect((await pref({ name: 'automatic_checkpoint_every', value: 7 })).error).toMatch(/5, 10, 30, 60/);
		expect((await pref({ name: 'keep_versions_per_scene', value: 2.5 })).error).toMatch(/whole number/);
		expect(card()).toBeNull();
	});
});
