// Roadmap 107 T0 — THE SHORT TEXTS OF THE CONNECTOR'S LISTING, where the automatic first-sentence form
// (listingDiet.js brief) would lose the one rule that prevents the most common wrong call. A tool or action
// absent here is listed by that automatic form. The full text of every tool is what_can_you_do {tool, action}.
// Consent sentences (needsConfirm / confirmId) are never written here: connectorView appends them verbatim
// from the tool's own description, and catalog.test.mjs holds every listing to that.
import { CONNECTOR_BRIEF, ACTION_BRIEF } from './catalogTables.js';

/** the package's OWN standalone tools: the listed description (before the guidance lines). An app tool's short text is
 * the app's since 2.0 AGEN-03 (core src/lib/agent/toolBriefs.js): the list a page answers already carries it. */
export { CONNECTOR_BRIEF };

/** family actions, by the app's own tool name: the one line its action object carries in the listing */
export { ACTION_BRIEF };

/**
 * Family actions whose fields keep a short description in the listing: the ones asked for all the time (a material,
 * a sky, a text, a lathe, water, a spawn …), where a first call without help should be right. Every other action
 * lists its fields by name, type, enum and limit only; what each means is what_can_you_do {tool, action}.
 */
export const DESCRIBED_ACTIONS = Object.freeze(
	new Set([
		// 2.0 connector-trim: no connector tool over TOOL_CAP. create_tube, extrude_shape, create_mesh and
		// set_geometry list field names (FIELDS_KEPT); edit_mesh, create_text and every set_look action list none
		// (ASKED_FIRST). What each field means is what_can_you_do {tool, action}.
		'create_lathe',
		'duplicate',
		'search_assets', 'place_asset',
		'water', 'create_particles', 'place_sound',
		'create_hud',
		'place_spawn', 'set_play_camera',
		'inspect_runtime', 'validate_scene', 'logs'
		// 113-consent (listing): inspect {stats} lists field names only; its detail is what_can_you_do {tool: "run", action: "stats"}
	])
);

/** local-tool-compact (Q22): tools whose listing carries no default values (no `default` key, no "(the default)" /
 * "(default 0.5)" in a field's text): the tab applies them either way, and what_can_you_do {tool} says them */
export const NO_DEFAULTS = Object.freeze(new Set(['list_scene']));

/** field descriptions the listing keeps whole, by `tool.field` (the innermost name): the table a first call needs */
export const WHOLE_FIELDS = Object.freeze(new Set(['create_objects.params']));


/**
 * 107b-tier3 — THE THIRD TIER. A rarer (lean) action whose field list would cost at least DIET.askFirst bytes lists NO
 * fields in the connector listing: its one line, its `required` names and any consent field stay; everything else is
 * what_can_you_do {tool, action}, which the family's own text tells the agent to read first. It is automatic, so a new
 * long rare action lands there by itself. An action named here keeps its field names (tier 2) whatever its size: add one
 * only when the eval shows a first call needs the names.
 */
export const FIELDS_KEPT = Object.freeze(
	new Set([
		// edit_shape pivot (nod): with no fields listed the agent read the help, then stopped without the edit (fail 2 of 3 runs, pass 3 of 4 before)
		'set_pivot',
		// timeline edit (intro-cutscene): with no fields listed the agent built a new door and sequence instead of editing the
		// room's own (pass 4 of 7 runs, 5 of 5 before)
		'edit_sequence',
		// 2.0 connector-trim: these had their field texts listed through 1.99; they keep every field name
		'create_tube', 'extrude_shape', 'create_mesh',
		'set_geometry'
	])
);

/**
 * 2.0 connector-trim: actions of a family that would weigh more than TOOL_CAP with their field names listed: they
 * list no fields whatever their size (the third level), and their line says what the action is for.
 */
export const ASKED_FIRST = Object.freeze(
	new Set([
		'edit_mesh', 'create_text', 'simplify_mesh', 'convert_to_mesh', 'settle_objects',
		// set_look, every action: its line names the fields a first call needs
		'set_material', 'set_sky', 'set_light',
		'list_materials', 'get_material', 'create_shader', 'edit_shader', 'assign_shader', 'bake_shader', 'bake_mesh_maps', 'add_relief', 'describe_shader_nodes', 'preview_shader', 'shader_code', 'shader_glsl',
		'set_post', 'get_post', 'create_post_graph', 'uv_unwrap', 'set_uv', 'uv_islands', 'transform_uv', 'get_environment', 'set_quality', 'set_look_preset', 'bake_light'
	])
);
