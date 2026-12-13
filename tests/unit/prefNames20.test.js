// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// 2.0 (EDIT-14, names part) — THE ONE NAMES TABLE (prefsCore.PREF_TABLE) is pinned here, every column: the name a call
// says, the storage key (and field) its store uses, the type, the default, the scope and the AI tier. What must stay
// true: a name written here keeps its name (2.3 only adds rows); no storage key moves with a name; every row is this
// device's own; the default in the table is the default the store really has; show {preference} reads the table.
// A changed line here is a public break or a tier move: it needs the owner's word and claude:9's read.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PREF_TABLE, PREFS, PREPARE_PREFS, PREF_GROUPS, findPref, findSetting, prefKey, prefValue, saidValue, prefItem, prefsList, neverSurface } from '../../src/lib/ai/prefsCore.js';
import { PREF_BINDINGS } from '../../src/lib/ai/prefsTool.js';
import { PREPARE_BINDINGS } from '../../src/lib/ai/prepareCard.js';
import { showTool, showToolResetForTest } from '../../src/lib/ai/showTool.js';
import { safeStorage } from '../../src/lib/safeStorage';

// many stores read and write only where a localStorage exists (`typeof localStorage` guards, some read once at import):
// this file gets an empty one BEFORE the stores load, so each store starts as on a device that never chose
vi.hoisted(() => {
	const kept = new Map();
	globalThis.localStorage = {
		getItem: (k) => (kept.has(k) ? kept.get(k) : null),
		setItem: (k, v) => void kept.set(String(k), String(v)),
		removeItem: (k) => void kept.delete(k),
		clear: () => kept.clear(),
		key: (i) => [...kept.keys()][i] ?? null,
		get length() {
			return kept.size;
		}
	};
});

// name | key[.field] | type | default | scope | tier
const PINNED = [
	'quality_preset | quality:preset | enum | auto | device | ask',
	'shift_add_menu | enableShiftAdd | bool | false | device | ask',
	'note_double_click | noteDoubleClickToOpen | bool | false | device | ask',
	'trackpad_gestures | trackpadMode | enum | auto | device | ask',
	'two_finger_pan | trackpadPanEnabled | bool | true | device | ask',
	'reverse_trackpad_pan | trackpadReversePan | bool | false | device | ask',
	'pinch_zoom | trackpadPinchZoom | bool | true | device | ask',
	'pen_only_draws | penOnlyDraws | bool | true | device | ask',
	'gamepad | gamepadPrefs.enabled | bool | true | device | ask',
	'gamepad_swap_sticks | gamepadPrefs.swapSticks | bool | false | device | ask',
	'gamepad_invert_look_y | gamepadPrefs.invertY | bool | false | device | ask',
	'gamepad_deadzone | gamepadPrefs.deadzone | number | 0.15 | device | ask',
	'gamepad_look_sensitivity | gamepadPrefs.lookSensitivity | number | 1 | device | ask',
	'speak_replies | aiSpeak | bool | false | device | ask',
	'thinking_effort | aiProviders.thinking | enum | default | device | ask',
	'reply_details | aiReplyStats | bool | false | device | ask',
	'node_editor_mouse | flow:mouseBindings | enum | classic | device | ask',
	'gizmo_style | gizmoStyle | enum | all_in_one | device | ask',
	'gizmo_size | gizmoSize | enum | medium | device | ask',
	'gizmo_hold | gizmoHold | enum | gizmo_menu | device | ask', // 1.99.1 (owner-approved): Hold on gizmo centre opens
	'vertex_dot_size | vertexHandleScale | number | 1 | device | ask',
	'triangulation_wire | meshEditTriWire | bool | false | device | ask',
	'sidebar_handles | sidebarHandles | enum | auto | device | ask',
	'sidebar_handles_dim | sidebarHandles:dim | bool | true | device | ask',
	'panels_button | panelsButton | enum | auto | device | ask',
	'undock_button | dockUndockMode | enum | active | device | ask',
	'autosave | autosave | bool | true | device | prepare',
	'auto_restore_on_load | autoRestore | bool | false | device | prepare',
	'keep_automatic_checkpoints | checkpoints:auto | bool | true | device | prepare',
	'auto_checkpoints_on_large_scenes | checkpoints:autoLarge | bool | false | device | prepare',
	'automatic_checkpoint_every | checkpoints:every | enum | 10 | device | prepare',
	'keep_versions_per_scene | project:keepVersions | number | 10 | device | prepare',
	'keep_a_recycle_bin | shared:recycleBin | bool | true | device | prepare',
	'keep_deleted_files_after_a_reload | shared:keepRecycleBin | bool | false | device | prepare',
	'deleted_files_log | shared:deletedLog | bool | true | device | prepare'
];
const line = (p) => [p.name, p.key + (p.field ? '.' + p.field : ''), p.type, String(p.default), p.scope, p.tier].join(' | ');
/** a value of the row that is not its default, as a call says it */
const other = (p) => (p.type === 'bool' ? !p.default : p.type === 'number' ? (p.default === p.max ? p.min : p.max) : p.values.find((v) => v !== p.default));
/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (args, by = 'Claude') => showTool(shaped('preference', args), { by });

beforeEach(() => showToolResetForTest());

describe('2.0 names table: the pin', () => {
	it('is exactly these 35 rows, column by column (a changed line is a public break or a tier move)', () => {
		expect(PREF_TABLE.map(line)).toEqual(PINNED);
	});
	it('the ask list and the prepare list are the table\'s two tiers and nothing else', () => {
		expect(PREFS).toEqual(PREF_TABLE.filter((p) => p.tier === 'ask'));
		expect(PREPARE_PREFS).toEqual(PREF_TABLE.filter((p) => p.tier === 'prepare'));
		expect(PREFS.length + PREPARE_PREFS.length).toBe(PREF_TABLE.length);
		expect(Object.keys(PREF_BINDINGS).sort()).toEqual(PREFS.map((p) => p.name).sort());
		expect(Object.keys(PREPARE_BINDINGS).sort()).toEqual(PREPARE_PREFS.map((p) => p.name).sort());
	});
	it('names: unique, lower case with underscores, never a group word, never a refused surface; every row is device scope', () => {
		expect(new Set(PREF_TABLE.map((p) => p.name)).size).toBe(PREF_TABLE.length);
		for (const p of PREF_TABLE) {
			expect(p.name, p.name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
			expect(prefKey(p.name)).toBe(p.name);
			expect(PREF_GROUPS, p.name).not.toContain(p.name);
			expect(p.scope, p.name).toBe('device');
			expect(['ask', 'prepare'], p.name).toContain(p.tier);
			expect(Object.isFrozen(p), p.name).toBe(true);
		}
		for (const p of PREFS) expect(neverSurface(p.name), p.name).toBe('');
	});
	it('the tier in the table is the tier of the Settings map row, under the same name', () => {
		for (const p of PREF_TABLE) {
			const row = findSetting(p.name);
			if (!row) continue; // quality_preset, speak_replies, thinking_effort and others have no row on the 4 Dec map page
			expect(row.name, p.name).toBe(p.name);
			expect(row.tier, p.name).toBe(p.tier);
		}
		expect(PREPARE_PREFS.every((p) => findSetting(p.name)?.tier === 'prepare')).toBe(true);
	});
	it('every default is a value the row takes', () => {
		for (const p of PREF_TABLE) {
			const v = prefValue(p, p.default);
			expect(v.ok, p.name).toBe(true);
			expect(v.said, p.name).toBe(p.default);
			expect(other(p), p.name).not.toBe(p.default);
			expect(prefValue(p, other(p)).ok, p.name).toBe(true);
		}
	});
});

// where each prepare row's store is written (those modules use runes and do not load in vitest: the source line is read)
const PREPARE_SOURCE = {
	autosave: ['autosave.js', 'autosaveEnabled'],
	auto_restore_on_load: ['autosave.js', 'autoRestoreEnabled'],
	keep_automatic_checkpoints: ['checkpoints.js', 'autoCheckpoints'],
	auto_checkpoints_on_large_scenes: ['checkpoints.js', 'autoCheckpointsLarge'],
	automatic_checkpoint_every: ['checkpoints.js', 'autoCheckpointMinutes'],
	keep_versions_per_scene: ['projectManifest.js', 'readKeepVersions'],
	keep_a_recycle_bin: ['sharedLibrary.js', 'recycleBinEnabled'],
	keep_deleted_files_after_a_reload: ['sharedLibrary.js', 'keepRecycleBin'],
	deleted_files_log: ['sharedLibrary.js', 'deletedLogEnabled']
};

describe('2.0 names table: it says what the stores really do', () => {
	it('ask rows: a device that never chose reads the default, and a change lands under the row\'s own storage key', () => {
		{
			for (const p of PREFS) {
				const b = PREF_BINDINGS[p.name];
				expect(saidValue(p, b.read()), p.name + ' default').toBe(p.default);
				if (p.name === 'thinking_effort') continue; // one field of the ACTIVE chat provider: none here (chatWait197 covers the write)
				const before = safeStorage.getItem(p.key);
				const first = b.read();
				const next = prefValue(p, other(p)).value;
				b.write(next);
				const stored = safeStorage.getItem(p.key);
				expect(stored, p.name + ' key ' + p.key).not.toBe(before);
				expect(stored, p.name + ' key ' + p.key).not.toBeNull();
				if (p.field) expect(JSON.parse(stored)[p.field], p.name).toBe(next);
				b.write(first);
				expect(saidValue(p, b.read()), p.name + ' back').toBe(p.default);
			}
		}
	});
	it('prepare rows: the store the card writes is declared on the row\'s own storage key (defaults: e2e connector-pref-names-20)', () => {
		expect(Object.keys(PREPARE_SOURCE).sort()).toEqual(PREPARE_PREFS.map((p) => p.name).sort());
		for (const p of PREPARE_PREFS) {
			const [file, symbol] = PREPARE_SOURCE[p.name];
			const src = readFileSync(new URL('../../src/lib/' + file, import.meta.url), 'utf8');
			const at = src.search(new RegExp('(export const|function) ' + symbol + '\\b'));
			expect(at, p.name + ' ' + symbol).toBeGreaterThan(-1);
			expect(src.slice(at, at + 260), p.name + ' key ' + p.key).toContain("'" + p.key + "'");
		}
	});
});

describe('2.0 names table: show {preference} reads it', () => {
	it('the list is the ask rows by their table names, each with its default; no value before the person\'s answer', async () => {
		const list = await pref({});
		expect(list.items.map((i) => i.name)).toEqual(PREFS.map((p) => p.name));
		for (const i of list.items) expect(i.default, i.name).toBe(findPref(i.name).default);
		expect(list.items.some((i) => 'value' in i)).toBe(false);
		expect(prefItem(findPref('gizmo_style'))).toMatchObject({ name: 'gizmo_style', default: 'all_in_one', values: ['all_in_one', 'touch_puck', 'separate', 'box'] });
		expect(prefsList('quality').items.map((i) => i.name)).toEqual(['quality_preset']);
	});
	it('the 1.x names: a Settings label still names its row; quality is the group now, and a group with a value changes nothing', async () => {
		expect(findPref('swap_sticks')?.name).toBe('gamepad_swap_sticks');
		expect(findPref('invert_look_y')?.name).toBe('gamepad_invert_look_y');
		expect(findPref('stick_deadzone')?.name).toBe('gamepad_deadzone');
		expect(findPref('look_sensitivity')?.name).toBe('gamepad_look_sensitivity');
		const group = await pref({ name: 'quality', value: 'low' });
		expect(group.error).toMatch(/is a group of preferences, not one row: nothing changed/);
		expect(group.needsConfirm).toBeUndefined();
		expect(PREF_BINDINGS.quality_preset.read()).toBe('auto');
		const gone = await pref({ name: 'gizmo_style', value: 'auto' });
		expect(gone.error).toMatch(/all_in_one, touch_puck, separate, box/);
		expect(gone.needsConfirm).toBeUndefined();
	});
});
