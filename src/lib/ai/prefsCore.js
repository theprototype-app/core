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
 * @property {'ask' | 'prepare'} tier the AI tier (prefs question, or the person's Apply)
 * @property {'device'} scope this device's own storage
 * @property {string} key the storage key its store uses (never changed by a rename)
 * @property {string} [field] the one field of the JSON value under `key`
 * @property {boolean | string | number} default what a device that never chose has, as a call says it
 * @property {'quality' | 'controls' | 'gizmo' | 'layout' | 'prepare'} group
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

// 2.0 (EDIT-14, names part) -- THE ONE NAMES TABLE. Every preference an app can change or prepare, with its FINAL name:
//   name     what a call says. Final from 2.0: a name written here keeps its name (2.3 only adds rows). The rule: the
//            Settings label in lower case with underscores; an area word in front where the label alone is unclear
//            (gamepad_*, quality_preset), as the tier table below already does (touch_*, export_*).
//   key      the storage key the row's own store reads and writes (`field`: the one field of a JSON value). Said here
//            so the table is whole; the stores keep reading storage themselves and NO key changes with a name.
//   type     bool / enum / number (with values, or min and max)
//   default  what a device that never chose has, as a call says it
//   scope    'device': this device's own storage, never the scene, never sent to anyone. Every row.
//   tier     'ask' (changed after the one `prefs` question) or 'prepare' (the person presses Apply on a card)
// show {action: "preference"} reads its list, its names and its values from this table and from nowhere else;
// tests/unit/prefNames20.test.js pins every column. A new row, or a row moved to a freer tier, needs claude:9's read.
/** @type {readonly Pref[]} */
export const PREF_TABLE = Object.freeze(
	/** @type {any[]} */ ([
		{ name: 'quality_preset', key: 'quality:preset', default: 'auto', group: 'quality', label: 'Quality preset', where: 'Settings > Scene > Performance', type: 'enum', values: ['auto', 'high', 'medium', 'low'] },
		{ name: 'shift_add_menu', key: 'enableShiftAdd', default: false, group: 'controls', label: 'Shift+A opens the Add menu', where: 'Settings > Controls', type: 'bool' },
		{ name: 'note_double_click', key: 'noteDoubleClickToOpen', default: false, group: 'controls', label: 'Double-click to open notes', where: 'Settings > Controls', type: 'bool' },
		{ name: 'trackpad_gestures', key: 'trackpadMode', default: 'auto', group: 'controls', label: 'Trackpad gestures', where: 'Settings > Controls', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'two_finger_pan', key: 'trackpadPanEnabled', default: true, group: 'controls', label: 'Two-finger pan', where: 'Settings > Controls', type: 'bool' },
		{ name: 'reverse_trackpad_pan', key: 'trackpadReversePan', default: false, group: 'controls', label: 'Reverse trackpad pan', where: 'Settings > Controls', type: 'bool' },
		{ name: 'pinch_zoom', key: 'trackpadPinchZoom', default: true, group: 'controls', label: 'Pinch zoom', where: 'Settings > Controls', type: 'bool' },
		{ name: 'pen_only_draws', key: 'penOnlyDraws', default: true, group: 'controls', label: 'Pen only draws', where: 'Settings > Controls', type: 'bool' },
		{ name: 'gamepad', key: 'gamepadPrefs', field: 'enabled', default: true, group: 'controls', label: 'Use a connected gamepad', where: 'Settings > Input', type: 'bool' },
		{ name: 'gamepad_swap_sticks', key: 'gamepadPrefs', field: 'swapSticks', default: false, group: 'controls', label: 'Swap sticks', where: 'Settings > Input', type: 'bool' },
		{ name: 'gamepad_invert_look_y', key: 'gamepadPrefs', field: 'invertY', default: false, group: 'controls', label: 'Invert look Y', where: 'Settings > Input', type: 'bool' },
		{ name: 'gamepad_deadzone', key: 'gamepadPrefs', field: 'deadzone', default: 0.15, group: 'controls', label: 'Stick deadzone', where: 'Settings > Input', type: 'number', min: 0.05, max: 0.4 },
		{ name: 'gamepad_look_sensitivity', key: 'gamepadPrefs', field: 'lookSensitivity', default: 1, group: 'controls', label: 'Look sensitivity', where: 'Settings > Input', type: 'number', min: 0.5, max: 3 },
		// fw-voice-replies (owner, 5 Dec 2026): the AI window's "Speak replies" switch. Only the switch: the voice engine, its
		// address and key stay refused by name (NEVER: voice, speech, key, server), and nothing here opens the microphone
		// fable-read-193: the switch makes sound and, with a server engine, sends each reply's text to it: the answer says so
		// (`effect`), never "nothing was sent"
		{
			name: 'speak_replies', key: 'aiSpeak', default: false,
			group: 'controls',
			label: 'Speak replies',
			where: 'Settings > AI > Voice',
			type: 'bool',
			effect: 'On: replies to this person are read aloud on this device, by the voice engine they chose in Settings > AI > Voice (a server engine receives the text of each reply). Off: silent.'
		},
		// 197-chat-wait (lane brief, 8 Dec 2026: "per-provider thinking control ... AI-settable per the prefs rules"): how much
		// the person's own in-app chat model thinks, on the ACTIVE chat provider, and the details line under replies. Only
		// these two values: the provider's address, key and model stay refused by name (NEVER: provider, key, model list).
		// The level changes time and tokens on the person's own key, so the answer says so (`effect`).
		{
			name: 'thinking_effort', key: 'aiProviders', field: 'thinking', default: 'default',
			group: 'controls',
			label: 'Thinking',
			where: 'Settings > AI > Chat providers',
			type: 'enum',
			values: ['default', 'off', 'low', 'medium', 'high'],
			effect: 'How much the model of this person\'s own in-app chat thinks before it answers (their active chat provider only; nothing else of the provider changes). More is slower and spends more tokens on their own key; a model without the setting may refuse a value other than default.'
		},
		{ name: 'reply_details', key: 'aiReplyStats', default: false, group: 'controls', label: 'Always show details line', where: 'Settings > AI', type: 'bool' },
		{ name: 'node_editor_mouse', key: 'flow:mouseBindings', default: 'classic', group: 'controls', label: 'Node editor mouse', where: 'Settings > Input', type: 'enum', values: ['classic', 'select'] },
		{
			name: 'gizmo_style', key: 'gizmoStyle', default: 'all_in_one',
			group: 'gizmo',
			label: 'Gizmo style',
			where: 'Settings > Controls > Gizmo',
			type: 'enum',
			values: ['all_in_one', 'touch_puck', 'separate', 'box'],
			stored: { separate: 'A', all_in_one: 'B', touch_puck: 'C', box: 'D' }
		},
		{ name: 'gizmo_size', key: 'gizmoSize', default: 'medium', group: 'gizmo', label: 'Handle size', where: 'Settings > Controls > Gizmo', type: 'enum', values: ['small', 'medium', 'large'], stored: { small: 'S', medium: 'M', large: 'L' } },
		{ name: 'gizmo_hold', key: 'gizmoHold', default: 'gizmo_menu', group: 'gizmo', label: 'Hold on gizmo centre opens', where: 'Settings > Controls > Gizmo', type: 'enum', values: ['gizmo_menu', 'object_menu'], stored: { gizmo_menu: 'gizmo', object_menu: 'object' } },
		{ name: 'vertex_dot_size', key: 'vertexHandleScale', default: 1, group: 'gizmo', label: 'Vertex dot size', where: 'Settings > Scene > Colours', type: 'number', min: 0.2, max: 3 },
		{ name: 'triangulation_wire', key: 'meshEditTriWire', default: false, group: 'gizmo', label: 'Show triangulation', where: 'Settings > Scene > Colours', type: 'bool' },
		{ name: 'sidebar_handles', key: 'sidebarHandles', default: 'auto', group: 'layout', label: 'Show viewport sidebar handles', where: 'Settings > Interface', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'sidebar_handles_dim', key: 'sidebarHandles:dim', default: true, group: 'layout', label: 'Dim the handles at rest', where: 'Settings > Interface', type: 'bool' },
		{ name: 'panels_button', key: 'panelsButton', default: 'auto', group: 'layout', label: 'Panels button', where: 'Settings > Interface', type: 'enum', values: ON_OFF_AUTO },
		{ name: 'undock_button', key: 'dockUndockMode', default: 'active', group: 'layout', label: 'Undock button', where: 'Settings > Interface', type: 'enum', values: ['active', 'group'] },
		// the prepare rows an app can fill today (each bound by hand in prepareCard.js; the other prepare rows answer
		// "cannot be prepared yet"). Names are the map's names (SETTINGS_MAP)
		{ name: 'autosave', tier: 'prepare', key: 'autosave', default: true, label: 'Autosave', where: 'Settings > Scene', type: 'bool' },
		{ name: 'auto_restore_on_load', tier: 'prepare', key: 'autoRestore', default: false, label: 'Auto-restore on load', where: 'Settings > Scene', type: 'bool' },
		{ name: 'keep_automatic_checkpoints', tier: 'prepare', key: 'checkpoints:auto', default: true, label: 'Keep automatic checkpoints', where: 'Settings > Scene > Checkpoints', type: 'bool' },
		{ name: 'auto_checkpoints_on_large_scenes', tier: 'prepare', key: 'checkpoints:autoLarge', default: false, label: 'Auto checkpoints on large scenes', where: 'Settings > Scene > Checkpoints', type: 'bool' },
		{ name: 'automatic_checkpoint_every', tier: 'prepare', key: 'checkpoints:every', default: '10', label: 'Automatic checkpoint every', where: 'Settings > Scene > Checkpoints', type: 'enum', values: ['5', '10', '30', '60'], stored: { 5: 5, 10: 10, 30: 30, 60: 60 } },
		{ name: 'keep_versions_per_scene', tier: 'prepare', key: 'project:keepVersions', default: 10, label: 'Keep versions per scene', where: 'Settings > Explorer', type: 'number', min: 0, max: 200 },
		{ name: 'keep_a_recycle_bin', tier: 'prepare', key: 'shared:recycleBin', default: true, label: 'Keep a recycle bin', where: 'Settings > Explorer', type: 'bool' },
		{ name: 'keep_deleted_files_after_a_reload', tier: 'prepare', key: 'shared:keepRecycleBin', default: false, label: 'Keep deleted files after a reload', where: 'Settings > Explorer', type: 'bool' },
		{ name: 'deleted_files_log', tier: 'prepare', key: 'shared:deletedLog', default: true, label: 'Deleted files log', where: 'Settings > Explorer', type: 'bool' }
	]).map((p) => Object.freeze({ tier: 'ask', scope: 'device', ...(p.tier === 'prepare' ? { group: 'prepare' } : {}), ...p }))
);

/** @type {readonly Pref[]} every preference an app may change after the one question, and nothing else */
export const PREFS = Object.freeze(PREF_TABLE.filter((p) => p.tier === 'ask'));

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
	return /** @type {readonly string[]} */ (PREF_GROUPS).includes(k) ? k : '';
}

/** the row a name says (its name or its Settings label, exactly), or null: never the nearest one @param {unknown} name @returns {Pref | null} */
export function findPref(name) {
	const k = prefKey(name);
	if (!k) return null;
	return PREFS.find((p) => p.name === k || prefKey(p.label) === k) ?? null;
}

// Roadmap 114 (lane 114-settings-map) — THE ONE TIER TABLE: every row of the Settings dialog (182) and the 6 rows about
// the agent itself, each with ONE explicit tier, exactly as the owner approved them on 4 Dec 2026
// (https://claude.ai/artifact/PoKECKKNJXvadQuYBKXVMz: 117 ask once / 21 prepare / 37 never / 7 read). The ids are the
// page's. A row's tier changes only with the owner's word and claude:9's read; tests/unit/settingsMap114 counts them.
//   ask      the agent changes it after the `prefs` question (only the rows bound in PREFS can change today)
//   prepare  the agent fills it, the person presses Apply (the card is behind flag ai-prepare-card; off = refused)
//   never    refused by name with its reason, not even prepared
//   read     the agent may read it, never change it
//   free     about the agent itself, no question (its own task line, a slower pace)
// Line form: '<id> <tier> <label>' then optional '=<PREFS name>' (the bound row it is), '@<name>' (when the label's
// key is taken or unclear) and '!<reason key>' (never rows: NEVER_WHY).

/** the tiers, in the order the docs page names them */
export const SETTINGS_TIERS = /** @type {const} */ (['free', 'ask', 'prepare', 'never', 'read']);

/** why a never row is never (the page's words, shortened) */
const NEVER_WHY = /** @type {Record<string, string>} */ ({
	pace: 'it is the pace the person sets for every agent: an agent never sets its own leash',
	camspeed: 'motion comfort (camera speed): the person only',
	toasts: 'it would hide connection requests from the person',
	headset: 'headset entry and safety: the person only',
	menustyle: 'the person picks it in Settings',
	voice: 'voice: the person only',
	sharing: 'sharing and who can do what: the person only',
	confirm: 'it would remove a safety question',
	comfort: 'motion comfort (motion sickness): the person only',
	shaders: 'it lets a scene\'s own code run on the headset (a security switch)',
	room: 'a shared physical room and other people: the person only',
	keys: 'AI keys, providers, connections and invites: the person only (an AI never widens its own access)',
	connection: 'connection: the person only',
	privacy: 'privacy'
});

const MAP_LINES = /** @type {Record<string, string[]>} */ ({
	'The agent itself': ['a1 ask Its own display name', 'a2 free Its own task line', 'a3 free Lower its own screen pace', 'a4 ask Raise screen pace (Tour for 10 min)'],
	'Settings > AI': ['a5 never Screen pace preset (Calm / Normal / Tour) @pace_preset !pace', 'a6 never Camera motion speed !camspeed'],
	Interface: [
		'r0 ask Allow text selection everywhere', 'r1 prepare Your character', 'r2 ask Show everyone as classic heads', 'r3 ask Theme', 'r4 prepare Custom theme',
		'r5 ask Game sounds', 'r6 ask Music', 'r7 ask Welcome on start', 'r8 ask Announce new versions', 'r9 never Toasts in drawer only !toasts',
		'r10 ask Show tours automatically', 'r11 never VR welcome !headset', 'r12 ask First-game quest', 'r13 ask Show everything', 'r14 ask Editor tour',
		'r15 never Offer Enter VR !headset', 'r16 ask Reset tours', 'r17 ask Reset tips', 'r18 ask Floating toolbar', 'r19 ask Toolbar always on top',
		'r20 ask Window positions', 'r21 ask Panels button =panels_button', 'r22 ask Show viewport sidebar handles =sidebar_handles',
		'r23 ask Dim the handles at rest =sidebar_handles_dim', 'r24 ask Allow undocking (touch)', 'r25 ask Advanced mode', 'r26 ask Environment in list',
		'r27 ask Object search in menu', 'r28 ask Show FPS + draw calls', 'r29 ask Always show tab strip in windows', 'r30 ask Remember windows per screen setup',
		'r31 ask Customize buttons', 'r32 ask Dock resizes the viewport'
	],
	Controls: [
		'r33 ask Shift+A quick add =shift_add_menu', 'r34 ask Show helpers in Play (debug)', 'r35 ask Double-click to open notes =note_double_click',
		'r36 ask Trackpad gestures =trackpad_gestures', 'r37 ask Two-finger pan =two_finger_pan', 'r38 ask Reverse trackpad pan =reverse_trackpad_pan',
		'r39 ask Pinch zoom =pinch_zoom', 'r40 ask Pen only draws =pen_only_draws', 'r41 prepare Allow browser pinch zoom', 'r42 read Wheel diagnostics'
	],
	Input: [
		'r43 ask Gamepad =gamepad', 'r44 ask Swap sticks =gamepad_swap_sticks', 'r45 ask Invert look Y =gamepad_invert_look_y', 'r46 ask Stick deadzone =gamepad_deadzone',
		'r47 ask Look sensitivity =gamepad_look_sensitivity', 'r48 ask Per-game controls', 'r49 ask Mouse bindings =node_editor_mouse'
	],
	'Touch controls': [
		'r50 ask Show touch controls', 'r51 ask Show in edit @touch_show_in_edit', 'r52 ask Haptic tick', 'r53 ask Look speed @touch_look_speed',
		'r54 ask Layout @touch_layout', 'r55 ask Jump @touch_jump', 'r56 ask Fire @touch_fire', 'r57 ask Use @touch_use', 'r58 ask Grab @touch_grab',
		'r59 ask Crouch @touch_crouch', 'r60 ask Sprint @touch_sprint', 'r61 ask Reload @touch_reload', 'r62 ask Up @touch_up', 'r63 ask Down @touch_down',
		// play-hud-options (owner, 6 Dec 2026): two new rows of this device's own Play display, the page's tier (ask, not
		// bound in PREFS: listed and read, never changed by an app today). Ids go on past r181 so no approved id moves.
		'r182 ask Show the exit button @touch_show_exit', 'r183 ask Show the centre dot @play_centre_dot'
	],
	Scene: [
		'r64 ask Show grid', 'r65 ask Light helper length', 'r66 ask Shadow quality', 'r67 ask Reduce quality when the scene is heavy', 'r68 ask Simplify distant models',
		'r69 ask Draw repeated kit pieces together', 'r70 ask Placement preview', 'r71 ask Preview triangle budget', 'r72 ask Show dimensions', 'r73 ask Distant scatter',
		'r74 ask Water quality', 'r75 ask Simulation controls', 'r76 ask Sync animations', 'r77 never Spatial voice !voice', 'r78 prepare Ping color + sound',
		'r79 prepare Autosave', 'r80 prepare Auto-restore on load', 'r81 prepare Keep automatic checkpoints', 'r82 prepare Auto checkpoints on large scenes',
		'r83 prepare Automatic checkpoint every', 'r84 prepare Checkpoint storage', 'r85 ask When opening another scene', 'r86 ask Double-click action',
		'r87 ask Length', 'r88 ask Angle', 'r89 ask Carry animation clips', 'r90 ask Carry object flow', 'r91 ask Carry shader graph', 'r92 ask Share materials',
		'r93 ask Wireframe color', 'r94 ask Selection outline color', 'r95 ask Edit Mesh wireframe', 'r96 ask Reset line colors', 'r97 ask Loading placeholders',
		'r98 ask Placeholder grid texture', 'r99 ask Grid size (m)', 'r100 ask Grid color', 'r101 ask Grid opacity', 'r102 ask Placeholder animation speed',
		'r103 ask Stuck after (seconds)'
	],
	Explorer: [
		'r104 never When you add files during a session !sharing', 'r105 never Download shared files automatically !sharing',
		'r106 never Offer to merge unsaved work on connect !sharing', 'r107 never Who can unshare a file !sharing', 'r108 prepare Keep versions per scene',
		'r109 ask When importing files already in your library', 'r110 ask Save name', 'r111 prepare Keep a recycle bin', 'r112 never Delete without asking !confirm',
		'r113 prepare Keep deleted files after a reload', 'r114 prepare Deleted files log', 'r115 read Storage used'
	],
	VR: [
		'r116 never VR override !comfort', 'r117 never Turning !comfort', 'r118 never Snap angle !comfort', 'r119 never Smooth speed !comfort',
		'r120 never Mirror turn !comfort', 'r121 never Comfort vignette !comfort', 'r122 never Teleport !comfort', 'r123 never Flying !comfort',
		'r124 never Stance !comfort', 'r125 never Height !comfort', 'r126 prepare Menu hand', 'r127 prepare Hold to open menu', 'r128 prepare Left-handed',
		'r129 prepare Grab style', 'r130 ask Refresh rate', 'r131 ask Statistics card', 'r132 ask Peer hands', 'r133 prepare Passthrough',
		'r134 never Turn on custom shaders !shaders', 'r135 ask Selection wireframe', 'r136 ask Reset panel positions', 'r137 ask Game HUD', 'r138 ask Game HUD size',
		'r139 ask Button hints', 'r140 ask Hold to move vertex', 'r141 ask Sleeve palette', 'r142 ask Face edit limit', 'r143 ask Vertex edit limit',
		'r144 prepare My hand model', 'r145 never Colocation probe (dev) !room', 'r146 never Colocation !room', 'r147 never Ghost hands !room',
		'r184 never Menu style !menustyle', 'r185 never Menu style file !menustyle'
	],
	AI: [
		'r148 never AI inside the app (your key) !keys', 'r149 never Chat providers !keys', 'r150 never Add chat provider !keys', 'r151 never Voice typing !keys',
		'r152 never Mesh providers !keys', 'r153 never Add mesh provider !keys', 'r154 never AI apps that work in your scene !keys', 'r155 never Connect AI !keys',
		'r156 never Coding agents !keys', 'r157 never Connected apps !keys', 'r158 never Desktop tools !keys'
	],
	Import: [
		'r159 ask Optimize big models automatically', 'r160 ask Triangle threshold', 'r161 ask Texture threshold', 'r162 ask Max texture size',
		'r163 ask Compress textures (KTX2)', 'r164 ask LOD levels', 'r165 ask Import defaults'
	],
	Export: [
		'r166 ask Show Made with ThePrototype badge', 'r167 ask Start fullscreen', 'r168 ask Show FPS @export_show_fps', 'r169 ask Quality @export_quality',
		'r170 ask Include VR button', 'r171 ask Use CDN for packs', 'r172 ask Optimize for'
	],
	Connection: ['r173 prepare Session size', 'r174 never Signaling server !connection', 'r175 never Apply changes @apply_connection_changes !connection'],
	About: ['r176 read Version', 'r177 never Diagnostics !privacy', 'r178 read Dev Builds', 'r179 read Source Code', 'r180 read Modules', 'r181 read Docs']
});

/**
 * @typedef {object} SettingRow
 * @property {string} id the map page's id (r0..r181, a1..a6)
 * @property {string} name what a call says
 * @property {string} label the row's own name in Settings
 * @property {string} section the Settings page (or "The agent itself")
 * @property {'free' | 'ask' | 'prepare' | 'never' | 'read'} tier
 * @property {string} [pref] the PREFS row it is (the bound ones)
 * @property {string} [reason] never rows: why
 */

/** @type {readonly SettingRow[]} every Settings row and agent row, each with its one tier */
export const SETTINGS_MAP = Object.freeze(
	Object.entries(MAP_LINES).flatMap(([section, lines]) =>
		lines.map((line) => {
			const [id, tier, ...rest] = line.split(' ');
			const tags = rest.filter((w) => /^[=@!]\S/.test(w));
			const label = rest.filter((w) => !tags.includes(w)).join(' ');
			const tag = (/** @type {string} */ c) => tags.find((w) => w[0] === c)?.slice(1);
			const pref = tag('=');
			const why = tag('!');
			return Object.freeze({
				id,
				name: tag('@') ?? pref ?? prefKey(label),
				label,
				section,
				tier: /** @type {SettingRow['tier']} */ (tier),
				...(pref ? { pref } : {}),
				...(why ? { reason: NEVER_WHY[why] } : {})
			});
		})
	)
);

/** the Settings pages, as a list filter says them @returns {string[]} */
export const settingSections = () => [...new Set(SETTINGS_MAP.map((r) => prefKey(r.section)))];

/** the table row a name says (its name, its label, or the PREFS row it is), or null: never the nearest one @param {unknown} name @returns {SettingRow | null} */
export function findSetting(name) {
	const k = prefKey(name);
	if (!k) return null;
	return SETTINGS_MAP.find((r) => r.name === k) ?? SETTINGS_MAP.find((r) => prefKey(r.label) === k || r.pref === k) ?? null;
}

/** the rows of one Settings page (by its name as a filter says it) @param {string} section */
export const sectionRows = (section) => SETTINGS_MAP.filter((r) => prefKey(r.section) === section);

/** edit distance of two short keys (both capped at 60) @param {string} a @param {string} b */
function editDistance(a, b) {
	let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		prev = cur;
	}
	return prev[b.length];
}

/** how near a row is to a name, higher is nearer @param {string} k @param {SettingRow} r */
function nearness(k, r) {
	const words = new Set(k.split('_').filter(Boolean));
	const keys = [r.name, prefKey(r.label)];
	let best = 0;
	for (const key of keys) {
		const theirs = key.split('_').filter(Boolean);
		let shared = 0;
		for (const w of theirs) if (words.has(w) || [...words].some((m) => m.length > 2 && (w.startsWith(m) || m.startsWith(w)))) shared++;
		const score = shared * 10 + (key.includes(k) || k.includes(key) ? 8 : 0) - editDistance(k, key) / Math.max(k.length, key.length, 1);
		best = Math.max(best, score);
	}
	return best;
}

/** the 5 rows nearest a name, nearest first: {name, tier} only (the answer stays small) @param {unknown} name */
export function closestSettings(name) {
	const k = prefKey(name);
	return SETTINGS_MAP.map((r, i) => ({ r, i, s: nearness(k, r) }))
		.sort((x, y) => y.s - x.s || x.i - y.i)
		.slice(0, 5)
		.map(({ r }) => ({ name: r.name, tier: r.tier }));
}

// The surfaces no question can open, by the words a name would use. Read only AFTER the allow-list and the tier table
// missed, and only to say WHY: a name that matches nothing here is refused just the same.
const NEVER = /** @type {[RegExp, string][]} */ ([
	[/privacy|telemetry|error_report|crash|analytics|diagnostic|tracking/, 'privacy'],
	// voice-hf-core: hands-free and its headphones switch open or widen the microphone: a permission answer, never a row
	[/consent|permission|grant|revoke|guide_marks|allowed_app|hands_?free|headphone|microphone|(^|_)mic(_|$)/, 'consent and permission answers'],
	[/safety|comfort|vr|headset|vignette|photosens|flash|seizure|block|mute|kick|role/, 'safety'],
	[/sign_?in|log_?in|account|password|passkey|email|profile/, 'sign-in and account'],
	[/api_key|key|token|provider|assistant|voice|speech|generation|\bai\b|^ai_|_ai$/, 'AI keys and providers'],
	[/connected_app|connector|connection|(^|_)connect(_|$)|relay|server|signal|stun|turn_server|peer|invite|join/, 'connection and connected apps'],
	[/shar(e|ing)|publish|gallery|export/, 'sharing and publishing'],
	[/pay|billing|subscription|credit|purchase/, 'payment'],
	// moment-capture-controls: the logo drawn into a clip, and recording the game view (the last seconds, a Start / Stop
	// take, its quality), are the person's. LAST, so a name the rows above already answer keeps its own reason; the
	// surfaces are existing ones, so NEVER_SURFACES is unchanged. `logo` is a whole word ("logout" is not a logo).
	[/(^|_)logos?(_|$)|watermark/, 'sharing and publishing'],
	[/moment|record|capture/, 'privacy']
]);

/** 114-docs-page: the refused surfaces by name, in this order (scripts/ai-can-do.mjs lists them on the public page) */
export const NEVER_SURFACES = Object.freeze([...new Set(NEVER.map(([, surface]) => surface))]);

/** the refused surface a name belongs to, or '' @param {unknown} name @returns {string} */
export function neverSurface(name) {
	const k = prefKey(name);
	if (!k) return '';
	// 114: a row of the table answers by its own tier, so a word inside its label ("Share materials", "Peer hands",
	// "Include VR button") never makes it a refused surface
	const row = findSetting(k);
	if (row) return row.tier === 'never' ? row.reason ?? 'never' : '';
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
		default: row.default,
		...(row.effect ? { effect: row.effect } : {}),
		...(value === undefined ? {} : { value })
	};
}

/** what stays out, said once in every list */
export const PREFS_NEVER_NOTE =
	'Never, not even with a question: privacy, safety, consent and permission answers, sign-in, account, AI keys, connection, connected apps, sharing, publishing and payment. Every Settings row has one tier (ask once, prepare, never, read): a Settings page name lists them.';

/**
 * The list as a narrow answer: {count, summary, items, more}. One page holds every row (there are 23).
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

// ---------------------------------------------------------------- 114 row (4): PREPARE (the person presses Apply)
// Behind the flag `ai-prepare-card` (localStorage `flag:ai-prepare-card` = `on`; absent = off: a prepare row answers
// "prepare is not on yet"). The agent fills the change; a card on the person's own screen shows it; ONLY the person's
// press on Apply writes it (prepareCard.js). The words are master Q2, verbatim, in ONE table: PREPARE_WORDS.

/** the flag's storage key: 'on' turns the card on (dev, tests); absent = off */
export const PREPARE_FLAG_KEY = 'flag:ai-prepare-card';
/** how long the card stays when nobody presses (master Q2: 10 minutes), ms */
export const PREPARE_TTL_MS = 10 * 60 * 1000;

/** master Q2, verbatim (the owner's OK on these words is relayed by claude:2 before the card merges) */
export const PREPARE_WORDS = Object.freeze({
	prompt: '<agent name> prepared a change: <row> from <old> to <new>. Apply it?',
	apply: 'Apply',
	notNow: 'Not now',
	waiting: 'waiting for the person'
});

/** a value as the card says it @param {any} v */
const cardValue = (v) => (v === true ? 'on' : v === false ? 'off' : String(v));

/** the card's one line @param {string} agent @param {string} row @param {any} old @param {any} now */
export const prepareText = (agent, row, old, now) =>
	PREPARE_WORDS.prompt.replace('<agent name>', agent).replace('<row>', row).replace('<old>', cardValue(old)).replace('<new>', cardValue(now));

/** the prepare rows an app can fill today: the names table's prepare rows @type {readonly Pref[]} */
export const PREPARE_PREFS = Object.freeze(PREF_TABLE.filter((p) => p.tier === 'prepare'));

/** a prepare row an app can fill, by its map name @param {string} name */
export const findPreparePref = (name) => PREPARE_PREFS.find((p) => p.name === name) ?? null;
