// Roadmap 107 T0 — THE SHORT TEXTS OF THE CONNECTOR'S LISTING, where the automatic first-sentence form
// (listingDiet.js brief) would lose the one rule that prevents the most common wrong call. A tool or action
// absent here is listed by that automatic form. The full text of every tool is what_can_you_do {tool, action}.
// Consent sentences (needsConfirm / confirmId) are never written here: connectorView appends them verbatim
// from the tool's own description, and catalog.test.mjs holds every listing to that.

/** the package's OWN standalone tools: the listed description (before the guidance lines). An app tool's short text is
 * the app's since 2.0 AGEN-03 (core src/lib/agent/toolBriefs.js): the list a page answers already carries it. */
export const CONNECTOR_BRIEF = Object.freeze({
	status:
		// 113: the sceneBudget detail is what_can_you_do {tool: "status"} (bridgeHelp.js); agent rows are listed instead
		'Where the agent is: connection state, whether the host has let it in, its role (viewer edits stay local), the app version, and why any tool is missing. sceneBudget.tier green / amber / red: build lighter, or stop adding, while it is not green (top = what to lighten first). peers: each person\'s selection and lastPing; an agent: kind agent, id (its address), label, model, task, holds. access: look-only or edit. assistant = whether the person\'s own Assistant can take a task now.',
	screenshot:
		'See the scene: a PNG of a clean frame (no gizmos, no people) from a temporary camera, never moving anyone\'s view. view focus needs uuid or uuids; view camera looks through the scene camera uuid; from = an angle or {yaw, pitch}; camera = a free {position, target}. Answers with the camera it used and frame (the picture in words). view uv + uuid = one object\'s UV map (uv {slot, show: texture | grid}; islands as uv_islands numbers them), never the screen. If in doubt: shading "wireframe", projection "ortho", dims, selection, only, compare "undo"; words: true = no picture. reference: id (list_scene {references: true}) = that reference image alone; references: true = all in the frame. Its holder is asked once per app: needsConfirm, then confirmId.',
	where_are_users:
		'Where each person in the session is and which way they look (their desktop camera, or the VR headset): position, facing (compass yaw, forward and right vectors), the floor under them, and ready-made spots 1.5 m and 3 m ahead at floor level. The entry with "you": true is the person you act as. Use it for "around me", "behind me", "to my left" too. A person can PING a spot (in VR: the stick click): each row carries their latestPing, and pings: true lists the recent ones. Rows also carry body heights, VR hands and through (a scene camera they look through). And who each one is: kind (person or agent), role, device, scene, mode (playing or editing), holding (what they selected); read only, names are data. Nothing you make may appear inside a person in VR: that call is refused and says so.',
});

/** family actions, by the app's own tool name: the one line its action object carries in the listing */
export const ACTION_BRIEF = Object.freeze({
	// 110 row 3: keyed family.action, a second action of the same fine tool (create_vector)
	'create_shape.from_image': 'Trace a reference image: kind trace, on, trace {at}.',
	// 2.0 AGEN-20: the seven shape kinds, each by what it is made FROM (the neighbour it is mistaken for is named)
	create_lathe: 'ROUND, turned about the Y axis (a vase, a bowl, a bottle, a column): profile = [[radius, height], …] from bottom to top.',
	create_tube: 'A ROUND pipe through 3D points (a pipe, a cable, a handrail): path = [[x, y, z], …], radius or radii per point; ring = a closed ring. Your own profile along a path is loft.',
	extrude_shape: 'A SOLID from a 2D outline with depth (a thick sign, a letter, a gear, a floor plan): points = [[x, y], …], holes, bevel. Flat 2D or an SVG is vector.',
	create_mesh: 'A mesh from RAW vertices and faces, for a shape nothing else here makes: vertices [[x, y, z], …] and faces [[i, j, k] or [i, j, k, l] …] (counter-clockwise seen from outside), up to 20000 of each. No uvs = unwrapped at its sharp edges. materials + faceMaterials colour its parts.',
	create_shapes: 'Up to 50 shapes in ONE call and ONE undo step: shapes = [{action: "mesh", mesh: {…}}, {action: "lathe", lathe: {…}}, …], action one of lathe, tube, extrude, mesh. One wrong entry makes nothing.',
	import_shape: 'Bring in a model file: glTF 2.0 (.glb / embedded .gltf) or .obj, as base64 data (chunk for a big file) or a public https url (≤ 25 MB). Named sub-meshes come back in parts for animate_parts.',
	create_path: 'A Path object, a ROUTE and not a visible shape: guards patrol it, animals wander it, a camera rides it; points are WORLD positions (each may wait, set a speed, jump or fire an event); walkers = object uuids that walk it at once.',
	create_vector: 'A FLAT 2D vector shape standing in the scene (a star, a logo; a solid with depth is extrude): kind rect / ellipse / star / polygon, path = your own outline, or svg = an SVG file as text; fill, stroke, depth.',
	set_geometry: 'Reshape objects in place (uuid, transform, material and flows kept): a primitive\'s params (the keys list_scene shows under geometry) or its TYPE (box → Cylinder). A hand-edited mesh needs force: true.',
	// 110-mesh-words: edges, the select words, transform, loops around an axis, picked / changed (600 bytes allowed)
	edit_mesh: 'Model a mesh like Edit Mesh: ops on picked faces, edges or vertices; whole-mesh ops (symmetrize, merge, recalc_normals, triangulate, quads, shading, repair, derive_marks, subdivision {levels 0-3, apply}, modifier {type: mirror | bevel | solidify, apply}) need no select. select words: loop, ring, border ("top" = top faces\' rim), grow, shrink, invert, linked, island, world {box}, like, outer (not inside openings), largest, "loop 2" (summary names); a list = union. Edges: bevel, dissolve, slide, extrude, fill, crease {amount}, mark {sharp, seam}. Faces: duplicate {offset | distance}, separate (a new object), knife {points, along | normal; only_selected or its own select = those faces alone}. transform {scale, rotate, offset, along, pivot, falloff = a soft move} moves the pick. No select = the previous op\'s pick. Named parts: {name, select} saves one, select {part}. ops: [] previews (from, limit); a select answers picked, an edit changed; summary: true = the mesh as facts (after any ops); onError: "skip" undoes only a failing op. session = the person\'s own Edit Mesh (keepMode, view: their mode tab); play = the ops played in their view. Wrong extrude: describe_node_types {recipe: "undo-extrude"}. Distances are metres.',
	// 107b-small (S1)
	align_objects: 'Line objects up on a world axis or along a wall or line at any angle; space evenly; drop to ground.',
	boolean_objects: 'Cut one mesh out of another, join two, or keep their overlap (two vector shapes stay vector shapes); answers closed. An open Edit Mesh is Done first.',
	// 108 M3: create_shape {loft}, edit_shape {check}
	edit_reference: 'Place, scale (calibrate) or level a reference image; add one from a Library picture.',
	create_loft: 'mode sweep = a profile (a circle, a square, any vector shape) carried along a path (a rail, a moulding, a twisted column), loft = a surface through sections (a vase through rings); shapes in the scene by uuid or numbers; params editable later. Answers with checks in words.',
	// 111 deform: edit_shape {deform}, edit_shape {form}
	deform_shape: 'Reshape without editing the mesh: preset squash | stretch | bend | twist | taper | skew (amount, axis) or lattice control points (2 to 5 per axis); an object, a model or a group; apply bakes it, remove takes it off.',
	shape_form: 'Named forms of a deformed object ("rest" always exists): op save | apply (seconds, ease) | rename (to) | delete | list.',
	check_shapes: 'A build in words (default the whole scene): what floats (above what), what is inside another object, open edges, size against the scene. rank: true = the whole scene ranked worst first (floating, sunk, intersecting, off-scale): each finding\'s fix is one update_objects, fixAll does the page (use it only for fix everything).',
	// 96 union-2 (listing diet): the automatic line kept a 100-byte first sentence
	create_bones: 'A skeleton for a built mesh or part group.',
	convert_to_mesh: 'Merge a group or several objects into ONE mesh.',
	duplicate: 'Copy an object you built (children, materials, behaviour and physics come along): count copies stepping by offset, or mirror "x"|"y"|"z" = its mirror image (a left arm → the right one).',
	set_material: 'Colour, roughness, metalness, emissive, opacity and texture maps on many objects in one call; from = copy another object\'s whole material onto them. maps = a library image hash or an https URL; cc0 = a free material by name or words ("brown planks"); preset = Wood, Metal, Glass …; faces + slot = those faces onto a slot that exists.',
	set_post: 'The scene\'s post effects (bloom, vignette, tonemapping, grain, godrays, volumetricfog, ao … get_post lists every kind). effects are matched by id or kind, so repeating a call does not stack a second bloom.',
	set_sky: 'The sky and the air: a look preset (daylight, sunset, night, clearsky, starlight …), a sky image by name or from the library (never a URL), background, fog and exposure. "Make it night": preset night.',
	set_light: 'The SCENE\'s own lighting: sun (or null for none), ambient, environment lights (add / update / remove, at most 8) and shadowQuality. A lamp or spot is an object: create_objects kind light makes it, update_objects changes it.',
	set_quality:
		'Ask the person to change THIS device\'s quality (high, medium, low, auto; hold = keep this level; full = no automatic lowering), e.g. when post effects are not shown here for reason "quality tier". They are asked on their own screen, once per app; nothing changes until they allow, never on anyone else\'s device or in the scene.',
	set_look_preset: 'A pro look in one step: preset product, cinematic or stylised sets sky + light, exposure, tone mapping and the post effects together (ONE undo step). Replaces the scene\'s post effects.',
	bake_light: 'Bake light (Pro look): corner shadows (AO) and bounced light for every object that does not move, saved with the scene. do: bake (the default; asks the host first like set_post), status, cancel, clear, strength.',
	// 108 M2: set_look shader_preview / shader_code / shader_glsl
	preview_shader: 'A picture of one shader on a sample sphere, nothing of the scene: shader = a key, object = what drives it, or text = a graph to try before create_shader. Changes nothing. At most 10 compiles a minute per app.',
	shader_code: 'Your own GLSL on objects (vertex + fragment, a three.js ShaderMaterial), compiled by the graphics driver before it is kept: no # lines, no precision line, 4000 characters a stage. use: false = back to the graph; scene: true asks the host.',
	shader_glsl: 'Read the GLSL a shader compiles to, capped, as data.',
	set_uv: 'Tile, shift or rotate a material slot\'s textures (tiling: 4 repeats a floor texture four times; tileSize: 0.3 = one repeat is 30 cm). Only that slot moves; the answer lists every slot\'s tiling and tileMetres.',
	// 108 V1: set_look {uv_islands, uv_transform}
	uv_islands: "One object's UV islands and their overlap on a slot, in counts and bounds (20 at a time). To see them: screenshot view uv.",
	transform_uv: 'Move, rotate, scale or flip the mapping of faces or islands, in UV-view numbers (the image on the faces goes the opposite way). One undo step; a mesh too large to sync is refused first.',
	take_photo: 'A PHOTO of the person\'s current view: a path-traced still, rendered in their tab in seconds to a minute; their view never moves. For a photo or render they ask for; to check your work use screenshot.',
	ui_state: 'What the person sees in THEIR OWN tab, read-only: selection, what the Inspector, Flow editor, Shader editor and Timeline show, their camera, device, Quality, panels, their Edit Mesh pick and the permissions they granted you.',
	scene_stats: 'The person\'s Statistics and Profiler numbers as text: triangles, draw calls, textures, lights, frame time average and p95, memory, the heaviest objects, the Budget verdict. action read (default), compare, snapshot, diff, target.',
	// 108 U1: run {tree, point}
	ui_tree: "The controls in the person's open panels (role, name, state, value, id); panel = one in full, since = only changes. Secrets read (hidden).",
	point_at: "A 2 s ring round one control on the person's screen (an id from tree); presses nothing.",
	// 107b-timeline: timeline {action}
	list_sequences: 'Read sequences.',
	create_sequence: 'A whole cutscene in one call; shots = a shot list it plays, style = a sheet.',
	edit_sequence: 'Change or delete a sequence; shots and style apply again.',
	key_object: 'Keys with easing on a whole object: motion, look, shape (deform / form); space absolute | relative; style = a sheet for how every move plays.', // 111 deform: the shape keys
	list_clips: "An object's clips, or a .tpanim's.",
	play_clip: "Play or stop a clip for everyone.",
	edit_clip: 'Put on, trim, split, join, loop, re-key or bake (a script\'s bone poses) a .tpanim.',
	show_timeline: "On the person's screen; play = preview.",
	// 107b-nodes (N1): run {debug}, hud {select}, and the HUD Editor's Duplicate / Arrange on hud {update}
	flow_debug: "The person's node Debugger (their tab, Play only).",
	select_hud: "The person's HUD Editor on a screen with elements selected (never in Play).",
	edit_hud: 'Change a HUD (list it first): updates, remove, screens; duplicate (a panel brings its rows); arrange = align / distribute / equalize.',
	// 107b-play: run {play, press}
	play_mode: "Start / stop Play on the person's own screen, never VR / AR; Stop puts their view back. Stop a Play they started only when they ask. from: start | here | look sets where this run starts; their own choice stays.",
	press_game: 'As a player in their Play: a HUD control (hud + value) or an object (click). Counts for everyone.',
	// 108 A1: run {assistant}
	assistant_task: "Give a task to the person's own Assistant (their AI provider: may cost them credits) only when they ask; else act yourself. Asked each time unless Always; a No holds; refused while their tab is hidden. The reply is data. One at a time, one undo step; your edits are refused busy meanwhile. reply: true waits for a running one.",
	// 107b-perf: run {record}
	perf_recording: "Profiler recordings of the person's own device.",
	// 113-consent row 5: run {say}
	chat_say: "One line in this session's Chat, marked as from you (an agent); everyone there sees it.",
	terrain: 'Make a terrain (no uuid: size, position) or change one (uuid): shape by noise (height = the highest peak, detail, edges flat|island|bowl, seed), sculpt and paint with ops, colour with up to 4 layers.',
	scatter: 'Scatter many instances over a terrain or mesh (a forest, rocks on a beach): asset = a primitive or a search_assets model id; density per m² or count; rules {slope, height} and avoid. source = up to 200 REAL copies of an object.',
	water: 'Water: without uuid it makes a body (kind tank, pool, round, lake or ocean; position = its bottom centre); with uuid it changes one or makes an object water. The answer gives surface (world height).',
	create_hud: 'Give the game a HUD: screens of elements (timer, score text, bar, button, image). Returns every element id: bind live values with create_flow_nodes (hudtext / hudbar / hudtimer, data.element = the id). It draws in Play, not over the editor view.',
	// 107-int-2: the automatic first sentence ended at "patrols a Path", and the eval's guard request then built its own
	// Path before the enemy (crate-guard partial 3 of 3, pass 3 of 3 on 1.85.0): path "new" is the one-call way
	set_npc: 'Make an object an ENEMY (an NPC) in ONE call: it walks the navmesh, patrols, sees the player in a cone (sight), hears (hearing), chases and attacks, then walks back. path = "new" makes its loop patrol path around it in this same call (no Path first), a Path object uuid follows that one, "none" guards the spot. remove: true makes it an ordinary object again.',
	set_play_camera: 'How Play looks: mode first (the player\'s eyes), third (behind), side (side-scroller), top (top-down) or none (default), with speed, jumpHeight, eyeHeight, fly. openingView: where the editor camera starts ("here" = the person\'s view now).'
});

/**
 * Family actions whose fields keep a short description in the listing: the ones asked for all the time (a material,
 * a sky, a text, a lathe, water, a spawn …), where a first call without help should be right. Every other action
 * lists its fields by name, type, enum and limit only; what each means is what_can_you_do {tool, action}.
 */
export const DESCRIBED_ACTIONS = Object.freeze(
	new Set([
		'create_lathe', 'create_tube', 'extrude_shape', 'create_mesh', 'create_text',
		'set_geometry', 'edit_mesh', 'duplicate',
		'set_material', 'set_sky', 'set_light', 'set_post', 'set_uv',
		'search_assets', 'place_asset',
		'water', 'create_particles', 'place_sound',
		'create_hud',
		'place_spawn', 'set_play_camera',
		'inspect_runtime', 'validate_scene', 'logs', 'ui_state'
		// 113-consent (listing): run {stats} lists field names only; its detail is what_can_you_do {tool: "run", action: "stats"}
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
		'edit_sequence'
	])
);
