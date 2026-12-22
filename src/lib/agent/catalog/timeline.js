// 2.0 D0, the one tool catalog: the timeline family, one entry per action (`full` = the tool's own name).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default {
	family: 'timeline',
	actions: {
		list: {
			full: 'list_sequences',
			title: 'Read the sequences',
			marks: { read: true },
			actionBrief: 'Read sequences.',
			description: 'Read the scene\'s sequences (the Timeline\'s cutscenes), changing nothing. No arguments = every sequence briefly (id, name, length, autoplay, loop, its tracks); sequence = one in full: every shot, clip, sound, event and property key with ids and object names (what edit_sequence changes by id).',
			parameters: { type: 'object', properties: { sequence: { type: 'string', description: 'a sequence id or name: read this one in full' } } }
		},
		create: {
			full: 'create_sequence',
			title: 'Make a sequence (cutscene)',
			marks: { destructive: false },
			brief: 'Make a sequence (a cutscene on the Timeline) in ONE call: camera shots, clips of objects, audio with captions, events for the flow graph, and property keys, with its length, autoplay (it starts by itself when a player enters Play) and loop. tracks = [{kind: camera | clip | audio | event, name?, items: [...]}, or a property track {kind: "property", object, path, keys: [{t, v, ease}]}]; items: camera {t, dur, camera, to?} · clip {t, dur, object, clip?} · audio {t, dur, sound, caption?} · event {t, name}. Objects by uuid or exact name, times in seconds; a shot needs a camera object that exists. shots = a shot list (cast, places, beats) that makes one story camera and one shot per beat; style = how every move between two keys plays. One undo step; every peer gets it. Playing it in the game: autoplay, or a Play Sequence node. The style sheet, the shot list and examples to copy are in the full text.',
			actionBrief: 'A whole cutscene in one call; shots = a shot list it plays, style = a sheet.',
			description: 'Make a sequence (a cutscene on the Timeline) in ONE call: camera shots, clips of objects, audio with captions, events for the flow graph, and property keys, with its length, autoplay (it starts by itself when a player enters Play) and loop. One undo step; every peer gets it. The person\'s Timeline is not switched to it (show_timeline opens it). A shot needs a camera object that exists. Left out, duration fits what it holds (at least 10 s). Playing it in the game: autoplay, or a Play Sequence node (create_flow_nodes playseq). Objects by uuid or exact name, times in seconds. tracks = [{kind: camera | clip | audio | event, name?, items: [...]}, or a property track]. An item, by its track\'s kind: camera {t, dur, camera, to?, ease: smooth|linear} (a shot looks through a camera object; to = glide to another camera over the shot) · clip {t, dur, object, clip?, speed?} (clip = one of the object\'s clips, none = its default) · audio {t, dur, sound, gain?, caption?} (sound = a Library sound by name; caption = one line players with Captions see; a caption alone needs no sound) · event {t, name} (an On Sequence Event node hears it). t / dur in seconds; objects by uuid or exact name. A property track {kind: "property", object, path, keys: [{t, v, ease}]}: path = position, position.x|y|z, rotation ([x, y, z] degrees), rotation.x|y|z (degrees), scale, visible, camera.fov, camera.focus, camera.aperture, camera.roll, camera.exposure or constraint.<id>.weight; v = a number, [x, y, z] or true / false; ease = the curve to the next key: linear, smooth, ease-in, ease-out, ease-in-out, overshoot, anticipate, stepped, bounce (default smooth). The sequence style = how every move between two keys plays (a sheet {"format": "tp-anim-style"}, all fields optional, wrong values clamped and reported in the answer\'s style.notes): timing {scale 0.1-10, holdFrames 0-12, fps, stagger s, minMove s}, phases {anticipation {amount 0-1, share 0-0.4, ease}, action {ease}, overshoot {amount, share, ease}, settle {share, bounces 0-4, ease}}, squash {amount 0-0.6, along travel|up|x|y|z, keepVolume}, arc {lift 0-2}, overrides [{match {name glob | tag | uuid}, ...fields}] (first match wins). An ease = a name or four numbers [x1, y1, x2, y2]. Or the path of a .json in the Library ("Styles/snappy.style.json"); style: null takes it off (the keys as keyed come back). Examples to copy, not a list: snappy cartoon {"timing": {"scale": 0.8}, "phases": {"anticipation": {"amount": 0.2}, "overshoot": {"amount": 0.12}, "settle": {"share": 0.2, "bounces": 1}}, "squash": {"amount": 0.25}, "arc": {"lift": 0.1}} · heavy and slow {"timing": {"scale": 1.4}, "phases": {"settle": {"share": 0.3, "bounces": 1}}, "squash": {"amount": 0.05}} · stop motion {"timing": {"fps": 12, "holdFrames": 2}, "phases": {"action": {"ease": "linear"}}}. list_clips {object, clip, style: true} reads one back (worn, or measured from the keys with confidence). shots = a shot list {"format": "tp-shot-list"} (or its Library path, "Stories/brave-mouse.shots.json"), all fields optional and checked like a style: title, style (a sheet or its path, worn by the moves), cast [{id, from: uuid | name | "find: words" | "prefab: Name", count, note}] (not found = a labelled stand-in, listed as unresolved), places [{id, at: [x, y, z] | "object: Name"}], beats [{id, duration (default 3 s), place, what (kept as the shot\'s note), camera {shot: wide | medium | close | low | top | over the shoulder, on: a cast id, move: push in | pull out | pan left | pan right | orbit | rise up | follow | still | "saved: Name" (the person\'s own move from the Library; it keeps its own distance and easing), angle: degrees of an orbit (default 45; 360 = once around, negative = the other way), ease: ease-in-out | linear | ease-in | ease-out} (follow travels with a subject that has an action in the same beat), action [{who, do: move | drop | jump, to, from, pace: slow | fast, stagger}], caption, sound ("find: words" or a Library name)}]. It makes ONE story camera, one shot per beat, the moves, the captions and sounds; the answer says per beat what was made. edit_sequence {shots} again replaces what the last list made; list_sequences {sequence} returns the list. Example: {"beats": [{"duration": 4, "what": "The mouse creeps to the gate.", "camera": {"shot": "wide", "on": "mouse", "move": "push in"}, "action": [{"who": "mouse", "do": "move", "to": "gate", "pace": "slow"}], "caption": "Nobody had crossed the gate in years."}], "cast": [{"id": "mouse", "from": "find: mouse"}], "places": [{"id": "gate", "at": "object: Wall"}]}.',
			parameters: {
				type: 'object',
				properties: {
					name: { type: 'string' },
					duration: { type: 'number', description: 'seconds' },
					autoplay: { type: 'boolean' },
					loop: { type: 'boolean' },
					tracks: {
						type: 'array',
						items: { type: 'object' },
						description: 'tracks: {kind: camera | clip | audio | event | caption | title | video, name?, items} or a property track. caption items {t, dur, text, speaker?}; title {t, dur, text, sub?, preset: title|lower|caption|corner|end}; video {t, dur, clip: a Library video or image, fit?, opacity?, gain?}; any item with a length may take trans {kind: crossfade|fade|dip|wipe, dur} and fadeOut (on a sound: its fade in / out); audio and video items take vol [{t: seconds into the item, v: 0..2}] (a volume curve); an audio / video track takes voice: true (dialogue) and duck: 0..1 (drops to that level while dialogue plays: music under a voice)'
					},
					style: { description: 'a style sheet its property keys play in, or its Library path' },
					shots: { description: 'a shot list (or its Library path): beats -> shots, moves, captions' },
					tour: { type: 'array', items: { type: 'object' }, description: 'stops {camera, caption?, hold?, glide?}: held shots, glides, captions' }
				}
			}
		},
		edit: {
			full: 'edit_sequence',
			title: 'Change or delete a sequence',
			marks: { destructive: true },
			brief: 'Change one sequence in ONE undo step: set its name, duration, fps, autoplay or loop; remove tracks or items by id; change an item or track by id (any of its fields, e.g. {id, t, dur}, a caption, a shot\'s camera; a property track\'s keys, replace: true for all of them); add whole tracks, or items / keys onto an existing track ({track: id or name, items | keys}); fit: true grows it to its content; delete: true deletes the sequence. list_sequences {sequence} shows the ids. When two people edit one sequence at once, the later edit wins. style = a sheet (or its path) every property track plays in, null = off; shots = a shot list applied (again). Items and property tracks are written as in create_sequence.',
			actionBrief: 'Change or delete a sequence; shots and style apply again.',
			description: 'Change one sequence in ONE undo step: set its name, duration, fps, autoplay or loop; remove tracks or items by id; change an item or track by id (any of its fields, e.g. {id, t, dur}, a caption, a shot\'s camera; a property track\'s keys, replace: true for all of them); add whole tracks, or items / keys onto an existing track ({track: id or name, items | keys}); fit: true grows it to its content; delete: true deletes the sequence. list_sequences {sequence} shows the ids. When two people edit one sequence at once, the later edit wins. style = a sheet (or its path) every property track plays in, null = off; shots = a shot list applied (again). An item, by its track\'s kind: camera {t, dur, camera, to?, ease: smooth|linear} (a shot looks through a camera object; to = glide to another camera over the shot) · clip {t, dur, object, clip?, speed?} (clip = one of the object\'s clips, none = its default) · audio {t, dur, sound, gain?, caption?} (sound = a Library sound by name; caption = one line players with Captions see; a caption alone needs no sound) · event {t, name} (an On Sequence Event node hears it). t / dur in seconds; objects by uuid or exact name. A property track {kind: "property", object, path, keys: [{t, v, ease}]}: path = position, position.x|y|z, rotation ([x, y, z] degrees), rotation.x|y|z (degrees), scale, visible, camera.fov, camera.focus, camera.aperture, camera.roll, camera.exposure or constraint.<id>.weight; v = a number, [x, y, z] or true / false; ease = the curve to the next key: linear, smooth, ease-in, ease-out, ease-in-out, overshoot, anticipate, stepped, bounce (default smooth).',
			parameters: {
				type: 'object',
				properties: {
					sequence: { type: 'string', description: 'the sequence id or name' },
					set: {
						type: 'object',
						properties: { name: { type: 'string' }, duration: { type: 'number' }, autoplay: { type: 'boolean' }, loop: { type: 'boolean' } }
					},
					add: {
						type: 'array',
						items: { type: 'object' },
						description: 'whole tracks (as create_sequence takes them), or {track: id or name, items} / {track, keys} onto a track there'
					},
					change: {
						type: 'array',
						items: { type: 'object' },
						description: '{id, ...fields}: an item (t, dur, camera, to, ease, object, clip, speed, sound, gain, caption, name, text, speaker, sub, preset, fit, opacity, trans, fadeOut, vol; null takes trans / fadeOut / vol off) or a track (name, muted, voice, duck (false = off), keys, replace: true = all its keys)'
					},
					remove: { type: 'array', items: { type: 'string' }, description: 'track or item ids' },
					fit: { type: 'boolean' },
					style: { description: 'a style sheet or its Library path; null = off' },
					shots: { description: 'a shot list or its Library path' },
					delete: { type: 'boolean' }
				},
				required: ['sequence']
			}
		},
		keys: {
			full: 'key_object',
			title: 'Animate an object with keys',
			marks: { destructive: true },
			brief: 'Animate a WHOLE object with keys and easing (any object: a crate, a lamp, a camera, a door): move, turn, scale, fade (opacity), colour, show / hide, a light\'s intensity, a camera\'s lens, metalness, roughness, glow. keys = [{t, ...values, ease}]: t in seconds and any of position [x, y, z], rotation [x, y, z] degrees, scale, opacity 0-1, color "#rrggbb", visible, light, fov, metalness, roughness, emissive, deform ("squash" | "stretch" | "bend" | "twist" | "taper" | "skew" | "rest") or form. It writes one clip of the Animation panel (clip = its name); each value named replaces that channel\'s keys, the others stay. space: absolute (default; the object moves to its first key) | relative (offsets from where it stands). loop: loop (default) | once | pingpong. One undo step; every peer gets it. Child parts of an imported model: animate_parts. The eases, style sheets and examples to copy are in the full text.',
			actionBrief: 'Keys with easing on a whole object: motion, look, shape (deform / form); space absolute | relative; style = a sheet for how every move plays.',
			description: 'Animate a WHOLE object with keys and easing (any object: a crate, a lamp, a camera, a door): move, turn, scale, fade (opacity), colour, show / hide, a light\'s intensity, a camera\'s lens, metalness, roughness, glow. keys = [{t, ...values, ease}]: t in seconds and any of position [x, y, z], rotation [x, y, z] degrees, scale (a number or [x, y, z]), opacity 0-1, color "#rrggbb", visible, light (intensity), fov (a camera\'s lens, degrees), metalness, roughness, emissive, and the SHAPE: deform "squash" | "stretch" | "bend" | "twist" | "taper" | "skew" | "rest" or {preset, amount (0.3 = 30 %), axis} (a lattice is put on the object when it has none), or form (a saved form\'s name, "rest" = undeformed); a bouncing ball = position keys with deform "stretch" in the air and "squash" at each landing, in ONE call; ease = the curve to the next key: linear, smooth, ease-in, ease-out, ease-in-out, overshoot, anticipate, stepped, bounce or four numbers [x1, y1, x2, y2] (default ease-in-out). It writes one clip of the Animation panel (clip = its name; a new name makes a new clip; left out = the object\'s default clip). Each value named replaces that channel\'s keys; the clip\'s other channels stay (clear: true drops them). A channel whose first key is after 0 s holds the object\'s value until then. space: absolute (default) = position keys are where it goes (the object moves to its first key) | relative = offsets from where it stands; the movement then replays from wherever it stands. loop: loop (default) | once | pingpong; play: false = do not start it. One undo step; every peer gets it; saved with the scene. Child parts of an imported model: animate_parts. style = how every move between two keys plays (a sheet {"format": "tp-anim-style"}, all fields optional, wrong values clamped and reported in the answer\'s style.notes): timing {scale 0.1-10, holdFrames 0-12, fps, stagger s, minMove s}, phases {anticipation {amount 0-1, share 0-0.4, ease}, action {ease}, overshoot {amount, share, ease}, settle {share, bounces 0-4, ease}}, squash {amount 0-0.6, along travel|up|x|y|z, keepVolume}, arc {lift 0-2}, overrides [{match {name glob | tag | uuid}, ...fields}] (first match wins). An ease = a name or four numbers [x1, y1, x2, y2]. Or the path of a .json in the Library ("Styles/snappy.style.json"); keys: [] re-plays the clip\'s own keys in it; style: null takes it off (the keys as keyed come back). Examples to copy, not a list: snappy cartoon {"timing": {"scale": 0.8}, "phases": {"anticipation": {"amount": 0.2}, "overshoot": {"amount": 0.12}, "settle": {"share": 0.2, "bounces": 1}}, "squash": {"amount": 0.25}, "arc": {"lift": 0.1}} · heavy and slow {"timing": {"scale": 1.4}, "phases": {"settle": {"share": 0.3, "bounces": 1}}, "squash": {"amount": 0.05}} · stop motion {"timing": {"fps": 12, "holdFrames": 2}, "phases": {"action": {"ease": "linear"}}}. list_clips {object, clip, style: true} reads one back (worn, or measured from the keys with confidence).',
			everyday: true,
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string' },
					clip: { type: 'string' },
					keys: { type: 'array', items: { type: 'object' } },
					ease: {
						type: 'string',
						description: 'the default for keys that name none: linear, smooth, ease-in, ease-out, ease-in-out, overshoot, anticipate, stepped, bounce'
					},
					loop: { type: 'string', description: 'loop, once or pingpong' },
					clear: { type: 'boolean' },
					play: { type: 'boolean' },
					style: { description: 'a style sheet, or its Library path; null = off' },
					space: { type: 'string' }
				},
				required: ['object', 'keys']
			}
		},
		clips: {
			full: 'list_clips',
			title: 'Read an object\'s clips or a clip file',
			marks: { read: true },
			actionBrief: 'An object\'s clips, or a .tpanim\'s.',
			description: 'Read the clips of one object, changing nothing: its keys (the Animation panel\'s clips, with their channels; clip = one with every key), its clip files (.tpanim, with loop, speed, In place / Moving) and the clips inside a model\'s own file, and what is playing now. Or file = a .tpanim in the Library: its length, fps, frames, loop, humanoid or not, every track (which bone or part, which property, how many keys) and which objects use it; track = that track\'s keys (rotation in degrees).',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string', description: 'uuid or exact name' },
					clip: { type: 'string', description: 'with object: one keys clip in full' },
					file: { type: 'string', description: 'a .tpanim in the Library (its name or hash)' },
					track: { type: 'number', description: 'with file: one track\'s keys' },
					style: { type: 'boolean', description: 'with clip: its style sheet, worn or measured from its keys' }
				}
			}
		},
		play: {
			full: 'play_clip',
			title: 'Play or stop a clip',
			marks: { destructive: true },
			actionBrief: 'Play or stop a clip for everyone.',
			description: 'Play, pause or stop one of an object\'s clips for everyone in the session, as pressing it in the Animation panel does: state play (default) | pause | stop; clip = its name (none = what plays now, else its default); speed (1 = as made); loop = true, false, "once" or "pingpong" (a keys clip), true / false (a clip file); A model\'s own embedded clip has a fixed loop.',
			parameters: {
				type: 'object',
				properties: {
					object: { type: 'string' },
					clip: { type: 'string' },
					state: { type: 'string', enum: ['play', 'pause', 'stop'] },
					speed: { type: 'number' },
					loop: { description: 'true, false, "once" or "pingpong"' }
				},
				required: ['object']
			}
		},
		clip_file: {
			full: 'edit_clip',
			title: 'Put on, trim, join or re-key clip files',
			marks: { destructive: true },
			actionBrief: 'Put on, trim, split, join, loop, re-key or bake (a script\'s bone poses) a .tpanim.',
			description: 'Work with .tpanim clip files. With object (a model, a character or a parts model): op assign = put a Library clip file on it (file; it starts playing) · remove = take a clip off it (the file stays) · set = name, loop, speed, mode ("in place" / "moving"), and as a layer over the clip under it: layer, additive, weight (0..1), bones (the bones it moves; [] = all) · trim (from, to seconds) · split (at; clips = the two new names) · join (clips: names in order, fade seconds) · loop = blend its end into its start · keys = replace one track\'s keys (track, keys: [[t, [x, y, z]], ...], rotation in degrees) · bake = record what its Script nodes do to its bones for seconds (default 4, fps 30) as a new clip file on it (name; bones only, travel stays with Follow Path). Without object, on a Library file (file): trim, split, loop, set (name, loop) and keys write NEW files beside it. A changed motion is always a new file (the old one stays; the model plays the new one). One undo step.',
			parameters: {
				type: 'object',
				properties: {
					op: { type: 'string', enum: ['assign', 'remove', 'set', 'trim', 'split', 'join', 'loop', 'keys', 'bake'] },
					object: { type: 'string' },
					clip: { type: 'string', description: 'which of the object\'s clip files' },
					file: { type: 'string', description: 'a .tpanim in the Library (name or hash)' },
					name: { type: 'string' },
					loop: { type: 'boolean' },
					speed: { type: 'number' },
					mode: { type: 'string', description: '"in place" or "moving"' },
					layer: { type: 'boolean', description: 'set: play over the clip under it' },
					additive: { type: 'boolean', description: 'set, with layer: add as an offset' },
					weight: { type: 'number', description: 'set, with layer: 0..1' },
					bones: { type: 'array', items: { type: 'string' }, description: 'set: the bones it moves ([] = all)' },
					from: { type: 'number' },
					to: { type: 'number' },
					at: { type: 'number' },
					clips: { type: 'array', items: { type: 'string' }, description: 'join: the clips in order; split: the two new names' },
					fade: { type: 'number' },
					seconds: { type: 'number' },
					fps: { type: 'number' },
					track: { type: 'number' },
					keys: { type: 'array', description: '[[t, [x, y, z]], ...]' }
				},
				required: ['op']
			}
		},
		open: {
			full: 'show_timeline',
			title: 'Show a sequence or clip on the person\'s screen',
			marks: { destructive: false },
			actionBrief: 'On the person\'s screen; play = preview.',
			description: 'Show the person a sequence, an object\'s animation or a clip file on THEIR OWN screen, through show\'s rules (the same first-use question, Back line and pacing; never in Play). sequence = open the Timeline on it; play: true also previews it HERE only (no events fire, nothing is sent; with camera shots it looks through them, which asks to move their view), play: false stops the preview. object = the Animation panel on it (selects it). file = a .tpanim from the Library in the clip viewer (it plays on its own skeleton; trim, loop and rename there write new files). Asked: call again with the confirmId. Playing a sequence for everyone is the game\'s: autoplay, or a Play Sequence node.',
			permission: { default: 'free', cases: { 'a preview that looks through camera shots (it moves their view)': 'ask once' } },
			parameters: {
				type: 'object',
				properties: {
					sequence: { type: 'string', description: 'a sequence id or name' },
					object: { type: 'string', description: 'an object uuid or exact name' },
					file: { type: 'string', description: 'a .tpanim in the Library (name or hash)' },
					play: { type: 'boolean', description: 'with sequence: true = preview here, false = stop the preview' },
					stop: { type: 'integer', description: 'with sequence: jump to tour stop n and play on' },
					pause: { type: 'boolean', description: 'with sequence: true = hold it there' },
					confirmId: { type: 'string', description: 'from a needsConfirm answer' },
					wait: { type: 'number', description: 'with confirmId: seconds to wait (at most 60)' }
				}
			}
		}
	}
};
