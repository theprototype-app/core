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
			actionBrief: 'Colour, roughness, metalness, emissive, opacity and texture maps on many objects; faces = only some faces (the front); from = copy another object\'s whole material onto them. maps = a library image hash or an https URL; cc0 = a free material by name or words; preset = Wood, Metal, Glass ….',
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
						description: 'any other material number, e.g. {"clearcoat": 1, "transmission": 0.9, "ior": 1.5} (those need type MeshPhysicalMaterial). relief = real depth: cobbles, bricks, blocks, stone, planks, rooftiles, cracked, panels, hextiles, carved, or {surface or from: normal | color, depth, metres, seed, tint, shadow, cut}, or false'
					},
					pattern: {
						description: 'a procedural albedo texture by name: wood, planks, brick, tiles, marble, stone, concrete, metal, grass, sand, fabric, checker, stripes, noise; offline CC0 photos: cobbles, plaster, thatch, old-planks, cast-concrete, floor-tiles, or {name, colors: [dark, light], scale, seed, size}; it becomes a library image first'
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
							ao: { type: ['string', 'object', 'null'] },
							height: { type: ['string', 'object', 'null'] }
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
		paint: {
			full: 'paint_by_rule',
			title: 'Paint an object by a rule',
			marks: { destructive: true },
			actionBrief: 'Paint a whole object by a rule: edges (wear, rust), cavity (dirt), top (snow), contact (grime where it touches others); uneven = patches.',
			description: 'Paint one object by a rule, on the same paint layer a brush paints (Paint in the UV editor): rule edges = near its outer sharp edges (worn paint, rust, chipped corners), cavity = near its inner sharp edges (dirt, grime, moss in corners), top = faces that look up (snow, dust, moss on top), contact = near the other objects it touches or almost touches (grime under a pot, a rubbed strap). uneven 0 to 1 breaks the paint into patches so wear does not look like an outline (0.5 to 0.8 looks natural; patch = their size in metres). A mesh with clean UVs gets a painted map (the colour map, or roughness / metalness / emissive with channel), one without gets vertex colours (colour only). width = how far from the edge in metres (default 0.05); angle = how sharp an edge must be in degrees (default 30; lower finds softer edges), or for top how far from straight up a face may turn; hardness 0 fades out softly, 1 is a hard border (default 0.3). edges and cavity read only this one mesh. A shared material: shared true paints every object that wears it, otherwise this object gets its own copy first. One undo step; the answer says how much was painted, or why nothing was.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the object uuid (list_scene); a model paints its first mesh' },
					rule: { type: 'string', enum: ['edges', 'cavity', 'top', 'contact'] },
					color: { type: 'string', description: 'paint colour for the colour channel: hex or a CSS name' },
					channel: { type: 'string', enum: ['color', 'roughness', 'metalness', 'emissive'], description: 'default color' },
					value: { type: 'number', minimum: 0, maximum: 1, description: 'roughness or metalness value to paint' },
					opacity: { type: 'number', minimum: 0.01, maximum: 1, description: 'how strong at the most (default 1)' },
					width: { type: 'number', description: 'metres from the edge or the other object, default 0.05' },
					uneven: { type: 'number', minimum: 0, maximum: 1, description: 'break the paint into patches, default 0' },
					patch: { type: 'number', description: 'patch size in metres (default an eighth of the object)' },
					angle: { type: 'number', minimum: 1, maximum: 89, description: 'degrees, default 30' },
					hardness: { type: 'number', minimum: 0, maximum: 1, description: 'default 0.3' },
					erase: { type: 'boolean', description: 'paint the material back to its own value instead' },
					slot: { type: 'integer', minimum: 0, description: 'material slot, default 0' },
					shared: { type: 'boolean', description: 'paint every object sharing the material' }
				},
				required: ['object', 'rule']
			}
		},
		list_materials: {
			full: 'list_materials',
			title: 'Read materials',
			marks: { read: true },
			actionBrief: 'The material slots of each object.',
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
		shader_bake: {
			full: 'bake_shader',
			title: 'Bake a shader into its texture',
			marks: { destructive: true },
			actionBrief: 'Draw a shader into the colour texture, so the look stays without the shader.',
			description: 'Draw the shader of each object (or of one material slot) into that material\'s colour texture, so the look stays after the shader is taken off (assign_shader with shader null). The shader stays on until then. Colour only; parts that depend on the view are baked from one fixed view in front, and time stops at the bake. Needs UVs and no tiling; a desktop only. One undo step per object, everyone sees it.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'object uuids (list_scene)' },
					slot: {
						type: ['integer', 'string'],
						description: 'one material slot of a multi-material object (index, id or name from list_materials); absent = slot 0'
					},
					size: { type: 'integer', minimum: 64, maximum: 1024, description: 'pixels per side (default 1024)' }
				},
				required: ['objects']
			}
		},
		mesh_bake: {
			full: 'bake_mesh_maps',
			title: 'Bake normal and AO maps from a detailed mesh',
			marks: { destructive: true },
			actionBrief: 'Bake a detailed mesh into a lighter one\'s normal and AO maps, or its own AO; to vertices = soft contact shading, no UVs.',
			description:
				'Bake the surface detail of a detailed mesh (`from`: a sculpt or a high-poly model, placed over the target) into the normal and AO maps of each target object (or of one material slot), so the light mesh looks like the heavy one. Without `from`, bakes the target\'s own ambient occlusion (AO only): soft dark creases; around: true lets the objects next to it shade it too (contact shading where parts meet). to "vertices" puts that shading in the vertex colours instead: no UVs needed, tiled textures stay, whole models work (each part shaded by its neighbours), but the mesh needs enough triangles. Rays go along the target surface to the detailed mesh; the distance is found by itself unless given. Needs UVs with no overlap and no tiling; not under a shader; a desktop only; takes seconds. Both maps are one undo step per object, everyone sees it. The detailed mesh stays: hide or delete it after.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 4, description: 'target object uuids (list_scene): the meshes that get the maps' },
					from: { type: 'string', description: 'the detailed object uuid; absent = each target\'s own AO' },
					maps: { type: 'array', items: { type: 'string', enum: ['normal', 'ao'] }, description: 'which maps (default: both with `from`, ao without)' },
					slot: {
						type: ['integer', 'string'],
						description: 'one material slot of a multi-material target (index, id or name from list_materials); absent = slot 0'
					},
					size: { type: 'integer', minimum: 64, maximum: 1024, description: 'pixels per side (default 1024)' },
					samples: { type: 'integer', minimum: 1, maximum: 128, description: 'AO rays per pixel (default 24; more is smoother and slower)' },
					to: { type: 'string', enum: ['map', 'vertices'], description: 'where AO goes (default map)' },
					around: { type: 'boolean', description: 'the objects around it shade it too (default false for map, true for vertices)' },
					reach: { type: 'number', exclusiveMinimum: 0, description: 'metres the soft shading reaches (default a fifth of the radius)' },
					strength: { type: 'number', exclusiveMinimum: 0, maximum: 1, description: 'to vertices: how dark (default 1)' },
					distance: { type: 'number', exclusiveMinimum: 0, description: 'how far (metres) a ray looks for the detailed surface; absent = found by itself' }
				},
				required: ['objects']
			}
		},
		relief: {
			full: 'add_relief',
			title: 'Give a surface a fine relief',
			marks: { destructive: true },
			actionBrief: 'Fine, no depth: weave, grain, leather, stone, hammered, brushed, grit.',
			description:
				'Give objects or whole models a fine surface structure as a normal map (for stones, bricks or planks with real depth use set_material params.relief), sized in real metres on each surface: kind weave (cloth), grain (wood fibres), leather, stone, hammered (metal), brushed (metal), grit. scale = one feature in metres, depth = how deep; both have a usual value per kind. It keeps the material\'s tiling and repeats with it. Needs UVs. A material that already has a normal map is left alone unless replace is true. Objects sharing the material all get it. One undo step per material.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, maxItems: 8, description: 'object uuids (list_scene)' },
					kind: { type: 'string', enum: ['weave', 'grain', 'leather', 'stone', 'hammered', 'brushed', 'grit'] },
					scale: { type: 'number', exclusiveMinimum: 0, maximum: 10, description: 'metres, one thread / pore / dent' },
					depth: { type: 'number', exclusiveMinimum: 0, maximum: 1, description: 'metres' },
					size: { type: 'integer', enum: [256, 512, 1024], description: 'pixels (default: what the scale needs)' },
					slot: { type: ['integer', 'string'], description: 'material slot (index, id or name), default 0' },
					replace: { type: 'boolean', description: 'replace a normal map that is there' }
				},
				required: ['objects', 'kind']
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
			actionBrief: 'A picture of one shader on a sample sphere.',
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
			actionBrief: 'Read the GLSL a shader compiles to.',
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
			actionBrief: 'The scene\'s post effects (bloom, vignette, tonemapping, grain, godrays, volumetricfog, ao …), matched by id or kind: a repeat does not stack.',
			description: 'The scene\'s post effects (bloom, huesaturation, brightnesscontrast, tonemapping, vignette, grain, chromaticaberration, lensflare, godrays, volumetricfog, ao, lut, pixelation, scanlines, dotscreen, antialias {method: traa | smaa}: it replaces the older smaa; get_post lists every param). effects: [{kind, params, enabled, at, remove}], matched to what is there by id or kind, so repeating a call does not stack a second bloom; replace: true drops the rest; the stack order is the order of effect. This changes the whole scene\'s look: the first call returns needsConfirm and the host is asked; repeat it with confirmId. One undo step. The answer says shownHere: false with a reason when this screen does not draw post effects (reason "quality tier" = the device turned them off to keep its frame rate, usual on a phone: the scene keeps them; say so, and offer to ask with set_quality).',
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
			actionBrief: 'The look stack and every effect kind.',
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
		sky: {
			full: 'set_sky',
			title: 'Change the sky and fog',
			marks: { destructive: true },
			actionBrief: 'The sky and air: preset (daylight, sunset, night, starlight …), hdri = a sky by name (never a URL), background, fog, exposure, wind, storm.',
			description: 'The sky and the air: a look preset (studio, daylight, sunset, night, classic, clearsky, meadow, sunrise, starlight, space, photostudio, product, cinematic, stylised), a sky image by name (clearsky, meadow, sunrise, starlight, photostudio; a search_assets HDRI id "cc0:polyhaven/<id>" (fetched into the library once) or "lib:<hash>"; or {hash} of an HDR in the library: upload your own .hdr / .exr with assets upload; never a URL) with rotation, intensity, blur and Sky quality (auto / standard / high / max, plus a minimum), a background colour or {top, bottom} gradient, fog ({color, near, far} in metres; {color, density} for distance fog; {color, density, base, thickness} for ground fog lying from base up over thickness metres; null = none), exposure and wind (still, breeze, windy, strong, storm, or {strength m/s, direction, gust}: new sway, jiggle, plants and particles move in it). "Make it night": preset night or hdri starlight + a dark fog. Changes the whole scene\'s look, so the host is asked first: it answers needsConfirm, then repeat with confirmId. A call with wind, rain or storm is asked on its own, also when the sky was allowed for the session or Always (only the person\'s Allow everything covers it): send preset, fog and exposure in a call of their own when they should not wait for that answer. One undo step.',
			permission: 'prepare only',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					preset: {
						type: 'string',
						description: 'studio, daylight, sunset, night, classic, clearsky, meadow, sunrise, starlight, space, photostudio, product, cinematic, stylised, or a named look (get_environment looks; scene before project before built-in)'
					},
					saveLook: { type: 'string', description: 'also save the resulting look as a scene look by this name (Dusk); alone = save the current look. It saves with the scene and reaches peers' },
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
					groundFade: { type: 'number', minimum: 0, maximum: 1, description: 'how far the ground of a look that has one runs out into the sky: 1 = no line, 0 = a hard edge' },
					storm: {
						type: ['string', 'object', 'null'],
						description: 'lightning and thunder: distant, rolling, violent, off, or {style, fields}; best on a dark sky. One bolt on a trigger = a Lightning node',
						properties: {
							style: { type: 'string', enum: ['distant', 'rolling', 'violent'] },
							intensity: { type: 'number', minimum: 0, maximum: 1 },
							rate: { type: 'number', minimum: 0.5, maximum: 20, description: 'strikes a minute' },
							near: { type: 'number', minimum: 20, maximum: 5000 },
							far: { type: 'number', minimum: 20, maximum: 5000 },
							bolts: { type: 'number', minimum: 0, maximum: 1, description: 'share seen as a bolt; the rest light the clouds' },
							thunder: { type: 'number', minimum: 0, maximum: 1 },
							clouds: { type: 'number', minimum: 0, maximum: 1 },
							color: { type: 'string', description: '#rrggbb' }
						}
					},
					wind: {
						type: ['string', 'object', 'null'],
						description: 'still, breeze, windy, strong, storm; or {strength (m/s), direction (degrees it blows toward: 0 = +x, 90 = -z), gust 0-1} changing only what is given; null = still',
						properties: { strength: { type: 'number', minimum: 0, maximum: 40 }, direction: { type: 'number', minimum: -180, maximum: 180 }, gust: { type: 'number', minimum: 0, maximum: 1 } }
					},
					rain: {
						type: ['object', 'null'],
						description: 'wet surfaces for the whole scene: level 0 dry to 1 downpour, puddles 0-1, seconds to get there (default at once), dry = seconds to dry later; ground under a roof stays dry unless shelter is false. null = none. One object: update_objects set object.wetness',
						properties: {
							level: { type: 'number', minimum: 0, maximum: 1 },
							puddles: { type: 'number', minimum: 0, maximum: 1 },
							seconds: { type: 'number', minimum: 0, maximum: 600 },
							dry: { type: 'number', minimum: 0, maximum: 3600 },
							shelter: { type: 'boolean' }
						}
					},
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
			actionBrief: 'Read the sky, light and named looks.',
			description: 'Read the scene\'s sky and light: the preset, the sky image and its quality, background, fog, exposure, the sun and ambient, the environment lights (ids for set_light), the light objects (uuid, shadows) and the spawn / opening view; plus the preset and sky names and the named looks (looks: name + from scene or project). Read this before changing the look.',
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
			actionBrief: 'Bake light (Pro look): AO and bounced light for objects that do not move, plus light probes for moving ones. do: bake, status, cancel, clear, strength (probes true / false).',
			description: 'Bake light (Pro look): soft shadows in corners (AO) and light bouncing off walls, worked out once for every object that does not move (no physics body that moves, no flow or clip animation) and saved with the scene: everyone sees it, it undoes as one step. do: bake (the default; runs on this device, takes seconds; asks the host first like set_post), status (read: baked?, stale = things moved since, probes = how many light probes light the moving objects, notes such as objects with overlapping UVs that got AO only), cancel, clear (remove it), strength (light 0-3, ao 0-1, probes true / false). probes: moving and animated objects also get the baked bounce light from a grid of light probes the bake makes (default true; false = they keep live light only). quality: draft, normal, high. Bake AFTER the layout is final; bake again when status says stale. wait: seconds to wait for the result (default 60, max 120).',
			permission: { default: 'free', cases: { 'do: bake': 'prepare only' } },
			parameters: {
				type: 'object',
				properties: {
					do: { type: 'string', enum: ['bake', 'status', 'cancel', 'clear', 'strength'] },
					quality: { type: 'string', enum: ['draft', 'normal', 'high'] },
					light: { type: 'number', minimum: 0, maximum: 3, description: 'do strength: bounce light strength (1 = as baked)' },
					ao: { type: 'number', minimum: 0, maximum: 1, description: 'do strength: corner shadow strength' },
					probes: { type: 'boolean', description: 'do bake: also bake light probes for moving objects (default true). do strength: their light on or off' },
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
