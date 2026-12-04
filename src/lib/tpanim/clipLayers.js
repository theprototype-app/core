// 96 R5 — CLIP LAYERS on a model's clip refs: a per-bone MASK, the ADDITIVE flag, and `layer` (the
// clip plays ON TOP of whatever the model's transport or blend is playing, at its own `weight`).
// A LEAF: THREE only, pure, so the maths that is easy to get subtly wrong is testable with no scene.
//
// The four fields ride the clip ref (`userData.clipRefs[i]`), absent = today's ref byte for byte,
// so they replicate, save and undo with the ref (setClipRefs) and need no message of their own.
//  · mask: bone (node) NAMES; each name takes its whole BRANCH (`Spine` = the upper body). The clip
//    keeps only the tracks whose node is in a masked branch. Absent / empty = every track.
//  · additive: the clip is a DELTA from its own first frame (three's makeClipAdditive) and is ADDED
//    to the pose under it, so a nod on top of a walk keeps the walk's head bob.
//  · layer: the clip plays beside the current clip instead of replacing it, on the synced clock
//    (every peer derives the same phase, no message per frame). While it is ALSO the current clip,
//    it plays as the current clip and not twice.
//  · weight: 0..1, how much of the layer shows (absent = 1; 0 = the layer is off).

import * as THREE from 'three';

export const MAX_MASK_BONES = 64;

/**
 * Copy the layer fields of a raw ref onto a normalized one (absent stays absent).
 * @param {any} raw @param {any} ref
 */
export function normalizeLayerFields(raw, ref) {
	if (Array.isArray(raw?.mask)) {
		/** @type {string[]} */
		const mask = [];
		for (const n of raw.mask) {
			const name = typeof n === 'string' ? n.trim().slice(0, 80) : '';
			if (name && !mask.includes(name)) mask.push(name);
			if (mask.length >= MAX_MASK_BONES) break;
		}
		if (mask.length) ref.mask = mask;
	}
	if (raw?.additive === true) ref.additive = true;
	if (raw?.layer === true) ref.layer = true;
	if (Number.isFinite(raw?.weight)) {
		const w = Math.min(1, Math.max(0, raw.weight));
		if (w !== 1) ref.weight = w;
	}
	return ref;
}

/** what a bind depends on beyond the bytes (a change re-binds) @param {any} ref */
export function layerBindKey(ref) {
	return (ref?.mask?.length ? '|m:' + ref.mask.join(',') : '') + (ref?.additive ? '|add' : '');
}

/**
 * Is `node` inside a masked branch? Walks up to (not past) `root`.
 * @param {any} node @param {any} root @param {Set<string>} names
 */
function inBranch(node, root, names) {
	for (let o = node; o; o = o.parent) {
		if (names.has(o.name)) return true;
		if (o === root) return false;
	}
	return false;
}

/**
 * The clip with only the tracks of the masked branches (a new clip; the input is untouched).
 * A track whose node is not found on this model goes too: a mask is a promise about which bones
 * move, and a track that binds nowhere moves nothing anyway.
 * @param {THREE.AnimationClip} clip @param {any} root @param {string[] | undefined} mask
 */
export function maskClip(clip, root, mask) {
	if (!mask?.length) return clip;
	const names = new Set(mask);
	const tracks = clip.tracks.filter((track) => {
		const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
		const node = nodeName ? THREE.PropertyBinding.findNode(root, nodeName) : root;
		return !!node && inBranch(node, root, names);
	});
	const out = new THREE.AnimationClip(clip.name, clip.duration, tracks.map((t) => t.clone()), clip.blendMode);
	return out;
}

/**
 * The clip as a delta from its first frame (blendMode Additive, so the mixer adds it).
 * @param {THREE.AnimationClip} clip
 */
export function additiveClip(clip) {
	const copy = clip.clone();
	THREE.AnimationUtils.makeClipAdditive(copy, 0);
	return copy;
}

/**
 * Shape a bound clip for its ref: the mask first (fewer tracks to convert), then additive.
 * @param {THREE.AnimationClip} clip @param {any} root @param {any} ref
 */
export function shapeLayerClip(clip, root, ref) {
	let out = maskClip(clip, root, ref?.mask);
	if (ref?.additive) out = additiveClip(out);
	if (out !== clip) out.name = clip.name;
	return out;
}

/**
 * The effective mixer weight that makes an OVERRIDE layer show `w` of itself over a base pose of
 * total weight 1. three's PropertyMixer folds every normal action into a weighted MEAN, so a layer at
 * weight W over a base at 1 shows W / (1 + W) of itself; solve for W. An additive layer is ADDED at
 * its weight, so it is just `w`. A full override is a large finite number (Infinity would NaN the mean).
 * @param {number} w 0..1 @param {boolean} additive
 */
export function layerMixWeight(w, additive) {
	const k = Math.min(1, Math.max(0, Number.isFinite(w) ? w : 1));
	if (additive) return k;
	if (k >= 0.999999) return 1e6;
	return k / (1 - k);
}

/**
 * The layers a model plays, from its refs, in ref order (deterministic on every peer).
 * @param {any[]} refs @returns {{name: string, weight: number, additive: boolean, speed: number}[]}
 */
export function layersOf(refs) {
	return (refs ?? [])
		.filter((r) => r?.layer)
		.map((r) => ({ name: r.name, weight: r.weight ?? 1, additive: !!r.additive, speed: r.speed ?? 1 }));
}

/**
 * Pose a model's layers for this frame: each layer that is not already playing as a base clip is
 * scheduled at its mix weight and its own phase of the synced clock. The caller then runs the mixer
 * ONCE (update(0)) with the base actions' times set, so base and layers are one evaluation.
 * @param {{actions: Record<string, any>, durations: Record<string, number>, layers?: {name: string, weight: number, additive: boolean, speed: number}[]}} record
 * @param {number} time synced clock seconds @param {Set<string>} base the clip names already playing as the base
 * @returns {number} how many layers are live
 */
export function poseLayers(record, time, base) {
	let live = 0;
	for (const layer of record.layers ?? []) {
		const action = record.actions[layer.name];
		if (!action || base.has(layer.name)) continue;
		if (!(layer.weight > 0)) {
			if (action.isScheduled()) action.stop();
			continue;
		}
		if (!action.isScheduled()) action.play();
		const duration = record.durations[layer.name] || 1;
		action.setEffectiveWeight(layerMixWeight(layer.weight, layer.additive));
		action.time = (((time * layer.speed) % duration) + duration) % duration;
		live++;
	}
	return live;
}

/** stop every layer action (the transport stopped) @param {{actions: Record<string, any>, layers?: {name: string}[]}} record */
export function stopLayers(record) {
	for (const layer of record.layers ?? []) record.actions[layer.name]?.stop();
}
