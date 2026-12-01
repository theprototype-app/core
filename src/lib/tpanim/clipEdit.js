// 57 M3 + M8: what the Animation window's clip tools DO — every edit that changes a clip's motion
// writes a NEW `.tpanim` (a different clip is a different file: peers holding the old one still
// hold exactly that, and the original stays in the Explorer) and swaps the model's ref to it in
// ONE ref change (one message, one undo step). Settings that are not motion (name, loop, speed,
// In place / Moving) are ref fields and never write a file.
//
// Lazy: loaded by the clip tools panel only.

import { get } from 'svelte/store';
import { addItemFromBytes, itemByHash } from '../explorer';
import { sendAsset } from '../assetShare';
import { objectsGroup } from '../../stores/sceneStore';
import { showToast, peers } from '../../stores/appStore';
import { clipRefsOf, setClipRefs, embeddedClipsOf, threeClipOf, restPoseOf, hasAnimatedImport, ensureClipModel, setAnimationState, animationState, clipAssetKey } from '../animatedImports';
import { encodeTpanim, tpFromThreeClip, toHumanoid, clipFacts, clipFit } from './format.js';
import { clipToKeyTracks, keysSummary, SAMPLE_FPS } from './clipKeysCore.js';
import { parseNodeChannel } from '../nodeChannel.js';
import { loopSeam, makeLoop, trimClip, splitClip, joinClips, joinProblem, rootTravel } from './clipOps.js';
import { loadClip } from './clipAssets.js';
import { humanoidMapOf } from './humanoidMap.js';

/** @param {string} uuid */
function rootOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid) ?? null;
}

/** @param {string} uuid @param {string} name */
function refOf(uuid, name) {
	return clipRefsOf(rootOf(uuid)).find((r) => r.name === name) ?? null;
}

/**
 * The facts a clip row shows: fps, frames, length, humanoid, travel, and the loop seam.
 * @param {string} hash @returns {Promise<null | ReturnType<typeof clipFacts> & {seam: ReturnType<typeof loopSeam>, travel: number}>}
 */
export async function clipFactsFor(hash) {
	const tp = await loadClip(hash);
	if (!tp) return null;
	return { ...clipFacts(tp), seam: loopSeam(tp), travel: rootTravel(tp).distance };
}

/**
 * Write a clip as a new Explorer item beside `nearHash`'s (same folder) and push it to peers.
 * @param {import('./format.js').TpClip} tp @param {string} name @param {string} [nearHash]
 * @returns {Promise<{hash: string, name: string} | null>}
 */
export async function saveClip(tp, name, nearHash) {
	const folder = nearHash ? itemByHash(nearHash)?.folderId ?? null : null;
	const fileName = name.replace(/\.tpanim$/i, '') + '.tpanim';
	const item = await addItemFromBytes(encodeTpanim({ ...tp, name: name.replace(/\.tpanim$/i, '') }), fileName, folder, { kind: 'anim' });
	if (!item?.hash) return null;
	void sendAsset(item.hash);
	return { hash: item.hash, name: item.name };
}

/** swap one ref's file (keeping its name + settings) — one undo step @param {string} uuid @param {string} name @param {string} hash */
function swapRef(uuid, name, hash) {
	const refs = clipRefsOf(rootOf(uuid));
	return setClipRefs(uuid, refs.map((r) => (r.name === name ? { ...r, hash } : r)));
}

/** @param {string} uuid @param {string} name */
async function clipOfRef(uuid, name) {
	const ref = refOf(uuid, name);
	if (!ref) return null;
	const tp = await loadClip(ref.hash);
	if (!tp) showToast('"' + name + '" is still arriving — try again in a moment');
	return tp ? { ref, tp } : null;
}

/**
 * LOOP IT (M3): a new file whose last frames blend into its first; the model plays it.
 * @param {string} uuid @param {string} name
 */
export async function loopClipAsset(uuid, name) {
	const got = await clipOfRef(uuid, name);
	if (!got) return false;
	const looped = makeLoop(got.tp);
	const saved = await saveClip(looped, got.tp.name + ' (loop)', got.ref.hash);
	if (!saved) return false;
	swapRef(uuid, name, saved.hash);
	const seam = loopSeam(looped);
	showToast('Looped "' + name + '" — seam ' + seam.angle.toFixed(1) + '°');
	return true;
}

/**
 * TRIM (M8): keep the part between the in and out markers (a new file; the model plays it).
 * @param {string} uuid @param {string} name @param {number} from @param {number} to
 */
export async function trimClipAsset(uuid, name, from, to) {
	const got = await clipOfRef(uuid, name);
	if (!got) return false;
	if (Math.abs(to - from) < 1 / got.tp.fps) return showToast('Set the in and out markers at least a frame apart'), false;
	const saved = await saveClip(trimClip(got.tp, from, to), got.tp.name + ' (trim)', got.ref.hash);
	if (!saved) return false;
	return swapRef(uuid, name, saved.hash);
}

/**
 * SPLIT (M8): two clips at the playhead — the first replaces this one, the second is added after it.
 * Names come from the caller (cut a long take into Walk, Turn, Stop).
 * @param {string} uuid @param {string} name @param {number} at @param {[string, string]} [names]
 */
export async function splitClipAsset(uuid, name, at, names) {
	const got = await clipOfRef(uuid, name);
	if (!got) return false;
	if (at <= 1 / got.tp.fps || at >= got.tp.duration - 1 / got.tp.fps) return showToast('Move the playhead inside the clip to split it'), false;
	const [a, b] = splitClip(got.tp, at);
	const na = names?.[0]?.trim() || name + ' A';
	const nb = names?.[1]?.trim() || name + ' B';
	const sa = await saveClip(a, na, got.ref.hash);
	const sb = await saveClip(b, nb, got.ref.hash);
	if (!sa || !sb) return false;
	const refs = clipRefsOf(rootOf(uuid));
	const taken = new Set(refs.map((r) => r.name));
	taken.delete(name);
	const uniq = (/** @type {string} */ n) => {
		let out = n;
		for (let i = 2; taken.has(out); i++) out = n + ' ' + i;
		taken.add(out);
		return out;
	};
	const next = [];
	for (const r of refs) {
		if (r.name !== name) next.push(r);
		else {
			const { hash: _h, name: _n, ...settings } = r;
			next.push({ ...settings, hash: sa.hash, name: uniq(na) }, { ...settings, hash: sb.hash, name: uniq(nb) });
		}
	}
	return setClipRefs(uuid, next);
}

/**
 * JOIN (M8): the picked clips one after another with a crossfade at each seam, as a new clip
 * added to the model (the parts stay).
 * @param {string} uuid @param {string[]} names in order @param {number} fade seconds @param {string} [joinedName]
 */
export async function joinClipAssets(uuid, names, fade, joinedName) {
	const parts = [];
	for (const n of names) {
		const got = await clipOfRef(uuid, n);
		if (!got) return false;
		parts.push(got);
	}
	const why = joinProblem(parts.map((p) => p.tp));
	if (why) return showToast('Cannot join: ' + why), false;
	const joined = joinClips(parts.map((p) => p.tp), fade, joinedName);
	const saved = await saveClip(joined, joined.name, parts[0].ref.hash);
	if (!saved) return false;
	const refs = clipRefsOf(rootOf(uuid));
	let nm = joined.name;
	for (let i = 2; refs.some((r) => r.name === nm); i++) nm = joined.name + ' ' + i;
	return setClipRefs(uuid, [...refs, { hash: saved.hash, name: nm }]);
}

/**
 * EXTRACT CLIPS (M8): the model's embedded clips become `.tpanim` files (humanoid when the model's
 * bones map, so they play on any humanoid) assigned to it; `useFiles` also switches the embedded
 * ones off — in the same undo step, and the model's bytes are untouched.
 * @param {string} uuid @param {{useFiles?: boolean}} [opts] @returns {Promise<number>} clips written
 */
export async function extractClips(uuid, opts = {}) {
	const root = rootOf(uuid);
	if (!root || !hasAnimatedImport(uuid)) return 0;
	const { names } = embeddedClipsOf(uuid);
	if (!names.length) {
		showToast('"' + (root.name || 'This model') + '" has no clips of its own to extract');
		return 0;
	}
	const map = humanoidMapOf(root);
	const rest = restPoseOf(uuid);
	const refs = [...clipRefsOf(root)];
	const taken = new Set(refs.map((r) => r.name));
	let written = 0;
	for (const name of names) {
		const clip = threeClipOf(uuid, name);
		if (!clip) continue;
		let tp = tpFromThreeClip(root, clip, { rest, provenance: { tool: 'extract', source: root.name || 'model', date: new Date().toISOString().slice(0, 10) } });
		if (map) {
			try {
				tp = toHumanoid(tp, map);
			} catch (error) {
				console.log('extract: kept a skeleton clip', error);
			}
		}
		const saved = await saveClip(tp, (root.name ? root.name + ' - ' : '') + name);
		if (!saved) continue;
		written++;
		if (refs.some((r) => r.hash === saved.hash)) continue;
		// with the embedded clips off the file takes the clip's own name; beside them it needs another
		let nm = opts.useFiles ? name : name + ' (file)';
		for (let i = 2; taken.has(nm); i++) nm = (opts.useFiles ? name : name + ' (file)') + ' ' + i;
		taken.add(nm);
		refs.push({ hash: saved.hash, name: nm });
	}
	setClipRefs(uuid, refs, opts.useFiles ? { clipsOff: true } : {});
	showToast('Extracted ' + written + ' clip' + (written === 1 ? '' : 's') + ' to the Explorer');
	return written;
}

/**
 * 57 M12: KEYS ON PARTS -> ONE CLIP FILE. The Animation window keys a model's parts (its child
 * nodes) as authored clips, one per part; this bakes every part's clip called `clipName` into ONE
 * node-name `.tpanim` on the MODEL (the parts' rest nodes + their tracks), saves it to the
 * Explorer and assigns it to the model — so the movement travels and plays like any clip file,
 * and other copies of the model can use it. The authored keys stay as they were.
 * @param {string} modelUuid @param {string} clipName @returns {Promise<{name: string, hash: string, parts: number} | null>}
 */
export async function partsKeysToClip(modelUuid, clipName) {
	const root = rootOf(modelUuid);
	if (!root) return null;
	const THREE = await import('three');
	const ap = await import('../animationPreview');
	/** @type {any[]} */
	const tracks = [];
	let duration = 0;
	let parts = 0;
	root.traverse((/** @type {any} */ o) => {
		if (o === root) return;
		const set = ap.getAnimSet(o.uuid);
		const clip = set ? Object.values(set.clips).find((/** @type {any} */ c) => c.name === clipName) : null;
		if (!clip) return;
		const baked = ap.clipToThreeClip(o, clip, { name: clipName });
		if (!baked) return;
		// a look channel (visible) is not part of a clip file
		tracks.push(...baked.tracks.filter((/** @type {any} */ t) => !t.name.endsWith('.visible')));
		duration = Math.max(duration, baked.duration);
		parts++;
	});
	if (!tracks.length) {
		showToast('No part of "' + (root.name || 'this model') + '" has keys in a clip called "' + clipName + '"');
		return null;
	}
	ensureClipModel(root);
	const merged = new THREE.AnimationClip(clipName, duration, tracks);
	const tp = tpFromThreeClip(root, merged, { rest: restPoseOf(root.uuid), provenance: { tool: 'animation window', source: root.name || 'model', date: new Date().toISOString().slice(0, 10) } });
	const saved = await saveClip(tp, (root.name ? root.name + ' - ' : '') + clipName);
	if (!saved) return null;
	const refs = clipRefsOf(root).filter((r) => r.name !== clipName);
	setClipRefs(modelUuid, [...refs, { hash: saved.hash, name: clipName }]);
	showToast('Saved "' + clipName + '" as a clip file on "' + (root.name || 'the model') + '" (' + parts + ' part' + (parts === 1 ? '' : 's') + ')');
	return { name: clipName, hash: saved.hash, parts };
}

// ---- 108 clip-keys: EDIT A CLIP FILE AS KEYS, and save the keys back as a clip file -------------

/** a clip file's name without its extension @param {string} name */
const bare = (name) => String(name ?? '').replace(/\.(tpanim|vrma|glb|bvh|fbx)$/i, '');

/**
 * Why a clip on this model did not bind (so it cannot be opened as keys): the bytes are still
 * arriving, it is a humanoid clip on a model with no humanoid bones, or it was made for another
 * skeleton. `retarget` = the clip's own bones map onto the humanoid set and this model is a mapped
 * humanoid, so a humanoid copy of it WOULD play here (the person is asked).
 * @param {any} root @param {{hash: string, name: string}} ref
 * @returns {Promise<{why: string, retarget?: boolean}>}
 */
async function whyNotBound(root, ref) {
	const who = '"' + (root.name || 'this model') + '"';
	const tp = await loadClip(ref.hash, root.uuid);
	if (!tp) return { why: '"' + ref.name + '" is still arriving. Try again in a moment.' };
	const map = humanoidMapOf(root);
	if (tp.humanoid) return { why: '"' + ref.name + '" is a humanoid clip, and ' + who + ' has no humanoid bones mapped. Map them in Character setup, then open it again.' };
	const fit = clipFit(tp, root);
	if (fit.fit === 'none' || fit.fit === 'partial') {
		const what = fit.fit === 'none' ? 'none of its bones are in ' + who : 'only ' + fit.matched + ' of its ' + fit.total + ' bones are in ' + who;
		let retarget = false;
		if (map) {
			const { maybeHumanoid } = await import('./convert.js');
			retarget = !!maybeHumanoid(tp).humanoid;
		}
		return { why: '"' + ref.name + '" was made for another skeleton: ' + what + '.', retarget };
	}
	return { why: '"' + ref.name + '" is not playing on ' + who + ' yet. Try again in a moment.' };
}

/** 107b-int-3 (claude:9 on #698): what Edit as keys tells the person when someone in the session cannot see node keys */
export const OLDER_KEYS_LINE = 'People on older versions will not see this motion until you save it as a clip file.';

/**
 * 107b-int-3: how many open links are to a build without the `ck` flag (before 1.89): they keep a clip of node keys and
 * do not pose it. @returns {number}
 */
export function olderKeyPeers() {
	const pc = /** @type {any} */ (get(peers));
	const caps = pc?.peerCaps;
	const conns = pc?.connections ?? {};
	if (!caps || typeof caps.get !== 'function') return 0;
	return Object.keys(conns).filter((id) => conns[id]?.open && !caps.get(id)?.ck).length;
}

/**
 * EDIT AS KEYS: the clip `name` this model plays — a clip file, one of its own clips, an applied
 * clip — becomes an authored keyframe clip on the model (node channels on its root, see
 * clipKeysCore), named after the file; the file stays. ONE undo step (one `anim` entry, one
 * `animdata` message). Its imported clip stops so the keys are what you see; the new clip plays if
 * that one was playing, else it shows its first frame. A clip made for another skeleton is refused
 * with the reason (or, when a humanoid copy would play here, `retarget: true` asks), before
 * anything is written.
 * @param {string} uuid @param {string} name
 * @returns {Promise<{ok: true, clipId: string, name: string, summary: string, stats: any} | {error: string, retarget?: boolean}>}
 */
export async function editClipAsKeys(uuid, name) {
	const root = rootOf(uuid);
	if (!root) return { error: 'That model is not in the scene any more.' };
	const ref = refOf(uuid, name);
	const clip = threeClipOf(uuid, name);
	const nothing = ' Nothing was changed.';
	if (!clip) {
		if (!ref) return { error: '"' + name + '" is not a clip of "' + (root.name || 'this model') + '".' + nothing };
		const why = await whyNotBound(root, ref);
		return { error: why.why + (why.retarget ? '' : nothing), ...(why.retarget ? { retarget: true } : {}) };
	}
	if (ref) {
		// a skeleton clip that binds only in part was made for another skeleton: never half-applied
		const tp = await loadClip(ref.hash, uuid);
		if (tp && !tp.humanoid) {
			const fit = clipFit(tp, root);
			if (fit.fit === 'partial') {
				const why = await whyNotBound(root, ref);
				return { error: why.why + (why.retarget ? '' : nothing), ...(why.retarget ? { retarget: true } : {}) };
			}
		}
	}
	const { tracks, duration, stats } = clipToKeyTracks(clip, root, { rest: restPoseOf(uuid) });
	const rig = hasAnimatedImport(uuid);
	if (!tracks.length)
		return { error: '"' + name + '" never moves a ' + (rig ? 'joint' : 'part') + ' of "' + (root.name || 'this model') + '" away from its rest: there are no keys to edit.' + nothing };
	const ap = await import('../animationPreview');
	const fileName = ref ? itemByHash(ref.hash)?.name ?? name + '.tpanim' : '';
	const want = bare(fileName) || name;
	const taken = new Set(ap.clipList(uuid).map((c) => c.name));
	let label = want;
	for (let i = 2; taken.has(label); i++) label = want + ' ' + i;
	const playing = !!animationState(uuid)?.playing;
	const made = ap.normalizeClip({
		name: label,
		tracks,
		duration,
		loop: ref?.loop === false ? 'once' : 'loop',
		fps: SAMPLE_FPS,
		...(ref ? { source: { hash: ref.hash, name: fileName } } : {})
	});
	if (!made) return { error: 'The keys could not be written.' + nothing };
	const current = ap.normalizeAnimSet(get(ap.animations)[uuid]);
	const emptyDefault = !current || (Object.keys(current.clips).length === 1 && !!current.clips[ap.DEFAULT_CLIP] && !current.clips[ap.DEFAULT_CLIP].tracks.length);
	const id = emptyDefault ? ap.DEFAULT_CLIP : ap.newId();
	// the imported clip stops first, so the keys are the only thing posing the joints
	if (playing) setAnimationState(uuid, { playing: false });
	ap.editSet(uuid, (/** @type {any} */ set) => {
		set.clips[id] = made;
		set.active = id;
		return set;
	});
	ap.switchTransportTo(uuid, id);
	if (playing) ap.play(uuid, id, { from: 0 });
	else ap.scrub(uuid, 0, id);
	const summary = keysSummary(stats, rig ? 'joint' : 'part');
	const older = olderKeyPeers();
	showToast('Opened "' + name + '" as keys: ' + summary + '. The clip file stays in the Explorer.' + (older ? ' ' + OLDER_KEYS_LINE : ''));
	return { ok: true, clipId: id, name: label, summary, stats, ...(older ? { olderPeers: older, olderLine: OLDER_KEYS_LINE } : {}) };
}

/**
 * The ASK half of a refusal: a skeleton clip whose bones map onto the humanoid set, on a mapped
 * humanoid, becomes a NEW humanoid clip file (the original stays) that this model plays instead —
 * one ref change, one undo step — and then opens as keys.
 * @param {string} uuid @param {string} name
 */
export async function retargetAndEditAsKeys(uuid, name) {
	const root = rootOf(uuid);
	const got = await clipOfRef(uuid, name);
	if (!root || !got) return { error: 'There is no clip "' + name + '" to retarget.' };
	const { maybeHumanoid } = await import('./convert.js');
	const human = maybeHumanoid(got.tp);
	if (!human.humanoid) return { error: '"' + name + '" has no bones that map onto a humanoid, so it cannot be retargeted. Nothing was changed.' };
	const saved = await saveClip(human, bare(itemByHash(got.ref.hash)?.name ?? name) + ' (humanoid)', got.ref.hash);
	if (!saved) return { error: 'The retargeted clip could not be written. Nothing was changed.' };
	swapRef(uuid, name, saved.hash);
	// the new file binds through the humanoid retarget (async): wait (bounded) for this model to play it
	for (let i = 0; i < 60 && !(clipAssetKey(uuid, name) ?? '').startsWith(saved.hash + '|'); i++) await new Promise((r) => setTimeout(r, 50));
	return editClipAsKeys(uuid, name);
}

/**
 * SAVE AS CLIP FILE: an authored clip's keys on the model's joints / parts, baked into a NEW
 * `.tpanim` beside the file they were opened from (humanoid when the model's bones map, so it plays
 * on any mapped character) and added to the model's clips — one ref change, one undo step. Never
 * written over the source file: the bytes differ, so the file does, and its name says "(edited)".
 * Keys on the model itself (moving the whole character) stay keys.
 * @param {string} uuid @param {string} [clipId] the authored clip (absent = the active one)
 * @returns {Promise<{ok: true, hash: string, file: string, ref: string, same?: boolean} | {error: string}>}
 */
export async function saveKeysAsClip(uuid, clipId) {
	const root = rootOf(uuid);
	if (!root) return { error: 'That model is not in the scene any more.' };
	const ap = await import('../animationPreview');
	const set = ap.getAnimSet(uuid);
	const clip = set ? set.clips[clipId ?? set.active] ?? null : null;
	if (!clip) return { error: 'There is no clip of keys to save.' };
	if (!clip.tracks.some((t) => parseNodeChannel(t.channel)))
		return { error: '"' + clip.name + '" has no keys on the joints or parts of "' + (root.name || 'this model') + '" to save as a clip file.' };
	const baked = ap.clipToThreeClip(root, clip, { nodesOnly: true, name: clip.name, fps: clip.fps ?? SAMPLE_FPS });
	if (!baked) return { error: 'None of the joints those keys name are in "' + (root.name || 'this model') + '".' };
	if (!ensureClipModel(root)) return { error: '"' + (root.name || 'This model') + '" is a functional item and cannot take a clip.' };
	let tp = tpFromThreeClip(root, baked, { rest: restPoseOf(uuid), provenance: { tool: 'animation window', source: root.name || 'model', date: new Date().toISOString().slice(0, 10) } });
	const map = hasAnimatedImport(uuid) ? humanoidMapOf(root) : null;
	if (map) {
		try {
			tp = toHumanoid(tp, map);
		} catch (error) {
			console.log('save keys: kept a skeleton clip', error);
		}
	}
	tp = { ...tp, loop: clip.loop !== 'once' };
	const base = clip.source ? bare(clip.source.name) : (root.name ? root.name + ' - ' : '') + clip.name;
	const fileWanted = base + ' (edited)';
	const saved = await saveClip(tp, fileWanted, clip.source?.hash);
	if (!saved) return { error: 'The clip file could not be written.' };
	const same = !!clip.source && saved.hash === clip.source.hash;
	const refs = clipRefsOf(root);
	const held = refs.find((r) => r.hash === saved.hash);
	let refName = held?.name ?? bare(saved.name);
	if (!held) {
		const taken = new Set(refs.map((r) => r.name));
		for (let i = 2; taken.has(refName); i++) refName = bare(saved.name) + ' ' + i;
		setClipRefs(uuid, [...refs, { hash: saved.hash, name: refName, ...(clip.loop === 'once' ? { loop: false } : {}) }]);
	}
	const kept = clip.tracks.some((t) => !parseNodeChannel(t.channel)) ? ' The keys moving "' + (root.name || 'the model') + '" itself stay keys.' : '';
	showToast(
		(same ? 'The keys match "' + clip.source?.name + '" exactly: nothing new to save.' : 'Saved "' + saved.name + '"' + (clip.source ? ' beside "' + clip.source.name + '"' : '') + ' and added it to the clips of "' + (root.name || 'the model') + '".') + kept
	);
	return { ok: true, hash: saved.hash, file: saved.name, ref: refName, ...(same ? { same: true } : {}) };
}
