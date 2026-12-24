// 2.0 D0, the one tool catalog: the edit_shape family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'edit_shape',
	actions: {
		params: {
			full: 'set_geometry',
			title: 'Reshape objects',
			marks: { destructive: true },
			actionBrief: 'Reshape in place (transform, material, flows kept): a primitive\'s params, its TYPE (box → Cylinder) or a part\'s recipe. Hand-edited mesh: force: true.',
			description: 'Reshape existing objects in place (they keep uuid, transform, material and flows): change a primitive\'s params (the keys list_scene shows under geometry, e.g. {width, height, depth} for a Box (plus {radius, radiusSegments} to round its edges and corners: a rounded box, saved as two numbers), {radiusTop, radiusBottom, height, radialSegments} for a Cylinder, {segments, phiLength} for a Lathe, {depth, bevel} for an extrusion), or its TYPE (box → Cylinder) with params on top of the new type\'s defaults. A tube (create_tube) takes path, radius / radii, closed. A 3D text (create_text) takes its text fields as params (text, font, size, depth, bevel, align, maxWidth, anchor, color …). An object whose vertices were hand-edited refuses unless force: true (the rebuild replaces those edits). Up to 100 objects per call, one undo step.',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					updates: {
						type: 'array',
						maxItems: 100,
						items: {
							type: 'object',
							properties: {
								uuid: { type: 'string' },
								type: {
									type: 'string',
									enum: [
										'Box',
										'Sphere',
										'Cylinder',
										'Cone',
										'Capsule',
										'Torus',
										'TorusKnot',
										'Ring',
										'Circle',
										'Plane',
										'Dodecahedron',
										'Icosahedron',
										'Octahedron',
										'Tetrahedron',
										'Lathe',
										'Tube',
										'Extrude',
										'Wall',
										'Door',
										'Window',
										'Staircase'
									],
									description: 'change the primitive type in place'
								},
								params: {
									type: 'object',
									description: 'param name → value; sizes from 0.001 m to 1 km (the same for every primitive), segment counts to their range'
								},
								path: {
									type: 'array',
									items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
									description: 'tubes: a new path in the space the tube lives in (the scene, or its group)'
								},
								radius: { type: 'number', description: 'tubes: one radius for every point' },
								radii: { type: 'array', items: { type: 'number' }, description: 'tubes: one radius per point' },
								closed: { type: 'boolean', description: 'tubes: join the ends' },
								radialSegments: { type: 'integer', description: 'tubes: 3-32' },
								force: { type: 'boolean', description: 'rebuild even though the vertices were hand-edited' },
								recipe: { type: 'string', description: 'a parametric part: new recipe, rebuilt in place' },
								parametric: { type: 'string', enum: ['convert', 'restore'], description: 'a parametric part: convert = plain mesh (recipe kept), restore = rebuild' }
							},
							required: ['uuid']
						}
					}
				},
				required: ['updates']
			}
		},
		mesh: {
			full: 'edit_mesh',
			title: 'Edit a mesh',
			marks: { destructive: true },
			brief: 'Model an existing mesh like Edit Mesh does: run ops on a selection of its faces, edges or vertices. Call with ops: [] first to preview the faces and vertices (summary: true = what the mesh is made of, as facts); an edit answers a short changed (verbose: true adds counts and bounds before and after): read that to check the result, and take a picture only when looks matter. Face ops: extrude, inset, move, bevel, subdivide, subdivide_smooth, bisect, delete, flip, duplicate, separate, knife, loop_cut, bridge, solidify. Whole mesh: symmetrize, merge, recalc_normals, triangulate, quads, shading, repair, subdivision, modifier, derive_marks. Vertex ops: weld, move, shear, smooth, dissolve, bevel, delete, connect, create_face. Edge ops (select mode "edges"): bevel, dissolve, slide, extrude, subdivide, fill, delete, crease, mark. Every mode: transform (falloff = a soft move). An op without its own select goes on with what the previous op left selected. One undo step per call, all or nothing. Named parts ({name, select}; select {part: name}), play (the ops shown over time) and session (the person\'s own Edit Mesh, in their tab): each op\'s fields and worked examples are in the full text.',
			actionBrief: 'Edit Mesh ops on picked faces, edges or vertices (extrude, inset, bevel, loop_cut, knife, bridge, weld, transform …); whole-mesh ops (symmetrize, merge, recalc_normals, triangulate, quads, shading, repair, derive_marks, subdivision, modifier mirror | bevel | solidify) need no select. ops: [] previews the faces and vertices; summary: true = the mesh as facts; an edit answers changed. session = the person\'s own Edit Mesh; play = the ops played in their view. Wrong extrude: describe_node_types {recipe: "undo-extrude"}. Metres.',
			description: 'Model an existing mesh like Edit Mesh does: run ops on a selection of its faces, edges or vertices. Face ops: extrude {distance}, inset {distance m, or amount 0-1}, move {distance} along the normal, bevel {width, segments, profile}, subdivide (each quad into four, flat; repeat for more), subdivide_smooth {levels 1-3} (Catmull-Clark on the picked faces; select all for the whole mesh), bisect {point, normal, clear: below|above, fill} (cut the picked faces, or with no select all of them, with a plane in the object\'s local coordinates (as the preview reports them); clear removes the side behind the normal (below = inner) or in front (above = outer), fill closes the cut), delete, flip, duplicate {offset: [x, y, z], or distance along the normal} (a copy of the picked faces, set off by that; it stays selected), separate (the picked faces leave the mesh as a new object: created {uuid, name}), knife {points: [[x, y, z], ...], along: "x" | "y" | "z", or normal: [x, y, z]} (cuts new edges along a line of 2-20 object-local points, looked at along that direction: everything the line crosses from there is cut, the far side too; its own select or only_selected: true = those faces alone; nothing is removed), loop_cut {cuts 1-20, amount = where one cut sits 0-1} three ways: around: "x" | "y" | "z" = edge loops that go AROUND that axis of the object, through every picked quad whose edges run along it (no select = the whole mesh; "three loop cuts around the arm" = {op: "loop_cut", around: "x", cuts: 3} on an arm long in x), through: n = loops that cross edge number n and its ring, or neither = Edit Mesh\'s own Loop cut, which slices each quad of the loop through the picked quad across the way the loop runs (across = the other loop). The new band stays selected, and select {mode: "edges", newLoop: n} picks the n-th new loop (0 first, from the low end of the axis) for the next op, bridge {cuts 0-20, twist, invert} (two separate picked pieces joined by a tunnel), solidify {distance} (the picked surface gets a back that far in, - = out). Whole mesh, no select needed: symmetrize {axis x|y|z, keep + | -} (mirror one half onto the other), merge {distance} (vertices closer than that, default 0.001 m), recalc_normals (point every shell outward), triangulate, quads (pair triangles into quads), shading {smooth} (true = rounded, false = flat), repair {distance} (weld, drop slivers, fix normals; answers report: what changed + health), subdivision {levels 0-3, uv, apply} (the smooth surface drawn over this cage; 0 = off; apply: true makes it the mesh), modifier {type: mirror {axis, merge m, clip} | bevel {width, segments 1-6, from: angle (angle 30) | sharp (marked edges) | all} | solidify {distance = thickness, amount -1 in..1 out, even}; at: stack position (replace); remove; apply} (a live stack over the mesh, under the subdivision; apply makes it the mesh), derive_marks {from: angle {angle 30} = sharp edges | uv_islands = seams | sharp = crease the sharp}. Vertex ops: weld (to their centre), move {offset [x,y,z]}, shear {axis, along, amount, pivot} (also on faces: x += amount * (y - pivot.y) for axis x along y, in orientation), smooth {factor, iterations}, dissolve, bevel {width}, delete, connect (2 vertices), create_face (3-4 vertices). Edge ops (select mode "edges"): bevel {width in metres, segments 1-8, profile: 0 flat, about 0.3 round, - hollow} (the edge becomes a strip; edges sharing vertices bevel as ONE mitered run: "bevel the top edges" = select {mode: "edges", normal: "top"}; a cylinder\'s top rim = select {mode: "edges", border: "top"}), dissolve (remove an edge between two flat faces), slide {factor -1..1} (a loop along the edges either side), extrude {distance} (a border edge grows a strip), subdivide (a vertex at the middle), fill (close the hole the picked border edges ring), delete (the faces along them), crease {amount 0-1} (how tight a Subdivision surface keeps them), mark {sharp, seam: true | false}. Every mode: transform {scale: n or [x,y,z], rotate: {axis, angle in degrees}, offset [x,y,z], along: "normals" with distance, pivot: "center" (of the picked vertices, the default) | "origin" | [x,y,z]} moves the picked elements\' vertices: scale, then rotate, then the shifts ("pull the ring out" = scale [1, 1.5, 1.5] on a loop around x). A transform with falloff (a radius in metres, or {radius, curve: smooth | linear | sharp | root | sphere | constant, connected: true = along the edges}) is a SOFT move: the vertices around the pick go part of the way (soft = how many). play: true or {seconds (2), speed (1), step: true = wait for each Step} plays the ops in the person\'s view over time, one step per op (moves and transforms animate, extrude / inset appear at once; the mesh is the end shape at once: one undo step); play: "pause" | "resume" | "slower" | "faster" | "step" | "skip" | "replay" | "stop" (no ops) steers it, as the person\'s bar does. An op without its own select goes on with what the previous op left selected (after extrude / inset / move / flip / transform: the same faces; after a loop cut: the new band; after an edge extrude / slide / subdivide: the new edges), like Edit Mesh; otherwise the select is read again on the mesh as it is at that op (indices too). Call with ops: [] first to preview faces / vertices: each a count, a summary (faces by direction, the box) and 20 rows (index, normal, centre); limit (up to 100) and from page the rows; with a select it answers picked: what the select picks as data ({count, summary, items (20; limit up to 100, from = the next page), more, next}, its bounds (local and world), area or length, and the closed loops and open chains its edges or rim form). An edit answers the triangles of each updated row and a short changed (verbose: true adds faces / vertices / triangles and world bounds before and after); read that to check the result, and take a picture only when looks matter. Afterwards the object counts as hand-edited (set_geometry then needs force). One undo step per call, all or nothing: when an op fails, the ops before it are taken back (onError: "skip" takes back that op alone, goes on and names it in skipped). NAMED PARTS (a selection saved on the mesh under a name, not a material: a face can be in several; vertices and edges of a part are those of its faces): {name, select} saves the faces the select picks (how: "replace" (default) | "add" | "remove"), {name, rename} renames, {forget: name} drops one, {parts: "suggest"} = the app\'s own guess (shells, else the regions creases bound, left / right by the mirror; nothing saved). select {part: name} works in every select (edit_mesh, set_material faces). Faces an op makes from a part\'s faces join it (inset, extrude, subdivide, bevel, loop cut), deleted ones leave it, an undo brings it back; an edit that does not carry parts (simplify, an older app) leaves partsLost, said in the preview. The preview (no select) lists parts {name, faces, triangles, area, bounds} and a slot list\'s slotNames. A named material slot is a part too (select {slot}). In the person\'s own tab (the connector), session works in THEIR Edit Mesh so they watch it: "open" opens Edit Mesh on the object in the select\'s mode (faces, edges or vertices), lights each op\'s pick as their own pick is lit, runs the op, leaves what it made selected and stays open (ops: [] = open it and show the pick); "keep" is the same, and with no select the ops start from what the PERSON has picked; "close" does the same and then presses Done (the session = one undo step; close alone = Done). select {picked: true, ...} = their pick (show {action: "panels"} answers it as screen.editing) as the start of the other words, e.g. {picked: true, grow: 1}. keepMode (on unless false) = their Edit Mesh stays in the mode THEY chose (an op in another mode runs; nothing lit or switched there); view: faces | edges | vertices = the mode tab it shows. The answer carries session {open, object, mode, picked, counts}. Refused, with nothing changed, while they play, wear a headset, drag or have Edit Mesh open on another object. Without session (and for the local agent) the edit is made without opening Edit Mesh. summary: true answers what the mesh is MADE OF as facts, no lists: counts, quads / triangles / n-gons, size, area, faces by direction with their area, closed edge loops and face rings (where each lies), open borders, loose vertices (on a neighbouring face\'s edge: that face was not cut), sharp edges, pieces, symmetry, parts by name, shading. With ops it is the mesh AFTER them, in the same answer: use it in place of the full preview or a picture; every edit\'s answer also carries a short changed (verbose: true adds size, box and counts before and after). A wrong extrude that is not your own last call (history {action: "undo"} takes that back): describe_node_types {recipe: "undo-extrude"}. A select given as a direction word ("top") or a list of numbers, and ops given as one op object, are read as {normal}, {indices} and a list of one; the answer\'s read says so.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the mesh uuid' },
					summary: { type: 'boolean' },
					onError: { enum: ['stop', 'skip'] },
					select: {
						type: ['object', 'array', 'string'],
						description: 'which part of the mesh, in its OWN (local) space; filters AND together. mode "faces" (default), "vertices" or "edges" (the real edges: a quad\'s diagonal is not one). indices = face / vertex / edge numbers from a preview (edit_mesh with ops: []; on a slot list each face says its slot); normal = a direction ([x,y,z] or a word: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it) within angle degrees (default 30; in edges mode: the edges of the faces facing that way); box = {min, max} (an edge: both ends inside); slot = the faces one material slot draws (index, id or name); part = the faces of a named part; all: true. Then the select words: loop (true, or the number of the face / edge it runs through, or in faces mode the axis it goes around: "x", "y", "z", or the name summary gives: "loop 2"), ring (edges: the parallel rungs; "ring 1" = summary\'s ring), border (true = the rim of the pick; or a direction word: the rim of the faces facing that way), grow: n, shrink: n, invert, linked, outer (faces that see out: not a sill or floor inside an opening), largest (the biggest connected piece of the pick), island: n (a UV island as uv_islands numbers them), marked: crease | sharp | seam, world: {box: {min, max}} (a box in WORLD metres), like: n (elements like number n), newLoop: n (a loop the last loop_cut of this call made). A list of selects [{...}, {...}] picks their union. They apply in this order: the filters, linked, loop / ring, border, grow, shrink, invert',
						properties: {
							mode: { type: 'string', enum: ['faces', 'vertices', 'edges'] },
							indices: { type: 'array', items: { type: 'integer' } },
							normal: { description: '[x, y, z] or top | bottom | front | back | right | left (local +y -y +z -z +x -x)' },
							angle: { type: 'number', description: 'degrees, default 30' },
							box: {
								type: 'object',
								properties: {
									min: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
									max: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
								}
							},
							slot: { type: ['integer', 'string'], description: 'faces of this material slot (index, id or name)' },
							part: { type: 'string' },
							all: { type: 'boolean' }
						},
						items: {}
					},
					from: { type: 'integer' },
					limit: { type: 'integer' },
					name: { type: 'string' },
					how: { enum: ['replace', 'add', 'remove'] },
					rename: { type: 'string' },
					forget: { type: 'string' },
					parts: { enum: ['suggest'] },
					session: { enum: ['open', 'keep', 'close'] },
					keepMode: { type: 'boolean' },
					view: { enum: ['faces', 'edges', 'vertices'] },
					play: {},
					ops: {
						type: ['array', 'object'],
						maxItems: 20,
						items: {
							type: ['object', 'string'],
							properties: {
								op: {
									type: 'string',
									enum: [
										'extrude',
										'inset',
										'move',
										'bevel',
										'subdivide',
										'subdivide_smooth',
										'bisect',
										'delete',
										'flip',
										'duplicate',
										'separate',
										'knife',
										'transform',
										'shear',
										'loop_cut',
										'bridge',
										'solidify',
										'symmetrize',
										'merge',
										'recalc_normals',
										'triangulate',
										'quads',
										'shading',
										'repair',
										'derive_marks',
										'subdivision',
										'modifier',
										'weld',
										'smooth',
										'dissolve',
										'connect',
										'create_face',
										'slide',
										'fill',
										'crease',
										'mark'
									]
								},
								select: {
									type: ['object', 'array', 'string'],
									description: 'which part of the mesh, in its OWN (local) space; filters AND together. mode "faces" (default), "vertices" or "edges" (the real edges: a quad\'s diagonal is not one). indices = face / vertex / edge numbers from a preview (edit_mesh with ops: []; on a slot list each face says its slot); normal = a direction ([x,y,z] or a word: top / up (+y), bottom / down (-y), front (+z), back (-z), right (+x, your right as you face its front), left (-x): the object\'s own axes, turning with it) within angle degrees (default 30; in edges mode: the edges of the faces facing that way); box = {min, max} (an edge: both ends inside); slot = the faces one material slot draws (index, id or name); part = the faces of a named part; all: true. Then the select words: loop (true, or the number of the face / edge it runs through, or in faces mode the axis it goes around: "x", "y", "z", or the name summary gives: "loop 2"), ring (edges: the parallel rungs; "ring 1" = summary\'s ring), border (true = the rim of the pick; or a direction word: the rim of the faces facing that way), grow: n, shrink: n, invert, linked, outer (faces that see out: not a sill or floor inside an opening), largest (the biggest connected piece of the pick), island: n (a UV island as uv_islands numbers them), marked: crease | sharp | seam, world: {box: {min, max}} (a box in WORLD metres), like: n (elements like number n), newLoop: n (a loop the last loop_cut of this call made). A list of selects [{...}, {...}] picks their union. They apply in this order: the filters, linked, loop / ring, border, grow, shrink, invert',
									properties: {
										mode: { type: 'string', enum: ['faces', 'vertices', 'edges'] },
										indices: { type: 'array', items: { type: 'integer' } },
										normal: { description: '[x, y, z] or top | bottom | front | back | right | left (local +y -y +z -z +x -x)' },
										angle: { type: 'number', description: 'degrees, default 30' },
										box: {
											type: 'object',
											properties: {
												min: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
												max: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
											}
										},
										slot: { type: ['integer', 'string'], description: 'faces of this material slot (index, id or name)' },
										part: { type: 'string' },
										all: { type: 'boolean' }
									},
									items: {}
								},
								distance: { type: 'number' },
								amount: { type: 'number' },
								width: { type: 'number' },
								segments: { type: 'integer' },
								profile: { type: 'number', description: '-1..1' },
								direction: { type: 'string', enum: ['out', 'in'] },
								offset: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
								orientation: {
									description: '"local" | "world" | "normal" | {face}. The frame of a vertex move\'s offset or a shear: normal = Z along the pick\'s normal; a face as in update_objects.'
								},
								factor: { type: 'number' },
								iterations: { type: 'integer' },
								levels: { type: 'integer', minimum: 0, maximum: 3, description: 'subdivide_smooth, subdivision' },
								uv: { enum: ['linear', 'smooth'] },
								apply: { type: 'boolean' },
								point: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'bisect: a point on the plane (object-local)' },
								normal: {
									type: 'array',
									items: { type: 'number' },
									minItems: 3,
									maxItems: 3,
									description: 'bisect: the plane normal (object-local); knife: the view direction'
								},
								clear: {
									type: 'string',
									enum: ['inner', 'outer', 'below', 'above'],
									description: 'bisect: remove the side behind (inner = below) or in front of (outer = above) the normal'
								},
								fill: { type: 'boolean', description: 'bisect: close the cut with a face (with clear)' },
								only_selected: { type: 'boolean' },
								cuts: { type: 'integer' },
								across: { type: 'boolean' },
								around: { enum: ['x', 'y', 'z'] },
								through: { type: 'integer' },
								scale: {},
								rotate: { type: 'object' },
								pivot: {},
								along: { enum: ['normals', 'x', 'y', 'z'] },
								points: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } },
								falloff: {},
								twist: { type: 'integer' },
								invert: { type: 'boolean' },
								axis: { enum: ['x', 'y', 'z'] },
								keep: { enum: ['+', '-'] },
								sharp: { type: 'boolean' },
								seam: { type: 'boolean' },
								from: { enum: ['angle', 'uv_islands', 'sharp', 'all'] },
								angle: { type: 'number' },
								type: { enum: ['mirror', 'bevel', 'solidify'] },
								at: { type: 'integer' },
								remove: { type: 'boolean' },
								merge: { type: 'number' },
								clip: { type: 'boolean' },
								even: { type: 'boolean' }
							},
							required: ['op']
						}
					}
				},
				required: ['object']
			}
		},
		update: {
			full: 'update_mesh',
			title: 'Change a mesh made from data',
			marks: { destructive: true },
			description: 'New data for a mesh create_mesh made, by uuid, as ONE undo step: mode "replace" sends every vertex and face again (the same fields and caps as create_mesh, subdivide included); mode "patch" replaces vertices from offset on (vertices[0] lands on index offset) and keeps the faces: for moving part of a mesh made in this tab (after a reload, send "replace"). uvs/colors patch the same way. Primitives use set_geometry; to model any mesh use edit_mesh.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					mode: { type: 'string', enum: ['replace', 'patch'] },
					offset: { type: 'integer', minimum: 0, description: 'patch: the first vertex index the new vertices replace' },
					vertices: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, maxItems: 20000 },
					faces: { type: 'array', items: { type: 'array', items: { type: 'integer' } }, maxItems: 20000 },
					uvs: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } },
					colors: {
						type: 'array',
						items: { anyOf: [{ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, { type: 'string', description: '#rrggbb' }] },
						maxItems: 20000,
						description: 'as create_mesh: [r, g, b] (sRGB unless colorSpace is "linear") or "#rrggbb" per vertex'
					},
					colorSpace: {
						type: 'string',
						enum: ['srgb', 'linear'],
						description: 'how [r, g, b] colors numbers are meant: "srgb" (default: like a colour picker, as material colours are) or "linear"; hex is always sRGB'
					},
					faceMaterials: { type: 'array', items: { type: 'integer', minimum: 0 }, maxItems: 20000 },
					smooth: { type: 'boolean' },
					subdivide: { type: 'integer', minimum: 0, maximum: 2 }
				},
				required: ['uuid', 'vertices']
			}
		},
		duplicate: {
			full: 'duplicate',
			title: 'Copy or mirror an object',
			marks: { destructive: false },
			actionBrief: 'Copy an object you built (everything on it comes along): count copies stepping by offset, or mirror "x"|"y"|"z".',
			description: 'Copy an object you built (its children, materials, behaviour and physics come along; nothing is resent): count copies stepping by offset [x, y, z] metres in its parent\'s space (default: a row to the side), or mirror "x"|"y"|"z" = the mirror image across that plane through the PARENT\'s centre (in a group: its centre line: a left arm or ear becomes the right one; at the scene root: the world\'s), its triangles re-wound so normals stay right (Box and even-segment round shapes keep their params). parentUuid nests the copies (they keep their place in the world). One undo step; everyone sees it. For tens to hundreds of copies spread over a terrain or mesh, use scatter with source: <uuid>.',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					count: { type: 'integer', minimum: 1, maximum: 50, description: 'copies (default 1)' },
					offset: {
						type: 'array',
						items: { type: 'number' },
						minItems: 3,
						maxItems: 3,
						description: '[x, y, z] metres between copies in the parent\'s space; with mirror it moves the mirror image (default [0, 0, 0])'
					},
					mirror: { type: 'string', enum: ['x', 'y', 'z'], description: 'the axis the mirror flips: x makes a left part the right one' },
					parentUuid: { type: 'string', description: 'a group (or any object) to put the copies in' },
					name: { type: 'string', description: 'the copies\' name (numbered when several)' },
					array: { type: 'object', description: 'a LIVE array instead: {mode line/grid/circle/path, count, step, ...}; null removes' }
				},
				required: ['uuid']
			}
		},
		pivot: {
			full: 'set_pivot',
			was: ['create_pivot'],
			wasAction: ['pivot_group'],
			actionBrief: 'The point an object turns and scales about. group: true = several objects about one point.',
			title: 'Set the point objects turn about',
			marks: { destructive: true },
			description: 'Set the point an object turns and scales about, without moving it: a head that nods at the neck, a lamp that tilts at its joint, a door on its hinge. After this, update_objects rotation and scale, clips and Spin nodes all turn it about that point. list_scene reports it as `pivot`. For SEVERAL objects about one point (arm parts about a shoulder, the parts of a lamp about one joint), or a joint a rig constraint turns: group: true with objects and at makes a group at the point and puts the objects in it, so turning the group swings them; they stay where they are. Give the point as at (world) or local (in the group the objects are already in, the numbers list_scene shows inside it). Returns groupUuid.',
			parameters: {
				type: 'object',
				properties: {
					updates: {
						type: 'array',
						maxItems: 100,
						items: {
							type: 'object',
							properties: {
								uuid: { type: 'string' },
								at: { type: 'array', items: { type: 'number' }, description: '[x,y,z] world metres' },
								local: { type: 'array', items: { type: 'number' }, description: '[x,y,z] in the object\'s own space' },
								preset: {
									type: 'string',
									enum: ['bottom', 'center', 'median', 'world', 'children'],
									description: 'bottom = on its footprint, center = its box, median = its vertices, world = the scene origin, children = the middle of a group'
								},
								reset: { type: 'boolean', description: 'true = back to the object\'s own centre' }
							},
							required: ['uuid']
						}
					},
					group: { type: 'boolean', description: 'true = make a pivot GROUP holding objects (no updates); the fields below are its own' },
					objects: { type: 'array', items: { type: 'string' }, maxItems: 500, description: 'group: the uuids to swing' },
					at: { description: 'group: the point, [x,y,z] world metres, or "center" / "bottom" / "top" of the objects together' },
					local: {
						type: 'array',
						items: { type: 'number' },
						minItems: 3,
						maxItems: 3,
						description: 'group, instead of at: [x,y,z] in the space of the group the objects are in (world space at the scene root)'
					},
					name: { type: 'string', description: 'group: its name (default "Pivot")' }
				}
			}
		},
		simplify: {
			full: 'simplify_mesh',
			title: 'Simplify a mesh',
			marks: { destructive: true },
			description: 'Lower a mesh or imported model\'s triangle count; UVs, normals, colours, skin weights and materials are kept. percent = how much to KEEP (1-100), or triangles = a target. Parametric primitives need bake: true; scatter, VRM and morph targets are refused. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string', description: 'the object to simplify' },
					percent: { type: 'number', description: '1-100 to keep' },
					triangles: { type: 'number', description: 'target count' },
					bake: { type: 'boolean', description: 'bake a primitive first' }
				},
				required: ['uuid']
			}
		},
		align: {
			full: 'align_objects',
			actionBrief: 'Line objects up on a world axis or along a wall or line at any angle; space evenly; drop to ground.',
			description: 'Line objects up or space them evenly on one WORLD axis (x right, y up, z towards the front), by their bounds, like the Inspector\'s Arrange: align = every object\'s min / center / max edge to the same line (default the group\'s own bounds; to = an object they line up WITH, which stays); distribute = 3+ objects evenly by centers or by equal gaps, the two outermost staying. along = a line at ANY angle instead of an axis: a wall\'s uuid (its length, turned with it) or {from, to}; the objects stand in a row on one side (side: front = the wall\'s own +Z face, back, on, or toward [x, z]; default the side they are on now), gap metres off its face, spread even over its length (or metres centre to centre, or keep), keeping their order; the answer gives the line, the distance out and the steps between neighbours, so check those numbers. drop: true then rests each on the surface below it (alone: drop only). Rotated and nested objects are measured by their world bounds. One undo step.',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, description: 'the uuids' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					edge: { type: 'string', enum: ['min', 'center', 'max'], description: 'align: default center' },
					to: { type: 'string', description: 'align: line up with this object (it stays)' },
					distribute: { type: 'string', enum: ['centers', 'gaps'] },
					along: { description: 'a wall uuid, or {from: [x, z], to: [x, z]}' },
					side: { description: '"front" / "back" / "on", or toward [x, z]' },
					gap: { type: 'number', description: 'metres off the face (0.02)' },
					spread: { description: '"even" / "keep" / metres' },
					drop: { type: 'boolean' }
				},
				required: ['objects']
			}
		},
		boolean: {
			full: 'boolean_objects',
			actionBrief: 'Cut one mesh out of another, join two, or keep the overlap (vector shapes stay so); answers closed. An open Edit Mesh is Done first.',
			description: 'Combine two MESH objects like Mesh ▸ Boolean (two vector shapes combine as a Shape op and stay vector shapes): subtract = cut the cutter out of the object (a window out of a wall), union = one solid, intersect = only where they overlap. The object keeps its uuid and first material; the cutter is deleted unless keepCutter. Closed meshes give clean results (the answer says closed: true / false and counts open edges). Edit Mesh open on either is Done first (its edits kept). One undo step brings both back. The answer names the engine: "module" = the official Mesh booleans module (two closed meshes always give a closed mesh), "built-in" otherwise. Without the module the person may first be asked to let you load it (the answer says how to go on); after a No the built-in engine does the cut.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the mesh that keeps the result' },
					cutter: { type: 'string' },
					op: { type: 'string', enum: ['union', 'subtract', 'intersect'] },
					keepCutter: { type: 'boolean' }
				},
				required: ['object', 'cutter', 'op']
			}
		},
		convert: {
			full: 'convert_to_mesh',
			actionBrief: 'Merge objects or a group into ONE mesh.',
			description: 'Merge a group, or two or more objects, into ONE new mesh like Convert to mesh: shapes baked where they stand, every material kept as a slot, the originals deleted (a new uuid; rigged models are refused). Needed before edit_mesh or a boolean on a group. One undo step. byLook: true = merge static parts to save draw calls: parts with the same look (equal colour, numbers and images) share one slot and draw as ONE call, answered as drawCalls (a phone\'s budget is about 150).',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, description: 'one group, or the objects to merge' },
					name: { type: 'string', description: 'default: the first object\'s name' },
					byLook: { type: 'boolean' }
				},
				required: ['objects']
			}
		},
		check: {
			full: 'check_shapes',
			title: 'Check a build in words',
			marks: { read: true },
			actionBrief: 'A build in words (default the whole scene): what floats, what is inside another object, open edges, size against the scene. rank: true = the whole scene ranked worst first: each finding\'s fix is one update_objects, fixAll does the page (use it only for fix everything).',
			description: 'Check a build in words before you say it is done: which parts float (and how far above what), which are inside another object or under the floor, which have open edges or loose pieces, and each part\'s size against the scene\'s typical object and a person. uuids = the parts (default the whole scene, at most 50). Names and counts only, capped at 10 per finding. rank: true = what looks wrong in the whole scene, worst first, each with its own fix (one update_objects); fixAll = all on the page. Prefer single fixes when the person asked about one thing, fixAll when they said fix everything. Changes nothing.',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					uuids: {
						type: 'array',
						items: { type: 'string' },
						description: 'the parts to check (default the whole scene); with rank: the things to judge (a part = its top-level thing), default the whole scene'
					},
					rank: {
						type: 'boolean',
						description: 'the whole scene as ONE list ranked by severity (high, medium, low): floating, sunk into a floor, intersecting side by side, off-scale against a named real size or the scene; each finding with its own fix (one update_objects), and fixAll = one update_objects for the page. Cameras, lights, text, measurements, paths and sensors are skipped; a group is one thing'
					},
					limit: { type: 'number', description: 'rank: findings a page (20, at most 100)' },
					from: { type: 'number', description: 'rank: the first finding of the page (an answer\'s next)' }
				}
			}
		},
		bones: {
			full: 'create_bones',
			title: 'Give a built object bones',
			marks: { destructive: true },
			actionBrief: 'Bones for a mesh, group or a program\'s model.',
			description: 'Give an object built in the app (one mesh, or a group of part meshes) a skeleton so it can bend. List bones as {name, parent, head: [x, y, z]} in the object\'s OWN space (rest rotations are identity; +y up), and / or chains for a tail, a neck or a leg: {name, parent, from, to, count} or {name, parent, points} makes name1..nameN. Skin weights are automatic (nearest bone, soft at the joints, 4 per vertex); in a group, each part follows only the bones that run through it unless parts pins it. A model from build_with_code takes bones as it is: a second call, no code in the program; call it when all its parts are in list_scene.\nA CREATURE (one closed skin, or many parts that must move as one): skin: "body" weighs all parts as one surface; small hard bits (horns, teeth, claws, eyes) stay stiff and ride on the skin. Give a jaw, an ear or a tail its AREA, or it drags the skin beside it: first: true (it takes its area before the others) with limits = planes it only moves skin behind, e.g. an ear {at: its base, dir: base to tip, soft: a third of its length}. A MOUTH: mouth {bone, corner, lip} gives the jaw what lies under that line, cuts the closed skin along it and lines the inside, so the jaw opens and the upper snout stays (cut: false when the model has an open mouth). FOUR LEGS: landmarks (named points, one side; the other is mirrored) makes the whole skeleton with those areas and the mouth: let the program that builds the animal log its own points. Any of these can take some seconds. Then pose the jaw, neck and legs and take screenshots.\nThe object keeps its uuid and becomes a rigged model (its part meshes are no longer separate objects); one undo step. Afterwards: key the bones by name (animate_parts), constrain them (rig), or pose them per frame from a Script node with api.bone(name).',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					bones: {
						type: 'array',
						maxItems: 64,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'letters, digits, _' },
								parent: { type: 'string', description: 'a bone name; absent = a root bone' },
								head: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'where the bone starts (its joint)' },
								tail: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'where it ends; default = its child\'s head' },
								first: { type: 'boolean', description: 'takes its area before the other bones (jaw, ear, tail)' },
								limits: {
									type: 'array',
									maxItems: 4,
									description: 'planes the bone moves skin behind',
									items: {
										type: 'object',
										properties: {
											at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
											dir: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'towards the bone\'s own area' },
											soft: { type: 'number', minimum: 0, description: 'metres it fades in over' }
										},
										required: ['at', 'dir', 'soft']
									}
								}
							},
							required: ['name', 'head']
						}
					},
					chains: {
						type: 'array',
						maxItems: 32,
						items: {
							type: 'object',
							properties: {
								name: { type: 'string', description: 'the bones are name1..nameN' },
								parent: { type: 'string', description: 'the bone the first one hangs from' },
								from: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
								to: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
								count: { type: 'integer', minimum: 1, maximum: 16, description: 'bones between from and to (default 3)' },
								points: {
									type: 'array',
									minItems: 2,
									maxItems: 17,
									items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
									description: 'the joints of a bent chain, instead of from / to / count'
								}
							},
							required: ['name']
						}
					},
					space: { type: 'string', enum: ['local', 'world'], description: 'heads, tails and chain points in the object\'s own space (default) or the scene\'s' },
					blend: { type: 'number', minimum: 0, maximum: 2, description: 'joint softness as a share of the bone length (default 0.2; 0 = hard joints)' },
					parts: {
						type: 'object',
						description: 'part mesh name -> [bone names] it may follow',
						additionalProperties: { type: 'array', items: { type: 'string' } }
					},
					skin: { type: 'string', enum: ['parts', 'body'], description: 'parts (default) = each part by itself; body = all parts as one skin' },
					mouth: {
						type: 'object',
						description: 'corner of the mouth and front of the lips, both on the middle line',
						properties: {
							bone: { type: 'string', description: 'the jaw' },
							corner: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
							lip: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
							chin: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'tip of the lower jaw, when it ends behind the nose' },
							cut: { type: 'boolean', description: 'false = the model has an open mouth already' }
						}
					},
					landmarks: {
						type: 'object',
						description: 'four legs, each [x, y, z], y up: nose, skull (where the neck meets it), earBase, earTip, neckBase, shoulder, elbow, wrist, frontPaw, frontToe, hip, knee, hock, hindPaw, hindToe; tail = 2 to 9 points, root to tip; for a mouth also mouth (its corner), jawTip, lip. Bones: Root Hips Spine Chest Neck Neck2 Head Jaw EarL FUpperL FLowerL FFootL FToeL HUpperL ... Tail1 ...',
						additionalProperties: { type: 'array' }
					}
				},
				required: ['object']
			}
		},
		deform: {
			full: 'deform_shape',
			title: 'Deform a shape with a lattice',
			marks: { destructive: false },
			actionBrief: 'Reshape, mesh untouched: preset squash | stretch | bend | twist | taper | skew (amount, axis) or lattice control points (2 to 5 per axis); an object, a model or a group; apply bakes it, remove takes it off.',
			description: 'Change an object\'s SHAPE without editing its mesh: a lattice (a box of control points around it; moving a point pulls the surface near it) on any object, a model or a whole group. preset = squash | stretch | bend | twist | taper | skew with amount (0.3 = 30 % of its size; bend / twist: 1 = 90 degrees) along axis x | y | z (default y; squash and stretch keep the volume and hold the low face, as a ball on the ground does). Or points = {"index": [x, y, z]} offsets in metres from each control point\'s rest place (index = i + nx * (j + ny * k), i along x). lattice = [nx, ny, nz] control points per axis, 2 to 5 (default [2, 2, 2]; more points = finer control; changing it keeps the shape). smooth: true = one smooth curve through all points (Bezier), false = straight between neighbours. It stays editable (the mesh is untouched): apply: true bakes it into the mesh and removes the lattice, remove: true takes it off. To switch between shapes over time use shape_form; to animate it use key_object with deform / form in the keys. screenshot shows the result. One undo step; every peer sees it.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					lattice: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					preset: { type: 'string', enum: ['squash', 'stretch', 'bend', 'twist', 'taper', 'skew'] },
					amount: { type: 'number' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					points: { type: 'object', description: '{"index": [x, y, z]} offsets in metres; unnamed points keep theirs' },
					smooth: { type: 'boolean' },
					order: {
						type: 'string',
						enum: ['post', 'pre'],
						description: 'a skinned model only: post (default) = the lattice stays put and the posed body moves through it; pre = the shape change rides the bones'
					},
					apply: { type: 'boolean' },
					remove: { type: 'boolean' }
				},
				required: ['object']
			}
		},
		settle: {
			full: 'settle_objects',
			title: 'Settle objects into the ground',
			marks: {},
			actionBrief: 'Beds things into the ground they stand on: earth, soil, shade.',
			description:
				'Make things look like they belong to the ground they stand on, not placed ON it: each sinks a little by size and shape, and one mesh "Settled ground" in the ground\'s own material banks earth against them, with bare soil, a dark foot, crumbs, and blades and dead leaves where the ground is green or brown; scatter at their feet is thinned. Use it LAST, outdoors, after the things have their final place: rocks, logs, crates, tents, posts on a terrain, a plane or any wide surface (not indoor floors). After moving one, call it again: it replaces the old earth. The ground is never edited; remove: true takes the earth away. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					objects: { type: 'array', items: { type: 'string' }, description: 'uuids, 1 to 60; things that stand near each other in one call' },
					amount: { type: 'number', minimum: 0.1, maximum: 2, description: 'how much earth (default 1)' },
					sink: { type: 'boolean', description: 'false: leave their heights as they are' },
					grass: { type: 'boolean', description: 'blades at the foot (default: where the ground is green)' },
					litter: { type: 'boolean', description: 'dead leaves at the foot (default: on brown and green ground)' },
					remove: { type: 'boolean', description: 'only take their settled ground away' }
				},
				required: ['objects']
			}
		},
		drape: {
			full: 'drape_cloth',
			title: 'Let a cloth settle under its weight',
			marks: { destructive: true },
			actionBrief: 'A cloth mesh settles into folds, or hangs from pins.',
			description:
				'Let a cloth (a blanket, tablecloth, towel, curtain, flag: a flat mesh with enough segments, 60 to 20000 points) settle under its own weight: place it just above what it should lie on, then call this. It lands on the objects within fall metres and on the ground (y = 0), folds over their edges, and keeps that shape as an ordinary mesh (nothing moves later; cloth that keeps moving: update_objects "cloth.fabric"). weight 0 airy to 1 heavy, stiffness 0 silk to 1 canvas. pins hold points still: "corners", "top" (a curtain), or world places [[x, y, z], ...] on the cloth. thickness = the gap it keeps to a surface. The answer says how many points touch something. One undo step; seconds of work.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the cloth uuid (list_scene)' },
					pins: { type: ['string', 'array'], items: { type: 'array', items: { type: 'number' } }, description: '"none" (default), "corners", "top" or world places' },
					weight: { type: 'number', minimum: 0, maximum: 1, description: 'default 0.5' },
					stiffness: { type: 'number', minimum: 0, maximum: 1, description: 'default 0.3' },
					thickness: { type: 'number', description: 'metres (default up to 0.01)' },
					fall: { type: 'number', description: 'metres around it that count as something to land on (default 2)' },
					ground: { type: 'boolean', description: 'false: no floor at y = 0' },
					seconds: { type: 'number', description: 'how long it may take to come to rest, 1 to 20 (default 6)' }
				},
				required: ['object']
			}
		},
		form: {
			full: 'shape_form',
			title: 'Named forms of a deformed object',
			marks: { destructive: false },
			actionBrief: 'Named forms of a deformed object ("rest" always exists): op save | apply (seconds, ease) | rename (to) | delete | list.',
			description: 'Named FORMS of a deformed object (an object with a lattice: deform_shape first). A form is one set of control-point positions; "rest" (no deformation) always exists. op save = keep the shape it has now under name (or give preset + amount + axis, or points, to save that shape WITHOUT changing what is shown) · apply = go to form name, blending over seconds (default 0.4; 0 = at once) with ease linear | in | out | inout | spring, on every peer · rename = form name gets the name to (timeline keys that name the old form are not renamed) · delete · list. "rest" with seconds 0 = Reset. Forms are saved with the object. To cycle forms in time, key them: key_object {keys: [{t, form}]}.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string' },
					op: { type: 'string', enum: ['save', 'apply', 'rename', 'delete', 'list'] },
					name: { type: 'string' },
					to: { type: 'string', description: 'rename: the new name' },
					seconds: { type: 'number' },
					ease: { type: 'string', enum: ['linear', 'in', 'out', 'inout', 'spring'] },
					preset: { type: 'string', enum: ['squash', 'stretch', 'bend', 'twist', 'taper', 'skew'] },
					amount: { type: 'number' },
					axis: { type: 'string', enum: ['x', 'y', 'z'] },
					points: { type: 'object' }
				},
				required: ['object', 'op']
			}
		},
		unwrap: {
			wasAction: ['set_look.unwrap'],
			full: 'uv_unwrap',
			title: 'Unwrap UVs',
			marks: { destructive: true },
			actionBrief: 'New UVs: smart, box, planar, cylindrical, spherical, seams …',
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
			wasAction: ['set_look.uv'],
			full: 'set_uv',
			title: 'Set texture tiling or face mapping',
			marks: { destructive: true },
			actionBrief: 'Tile, shift or rotate a slot\'s textures: tiling: 4 = four repeats, tileSize: 0.3 = one repeat is 30 cm.',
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
			wasAction: ['set_look.uv_islands'],
			full: 'uv_islands',
			title: 'Read UV islands and overlap',
			marks: { read: true },
			actionBrief: 'An object\'s UV islands and their overlaps.',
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
			wasAction: ['set_look.uv_transform'],
			full: 'transform_uv',
			title: 'Move, turn, scale or flip a texture mapping',
			marks: { destructive: true },
			actionBrief: 'Move, turn, scale or flip the UVs of faces or islands (UV-view numbers).',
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
		}
	}
};
