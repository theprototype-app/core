// 2.0 D0, the one tool catalog: standalone tools (session).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{
		name: 'playtest',
		title: 'Play the game as a test player',
		marks: { destructive: false },
		description: 'Play the game as a virtual player in YOUR OWN Play (agent page only; it never moves a person): walk a path, look at a point, click or grab an object, press a key or a HUD button, wait. Then it reports which nodes fired, the game state before and after, what the HUD shows and any errors. It fires SOURCES the way a player does (a click reaches On Click nodes); a step on an action node does nothing. Walk points are on the floor; your eye is 1.6 m above them. Clicks and pickups count for real in the shared game, like a person playing.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				steps: {
					type: 'array',
					maxItems: 40,
					description: 'in order, each ONE of: {walk: [[x,y,z], …], speed?} · {look: [x,y,z]} · {click: uuid} · {grab: uuid} · {key: "KeyE", hold?} · {hud: elementId} · {wait: seconds}',
					items: {
						type: 'object',
						properties: {
							walk: { type: 'array', items: { type: 'array', items: { type: 'number' } }, description: 'floor points to walk through' },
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
		name: 'import_model',
		title: 'Import a 3D model',
		marks: { destructive: false },
		description: 'Import a self-contained GLB (binary glTF 2.0, everything embedded, ≤ 25 MB) into the scene through the app\'s own import pipeline (auto-optimize, LOD, budget check). Named nodes are kept as a hierarchy and returned with uuids. One undo step; syncs to every peer; provenance is recorded. Use for models built outside the app (e.g. an img2threejs rebuild exported with named pivots). Materials: standard PBR only — custom shaders do not survive glTF.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				path: { type: 'string', description: 'a local .glb path on the agent\'s machine (the bridge reads it)' },
				data: { type: 'string', description: 'the GLB as base64 (alternative to path/url)' },
				url: { type: 'string', description: 'an http(s) URL of a .glb (the host may block other origins)' },
				name: { type: 'string' },
				position: { type: 'array', items: { type: 'number' }, description: '[x,y,z] metres (local to parent when given)' },
				rotation: { type: 'array', items: { type: 'number' }, description: '[x,y,z] degrees, XYZ order' },
				scale: { description: 'a number or [x,y,z]' },
				parent: { type: 'string', description: 'uuid (or exact name) of the object to parent under' },
				source: { type: 'string', description: 'where the model came from, e.g. "img2threejs from photo campfire.jpg"' },
				licence: { type: 'string', description: 'its licence, e.g. CC0, CC-BY-4.0, "own work"' },
				prompt: { type: 'string', description: 'the request it was made for' }
			}
		}
	},
	{
		name: 'import_file',
		title: 'Import a file',
		marks: { destructive: false },
		description: 'Bring a file made on your machine into the session: PNG / WebP images (≤ 16 MB, metadata stripped), JSON (≤ 2 MB), a .tpanim clip, or a font (TTF / OTF / WOFF / WOFF2 — it becomes a Library font for 3D text). The type is read from the bytes. It lands in the Explorer (folder "Generated" unless `folder`), shared as the person\'s setting allows. Pass the generator\'s input as `spec` and it is saved beside the file as <name>.<generator>.json (e.g. knight.png + knight.pixling.json) so it can be regenerated. An image is also placed in the scene as a card (a plane; `place: false` to skip): `filter: "nearest"` keeps pixel art crisp (default when a spec is given), `frame: {w, h, col, row}` shows one frame of a sprite sheet, `facing: "camera-y"` turns it to face each viewer. One undo step; editors and admins only. Large files: send base64 parts with `chunk: {id, index, total}` (the bridge does this for you with `path`).',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				path: { type: 'string', description: 'a local file on the agent\'s machine (the bridge reads it)' },
				data: { type: 'string', description: 'the file as base64 (or this chunk\'s part of it)' },
				chunk: {
					type: 'object',
					description: 'a chunked upload: every part has the same id; the import runs when the last part arrives',
					properties: { id: { type: 'string' }, index: { type: 'number' }, total: { type: 'number' } }
				},
				name: { type: 'string', description: 'the file name in the Explorer (its extension comes from the bytes)' },
				folder: { type: 'string', description: 'Explorer folder, "A/B" for nested (default "Generated")' },
				spec: { description: 'the generator input (JSON object or string), saved beside the file' },
				spec_path: { type: 'string', description: 'the spec as a local .json file (the bridge reads it)' },
				generator: { type: 'string', description: 'names the spec file, default "pixling"' },
				place: { type: 'boolean', description: 'images: place a card in the scene (default true)' },
				position: { type: 'array', items: { type: 'number' }, description: '[x,y,z] metres (default: standing on the ground at the origin)' },
				rotation: { type: 'array', items: { type: 'number' }, description: '[x,y,z] degrees' },
				height: { type: 'number', description: 'card height in metres (default 1; width follows the aspect)' },
				width: { type: 'number', description: 'card width in metres (instead of height)' },
				frame: {
					type: 'object',
					description: 'show one frame of a sheet: w/h in pixels, col/row from 0 (row 0 = top)',
					properties: { w: { type: 'number' }, h: { type: 'number' }, col: { type: 'number' }, row: { type: 'number' } }
				},
				filter: { type: 'string', enum: ['auto', 'nearest', 'linear'], description: 'texture filtering (auto = nearest for pixel art)' },
				facing: { type: 'string', enum: ['none', 'camera', 'camera-y'], description: 'billboard: face each viewer (camera-y = turn about Y only)' },
				lit: { type: 'boolean', description: 'shade the card with the scene lights (default unlit, like a sprite)' },
				source: { type: 'string', description: 'where it came from, e.g. "pixling 0.3.1 build specs/knight.json"' },
				licence: { type: 'string', description: 'its licence, e.g. CC0, "own work"' },
				prompt: { type: 'string', description: 'the request it was made for' }
			}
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
		description: 'List the questions the app is asking this page. The ones meant for you (a role offered to you, "share or stash your scene", a proposal to load a session) are answerable: true and list their buttons: answer one with accept_offer. Any other question is answerable: false: it is for a person and stays in the app.',
		audience: 'agent page',
		parameters: { type: 'object', properties: {} }
	},
	{
		name: 'open_panel',
		description: 'Open a floating tool panel in the app for the person you are working for (sliders, selects, buttons, an image preview…). Their changes and button presses come back through wait_for_message as messages of kind "panel" (event change / press, control, value, values); answer with update_panel (new preview, progress, status) and your normal tool calls. The panel never acts by itself. spec = {title, icon?, toolId?, size?: {w}, controls: [...]} (or sections: [{title, controls}] / tabs: [{title, sections}]). A control is {type, id, label, …}: slider {min, max, step, value, unit?} · number {min?, max?, step?, value} · select {options: [string|{value,label}], value} · toggle {value} · colour {value: "#rrggbb"} · text {value, placeholder?} · textarea {value, rows?} · button {label, variant?: "primary"} · image {src: "data:image/png;base64,…", alt, pixelated?, frames?: {cols, rows, fps}} · files {items: [{name}]} · progress {value 0..1 or null, text?} · status {text, tone?: info|ok|warn|error} · table {columns, rows}. Labels are plain text; no password / key / card fields; at most 60 controls, 4 images.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				spec: { type: 'object', description: 'the panel spec (see the tool description)' },
				owner: { type: 'string', description: 'peer id of the person it is for (default: whoever you are working for, else the host)' },
				values: { type: 'object', description: 'starting values by control id (optional)' }
			},
			required: ['spec']
		}
	},
	{
		name: 'update_panel',
		description: 'Change an open panel: values {id: value}, controls {id: {label?, src?, options?, text?, value?, disabled?, …}}, title. Use it to show a new preview image, progress, a status line, or to set a value. Every copy redraws.',
		audience: 'agent page',
		parameters: {
			type: 'object',
			properties: {
				panelId: { type: 'string' },
				values: { type: 'object' },
				controls: { type: 'object', description: 'control id -> the fields to change' },
				title: { type: 'string' }
			},
			required: ['panelId']
		}
	},
	{
		name: 'close_panel',
		description: 'Close one of your panels (for everyone who has a copy).',
		audience: 'agent page',
		parameters: { type: 'object', properties: { panelId: { type: 'string' } }, required: ['panelId'] }
	},
	{
		name: 'list_panels',
		description: 'Your open panels: id, title, owner, shared, current values, control ids.',
		audience: 'agent page',
		parameters: { type: 'object', properties: {} }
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
		basic: true,
		parameters: {
			type: 'object',
			properties: {
				tool: { type: 'string', description: 'a tool name: answers that tool\'s full description and fields instead of the summary' },
				action: { type: 'string', description: 'with tool: one of its actions (set_look "material"); left out = the list of its actions' },
				recipe: {
					type: 'string',
					description: 'a worked build, as tool calls to send: "pause-key", "shared-toggle", "pickup", "once-per-round", "zone-damage", "touch-behaviour", "remembered-state", "library-value" (flow and code), "undo-extrude" (a mesh); "" lists them'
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
