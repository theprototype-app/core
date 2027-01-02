// Roadmap 110 (lane 110-settings-ask) — `show {action: "preference"}`: THIS DEVICE'S OWN PREFERENCES, changed for the
// person in THEIR tab. The live half of prefsCore.js (the allow-list): each row is bound here to its own store, by
// hand, so no call can reach a store that is not written in this file. Rides showTool's lazy chunk (showTool.js
// imports it statically: no new build file). The question is asked in ONE place, showTool.gatePrefsKind, handed in
// as `ctx.gate`.
//
//   show {action: "preference"}                        the list: {count, summary, items, more}; name = a group filters
//   show {action: "preference", preference: {name}}                  one row (its value once the person has allowed changes)
//   show {action: "preference", preference: {name, value}}           change it: asked once per app, then a line with Undo each time
//
// Never the Settings dialog (it stays unopened and unread), never another person's device, never a row that is not in
// PREFS: privacy, safety, consent, sign-in, account, AI keys, connection, sharing and payment are refused by name.

import { get } from 'svelte/store';
import { enableShiftAdd, noteDoubleClickToOpen } from '../../stores/appStore';
import { trackpadMode, panEnabled, reversePan, pinchZoomEnabled } from '../trackpadNav';
import { penOnlyDraws } from '../penInput';
import { gamepadPrefs, setGamepadPrefs } from '../gamepadPrefs';
import { flowMouseBindings } from '../flowPrefs';
import { gizmoStyle, gizmoSize, gizmoHoldOpens } from '../gizmo/gizmoPrefs';
import { sidebarHandlesMode, sidebarHandlesDim } from '../sidebarHandles';
import { panelsButtonMode } from '../panelsButton';
import { undockButtonMode } from '../bottomDock';
import { qualityPreset } from '../qualityGovernor';
import { replyStats } from './aiState.js'; // 197-chat-wait: the details-line switch
import { activeThinking, setActiveThinking } from './providers.js'; // 197-chat-wait: ONE field of the active chat provider
import { speakReplies } from './aiState.js'; // fw-voice-replies: the switch only (a boot leaf: no speech code, no engine config)
import { vertexHandleScale } from '../meshEdit';
import { meshEditTriWire } from '../faceEditState';
import { PREFS, findPref, prefGroup, prefKey, neverSurface, prefValue, saidValue, prefItem, prefsList, prefChanged, PREFS_NEVER_NOTE, findSetting, settingSections, sectionRows, closestSettings } from './prefsCore.js';
import { prepareOn, prepareAction } from './prepareCard.js';

/** @param {import('svelte/store').Writable<any>} store */
const ofStore = (store) => ({ read: () => get(store), write: (/** @type {any} */ v) => store.set(v) });
/** @param {'enabled' | 'swapSticks' | 'invertY' | 'deadzone' | 'lookSensitivity'} key */
const ofGamepad = (key) => ({ read: () => /** @type {any} */ (get(gamepadPrefs))[key], write: (/** @type {any} */ v) => setGamepadPrefs({ [key]: v }) });

/** every row's own store (a unit test keeps these names equal to PREFS) @type {Record<string, {read: () => any, write: (v: any) => void}>} */
export const PREF_BINDINGS = {
	quality_preset: ofStore(qualityPreset),
	shift_add_menu: ofStore(enableShiftAdd),
	note_double_click: ofStore(noteDoubleClickToOpen),
	trackpad_gestures: ofStore(trackpadMode),
	two_finger_pan: ofStore(panEnabled),
	reverse_trackpad_pan: ofStore(reversePan),
	pinch_zoom: ofStore(pinchZoomEnabled),
	pen_only_draws: ofStore(penOnlyDraws),
	gamepad: ofGamepad('enabled'),
	gamepad_swap_sticks: ofGamepad('swapSticks'),
	gamepad_invert_look_y: ofGamepad('invertY'),
	gamepad_deadzone: ofGamepad('deadzone'),
	gamepad_look_sensitivity: ofGamepad('lookSensitivity'),
	speak_replies: ofStore(/** @type {any} */ (speakReplies)),
	thinking_effort: { read: () => activeThinking(), write: (v) => setActiveThinking(v) },
	reply_details: ofStore(/** @type {any} */ (replyStats)),
	node_editor_mouse: ofStore(flowMouseBindings),
	gizmo_style: ofStore(gizmoStyle),
	gizmo_size: ofStore(gizmoSize),
	gizmo_hold: ofStore(gizmoHoldOpens),
	vertex_dot_size: ofStore(vertexHandleScale),
	triangulation_wire: ofStore(meshEditTriWire),
	sidebar_handles: ofStore(sidebarHandlesMode),
	sidebar_handles_dim: ofStore(sidebarHandlesDim),
	panels_button: ofStore(panelsButtonMode),
	undock_button: ofStore(undockButtonMode)
};

/** the stored value of one row now @param {import('./prefsCore.js').Pref} row */
const readRow = (row) => PREF_BINDINGS[row.name].read();
const same = (/** @type {any} */ a, /** @type {any} */ b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.005 : a === b);

/**
 * @typedef {object} PrefsCtx what showTool hands over (its own helpers: this file imports nothing of show's)
 * @property {string} by who asks, as the person's lines name it
 * @property {string} [owner] the call's own identity (its question's owner)
 * @property {(msg: string, extra?: any) => any} fail
 * @property {(text: string) => void} line the line the person sees, with Back
 * @property {(label: string, undo: () => string) => void} push show's Back stack
 * @property {() => string | null} busy why the person's hands are busy, or null
 * @property {boolean} mayRead this app holds the person's answer for preferences (values are shown only then)
 * @property {(tool: string, args: any, by: string, run: () => Promise<any>, owner?: string, what?: string, row?: string) => Promise<any>} gate the ONE question
 *   (114: `row` lets "allow everything" cover an ask-once row by its name)
 * @property {string} [listMore] a sentence the list's note ends with (114: names the one question while its flag is on)
 */

/** @param {any} a the call's arguments @param {PrefsCtx} ctx @returns {Promise<any>} */
export async function preferenceAction(a, ctx) {
	const asked = String(a?.name ?? '').trim();
	const confirming = a?.confirmId !== undefined && a?.confirmId !== null && a?.confirmId !== '';
	// a confirm re-call reads its own question's answer: the stored change runs (at most once), whatever else the call carries
	// 114 row (4): a prepared change's answer is read from its card (the person's press), never through the question
	if (confirming && String(a.confirmId).startsWith('prep-')) {
		const prepared = findSetting(asked);
		if (prepared?.tier === 'prepare' && prepareOn()) return prepareAction(a, prepared, ctx);
		return ctx.fail('no prepared change "' + String(a.confirmId).slice(0, 40) + '" is open: nothing changed.');
	}
	if (confirming) return ctx.gate('show', a, ctx.by, async () => ({}), ctx.owner);
	const group = prefGroup(asked);
	// 2.0: a group name with a value changes nothing (fail closed, as a page name does: never a silent read in place of a write)
	if (group && a.value !== undefined) return ctx.fail('"' + asked.slice(0, 60) + '" is a group of preferences, not one row: nothing changed. Read it without a value for its rows, then name one row.', { refused: true, group });
	// the list reads: no question, no pacing. Values only once the person has allowed this app to change them
	if (!asked || group) return { ...prefsList(group, ctx.mayRead ? readRow : undefined), note: 'Change one: show {"action": "preference", "preference": {"name": "<name>", "value": <value>}}. The person is asked once. A Settings page name (' + settingSections().join(', ') + ') lists its rows with their tier.' + (ctx.listMore ?? '') };
	// 114: a Settings page lists every row on it with its tier (a read: no question)
	const page = sectionRows(prefKey(asked));
	// 193-int: a page name with a value changes nothing (fail closed; never a silent read in place of a write)
	if (page.length && a.value !== undefined) return ctx.fail('"' + asked.slice(0, 60) + '" is a Settings page, not one row: nothing changed. Read it without a value for its rows and their tiers, then name one row.', { refused: true, page: true });
	if (page.length) return { count: page.length, items: page.map((r) => ({ name: r.name, label: r.label, tier: r.tier })), more: 0 };
	const row = findPref(asked);
	if (!row) {
		const where = (/** @type {import('./prefsCore.js').SettingRow} */ s) => 'Settings > ' + s.section;
		const setting = findSetting(asked);
		if (setting?.tier === 'never') return ctx.fail('"' + setting.label + '" is never changed by an app, not even with a question: ' + setting.reason + '. The person changes it themselves in ' + where(setting) + '.', { refused: true, never: true, tier: 'never', surface: setting.reason });
		// 114 row (4), flag ai-prepare-card: the agent fills it, a card asks the person, only their Apply writes it
		if (setting?.tier === 'prepare' && prepareOn()) return prepareAction(a, setting, ctx);
		if (setting?.tier === 'prepare') return ctx.fail('"' + setting.label + '": prepare is not on yet: the person changes this in Settings (' + where(setting) + '); nothing changed.', { refused: true, tier: 'prepare', where: where(setting) });
		if (setting?.tier === 'read') {
			if (a.value !== undefined) return ctx.fail('"' + setting.label + '" is read only: an app never changes it; nothing changed.', { refused: true, tier: 'read' });
			return { preference: { name: setting.name, label: setting.label, tier: 'read' }, where: where(setting) };
		}
		if (setting?.tier === 'ask') return ctx.fail('"' + setting.label + '" is ask once, but an app cannot change it yet: the person changes it in ' + where(setting) + '; nothing changed.', { refused: true, tier: 'ask', where: where(setting) });
		if (setting) return ctx.fail('"' + setting.label + '" is about you, the agent, not a preference: ' + (setting.name === 'lower_its_own_screen_pace' ? 'show {"action": "pace", "pace": "calm"}' : 'not through show') + '; nothing changed.', { refused: true, tier: setting.tier });
		const surface = neverSurface(asked);
		if (surface) return ctx.fail('"' + asked.slice(0, 60) + '" belongs to ' + surface + ': an app never changes it, not even with a question. The person changes it themselves in Settings.', { refused: true, never: true, surface });
		return ctx.fail('no preference "' + asked.slice(0, 60) + '": nothing changed. Nearest: ' + closestSettings(asked).map((c) => c.name).join(', ') + '. ' + PREFS_NEVER_NOTE, { refused: true, closest: closestSettings(asked), groups: settingSections() });
	}
	if (a.value === undefined) return { preference: prefItem(row, ctx.mayRead ? saidValue(row, readRow(row)) : undefined), where: row.where };
	const parsed = prefValue(row, a.value);
	if (!parsed.ok) return ctx.fail(row.name + ' ' + parsed.error, { preference: prefItem(row) });
	if (ctx.mayRead && same(readRow(row), parsed.value)) return { unchanged: true, preference: row.name, value: parsed.said, where: row.where };
	const busy = ctx.busy();
	if (busy) return ctx.fail(busy + ': a preference waits until they stop (try again in a moment)', { busy: true, retryAfter: 3 });
	const run = async () => {
		const before = readRow(row);
		const was = saidValue(row, before);
		if (same(before, parsed.value)) return { unchanged: true, preference: row.name, value: parsed.said, where: row.where };
		PREF_BINDINGS[row.name].write(parsed.value);
		const now = readRow(row);
		if (!same(now, parsed.value)) return ctx.fail(row.label + ' did not take the value: nothing changed', { preference: row.name, value: saidValue(row, now) });
		ctx.push('set ' + row.label + ' to ' + String(parsed.said), () => {
			PREF_BINDINGS[row.name].write(before);
			return 'put ' + row.label + ' back to ' + String(was);
		});
		ctx.line(ctx.by + ' set ' + row.label + ' to ' + String(parsed.said) + ' on this device');
		return {
			preference: row.name,
			value: parsed.said,
			was,
			where: row.where,
			changed: prefChanged(row, was, parsed.said),
			undo: 'show {"action": "back"}, or the Back on the person\'s line',
			note: row.effect ? 'Only this device: nothing in the scene changed. ' + row.effect : 'Only this device: nothing in the scene changed and nothing was sent.'
		};
	};
	return ctx.gate('show', a, ctx.by, run, ctx.owner, row.label + ': ' + String(parsed.said), row.name);
}
