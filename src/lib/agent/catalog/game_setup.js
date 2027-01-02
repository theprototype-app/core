// 2.0 D0, the one tool catalog: the game_setup family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'game_setup',
	actions: {
		spawn: {
			full: 'place_spawn',
			title: 'Set where Play starts',
			marks: { destructive: true },
			description: 'Where Play starts: position [x, y, z] of the player\'s feet (or object: a uuid to stand on top of), facing a point [x, y, z] or an object uuid (or yaw in radians, 0 faces -Z); clear: true removes it. Several players: points marks objects as start points and rule deals players onto them (ring = around the spawn, the default; slots = one each in order; random; team = their team\'s points). fall: the height below which a fallen player goes back to their start (default -50, null = never). One undo step.',
			parameters: {
				type: 'object',
				properties: {
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
					object: { type: 'string' },
					facing: { type: ['array', 'string'], items: { type: 'number' } },
					yaw: { type: 'number' },
					clear: { type: 'boolean' },
					points: { type: 'array', items: { type: 'object', properties: { object: { type: 'string' }, team: { type: 'integer' }, order: { type: 'number' }, remove: { type: 'boolean' } }, required: ['object'] } },
					rule: { type: 'string', enum: ['ring', 'slots', 'random', 'team'] },
					teams: { type: 'integer' },
					fall: { type: ['number', 'null'] }
				}
			}
		},
		play_camera: {
			full: 'set_play_camera',
			title: 'Set the play camera and opening view',
			marks: { destructive: true },
			actionBrief: 'How Play looks: mode first (the player\'s eyes), third (behind), side (side-scroller), top (top-down), kart (the player drives: topSpeed m/s, accel, turnRate), glide (the player is a bird: style, cruise m/s, bird = the model to be) or none (default), with speed, jumpHeight, eyeHeight, fly. openingView: where the editor camera starts ("here" = the person\'s view now).',
			description: 'How Play looks and where the editor opens. mode: first = through the player\'s eyes; third = behind the player (distance, height above the head, collide: walls pull the camera in); side = a side-scroller (the player walks a locked plane left / right, the view leads by lookAhead); top = top-down (angle in degrees, distance); kart = the player drives, seen from behind: forward / back is gas and brake, left / right steers, it follows the ground and walls stop it (topSpeed 1 to 60 m/s, default 14; accel 1 to 60; turnRate 0.3 to 6 radians a second; in VR the player walks); glide = the player is a gliding bird, seen from behind: diving gains speed, climbing spends it, Space beats the wings, Shift dives, Q / E roll, C loop, R half turn, wind and Wind Zones carry it, a crash goes back to the start or the last race gate (style glider, hunter or acrobat; cruise 8 to 60 m/s, default 26; turnRate 0.3 to 3; help: false = no steering help; tricks: false = none; lean 0 to 1 = how much the camera leans with the bird; widen 0 to 30 degrees at top speed; calm: true = camera without both; bird: an object\'s name, the player looks like it for everyone, a copy per player, front along -Z, clips named Glide / Beat / Dive / Fold / Flare follow the flight, the object itself stays and may be hidden, "" = the avatar; in VR a plain flier); the wheel zooms third / side / top between minZoom and maxZoom. Every mode walks (fly: true to fly, first / third only) with speed, jumpHeight, eyeHeight, gravity (speed: metres per 1/60 s, 0.01 to 1, 0.1 = 6 m/s): one Character Controller node in the scene graph, changed in place on a second call; your own avatar is drawn in third / side / top. none = the default Play camera. orbit / fixed are not Play cameras (the answer says what to use instead). openingView (H6): where the editor camera starts when the scene opens: {position, target}, "here" (the person\'s view now), "spawn" (behind the player), "frame" (the whole scene) or null; saved with the scene, nobody\'s view moves now.',
			parameters: {
				type: 'object',
				properties: {
					mode: { type: 'string', enum: ['first', 'third', 'side', 'top', 'kart', 'glide', 'orbit', 'fixed', 'none'] },
					style: { type: 'string', enum: ['glider', 'hunter', 'acrobat'] },
					cruise: { type: 'number', minimum: 8, maximum: 60 },
					help: { type: 'boolean' },
					tricks: { type: 'boolean' },
					lean: { type: 'number', minimum: 0, maximum: 1 },
					widen: { type: 'number', minimum: 0, maximum: 30 },
					calm: { type: 'boolean' },
					bird: { type: 'string' },
					fly: { type: 'boolean' },
					topSpeed: { type: 'number', minimum: 1, maximum: 60 },
					accel: { type: 'number', minimum: 1, maximum: 60 },
					turnRate: { type: 'number', minimum: 0.3, maximum: 6 },
					speed: { type: 'number', minimum: 0.01, maximum: 1 },
					jumpHeight: { type: 'number', minimum: 0, maximum: 5 },
					eyeHeight: { type: 'number', minimum: 0.2, maximum: 3 },
					gravity: { type: 'boolean' },
					distance: { type: 'number', minimum: 0.5, maximum: 60 },
					height: { type: 'number', minimum: -2, maximum: 10 },
					lookAhead: { type: 'number', minimum: 0, maximum: 10 },
					angle: { type: 'number', minimum: 15, maximum: 90 },
					minZoom: { type: 'number', minimum: 0.5, maximum: 60 },
					maxZoom: { type: 'number', minimum: 0.5, maximum: 120 },
					collide: { type: 'boolean' },
					openingView: {
						type: ['object', 'string', 'null'],
						description: '{position: [x,y,z], target: [x,y,z]}, "here", "spawn", "frame" or null',
						properties: {
							position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
							target: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }
						}
					}
				}
			}
		},
		levels: {
			full: 'set_levels',
			description: 'The game\'s ONE Levels table: the levels in play order, each {name, scene (a project scene), spawn (an object name to start at), goal}; keep = what carries from level to level (score, inventory, health, or "var:<name>" for a named variable; New game resets them); unlock = all | sequential. levels replaces the list, add appends, update [{id, …}] patches, remove [ids] drops, clear: true removes the table; no field reads it. The Go to level / Next level / Finish level nodes and portals use this same table. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					levels: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string', description: 'a stable id (default: from the name)' },
								name: { type: 'string' },
								scene: { type: 'string', description: 'a project scene name: the level is that scene' },
								spawn: { type: 'string', description: 'the name of an object to start at (a Checkpoint, a Portal or any marker), in the level\'s scene' },
								goal: { type: 'string', description: 'one line the player reads' }
							}
						}
					},
					add: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string', description: 'a stable id (default: from the name)' },
								name: { type: 'string' },
								scene: { type: 'string', description: 'a project scene name: the level is that scene' },
								spawn: { type: 'string', description: 'the name of an object to start at (a Checkpoint, a Portal or any marker), in the level\'s scene' },
								goal: { type: 'string', description: 'one line the player reads' }
							}
						}
					},
					update: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								id: { type: 'string', description: 'a stable id (default: from the name)' },
								name: { type: 'string' },
								scene: { type: 'string', description: 'a project scene name: the level is that scene' },
								spawn: { type: 'string', description: 'the name of an object to start at (a Checkpoint, a Portal or any marker), in the level\'s scene' },
								goal: { type: 'string', description: 'one line the player reads' }
							}
						}
					},
					remove: { type: 'array', items: { type: 'string' } },
					keep: { type: 'array', items: { type: 'string' } },
					unlock: { type: 'string', enum: ['all', 'sequential'] },
					clear: { type: 'boolean' }
				}
			}
		},
		portal: {
			full: 'set_portal',
			description: 'A Portal: a doorway that takes the player who walks through it somewhere else, ONE player at a time. Target: level (a Levels-table row id or name), or scene (a project scene) and / or spawn (an object name to arrive at), or back: true (where they came from). transition = fade | iris | card | none (VR always fades); loading = this portal\'s own loading screen. New: position or at; change one: object (uuid). What the game keeps (set_levels keep) carries through. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'its base [x, y, z] (a new one)' },
					at: { type: 'object', description: 'placement like create_objects: {ping: "latest"} = at the person\'s ping' },
					yaw: { type: 'number', description: 'turn in radians; its arrow points -Z at 0 (arriving players face the arrow)' },
					face_user: { type: 'boolean' },
					name: { type: 'string' },
					object: { type: 'string', description: 'uuid of an existing one to change (leave out to place a new one)' },
					show: { type: 'boolean', description: 'false = invisible in Play (still works): a trigger inside your own doorway' },
					level: { type: 'string' },
					scene: { type: 'string' },
					spawn: { type: 'string' },
					back: { type: 'boolean' },
					transition: { type: 'string', enum: ['fade', 'iris', 'card', 'none'] },
					loading: {
						type: ['object', 'null'],
						properties: {
							preset: { type: 'string', enum: ['fade', 'bar', 'logo', 'image', 'item'] },
							background: { type: 'string', description: '#rrggbb' },
							image: { type: 'string', description: 'an image URL or library item (the image preset)' },
							logo: { type: 'string' },
							textColor: { type: 'string' },
							bar: { type: 'object', properties: { style: { type: 'string', enum: ['thin', 'thick'] }, color: { type: 'string' } } },
							tips: { type: 'array', items: { type: 'string' } },
							title: { type: 'string' }
						}
					}
				}
			}
		},
		checkpoint: {
			full: 'set_checkpoint',
			description: 'A Checkpoint pad: stepping on it saves THAT player\'s progress there; after a fall (or Back to checkpoint, or reloading an exported game) they come back to it. New: position or at; change one: object (uuid). label = what the flash says. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'its base [x, y, z] (a new one)' },
					at: { type: 'object', description: 'placement like create_objects: {ping: "latest"} = at the person\'s ping' },
					yaw: { type: 'number', description: 'turn in radians; its arrow points -Z at 0 (arriving players face the arrow)' },
					face_user: { type: 'boolean' },
					name: { type: 'string' },
					object: { type: 'string', description: 'uuid of an existing one to change (leave out to place a new one)' },
					label: { type: 'string' },
					show: { type: 'boolean', description: 'false = no message when reached (it still saves)' }
				}
			}
		},
		loading: {
			full: 'set_loading',
			description: 'The loading screen every level change shows (only when the load takes a moment; at least 0.4 s once shown): preset fade | bar | logo | image | item, background, image, logo, bar {style, color}, tips (lines that rotate), title; clear: true = the default bar. Fields you leave out stay. Needs a Levels table (set_levels). No field reads it. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					preset: { type: 'string', enum: ['fade', 'bar', 'logo', 'image', 'item'] },
					background: { type: 'string', description: '#rrggbb' },
					image: { type: 'string', description: 'an image URL or library item (the image preset)' },
					logo: { type: 'string' },
					textColor: { type: 'string' },
					bar: { type: 'object', properties: { style: { type: 'string', enum: ['thin', 'thick'] }, color: { type: 'string' } } },
					tips: { type: 'array', items: { type: 'string' } },
					title: { type: 'string' },
					clear: { type: 'boolean' }
				}
			}
		},
		npc: {
			full: 'set_npc',
			title: 'Make an object an enemy',
			marks: { destructive: true },
			actionBrief: 'Make an object an ENEMY (an NPC) in ONE call: it walks the navmesh, patrols, sees the player in a cone (sight), hears (hearing), chases and attacks, then walks back. path = "new" makes its loop patrol path around it in this same call (no Path first), a Path object uuid follows that one, "none" guards the spot. remove: true makes it an ordinary object again.',
			description: 'Make an object an ENEMY (an NPC): it walks the navmesh (baked from the scene, round walls), patrols a Path, sees the player in a cone (sight angle + range, blocked by walls), hears noises (hearing radius; louder noises reach further), chases, attacks in attack range (an "attack" event every attack.every s), gives up after giveUp s without the player and walks back to its path or home spot. A target it cannot reach stops it at the closest point with an "unreachable" event. path = a Path object uuid, "new" (a loop path around it) or "none" (guard the spot). Fields you leave out keep their value (the defaults on a new enemy). remove: true makes it an ordinary object again. Same as the object menu\'s "Make this an enemy" sheet. One undo step (two with path "new": the path, then the enemy).',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the uuid of the object that becomes the enemy' },
					path: { type: 'string', description: 'a Path object uuid, "new" or "none"' },
					sight: {
						type: 'object',
						properties: { angle: { type: 'number', description: 'degrees, 10..360 (default 100)' }, range: { type: 'number', description: 'm (default 12)' } }
					},
					hearing: { type: 'number', description: 'm, how far a normal noise is heard (default 6)' },
					chase: { type: 'number', description: 'm, it gives up when the player gets further than this (default 25)' },
					attack: {
						type: 'object',
						properties: { range: { type: 'number', description: 'm (default 1.6)' }, every: { type: 'number', description: 's between attacks (default 1)' } }
					},
					speed: { type: 'number', description: 'walking speed on patrol, m/s (default 1.6)' },
					run: { type: 'number', description: 'chase speed, m/s (default 3.6)' },
					giveUp: { type: 'number', description: 's without seeing or hearing the player before it returns (default 4)' },
					alert: { type: 'number', description: 's it looks toward a noise before searching (default 1.5)' },
					remove: { type: 'boolean' }
				},
				required: ['object']
			}
		},
		title: {
			full: 'set_title_screen',
			description: 'The game\'s title screen (a start screen with Continue / Play / Load game / Settings): title, subtitle, background scene | color | image (scene = the game\'s own scene dimmed behind it), color (for color), image (a library image hash, for image), editor (false = not shown when you press Play in the editor; play links and exports always open on it); clear: true = no title screen. Fields you leave out stay. No field reads it.',
			parameters: {
				type: 'object',
				properties: {
					title: { type: 'string' },
					subtitle: { type: 'string' },
					background: { type: 'string', enum: ['scene', 'color', 'image'] },
					color: { type: 'string', description: 'a hex colour, #102030' },
					image: { type: 'string', description: 'a library image hash' },
					editor: { type: 'boolean' },
					clear: { type: 'boolean' }
				}
			}
		},
		pause: {
			full: 'set_pause_menu',
			description: 'The pause menu every game has (Esc / Start / the Menu button): pauses = false keeps the game running while the menu is open (it only ever pauses when nobody else is playing); autoAdmit = true lets people who ask to join in while the host plays (AI agents and blocked people still ask). No field reads it.',
			parameters: { type: 'object', properties: { pauses: { type: 'boolean' }, autoAdmit: { type: 'boolean' } } }
		},
		saves: {
			full: 'set_save_slots',
			description: 'Three named save slots for the game (time, level, a picture): on = true adds Save game / Load game to the menu and Continue to the title screen; a Checkpoint then saves into the slot in use. Saved on the player\'s device. No field reads it.',
			parameters: { type: 'object', properties: { on: { type: 'boolean' } } }
		},
		dialogue: {
			full: 'set_dialogue',
			title: 'Give an object a talk',
			marks: { destructive: true },
			description: 'Give an object a TALK (an NPC, a sign, a door that speaks): its lines show in a box at the bottom of the screen (a world-locked panel in VR), ONLY for the player who walked up to it or clicked it (who: "everyone" shows each player their own copy). lines = [{speaker?, text, choices?: [{text, set?: {name, value, op?}, goto?}], label?, goto?, set?}]: a missing speaker is the object\'s name; a choice can set a game variable (scope "shared", or "player" = each player\'s own) and/or jump to the line with that label ("end" finishes). if: "bread = 1" on a line or a choice shows it only while that game variable holds (= != < > <= >=, or "name" / "not name"; a variable never set reads 0), so a talk can branch on an earlier choice. Or script = the same as text: "Speaker: line", "> choice [set x = 1] -> label", "# label", "-> end", "[if bread = 1] Speaker: line", "[if gold < 2] -> poor". start: "near" (default: within radius m) | "click" | "none" (wire your own trigger into the node). The node pulses when the talk ends. Call with only object to read it; remove: true takes it away. A second call changes the same talk. One undo step.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'the uuid of the object that talks' },
					lines: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								speaker: { type: 'string' },
								text: { type: 'string' },
								label: { type: 'string', description: 'a name a choice or goto can jump to' },
								if: { type: 'string', description: 'show this line (and run its set / goto) only while it holds: "bread = 1", "gold >= 5", "not met"' },
								choices: {
									type: 'array',
									items: {
										type: 'object',
										properties: {
											text: { type: 'string' },
											if: { type: 'string', description: 'offer this choice only while it holds' },
											set: {
												type: 'object',
												properties: { name: { type: 'string' }, value: { type: ['number', 'string'] }, op: { type: 'string', enum: ['set', 'add', 'subtract', 'toggle'] } },
												description: 'a variable the choice changes'
											},
											goto: { type: 'string' }
										}
									}
								},
								set: {
									type: 'object',
									properties: { name: { type: 'string' }, value: { type: ['number', 'string'] }, op: { type: 'string', enum: ['set', 'add', 'subtract', 'toggle'] } },
									description: 'a variable the choice changes'
								},
								goto: { type: 'string', description: 'after this line, jump to the line with this label ("end" finishes)' },
								portrait: { type: 'string', description: 'the speaker\'s picture: an image name or hash in the library' }
							}
						}
					},
					script: { type: 'string', description: 'the talk as script text (instead of lines)' },
					start: { type: 'string', enum: ['near', 'click', 'none'] },
					radius: { type: 'number', description: 'm, for start "near" (default 2.5)' },
					who: { type: 'string', enum: ['me', 'everyone'] },
					scope: { type: 'string', enum: ['shared', 'player'], description: 'what a choice\'s set writes (default shared)' },
					portraits: { type: 'object', description: '{speaker: image name or hash}' },
					remove: { type: 'boolean' }
				},
				required: ['object']
			}
		}
	}
};
