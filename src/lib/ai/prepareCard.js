// Roadmap 114 (lane 114-settings-map, row 4) — PREPARE: THE AGENT FILLS A SETTINGS CHANGE, THE PERSON PRESSES APPLY.
// The live half of prefsCore's prepare table (PREPARE_PREFS, PREPARE_WORDS): each fillable row is bound here to its
// own store, by hand. Rides showTool's lazy chunk through prefsTool; the stores' modules (autosave, checkpoints,
// projectManifest, sharedLibrary: scene code) are loaded only when a prepare row is used, by dynamic import, so the
// show chunk does not grow and no build file is added.
//
//   show {action: "preference", preference: {name, value}}        a prepare row: a card on the person's screen, master Q2's words;
//                                                    the agent hears "waiting for the person" and a confirmId
//   show {action: "preference", preference: {name}, confirmId}    the answer: pending / applied / not now / expired (+ wait <= 60 s)
//
// ONLY the person's press on Apply writes the value (the card is data-tree-skip: no ui_tree node, no agent press).
// One card at a time on a device; it stays until a press or PREPARE_TTL_MS (10 min). Off (the default): the flag
// `ai-prepare-card` is absent and a prepare row answers "prepare is not on yet".

import { get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { preparedCard } from '../../stores/appStore.js';
import { notePrepared } from './personAsk.js';
import { whileAsking } from '../askWait.js';
import { ownerOf } from '../agent/confirmCore.js';
import { PREPARE_FLAG_KEY, PREPARE_TTL_MS, PREPARE_WORDS, prepareText, findPreparePref, prefValue, saidValue } from './prefsCore.js';

/** is the card on on this device */
export function prepareOn() {
	try {
		return safeStorage.getItem(PREPARE_FLAG_KEY) === 'on';
	} catch {
		return false;
	}
}
/** dev / tests: the flag on or off @param {boolean} on */
export function setPrepareFlag(on) {
	try {
		if (on) safeStorage.setItem(PREPARE_FLAG_KEY, 'on');
		else safeStorage.removeItem(PREPARE_FLAG_KEY);
	} catch {}
}

/** @typedef {{load: () => Promise<import('svelte/store').Writable<any>>}} Binding */
/** @param {() => Promise<any>} mod @param {string} name @returns {Binding} */
const ofStore = (mod, name) => ({ load: () => mod().then((m) => m[name]) });
const autosave = () => import('../autosave');
const checkpoints = () => import('../checkpoints');
const manifest = () => import('../projectManifest');
const library = () => import('../sharedLibrary');

/** every fillable prepare row's own store (a unit test keeps these names equal to PREPARE_PREFS) @type {Record<string, Binding>} */
export const PREPARE_BINDINGS = {
	autosave: ofStore(autosave, 'autosaveEnabled'),
	auto_restore_on_load: ofStore(autosave, 'autoRestoreEnabled'),
	keep_automatic_checkpoints: ofStore(checkpoints, 'autoCheckpoints'),
	auto_checkpoints_on_large_scenes: ofStore(checkpoints, 'autoCheckpointsLarge'),
	automatic_checkpoint_every: ofStore(checkpoints, 'autoCheckpointMinutes'),
	keep_versions_per_scene: ofStore(manifest, 'keepVersionsSetting'),
	keep_a_recycle_bin: ofStore(library, 'recycleBinEnabled'),
	keep_deleted_files_after_a_reload: ofStore(library, 'keepRecycleBin'),
	deleted_files_log: ofStore(library, 'deletedLogEnabled')
};

/**
 * @typedef {{id: string, owner: string, name: string, label: string, value: any, said: any, was: any,
 *   status: 'pending' | 'applied' | 'not_now' | 'expired' | 'failed', at: number, waiters: (() => void)[], timer: any}} Prepared
 */
/** @type {Map<string, Prepared>} */
const cards = new Map();
let seq = 0;
const debug = { prepared: 0, applied: 0, notNow: 0, expired: 0 };

/** @param {Prepared} p @param {Prepared['status']} status */
function close(p, status) {
	if (p.status !== 'pending') return;
	p.status = status;
	clearTimeout(p.timer);
	preparedCard.update((c) => (c && c.id === p.id ? null : c));
	for (const wake of p.waiters.splice(0)) wake();
}

/** the open card, if any */
const openCard = () => [...cards.values()].find((p) => p.status === 'pending' && Date.now() - p.at <= PREPARE_TTL_MS) ?? null;

/** @param {Prepared} p */
function answer(p) {
	const where = findPreparePref(p.name)?.where ?? 'Settings';
	if (p.status === 'pending') return { prepared: true, status: 'pending', waitingFor: 'the person', confirmId: p.id, note: PREPARE_WORDS.waiting + ': they press ' + PREPARE_WORDS.apply + ' or ' + PREPARE_WORDS.notNow + ' on their own screen (the card stays 10 minutes). Nothing has changed yet. Read their answer: show {"action": "preference", "preference": {"name": "' + p.name + '"}, "confirmId": "' + p.id + '", "wait": 30}' };
	if (p.status === 'applied') return { preference: p.name, value: p.said, was: p.was, where, applied: true, answer: PREPARE_WORDS.apply, note: 'The person pressed ' + PREPARE_WORDS.apply + ': only this device changed.' };
	if (p.status === 'not_now') return { cancelled: true, status: 'cancelled', answer: PREPARE_WORDS.notNow, note: 'The person chose "' + PREPARE_WORDS.notNow + '": nothing changed.' };
	if (p.status === 'failed') return { error: p.label + ' did not take the value: nothing changed', preference: p.name };
	return { error: 'nobody pressed in 10 minutes: nothing changed. The card is gone; prepare it again only if the person asks.', status: 'expired', expired: true };
}

/**
 * A prepare row's call. Returns null when this is not a fillable prepare row (prefsTool answers it).
 * @param {any} a the call's arguments @param {import('./prefsCore.js').SettingRow} setting
 * @param {{by: string, owner?: string, fail: (msg: string, extra?: any) => any, line: (t: string) => void, push: (label: string, undo: () => string) => void}} ctx
 */
export async function prepareAction(a, setting, ctx) {
	const owner = ownerOf(ctx.owner);
	const confirmId = a?.confirmId === undefined || a?.confirmId === null ? '' : String(a.confirmId);
	if (confirmId) {
		const p = cards.get(confirmId);
		if (!p || p.owner !== owner || p.name !== setting.name) return ctx.fail('no prepared change "' + confirmId.slice(0, 40) + '" is open for ' + setting.label + ': nothing changed.');
		const wait = Math.max(0, Math.min(60, Number(a.wait) || 0));
		if (p.status === 'pending' && wait > 0) await whileAsking(() => new Promise((resolve) => { const t = setTimeout(resolve, wait * 1000); p.waiters.push(() => { clearTimeout(t); resolve(undefined); }); }), owner);
		if (p.status === 'pending' && Date.now() - p.at > PREPARE_TTL_MS) close(p, 'expired');
		return answer(p);
	}
	const row = findPreparePref(setting.name);
	const binding = row && PREPARE_BINDINGS[row.name];
	if (!row || !binding) return ctx.fail('"' + setting.label + '" is a prepare row, but an app cannot prepare it yet: the person changes it in Settings > ' + setting.section + '; nothing changed.', { refused: true, tier: 'prepare' });
	const store = await binding.load().catch(() => null);
	if (!store) return ctx.fail('"' + setting.label + '" could not be read on this device: nothing changed.');
	const now = get(store);
	if (a.value === undefined) return { preference: { name: row.name, label: row.label, tier: 'prepare', value: saidValue(row, now) }, where: row.where, note: 'Prepare a change: show {"action": "preference", "preference": {"name": "' + row.name + '", "value": <value>}}; the person presses ' + PREPARE_WORDS.apply + '.' };
	const parsed = prefValue(row, typeof a.value === 'number' && row.type === 'enum' ? String(a.value) : a.value);
	if (!parsed.ok) return ctx.fail(row.name + ' ' + parsed.error);
	if (row.type === 'number' && !Number.isInteger(parsed.value)) return ctx.fail(row.name + ' value: a whole number from ' + row.min + ' to ' + row.max);
	if (parsed.value === now) return { unchanged: true, preference: row.name, value: parsed.said, where: row.where };
	// one card at a time across kinds: another kind's open card (My nodes) is never replaced in place
	const held = get(preparedCard);
	if (held && !cards.has(held.id)) return ctx.fail('another card is already waiting for the person: one at a time. Ask again after they answer it.', { busy: true, waitingFor: 'the person' });
	const open = openCard();
	if (open) {
		if (open.owner === owner && open.name === row.name && open.value === parsed.value) return { ...answer(open), reused: true };
		return ctx.fail('a prepared change is already waiting for the person (' + open.label + '): one card at a time. Read it: show {"action": "preference", "preference": {"name": "' + open.name + '"}, "confirmId": "' + open.id + '"}', { busy: true, waitingFor: 'the person' });
	}
	/** @type {Prepared} */
	const p = { id: 'prep-' + (++seq).toString(36) + '-' + Math.random().toString(36).slice(2, 8), owner, name: row.name, label: row.label, value: parsed.value, said: parsed.said, was: saidValue(row, now), status: 'pending', at: Date.now(), waiters: [], timer: 0 };
	cards.set(p.id, p);
	notePrepared(p.id, owner);
	for (const [id, old] of cards) if (old.status !== 'pending' && Date.now() - old.at > PREPARE_TTL_MS * 2) cards.delete(id);
	debug.prepared++;
	p.timer = setTimeout(() => { if (p.status === 'pending') { debug.expired++; close(p, 'expired'); } }, PREPARE_TTL_MS);
	/** the person's press: the ONLY place the value is written @param {boolean} apply */
	const press = (apply) => {
		if (p.status !== 'pending') return;
		if (!apply) {
			debug.notNow++;
			return close(p, 'not_now');
		}
		const before = get(store);
		store.set(p.value);
		if (get(store) !== p.value) return close(p, 'failed');
		debug.applied++;
		ctx.push('set ' + row.label + ' to ' + String(p.said), () => {
			store.set(before);
			return 'put ' + row.label + ' back to ' + String(p.was);
		});
		ctx.line('you applied ' + ctx.by + '\'s change: ' + row.label + ' to ' + String(p.said) + ' on this device');
		close(p, 'applied');
	};
	preparedCard.set({ id: p.id, text: prepareText(ctx.by, row.label, p.was, p.said), apply: PREPARE_WORDS.apply, notNow: PREPARE_WORDS.notNow, press });
	return answer(p);
}

/** the suites' view */
export const prepareDebug = () => ({ ...debug, open: openCard()?.name ?? null });
/** tests: forget every card */
export function prepareResetForTest() {
	for (const p of cards.values()) clearTimeout(p.timer);
	cards.clear();
	preparedCard.set(null);
}
