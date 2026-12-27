// Roadmap 107 part 2 T1 (lane 107b-timeline) — what the `timeline` tools DO, in the tab. A lazy chunk:
// timelineTools.js (schemas, boot cost) loads it on the first call. The pure half is timelineCore.js.
//
// Nothing here sends a new message. Every write is the editor's own setter, once per call:
//   sequences      setSequence(id, doc)            one `seq` / `seqdelete` message, one `seq` undo entry
//   whole-object   writeClip (animationPreview)    one `animdata` message, one `anim` undo entry
//   transport      play / pause / stop, setAnimationState   the panel's replicated transport (no undo, as by hand)
//   clip files     assignClipAsset / updateClipRef / trim / split / join / loop (clipEdit)   one ref change each
// so a 1.84 peer in the session applies all of it, and two edits of one sequence at once: the later wins.

import { get } from 'svelte/store';
import { refProblem } from './objectRefScene.js';
import { objectsGroup, lockedObjects } from '../../stores/sceneStore';
import { sequences, setSequence, sequenceList } from '../sequences';
import { getProp } from '../propTracks.js';
import { tourTracks, tourStops } from './tourCore.js';
import {
	attempt,
	buildSequence,
	editSequenceDoc,
	describeSequence,
	sequenceRef,
	buildAuthoredClip,
	describeAuthoredClip,
	describeClipFile,
	easeOfKey,
	withTrackKeys,
	POS_AXIS,
	relativeKeys,
	startOfClip
} from './timelineCore.js';

import { measureStyle } from './animStyleCore.js';
import { restyleDoc, readShots, planShots, findWords, bestByWords } from './storyCore.js';

const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;

/** @param {string} uuid */
const lockedByPeer = (uuid) => get(lockedObjects).some((/** @type {any} */ l) => l[1] === uuid);

/** every object, top level first (a name finds the top-level one before a part of a model) */
function allObjects() {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return [];
	/** @type {any[]} */
	const out = [...group.children];
	for (const top of group.children) top.traverse((/** @type {any} */ o) => o !== top && out.push(o));
	return out;
}

/** an object by uuid or exact name @param {any} ref */
function findObject(ref) {
	const key = String(ref ?? '').trim();
	if (!key) return null;
	const group = /** @type {any} */ (get(objectsGroup));
	return group?.getObjectByProperty('uuid', key) ?? allObjects().find((o) => o.name === key) ?? null;
}

/** @param {string} uuid */
const nameOf = (uuid) => findObject(uuid)?.name ?? '';

/** Library items of one kind @param {string} kind */
async function libraryOf(kind) {
	const { explorerItems } = await import('../explorer');
	return /** @type {any[]} */ (get(explorerItems)).filter((it) => it?.kind === kind && it.hash);
}

/** a Library file by hash, exact name (with or without its extension) or a path's last part @param {any[]} items @param {any} ref @param {string} ext */
function libraryRef(items, ref, ext) {
	const key = String(ref ?? '').trim();
	if (!key) return null;
	const last = key.split('/').pop() ?? key;
	const bare = (/** @type {string} */ n) => n.replace(new RegExp('\\.' + ext + '$', 'i'), '').toLowerCase();
	return items.find((it) => it.hash === key) ?? items.find((it) => it.name === last) ?? items.find((it) => bare(it.name) === bare(last)) ?? null;
}

/** the resolvers timelineCore reads the scene through */
async function sceneCtx() {
	const sounds = await libraryOf('audio');
	const media = [...(await libraryOf('video')), ...(await libraryOf('image'))]; // 77: a video track's clips and stills
	const clipNames = await clipNamesFn();
	return {
		object: (/** @type {any} */ ref) => {
			const o = findObject(ref);
			return o ? { uuid: o.uuid, name: o.name || o.type, camera: !!o.userData?.camera } : null;
		},
		sound: (/** @type {any} */ ref) => {
			const s = libraryRef(sounds, ref, '[a-z0-9]+');
			return s ? { hash: s.hash, name: s.name } : null;
		},
		media: (/** @type {any} */ ref) => {
			const m = libraryRef(media, ref, '[a-z0-9]+');
			return m ? { hash: m.hash, name: m.name, kind: m.kind } : null;
		},
		value: (/** @type {string} */ uuid, /** @type {string} */ path) => getProp(findObject(uuid), path),
		clipNames,
		nameOf
	};
}

/** every clip an object can play, by name: its keys (Animation panel) and its model clips */
async function clipNamesFn() {
	const ap = await import('../animationPreview');
	const ai = await import('../animatedImports');
	return (/** @type {string} */ uuid) => [...ap.clipList(uuid).map((c) => c.name), ...ai.clipInfo(uuid).map((c) => c.name)];
}

/** the sounds and clips a sequence names reach every peer (the Timeline's own sendAsset on pick) @param {any} doc */
async function shareSounds(doc) {
	const hashes = new Set();
	for (const tr of doc?.tracks ?? []) if (tr.kind === 'audio') for (const it of tr.items) if (it.sound) hashes.add(it.sound);
	// 77: a video track's clips too (the cut-a editor's sendAsset on pick)
	for (const tr of doc?.tracks ?? []) if (tr.kind === 'video') for (const it of tr.items) if (it.src) hashes.add(it.src);
	if (!hashes.size) return;
	const { sendAsset } = await import('../assetShare');
	for (const h of hashes) void sendAsset(h);
}

/** is a preview of this sequence running here @param {string} id */
async function previewing(id) {
	const { seqTransport } = await import('../sequencePlayer');
	return !!(/** @type {any} */ (get(seqTransport))[id]?.playing);
}

// ---------------------------------------------------------------- sequences

/** @param {any} a */
async function listSequences(a) {
	const all = get(sequences);
	if (a.sequence !== undefined) {
		const seq = sequenceRef(all, a.sequence);
		const full = describeSequence(seq, nameOf, { full: true, playing: await previewing(seq.id) });
		// 110-tour: a tour's stops in order
		const stops = tourStops(seq);
		return stops.length ? { ...full, stops } : full;
	}
	const list = sequenceList();
	return {
		sequences: await Promise.all(list.map(async (s) => describeSequence(s, nameOf, { playing: await previewing(s.id) }))),
		...(list.length ? {} : { note: 'no sequences yet: create one (a cutscene of camera shots, clips, sound and events)' })
	};
}

/** @param {any} a */
async function createSequence(a) {
	const base = await sceneCtx();
	// 110-tour: tour = stops turned into ordinary tracks (held shots, glides, text beats, stop-n events)
	const tour = a.tour === undefined ? null : tourTracks(a.tour);
	if (tour && tour.problem !== null) return { error: tour.problem };
	// a tour ends at its last stop unless a duration was given
	if (tour) a = { ...a, tracks: [...(Array.isArray(a.tracks) ? a.tracks : []), ...tour.tracks], ...(a.duration === undefined ? { duration: tour.duration } : {}) };
	const story = a.shots === undefined ? null : await storyPlan(a.shots, null);
	if (story && 'error' in story) return { error: story.error };
	const worn = await styleArg(a.style !== undefined ? a.style : story?.list.style);
	if (worn && 'error' in worn) return { error: worn.error };
	const ctx = { ...base, keepPlain: !!worn };
	const args = story ? { ...a, tracks: [...(Array.isArray(a.tracks) ? a.tracks : []), ...story.plan.tracks], ...(a.duration === undefined ? { duration: Math.max(1, story.plan.duration) } : {}), ...(a.name === undefined && story.list.title ? { name: story.list.title } : {}) } : a;
	const { id, doc } = buildSequence(args, get(sequences), ctx);
	if (story) Object.assign(doc, { shots: story.raw, story: { camera: story.camera, standins: story.standins } });
	const report = worn ? restyleDoc(doc, worn, styleCtx()) : null;
	// THE Timeline's setter, not createSequence(): one message + one undo step, and the person's Timeline stays
	// on the sequence they were looking at
	setSequence(id, doc);
	await shareSounds(doc);
	return {
		created: { id, name: doc.name, duration: doc.duration },
		tracks: doc.tracks.map((/** @type {any} */ t) => ({ id: t.id, kind: t.kind === 'anim' ? 'clip' : t.kind === 'prop' ? 'property' : t.kind, name: t.name })),
		...(story ? { shots: storyAnswer(story) } : {}),
		...(worn ? { style: styleAnswer(worn, report, doc.style) } : {}),
		...(tour ? { tour: { stops: tour.stops.map((st) => ({ n: st.n, t: st.t, ...(st.caption ? { caption: st.caption } : {}) })), note: 'show_timeline {sequence, play: true} plays the tour on the person\'s screen; {stop: n} jumps to a stop, {pause: true} holds it, play: false ends it' } } : {}),
		note: playNote(doc)
	};
}

/** 110: what restyleDoc reads the scene through */
function styleCtx() {
	return {
		nameOf,
		value: (/** @type {string} */ uuid, /** @type {string} */ path) => getProp(findObject(uuid), path),
		tagsOf: (/** @type {string} */ uuid) => {
			const t = findObject(uuid)?.userData?.tags;
			return Array.isArray(t) ? t.map(String) : [];
		}
	};
}

/** the shot-list block of an answer: per beat what was made, and what could not be found @param {any} story */
function storyAnswer(story) {
	return { camera: story.camera, beats: story.plan.beats, unresolved: story.unresolved, notes: [...story.notes, ...story.plan.notes] };
}

/** helpers the registry hands in (createOne: a shot list's camera and stand-ins) */
let helpers = /** @type {{create?: (spec: any) => any}} */ ({});

/**
 * 110: a shot list read (inline or a Library path), its cast and places found in the scene, the missing ones made
 * as labelled stand-ins, ONE story camera, and the tracks it plays. @param {any} v @param {any} prev the sequence's story
 */
async function storyPlan(v, prev) {
	let raw = v;
	let from = '';
	if (typeof v === 'string' && !v.trim().startsWith('{')) {
		const { readLibraryText } = await import('./filesTool.js');
		const f = await readLibraryText(v);
		if ('error' in f) return { error: 'shots: ' + f.error };
		raw = f.text;
		from = f.path;
	}
	const r = readShots(raw);
	if ('error' in r) return r;
	const { Box3, Vector3 } = await import('three');
	const tops = /** @type {any[]} */ ([...(/** @type {any} */ (get(objectsGroup))?.children ?? [])]).filter((o) => o.name);
	/** @type {string[]} */
	const unresolved = [];
	/** @type {string[]} */
	const notes = [...r.notes];
	/** @type {string[]} */
	const standins = [];
	const make = (/** @type {any} */ spec) => {
		if (!helpers.create) return null;
		const out = helpers.create(spec);
		return out?.uuid ? findObject(out.uuid) : null;
	};
	/** @param {any} o */
	const info = (o) => {
		const box = new Box3().setFromObject(o);
		const c = box.isEmpty() ? o.getWorldPosition(new Vector3()) : box.getCenter(new Vector3());
		const size = box.isEmpty() ? 0.5 : box.getSize(new Vector3()).length() / 2;
		return { uuid: o.uuid, center: c.toArray().map(r3), radius: r3(Math.max(0.2, size)), base: o.position.toArray().map(r3) };
	};
	/** @type {Record<string, any[]>} */
	const cast = {};
	r.list.cast.forEach((/** @type {any} */ c, /** @type {number} */ ci) => {
		const words = findWords(c.from);
		const prefab = /^\s*prefab\s*:\s*(.+)$/i.exec(c.from)?.[1]?.trim();
		/** @type {any[]} */
		let hits = [];
		if (words) hits = bestByWords(tops, words);
		else if (prefab) hits = tops.filter((o) => o.name === prefab || o.name.toLowerCase().startsWith(prefab.toLowerCase()));
		else {
			const one = findObject(c.from || c.id);
			if (one) hits = [one];
		}
		hits = hits.slice(0, c.count);
		const found = hits.length;
		for (let i = found; i < c.count; i++) {
			const label = 'Stand-in ' + c.id + (c.count > 1 ? ' ' + (i + 1) : '');
			const again = tops.find((o) => o.name === label);
			const o = again ?? make({ kind: 'primitive', primitive: 'Box', name: label, position: [ci * 1.6 + i * 0.8, 0.5, 0], scale: [0.5, 1, 0.5], color: '#e0a040' });
			if (!o) continue;
			hits.push(o);
			standins.push(o.uuid);
		}
		if (found < c.count) unresolved.push(c.id + ': "' + (c.from || c.id) + '" ' + (found ? 'found ' + found + ' of ' + c.count : 'not found') + (prefab ? ' (place the prefab, then name it here)' : '') + ': labelled stand-ins ("Stand-in ' + c.id + '") play the rest');
		cast[c.id] = hits.map(info);
	});
	/** @type {Record<string, number[]>} */
	const places = {};
	for (const p of r.list.places) {
		if (Array.isArray(p.at)) {
			places[p.id] = p.at.map(Number);
			continue;
		}
		const name = String(p.at).replace(/^\s*object\s*:\s*/i, '').trim();
		const words = findWords(p.at);
		const o = words ? bestByWords(tops, words)[0] : findObject(name);
		if (o) places[p.id] = info(o).center;
		else {
			places[p.id] = [0, 0, 0];
			unresolved.push('place ' + p.id + ': "' + p.at + '" not found, used the middle [0, 0, 0]');
		}
	}
	/** @type {Record<string, string | null>} */
	const sounds = {};
	const lib = await libraryOf('audio');
	for (const b of r.list.beats) {
		if (!b.sound || b.sound in sounds) continue;
		const words = findWords(b.sound);
		const hit = words ? bestByWords(lib, words)[0] : libraryRef(lib, b.sound, '[a-z0-9]+');
		sounds[b.sound] = hit?.hash ?? null;
	}
	let cam = prev?.camera ? findObject(prev.camera) : null;
	if (!cam?.userData?.camera) cam = tops.find((o) => o.name === 'Story camera' && o.userData?.camera) ?? make({ kind: 'camera', name: 'Story camera' });
	if (!cam) return { error: 'shots: no story camera could be made here' };
	/** @type {Record<string, any>} a person's own camera moves, by name */
	const moves = Object.create(null);
	for (const b of r.list.beats) {
		if (!b.saved || b.saved in moves) continue;
		const m = await (await import('../cameraMoveLibrary.js')).loadMoveNamed(b.saved);
		moves[b.saved] = 'move' in m ? m.move : null;
		if ('error' in m) notes.push(b.id + '.camera.move "saved: ' + b.saved + '": ' + m.error + ', used still');
	}
	const plan = planShots(r.list, { camera: cam.uuid, cast, places, sounds, moves });
	return { list: r.list, raw: r.raw, from, plan, camera: cam.uuid, standins, unresolved, notes };
}

/** how this sequence plays, in one line @param {any} doc */
function playNote(doc) {
	const how = doc.autoplay ? 'It starts by itself when each player enters Play' + (doc.loop ? ' and loops' : '') : 'To play it in the game: set autoplay, or wire a Play Sequence node (create_flow_nodes playseq)';
	return how + '; open {sequence, play: true} previews it for the person only. One undo step.';
}

/** @param {any} a */
async function editSequence(a) {
	const all = get(sequences);
	const seq = sequenceRef(all, a.sequence);
	if (a.delete === true) {
		setSequence(seq.id, null);
		return { deleted: { id: seq.id, name: seq.name }, note: 'One undo step brings it back.' };
	}
	const story = a.shots === undefined ? null : await storyPlan(a.shots, seq.story);
	if (story && 'error' in story) return { error: story.error };
	const worn = a.style !== undefined ? await styleArg(a.style) : story?.list.style !== undefined ? await styleArg(story.list.style) : seq.style?.sheet ? { sheet: seq.style.sheet, notes: [], name: seq.style.name, from: seq.style.from } : null;
	if (worn && 'error' in worn) return { error: worn.error };
	let args = a;
	if (story) {
		// a shot list applied again replaces exactly what the last one made
		const old = seq.tracks.filter((/** @type {any} */ t) => t.story).map((/** @type {any} */ t) => t.id);
		args = { ...a, remove: [...(Array.isArray(a.remove) ? a.remove : []), ...old], add: [...(Array.isArray(a.add) ? a.add : []), ...story.plan.tracks], ...(a.fit === undefined ? { fit: true } : {}) };
	}
	const r = editSequenceDoc(seq, args, all, { ...(await sceneCtx()), keepPlain: !!worn });
	if (story) Object.assign(r.doc, { shots: story.raw, story: { camera: story.camera, standins: [...new Set([...(seq.story?.standins ?? []), ...story.standins])] } });
	const report = worn || seq.style ? restyleDoc(r.doc, worn, styleCtx()) : null;
	setSequence(seq.id, r.doc);
	await shareSounds(r.doc);
	return {
		edited: { id: seq.id, name: r.doc.name, duration: r.doc.duration, autoplay: r.doc.autoplay, loop: r.doc.loop },
		added: r.added,
		changed: r.changed,
		removed: r.removed,
		...(story ? { shots: storyAnswer(story) } : {}),
		...(a.style !== undefined || story ? { style: worn ? styleAnswer(worn, report, r.doc.style) : { off: true, note: 'the style is off: the keys play as written' } } : {})
	};
}

// ---------------------------------------------------------------- an object's clips

/** @param {any} a */
async function listClips(a) {
	if (a.file !== undefined) return clipFileView(a);
	const o = findObject(a.object);
	if (!o) return { error: a.object ? refProblem(a.object) : 'object (whose clips), or file (a .tpanim in the Library)' };
	const ap = await import('../animationPreview');
	const ai = await import('../animatedImports');
	const set = ap.getAnimSet(o.uuid);
	const tp = ap.transportOf(o.uuid);
	const keys = set
		? Object.entries(set.clips)
				.filter(([, c]) => /** @type {any} */ (c).tracks.length)
				.map(([id, c]) => {
					const d = describeAuthoredClip(id, c, id === set.active);
					if (a.clip !== undefined && a.clip !== d.clip && a.clip !== id) return null;
					// the key values only for the clip asked about: a list stays short
					if (a.clip === undefined) return { ...d, channels: Object.keys(d.channels), ...(d.style ? { style: d.style.name || d.style.from || 'a style sheet' } : {}) };
					return a.style === true ? { ...d, styleRead: styleRead(c, o, ap) } : d;
				})
				.filter(Boolean)
		: [];
	const refs = ai.clipRefsOf(o);
	const info = ai.clipInfo(o.uuid);
	const st = /** @type {any} */ (ai.animationState(o.uuid));
	const { itemByHash } = await import('../explorer');
	const files = refs.map((r) => ({
		clip: r.name,
		kind: 'file',
		file: itemByHash(r.hash)?.name ?? r.hash,
		duration: r3(info.find((c) => c.name === r.name)?.duration ?? 0),
		...(r.loop === false ? { loop: false } : {}),
		...(r.speed ? { speed: r.speed } : {}),
		...(r.mode ? { mode: r.mode === 'inplace' ? 'in place' : 'moving' } : {})
	}));
	const embedded = info.filter((c) => !c.asset).map((c) => ({ clip: c.name, kind: 'in the model', duration: r3(c.duration) }));
	const playing = tp.playing ? { clip: set?.clips?.[tp.clipId]?.name ?? '', kind: 'keys', at: r3(tp.position) } : st?.playing ? { clip: st.clip, kind: 'model', speed: st.speed ?? 1 } : null;
	const out = /** @type {any} */ ({ object: o.uuid, name: o.name, clips: [...keys, ...files, ...embedded], playing });
	if (!out.clips.length) out.note = 'no clips: key it (timeline {action: "keys"}), or put a Library clip on it (edit_clip assign)';
	return out;
}

/** a `.tpanim` in the Library, read (the viewer's facts, by tool) @param {any} a */
async function clipFileView(a) {
	const item = await clipFileRef(a.file);
	if ('error' in item) return item;
	const { loadClip } = await import('../tpanim/clipAssets.js');
	const tp = await loadClip(item.hash);
	if (!tp) return { error: '"' + item.name + '" is not here yet or is not a readable clip (try again in a moment)' };
	const users = allObjects()
		.filter((o) => Array.isArray(o.userData?.clipRefs) && o.userData.clipRefs.some((/** @type {any} */ r) => r?.hash === item.hash))
		.map((o) => ({ uuid: o.uuid, name: o.name }));
	return { file: item.name, ...describeClipFile(tp, { track: a.track }), usedBy: users };
}

/** @param {any} ref @returns {Promise<any>} */
async function clipFileRef(ref) {
	const clips = await libraryOf('anim');
	const item = libraryRef(clips, ref, 'tpanim');
	if (item) return item;
	return { error: 'no clip file "' + ref + '" in the Library' + (clips.length ? ' (clips: ' + clips.slice(0, 20).map((c) => c.name).join(', ') + ')' : ' (it has no .tpanim files)') };
}

/** which clip of an object a name means @param {any} o @param {any} clip */
async function resolveClip(o, clip) {
	const ap = await import('../animationPreview');
	const ai = await import('../animatedImports');
	const want = clip === undefined || clip === null ? '' : String(clip);
	const set = ap.getAnimSet(o.uuid);
	if (want) {
		const id = ap.clipIdByName(o.uuid, want);
		if (id) return { kind: 'keys', id, name: set?.clips[id]?.name ?? want };
		const hit = ai.clipInfo(o.uuid).find((c) => c.name === want) ?? ai.clipInfo(o.uuid).find((c) => c.name.toLowerCase() === want.toLowerCase());
		if (hit) return { kind: 'model', name: hit.name };
		const names = [...ap.clipList(o.uuid).map((c) => c.name), ...ai.clipInfo(o.uuid).map((c) => c.name)];
		return { error: '"' + o.name + '" has no clip "' + want + '"' + (names.length ? ' (it has: ' + names.join(', ') + ')' : ' (it has none)') };
	}
	// none named: what plays now, else its keys' default clip, else its first model clip
	const st = /** @type {any} */ (ai.animationState(o.uuid));
	if (st?.playing && st.clip) return { kind: 'model', name: st.clip };
	if (set && Object.values(set.clips).some((c) => c.tracks.length)) return { kind: 'keys', id: set.active, name: set.clips[set.active]?.name };
	const first = ai.clipInfo(o.uuid)[0];
	if (first) return { kind: 'model', name: first.name };
	return { error: '"' + o.name + '" has no clips to play (key it, or put a Library clip on it)' };
}

/** @param {any} a */
async function playClip(a) {
	const o = findObject(a.object);
	if (!o) return { error: refProblem(a.object) };
	if (lockedByPeer(o.uuid)) return { error: 'that object is being edited by another peer' };
	const state = String(a.state ?? 'play');
	if (!['play', 'pause', 'stop'].includes(state)) return { error: 'state: play, pause or stop' };
	const c = await resolveClip(o, a.clip);
	if ('error' in c) return c;
	const speed = a.speed === undefined ? undefined : Number(a.speed);
	if (speed !== undefined && !(speed > 0 && speed <= 8)) return { error: 'speed: more than 0, at most 8 (1 = as made)' };
	if (c.kind === 'keys') {
		const ap = await import('../animationPreview');
		if (a.loop !== undefined) {
			const loop = a.loop === true ? 'loop' : a.loop === false ? 'once' : String(a.loop);
			if (!['loop', 'once', 'pingpong'].includes(loop)) return { error: 'loop: true, false, "once" or "pingpong"' };
			ap.updateAnim(o.uuid, { loop: /** @type {'loop'|'once'|'pingpong'} */ (loop) }, c.id);
		}
		if (state === 'play') ap.play(o.uuid, c.id, { ...(speed !== undefined ? { speed } : {}), ...(a.from !== undefined ? { from: Math.max(0, Number(a.from) || 0) } : {}) });
		else if (state === 'pause') ap.pause(o.uuid);
		else ap.stop(o.uuid);
		if (speed !== undefined && state !== 'play') ap.setSpeed(o.uuid, speed, { record: true });
		return { object: o.uuid, clip: c.name, kind: 'keys', state, ...(speed !== undefined ? { speed } : {}), ...(a.loop !== undefined ? { loop: a.loop } : {}), note: 'for everyone in the session, as pressing it in the Animation panel' };
	}
	const ai = await import('../animatedImports');
	if (a.loop !== undefined) {
		const ref = ai.clipRefsOf(o).find((r) => r.name === c.name);
		if (!ref) return { error: '"' + c.name + '" is inside the model\'s own file: its loop is set by the file (extract it to a clip file to change it)' };
		const { updateClipRef } = await import('../tpanim/clipAssets.js');
		updateClipRef(o.uuid, c.name, { loop: !!a.loop });
	}
	if (state === 'play') ai.setAnimationState(o.uuid, { clip: c.name, playing: true, ...(speed !== undefined ? { speed } : {}) });
	else ai.setAnimationState(o.uuid, { playing: false, ...(speed !== undefined ? { speed } : {}) });
	return { object: o.uuid, clip: c.name, kind: 'model', state, ...(speed !== undefined ? { speed } : {}), note: 'for everyone in the session' + (state === 'pause' ? ' (a model clip has no pause: it stops at rest)' : '') };
}

/**
 * 107b-timeline (roadmap 107 T1; moved here from animationPreview by 107b-int-1, out of the play boot): write one WHOLE clip — the `timeline` tool's keys for an object — through
 * this module's own setter, so it is one `anim` undo entry and one `animdata` message a 1.84 peer applies.
 * `clipId` null = a new clip (it takes the place of a fresh object's empty default clip). The written clip
 * becomes the object's default one, as picking it in the panel does.
 * @param {any} ap animationPreview @param {string} uuid @param {string|null} clipId @param {any} clip @returns {string} the clip id
 */
function writeClip(ap, uuid, clipId, clip) {
	const { normalizeClip, normalizeAnimSet, animations, DEFAULT_CLIP, newId, editSet, playback, switchTransportTo, repose } = ap;
	const made = normalizeClip(clip);
	if (!made) return clipId ?? '';
	const current = normalizeAnimSet(get(animations)[uuid]);
	const emptyDefault = !current || (Object.keys(current.clips).length === 1 && !!current.clips[DEFAULT_CLIP] && !current.clips[DEFAULT_CLIP].tracks.length);
	const id = clipId ?? (emptyDefault ? DEFAULT_CLIP : newId());
	editSet(uuid, (/** @type {any} */ set) => {
		set.clips[id] = made;
		set.active = id;
		return set;
	});
	// a transport left on another clip would keep playing that one
	const p = get(playback)[uuid];
	if (p && p.clipId !== id) switchTransportTo(uuid, id);
	repose(uuid);
	return id;
}

/**
 * 110: a `style` argument checked: a sheet inline (object or JSON text), or the path of a .json in the Library
 * ("Styles/snappy.style.json"); null / false = take the style off (returns null). @param {any} v
 * @returns {Promise<any>} {sheet, notes, name, from?} | {error} | null
 */
export async function styleArg(v) {
	if (v === undefined || v === null || v === false) return null;
	const { readStyle } = await import('./animStyleCore.js');
	if (typeof v === 'string' && !v.trim().startsWith('{')) {
		const { readLibraryText } = await import('./filesTool.js');
		const f = await readLibraryText(v);
		if ('error' in f) return { error: 'style: ' + f.error };
		const r = readStyle(f.text);
		return 'error' in r ? { error: r.error + ' ("' + f.path + '")' } : { ...r, from: f.path };
	}
	return readStyle(v);
}

/** the `style` block of an answer: what the app made of the sheet @param {any} read @param {any} report @param {any} worn */
export function styleAnswer(read, report, worn) {
	const notes = [...(read?.notes ?? []), ...(report?.notes ?? [])];
	return {
		...(worn?.name ? { name: worn.name } : {}),
		...(worn?.from ? { from: worn.from } : {}),
		applied: worn?.sheet ?? read?.sheet ?? {},
		...(report?.override >= 0 ? { override: report.override } : {}),
		notes,
		moves: report?.moves ?? 0,
		keysAdded: report?.keysAdded ?? 0
	};
}

/** list_clips {object, clip, style: true}: the sheet this clip wears, else one measured from its keys @param {any} c @param {any} o @param {any} ap */
function styleRead(c, o, ap) {
	if (c.style?.sheet) return { sheet: c.style.sheet, measured: 'worn', notes: ['this clip wears this sheet' + (c.style.from ? ' ("' + c.style.from + '")' : '') + ': key_object {style} puts it on another object'] };
	const own = (c.tracks ?? []).map((/** @type {any} */ tr) => ({ channel: tr.channel, keys: tr.keys.filter((/** @type {any} */ k) => !k.made).map((/** @type {any} */ k) => ({ t: k.t, v: k.v, ease: easeOfKey(k) })) }));
	return measureStyle(own, { scale: ap.channelApplies(o, 'scale.x') ? ['scale.x', 'scale.y', 'scale.z'].map((ch) => ap.channelValue(o, ch)) : null, step: c.step, fps: c.fps });
}

/** @param {any} a */
async function keyObject(a) {
	const o = findObject(a.object);
	if (!o) return { error: refProblem(a.object) };
	if (lockedByPeer(o.uuid)) return { error: 'that object is being edited by another peer' };
	const ap = await import('../animationPreview');
	const set = ap.getAnimSet(o.uuid);
	const want = a.clip === undefined ? '' : String(a.clip).trim();
	const id = want ? ap.clipIdByName(o.uuid, want) : set && set.clips[set.active]?.tracks.length ? set.active : null;
	const existing = id ? (set?.clips[id] ?? null) : null;
	const sheet = await styleArg(a.style);
	if (sheet && 'error' in sheet) return { error: sheet.error };
	if (a.keys === undefined && a.style !== undefined && !existing) return { error: 'keys: this object has no keys clip yet to put a style on (key it first, or pass keys with the style)' };
	// 111 deform: `deform` presets in the keys become forms on the object (the lattice is made when it has none)
	const { prepareDeformKeys } = await import('./latticeTools.js');
	const prep = await prepareDeformKeys(o, a.keys);
	if ('error' in prep) return prep;
	// 111 deform-motion: `space` says what a position key means (the spike's bounce went 3 m through the floor: its
	// keys were heights, the object stood elsewhere and the replay added them to where it stood)
	const space = a.space === undefined ? 'absolute' : String(a.space).trim().toLowerCase();
	if (space !== 'absolute' && space !== 'relative') return { error: "space: 'absolute' (position keys are where it goes; the default) or 'relative' (offsets from where it stands)" };
	const { stands, keys } = await positionSpace(o, prep.keys, space);
	a = { ...a, keys };
	const built = buildAuthoredClip(existing, { ...a, ...(want && !existing ? { name: want } : {}), ...(a.style === undefined ? {} : { style: sheet }) }, {
		name: o.name || 'this object',
		uuid: o.uuid,
		tags: Array.isArray(o.userData?.tags) ? o.userData.tags : [],
		applies: (ch) => ap.channelApplies(o, ch),
		value: (ch) => (POS_AXIS[ch] !== undefined ? stands[POS_AXIS[ch]] : ap.channelValue(o, ch))
	});
	const to = startOfClip(built, stands);
	// the move and the clip are ONE undo step (an AI batch already open, e.g. a run of calls, takes both)
	const H = await import('../history');
	const ownBatch = !!to && !H.historyBatchOpen();
	if (ownBatch) H.beginHistoryBatch();
	let clipId;
	try {
		if (to) {
			const { applyAiTransform } = await import('./tools.js');
			// a clip that holds it now would put the old place back: the movement plays from the new one
			ap.movingRest(o.uuid, () => applyAiTransform(o, { position: to }, { rest: true }));
		}
		clipId = writeClip(ap, o.uuid, id, built.clip);
	} finally {
		if (ownBatch) H.endHistoryBatch('Animate');
	}
	if (a.play !== false) ap.play(o.uuid, clipId, { from: 0 });
	return {
		object: o.uuid,
		clip: built.clip.name,
		duration: r3(built.clip.duration),
		loop: built.clip.loop,
		keyed: built.fields,
		...(built.style || sheet ? { style: styleAnswer(sheet, built.style, built.clip.style) } : a.style === null ? { style: { off: true, note: 'the style is off: the keys play as they were keyed' } } : {}),
		playing: a.play !== false,
		changed: { space, ...(to ? { moved: to.map(r3) } : {}) },
		note: (to ? 'the object moved to its first position key, so the keys are where it goes. ' : '') + 'Saved with the scene and shown in the Animation panel; a movement replays from where the object stands when it plays (move it and the movement goes with it). One undo step.'
	};
}

/**
 * 111 deform-motion: where the object stands (its authored pose, not a frame of a playing clip) and the keys in
 * absolute terms. @param {any} o @param {any[]} keys @param {string} space
 */
async function positionSpace(o, keys, space) {
	const { animatedBaseOf } = await import('../flowRuntime');
	const base = /** @type {any} */ (animatedBaseOf(o.uuid));
	const stands = /** @type {number[]} */ (Array.isArray(base?.pos) ? [...base.pos] : o.position.toArray());
	return { stands, keys: space === 'relative' ? relativeKeys(keys, stands) : keys };
}

// ---------------------------------------------------------------- clip files

const CLIP_OPS = ['assign', 'remove', 'set', 'trim', 'split', 'join', 'loop', 'keys', 'bake'];

/** @param {any} a */
async function editClip(a) {
	const op = String(a.op ?? '');
	if (!CLIP_OPS.includes(op)) return { error: 'op: ' + CLIP_OPS.join(', ') };
	// a file on its own (no object): the edit writes a NEW file beside it; the original stays
	if (a.object === undefined) return editClipFile(a, op);
	const o = findObject(a.object);
	if (!o) return { error: refProblem(a.object) };
	if (lockedByPeer(o.uuid)) return { error: 'that object is being edited by another peer' };
	const CA = await import('../tpanim/clipAssets.js');
	const ai = await import('../animatedImports');
	if (op === 'assign') {
		const item = await clipFileRef(a.file);
		if ('error' in item) return item;
		const name = CA.assignClipAsset(o.uuid, { hash: item.hash, name: item.name }, { play: true });
		if (!name) return { error: '"' + o.name + '" cannot take a clip (a functional item has its own behaviour)' };
		return { object: o.uuid, clip: name, file: item.name, playing: true, note: 'it binds by bone or part name: list_clips {file} shows which nodes it moves. One undo step.' };
	}
	if (op === 'bake') {
		// 96 R7: what its Script nodes pose, sampled for `seconds`, as a new clip file on it (travel stays with Follow Path)
		const B = await import('../tpanim/scriptBake.js');
		const r = await B.bakeScriptClip(o.uuid, { seconds: a.seconds, fps: a.fps, name: a.name, loop: a.loop });
		if ('error' in r) return r;
		const { keyed, ...facts } = r;
		return { ...facts, keyed: keyed.length, note: 'a new clip file on it, not playing: bypass the script, then play_clip. Bones only; the object\'s own travel (Follow Path) is not in the clip. One undo step.' };
	}
	const refs = ai.clipRefsOf(o);
	const ref = refs.find((r) => r.name === a.clip);
	if (op === 'join') {
		const names = Array.isArray(a.clips) ? a.clips.map(String) : [];
		const miss = names.filter((/** @type {string} */ n) => !refs.some((r) => r.name === n));
		if (names.length < 2 || miss.length) return { error: 'join: clips = two or more of this model\'s clip files in order' + (miss.length ? ' (not on it: ' + miss.join(', ') + ')' : '') + '; it has: ' + refs.map((r) => r.name).join(', ') };
		const E = await import('../tpanim/clipEdit.js');
		const ok = await E.joinClipAssets(o.uuid, names, Math.max(0, Number(a.fade ?? 0.25) || 0), a.name ? String(a.name) : undefined);
		return ok ? { object: o.uuid, joined: names, note: 'a new clip file, added after the others. One undo step.' } : { error: 'these clips cannot be joined (different skeletons, or a clip still arriving)' };
	}
	if (!ref) {
		const inFile = ai.clipInfo(o.uuid).some((c) => c.name === a.clip && !c.asset);
		return { error: a.clip === undefined ? 'clip: which of its clip files (list_clips {object})' : inFile ? '"' + a.clip + '" is inside the model\'s own file: extract it to a clip file first (the Animation panel\'s Extract clips)' : '"' + o.name + '" has no clip file "' + a.clip + '" (it has: ' + (refs.map((r) => r.name).join(', ') || 'none') + ')' };
	}
	if (op === 'remove') {
		CA.removeClipAsset(o.uuid, ref.name);
		return { object: o.uuid, removed: ref.name, note: 'the file stays in the Library. One undo step.' };
	}
	if (op === 'set') {
		/** @type {any} */
		const patch = {};
		if (a.name !== undefined) patch.name = String(a.name);
		if (a.loop !== undefined) patch.loop = !!a.loop;
		if (a.speed !== undefined) {
			const s = Number(a.speed);
			if (!(s > 0 && s <= 8)) return { error: 'speed: more than 0, at most 8' };
			patch.speed = s;
		}
		if (a.mode !== undefined) {
			if (!['in place', 'inplace', 'moving'].includes(String(a.mode))) return { error: 'mode: "in place" or "moving"' };
			patch.mode = String(a.mode) === 'moving' ? 'moving' : 'inplace';
		}
		// 96 R5 clip layers, as the clip tools row sets them (bones = the ref's mask; [] clears it)
		if (a.layer !== undefined) patch.layer = !!a.layer;
		if (a.additive !== undefined) patch.additive = !!a.additive;
		if (a.weight !== undefined) {
			const w = Number(a.weight);
			if (!(w >= 0 && w <= 1)) return { error: 'weight: 0 to 1' };
			patch.weight = w;
		}
		if (a.bones !== undefined) {
			if (!Array.isArray(a.bones)) return { error: 'bones: a list of bone names ([] = all bones)' };
			patch.mask = a.bones.map((/** @type {any} */ n) => String(n).trim()).filter(Boolean);
		}
		if (!Object.keys(patch).length) return { error: 'set: name, loop, speed, mode, layer, additive, weight or bones' };
		CA.updateClipRef(o.uuid, ref.name, patch);
		return { object: o.uuid, clip: patch.name ?? ref.name, set: patch, note: 'One undo step.' };
	}
	const { loadClip } = await import('../tpanim/clipAssets.js');
	const tp = await loadClip(ref.hash);
	if (!tp) return { error: '"' + ref.name + '" is still arriving: try again in a moment' };
	const E = await import('../tpanim/clipEdit.js');
	if (op === 'trim') {
		const from = Number(a.from ?? 0);
		const to = Number(a.to ?? tp.duration);
		if (!(to - from >= 1 / tp.fps) || from < 0) return { error: 'trim: from and to in seconds, at least a frame apart, inside 0 to ' + r3(tp.duration) };
		await E.trimClipAsset(o.uuid, ref.name, from, to);
		return { object: o.uuid, clip: ref.name, trimmed: [r3(from), r3(Math.min(to, tp.duration))], note: 'a new file; the model plays it, the old file stays. One undo step.' };
	}
	if (op === 'split') {
		const at = Number(a.at);
		if (!(at > 1 / tp.fps && at < tp.duration - 1 / tp.fps)) return { error: 'split: at = seconds inside the clip (0 to ' + r3(tp.duration) + ')' };
		const names = Array.isArray(a.clips) ? /** @type {[string, string]} */ ([String(a.clips[0] ?? ''), String(a.clips[1] ?? '')]) : undefined;
		await E.splitClipAsset(o.uuid, ref.name, at, names);
		return { object: o.uuid, split: ref.name, at: r3(at), note: 'two clips in its place. One undo step.' };
	}
	if (op === 'loop') {
		await E.loopClipAsset(o.uuid, ref.name);
		return { object: o.uuid, clip: ref.name, note: 'a new file whose end blends into its start; the model plays it. One undo step.' };
	}
	// keys: one track of the model's clip, then the model plays the new file
	const r = attempt(() => withTrackKeys(tp, a.track, a.keys));
	if ('error' in r) return r;
	const saved = await E.saveClip(r, tp.name + ' (edit)', ref.hash);
	if (!saved) return { error: 'the clip could not be written to the Explorer' };
	ai.setClipRefs(o.uuid, refs.map((x) => (x.name === ref.name ? { ...x, hash: saved.hash } : x)));
	return { object: o.uuid, clip: ref.name, file: saved.name, track: Number(a.track), note: 'a new file with these keys; the model plays it, the old file stays. One undo step.' };
}

/** an edit of a Library clip file with no model: a new file beside it @param {any} a @param {string} op */
async function editClipFile(a, op) {
	if (!['trim', 'split', 'loop', 'keys', 'set'].includes(op)) return { error: op + ' needs object (the model the clip is on)' };
	const item = await clipFileRef(a.file);
	if ('error' in item) return item;
	const { loadClip } = await import('../tpanim/clipAssets.js');
	const tp = await loadClip(item.hash);
	if (!tp) return { error: '"' + item.name + '" is not here yet or is not a readable clip' };
	const ops = await import('../tpanim/clipOps.js');
	const E = await import('../tpanim/clipEdit.js');
	const base = item.name.replace(/\.tpanim$/i, '');
	/** @type {[any, string][]} */
	let out;
	if (op === 'trim') {
		const from = Number(a.from ?? 0);
		const to = Number(a.to ?? tp.duration);
		if (!(to - from >= 1 / tp.fps) || from < 0) return { error: 'trim: from and to in seconds, at least a frame apart, inside 0 to ' + r3(tp.duration) };
		out = [[ops.trimClip(tp, from, to), a.name ?? base + ' (trim)']];
	} else if (op === 'split') {
		const at = Number(a.at);
		if (!(at > 1 / tp.fps && at < tp.duration - 1 / tp.fps)) return { error: 'split: at = seconds inside the clip (0 to ' + r3(tp.duration) + ')' };
		const [x, y] = ops.splitClip(tp, at);
		out = [[x, a.clips?.[0] ?? base + ' A'], [y, a.clips?.[1] ?? base + ' B']];
	} else if (op === 'loop') out = [[ops.makeLoop(tp), a.name ?? base + ' (loop)']];
	else if (op === 'set') {
		if (a.name === undefined && a.loop === undefined) return { error: 'set on a file: name and / or loop (a new file)' };
		out = [[{ ...tp, ...(a.loop !== undefined ? { loop: !!a.loop } : {}) }, a.name ?? base]];
	} else {
		const r = attempt(() => withTrackKeys(tp, a.track, a.keys));
		if ('error' in r) return r;
		out = [[r, a.name ?? base + ' (edit)']];
	}
	/** @type {string[]} */
	const written = [];
	for (const [clip, name] of out) {
		const saved = await E.saveClip({ ...clip, name: String(name) }, String(name), item.hash);
		if (!saved) return { error: 'the clip could not be written to the Explorer' };
		written.push(saved.name);
	}
	return { file: item.name, wrote: written, note: 'new file' + (written.length > 1 ? 's' : '') + ' beside it in the Library; the original is unchanged' };
}

// ---------------------------------------------------------------- the dispatcher

/** @param {string} name @param {any} args @returns {Promise<any>} */
export async function runTimelineTool(name, args, h = {}) {
	const a = args && typeof args === 'object' ? args : {};
	helpers = h;
	if (!get(objectsGroup)) return { error: 'The 3D view is not ready yet.' };
	const run = async () => {
		if (name === 'list_sequences') return listSequences(a);
		if (name === 'create_sequence') return createSequence(a);
		if (name === 'edit_sequence') return editSequence(a);
		if (name === 'list_clips') return listClips(a);
		if (name === 'play_clip') return playClip(a);
		if (name === 'key_object') return keyObject(a);
		if (name === 'edit_clip') return editClip(a);
		return { error: 'unknown timeline tool ' + name };
	};
	try {
		return await run();
	} catch (e) {
		// timelineCore's refusals carry their own words
		const r = attempt(() => {
			throw e;
		});
		return r;
	}
}

// show_timeline rides this chunk (one file fewer: the export-manifest ceiling counts chunks)
export { showTimeline } from './timelineShow.js';
