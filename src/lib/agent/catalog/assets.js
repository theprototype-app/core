// 2.0 D0, the one tool catalog: the assets family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'assets',
	actions: {
		search: {
			full: 'search_assets',
			title: 'Find assets',
			marks: { read: true, openWorld: true },
			description: 'Find assets to build with, by words and kind: models and prefabs to place, sounds, images, CC0 materials and HDRIs. Searches the shared library, the packs (models, and the sounds of the sound packs: pack:<name>/<file>), your prefabs and Poly Haven. Each result has an id, name, kind, source, licence, size when known, and how to use it. Read-only.',
			parameters: {
				type: 'object',
				properties: {
					query: { type: 'string', description: 'words, e.g. "pine tree", "wooden crate", "campfire crackle"; empty lists everything of the kinds' },
					kinds: { type: 'array', items: { type: 'string', enum: ['model', 'material', 'hdri', 'sound', 'image', 'prefab'] }, description: 'default all' },
					sources: { type: 'array', items: { type: 'string', enum: ['library', 'packs', 'prefabs', 'cc0'] }, description: 'default all' },
					limit: { type: 'integer', minimum: 1, maximum: 40, description: 'default 12' }
				}
			}
		},
		place: {
			full: 'place_asset',
			title: 'Place an asset',
			marks: { destructive: false, openWorld: true },
			description: 'Place a model or prefab found with search_assets, the way dragging it from the Asset Browser does (replicated, one undo step). count + spacing make a row; yaw turns it. Returns the new uuids. A model by URL goes through import_model instead.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: 'string', description: 'an id from search_assets: lib:<hash>, pack:<pack>/<item> or prefab:<id>' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'world metres; the model stands on this point' },
					yaw: { type: 'number', description: 'radians about the up axis' },
					scale: { type: 'number', description: 'a size factor (1 = as authored)' },
					count: { type: 'integer', minimum: 1, maximum: 50, description: 'copies in a row (default 1)' },
					spacing: { type: 'number', description: 'metres between copies (default 2)' },
					name: { type: 'string' }
				},
				required: ['asset']
			}
		},
		prefab: {
			full: 'prefab',
			title: 'Save or place a prefab',
			marks: { destructive: false },
			description: 'Prefabs (stamps): mode "save" keeps objects (with their materials, flows and behaviours) as a prefab in this person\'s library and returns its id; one rigged character keeps its rig, clips and pose. mode "place" puts copies of a prefab into the scene with fresh ids (count + spacing for a row), one undo step. The library (local to this person): list (folders, tags, copies in the scene), tags (tags, or addTags / removeTags), move (prefab or prefabs into folder), rename (name), update (objects = re-save it from them, the person gets an Undo; instances: "update" / "reset" = its copies in the scene follow, one undo step).',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['save', 'place', 'list', 'tags', 'move', 'rename', 'update'] },
					objects: {
						type: 'array',
						items: { type: 'string' },
						maxItems: 200,
						description: 'save: the uuids to keep together; update: re-save the prefab from these'
					},
					name: { type: 'string', description: 'save / rename: the prefab\'s name' },
					prefab: { type: 'string', description: 'place / tags / move / rename / update: the prefab id (prefab:…) or its name' },
					prefabs: { type: 'array', items: { type: 'string' }, description: 'move: several prefabs' },
					tags: { type: 'array', items: { type: 'string' }, description: 'tags: the whole tag list' },
					addTags: { type: 'array', items: { type: 'string' } },
					removeTags: { type: 'array', items: { type: 'string' } },
					folder: { type: 'string', description: 'move: the prefab folder "Kitchen/Chairs" ("" = top level)' },
					instances: { type: 'string', enum: ['update', 'reset'], description: 'update: bring its copies in the scene along (reset drops their overrides)' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					yaw: { type: 'number' },
					count: { type: 'integer', minimum: 1, maximum: 50 },
					spacing: { type: 'number' }
				}
			}
		},
		image: {
			full: 'add_image',
			title: 'Add an image to the library',
			marks: { destructive: false, openWorld: true },
			description: 'Put an image into the shared library (Explorer) and get its hash, for texture slots (update_objects materialParams.map, set_material) and image nodes. Give exactly one source: `url` (https, the site must allow other origins), `data` (base64, also how to pass an image you generated), or `canvas` (draw one from shapes, gradients, checkers and noise: textures, signs, labels). It is re-encoded here, so nothing in the file survives but its pixels. Limits: 16 MB in, 4096 px on the long side (larger is scaled down), a canvas 2048 px and 500 ops. One undo step; editors and admins only.',
			parameters: {
				type: 'object',
				properties: {
					url: { type: 'string', description: 'https address of a PNG, JPEG, WebP, GIF or AVIF' },
					data: { type: 'string', description: 'the image as base64, or this part of it' },
					chunk: {
						type: 'object',
						description: 'a large image in parts: every part has the same id; it is added when the last part arrives',
						properties: { id: { type: 'string' }, index: { type: 'number' }, total: { type: 'number' } }
					},
					canvas: {
						type: 'object',
						description: 'Draw an image from data. Coordinates in pixels from the top left. Ops in order: rect {x,y,w,h,radius?,fill?,stroke?,lineWidth?}, circle {x,y,r,fill?,stroke?}, line {points,closed?,stroke?,fill?,lineWidth?}, text {text,x,y,size?,font: sans|serif|mono,bold?,align?,fill?}, gradient {kind: linear|radial,angle?,stops: [[0,"#111"],[1,"#eee"]]}, checker {cols,rows,colors: [a,b]}, stripes {count,vertical?,colors: [a,b]}, noise {scale,octaves?,seed?,opacity?,colors: [dark,light]} (tiles at the edges). Colours: hex or a CSS name.',
						properties: {
							width: { type: 'integer', minimum: 1, maximum: 2048 },
							height: { type: 'integer', minimum: 1, maximum: 2048 },
							background: { type: 'string', description: 'a colour; omit for transparent' },
							ops: {
								type: 'array',
								maxItems: 500,
								items: {
									type: 'object',
									properties: { op: { type: 'string', enum: ['rect', 'circle', 'line', 'text', 'gradient', 'checker', 'stripes', 'noise'] } },
									required: ['op']
								}
							}
						},
						required: ['width', 'height']
					},
					name: { type: 'string', description: 'the file name in the library' },
					folder: { type: 'string', description: 'library folder, "A/B" for nested (default "Generated")' },
					prompt: { type: 'string', description: 'a generated image: the request it was made for' },
					source: { type: 'string', description: 'where it came from, e.g. the generator' },
					licence: { type: 'string', description: 'its licence, e.g. CC0, "own work"' },
					place: { type: 'boolean', description: 'also place it in the scene as a card (default false)' },
					position: { type: 'array', items: { type: 'number' }, description: 'the card: [x,y,z] metres' },
					height: { type: 'number', description: 'the card: height in metres' }
				}
			}
		},
		upload: {
			full: 'upload_asset',
			title: 'Upload a sound or an HDR sky',
			marks: { destructive: false },
			description: 'Put a SOUND or an HDR SKY you hold as bytes into the library and get its hash: your own generated music or ambience, or a file you fetched yourself (any site — the bytes come from you, so nothing needs the site to allow cross-origin reads). data = base64; a big file goes as chunk: {id, index, total} parts (each a multiple of 4 base64 characters). Sounds: WAV, OGG, MP3, FLAC, M4A or WebM up to 16 MB (decoded once to prove it is audio) → place it with effects sound {asset: hash} or music {asset: hash}. Skies: Radiance .hdr or OpenEXR up to 25 MB, equirectangular (2:1) or a cube map as a cross (4:3, 3:4) or a strip of six faces (6:1, 1:6), which is converted → set_look sky {hdri: {hash}}. The type comes from the bytes, never the name. Images go through image instead. Everyone in the session can pull it by hash.',
			parameters: {
				type: 'object',
				properties: {
					data: { type: 'string', description: 'the file as base64 (or this chunk\'s part of it)' },
					chunk: {
						type: 'object',
						description: '{id, index (from 0), total}: one part of a big file; it lands when the last part arrives',
						properties: { id: { type: 'string' }, index: { type: 'integer' }, total: { type: 'integer' } }
					},
					name: { type: 'string', description: 'a name for the library (the extension comes from the bytes)' },
					folder: { type: 'string', description: 'Explorer folder (default "Sounds" or "Skies")' }
				},
				required: ['data']
			}
		},
		fonts: {
			full: 'list_fonts',
			title: 'List fonts for 3D text',
			marks: { read: true },
			description: 'The fonts 3D text can use: the bundled ones, the Library\'s (uploads and Google fonts, with their licences), and which the scene\'s texts use. Read only.',
			parameters: { type: 'object', properties: {} }
		},
		reference: {
			full: 'edit_reference',
			title: 'Place, scale or level a reference image',
			marks: { destructive: false },
			actionBrief: 'Place, scale (calibrate) or level a reference image; add one from a Library picture.',
			description: 'Change a REFERENCE IMAGE the person laid in the scene (list_scene {references: true} lists them). set = {position [x, y, z], rotation [x, y, z] in DEGREES, width in metres, opacity 0.02-1, visible, locked: true, mode: "ground" (lay it flat) or "view" (stand it up)}. calibrate {a, b, metres} = two PICTURE PIXELS (as screenshot {reference} shows them) that are `metres` apart in the real thing: the picture is resized about a, and outlines traced afterwards come out at true size. level {a, b} = two picture pixels on a line that should be level (a horizon, a floor line; on a plan lying flat: a wall, along X): the picture turns about its own centre; vertical: true = the line should be upright. Pass size as the screenshot answered it. Only the person who holds the reference changes it, in their own tab: for another person\'s the answer says the values to tell them. A locked reference keeps its place and size. add {file, mode} = a NEW reference from a picture already in the Library (its hash, id or name; never a URL), laid in front of the view (ground = flat, view = standing, for a side view); this tab holds it, unshared, and set / calibrate / level in the same call apply to it. The answer carries `changed` (before and after).',
			parameters: {
				type: 'object',
				properties: {
					id: { type: 'string', description: 'the reference (omit when there is one)' },
					set: {
						type: 'object',
						properties: {
							position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
							rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'DEGREES, X / Y / Z' },
							width: { type: 'number', description: 'metres' },
							opacity: { type: 'number' },
							visible: { type: 'boolean' },
							locked: { type: 'boolean' },
							mode: { type: 'string', enum: ['ground', 'view'] }
						}
					},
					calibrate: {
						type: 'object',
						properties: {
							a: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							b: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							metres: { type: 'number' },
							size: { type: 'number' }
						},
						required: ['a', 'b', 'metres']
					},
					level: {
						type: 'object',
						properties: {
							a: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							b: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
							vertical: { type: 'boolean' },
							size: { type: 'number' }
						},
						required: ['a', 'b']
					},
					add: { type: 'object', properties: { file: { type: 'string' }, mode: { type: 'string', enum: ['ground', 'view'] } }, required: ['file'] }
				}
			}
		}
	}
};
