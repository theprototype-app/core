// Roadmap 107 T0 — the connector's tool FAMILIES as the tab needs them: family → action → the app's own tool.
// The claude.ai connector lists `set_look {action: "material"}` where the app answers `set_material`
// (the Worker turns a call back), so the help answer (toolHelp.js) is asked the way the listing is written.
// 2.0 AGEN-40: THIS IS THE ONE TABLE. The app owns the tools, so it owns which action runs which tool: the catalog
// generator (scripts/agent-tool-catalog.cjs) reads FAMILY_ACTIONS + FAMILY_BATCH and writes them into
// tools/agent/catalog.json (connector.families, connector.batch), where the agent package and the Worker read them.
// A new action is written here, once; a family's title and summary are the package's (catalog.js FAMILY_TEXT).
// The order of a family's actions is the listing's order, and a tool with two actions is said by its first.
// Imports NOTHING.

/** @type {Readonly<Record<string, Readonly<Record<string, string>>>>} */
export const FAMILY_ACTIONS = Object.freeze({
	create_shape: { lathe: 'create_lathe', tube: 'create_tube', extrude: 'extrude_shape', mesh: 'create_mesh', text: 'create_text', import: 'import_shape', path: 'create_path', vector: 'create_vector', loft: 'create_loft', from_image: 'create_vector', shapes: 'create_shapes' }, // 108 M3: loft; 110 row 3: from_image (create_vector's trace)
	edit_shape: { params: 'set_geometry', mesh: 'edit_mesh', update: 'update_mesh', duplicate: 'duplicate', pivot: 'set_pivot', pivot_group: 'create_pivot', simplify: 'simplify_mesh', align: 'align_objects', boolean: 'boolean_objects', convert: 'convert_to_mesh', check: 'check_shapes', bones: 'create_bones', deform: 'deform_shape', form: 'shape_form' }, // 107b-small: align, boolean, convert; 108 M3: check; 96 R1: bones
	set_look: {
		material: 'set_material',
		list_materials: 'list_materials',
		get_material: 'get_material',
		shader: 'create_shader',
		edit_shader: 'edit_shader',
		assign_shader: 'assign_shader',
		shader_nodes: 'describe_shader_nodes',
		shader_preview: 'preview_shader', // 108 M2
		shader_code: 'shader_code',
		shader_glsl: 'shader_glsl',
		post: 'set_post',
		get_post: 'get_post',
		post_graph: 'create_post_graph',
		unwrap: 'uv_unwrap',
		uv: 'set_uv',
		uv_islands: 'uv_islands', // 108 V1
		uv_transform: 'transform_uv', // 108 V1
		sky: 'set_sky',
		light: 'set_light',
		environment: 'get_environment',
		quality: 'set_quality',
		preset: 'set_look_preset',
		bake: 'bake_light'
	},
	run: { inspect: 'inspect_runtime', validate: 'validate_scene', logs: 'logs', photo: 'take_photo', ui: 'ui_state', stats: 'scene_stats', debug: 'flow_debug', play: 'play_mode', press: 'press_game', record: 'perf_recording', tree: 'ui_tree', point: 'point_at', assistant: 'assistant_task', say: 'chat_say' }, // 113-consent row 5: say; 107b-nodes: debug; 107b-play: play, press; 107b-perf: record; 108 U1: tree, point; 108 A1: assistant
	assets: { search: 'search_assets', place: 'place_asset', prefab: 'prefab', image: 'add_image', upload: 'upload_asset', fonts: 'list_fonts', reference: 'edit_reference' }, // 110: reference = a reference image's place, scale and level
	effects: { terrain: 'terrain', scatter: 'scatter', water: 'water', particles: 'create_particles', sound: 'place_sound', music: 'set_music' },
	hud: { create: 'create_hud', list: 'list_hud', update: 'edit_hud', panel: 'hud_panel', select: 'select_hud' }, // 107b-nodes: select
	game_setup: {
		spawn: 'place_spawn',
		play_camera: 'set_play_camera',
		levels: 'set_levels',
		portal: 'set_portal',
		checkpoint: 'set_checkpoint',
		loading: 'set_loading',
		npc: 'set_npc',
		title: 'set_title_screen',
		pause: 'set_pause_menu',
		saves: 'set_save_slots',
		dialogue: 'set_dialogue'
	},
	// 107b-timeline
	timeline: { list: 'list_sequences', create: 'create_sequence', edit: 'edit_sequence', keys: 'key_object', clips: 'list_clips', play: 'play_clip', clip_file: 'edit_clip', open: 'show_timeline' }
});

/** family → the key of its BATCH (called as `{<key>: [...]}` with no action; mcp-shapes). The key is in FAMILY_ACTIONS
 * too, as the action that names the batch tool. @type {Readonly<Record<string, string>>} */
export const FAMILY_BATCH = Object.freeze({ create_shape: 'shapes' });

// result-hints-profile (7 Dec 2026): THE CALLER'S TOOL LIST, for the hints a tool's ANSWER carries. The agent package
// lists a short profile (`--tools basic`, `--tools compact`) and tells its page once at connect which names it listed
// (tpAgent.setListing, an agent page only: a person's tab never has one, so every answer there is byte-unchanged). A hint
// that names a tool is built with sayCall / sayTool where it is written (the name is DATA, never found by scanning the
// finished text): a listed name stays; in compact a family member is said the listing's way (`set_look {action:
// 'material'}`); else the listed alternative, else "a tool that is not in this profile" and the call's answer gains
// `notInProfile` (agentCore). A COPY of tools/agent/src/toolProfile.js ALTERNATIVE / NOT_IN_PROFILE (toolSay.test).
/** the listed tool that answers where an unlisted one would be named */
export const ALTERNATIVE = Object.freeze({ where_are_users: 'status (its peers: name, selection, latest ping)' });
export const NOT_IN_PROFILE = 'not in this profile: ask the person to connect with --tools full';
export const UNLISTED_WORDS = 'a tool that is not in this profile';

/** @type {{profile: 'basic' | 'compact', tools: Set<string>} | null} null = the full list (nothing is rewritten) */
let listing = null;
let gaps = 0;

/**
 * The agent package's listing for this page: {profile, tools: the names it listed}. Anything else (full, a bad value)
 * clears it. @param {any} l @returns {{profile: string, tools?: number}}
 */
export function setCallerListing(l) {
	const profile = l && typeof l === 'object' ? String(l.profile ?? '') : '';
	if ((profile !== 'basic' && profile !== 'compact') || !Array.isArray(l.tools)) {
		listing = null;
		return { profile: 'full' };
	}
	listing = { profile, tools: new Set(l.tools.slice(0, 500).map((/** @type {any} */ n) => String(n).slice(0, 64))) };
	return { profile, tools: listing.tools.size };
}

/** the listing set at connect, or null (full) */
export const callerListing = () => listing;

/** the agent side hears the host's answer said "not in this profile": the call's answer gains notInProfile (agentCore) */
export function noteProfileGap() {
	gaps++;
}

/** a family member said the listing's way (first action naming it), when that family is listed @param {string} tool */
function familyWording(tool, l = listing) {
	if (!l) return null;
	for (const [family, actions] of Object.entries(FAMILY_ACTIONS)) {
		if (!l.tools.has(family)) continue;
		for (const [action, t] of Object.entries(actions)) if (t === tool) return family + " {action: '" + action + "'}";
	}
	return null;
}

/**
 * A call a hint names, said for this caller's list: `tool + rest` when the tool is listed (and always on a page with no
 * listing), the family wording + rest in compact, else the alternative / the unlisted words (rest is dropped: its
 * fields belong to a tool the caller cannot see). @param {string} tool @param {string} [rest] e.g. ' {flow: "<id>"}'
 */
export function sayCall(tool, rest = '') {
	return sayFor(listing, tool, rest, () => gaps++);
}

/** sayCall over an explicit listing (no shared state) @param {any} l @param {string} tool @param {string} rest @param {() => void} onGap */
function sayFor(l, tool, rest, onGap) {
	if (!l || l.tools.has(tool)) return tool + rest;
	const fam = familyWording(tool, l);
	if (fam) return fam + rest;
	const alt = /** @type {Record<string, string>} */ (ALTERNATIVE)[tool];
	if (alt && l.tools.has(alt.split(' ')[0])) return alt;
	onGap();
	return UNLISTED_WORDS;
}

/**
 * relay-listing-percall: ONE relayed call's own listing, passed through the call (no swap of the page's listing, so two
 * relayed calls in flight at once each word their hints for their own caller). `l` as cleanListing reads it (or null =
 * the full list). Resolves {sayTool, sayCall, gap()}; gap() = a hint said "not in this profile".
 * @param {{profile: 'basic' | 'compact', tools: string[]} | null} l
 */
export function callListing(l) {
	const own = l ? { profile: l.profile, tools: new Set(l.tools) } : null;
	let gap = false;
	const onGap = () => (gap = true);
	return {
		sayTool: (/** @type {string} */ t) => sayFor(own, t, '', onGap),
		sayCall: (/** @type {string} */ t, rest = '') => sayFor(own, t, rest, onGap),
		gap: () => gap
	};
}

/** a tool name in a hint, said for this caller's list @param {string} tool */
export const sayTool = (tool) => sayCall(tool);

/** whether a hint since the last take said "not in this profile" (and reset) */
export function takeProfileGap() {
	const g = gaps;
	gaps = 0;
	return g > 0;
}
