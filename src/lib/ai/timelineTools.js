// Roadmap 107 part 2 T1 (lane 107b-timeline) — THE TIMELINE AND CLIPS TOOLS: sequences (cutscenes of camera
// shots, clips, audio with captions, events and property keys), an object's clips (list, play, stop, speed,
// loop), keys on a whole object with easing (the Animation panel's clips: move, fade, colour, light, lens),
// and `.tpanim` clip files (read what one holds, put one on a model, trim / split / join / loop / re-key).
// The connector lists them as ONE family, `timeline {action}` (tools/agent/src/catalog.js); the tab, local
// agents and serve keep these names. `show_timeline` (the person's own screen) lives in personTools.js.
//
// This file is the boot cost (names + schemas); the work is the lazy chunk timelineRun.js, the pure half
// timelineCore.js. Every write is ONE call = ONE undo step through the editor's own setter.

export const TIMELINE_TOOL_NAMES = ['list_sequences', 'create_sequence', 'edit_sequence', 'list_clips', 'play_clip', 'key_object', 'edit_clip'];
/** the calls that only read (viewers and a read-scoped connector may make them) */
export const TIMELINE_READ_TOOLS = ['list_sequences', 'list_clips'];

const EASE = ['linear', 'smooth', 'ease-in', 'ease-out', 'ease-in-out', 'overshoot', 'anticipate', 'stepped', 'bounce'];

// The item / track / key shapes are written in the descriptions, not as nested schemas: the connector lists every
// nested field name (107 T0 rule 1), and three copies of them cost the listing more than this whole family may add.
const ITEM_TEXT =
	'An item, by its track\'s kind: camera {t, dur, camera, to?, ease: smooth|linear} (a shot looks through a camera object; to = glide to another camera over the shot) · clip {t, dur, object, clip?, speed?} (clip = one of the object\'s clips, none = its default) · audio {t, dur, sound, gain?, caption?} (sound = a Library sound by name; caption = one line players with Captions see; a caption alone needs no sound) · event {t, name} (an On Sequence Event node hears it). t / dur in seconds; objects by uuid or exact name.';
const PROP_TEXT =
	'A property track {kind: "property", object, path, keys: [{t, v, ease}]}: path = position, position.x|y|z, rotation ([x, y, z] degrees), rotation.x|y|z (degrees), scale, visible, camera.fov, camera.focus, camera.aperture, camera.roll, camera.exposure or constraint.<id>.weight; v = a number, [x, y, z] or true / false; ease = the curve to the next key: ' + EASE.join(', ') + ' (default smooth).';

const KEY_TEXT =
	'keys = [{t, ...values, ease}]: t in seconds and any of position [x, y, z], rotation [x, y, z] degrees, scale (a number or [x, y, z]), opacity 0-1, color "#rrggbb", visible, light (intensity), fov (a camera\'s lens, degrees), metalness, roughness, emissive, and the SHAPE: deform "squash" | "stretch" | "bend" | "twist" | "taper" | "skew" | "rest" or {preset, amount (0.3 = 30 %), axis} (a lattice is put on the object when it has none), or form (a saved form\'s name, "rest" = undeformed); a bouncing ball = position keys with deform "stretch" in the air and "squash" at each landing, in ONE call; ease = the curve to the next key: ' + EASE.join(', ') + ' or four numbers [x1, y1, x2, y2] (default ease-in-out).';

// 110: the style sheet, said once in the fine text (the connector's short form points at what_can_you_do)
const STYLE_TEXT =
	'style = how every move between two keys plays (a sheet {"format": "tp-anim-style"}, all fields optional, wrong values clamped and reported in the answer\'s style.notes): timing {scale 0.1-10, holdFrames 0-12, fps, stagger s, minMove s}, phases {anticipation {amount 0-1, share 0-0.4, ease}, action {ease}, overshoot {amount, share, ease}, settle {share, bounces 0-4, ease}}, squash {amount 0-0.6, along travel|up|x|y|z, keepVolume}, arc {lift 0-2}, overrides [{match {name glob | tag | uuid}, ...fields}] (first match wins). An ease = a name or four numbers [x1, y1, x2, y2]. Or the path of a .json in the Library ("Styles/snappy.style.json"); keys: [] re-plays the clip\'s own keys in it; style: null takes it off (the keys as keyed come back). Examples to copy, not a list: snappy cartoon {"timing": {"scale": 0.8}, "phases": {"anticipation": {"amount": 0.2}, "overshoot": {"amount": 0.12}, "settle": {"share": 0.2, "bounces": 1}}, "squash": {"amount": 0.25}, "arc": {"lift": 0.1}} · heavy and slow {"timing": {"scale": 1.4}, "phases": {"settle": {"share": 0.3, "bounces": 1}}, "squash": {"amount": 0.05}} · stop motion {"timing": {"fps": 12, "holdFrames": 2}, "phases": {"action": {"ease": "linear"}}}. list_clips {object, clip, style: true} reads one back (worn, or measured from the keys with confidence).';

// 110: the shot list, said once in the fine text
const SHOTS_TEXT =
	'shots = a shot list {"format": "tp-shot-list"} (or its Library path, "Stories/brave-mouse.shots.json"), all fields optional and checked like a style: title, style (a sheet or its path, worn by the moves), cast [{id, from: uuid | name | "find: words" | "prefab: Name", count, note}] (not found = a labelled stand-in, listed as unresolved), places [{id, at: [x, y, z] | "object: Name"}], beats [{id, duration (default 3 s), place, what (kept as the shot\'s note), camera {shot: wide | medium | close | low | top | over the shoulder, on: a cast id, move: push in | pull out | pan left | pan right | orbit | rise up | follow | still | "saved: Name" (the person\'s own move from the Library; it keeps its own distance and easing), angle: degrees of an orbit (default 45; 360 = once around, negative = the other way), ease: ease-in-out | linear | ease-in | ease-out} (follow travels with a subject that has an action in the same beat), action [{who, do: move | drop | jump, to, from, pace: slow | fast, stagger}], caption, sound ("find: words" or a Library name)}]. It makes ONE story camera, one shot per beat, the moves, the captions and sounds; the answer says per beat what was made. edit_sequence {shots} again replaces what the last list made; list_sequences {sequence} returns the list. Example: {"beats": [{"duration": 4, "what": "The mouse creeps to the gate.", "camera": {"shot": "wide", "on": "mouse", "move": "push in"}, "action": [{"who": "mouse", "do": "move", "to": "gate", "pace": "slow"}], "caption": "Nobody had crossed the gate in years."}], "cast": [{"id": "mouse", "from": "find: mouse"}], "places": [{"id": "gate", "at": "object: Wall"}]}.';

/** @param {string} name @param {string} description @param {any} properties @param {string[]} [required] */
const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, ...(required ? { required } : {}) } } });

/** the assistant's OpenAI-format schemas */
export const TIMELINE_AI_TOOLS = [
	fn(
		'list_sequences',
		'Read the scene\'s sequences (the Timeline\'s cutscenes), changing nothing. No arguments = every sequence briefly (id, name, length, autoplay, loop, its tracks); sequence = one in full: every shot, clip, sound, event and property key with ids and object names (what edit_sequence changes by id).',
		{ sequence: { type: 'string', description: 'a sequence id or name: read this one in full' } }
	),
	fn(
		'create_sequence',
		'Make a sequence (a cutscene on the Timeline) in ONE call: camera shots, clips of objects, audio with captions, events for the flow graph, and property keys, with its length, autoplay (it starts by itself when a player enters Play) and loop. One undo step; every peer gets it. The person\'s Timeline is not switched to it (show_timeline opens it). A shot needs a camera object that exists. Left out, duration fits what it holds (at least 10 s). Playing it in the game: autoplay, or a Play Sequence node (create_flow_nodes playseq). Objects by uuid or exact name, times in seconds. tracks = [{kind: camera | clip | audio | event, name?, items: [...]}, or a property track]. ' + ITEM_TEXT + ' ' + PROP_TEXT + ' The sequence ' + STYLE_TEXT.replace('keys: [] re-plays the clip\'s own keys in it; ', '') + ' ' + SHOTS_TEXT,
		{
			name: { type: 'string' },
			duration: { type: 'number', description: 'seconds' },
			autoplay: { type: 'boolean' },
			loop: { type: 'boolean' },
			tracks: { type: 'array', items: { type: 'object' }, description: 'tracks: {kind: camera | clip | audio | event | caption | title | video, name?, items} or a property track. caption items {t, dur, text, speaker?}; title {t, dur, text, sub?, preset: title|lower|caption|corner|end}; video {t, dur, clip: a Library video or image, fit?, opacity?, gain?}; any item with a length may take trans {kind: crossfade|fade|dip|wipe, dur} and fadeOut (on a sound: its fade in / out); audio and video items take vol [{t: seconds into the item, v: 0..2}] (a volume curve); an audio / video track takes voice: true (dialogue) and duck: 0..1 (drops to that level while dialogue plays: music under a voice)' },
			style: { description: 'a style sheet its property keys play in, or its Library path' },
			shots: { description: 'a shot list (or its Library path): beats -> shots, moves, captions' },
			tour: { type: 'array', items: { type: 'object' }, description: 'stops {camera, caption?, hold?, glide?}: held shots, glides, captions' }
		}
	),
	fn(
		'edit_sequence',
		'Change one sequence in ONE undo step: set its name, duration, fps, autoplay or loop; remove tracks or items by id; change an item or track by id (any of its fields, e.g. {id, t, dur}, a caption, a shot\'s camera; a property track\'s keys, replace: true for all of them); add whole tracks, or items / keys onto an existing track ({track: id or name, items | keys}); fit: true grows it to its content; delete: true deletes the sequence. list_sequences {sequence} shows the ids. When two people edit one sequence at once, the later edit wins. style = a sheet (or its path) every property track plays in, null = off; shots = a shot list applied (again). ' + ITEM_TEXT + ' ' + PROP_TEXT,
		{
			sequence: { type: 'string', description: 'the sequence id or name' },
			set: { type: 'object', properties: { name: { type: 'string' }, duration: { type: 'number' }, autoplay: { type: 'boolean' }, loop: { type: 'boolean' } } },
			add: { type: 'array', items: { type: 'object' }, description: 'whole tracks (as create_sequence takes them), or {track: id or name, items} / {track, keys} onto a track there' },
			change: { type: 'array', items: { type: 'object' }, description: '{id, ...fields}: an item (t, dur, camera, to, ease, object, clip, speed, sound, gain, caption, name, text, speaker, sub, preset, fit, opacity, trans, fadeOut, vol; null takes trans / fadeOut / vol off) or a track (name, muted, voice, duck (false = off), keys, replace: true = all its keys)' },
			remove: { type: 'array', items: { type: 'string' }, description: 'track or item ids' },
			fit: { type: 'boolean' },
			style: { description: 'a style sheet or its Library path; null = off' },
			shots: { description: 'a shot list or its Library path' },
			delete: { type: 'boolean' }
		},
		['sequence']
	),
	fn(
		'list_clips',
		'Read the clips of one object, changing nothing: its keys (the Animation panel\'s clips, with their channels; clip = one with every key), its clip files (.tpanim, with loop, speed, In place / Moving) and the clips inside a model\'s own file, and what is playing now. Or file = a .tpanim in the Library: its length, fps, frames, loop, humanoid or not, every track (which bone or part, which property, how many keys) and which objects use it; track = that track\'s keys (rotation in degrees).',
		{
			object: { type: 'string', description: 'uuid or exact name' },
			clip: { type: 'string', description: 'with object: one keys clip in full' },
			file: { type: 'string', description: 'a .tpanim in the Library (its name or hash)' },
			track: { type: 'number', description: 'with file: one track\'s keys' },
			style: { type: 'boolean', description: 'with clip: its style sheet, worn or measured from its keys' }
		}
	),
	fn(
		'play_clip',
		'Play, pause or stop one of an object\'s clips for everyone in the session, as pressing it in the Animation panel does: state play (default) | pause | stop; clip = its name (none = what plays now, else its default); speed (1 = as made); loop = true, false, "once" or "pingpong" (a keys clip), true / false (a clip file); A model\'s own embedded clip has a fixed loop.',
		{
			object: { type: 'string' },
			clip: { type: 'string' },
			state: { type: 'string', enum: ['play', 'pause', 'stop'] },
			speed: { type: 'number' },
			loop: { description: 'true, false, "once" or "pingpong"' }
		},
		['object']
	),
	fn(
		'key_object',
		'Animate a WHOLE object with keys and easing (any object: a crate, a lamp, a camera, a door): move, turn, scale, fade (opacity), colour, show / hide, a light\'s intensity, a camera\'s lens, metalness, roughness, glow. ' + KEY_TEXT + ' It writes one clip of the Animation panel (clip = its name; a new name makes a new clip; left out = the object\'s default clip). Each value named replaces that channel\'s keys; the clip\'s other channels stay (clear: true drops them). A channel whose first key is after 0 s holds the object\'s value until then. space: absolute (default) = position keys are where it goes (the object moves to its first key) | relative = offsets from where it stands; the movement then replays from wherever it stands. loop: loop (default) | once | pingpong; play: false = do not start it. One undo step; every peer gets it; saved with the scene. Child parts of an imported model: animate_parts. ' + STYLE_TEXT,
		{
			object: { type: 'string' },
			clip: { type: 'string' },
			keys: { type: 'array', items: { type: 'object' } },
			ease: { type: 'string', description: 'the default for keys that name none: ' + EASE.join(', ') },
			loop: { type: 'string', description: 'loop, once or pingpong' },
			clear: { type: 'boolean' },
			play: { type: 'boolean' },
			style: { description: 'a style sheet, or its Library path; null = off' },
			space: { type: 'string' }
		},
		['object', 'keys']
	),
	fn(
		'edit_clip',
		'Work with .tpanim clip files. With object (a model, a character or a parts model): op assign = put a Library clip file on it (file; it starts playing) · remove = take a clip off it (the file stays) · set = name, loop, speed, mode ("in place" / "moving"), and as a layer over the clip under it: layer, additive, weight (0..1), bones (the bones it moves; [] = all) · trim (from, to seconds) · split (at; clips = the two new names) · join (clips: names in order, fade seconds) · loop = blend its end into its start · keys = replace one track\'s keys (track, keys: [[t, [x, y, z]], ...], rotation in degrees) · bake = record what its Script nodes do to its bones for seconds (default 4, fps 30) as a new clip file on it (name; bones only, travel stays with Follow Path). Without object, on a Library file (file): trim, split, loop, set (name, loop) and keys write NEW files beside it. A changed motion is always a new file (the old one stays; the model plays the new one). One undo step.',
		{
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
		['op']
	)
];

/** one line of the assistant's system prompt */
export const TIMELINE_PROMPT =
	'\nCutscenes: create_sequence builds camera shots, clips, sound with captions and events in one call; list_sequences / edit_sequence read and change them. Animate a whole object with easing (move, fade, colour, light, lens): key_object. An object\'s clips: list_clips, play_clip; .tpanim clip files: list_clips {file}, edit_clip.';

/** the tool as the registry runs it @param {string} name @param {any} args @param {{create?: (spec: any) => any}} [helpers] */
export async function timelineTool(name, args, helpers = {}) {
	const { runTimelineTool } = await import('./timelineRun.js');
	return runTimelineTool(name, args, helpers);
}
