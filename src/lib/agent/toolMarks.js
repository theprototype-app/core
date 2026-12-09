// 2.0 AGEN-42 / AGEN-49 — ONE MARK PER TOOL, written here once (the app owns the tools) and generated into
// tools/agent/catalog.json (`audience`, `permission`) by scripts/agent-tool-catalog.cjs, where the agent package,
// the Worker, the docs and the tests read them. Imports NOTHING.

/**
 * WHO A TOOL IS FOR. A tool with no row is for the `connector` (a remote AI in the person's own tab, and everyone
 * else). `agent page` = only an agent's own page answers it: it loads code into the page, presses the person's own
 * buttons, ends their session, carries a local file, or needs something a person's tab does not hand a remote
 * caller. `local` = the agent CLI's own, never relayed.
 * @typedef {'connector' | 'agent page' | 'local'} ToolAudience
 * @type {Readonly<Record<string, ToolAudience>>}
 */
export const TOOL_AUDIENCE = Object.freeze({
	install_modules: 'agent page',
	pending_offers: 'agent page',
	accept_offer: 'agent page',
	leave: 'agent page',
	connect: 'local',
	import_model: 'agent page',
	import_file: 'agent page',
	playtest: 'agent page',
	open_panel: 'agent page',
	update_panel: 'agent page',
	close_panel: 'agent page',
	list_panels: 'agent page',
	generate_mesh: 'agent page'
});

/** Not for the connector, yet a person's tab does not refuse it by name: it is there only when the person has set up
 * what it needs (generate_mesh: their own provider), so the listing leaves it out and the tab's list decides. */
export const TAB_DECIDES = Object.freeze(['generate_mesh']);

/** @param {string} tool @returns {ToolAudience} */
export const audienceOf = (tool) => TOOL_AUDIENCE[tool] ?? 'connector';

/** the tools a person's tab refuses a remote caller by name (protocol.js CONNECTOR_BLOCKED_TOOLS) */
export const tabRefuses = () => Object.keys(TOOL_AUDIENCE).filter((t) => !TAB_DECIDES.includes(t));

/**
 * WHAT A CALL NEEDS FROM THE PERSON (the owner's tiers, 1 Dec 2026). A tool with no row is `free`: it runs, and it
 * can be undone. `ask once` = the person answers one question on their own screen, per app (Always / This time /
 * No); `prepare only` = the call only prepares: nothing changes until the person (on an agent page, the host)
 * presses, every time. There is no tool for the fourth tier, `never` (sign-in, account, consent and permission
 * answers, connected apps, payment, privacy and safety settings, another person's device).
 * A tool whose calls differ says so: {default, cases: {<when, in words>: tier}}; for a tool with actions the case
 * starts with the action's name. THIS TABLE DESCRIBES, IT DOES NOT ENFORCE: the question is asked by the tool's own
 * code. tests/unit/toolMarks.test.js holds it to the schemas (a tool that takes a confirmId has a row, and a row's
 * tool takes one), so a new question cannot ship unmarked.
 * @typedef {'free' | 'ask once' | 'prepare only'} PermissionTier
 * @typedef {PermissionTier | {default: PermissionTier, cases: Record<string, PermissionTier>}} ToolPermission
 */
export const TOOL_PERMISSION = /** @type {Readonly<Record<string, ToolPermission>>} */ (Object.freeze({
	// delete many / clear
	clear_scene: 'prepare only',
	delete_objects: { default: 'free', cases: { 'more than 10 objects in all, counting what is inside each': 'prepare only' } },
	update_objects: {
		default: 'free',
		cases: {
			'uuid "scene": the session\'s Physics and Play settings, for everyone': 'prepare only',
			'taking more than 10 objects out of view (hidden, scale 0, moved over 100 m)': 'prepare only'
		}
	},
	undo_last: { default: 'free', cases: { 'press: the person\'s own Undo / Redo': 'ask once' } },
	// the whole scene's look
	set_post: 'prepare only',
	set_look_preset: 'prepare only',
	create_post_graph: 'prepare only',
	set_sky: 'prepare only',
	set_light: 'prepare only',
	bake_light: { default: 'free', cases: { 'do: bake': 'prepare only' } },
	create_shader: { default: 'free', cases: { 'scene: true, the default for every object': 'prepare only' } },
	shader_code: { default: 'free', cases: { 'scene: true, the default for every object': 'prepare only' } },
	edit_shader: { default: 'free', cases: { 'the scene default ("scene") or a post graph ("post:…")': 'prepare only' } },
	// this device's own preferences and the person's own screen
	set_quality: 'ask once',
	play_mode: 'ask once',
	press_game: 'ask once',
	chat_say: 'ask once',
	ui_tree: 'ask once',
	assistant_task: 'ask once',
	select_hud: 'ask once',
	show_timeline: { default: 'free', cases: { 'a preview that looks through camera shots (it moves their view)': 'ask once' } },
	screenshot: { default: 'free', cases: { 'a reference image in the picture: its holder, once per image': 'ask once' } },
	show: {
		default: 'ask once',
		cases: {
			'a read (state, list, check)': 'free',
			'guide marks': 'free',
			'publish: the form is filled, never sent': 'prepare only',
			'preference: a row of the prepare tier (a card asks, their Apply changes it)': 'prepare only',
			'layout: applying one over unsaved Code tabs': 'prepare only',
			'fullscreen and popout: a button for the person': 'prepare only'
		}
	},
	// the person's own files and scenes
	files: { default: 'free', cases: { 'delete: a folder with files in it, or with the Deleted bin switched off': 'prepare only' } },
	scene: {
		default: 'free',
		cases: {
			'open or new over unsaved changes, or with others in the session': 'prepare only',
			'versions restore': 'prepare only'
		}
	},
	// another session
	join_session: 'prepare only'
}));

/** the tools with a row whose schema takes no confirmId: the person's press is on a card, not a repeated call */
export const PRESSED_IN_TAB = Object.freeze(['join_session']);

export const PERMISSION_TIERS = Object.freeze(['free', 'ask once', 'prepare only']);

/**
 * A tool's tier; with `when`, the case whose words start with it (an action's name), else the default.
 * @param {string} tool @param {string} [when] @returns {PermissionTier}
 */
export function permissionOf(tool, when) {
	const p = TOOL_PERMISSION[tool];
	if (!p) return 'free';
	if (typeof p === 'string') return p;
	const hit = when ? Object.keys(p.cases).find((c) => c.startsWith(when)) : undefined;
	return hit ? p.cases[hit] : p.default;
}
