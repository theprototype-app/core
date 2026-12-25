// 2.0 D0, the one tool catalog: the effects family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'effects',
	actions: {
		terrain: {
			full: 'terrain',
			title: 'Make or shape terrain',
			marks: { destructive: true },
			actionBrief: 'Make a terrain (no uuid: size, position) or change one (uuid): shape by noise (height = the highest peak, detail, edges flat|island|bowl with rim, seed), sculpt and paint with ops (flatten level = one world height), colour with up to 4 layers.',
			description: 'Make or change a terrain. Without uuid it makes one (size metres, at position); with uuid it changes that one. Shape by noise: height (the highest peak, metres: the answer says the peak it got), detail (0.005-0.6), octaves, ridged, warp, edges (flat|island|bowl: island sinks the rim below the water so it rises out of a sea: rim metres, default -2 on a new island; bowl raises the rim: rim metres 0-40 is its wall height above the floor), seed; amplitude is the raw noise scale if you want it. Sculpt with ops [{op: raise|lower|smooth|flatten, at: [x, z] from the terrain\'s centre, radius, strength 0-1, height (metres, raise/lower), level (flatten: the WORLD height to level to, or "first" = the first flatten pad\'s height in this call, so pads along a track are one height), passes}] and paint with {op: "paint", at, radius, layer 0-3, strength}; a flatten answers pad {y (world height of the flat ground), radius, at} to build on. layers: up to 4 {color, texture (a library hash or a pattern name like grass, sand, stone), tiling}: layer 0 covers the ground until you paint the others; paintBy: "height" paints them for you, layer 0 in the low ground up to the last on the peaks. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					name: { type: 'string' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					size: { type: 'number', minimum: 1, maximum: 200 },
					height: { type: 'number', minimum: 0, maximum: 100, description: 'the highest peak, metres' },
					amplitude: { type: 'number', minimum: 0, maximum: 40, description: 'the raw noise scale (height sets it for you)' },
					paintBy: { type: 'string', enum: ['height'], description: 'paint the layers by height: layer 0 low, the last layer on the peaks' },
					detail: { type: 'number' },
					octaves: { type: 'integer', minimum: 1, maximum: 6 },
					ridged: { type: 'boolean' },
					warp: { type: 'number' },
					edges: { type: 'string', enum: ['flat', 'island', 'bowl'] },
					rim: { type: 'number', maximum: 40, minimum: -20, description: 'island: how far the edge sinks (0 to -20 metres, default -2 on a new island); bowl: how high the rim rises above the floor (0 to 40 metres)' },
					seed: { type: 'integer' },
					ops: { type: 'array', maxItems: 64, items: { type: 'object' } },
					layers: {
						type: 'array',
						maxItems: 4,
						items: {
							type: 'object',
							properties: {
								color: { type: 'string' },
								texture: { type: 'string' },
								pattern: {
									description: 'a procedural texture by name: wood (wood grain), planks (wooden planks with seams), brick (red brick in running bond), tiles (square tiles with grout), marble (white marble with veins), stone (cobbles / round stones), concrete (grey concrete), metal (brushed metal), grass (grass), sand (sand), fabric (woven fabric), checker (a checkerboard), stripes (stripes), noise (soft noise), or {name, colors: [dark, light, …], scale: repeats of the motif (1 = its own), seed, size: 128|256|512|1024}. It becomes a library image, shared as the person\'s setting allows.'
								},
								tiling: { type: 'number' }
							}
						}
					},
					force: { type: 'boolean', description: 'reshape even though it was hand-sculpted (the sculpting is lost)' }
				}
			}
		},
		scatter: {
			full: 'scatter',
			title: 'Scatter over a surface',
			marks: { destructive: true },
			actionBrief: 'Scatter many instances over a terrain or mesh (a forest, rocks on a beach): asset = a primitive or a search_assets model id; density per m² or count; rules {slope, height} and avoid. source = up to 200 REAL copies of an object.',
			description: 'Scatter many instances over a terrain or any mesh (a forest on hills, rocks on a beach, flowers on a slope): asset = a primitive (Box, Sphere, Cone, Cylinder, Capsule, Dodecahedron) or a model id from search_assets, or assets = up to 8 mixed evenly. density per m² (or count), scale range, rules {slope: [min°, max°], height: [min, max] m, layer: {i, min}} keep them where they belong. Cheap instancing, seeded (the same on every peer; seed picks another layout). avoid (or rules.avoid) = up to 16 places nothing lands on: an object uuid (its footprint: a path, a house, a portal), {uuid, radius} or {position, radius} (a clear circle, metres). All the assets of one call make ONE set (id names it). source = the uuid of an object you built: up to 200 REAL copies of it (editable, with its children, materials and behaviour) instead of instances: for one or a few copies in a row or mirrored, use duplicate. Returns the set id (or the copies\' uuids); remove: <set id> deletes a set. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					surface: { type: 'string', description: 'the terrain or mesh uuid' },
					asset: { type: 'string' },
					assets: { type: 'array', items: { type: 'string' }, maxItems: 8 },
					density: { type: 'number', description: 'instances per square metre, 0.01-4 (default 0.2)' },
					count: { type: 'integer', description: 'or an exact count, 1-8000' },
					scale: { description: '[min, max] size factors (default [0.8, 1.2]) or one number' },
					spacing: { type: 'number', description: 'minimum metres between instances' },
					randomRotation: { type: 'boolean', description: 'default true' },
					rules: {
						type: 'object',
						description: '{slope: [0, 25] degrees from flat, height: [min, max] metres, layer: {i: paint layer 0-3, min: 0-1}, avoid: the same list as avoid}'
					},
					seed: { type: 'integer', description: 'the same seed puts them in the same spots; another seed, another layout' },
					source: { type: 'string', description: 'the uuid of an object in the scene: scatter real copies of it (max 200) instead of asset' },
					avoid: {
						type: 'array',
						maxItems: 16,
						items: {
							anyOf: [
								{ type: 'string' },
								{
									type: 'object',
									properties: { uuid: { type: 'string' }, position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, radius: { type: 'number' } }
								}
							]
						},
						description: 'places to keep clear: an object uuid (its footprint), {uuid, radius} or {position, radius} (a circle, metres)'
					},
					id: { type: 'string', description: 'a name for the set (default from the first asset); remove takes it' },
					tint: { type: 'number', description: '0-1 colour variation' },
					sink: { type: 'number', description: 'metres pushed into the ground' },
					wind: { type: 'number', description: '0-1 lean in the scene wind (plants: 1)' },
					collider: { type: 'string', enum: ['none', 'box', 'sphere', 'hull'], description: 'physics for the instances (default none)' },
					remove: { type: 'string', description: 'a set id to delete instead' }
				},
				required: ['surface']
			}
		},
		water: {
			full: 'water',
			title: 'Add or change water',
			marks: { destructive: true },
			actionBrief: 'Water: without uuid it makes a body (kind tank, pool, round, lake or ocean; position = its bottom centre) or a river with falls (kind river, path); with uuid it changes one or makes an object water. The answer gives surface (world height).',
			description: 'Water: without uuid it makes a body of water: kind tank, pool, round, lake or ocean, size [w, h, d] (round: [diameter, depth, diameter]), at position (its bottom centre). kind river = water that bends, runs downhill and falls: path = 2-32 world points from the source down, on the ground; a waterfall = two points nearly above each other; width metres, speed m/s, foam and spray 0-1; the answer lists the falls. With uuid it changes one (or makes an object water with a preset). preset: pool, aquarium, ocean, lake, river, lava, swamp, toxic, ice. level 0-1 (how full; 1 = to the top), color (tints the whole body, shallow to deep), look {shallowColor, deepColor, clarity, foam, …}, waves {count, amplitude, wavelength, speed, direction}, flow. Things float in it in Play. remove: true makes it a plain object again. The answer gives surface (world height of the still water) and waves {height} (how far they rise and fall), and warns when a terrain lies inside that band. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					uuid: { type: 'string' },
					kind: { type: 'string', enum: ['tank', 'pool', 'ocean', 'lake', 'round', 'river'] },
					path: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
					width: { type: 'number' },
					speed: { type: 'number' },
					foam: { type: 'number' },
					spray: { type: 'number' },
					preset: { type: 'string' },
					size: { type: 'array', items: { type: 'number' } },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					name: { type: 'string' },
					level: { type: 'number' },
					color: { type: 'string' },
					look: { type: 'object' },
					waves: { type: 'object' },
					flow: { type: 'object' },
					remove: { type: 'boolean' }
				}
			}
		},
		particles: {
			full: 'create_particles',
			title: 'Add particles',
			marks: { destructive: true },
			description: 'Particles by preset name: sparkles, fire, smoke, dust, confetti, sparks, trail, wisps, fireflies, rain, snow. Without object it places an invisible emitter (an empty group, nothing drawn but the particles) at position (rain and snow hang at cloud height over it); with object it attaches to that object (a torch, a campfire log). overrides tune any field (count, lifetime, speed, gravity, sizeStart, colorStart, colorEnd, opacity, …). remove: true takes them off. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					preset: { type: 'string', enum: ['sparkles', 'fire', 'smoke', 'dust', 'confetti', 'sparks', 'trail', 'wisps', 'fireflies', 'rain', 'snow'] },
					object: { type: 'string', description: 'attach to this object (uuid) instead of placing an emitter' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					name: { type: 'string' },
					overrides: {
						type: 'object',
						description: 'particle fields: mode, count, lifetime, lifeJitter, shape, angle, radius, offset, speed, speedJitter, gravity, drag, turbulence, sizeStart, sizeEnd, colorStart, colorEnd, colorMode, opacity, fadeIn, fadeOut, sprite, blending, spin, space, aim, render, inherit, stretch, trail, trailSegments; rain/snow: area [w, d], density (drops per m², sets count; up to 4000 on quality High, else 500)'
					},
					remove: { type: 'boolean' }
				}
			}
		},
		sound: {
			full: 'place_sound',
			title: 'Place a sound',
			marks: { destructive: false, openWorld: true },
			description: 'A sound in the world: asset = a sound from search_assets kinds ["sound"] (a library hash / lib: id, or a pack sound pack:<name>/<file> (copied into the library on first use)) or an https URL of a sound file (it is checked and added to the library first). A sound you made or fetched yourself goes through assets upload (base64 bytes → a hash), so a site without CORS does not matter. Positional: heard near position (or on object), radius metres. Without on it loops all the time (a campfire crackle, a river); on: click | enter | exit | grab | hit plays it once when that happens on the object. One undo step for the file\'s node and its wiring.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: 'string', description: 'lib:<hash>, a library hash, pack:<name>/<file>, or https://…' },
					object: { type: 'string', description: 'put the sound on this object (uuid) instead of at position' },
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					name: { type: 'string' },
					volume: { type: 'number', minimum: 0, maximum: 1 },
					radius: { type: 'number' },
					loop: { type: 'boolean' },
					on: { type: 'string', enum: ['click', 'enter', 'exit', 'grab', 'hit'] },
					trim: {
						type: ['object', 'null'],
						description: 'how this scene plays the file, without changing it: start / end (seconds into the file; end 0 = its end), fadeIn / fadeOut (seconds), normalize (true = the loudest moment at -1 dB). Every player of this file in the scene uses it (sound nodes, timeline clips, the music, videos). null = the original. Its own undo step.',
						properties: { start: { type: 'number' }, end: { type: 'number' }, fadeIn: { type: 'number' }, fadeOut: { type: 'number' }, normalize: { type: 'boolean' } }
					}
				},
				required: ['asset']
			}
		},
		music: {
			full: 'set_music',
			title: 'Set the background music',
			marks: { destructive: true, openWorld: true },
			description: 'The scene\'s background music, heard by everyone in sync: asset = a library sound (hash / lib:), a pack sound pack:<name>/<file>, an https URL, or the hash assets upload gave you for your own music (null clears it), volume 0-1, play / stop. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					asset: { type: ['string', 'null'] },
					volume: { type: 'number', minimum: 0, maximum: 1 },
					play: { type: 'boolean' },
					stop: { type: 'boolean' },
					trim: {
						type: ['object', 'null'],
						description: 'how this scene plays the file, without changing it: start / end (seconds into the file; end 0 = its end), fadeIn / fadeOut (seconds), normalize (true = the loudest moment at -1 dB). Every player of this file in the scene uses it (sound nodes, timeline clips, the music, videos). null = the original. Its own undo step.',
						properties: { start: { type: 'number' }, end: { type: 'number' }, fadeIn: { type: 'number' }, fadeOut: { type: 'number' }, normalize: { type: 'boolean' } }
					}
				}
			}
		}
	}
};
