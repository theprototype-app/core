// 2.0 D0, the one tool catalog: the set_look family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'set_look',
	actions: {
		material: {
			full: 'set_material',
			title: 'Change materials and textures',
			marks: { destructive: true, openWorld: true },
			actionBrief: 'Colour, roughness, metalness, emissive, opacity and texture maps on many objects; faces = only some faces (the front); from = copy another object\'s whole material onto them. maps = a library image hash or an https URL; cc0 = a free material by name or words ("brown planks"); preset = Wood, Metal, Glass ….',
			description: 'Make objects look finished: colour, roughness, metalness, emissive, opacity and texture maps, on many objects in one call. Maps take a library image hash or an https URL (https only, CORS-enabled, 16 MB, PNG/JPEG/WebP/GIF/AVIF; it becomes a library item first and is re-encoded like an upload; returned in assets). cc0 fetches a free CC0 material by id or name from Poly Haven (its texture names) or ambientCG (ids like "Wood051", "Bricks076", "Metal032", "Ground037"), or by words ("brown planks"); preset applies a named preset: one of Wood, Metal, Plastic, Glass, Stone, Rubber, Fish scales, Neon, Water, or one the person saved (list_materials lists them all). faces gives just those faces their own new material slot, a copy of the slot they wore (look and texture tiling; the answer says which); faces with slot moves them into that slot, which exists (no new slot). from copies another object\'s whole material (every slot, textures and tiling) onto these. One undo step.',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'object uuids (list_scene)' },
					color: { type: 'string', description: 'base colour: hex or a CSS name' },
					roughness: { type: 'number', minimum: 0, maximum: 1 },
					metalness: { type: 'number', minimum: 0, maximum: 1 },
					emissive: { type: 'string', description: 'a steady glow colour: hex or a CSS name (a glow that pulses or changes is a shader)' },
					emissiveIntensity: { type: 'number', minimum: 0, maximum: 100 },
					opacity: { type: 'number', minimum: 0, maximum: 1, description: 'below 1 also turns transparent on' },
					transparent: { type: 'boolean' },
					params: {
						type: 'object',
						description: 'any other material number, e.g. {"clearcoat": 1, "transmission": 0.9, "ior": 1.5} (those need type MeshPhysicalMaterial)'
					},
					pattern: {
						description: 'a procedural albedo texture by name — wood, planks, brick, tiles, marble, stone, concrete, metal, grass, sand, fabric, checker, stripes, noise — or {name, colors: [dark, light], scale, seed, size}; it becomes a library image first'
					},
					noise: {
						type: 'object',
						description: 'a generated noise albedo (instead of pattern): {kind: perlin|simplex|worley|value, scale (cells across, 1-64), octaves (1-8), roughness (0-1), seed, contrast (-100..100), invert, tileable (default true), colors: [low, …, high] (2-5 hex), size (default 1024)}; becomes a library image first. maps.<slot>: {noise: {...}} for another map (maps.normal makes a normal map from the noise as height). The answer lists what it wrote.'
					},
					patternScale: { type: 'number', description: 'with pattern or noise: how many times it repeats across each face (e.g. 4 for a floor)' },
					maps: {
						type: 'object',
						description: 'texture slots, each a library image hash, an https URL, {pattern: name} (a procedural texture), {noise: {kind, scale, octaves, seed, …}} (generated noise), or null to clear',
						properties: {
							albedo: { type: ['string', 'object', 'null'] },
							normal: { type: ['string', 'object', 'null'] },
							roughness: { type: ['string', 'object', 'null'] },
							metalness: { type: ['string', 'object', 'null'] },
							emissive: { type: ['string', 'object', 'null'] },
							ao: { type: ['string', 'object', 'null'] }
						}
					},
					type: {
						type: 'string',
						enum: ['MeshBasicMaterial', 'MeshStandardMaterial', 'MeshPhysicalMaterial', 'MeshPhongMaterial', 'MeshLambertMaterial', 'MeshToonMaterial'],
						description: 'swap the material class first'
					},
					preset: {
						type: 'string',
						description: 'a preset: Wood, Metal, Plastic, Glass, Stone, Rubber, Fish scales, Neon, Water, or a saved one list_materials names'
					},
					cc0: { type: 'string', description: 'a CC0 material by Poly Haven name, ambientCG id ("Wood051", "Bricks076", "Metal032") or words ("brown planks")' },
					slot: {
						type: ['integer', 'string'],
						description: 'which material slot of a multi-material object: its index (0 = first), or its id or name from list_materials (default 0); with faces, the slot those faces move into'
					},
					slotName: { type: 'string', description: 'rename that slot' },
					slotOff: { type: 'boolean', description: 'true: that slot draws the plain default material (its own material is kept); false: its material again' },
					removeSlot: {
						type: 'object',
						description: 'remove that slot; its faces go to slot `to` (index, id or name; default the first other slot). Give nothing else in the call.',
						properties: { to: { type: ['integer', 'string'] } }
					},
					faces: {
						type: 'object',
						description: 'which faces: {"normal": a word or [x,y,z], "angle": 30} (words: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it), {"slot": the faces one material slot draws (index, id or name)}, {"box": {"min": [..], "max": [..]}} (local space), {"indices": [..]} (face numbers: edit_mesh ops: [] or get_material lists them) or {"all": true}; filters AND together'
					},
					from: {
						type: ['string', 'object'],
						description: 'copy the whole material of this object (its uuid): slot i onto slot i, a one-slot look onto every slot; {"object": uuid, "slot": s} copies one of its slots; with slot, only that slot here changes. Nothing else in the call.',
						properties: { object: { type: 'string' }, slot: { type: ['integer', 'string'] } }
					}
				},
				required: ['objects']
			}
		},
		list_materials: {
			full: 'list_materials',
			title: 'Read materials',
			marks: { read: true },
			actionBrief: 'What objects wear: the material slots of each object.',
			description: 'What objects wear: per object its material slots (type, colour, numbers, which maps; on a slot list each slot\'s id and the shader that draws it) and shader, plus the preset names (the starters Wood, Metal, Plastic, Glass, Stone, Rubber, Fish scales, Neon, Water, and any the person saved) and shader keys. Read this before editing.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'object uuids (list_scene)' },
					name: { type: 'string', description: 'only objects whose name contains this' },
					page: { type: 'integer', minimum: 0 },
					limit: { type: 'integer', minimum: 1, maximum: 200 }
				}
			}
		},
		get_material: {
			full: 'get_material',
			title: 'Read one material',
			marks: { read: true },
			actionBrief: 'One object\'s material in full, every slot.',
			description: 'One object\'s material in full: every slot (on a slot list with the face numbers it draws), each map\'s tiling / offset / rotation / size / hash, and its shader graph as text with the uniforms a flow can drive.',
			parameters: {
				type: 'object',
				properties: { object: { type: 'string', description: 'object uuid' }, positions: { type: 'boolean', description: 'also each shader card\'s [x, y]' } },
				required: ['object']
			}
		},
		shader: {
			full: 'create_shader',
			title: 'Give objects a shader',
			marks: { destructive: true },
			actionBrief: 'A node shader on objects, written as text like a flow graph.',
			description: 'Give objects a node shader, written as text like flow graphs: one line per node (id = type {param: value}), one per edge (source[.output] -> target.input), ending at a "surface" node. Example: c = color {value: "#ff8800"}\\nout = surface\\nc -> out.emissive. Call describe_shader_nodes for the types. Each object gets its own copy. Compiler errors come back in the result, per node, and nothing is written; warnings name nodes not wired to the surface (dangling). Name a node for the person with {label: "Glow"} in its params. Returns the graph key and its uniforms (u_<nodeId>_<param>): a flow "setuniform" node on that object drives a float, colour or vector one. scene: true makes the default for every object, which asks the host first.',
			permission: { default: 'free', cases: { 'scene: true, the default for every object': 'prepare only' } },
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'object uuids (list_scene)' },
					text: { type: 'string', description: 'the graph as text' },
					name: { type: 'string' },
					slot: {
						type: ['integer', 'string'],
						description: 'one material slot of a multi-material object (index, id or name from list_materials): that slot gets its own shader; absent = the whole object (every slot without its own)'
					},
					replace: { type: 'boolean', description: 'replace a graph the object already has' },
					scene: { type: 'boolean', description: 'the scene default instead of objects (asks the host)' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		edit_shader: {
			full: 'edit_shader',
			title: 'Edit a shader',
			marks: { destructive: true },
			actionBrief: 'Change a shader graph: params [{node, param, value}] and more.',
			description: 'Change a shader graph: params [{node, param, value}] for values (param "label" names the node for the person in the Shader Editor), add (text: new or replaced nodes, new edges), removeNodes, or text for the whole graph; disconnect deletes wires, move / tidy place the cards (get_material {positions: true} reads them). Errors come back per node (an invalid GLSL expression, the GPU compiler) and nothing changes. Editing the scene default ("scene") or a post graph ("post:…") changes the whole scene\'s look: the host may be asked first (needsConfirm; repeat the call with confirmId). warnings name nodes not wired to the output (they do nothing). Example, a pulsing glow on a graph with out = surface: {"shader": "<uuid>", "add": "t = time\\ns = sin\\ng = color {value: \\"#33ccff\\"}\\nm = multiply\\nt -> s.a\\ng -> m.a\\ns -> m.b\\nm -> out.emissive", "params": [{"node": "g", "param": "label", "value": "Glow colour"}]}.',
			permission: { default: 'free', cases: { 'the scene default ("scene") or a post graph ("post:…")': 'prepare only' } },
			parameters: {
				type: 'object',
				properties: {
					shader: { type: 'string', description: 'the key from create_shader or list_materials (a slot\'s is "<uuid>/<slot id>")' },
					slot: { type: ['integer', 'string'], description: 'with an object uuid as shader: that material slot\'s own shader (index, id or name)' },
					params: {
						type: 'array',
						items: { type: 'object', properties: { node: { type: 'string' }, param: { type: 'string' }, value: {} }, required: ['node', 'param', 'value'] }
					},
					add: { type: 'string', description: 'text: nodes to add or replace and edges to add' },
					removeNodes: { type: 'array', items: { type: 'string' } },
					text: { type: 'string', description: 'the whole graph as text' },
					disconnect: { type: 'array', items: { type: 'string' }, description: 'wires to delete, as the text prints them: "noise -> out.roughness"' },
					move: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								x: { type: 'number' },
								y: { type: 'number' },
								dx: { type: 'number' },
								dy: { type: 'number' },
								near: { type: 'string' }
							},
							required: ['id']
						},
						description: 'cards to move: {id, x, y}, {id, dx, dy} or {id, near}'
					},
					tidy: { type: 'boolean', description: 'lay the graph out in the order its wires flow' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				},
				required: ['shader']
			}
		},
		assign_shader: {
			full: 'assign_shader',
			title: 'Copy or remove a shader',
			marks: { destructive: true },
			description: 'Copy an existing shader graph onto objects (each gets its own copy), or take a shader off with shader: null.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'object uuids (list_scene)' },
					shader: { type: ['string', 'null'], description: 'the key of the graph to copy, or null to remove' },
					slot: {
						type: ['integer', 'string'],
						description: 'one material slot of a multi-material object (index, id or name from list_materials): that slot gets its own shader; absent = the whole object (every slot without its own)'
					}
				},
				required: ['objects', 'shader']
			}
		},
		shader_nodes: {
			full: 'describe_shader_nodes',
			title: 'Look up shader node types',
			marks: { read: true },
			actionBrief: 'The shader node catalog: types, params, inputs, outputs.',
			description: 'The shader node catalog: each type with what it does, its params (which become uniforms), inputs and outputs. UV warps include polarCoordinates, twirl and rotateUV; the glsl node keeps the type wired into a, b and c (float, vec2, vec3, vec4) and returns its declared type.',
			parameters: {
				type: 'object',
				properties: { types: { type: 'array', items: { type: 'string' }, description: 'only these' }, domain: { type: 'string', enum: ['surface', 'post'] } }
			}
		},
		shader_preview: {
			full: 'preview_shader',
			title: 'See a shader on a sample sphere',
			marks: { destructive: false },
			actionBrief: 'A picture of one shader on a sample sphere. Changes nothing.',
			description: 'A picture of one shader graph on a sample sphere (fixed light, plain backdrop, nothing of the scene): shader = a graph key (list_materials / create_shader), object = whatever drives that object, or text = a graph to try BEFORE creating it (same format as create_shader). Changes nothing. Surface graphs only. Each call compiles on the graphics driver: at most 10 compiles a minute per app.',
			parameters: {
				type: 'object',
				properties: {
					shader: { type: 'string', description: 'a graph key: an object uuid, "<uuid>/<slot id>" or "scene"' },
					object: { type: 'string', description: 'an object uuid: the graph that drives it' },
					text: { type: 'string', description: 'a graph as text, not kept' },
					size: { type: 'number', description: 'pixels, 64 to 512 (default 256)' }
				}
			}
		},
		shader_code: {
			full: 'shader_code',
			title: 'Write your own GLSL for a shader',
			marks: { destructive: true },
			actionBrief: 'Your own GLSL on objects (vertex + fragment); use: false = back to the graph.',
			description: 'Write your own GLSL for objects (the Shader editor\'s Your GLSL tab): vertex + fragment, a three.js ShaderMaterial (position, normal, uv, the matrices and cameraPosition are given; uShaderTime is the shared clock; a float / vec2-4 uniform you declare gets a field, set it with uniforms {name: value}). Refused, with nothing changed: any # line (no #define, #include, #extension, #version), a precision line, while / do loops, a for loop without a constant bound, over 4000 characters a stage, or code the graphics driver does not compile in its test. use: false switches back to the graph. At most 10 compiles a minute per app. scene: true makes it the default for every object, which asks the host first.',
			permission: { default: 'free', cases: { 'scene: true, the default for every object': 'prepare only' } },
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 50, description: 'object uuids (list_scene)' },
					slot: { type: ['integer', 'string'], description: 'one material slot (index, id or name)' },
					scene: { type: 'boolean', description: 'the scene default (asks the host)' },
					vertex: { type: 'string', description: 'the vertex stage' },
					fragment: { type: 'string', description: 'the fragment stage: write gl_FragColor' },
					uniforms: { type: 'object', description: 'field values: {name: number or [x, y, z]}' },
					use: { type: 'boolean', description: 'false = back to the graph' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		shader_glsl: {
			full: 'shader_glsl',
			title: 'Read the GLSL a shader compiles to',
			marks: { read: true },
			actionBrief: 'Read the GLSL a shader compiles to, capped, as data.',
			description: 'Read the GLSL a shader graph compiles to (or a graph\'s own GLSL), as data: shader = a graph key (surface or "post:…"), object = whatever drives that object, or text = a graph. Capped at 6000 characters (truncated says so). Changes nothing.',
			parameters: {
				type: 'object',
				properties: {
					shader: { type: 'string', description: 'a graph key' },
					object: { type: 'string', description: 'an object uuid' },
					text: { type: 'string', description: 'a graph as text' },
					domain: { type: 'string', enum: ['surface', 'post'], description: 'with text' }
				}
			}
		},
		post: {
			full: 'set_post',
			title: 'Change the post effects',
			marks: { destructive: true },
			actionBrief: 'The scene\'s post effects (bloom, vignette, tonemapping, grain, godrays, volumetricfog, ao …), matched by id or kind: a repeat does not stack a second bloom.',
			description: 'The scene\'s post effects (bloom, huesaturation, brightnesscontrast, tonemapping, vignette, grain, chromaticaberration, lensflare, godrays, volumetricfog, ao, lut, pixelation, scanlines, dotscreen, antialias {method: traa | smaa} — it replaces the older smaa; get_post lists every param). effects: [{kind, params, enabled, at, remove}], matched to what is there by id or kind, so repeating a call does not stack a second bloom; replace: true drops the rest; the stack order is the order of effect. This changes the whole scene\'s look: the first call returns needsConfirm and the host is asked; repeat it with confirmId. One undo step. The answer says shownHere: false with a reason when this screen does not draw post effects (reason "quality tier" = the device turned them off to keep its frame rate, usual on a phone: the scene keeps them; say so, and offer to ask with set_quality).',
			permission: 'prepare only',
			parameters: {
				type: 'object',
				properties: {
					enabled: { type: 'boolean', description: 'the whole stack on or off' },
					effects: {
						type: 'array',
						maxItems: 24,
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								kind: { type: 'string' },
								params: { type: 'object' },
								enabled: { type: 'boolean' },
								at: { type: 'integer', minimum: 0, description: 'position in the stack' },
								remove: { type: 'boolean' }
							}
						}
					},
					replace: { type: 'boolean' },
					camera: { type: 'string', description: 'a camera\'s own look instead of the scene\'s' },
					mode: { type: 'string', enum: ['append', 'replace'], description: 'camera look: add to the scene look, or replace it' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		get_post: {
			full: 'get_post',
			title: 'Read the post effects',
			marks: { read: true },
			actionBrief: 'The look stack as it is, and every effect kind.',
			description: 'The look stack as it is (effects with ids and params) and every effect kind with its params and ranges.',
			parameters: { type: 'object', properties: { camera: { type: 'string', description: 'a camera\'s own look instead of the scene\'s' } } }
		},
		post_graph: {
			full: 'create_post_graph',
			title: 'Add a custom post effect',
			marks: { destructive: false },
			actionBrief: 'A custom post effect: a preset, or a shader graph as text.',
			description: 'A custom post effect: a preset, or a shader graph as text ending at a "postOutput" node (describe_shader_nodes domain post), added to the look. Changes the whole scene\'s look, so it asks the host first like set_post. Compiler errors come back in the result.',
			permission: 'prepare only',
			parameters: {
				type: 'object',
				properties: {
					preset: { type: 'string' },
					text: { type: 'string' },
					name: { type: 'string' },
					camera: { type: 'string' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		unwrap: {
			full: 'uv_unwrap',
			title: 'Unwrap UVs',
			marks: { destructive: true },
			actionBrief: 'New texture coordinates: smart, box, planar, cylindrical, spherical, seams …',
			description: 'New texture coordinates: smart (flat islands by surface direction, the default), box, planar, cylindrical, spherical, seams (flattened pieces cut at the edges edit_mesh marked as seams; answers islands + problems). faces limits it to those faces and leaves the rest. Use it when a texture smears on a model. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'object uuids (list_scene)' },
					method: { type: 'string', enum: ['box', 'planar', 'smart', 'cylindrical', 'spherical', 'seams'] },
					faces: {
						type: 'object',
						description: 'which faces: {"normal": a word or [x,y,z], "angle": 30} (words: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it), {"slot": the faces one material slot draws (index, id or name)}, {"box": {"min": [..], "max": [..]}} (local space), {"indices": [..]} (face numbers: edit_mesh ops: [] or get_material lists them) or {"all": true}; filters AND together'
					}
				},
				required: ['objects']
			}
		},
		uv: {
			full: 'set_uv',
			title: 'Set texture tiling or face mapping',
			marks: { destructive: true },
			actionBrief: 'Tile, shift or rotate a material slot\'s textures: tiling: 4 = four repeats, tileSize: 0.3 = one repeat is 30 cm.',
			description: 'Tile, shift or rotate a material slot\'s textures (tiling: 4 repeats a floor texture four times; tileSize: 0.3 makes one repeat 30 cm on the object, worked out from its faces). Only that slot moves, even when slots share an image; the answer lists every slot\'s tiling and tileMetres (one repeat\'s size in metres). maps limits it to some texture maps. With faces it maps only those faces instead: they are projected flat so the image fills them once (a label on one side of a box), with tiling / offset / rotation on top; pair it with set_material faces for an image only on that face. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 200, description: 'object uuids (list_scene)' },
					tiling: { type: ['array', 'number'], items: { type: 'number' }, description: '[u, v] or one number' },
					tileSize: {
						type: ['array', 'number'],
						items: { type: 'number' },
						description: 'metres per repeat of the image ([u, v] or one number) instead of tiling: "bricks 30 cm tall"'
					},
					offset: { type: 'array', items: { type: 'number' }, description: '[u, v]' },
					rotation: {
						type: 'number',
						description: 'radians, about the image\'s corner, as the Inspector\'s Rotation row turns it (it shows degrees; the answer gives both)'
					},
					slot: { type: ['integer', 'string'], description: 'material slot: its index (default 0), or its id or name from list_materials' },
					maps: { type: 'array', items: { type: 'string', enum: ['albedo', 'normal', 'roughness', 'metalness', 'emissive', 'ao'] } },
					faces: {
						type: 'object',
						description: 'which faces: {"normal": a word or [x,y,z], "angle": 30} (words: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it), {"slot": the faces one material slot draws (index, id or name)}, {"box": {"min": [..], "max": [..]}} (local space), {"indices": [..]} (face numbers: edit_mesh ops: [] or get_material lists them) or {"all": true}; filters AND together'
					},
					shared: {
						type: 'boolean',
						description: 'an object whose material is shared with copies (duplicates): true retiles every object sharing it; default gives this object its own copy first and retiles only it (the answer says which)'
					}
				},
				required: ['objects']
			}
		},
		uv_islands: {
			full: 'uv_islands',
			title: 'Read UV islands and overlap',
			marks: { read: true },
			actionBrief: 'One object\'s UV islands and their overlap on a slot.',
			description: 'Read how one object\'s texture coordinates are laid out on a material slot, in counts and bounds (never every coordinate): its UV islands (pieces that are separate in UV space), each with its number, triangles, bounds [uMin, vMin, uMax, vMax], centre, area, mirrored triangles and whether it leaves 0..1, and the overlap (the share of the mapped area drawn twice or more, the island pairs that overlap, an island that overlaps itself). At most 20 islands per answer: more = how many are left, from = nextFrom lists them. cannotEdit says why transform_uv would refuse (a mesh too large to sync). To see it: screenshot view "uv".',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'object uuid (list_scene); an imported model reads its first mesh with texture coordinates' },
					slot: { type: ['integer', 'string'], description: 'material slot: its index (default 0), or its id or name from list_materials' },
					from: { type: 'integer', minimum: 0, description: 'the first island to list (an answer\'s nextFrom)' }
				},
				required: ['object']
			}
		},
		uv_transform: {
			full: 'transform_uv',
			title: 'Move, turn, scale or flip a texture mapping',
			marks: { destructive: true },
			actionBrief: 'Move, rotate, scale or flip the mapping of faces or islands, in UV-view numbers.',
			description: 'Move, rotate, scale or flip the texture mapping of some faces or UV islands of one object, the UV editor\'s own edit (one undo step, everyone in the session sees it). Pick faces (as set_uv takes them) or islands (numbers from uv_islands), or neither for the whole slot. Numbers are in the UV view (u right, v up, 1 = the whole image), so the picture on the faces goes the other way: move [0.5, 0] slides the image half its width to the LEFT on the faces; degrees 90 turns the mapping counter-clockwise, so the image on the faces turns clockwise; scale 2 shows twice as much of the image (it looks half as big); flip "u" mirrors it left to right. About the picked corners\' centre unless pivot says [u, v]. A mesh too large to sync is refused before anything changes, with the reason. The answer gives the bounds before and after.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'object uuid (list_scene)' },
					slot: { type: ['integer', 'string'], description: 'material slot: index (default 0), id or name; with faces it narrows them to that slot' },
					faces: {
						type: 'object',
						description: 'which faces: {"normal": a word or [x,y,z], "angle": 30} (words: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it), {"slot": the faces one material slot draws (index, id or name)}, {"box": {"min": [..], "max": [..]}} (local space), {"indices": [..]} (face numbers: edit_mesh ops: [] or get_material lists them) or {"all": true}; filters AND together'
					},
					islands: { type: ['array', 'integer'], items: { type: 'integer' }, description: 'island numbers from uv_islands (same object and slot)' },
					move: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: '[u, v] in UV units' },
					degrees: { type: 'number', description: 'counter-clockwise in the UV view' },
					scale: { type: ['array', 'number'], items: { type: 'number' }, description: 'one number or [u, v]' },
					flip: { type: 'string', enum: ['u', 'v', 'both'] },
					pivot: {
						description: '"center" (default) or [u, v]',
						anyOf: [{ type: 'string', enum: ['center'] }, { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }]
					}
				},
				required: ['object']
			}
		},
		sky: {
			full: 'set_sky',
			title: 'Change the sky and fog',
			marks: { destructive: true },
			actionBrief: 'The sky and the air: preset (daylight, sunset, night, clearsky, starlight …), hdri = a sky image by name (never a URL), background, fog, exposure. "Make it night": preset night.',
			description: 'The sky and the air: a look preset (studio, daylight, sunset, night, classic, clearsky, meadow, sunrise, starlight, photostudio, product, cinematic, stylised), a sky image by name (clearsky, meadow, sunrise, starlight, photostudio; a search_assets HDRI id "cc0:polyhaven/<id>" (fetched into the library once) or "lib:<hash>"; or {hash} of an HDR in the library — upload your own .hdr / .exr with assets upload; never a URL) with rotation, intensity, blur and Sky quality (auto / standard / high / max, plus a minimum), a background colour or {top, bottom} gradient, fog ({color, near, far} in metres; {color, density} for distance fog; {color, density, base, thickness} for ground fog lying from base up over thickness metres; null = none) and exposure. "Make it night": preset night or hdri starlight + a dark fog. Changes the whole scene\'s look, so the host is asked first: it answers needsConfirm, then repeat with confirmId. One undo step.',
			permission: 'prepare only',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					preset: {
						type: 'string',
						description: 'studio, daylight, sunset, night, classic, clearsky, meadow, sunrise, starlight, photostudio, product, cinematic, stylised'
					},
					hdri: {
						type: ['string', 'object', 'null'],
						description: 'a sky name (clearsky, meadow, sunrise, starlight, photostudio), a search_assets HDRI id ("cc0:polyhaven/<id>": fetched into the library once, CC0, credited) or "lib:<hash>", null for none, or {name | hash, rotation (degrees), intensity 0-4, blur 0-1, background (false = light only), quality, minQuality}. A sky file you hold yourself: assets upload gives its hash',
						properties: {
							name: { type: 'string' },
							hash: { type: 'string' },
							rotation: { type: 'number' },
							intensity: { type: 'number', minimum: 0, maximum: 4 },
							blur: { type: 'number', minimum: 0, maximum: 1 },
							background: { type: 'boolean' },
							quality: { type: 'string', enum: ['auto', 'standard', 'high', 'max'] },
							minQuality: { type: 'string', enum: ['standard', 'high', 'max'] }
						}
					},
					background: { type: 'string', description: 'a colour: hex or a CSS name' },
					gradient: { type: ['object', 'null'], properties: { top: { type: 'string' }, bottom: { type: 'string' } } },
					fog: {
						type: ['object', 'null'],
						properties: {
							kind: {
								type: 'string',
								enum: ['linear', 'distance', 'height'],
								description: 'linear = near to far; distance = thickens with distance (density); height = ground fog (density, base, thickness)'
							},
							color: { type: 'string' },
							near: { type: 'number', minimum: 0 },
							far: { type: 'number', minimum: 0 },
							density: { type: 'number', exclusiveMinimum: 0 },
							base: { type: 'number', description: 'ground fog: the height (m) where it is thickest' },
							thickness: { type: 'number', exclusiveMinimum: 0, description: 'ground fog: how far up (m) it thins out' }
						}
					},
					exposure: { type: 'number', minimum: 0.1, maximum: 4 },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		light: {
			full: 'set_light',
			title: 'Change the scene light',
			marks: { destructive: true },
			actionBrief: 'The SCENE\'s own lighting: sun (or null for none), ambient, environment lights and shadowQuality. A lamp or spot is an object: create_objects kind light makes it, update_objects changes it.',
			description: 'The SCENE\'s own lighting, never a lamp (a light with a name and a place is an object: create_objects kind light makes it, update_objects changes it): sun {color, intensity, direction [x,y,z] the light shines (y below 0)} or null for none, ambient {sky, ground, intensity} or null, environment lights (directional / point / hemisphere, at most 8): add [{kind, color, intensity, position}], update [{id, …}], remove [ids] (get_environment lists their ids), and shadowQuality (off / basic / soft / far). Changes the whole scene\'s look, so the host is asked first (needsConfirm, then repeat with confirmId). One undo step.',
			permission: 'prepare only',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					sun: {
						type: ['object', 'null'],
						properties: {
							color: { type: 'string' },
							intensity: { type: 'number', minimum: 0 },
							direction: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
						}
					},
					ambient: { type: ['object', 'null'], properties: { sky: { type: 'string' }, ground: { type: 'string' }, intensity: { type: 'number', minimum: 0 } } },
					add: {
						type: 'array',
						maxItems: 8,
						items: {
							type: 'object',
							properties: {
								kind: { type: 'string', enum: ['directional', 'point', 'hemisphere'] },
								groundColor: { type: 'string' },
								color: { type: 'string' },
								intensity: { type: 'number', minimum: 0 },
								position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
							}
						}
					},
					update: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string' },
								groundColor: { type: 'string' },
								color: { type: 'string' },
								intensity: { type: 'number', minimum: 0 },
								position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
							}
						}
					},
					remove: { type: 'array', items: { type: 'string' } },
					shadowQuality: {
						type: 'string',
						enum: ['off', 'basic', 'soft', 'far'],
						description: 'the scene\'s shadows for everyone: off, basic (the default), soft (softer edges), far (soft + the sky sun casts sharp near and far, out to 300 m; none past that); a phone or headset may draw less (get_environment says shadowQualityDrawnHere)'
					},
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		environment: {
			full: 'get_environment',
			title: 'Read the sky and light',
			marks: { read: true },
			actionBrief: 'Read the scene\'s sky and light.',
			description: 'Read the scene\'s sky and light: the preset, the sky image and its quality, background, fog, exposure, the sun and ambient, the environment lights (ids for set_light), the light objects (uuid, shadows) and the spawn / opening view; plus the preset and sky names. Read this before changing the look.',
			parameters: { type: 'object', properties: { names: { type: 'boolean', description: 'false = leave out the preset and sky name lists' } } }
		},
		quality: {
			full: 'set_quality',
			title: 'Ask for higher quality on this device',
			marks: { destructive: true },
			actionBrief: 'Ask the person to change THIS device\'s quality (high, medium, low, auto; hold; full). They are asked on their own screen, once per app; never anyone else\'s device or the scene.',
			description: 'Ask the person to change THIS device\'s quality (their Settings ▸ Scene ▸ Performance ▸ Quality preset, the quality chip\'s hold and the notice\'s Keep full quality). Use it when set_post / get_post / screenshot say shownHere false or postEffects "unavailable" with reason "quality tier": a phone turns post effects off to keep its frame rate. The person is asked on their own screen, once per app (Always / This time / No: the same question as show {preference}); nothing changes until they allow, nothing changes on anyone else\'s device, nothing goes into the scene. The first call returns needsConfirm; call again with confirmId (and wait) for the answer. After their yes later calls just apply, each shown on their screen with Undo. level: high (full quality, post effects on), medium, low (lightest, for a struggling device), auto (the device decides), hold (keep the level it is at now), full (keep full quality, no automatic lowering, until the page reloads), restore (put back what it was before you asked; no question). Suggest it out loud first: "Your phone hides the glow to stay smooth; shall I ask it for high quality?"',
			permission: 'ask once',
			parameters: {
				type: 'object',
				properties: {
					level: { type: 'string', enum: ['high', 'medium', 'low', 'auto', 'hold', 'full', 'restore'] },
					reason: { type: 'string', description: 'a few words for the card, e.g. "so the portal glow shows"' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		},
		preset: {
			full: 'set_look_preset',
			actionBrief: 'A pro look in one step: preset product, cinematic or stylised sets sky, light, exposure and post effects together. Replaces the scene\'s post effects.',
			description: 'A pro look in one step: preset product (Product shot: studio light, clean AO, neutral tone mapping), cinematic (low sun, volumetric fog, god rays, lens flare, film grain, ACES) or stylised (bright sky, punchy colour, AgX). Sets the sky + light, exposure, tone mapping and the post effects together as ONE undo step, saved in the scene; each device draws its own share (a phone marches less fog, a headset leaves fog / god rays / lens flare out). Replaces the scene\'s post effects. Changes the whole scene\'s look: the first call returns needsConfirm and the host is asked; repeat it with confirmId.',
			permission: 'prepare only',
			parameters: {
				type: 'object',
				properties: {
					preset: { type: 'string', enum: ['product', 'cinematic', 'stylised'] },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				},
				required: ['preset']
			}
		},
		bake: {
			full: 'bake_light',
			actionBrief: 'Bake light (Pro look): AO and bounced light for objects that do not move. do: bake, status, cancel, clear, strength.',
			description: 'Bake light (Pro look): soft shadows in corners (AO) and light bouncing off walls, worked out once for every object that does not move (no physics body that moves, no flow or clip animation) and saved with the scene — everyone sees it, it undoes as one step. do: bake (the default; runs on this device, takes seconds; asks the host first like set_post), status (read: baked?, stale = things moved since, notes such as objects with overlapping UVs that got AO only), cancel, clear (remove it), strength (light 0-3, ao 0-1). quality: draft, normal, high. Bake AFTER the layout is final; bake again when status says stale. wait: seconds to wait for the result (default 60, max 120).',
			permission: { default: 'free', cases: { 'do: bake': 'prepare only' } },
			parameters: {
				type: 'object',
				properties: {
					do: { type: 'string', enum: ['bake', 'status', 'cancel', 'clear', 'strength'] },
					quality: { type: 'string', enum: ['draft', 'normal', 'high'] },
					light: { type: 'number', minimum: 0, maximum: 3, description: 'do strength: bounce light strength (1 = as baked)' },
					ao: { type: 'number', minimum: 0, maximum: 1, description: 'do strength: corner shadow strength' },
					confirmId: {
						type: 'string',
						description: 'the id a needsConfirm answer gave: repeat the call with it to get the host\'s answer and apply. If they answer This session or Always, later calls of that kind apply at once (allowedFor)'
					},
					wait: { type: 'number', description: 'with confirmId: seconds to wait for the answer (up to 60)' }
				}
			}
		}
	}
};
