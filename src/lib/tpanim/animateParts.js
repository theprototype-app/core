// 57 M12 — ANIMATE IMPORTED PARTS: a clip keyed on a model's NAMED NODES (a rotor, a door, a
// lid — what the model import keeps from an img2threejs GLB), written as a node-name `.tpanim`
// (the skeleton-clip shape: the parts' rest nodes + one animation) and assigned to the model in ONE
// undo step. The core of the agent tool `animate_parts` and of anything else that keys parts by
// name — so Claude can make a rotor spin or a door open through the same replicated, undoable path
// a person's edit takes.

import { get } from 'svelte/store';
import { refProblem } from '../ai/objectRefScene.js';
import { objectsGroup } from '../../stores/sceneStore';
import { clipRefsOf, setClipRefs, setAnimationState, ensureClipModel, restPoseOf } from '../animatedImports';
import { buildPartsClip } from './partsClip.js';
import { saveClip } from './clipEdit.js';
import { keepHistoryTag } from '../history';
import { CHARACTER_ACTIONS } from './characterTools.js';

// 108 C1: the Animation states window's Locomotion preset is the tool's (one implementation, one undo step)
export { locomotionFor } from './characterTools.js';

/** @typedef {import('./partsClip.js').PartTrack} PartTrack */

/**
 * animateParts — write ONE clip on a model's named parts, assign it (one undo step) and, unless
 * `play` is false, play it on every peer. `object` = a uuid or a name.
 * @param {{object: string, clip: string, tracks: PartTrack[], loop?: boolean, mode?: 'relative'|'absolute', play?: boolean, action?: string, layer?: boolean, additive?: boolean, weight?: number}} spec
 * @returns {Promise<{ok: true, uuid: string, clip: string, hash: string, parts: string[], missing: string[]} | {error: string, missing?: string[]}>}
 */
export async function animateParts(spec) {
	// 108 C1: pose / motion / joints / apply / locomotion / creature (characterTools.js); absent or 'parts' = keys on named parts
	const action = spec?.action ?? 'parts';
	if (action !== 'parts') {
		const run = /** @type {Record<string, (spec: any) => Promise<any>>} */ (CHARACTER_ACTIONS)[action];
		if (!run) return { error: 'action: parts (keys on named parts, the default), pose, motion, joints, apply, locomotion, creature, clip or list' };
		return await run(spec);
	}
	const group = get(objectsGroup);
	const want = String(spec?.object ?? '');
	const root = group?.getObjectByProperty('uuid', want) ?? group?.children.find((/** @type {any} */ c) => c.name === want) ?? null;
	if (!root) return { error: refProblem(want) };
	if (!Array.isArray(spec.tracks) || !spec.tracks.length) return { error: 'tracks is empty. Pass [{part, keys: [{t, rot: [x, y, z]}]}]' };
	if (!ensureClipModel(root)) return { error: '"' + root.name + '" is a functional item (it has its own behaviour) and cannot take a clip' };
	const { tp, parts, missing } = buildPartsClip(root, spec, restPoseOf(root.uuid));
	if (!tp) {
		/** @type {string[]} */
		const names = [];
		root.traverse((/** @type {any} */ o) => o !== root && o.name && names.push(o.name));
		return { error: 'none of the parts were found (or no keys had times). The model has: ' + names.slice(0, 40).join(', '), missing };
	}
	const keep = keepHistoryTag(); // build-history-tags: the clip's step is the caller's, though it lands after the write
	const saved = await saveClip(tp, (root.name ? root.name + ' - ' : '') + tp.name);
	if (!saved) return { error: 'the clip could not be written to the Explorer' };
	return keep(() => {
	const refs = clipRefsOf(root).filter((r) => r.name !== tp.name);
	// 96 R5: `layer` plays it OVER the model's current clip (a head turn on a walk), `additive` adds it
	// as a delta from its first key, `weight` 0..1 — normalizeClipRefs keeps only valid values
	const layered = {
		...(spec.layer === true ? { layer: true } : {}),
		...(spec.additive === true ? { additive: true } : {}),
		...(Number.isFinite(spec.weight) ? { weight: spec.weight } : {})
	};
	setClipRefs(root.uuid, [...refs, { hash: saved.hash, name: tp.name, ...(spec.loop === false ? { loop: false } : {}), ...layered }]);
	// a layer plays with the transport; it never takes the transport over
	if (spec.play !== false && spec.layer !== true) setAnimationState(root.uuid, { clip: tp.name, playing: true });
	return { ok: true, uuid: root.uuid, clip: tp.name, hash: saved.hash, parts, missing };
	});
}
