// Roadmap 110 (lane 110-settings-ask) — THIS DEVICE'S OWN PREFERENCES an assistant may change for the person: the pure
// half (a LEAF: imports nothing). prefsTool.js binds each row to its own store; showTool.gatePrefsKind is the ONE
// question (the `prefs` kind: Always / This time / No, per app, listed in Settings > Privacy with Revoke).
//
// The owner's tiers (1 Dec 2026): "Ask once per app: this device's own preferences (quality, controls, gizmo style,
// layout)"; "Never, not even prepared: sign-in, account, consent and permission answers, connected apps, payment,
// privacy and safety settings, another person's device". So this file is an ALLOW-LIST: a row that is not written here
// cannot be changed by any call, whatever its name, and nothing here opens or reads the Settings dialog. A new row is
// a line in PREFS plus a binding in prefsTool.js (a unit test keeps the two equal) and needs claude:9's read, because
// it moves a setting to a freer tier.

/** the first-use kind every row here is asked under (showGrants.GRANT_KINDS, showCore.KIND_WORDS) */
export const PREFS_KIND = 'prefs';
/** applied changes a minute, all rows together (an app never flaps the person's preferences) */
export const PREFS_PER_MINUTE = 10;
/** the groups, in the order the tiers name them */
export const PREF_GROUPS = /** @type {const} */ (['quality', 'controls', 'gizmo', 'layout']);

/**
 * @typedef {object} Pref
 * @property {string} name what a call says
 * @property {'quality' | 'controls' | 'gizmo' | 'layout'} group
 * @property {string} label the row's own name in Settings
 * @property {string} where the Settings page that holds it (for the person; an app never opens it)
 * @property {'bool' | 'enum' | 'number'} type
 * @property {readonly string[]} [values] enum: what a call says, in the row's own order
 * @property {Readonly<Record<string, string>>} [stored] enum: said value -> the stored value, where they differ
 * @property {number} [min] number
 * @property {number} [max] number
 * @property {string} [effect] what follows the change beyond this device's screen, said in the list and in the answer (fable-read-193)
 */

const ON_OFF_AUTO = Object.freeze(['auto', 'on', 'off']);

/** @type {readonly Pref[]} every preference an app may change, and nothing else */
export const PREFS = Object.freeze(
	/** @type {Pref[]} */ ([
		{ name: 'quality', group: 'quality', label: 'Quality preset', where: 'Settings > Scene > Performance', type: 'enum', values: ['auto', 'high', 'medium', 'low'] },
		{ name: 'shift_add_menu', group: 'controls', label: 'Shift+A opens the Add menu', where: 'Settings > Controls', type: 'bool' },
		{ name: 'note_double_click', group: 'controls', label: 'Double-click to open notes', where: 'Settings > Controls', type: 'bool' },
		{ name: 'trackpad_gestures', group: 'controls', label: 'Trackpad gestures', where: 'Settings > Controls', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'two_finger_pan', group: 'controls', label: 'Two-finger pan', where: 'Settings > Controls', type: 'bool' },
		{ name: 'reverse_trackpad_pan', group: 'controls', label: 'Reverse trackpad pan', where: 'Settings > Controls', type: 'bool' },
		{ name: 'pinch_zoom', group: 'controls', label: 'Pinch zoom', where: 'Settings > Controls', type: 'bool' },
		{ name: 'pen_only_draws', group: 'controls', label: 'Pen only draws', where: 'Settings > Controls', type: 'bool' },
		{ name: 'gamepad', group: 'controls', label: 'Use a connected gamepad', where: 'Settings > Input', type: 'bool' },
		{ name: 'swap_sticks', group: 'controls', label: 'Swap sticks', where: 'Settings > Input', type: 'bool' },
		{ name: 'invert_look_y', group: 'controls', label: 'Invert look Y', where: 'Settings > Input', type: 'bool' },
		{ name: 'stick_deadzone', group: 'controls', label: 'Stick deadzone', where: 'Settings > Input', type: 'number', min: 0.05, max: 0.4 },
		{ name: 'look_sensitivity', group: 'controls', label: 'Look sensitivity', where: 'Settings > Input', type: 'number', min: 0.5, max: 3 },
		// fw-voice-replies (owner, 5 Dec 2026): the AI window's "Speak replies" switch. Only the switch: the voice engine, its
		// address and key stay refused by name (NEVER: voice, speech, key, server), and nothing here opens the microphone
		// fable-read-193: the switch makes sound and, with a server engine, sends each reply's text to it: the answer says so
		// (`effect`), never "nothing was sent"
		{
			name: 'speak_replies',
			group: 'controls',
			label: 'Speak replies',
			where: 'Settings > AI > Voice',
			type: 'bool',
			effect: 'On: replies to this person are read aloud on this device, by the voice engine they chose in Settings > AI > Voice (a server engine receives the text of each reply). Off: silent.'
		},
		{ name: 'node_editor_mouse', group: 'controls', label: 'Node editor mouse', where: 'Settings > Input', type: 'enum', values: ['classic', 'select'] },
		{
			name: 'gizmo_style',
			group: 'gizmo',
			label: 'Gizmo style',
			where: 'Settings > Scene > Gizmo',
			type: 'enum',
			values: ['auto', 'separate', 'all_in_one', 'touch_puck', 'box'],
			stored: { separate: 'A', all_in_one: 'B', touch_puck: 'C', box: 'D' }
		},
		{ name: 'gizmo_size', group: 'gizmo', label: 'Handle size', where: 'Settings > Scene > Gizmo', type: 'enum', values: ['small', 'medium', 'large'], stored: { small: 'S', medium: 'M', large: 'L' } },
		{ name: 'sidebar_handles', group: 'layout', label: 'Show viewport sidebar handles', where: 'Settings > Interface', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'sidebar_handles_dim', group: 'layout', label: 'Dim the handles at rest', where: 'Settings > Interface', type: 'bool' },
		{ name: 'panels_button', group: 'layout', label: 'Panels button', where: 'Settings > Interface', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'undock_button', group: 'layout', label: 'Undock button', where: 'Settings > Interface', type: 'enum', values: ['active', 'group'] }
	]).map((p) => Object.freeze(p))
);

/** a name as it is compared: lower case, every run of other characters one underscore @param {unknown} text */
export const prefKey = (text) =>
	String(text ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 60);

/** the group a name says, or '' @param {unknown} name @returns {string} */
export function prefGroup(name) {
	const k = prefKey(name);
	return /** @type {readonly string[]} */ (PREF_GROUPS).includes(k) && k !== 'quality' ? k : '';
}

/** the row a name says (its name or its Settings label, exactly), or null: never the nearest one @param {unknown} name @returns {Pref | null} */
export function findPref(name) {
	const k = prefKey(name);
	if (!k) return null;
	return PREFS.find((p) => p.name === k || prefKey(p.label) === k) ?? null;
}

// The surfaces no question can open, by the words a name would use. Read only AFTER the allow-list missed, and only to
// say WHY: a name that matches nothing here is refused just the same.
const NEVER = /** @type {[RegExp, string][]} */ ([
	[/privacy|telemetry|error_report|crash|analytics|diagnostic|tracking/, 'privacy'],
	// voice-hf-core: hands-free and its headphones switch open or widen the microphone: a permission answer, never a row
	[/consent|permission|grant|revoke|guide_marks|allowed_app|hands_?free|headphone|microphone|(^|_)mic(_|$)/, 'consent and permission answers'],
	[/safety|comfort|vr|headset|vignette|photosens|flash|seizure|block|mute|kick|role/, 'safety'],
	[/sign_?in|log_?in|account|password|passkey|email|profile/, 'sign-in and account'],
	[/api_key|key|token|provider|assistant|voice|speech|generation|\bai\b|^ai_|_ai$/, 'AI keys and providers'],
	[/connected_app|connector|connection|(^|_)connect(_|$)|relay|server|signal|stun|turn_server|peer|invite|join/, 'connection and connected apps'],
	[/shar(e|ing)|publish|gallery|export/, 'sharing and publishing'],
	[/pay|billing|subscription|credit|purchase/, 'payment']
]);

/** the refused surface a name belongs to, or '' @param {unknown} name @returns {string} */
export function neverSurface(name) {
	const k = prefKey(name);
	if (!k) return '';
	for (const [re, surface] of NEVER) if (re.test(k)) return surface;
	return '';
}

/** what one stored value is called in a call @param {Pref} row @param {any} stored @returns {any} */
export function saidValue(row, stored) {
	if (row.type !== 'enum' || !row.stored) return stored;
	for (const [said, kept] of Object.entries(row.stored)) if (kept === stored) return said;
	return stored;
}

/**
 * A call's value for one row: the stored value, or why not. Nothing is rounded into range and nothing is guessed.
 * @param {Pref} row @param {unknown} raw @returns {{ok: true, value: any, said: any} | {ok: false, error: string}}
 */
export function prefValue(row, raw) {
	if (row.type === 'bool') {
		const k = typeof raw === 'boolean' ? String(raw) : typeof raw === 'string' ? prefKey(raw) : '';
		if (k === 'true' || k === 'on') return { ok: true, value: true, said: true };
		if (k === 'false' || k === 'off') return { ok: true, value: false, said: false };
		return { ok: false, error: 'value: true or false' };
	}
	if (row.type === 'number') {
		const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
		const min = Number(row.min);
		const max = Number(row.max);
		if (!Number.isFinite(n) || n < min || n > max) return { ok: false, error: 'value: a number from ' + min + ' to ' + max };
		const value = Math.round(n * 100) / 100;
		return { ok: true, value, said: value };
	}
	const values = row.values ?? [];
	const k = typeof raw === 'string' ? prefKey(raw) : '';
	let said = values.find((v) => v === k);
	// the stored letter is taken too (gizmo style "D"): it is what the Settings row stores, not another setting
	if (!said && row.stored && typeof raw === 'string') said = Object.keys(row.stored).find((s) => /** @type {any} */ (row.stored)[s] === raw.trim());
	if (!said) return { ok: false, error: 'value: ' + values.join(', ') };
	return { ok: true, value: row.stored && Object.prototype.hasOwnProperty.call(row.stored, said) ? row.stored[said] : said, said };
}

/** one row as a list item @param {Pref} row @param {any} [value] its value now, when the caller may see it */
export function prefItem(row, value) {
	return {
		name: row.name,
		group: row.group,
		label: row.label,
		...(row.type === 'bool' ? { values: [true, false] } : row.type === 'number' ? { range: [row.min, row.max] } : { values: [...(row.values ?? [])] }),
		...(row.effect ? { effect: row.effect } : {}),
		...(value === undefined ? {} : { value })
	};
}

/** what stays out, said once in every list */
export const PREFS_NEVER_NOTE =
	'Never, not even with a question: privacy, safety, consent and permission answers, sign-in, account, AI keys, connection, connected apps, sharing, publishing and payment. Every other Settings row is the person\'s own to change.';

/**
 * The list as a narrow answer: {count, summary, items, more}. One page holds every row (there are 21).
 * @param {string} group '' = every group @param {(row: Pref) => any} [read] the value now (absent = values are not shown)
 */
export function prefsList(group, read) {
	const rows = PREFS.filter((p) => !group || p.group === group);
	/** @type {Record<string, number>} */
	const groups = {};
	for (const p of rows) groups[p.group] = (groups[p.group] ?? 0) + 1;
	return {
		count: rows.length,
		summary: { groups, values: read ? 'shown' : 'hidden until the person has allowed preference changes', never: PREFS_NEVER_NOTE },
		items: rows.map((p) => prefItem(p, read ? saidValue(p, read(p)) : undefined)),
		more: 0
	};
}

/**
 * The `changed` block of one preference change: no object, no count and no bounds moved (it is this device's own).
 * @param {Pref} row @param {any} before @param {any} after said values
 */
export function prefChanged(row, before, after) {
	return {
		say: row.label + ': ' + String(before) + ' -> ' + String(after) + (row.effect ? ' (this device only: nothing in the scene changed)' : ' (this device only: nothing in the scene changed, nothing was sent)'),
		objects: [],
		added: 0,
		removed: 0,
		more: 0,
		preferences: [{ name: row.name, before, after }]
	};
}
