// 2.0 D0, the one tool catalog: standalone tools (session).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{
		name: 'playtest',
		title: 'Play the game as a test player',
		marks: { destructive: false },
		description: 'Play the game as a virtual player in YOUR OWN Play (agent page only; it never moves a person): walk a path, look at a point, click or grab an object, press a key or a HUD button, wait. Then it reports which nodes fired, the game state before and after, what the HUD shows and any errors. It fires SOURCES the way a player does (a click reaches On Click nodes); a step on an action node does nothing. Walk points are on the floor ([x, z] stands on the floor there); your eye is 1.6 m above them. A walk point may be an object (uuid or exact name): you stop `stop` m short of it (default 1), to test a walk-up trigger or a talker. The report also lists the Checkpoint pads reached and the dialogue lines that showed. Clicks and pickups count for real in the shared game, like a person playing.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				steps: {
					type: 'array',
					maxItems: 40,
					description: 'in order, each ONE of: {walk: [[x,y,z] or [x,z] or an object, …], speed?, stop?} · {look: [x,y,z]} · {click: uuid} · {grab: uuid} · {key: "KeyE", hold?} · {hud: elementId} · {wait: seconds}',
					items: {
						type: 'object',
						properties: {
							walk: { type: 'array', items: { anyOf: [{ type: 'array', items: { type: 'number' } }, { type: 'string' }] }, description: 'floor points, or objects (uuid or exact name), to walk through' },
							stop: { type: 'number', description: 'metres short of an object walk point (default 1)' },
							speed: { type: 'number', description: 'walking speed m/s (default 3)' },
							look: { type: 'array', items: { type: 'number' }, description: '[x,y,z] to face' },
							click: { type: 'string', description: 'object uuid' },
							grab: { type: 'string', description: 'object uuid' },
							key: { type: 'string', description: 'a key code: KeyE, Space, ArrowUp …' },
							hold: { type: 'number', description: 'seconds to hold the key (default 0.2)' },
							hud: { type: 'string', description: 'a HUD button element id' },
							wait: { type: 'number', description: 'seconds' }
						}
					}
				},
				stayInPlay: { type: 'boolean', description: 'keep this page in Play afterwards (default: leave Play if the playtest entered it)' }
			},
			required: ['steps']
		}
	},
	{
		name: 'install_modules',
		title: 'Install modules',
		marks: { destructive: false, openWorld: true },
		description: 'Install the modules the other peers in this session run and this page lacks (status().missingModules), from the module gallery. Local to this page; omit ids to install every missing one.',
		audience: 'agent page',
		parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, description: 'module ids; omit for all missing' } } }
	},
	{
		name: 'pending_offers',
		title: 'List questions the app is asking',
		marks: { read: true },
		description: 'List the questions the app is asking this page. The ones meant for you (a role offered to you, "share or stash your scene", a proposal to load a session, a request to take control of an object you hold) are answerable: true and list their buttons: answer one with accept_offer. Any other question is answerable: false: it is for a person and stays in the app.',
		audience: 'agent page',
		parameters: { type: 'object', properties: {} }
	},
	{
		name: 'panels',
		was: ['open_panel', 'update_panel', 'close_panel', 'list_panels'],
		description: 'Your own tool panels in the app, for the person you are working for (sliders, selects, buttons, an image preview…). action = open (a new panel from a spec) | update (change an open one: a new preview image, progress, a status line, a value; every copy redraws) | close (for everyone who has a copy) | list (your open panels: id, title, owner, shared, current values, control ids). The person\'s changes and button presses come back through wait_for_message as messages of kind "panel" (event change / press, control, value, values); answer with panels {action: "update"} and your normal tool calls. The panel never acts by itself. spec = {title, icon?, toolId?, size?: {w}, controls: [...]} (or sections: [{title, controls}] / tabs: [{title, sections}]). A control is {type, id, label, …}: slider {min, max, step, value, unit?} · number {min?, max?, step?, value} · select {options: [string|{value,label}], value} · toggle {value} · colour {value: "#rrggbb"} · text {value, placeholder?} · textarea {value, rows?} · button {label, variant?: "primary"} · image {src: "data:image/png;base64,…", alt, pixelated?, frames?: {cols, rows, fps}} · files {items: [{name}]} · progress {value 0..1 or null, text?} · status {text, tone?: info|ok|warn|error} · table {columns, rows}. Labels are plain text; no password / key / card fields; at most 60 controls, 4 images.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				action: { type: 'string', enum: ['open', 'update', 'close', 'list'] },
				spec: { type: 'object', description: 'open: the panel spec (see the tool description)' },
				owner: { type: 'string', description: 'open: peer id of the person it is for (default: whoever you are working for, else the host)' },
				panelId: { type: 'string', description: 'update / close: the panel (from open or list)' },
				values: { type: 'object', description: 'open: starting values by control id (optional); update: values to set, {id: value}' },
				controls: { type: 'object', description: 'update: control id -> the fields to change ({label?, src?, options?, text?, value?, disabled?, …})' },
				title: { type: 'string', description: 'update: a new title' }
			},
			required: ['action']
		}
	},
	{
		name: 'accept_offer',
		title: 'Answer a question the app asks',
		marks: { destructive: true },
		description: 'Press a button on a pending offer that is answerable: true (see pending_offers). action = the button label; omit for the first button. A question that is not meant for you is refused.',
		audience: 'agent page',
		parameters: { type: 'object', properties: { id: { type: 'string' }, action: { type: 'string' } }, required: ['id'] }
	},
	{
		name: 'what_can_you_do',
		title: 'What can you do here',
		marks: { read: true },
		description: 'Answer "what can you do here?": a short spoken summary of what you can build in this tab, what you cannot do, and example requests. With tool (and action, for a tool that takes one): the FULL description, fields, limits and examples of that one tool. With recipe: a worked build, step by step ("" lists them). Changes nothing.',
		standalone: true,
		everyday: true,
		parameters: {
			type: 'object',
			properties: {
				tool: { type: 'string', description: 'a tool name: answers that tool\'s full description and fields instead of the summary' },
				action: { type: 'string', description: 'with tool: one of its actions (set_look "material"); left out = the list of its actions' },
				recipe: {
					type: 'string',
					description: 'a worked build, as tool calls to send: "pause-key", "shared-toggle", "pickup", "race", "once-per-round", "zone-damage", "touch-behaviour", "remembered-state", "library-value" (flow and code), "undo-extrude" (a mesh), "parametric-part" (a part from a recipe); "" lists them'
				}
			}
		}
	},
	{
		name: 'generate_mesh',
		title: 'Generate a 3D model',
		marks: { destructive: false, openWorld: true },
		description: 'Generate a NEW custom 3D mesh from a text description when no primitive fits (an organic prop, a detailed object, a character). SLOW (~1-3 min) and async — it returns immediately and the mesh appears in the scene when ready. Use sparingly; prefer primitives for simple/blocky shapes.',
		audience: 'agent page',
		when: 'mesh provider',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				prompt: { type: 'string', description: 'what to generate, e.g. "a weathered wooden treasure chest"' },
				name: { type: 'string' },
				position: { type: 'array', items: { type: 'number' }, description: '[x,y,z]' },
				from_picture: {
					type: 'number',
					description: 'build it from a picture attached to this message: 1 = the first. Only when the person wants the picture turned into a 3D object'
				}
			},
			required: ['prompt']
		}
	}
];
