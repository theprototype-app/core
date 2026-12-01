// Roadmap 107 T0 — the connector's tool FAMILIES as the tab needs them: family → action → the app's own tool.
// The claude.ai connector lists `set_look {action: "material"}` where the app answers `set_material`
// (tools/agent/src/catalog.js CONNECTOR_FAMILIES groups them, the Worker turns a call back), so the help answer
// (toolHelp.js) must know the same table to be asked the way the listing is written. A COPY, kept in step by
// tests/unit/toolHelp.test.js (the published agent package cannot import the app, nor the app the package).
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
