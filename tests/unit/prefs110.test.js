// @ts-nocheck — test fixture (the checkJs rule for test fixtures)
// Roadmap 110 (lane 110-settings-ask) — this device's own preferences: the allow-list (prefsCore), its bindings
// (prefsTool) and THE ONE question (showTool.gatePrefsKind, the `prefs` kind). What must stay true: a row that is not
// written in PREFS cannot be changed by any call; privacy, safety, consent, sign-in, account, AI keys, connection,
// sharing and payment are refused with no question; the question is asked once per app and nowhere else.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { PREFS, PREF_GROUPS, PREFS_KIND, PREFS_PER_MINUTE, findPref, prefGroup, prefValue, saidValue, neverSurface, prefsList, prefChanged } from '../../src/lib/ai/prefsCore.js';
import { PREF_BINDINGS } from '../../src/lib/ai/prefsTool.js';
import { showTool, showToolResetForTest, allowKey, combinedKinds, gatePrefsKind } from '../../src/lib/ai/showTool.js';
import { GRANT_KINDS, GRANTS_KEY, alwaysAllowed, showGrants, revokeGrant } from '../../src/lib/ai/showGrants.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { answerNewestAsk, personAskDebug } from '../../src/lib/ai/personAsk.js';
import { PERSON_AI_TOOLS } from '../../src/lib/ai/personTools.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { toastStore } from '../../src/stores/appStore';
import { gizmoStyle } from '../../src/lib/gizmo/gizmoPrefs';
import { panEnabled } from '../../src/lib/trackpadNav';
import { vertexHandleScale } from '../../src/lib/meshEdit';
import { meshEditTriWire } from '../../src/lib/faceEditState';

const textOf = (t) => (typeof t === 'string' ? t : t?.text ?? '');
/** the listed show shape: the action's fields in its own object, confirmId and wait beside it */
const shaped = (/** @type {string} */ action, /** @type {any} */ { confirmId, wait, ...fields } = {}) => ({ action, [action]: fields, confirmId, wait });
const pref = (args, by = 'Claude', owner) => showTool(shaped('preference', args), { by, ...(owner ? { owner } : {}) });
/** ask, press, read the answer */
const through = async (args, label, by = 'Claude') => {
	const ask = await pref(args, by);
	expect(ask.needsConfirm, JSON.stringify(ask)).toBe(true);
	expect(answerNewestAsk(label)).toBe(true);
	return pref({ ...args, confirmId: ask.confirmId, wait: 1 }, by);
};

beforeEach(() => {
	showToolResetForTest();
	for (const k of GRANT_KINDS) safeStorage.removeItem(allowKey(k));
	safeStorage.removeItem(GRANTS_KEY);
	toastStore.set([]);
	gizmoStyle.set('B');
	panEnabled.set(true);
	vertexHandleScale.set(1);
	meshEditTriWire.set(false);
});

// P1 (claude:9 ruling, 2 Dec 2026): the rows written out by hand (20, then speak_replies: owner decision 5 Dec 2026,
// lane fw-voice-replies; then vertex_dot_size and triangulation_wire: Q27, owner YES 6 Dec 2026, ask-once display rows). A row added to PREFS + PREF_BINDINGS together
// (which the test below allows) goes red here until claude:9 has read the move to a freer tier.
const FROZEN_PREFS = Object.freeze([
	'quality_preset', 'shift_add_menu', 'note_double_click', 'trackpad_gestures', 'two_finger_pan', 'reverse_trackpad_pan', 'pinch_zoom',
	'pen_only_draws', 'gamepad', 'gamepad_swap_sticks', 'gamepad_invert_look_y', 'gamepad_deadzone', 'gamepad_look_sensitivity', 'node_editor_mouse', 'speak_replies',
	'gizmo_style', 'gizmo_size', 'gizmo_hold', 'sidebar_handles', 'sidebar_handles_dim', 'panels_button', 'undock_button',
	'vertex_dot_size', 'triangulation_wire',
	// 1.99.1 lane gizmo-menu (owner-approved): 'Hold on gizmo centre opens' (gizmo_hold), a device gizmo pref like gizmo_style / gizmo_size (ask once)
	// 197-chat-wait (lane brief, 8 Dec 2026): added with the lane; claude:9's read of these two rows is asked for in the PR
	'thinking_effort', 'reply_details'
]);

describe('110: the allow-list', () => {
	it('the rows are exactly the 26 frozen names (a new row needs claude:9\'s read)', () => {
		expect(FROZEN_PREFS).toHaveLength(26);
		expect(PREFS.map((p) => p.name).sort()).toEqual([...FROZEN_PREFS].sort());
	});
	it('every row has its own binding and nothing else is bound', () => {
		expect(Object.keys(PREF_BINDINGS).sort()).toEqual(PREFS.map((p) => p.name).sort());
		expect(new Set(PREFS.map((p) => p.name)).size).toBe(PREFS.length);
		for (const b of Object.values(PREF_BINDINGS)) expect(typeof b.read === 'function' && typeof b.write === 'function').toBe(true);
	});
	it('every row sits in one of the four groups the tier names, and none reads as a refused surface', () => {
		expect([...PREF_GROUPS]).toEqual(['quality', 'controls', 'gizmo', 'layout']);
		for (const p of PREFS) {
			expect(PREF_GROUPS, p.name).toContain(p.group);
			expect(neverSurface(p.name), p.name).toBe('');
			expect(neverSurface(p.label), p.label).toBe('');
		}
		expect(KIND_WORDS[PREFS_KIND]).toMatch(/quality, controls, gizmo and layout/);
		expect(KIND_WORDS[PREFS_KIND]).not.toMatch(/sign|account|setting|consent|publish|connected|payment|privacy|safety/i);
	});
	it('a name is the row\'s name or its Settings label, never the nearest one', () => {
		expect(findPref('gizmo_style')?.name).toBe('gizmo_style');
		expect(findPref('Gizmo style')?.name).toBe('gizmo_style');
		expect(findPref('Two-finger pan')?.name).toBe('two_finger_pan');
		for (const miss of ['gizmo', 'style', 'pan', 'theme', 'gizmo_styles', '', null, '__proto__', 'constructor']) expect(findPref(miss), String(miss)).toBeNull();
		expect(prefGroup('Controls')).toBe('controls');
		expect(prefGroup('quality')).toBe('quality'); // 2.0: the row is quality_preset, so quality is a plain list filter
		expect(findPref('quality')).toBeNull();
		expect(findPref('Quality preset')?.name).toBe('quality_preset');
		expect(findPref('Swap sticks')?.name).toBe('gamepad_swap_sticks'); // the Settings label still names the row
	});
	it('values: nothing is rounded into range and nothing is guessed', () => {
		const row = (n) => findPref(n);
		expect(prefValue(row('two_finger_pan'), false)).toEqual({ ok: true, value: false, said: false });
		expect(prefValue(row('two_finger_pan'), 'on')).toMatchObject({ ok: true, value: true });
		for (const bad of [1, 0, 'yes', null, undefined, {}]) expect(prefValue(row('two_finger_pan'), bad).ok, String(bad)).toBe(false);
		expect(prefValue(row('gamepad_deadzone'), 0.2)).toMatchObject({ ok: true, value: 0.2 });
		for (const bad of [0.01, 0.9, NaN, Infinity, 'abc', '', true]) expect(prefValue(row('gamepad_deadzone'), bad).ok, String(bad)).toBe(false);
		expect(prefValue(row('gizmo_style'), 'box')).toEqual({ ok: true, value: 'D', said: 'box' });
		expect(prefValue(row('gizmo_style'), 'D')).toEqual({ ok: true, value: 'D', said: 'box' });
		for (const bad of ['auto', 'E', 'cube', 7, ['box'], '__proto__']) expect(prefValue(row('gizmo_style'), bad).ok, String(bad)).toBe(false);
		expect(saidValue(row('gizmo_style'), 'D')).toBe('box');
	});
	it('the refused surfaces are named: privacy, consent, safety, sign-in, AI keys, connection, sharing, payment', () => {
		const want = { telemetry: 'privacy', 'Error reports': 'privacy', guide_marks: 'consent', 'allowed apps': 'consent', 'VR comfort': 'safety', sign_in: 'sign-in', account: 'sign-in', 'AI provider': 'AI keys', api_key: 'AI keys', 'Connect Claude': 'connect', relay: 'connect', sharing: 'sharing', publish: 'sharing', billing: 'payment' };
		for (const [name, part] of Object.entries(want)) expect(neverSurface(name), name).toContain(part);
	});
	it('the list is a narrow answer and hides values until the person has allowed changes', () => {
		const hidden = prefsList('');
		expect(hidden).toMatchObject({ count: PREFS.length, more: 0 });
		expect(hidden.count).toBeLessThanOrEqual(26);
		expect(hidden.items.every((i) => !('value' in i))).toBe(true);
		expect(hidden.summary.never).toMatch(/privacy, safety/);
		const shown = prefsList('gizmo', (p) => (p.name === 'gizmo_style' ? 'D' : p.name === 'vertex_dot_size' ? 1.5 : p.name === 'triangulation_wire' ? true : 'M'));
		expect(shown.items.map((i) => [i.name, i.value])).toEqual([['gizmo_style', 'box'], ['gizmo_size', 'medium'], ['gizmo_hold', 'M'], ['vertex_dot_size', 1.5], ['triangulation_wire', true]]);
		expect(prefChanged(findPref('gizmo_style'), 'all_in_one', 'box')).toMatchObject({ objects: [], added: 0, removed: 0, preferences: [{ name: 'gizmo_style', before: 'all_in_one', after: 'box' }] });
	});
});

describe('110: show {preference}', () => {
	it('the schema lists the action and the value field; no new tool', () => {
		const show = PERSON_AI_TOOLS.find((t) => t.function.name === 'show').function;
		expect(show.parameters.properties.action.enum).toContain('preference');
		expect(show.parameters.properties.preference.properties.value).toBeTruthy();
		expect(PERSON_AI_TOOLS.some((t) => /pref|setting/i.test(t.function.name))).toBe(false);
	});
	it('reads never ask and show no value before the answer', async () => {
		const asked = personAskDebug().asked;
		const list = await pref({});
		expect(list.needsConfirm).toBeUndefined();
		expect(list.items.some((i) => 'value' in i)).toBe(false);
		const one = await pref({ name: 'gizmo_style' });
		expect(one.preference).toMatchObject({ name: 'gizmo_style' });
		expect('value' in one.preference).toBe(false);
		expect(personAskDebug().asked).toBe(asked);
	});
	it('asks once per app: Always is stored for that app, the next row asks nothing, another app is asked again', async () => {
		const done = await through({ name: 'gizmo_style', value: 'box' }, 'Always');
		expect(done).toMatchObject({ preference: 'gizmo_style', value: 'box', was: 'all_in_one' });
		expect(done.changed).toMatchObject({ objects: [], preferences: [{ name: 'gizmo_style', before: 'all_in_one', after: 'box' }] });
		expect(get(gizmoStyle)).toBe('D');
		expect(alwaysAllowed(PREFS_KIND, 'Claude')).toBe(true);
		expect(showGrants()).toContainEqual({ kind: 'prefs', what: KIND_WORDS.prefs, answer: 'always', app: 'Claude' });
		expect(get(toastStore).some((t) => /Claude set Gizmo style to box on this device/.test(textOf(t)))).toBe(true);
		const second = await pref({ name: 'two_finger_pan', value: false });
		expect(second.needsConfirm).toBeUndefined();
		expect(second.changed.preferences).toEqual([{ name: 'two_finger_pan', before: true, after: false }]);
		expect(get(panEnabled)).toBe(false);
		expect((await pref({ name: 'gizmo_style' })).preference.value).toBe('box');
		// back puts the last one back
		await showTool({ action: 'back' }, { by: 'Claude' });
		expect(get(panEnabled)).toBe(true);
		// another app: asked again, and it sees no value
		expect((await pref({ name: 'gizmo_style' }, 'ChatGPT')).preference.value).toBeUndefined();
		const other = await pref({ name: 'two_finger_pan', value: false }, 'ChatGPT');
		expect(other.needsConfirm).toBe(true);
		expect(get(panEnabled)).toBe(true);
		// Revoke (Settings > Privacy) makes Claude ask again
		revokeGrant('prefs', 'Claude');
		expect((await pref({ name: 'two_finger_pan', value: false })).needsConfirm).toBe(true);
		expect(get(panEnabled)).toBe(true);
	});
	it('its own question: show\'s combined answer never covers it, and its Always covers nothing of show\'s', async () => {
		for (const k of ['panel', 'camera', 'code']) expect(combinedKinds(k, 'Claude')).not.toContain('prefs');
		const ask = await showTool({ action: 'panel', panel: { name: 'Explorer' } }, { by: 'Claude' });
		expect(ask.summary).not.toMatch(/preference/);
		expect(answerNewestAsk('Always')).toBe(true);
		await showTool({ action: 'panel', panel: { name: 'Explorer' }, confirmId: ask.confirmId, wait: 1 }, { by: 'Claude' });
		expect(alwaysAllowed('camera', 'Claude')).toBe(true);
		expect(alwaysAllowed('prefs', 'Claude')).toBe(false);
		const p = await pref({ name: 'gizmo_style', value: 'box' });
		expect(p.needsConfirm).toBe(true);
		expect(p.choices).toEqual(['Always', 'This time', 'No']);
		expect(get(gizmoStyle)).toBe('B');
		revokeGrant('camera', 'Claude');
		revokeGrant('panel', 'Claude');
		revokeGrant('code', 'Claude');
		expect(answerNewestAsk('Always')).toBe(true);
		await pref({ name: 'gizmo_style', value: 'box', confirmId: p.confirmId, wait: 1 });
		expect(GRANT_KINDS.filter((k) => alwaysAllowed(k, 'Claude'))).toEqual(['prefs']);
	});
	it('a No stays a No for the page and changes nothing; an unnamed app gets no Always', async () => {
		const no = await through({ name: 'gizmo_style', value: 'box' }, 'No');
		expect(no.cancelled).toBe(true);
		expect(get(gizmoStyle)).toBe('B');
		expect(await pref({ name: 'gizmo_style', value: 'box' })).toMatchObject({ refused: true, denied: true });
		const anon = await pref({ name: 'gizmo_style', value: 'box' }, 'An AI app');
		expect(anon.choices).toEqual(['This time', 'No']);
	});
	it('a question is read only by the call that asked: another owner and a made-up id read as no question', async () => {
		const ask = await pref({ name: 'gizmo_style', value: 'box' }, 'Claude', 'connector:a');
		expect(answerNewestAsk('This time')).toBe(true);
		expect((await pref({ name: 'gizmo_style', value: 'box', confirmId: ask.confirmId }, 'Claude', 'connector:b')).error).toMatch(/no question/);
		expect((await pref({ name: 'gizmo_style', value: 'box', confirmId: 'p-made-up' }, 'Claude', 'connector:a')).error).toMatch(/no question/);
		expect(get(gizmoStyle)).toBe('B');
		expect((await pref({ confirmId: ask.confirmId, wait: 1 }, 'Claude', 'connector:a')).value).toBe('box');
		expect(get(gizmoStyle)).toBe('D');
		// the stored change runs at most once: a second read reports it, and changes nothing again
		gizmoStyle.set('B');
		expect((await pref({ confirmId: ask.confirmId, wait: 1 }, 'Claude', 'connector:a')).alreadyApplied).toBe(true);
		expect(get(gizmoStyle)).toBe('B');
	});
	it('never, not even with a question: privacy, safety, consent, sign-in, account, keys, connection, sharing, payment', async () => {
		await through({ name: 'gizmo_style', value: 'box' }, 'Always'); // even an app that holds the answer
		const before = personAskDebug().asked;
		for (const name of ['telemetry', 'Error reports', 'VR comfort vignette', 'guide_marks', 'sign-in', 'account', 'AI provider', 'api key', 'Connect Claude', 'relay server', 'sharing', 'publish', 'payment'])
			expect(await pref({ name, value: true }), name).toMatchObject({ refused: true, never: true });
		for (const name of ['theme', 'Allow browser pinch zoom', 'Show helpers in Play', 'language', '__proto__']) {
			const r = await pref({ name, value: true });
			expect(r, name).toMatchObject({ refused: true });
			expect(r.error, name).toMatch(/nothing changed/);
		}
		expect(personAskDebug().asked).toBe(before);
	});
	it('a wrong value is refused before any question; changes are paced', async () => {
		const asked = personAskDebug().asked;
		const bad = await pref({ name: 'gamepad_deadzone', value: 5 });
		expect(bad.error).toMatch(/0\.05 to 0\.4/);
		expect(personAskDebug().asked).toBe(asked);
		await through({ name: 'gizmo_style', value: 'box' }, 'Always');
		let paced = null;
		for (let i = 0; i < PREFS_PER_MINUTE + 2 && !paced; i++) {
			const r = await gatePrefsKind('show', {}, 'Claude', async () => ({ ok: true }));
			if (r.retryAfter) paced = r;
		}
		expect(paced?.error).toMatch(/paced/);
	});
});

// fable-read-193 (the security read of the 21st row, 6 Dec 2026): speak_replies is the SWITCH only, and its answer tells
// the truth about what follows: sound on this device and, with a server engine, the text of each reply going to it.
describe('fable-read-193: speak_replies is the switch only, and says what it does', () => {
	it('the voice engine, its address, its key and the microphone stay refused with no question', async () => {
		const asked = personAskDebug().asked;
		for (const name of ['voice_engine', 'Voice engine', 'voice', 'speech server', 'tts_key', 'tts api key', 'voice typing', 'speech_speed']) {
			expect(findPref(name), name).toBeNull();
			const r = await pref({ name, value: 'openai' });
			expect(r.refused, name).toBe(true);
			expect(r.never, name).toBe(true);
			expect(r.needsConfirm, name).toBeUndefined();
		}
		// voice-hf-core: hands-free and the headphones switch open or widen the microphone: never a row, refused by name
		for (const name of ['hands_free', 'Hands-free', 'handsfree', 'headphones', 'I am wearing headphones', 'microphone', 'mic']) {
			expect(findPref(name), name).toBeNull();
			const r = await pref({ name, value: true });
			expect(r.refused && r.never === true && r.needsConfirm === undefined, name).toBe(true);
		}
		expect(PREFS.some((p) => /hands|headphone|micro/.test(p.name + ' ' + p.label.toLowerCase()))).toBe(false);
		// a name outside every list is refused just the same (nothing is guessed to the nearest row)
		for (const name of ['tts', 'speak', 'replies', 'speak_replies_engine']) expect((await pref({ name, value: true })).refused, name).toBe(true);
		expect(personAskDebug().asked).toBe(asked);
		expect(PREFS.filter((p) => /speak|voice|speech|tts/.test(p.name)).map((p) => p.name)).toEqual(['speak_replies']);
	});
	it('the list and the answer carry its effect; "nothing was sent" is not said for it, and still is for every other row', async () => {
		const row = findPref('speak_replies');
		expect(row.effect).toMatch(/read aloud on this device/);
		expect(row.effect).toMatch(/a server engine receives the text of each reply/);
		expect(PREFS.filter((p) => p.effect).map((p) => p.name)).toEqual(['speak_replies', 'thinking_effort']);
		expect(prefsList('').items.find((i) => i.name === 'speak_replies').effect).toBe(row.effect);
		expect(prefChanged(row, false, true).say).not.toMatch(/nothing was sent/);
		expect(prefChanged(findPref('gizmo_style'), 'all_in_one', 'box').say).toMatch(/nothing was sent/);
		PREF_BINDINGS.speak_replies.write(false);
		const on = await through({ name: 'speak_replies', value: true }, 'This time');
		expect(on).toMatchObject({ preference: 'speak_replies', value: true, was: false });
		expect(PREF_BINDINGS.speak_replies.read()).toBe(true);
		expect(on.note).toContain(row.effect);
		expect(JSON.stringify(on)).not.toMatch(/nothing was sent/);
		expect(get(toastStore).some((t) => /Claude set Speak replies to true on this device/.test(textOf(t)))).toBe(true);
		const other = await pref({ name: 'two_finger_pan', value: false });
		expect(other.note).toMatch(/nothing was sent/);
		// Back puts the switch off again
		await showTool({ action: 'back' }, { by: 'Claude' });
		await showTool({ action: 'back' }, { by: 'Claude' });
		expect(PREF_BINDINGS.speak_replies.read()).toBe(false);
	});
	it('only true / false are taken, and No leaves the switch as it was', async () => {
		for (const bad of ['openai', 1, 'loud', null, {}]) expect(prefValue(findPref('speak_replies'), bad).ok, String(bad)).toBe(false);
		PREF_BINDINGS.speak_replies.write(false);
		const no = await through({ name: 'speak_replies', value: true }, 'No');
		expect(no.error ?? no.cancelled ?? no.refused).toBeTruthy();
		expect(PREF_BINDINGS.speak_replies.read()).toBe(false);
	});
});

// Q27 (owner YES 6 Dec 2026): the mesh-edit vertex dot size and the triangulation wire, display preferences of this device.
describe('Q27: vertex dot size and triangulation wire', () => {
	it('are listed with the gizmo group, read without a question, range stated', async () => {
		const list = await pref({ name: 'gizmo' });
		expect(list.items.map((i) => i.name)).toEqual(['gizmo_style', 'gizmo_size', 'gizmo_hold', 'vertex_dot_size', 'triangulation_wire']);
		expect(list.items.find((i) => i.name === 'vertex_dot_size').range).toEqual([0.2, 3]);
		expect(list.needsConfirm).toBeUndefined();
	});
	it('a change asks once, writes the very store the Settings row and the toolbar use, and Back puts it back', async () => {
		const done = await through({ name: 'vertex_dot_size', value: 2 }, 'Always');
		expect(done).toMatchObject({ preference: 'vertex_dot_size', value: 2, was: 1 });
		expect(get(vertexHandleScale)).toBe(2);
		const wire = await pref({ name: 'triangulation_wire', value: true });
		expect(wire.needsConfirm).toBeUndefined();
		expect(wire).toMatchObject({ preference: 'triangulation_wire', value: true, was: false });
		expect(get(meshEditTriWire)).toBe(true);
		await showTool({ action: 'back' }, { by: 'Claude' });
		expect(get(meshEditTriWire)).toBe(false);
		expect(get(vertexHandleScale)).toBe(2);
	});
	it('a value out of range changes nothing and asks nothing', async () => {
		for (const bad of [0.1, 3.5, 'big', null]) {
			const r = await pref({ name: 'vertex_dot_size', value: bad });
			expect(r.error, String(bad)).toMatch(/0\.2 to 3/);
			expect(r.needsConfirm).toBeUndefined();
		}
		expect(get(vertexHandleScale)).toBe(1);
	});
});
