// 2.0 D0, the one tool catalog: the create_shape family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'create_shape',
	batch: 'shapes',
	actions: {
		lathe: {
			full: 'create_lathe',
			title: 'Make a lathed shape',
			marks: { destructive: false },
			actionBrief: 'ROUND, turned about the Y axis (a vase, a bowl, a bottle, a column): profile = [[radius, height], …] from bottom to top.',
			description: 'A lathed (turned) object, always ROUND — vase, bowl, bottle, column, lamp shade: revolve a 2D profile around the Y axis. profile = [[radius, height], …] from bottom to top (radius ≥ 0; start and end at radius 0 to close the bottom / top). Editable afterwards with set_geometry (segments, phiLength). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					profile: {
						type: 'array',
						items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
						minItems: 2,
						maxItems: 200,
						description: '[[radius, height], …] in metres'
					},
					segments: { type: 'integer', description: 'around the axis, 3-128 (default 12; 32+ looks round)' },
					phiStart: { type: 'number', description: 'radians' },
					phiLength: { type: 'number', description: 'radians, default 2π (a full turn)' },
					on: {
						type: 'object',
						description: 'a SIDE VIEW reference: {reference, axis, size, snap} as screenshot {reference} answered it; profile is then PICTURE PIXELS along one side of the outline and axis the x pixel it turns about. It stands on the picture at its scale; no position or rotation. snap: true moves each point onto the nearest edge'
					},
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Euler radians' },
					scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					color: { type: 'string', description: 'hex #rrggbb' },
					parentUuid: {
						type: 'string',
						description: 'uuid of a group (or any object, not a light or camera) to nest under — position / rotation / scale AND the shape\'s own points are then LOCAL to it (no position = its origin), so the part moves and turns with it. A uuid that is not in the scene is an error and nothing is made'
					},
					physics: { type: 'string', enum: ['static', 'dynamic'], description: 'default static' },
					castShadow: { type: 'boolean', description: 'cast a shadow (on by default)' },
					receiveShadow: { type: 'boolean', description: 'shadows fall on it (on by default)' }
				},
				required: ['profile']
			}
		},
		tube: {
			full: 'create_tube',
			title: 'Make a tube along a path',
			marks: { destructive: false },
			actionBrief: 'A ROUND pipe through 3D points (a pipe, a cable, a handrail): path = [[x, y, z], …], radius or radii per point; ring = a closed ring. Your own profile along a path is loft.',
			description: 'A ROUND tube through 3D points, from a radius and no profile — pipe, cable, handrail, tentacle (a profile of your own carried along a path is create_loft mode sweep). path = [[x, y, z], …] in SCENE space, or in the group\'s own space with parentUuid (the object is placed at the path\'s centre); radius for all points or radii per point (tapers). ring = a closed ring from a few numbers, no point list. Editable with set_geometry (path, radii, closed). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					path: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, minItems: 2, maxItems: 200 },
					ring: {
						type: 'object',
						description: 'no path: shape, size, at, axis, flatten. shape = ellipse | superellipse | roundedRect; size [w, h]; at = centre [x, y, z]; axis = its normal x | y | z (default z); flatten 0-0.9 = flat top; corner (roundedRect), power (superellipse)'
					},
					tubularSegments: { type: 'integer', description: 'samples along the path' },
					radius: { type: 'number', description: 'metres, default 0.05' },
					radii: { type: 'array', items: { type: 'number' }, description: 'one radius per path point' },
					closed: { type: 'boolean', description: 'a loop (3+ points)' },
					radialSegments: { type: 'integer', description: '3-32, default 8' },
					name: { type: 'string' },
					color: { type: 'string', description: 'hex #rrggbb' },
					parentUuid: { type: 'string', description: 'uuid of a group to nest under — path points are then LOCAL to that group, so the tube moves and turns with it' },
					physics: { type: 'string', enum: ['static', 'dynamic'] },
					castShadow: { type: 'boolean', description: 'cast a shadow (on by default)' },
					receiveShadow: { type: 'boolean', description: 'shadows fall on it (on by default)' }
				}
			}
		},
		extrude: {
			full: 'extrude_shape',
			title: 'Extrude an outline',
			marks: { destructive: false },
			actionBrief: 'A SOLID from a 2D outline with depth (a thick sign, a letter, a gear, a floor plan): points = [[x, y], …], holes, bevel. Flat 2D or an SVG is vector.',
			description: 'A SOLID with thickness from a 2D outline — sign, letter, floor plan, gear, cookie (a flat 2D shape or an SVG is create_vector): points = [[x, y], …] (x right, y up), extruded along +Z by depth and centred on it, so it stands upright facing +Z (rotate [-1.5708, 0, 0] to lay it flat). holes = outlines cut through it (a window, the inside of an O). bevel rounds the edges. Editable with set_geometry (depth, bevel …). Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					points: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, minItems: 3, maxItems: 500 },
					holes: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } }, maxItems: 20 },
					depth: { type: 'number', description: 'metres, default 0.2' },
					bevel: {
						description: 'true, or {thickness, size, segments}',
						anyOf: [
							{ type: 'boolean' },
							{ type: 'object', properties: { thickness: { type: 'number' }, size: { type: 'number' }, segments: { type: 'integer' } } }
						]
					},
					curveSegments: { type: 'integer', description: '1-32' },
					on: {
						type: 'object',
						description: '{reference, size, snap} as screenshot {reference} answered it: points and holes are then that picture\'s PIXELS (x right, y down) and the slab lies on the picture, in its frame and scale; no position or rotation. snap: true moves each point onto the nearest edge'
					},
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Euler radians' },
					scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					color: { type: 'string', description: 'hex #rrggbb' },
					parentUuid: {
						type: 'string',
						description: 'uuid of a group (or any object, not a light or camera) to nest under — position / rotation / scale AND the shape\'s own points are then LOCAL to it (no position = its origin), so the part moves and turns with it. A uuid that is not in the scene is an error and nothing is made'
					},
					physics: { type: 'string', enum: ['static', 'dynamic'], description: 'default static' },
					castShadow: { type: 'boolean', description: 'cast a shadow (on by default)' },
					receiveShadow: { type: 'boolean', description: 'shadows fall on it (on by default)' }
				},
				required: ['points']
			}
		},
		mesh: {
			full: 'create_mesh',
			title: 'Make a mesh from data',
			marks: { destructive: false },
			actionBrief: 'A mesh from RAW vertices and faces, for a shape nothing else here makes: vertices [[x, y, z], …] and faces [[i, j, k] or [i, j, k, l] …] (counter-clockwise seen from outside), up to 20000 of each.',
			description: 'A mesh from RAW vertices and faces, for a shape no other tool makes (a pane, a roof, a rock, a hull): vertices [[x, y, z], …] and faces [[i, j, k] or [i, j, k, l] …] (indices into vertices, counter-clockwise seen from outside; polygons of up to 32 corners are fanned, so keep them convex), optional uvs (one [u, v] per vertex; without them it is unwrapped at its sharp edges, unwrap: false skips that). Up to 20000 vertices and 20000 faces; normals are computed (smooth: true for smooth shading, flatShading: true for hard facets). Colour it as you make it: materials [{color, roughness, metalness, …}] (up to 16 slots) with faceMaterials [slot per face, same order as faces] for parts in different colours; or colors (one per vertex: [r, g, b] 0-1 meant as sRGB, the way a colour picker or a hex code means them, or a "#rrggbb" string; colorSpace: "linear" takes the numbers as linear) for a painted gradient — they multiply the material colour, which is white when you give colors and no color. Material slots last through edit_mesh; vertex colours last only while an edit keeps the vertex count. subdivide: 1 or 2 smooths it (Catmull-Clark: a box of six quads becomes a rounded pebble, a few quads become a soft organic shape; each level about four times the faces, checked against the caps). Edit it afterwards with edit_mesh, or send new vertices with update_mesh. Returns the uuid.',
			parameters: {
				type: 'object',
				properties: {
					vertices: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, maxItems: 20000 },
					faces: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, maxItems: 20000 },
					uvs: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
					unwrap: { type: 'boolean' },
					smooth: { type: 'boolean' },
					flatShading: { type: 'boolean', description: 'true = one flat normal per triangle (low-poly look)' },
					colors: {
						type: 'array',
						items: { anyOf: [{ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, { type: 'string', description: '#rrggbb' }] },
						maxItems: 20000,
						description: 'one colour per vertex, in the order of vertices: [r, g, b] (0-1, sRGB unless colorSpace is "linear") or "#rrggbb"'
					},
					colorSpace: {
						type: 'string',
						enum: ['srgb', 'linear'],
						description: 'how [r, g, b] colors numbers are meant: "srgb" (default — like a colour picker, as material colours are) or "linear"; hex is always sRGB'
					},
					materials: {
						type: 'array',
						minItems: 1,
						maxItems: 16,
						description: 'material slots faceMaterials points into',
						items: {
							type: 'object',
							properties: {
								color: { type: 'string', description: 'hex like "#aa6633"' },
								roughness: { type: 'number', minimum: 0, maximum: 1 },
								metalness: { type: 'number', minimum: 0, maximum: 1 },
								opacity: { type: 'number', minimum: 0, maximum: 1 },
								emissive: { type: 'string', description: 'hex glow colour' },
								emissiveIntensity: { type: 'number', minimum: 0, maximum: 100 },
								name: { type: 'string' }
							}
						}
					},
					faceMaterials: {
						type: 'array',
						items: { type: 'integer', minimum: 0 },
						maxItems: 20000,
						description: 'the materials slot of each face (0 = the first), one per face'
					},
					subdivide: {
						type: 'integer',
						minimum: 0,
						maximum: 2,
						description: 'smooth the mesh 1 or 2 levels (Catmull-Clark); smooth shading follows unless smooth: false'
					},
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Euler radians' },
					scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					color: { type: 'string', description: 'hex #rrggbb' },
					parentUuid: {
						type: 'string',
						description: 'uuid of a group (or any object, not a light or camera) to nest under — position / rotation / scale AND the shape\'s own points are then LOCAL to it (no position = its origin), so the part moves and turns with it. A uuid that is not in the scene is an error and nothing is made'
					},
					physics: { type: 'string', enum: ['static', 'dynamic'], description: 'default static' },
					castShadow: { type: 'boolean', description: 'cast a shadow (on by default)' },
					receiveShadow: { type: 'boolean', description: 'shadows fall on it (on by default)' }
				},
				required: ['vertices', 'faces']
			}
		},
		text: {
			full: 'create_text',
			title: 'Add 3D text',
			marks: { destructive: false, openWorld: true },
			description: 'Add a 3D text object: a sign, a title, a label. Flat letters by default; solid (extruded) letters with depth and a bevel when solid: true or depth / bevel are given. Fonts: bundled, any Google Fonts family by name, or a Library font {asset}. Solid text holds up to 300 characters (80 on a phone or headset), flat 2000. Returns its uuid; change it later with set_geometry params.',
			parameters: {
				type: 'object',
				properties: {
					text: { type: 'string', description: 'the words; \\n breaks a line' },
					font: {
						description: 'a bundled font (sans, serif, mono, rounded, display — or its name: Noto Sans, Noto Serif, IBM Plex Mono, Nunito, Press Start 2P, IBM Plex Sans), ANY Google Fonts family name (fetched once, kept in the Library), or {asset: "<hash>"} for a Library font'
					},
					size: { type: 'number', description: 'letter height (the em) in metres, default 0.4' },
					solid: { type: 'boolean', description: 'true = solid 3D letters (extruded); false = flat. depth or bevel imply solid' },
					depth: { type: 'number', description: 'solid: thickness in metres (default 0.1)' },
					bevel: { description: 'solid: bevel width in metres, false for none, or {size, thickness, segments}' },
					align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] },
					maxWidth: { type: 'number', description: 'wrap lines at this width in metres; 0 = no wrapping' },
					anchor: {
						type: 'string',
						enum: ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'],
						description: 'where the block sits around its position (default middle-center)'
					},
					lineHeight: { type: 'number', description: 'in ems, default 1.2' },
					letterSpacing: { type: 'number', description: 'extra space between letters, in ems' },
					bold: { type: 'boolean', description: 'flat Noto Sans and Google fonts' },
					italic: { type: 'boolean' },
					color: { type: 'string', description: 'hex #rrggbb (the face colour of solid text)' },
					sideColor: { type: 'string', description: 'solid: hex colour of the sides (default a shade of color)' },
					emissive: { type: 'number', description: 'solid: glow 0..4' },
					metalness: { type: 'number' },
					roughness: { type: 'number' },
					quality: { type: 'string', enum: ['low', 'medium', 'high'], description: 'solid: curve smoothness (triangles)' },
					outline: { type: 'number', description: 'flat: outline width in ems (0..0.3)' },
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'world point, metres (default: in front of the camera)' },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Euler radians' }
				},
				required: ['text']
			}
		},
		import: {
			full: 'import_shape',
			title: 'Import a model file (glTF / GLB / OBJ)',
			marks: { destructive: false, openWorld: true },
			actionBrief: 'Bring in a model file: glTF 2.0 (.glb / embedded .gltf) or .obj, as base64 data (chunk for a big file) or a public https url (≤ 25 MB). Named sub-meshes come back in parts for animate_parts.',
			description: 'Bring in a 3D model file: glTF 2.0 (.glb, or .gltf JSON with everything embedded) or Wavefront .obj, as data (base64; for a big file send chunk: {id, index, total} parts, each a multiple of 4 base64 characters) or an https url (public addresses only, ≤ 25 MB; the file is copied into the library first, so the scene never needs the address again). Named sub-meshes become named children, returned in parts with uuids, so animate_parts can move them (a lid, a wheel, a door). position / rotation (radians) / scale as create_objects; with parentUuid they are the group\'s own space. castShadow / receiveShadow apply to every mesh in it. A model is data: nothing in it runs, and a file that points at outside files is refused. One undo step; everyone sees it.',
			parameters: {
				type: 'object',
				properties: {
					data: { type: 'string', description: 'the file as base64 (or this chunk\'s part of it)' },
					chunk: {
						type: 'object',
						description: '{id, index (from 0), total}: one part of a big file; the model is placed when the last part lands',
						properties: { id: { type: 'string' }, index: { type: 'integer' }, total: { type: 'integer' } }
					},
					url: { type: 'string', description: 'an https address of a .glb / .gltf / .obj (the server must allow cross-origin reads)' },
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'radians, XYZ' },
					scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					parentUuid: { type: 'string', description: 'a group (or any object) to put it in' },
					folder: { type: 'string', description: 'Explorer folder (default "Imported models")' },
					castShadow: { type: 'boolean' },
					receiveShadow: { type: 'boolean' },
					source: { type: 'string', description: 'where it came from (kept with the model)' },
					licence: { type: 'string', description: 'its licence, e.g. CC0' }
				}
			}
		},
		path: {
			full: 'create_path',
			title: 'Add a path to walk along',
			marks: { destructive: false },
			actionBrief: 'A Path object, a ROUTE and not a visible shape: guards patrol it, animals wander it, a camera rides it; points are WORLD positions (each may wait, set a speed, jump or fire an event); walkers = object uuids that walk it at once.',
			description: 'Add a Path object, a ROUTE and not a visible shape: a line through the scene that guards patrol, animals wander along or a camera rides. Points are WORLD positions; each point may also say how long to wait there, the speed and ease of the stretch after it, jump (skip straight to the next point), an event name fired on arrival (an On Path Event node hears it) and a facing to hold while waiting. walk: loop | pingpong | once | random. Hidden in Play unless show_in_play. walkers = object uuids that walk it at once (each gets a Path patrol node). Returns the path uuid; walk it later with create_flow_nodes pathpatrol {path: "<uuid>", offset}.',
			parameters: {
				type: 'object',
				properties: {
					points: {
						type: 'array',
						minItems: 2,
						maxItems: 200,
						description: 'at least 2: [x,y,z] or {pos: [x,y,z], wait?, speed?, ease?, jump?, event?, facing?}',
						items: {
							anyOf: [
								{ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
								{
									type: 'object',
									properties: {
										pos: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
										wait: { type: 'number', description: 'seconds to stand at this point' },
										speed: { type: 'number', description: 'm/s for the stretch AFTER this point (default: the path speed)' },
										ease: {
											type: 'string',
											enum: ['linear', 'in', 'out', 'inout'],
											description: 'the stretch after this point: linear, in (speed up), out (slow down), inout'
										},
										jump: { type: 'boolean', description: 'skip straight to the next point (no walking in between)' },
										event: { type: 'string', description: 'a name fired when a walker arrives here' },
										facing: { type: 'number', description: 'degrees of yaw to face while waiting (0 = +Z)' }
									},
									required: ['pos']
								}
							]
						}
					},
					walk: { type: 'string', enum: ['loop', 'pingpong', 'once', 'random'], description: 'default loop' },
					speed: { type: 'number', description: 'm/s, default 1.5' },
					closed: { type: 'boolean', description: 'join the last point back to the first (3+ points)' },
					smooth: { type: 'boolean', description: 'a smooth curve through the points (default) or straight lines' },
					show_in_play: { type: 'boolean', description: 'draw the line while playing (default hidden)' },
					seed: { type: 'number', description: 'random walk: which random order' },
					name: { type: 'string' },
					walkers: { type: 'array', items: { type: 'string' }, description: 'object uuids that walk this path now' },
					offset: { type: 'number', description: 'walkers: seconds between each one along the path (spreads them out)' }
				},
				required: ['points']
			}
		},
		vector: {
			full: 'create_vector',
			title: 'Draw a flat vector shape',
			marks: { destructive: false },
			actionBrief: 'A FLAT 2D vector shape standing in the scene (a star, a logo; a solid with depth is extrude): kind rect / ellipse / star / polygon, path = your own outline, or svg = an SVG file as text; fill, stroke, depth.',
			description: 'Add a FLAT 2D vector shape (a drawing standing in the scene: a logo, a sign, a decal-like panel, a star, a speech bubble; a solid with thickness from an outline is extrude_shape): kind rect / ellipse (width, height), star (count points, radius, innerRatio), polygon (sides, radius); rect / star / polygon take a live corner radius. path = your own outline: vertices [[x, y], …] in metres in the shape\'s own plane around its position, closed (fills) or open (a line), smooth for a curve through them. svg = an SVG file as text (scripts, embedded HTML and external links are refused or taken out; up to 2 MB, 500 shapes). Colours: fill, stroke + strokeWidth, fill2 for a gradient (fillType linear or radial). depth > 0 extrudes it into a solid. It faces the camera unless rotation is given. TRACING A REFERENCE IMAGE: look at it (screenshot {reference: id}), then kind path with `on` as that answer gave it and vertices (and holes) in the picture\'s PIXELS: the shape lands on the picture, in its frame and scale. Or kind trace with `on` and trace {at}: one pixel inside the thing and the app follows its edge, holes included (flat art, logos, plans; a photo comes back partial: draw that as a path with on.snap). Returns the uuid(s); change it later with set_geometry params (the same keys), combine shapes from the object menu (union, subtract).',
			parameters: {
				type: 'object',
				properties: {
					kind: { type: 'string', enum: ['rect', 'ellipse', 'star', 'polygon', 'path', 'svg', 'trace'] },
					on: {
						type: 'object',
						description: 'path in a reference image\'s pixels. vertices and holes are then PICTURE PIXELS (x right, y down) and the shape lands on the picture; pass it as screenshot {reference} answered it. No position or rotation',
						properties: {
							reference: { type: 'string' },
							size: { type: 'number', description: 'the longest side of the picture the pixels are in' },
							snap: {
								description: 'true or a radius in picture pixels (default 10): each point placed by eye moves onto the nearest strong edge of the picture, in the app'
							}
						}
					},
					trace: {
						type: 'object',
						description: 'kind trace: at = a picture pixel inside the thing',
						properties: {
							at: { type: 'array', items: { type: 'number' } },
							select: {
								type: 'string',
								enum: ['colour', 'figure'],
								description: 'colour (default) = the patch of the colour under at; figure = all unlike the backdrop'
							},
							tolerance: { type: 'number', description: '0.05-0.95 (default 0.5)' },
							simplify: { type: 'number', description: 'pixels (default 1.5; more = fewer points)' },
							minWidth: { type: 'number', description: 'pixels: drop thinner lines that touch it (door swings)' },
							all: { type: 'boolean', description: 'every patch of that colour' },
							fillHoles: { type: 'boolean' }
						},
						required: ['at']
					},
					holes: {
						type: 'array',
						items: { type: 'array' },
						description: 'closed path: outlines cut OUT of it (a window, the inside of a letter), in the units of vertices'
					},
					width: { type: 'number', description: 'rect / ellipse, metres (default 1)' },
					height: { type: 'number', description: 'rect / ellipse, metres (default 1)' },
					radius: { type: 'number', description: 'star / polygon: outer radius, metres (default 0.5)' },
					count: { type: 'number', description: 'star: how many points (3..32, default 5)' },
					sides: { type: 'number', description: 'polygon: how many sides (3..32, default 6)' },
					innerRatio: { type: 'number', description: 'star: inner / outer radius (0.05..1, default 0.45)' },
					corner: { type: 'number', description: 'rect / star / polygon: corner radius in metres' },
					vertices: {
						type: 'array',
						items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
						description: 'path: [[x, y], …] metres in the shape\'s plane'
					},
					closed: { type: 'boolean', description: 'path: join the last point to the first (it fills)' },
					smooth: { type: 'boolean', description: 'path: a smooth curve through the points (default corners)' },
					svg: { type: 'string', description: 'svg: the file\'s text' },
					fill: { type: 'string', description: 'hex #rrggbb' },
					fill2: { type: 'string', description: 'second gradient colour, hex' },
					fillType: { type: 'string', enum: ['solid', 'linear', 'radial', 'none'] },
					stroke: { type: 'string', description: 'outline colour, hex' },
					strokeWidth: { type: 'number', description: 'outline width in metres (0 = none)' },
					depth: { type: 'number', description: 'extrude into a solid this thick, metres (0 = flat)' },
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'world point, metres (default 2 m in front of the camera)' },
					rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Euler radians (default: facing the camera, upright)' }
				}
			}
		},
		loft: {
			full: 'create_loft',
			title: 'Sweep a profile along a path, or loft through sections',
			marks: { destructive: false },
			actionBrief: 'mode sweep = a profile (a circle, a square, any vector shape) carried along a path (a rail, a moulding, a twisted column), loft = a surface through sections (a vase through rings); shapes in the scene by uuid or numbers; params editable later. Answers with checks in words.',
			description: 'Make a SWEEP or a LOFT, a shape the basic objects cannot. mode sweep = a profile (a circle, a square, any vector shape) carried along a path: a rail, a bent pipe, a handle, a cable, a frame moulding, a twisted column (twist degrees over the length, scaleStart / scaleEnd taper it). mode loft = a surface through two or more sections in order: a vase, a bottle, a boat hull, a lampshade, a transition between two shapes (closed: back to the first, a ring). Profiles and sections are vector shapes in the scene (by uuid, where they stand) or numbers; the path is a vector shape, a Path or tube object (uuid) or world points. A path\'s corners are mitred; smooth runs a curve through the points. caps close the two ends. The result is a mesh with editable params: change twist, scaleStart, scaleEnd, segments, smooth, caps, closed, samples later with set_geometry params, one undo step each. The sources stay. The answer says what it built and checks it in words (floating, inside another object, open edges, size against the scene).',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['sweep', 'loft'] },
					profile: {
						description: 'sweep: a vector shape\'s uuid (its outline), or {shape: circle (radius, sides) | rect (width, height) | polygon (radius, sides)}, or {points: [[x, y], ...] metres in its own plane, closed} (default a circle of radius 0.05 m)',
						anyOf: [{ type: 'string' }, { type: 'object' }]
					},
					path: {
						description: 'sweep: a vector shape, Path or tube object uuid, or {points: [[x, y, z], ...] world metres, closed}',
						anyOf: [
							{ type: 'string' },
							{
								type: 'object',
								properties: { points: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } }, closed: { type: 'boolean' } }
							}
						]
					},
					sections: {
						type: 'array',
						description: 'loft: in order, each a vector shape uuid (where it stands), or {shape | points as profile, at: [x, y, z] world centre, facing: up (default, lying flat) | forward | right, or rotation: [x, y, z] radians}; the shapes picked in the scene are put in order along the line they make unless closed',
						items: { anyOf: [{ type: 'string' }, { type: 'object' }] }
					},
					twist: { type: 'number', description: 'sweep: degrees the profile turns over the whole path' },
					scaleStart: { type: 'number', description: 'sweep: profile size at the start (1 = as given)' },
					scaleEnd: { type: 'number', description: 'sweep: profile size at the end' },
					segments: { type: 'number', description: 'sweep: rings along the path (2..1024, default by path); loft: rows between two sections (1..32, default 8)' },
					samples: { type: 'number', description: 'loft: points around each section when their point counts differ (3..128)' },
					smooth: { type: 'boolean', description: 'a curve through the path points or the sections (false = straight between them)' },
					caps: { type: 'boolean', description: 'close the two ends (default true for closed outlines)' },
					closed: { type: 'boolean', description: 'loft: join the last section back to the first' },
					color: { type: 'string', description: 'hex #rrggbb (default the first shape\'s fill)' },
					name: { type: 'string' }
				},
				required: ['mode']
			}
		},
		from_image: { full: 'create_vector', actionBrief: 'Trace a reference image: kind trace, on, trace {at}.' },
		shapes: {
			full: 'create_shapes',
			actionBrief: 'Up to 50 shapes in ONE call and ONE undo step: shapes = [{action: "mesh", mesh: {…}}, {action: "lathe", lathe: {…}}, …], action one of lathe, tube, extrude, mesh. One wrong entry makes nothing.',
			description: 'Make up to 50 shapes in ONE call and ONE undo step: shapes = [{action: "mesh", mesh: {…create_mesh\'s fields…}}, {action: "lathe", lathe: {…}}, …] with action one of lathe, tube, extrude, mesh (the same fields as create_mesh / create_lathe / extrude_shape / create_tube, parentUuid included). Every entry is checked first and nothing is made if one is wrong (the error names its index, shapes[3]); the uuids come back in the order given.',
			parameters: {
				type: 'object',
				properties: {
					shapes: {
						type: 'array',
						minItems: 1,
						maxItems: 50,
						items: {
							type: 'object',
							properties: {
								action: { type: 'string', enum: ['lathe', 'tube', 'extrude', 'mesh'] },
								lathe: { type: 'object', description: 'create_lathe\'s fields' },
								tube: { type: 'object', description: 'create_tube\'s fields' },
								extrude: { type: 'object', description: 'extrude_shape\'s fields' },
								mesh: { type: 'object', description: 'create_mesh\'s fields' }
							},
							required: ['action']
						}
					}
				},
				required: ['shapes']
			}
		}
	}
};
