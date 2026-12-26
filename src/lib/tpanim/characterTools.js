// 108 C1 (108-characters) — CHARACTERS BY TOOL: the actions `animate_parts` grew (pose, joints, apply, locomotion).
// Rides animate_parts' own lazy chunk (imported statically by animateParts.js only; the humanoid code and the clip
// assets are the same dynamic imports clipAssets / the Animation window already make), so no new chunk file.
//
// NO NEW MESSAGE, NO NEW HISTORY KIND — every write is the editor's own path:
//   · pose      = a humanoid .tpanim (poseCore.js) written by clipEdit.saveClip + ONE setClipRefs (one `objectparams
//                 'clipRefs'` message, one `clipRefs` undo entry) + setAnimationState: a 1.84 peer binds it through the
//                 roadmap 57 path like any clip file. Refused BEFORE anything is written when a joint is unknown, the
//                 character is not a mapped humanoid, the name belongs to a clip that is not a pose, or the model is
//                 over the size a scene saves it with (its pose could not come back after a reload).
//   · apply     = humanoidRig.applyClipTo (the Apply clip dialog's own call: a config row every peer retargets itself,
//                 or a clip file as a ref).
//   · locomotion= the Animation states window's Locomotion preset (that window now calls this one), inside ONE batch.
//   · joints    = a read: the humanoid joints, what rest looks like, the clips.
//   · motion    = (card motion clip) a pose over time: several keys in one humanoid .tpanim, the same write as pose;
//                 a motion call on its own earlier motion clip edits its keys by time.
//   · creature  = every clip of an animal on four legs, made from its own skeleton (creatureFit.js), plus the Animation
//                 states graph that ties them together: clip files, one setClipRefs and one setAnimGraph in ONE batch.

import { get } from 'svelte/store';
import { Matrix4, Vector3 } from 'three';
import { refProblem } from '../ai/objectRefScene.js';
import { objectsGroup, lockedObjects } from '../../stores/sceneStore';
import {
	animatedObjects,
	clipRefsOf,
	clipInfo,
	embeddedClipsOf,
	setClipRefs,
	setAnimationState,
	setAnimGraph,
	hasAnimatedImport,
	threeClipOf,
	restRowsOf,
	restPoseOf
} from '../animatedImports';
import { busyRefusal } from '../busyMarkers.js';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen, keepHistoryTag } from '../history';
import { restOf, checkJoints, buildPoseClip, poseOfClip, jointFacts, POSE_CLIP, checkMotionKeys, buildMotionClip, motionOfClip, MOTION_CLIP } from './poseCore.js';
import { saveClip } from './clipEdit.js';
import { standsBelow } from './blendSpeed.js';

/** a top-level object by uuid or exact name (then any case) @param {any} want */
function rootOf(want) {
	const s = String(want ?? '');
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group || !s) return null;
	const kids = /** @type {any[]} */ (group.children);
	return kids.find((c) => c.uuid === s) ?? kids.find((c) => c.name === s) ?? kids.find((c) => String(c.name).toLowerCase() === s.toLowerCase()) ?? null;
}

/** @param {any} root */
const label = (root) => '"' + (root?.name || 'the model') + '"';

/**
 * The character's humanoid, or an answer saying why there is none.
 * @param {any} want @returns {Promise<{root: any, h: any, hr: any} | {error: string}>}
 */
async function humanoid(want) {
	const root = rootOf(want);
	if (!root) return { error: refProblem(want) };
	if (!hasAnimatedImport(root.uuid))
		return { error: label(root) + ' is not a rigged character (no skeleton). Named parts of a model: animate_parts {object, clip, tracks}; joints of a built object: rig.' };
	const hr = await import('../humanoid/humanoidRig.js');
	const h = hr.humanoidOf(root.uuid);
	if (!h || !h.bones.length) return { error: label(root) + ' has no bones to pose. Named parts: animate_parts {object, clip, tracks}.' };
	if (!h.ok)
		return { error: label(root) + "'s skeleton is not mapped as a humanoid yet (missing " + h.missing.join(', ') + '): the person fixes the map in Inspector ▸ Character. Its bones can still be keyed by name: animate_parts {object, clip, tracks: [{part: <bone>, keys}]}.' };
	return { root, h, hr };
}

/** `rig` limit constraints on the joints this pose named @param {any} root @param {Record<string, string>} map @param {string[]} bones */
function limitsOn(root, map, bones) {
	const list = Array.isArray(root.userData?.constraints) ? root.userData.constraints : [];
	/** @type {any[]} */
	const out = [];
	for (const b of bones) {
		const c = list.find((/** @type {any} */ x) => x?.kind === 'limit' && !x.mute && x.bone && x.bone === map[b]);
		if (!c) continue;
		/** @type {any} */
		const row = { joint: b, constraint: String(c.id ?? '') };
		['x', 'y', 'z'].forEach((axis, i) => {
			if (c.axes?.[i]) row[axis] = [c.min?.[i] ?? -45, c.max?.[i] ?? 45];
		});
		out.push(row);
	}
	return out;
}

/**
 * pose: one key on humanoid joints by name, kept as a clip on the character, played on every peer.
 * @param {any} spec {object, joints, clip?, reset?, play?, fade?}
 */
export async function poseCharacter(spec) {
	const got = await humanoid(spec?.object);
	if ('error' in got) return got;
	const { root, h, hr } = got;
	const snap = hr.restSnapshotOf(root.uuid);
	if (!snap) return { error: label(root) + ' has no rest pose recorded yet. Try again once it has loaded' };
	const rest = restOf(snap);
	const check = checkJoints(spec.joints, h.map, rest.bones);
	if (!check.ok) return { error: 'nothing was posed: ' + check.errors.join('; '), joints: jointFacts(rest, h.map).joints };
	const name = String(spec.clip || POSE_CLIP).trim().slice(0, 80) || POSE_CLIP;
	const ref = clipRefsOf(root).find((r) => r.name === name);
	if (!ref && clipInfo(root.uuid).some((c) => c.name === name))
		return { error: label(root) + ' already has its own clip "' + name + '" (from its file or an applied clip): name the pose something else (clip)' };
	/** @type {ReturnType<typeof poseOfClip>} */
	let prev = null;
	if (ref && spec.reset !== true) {
		const { loadClip } = await import('./clipAssets.js');
		const tp = await loadClip(ref.hash);
		if (!tp) return { error: 'the clip "' + name + '" on ' + label(root) + ' is still arriving from a peer. Try again in a moment, or reset: true to start from rest' };
		prev = poseOfClip(tp);
		if (!prev) return { error: '"' + name + '" on ' + label(root) + ' is a motion clip, not a pose: name the pose something else (clip), or reset: true to replace it' };
	}
	const built = buildPoseClip(rest, check.specs, { name, prev });
	const saved = await saveClip(built.tp, (root.name ? root.name + ' - ' : '') + name);
	if (!saved) return { error: 'the pose could not be written to the Explorer' };
	const refs = clipRefsOf(root).filter((r) => r.name !== name);
	setClipRefs(root.uuid, [...refs, { hash: saved.hash, name }]);
	if (spec.play !== false) setAnimationState(root.uuid, { clip: name, playing: true, ...(Number(spec.fade) > 0 ? { fade: Math.min(5, Number(spec.fade)) } : {}) });
	const limits = limitsOn(root, h.map, [...check.specs.keys()]);
	return {
		ok: true,
		uuid: root.uuid,
		object: root.name,
		clip: name,
		hash: saved.hash,
		joints: built.joints,
		posed: built.posed,
		...(limits.length ? { limits, limitNote: 'A rig limit on these joints still holds them inside its range every frame.' } : {}),
		note: 'One clip on ' + label(root) + ' (Animation panel ▸ ' + name + '), saved with the scene; every peer sees it. ' + (spec.play === false ? 'Not playing yet.' : 'It is playing now.') + ' Another pose call with the same clip changes the named joints and keeps the rest.'
	};
}

/**
 * motion: a character MOTION by joint name (a wave, a nod, a jump): keys of poses over time, kept as one clip on the
 * character, played on every peer. The same write as pose; checked whole before anything is written.
 * @param {any} spec {object, keys: [{t, joints, ease}], clip?, reset?, loop?, play?, fade?}
 */
export async function animateCharacter(spec) {
	const got = await humanoid(spec?.object);
	if ('error' in got) return got;
	const { root, h, hr } = got;
	const snap = hr.restSnapshotOf(root.uuid);
	if (!snap) return { error: label(root) + ' has no rest pose recorded yet. Try again once it has loaded' };
	const rest = restOf(snap);
	const check = checkMotionKeys(spec.keys, h.map, rest.bones);
	if (!check.ok) return { error: 'nothing was written: ' + check.errors.slice(0, 8).join('; '), joints: jointFacts(rest, h.map).joints };
	const name = String(spec.clip || MOTION_CLIP).trim().slice(0, 80) || MOTION_CLIP;
	const ref = clipRefsOf(root).find((r) => r.name === name);
	if (!ref && clipInfo(root.uuid).some((c) => c.name === name))
		return { error: label(root) + ' already has its own clip "' + name + '" (from its file or an applied clip): name the motion something else (clip)' };
	/** @type {ReturnType<typeof motionOfClip>} */
	let prev = null;
	if (ref && spec.reset !== true) {
		const { loadClip } = await import('./clipAssets.js');
		const tp = await loadClip(ref.hash);
		if (!tp) return { error: 'the clip "' + name + '" on ' + label(root) + ' is still arriving from a peer. Try again in a moment, or reset: true to start again' };
		prev = motionOfClip(tp);
		if (!prev) return { error: '"' + name + '" on ' + label(root) + ' is not a motion made by this action (a pose or a clip file): name the motion something else (clip), or reset: true to replace it' };
	}
	const built = buildMotionClip(rest, check.keys, { name, prev, loop: spec.loop !== false });
	if ('error' in built) return { error: 'nothing was written: ' + built.error };
	const saved = await saveClip(built.tp, (root.name ? root.name + ' - ' : '') + name);
	if (!saved) return { error: 'the motion could not be written to the Explorer' };
	const refs = clipRefsOf(root).filter((r) => r.name !== name);
	setClipRefs(root.uuid, [...refs, { hash: saved.hash, name, ...(spec.loop === false ? { loop: false } : {}) }]);
	if (spec.play !== false) setAnimationState(root.uuid, { clip: name, playing: true, ...(Number(spec.fade) > 0 ? { fade: Math.min(5, Number(spec.fade)) } : {}) });
	const limits = limitsOn(root, h.map, [...new Set(check.keys.flatMap((k) => [...k.specs.keys()]))]);
	return {
		ok: true,
		uuid: root.uuid,
		object: root.name,
		clip: name,
		hash: saved.hash,
		seconds: built.duration,
		keys: built.keys,
		allKeys: built.tp.provenance?.keys,
		posed: built.posed,
		...(limits.length ? { limits, limitNote: 'A rig limit on these joints still holds them inside its range every frame.' } : {}),
		note: 'One clip on ' + label(root) + ' (Animation panel ▸ ' + name + '), saved with the scene; every peer sees it. ' + (spec.play === false ? 'Not playing yet.' : 'It is playing now' + (spec.loop === false ? ', once.' : ', looping (end on the first key\'s pose for a seamless loop).')) + ' Another motion call with the same clip changes the keys at the times it names and keeps the rest; reset: true starts again.'
	};
}

/** joints: what this character has to pose @param {any} spec */
export async function characterJoints(spec) {
	const got = await humanoid(spec?.object);
	if ('error' in got) return got;
	const { root, h, hr } = got;
	const snap = hr.restSnapshotOf(root.uuid);
	const facts = snap ? jointFacts(restOf(snap), h.map) : { joints: Object.keys(h.map) };
	const states = /** @type {any} */ (get(animatedObjects))[root.uuid];
	return {
		uuid: root.uuid,
		object: root.name,
		rig: h.rig,
		...facts,
		clips: clipInfo(root.uuid).map((c) => c.name),
		playing: states?.playing ? states.clip : null,
		frame: 'x = the character\'s left, y = up, z = forward'
	};
}

/** a clip by name in a list: exact, any case, then the one name containing it @param {string[]} names @param {string} want */
function pickClip(names, want) {
	const w = String(want ?? '').trim();
	if (!w) return { error: 'clip: which clip (the source\'s clips: ' + names.slice(0, 30).join(', ') + ')' };
	const hit = names.find((n) => n === w) ?? names.find((n) => n.toLowerCase() === w.toLowerCase());
	if (hit) return { name: hit };
	const some = names.filter((n) => n.toLowerCase().includes(w.toLowerCase()));
	if (some.length === 1) return { name: some[0] };
	return { error: (some.length ? '"' + w + '" matches several clips: ' + some.join(', ') : 'no clip "' + w + '"') + ' (there are: ' + names.slice(0, 30).join(', ') + ')' };
}

/**
 * apply: a clip from another character (retargeted by every peer), a clip file, or a Motion pack clip.
 * @param {any} spec {object, from?, clip, name?, play?}
 */
export async function applyCharacterClip(spec) {
	const got = await humanoid(spec?.object);
	if ('error' in got) return got;
	const { root, hr } = got;
	/** @type {any} */
	let src = null;
	let fromName = '';
	if (spec.from !== undefined && spec.from !== '') {
		const source = rootOf(spec.from);
		if (!source) return { error: 'from: ' + refProblem(spec.from) };
		if (source.uuid === root.uuid) return { error: 'from is the same character: its clips already play on it (animate_parts is for another character\'s clip)' };
		const names = /** @type {string[]} */ (/** @type {any} */ (get(animatedObjects))[source.uuid]?.clips ?? clipInfo(source.uuid).map((c) => c.name));
		if (!names.length) return { error: label(source) + ' has no clips to give' };
		const pick = pickClip(names, spec.clip);
		if ('error' in pick) return pick;
		const sh = hr.humanoidOf(source.uuid);
		if (!sh?.ok) return { error: label(source) + "'s skeleton is not mapped as a humanoid, so its clips cannot move another character (Inspector ▸ Character on it)" };
		src = { uuid: source.uuid, clip: pick.name };
		fromName = source.name;
	} else {
		const want = String(spec.clip ?? '').trim();
		if (!want) return { error: 'clip: the clip to put on ' + label(root) + ' (with from: another character\'s clip; without: a clip file in the Explorer or a Motion pack clip)' };
		const { explorerItems } = await import('../explorer');
		const files = /** @type {any[]} */ (get(explorerItems)).filter((i) => i?.kind === 'anim' && i.hash && !i.hidden);
		const fileNames = files.map((i) => String(i.name ?? '').replace(/\.tpanim$/i, ''));
		const pick = pickClip(fileNames, want);
		if (!('error' in pick)) {
			src = { asset: files[fileNames.indexOf(pick.name)].hash };
			fromName = pick.name + '.tpanim';
		} else {
			const { motionClips } = await import('./motionKit.js');
			const motion = (await motionClips().catch(() => [])).map((/** @type {any} */ c) => String(c.name));
			const mp = pickClip(motion, want);
			const avatar = 'error' in mp ? pickClip(await hr.avatarClipNames(), want) : mp;
			if ('error' in avatar) return { error: 'no clip "' + want + '" in the Explorer or the Motion pack; from: <character> uses another character\'s clip', ...(motion.length ? { motionPack: motion.slice(0, 40) } : {}) };
			src = 'error' in mp ? { lib: 'avatars', clip: avatar.name } : { motion: mp.name };
			fromName = 'error' in mp ? 'the avatar motions' : 'the Motion pack';
		}
	}
	const before = new Set(clipInfo(root.uuid).map((c) => c.name));
	const res = await hr.applyClipTo([root.uuid], src, { play: spec.play !== false, ...(spec.name ? { name: String(spec.name).slice(0, 80) } : {}) });
	if (!res.applied.length) return { error: 'not applied: ' + (res.refused[0]?.why ?? 'the clip is not available yet') };
	const cfgName = /** @type {any} */ (hr.configOf(root.uuid)).clips?.slice(-1)[0]?.name;
	const added = clipInfo(root.uuid).map((c) => c.name).filter((n) => !before.has(n));
	const clip = 'uuid' in src || 'lib' in src ? cfgName : (added[0] ?? clipRefsOf(root).slice(-1)[0]?.name);
	return {
		ok: true,
		uuid: root.uuid,
		object: root.name,
		clip,
		from: fromName,
		playing: spec.play !== false,
		note: 'Retargeted onto ' + label(root) + "'s own skeleton by every peer (the file is not changed); one undo step takes it back everywhere."
	};
}

/**
 * The Locomotion preset (idle / walk / run blended by speed, jump, fall), GAME-READY: a humanoid lacking those clips
 * gets them from the Motion pack, a travelling walk or run tells the blend its own pace and is switched to In place.
 * ONE undo step (one batch; the Animation states window calls this too).
 * @param {string} uuid
 * @returns {Promise<{graph: any, names: string[], added: string[]} | {error: string}>}
 */
export async function locomotionFor(uuid) {
	const root = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!root) return { error: 'no such object' };
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		const start = clipInfo(uuid).map((c) => c.name);
		let names = start;
		/** @type {string | null} */
		let packError = null;
		const { humanoidOf } = await import('../humanoid/humanoidRig.js');
		if (humanoidOf(uuid)?.ok) {
			const { addLocomotionClips } = await import('./motionKit.js');
			names = await addLocomotionClips(uuid, start).catch((/** @type {any} */ err) => {
				packError = String(err?.message ?? err);
				return start;
			});
		}
		const { locomotionPreset } = await import('./animGraph.js');
		const g = locomotionPreset(names);
		if (!g) return { error: label(root) + ' has no clips to build the preset from' + (packError ? ' (Motion pack: ' + packError + ')' : '') };
		const move = g.states.find((/** @type {any} */ s) => s.blend);
		const refs = clipRefsOf(root);
		if (move) {
			const { clipFactsFor } = await import('./clipEdit.js');
			const { updateClipRef } = await import('./clipAssets.js');
			for (const [slot, key] of /** @type {const} */ ([['walk', 'walkSpeed'], ['run', 'runSpeed']])) {
				const ref = refs.find((r) => r.name === move.blend[slot]);
				const f = ref ? await clipFactsFor(ref.hash) : null;
				if (!f || f.travel < 0.1 || !(f.duration > 0)) continue;
				move.blend[key] = Math.round((f.travel / f.duration) * 100) / 100;
				if (ref && ref.mode !== 'inplace') updateClipRef(uuid, ref.name, { mode: 'inplace' });
			}
			if (move.blend.runSpeed <= move.blend.walkSpeed) move.blend.runSpeed = move.blend.walkSpeed * 2;
		}
		await setAnimGraph(uuid, g);
		return { graph: g, names, added: names.filter((n) => !start.includes(n)), ...(packError ? { packError } : {}) };
	} finally {
		if (own) endHistoryBatch('Locomotion preset');
	}
}

/** locomotion: the preset on a character by tool @param {any} spec {object} */
export async function characterLocomotion(spec) {
	const root = rootOf(spec?.object);
	if (!root) return { error: refProblem(spec?.object) };
	if (!hasAnimatedImport(root.uuid)) return { error: label(root) + ' is not a rigged character (no clips to blend)' };
	const out = await locomotionFor(root.uuid);
	if ('error' in out) return out;
	const move = out.graph.states.find((/** @type {any} */ s) => s.blend);
	return {
		ok: true,
		uuid: root.uuid,
		object: root.name,
		states: out.graph.states.map((/** @type {any} */ s) => s.name ?? s.id),
		...(move ? { blend: { idle: move.blend.idle, walk: move.blend.walk, run: move.blend.run, walkSpeed: move.blend.walkSpeed, runSpeed: move.blend.runSpeed } } : {}),
		added: out.added,
		...(/** @type {any} */ (out).packError ? { warning: 'Motion pack: ' + /** @type {any} */ (out).packError } : {}),
		note: 'Driven by how ' + label(root) + ' moves (its speed, jumping, falling) in Play: a character controller or a moving object. Animation ▸ Animation states shows it; one undo step.'
	};
}

/**
 * Skin points of the front and hind toe bones and of the head at rest, in the model's own space: where its paws end and touch
 * the ground, how long its face is, and how its front legs are drawn.
 * @param {any} root @param {any[]} rows @param {Matrix4[]} rest each row's rest matrix in the model's space
 */
function creatureSkin(root, rows, rest) {
	/** @type {Record<string, number[][]>} */
	const out = { F: [], H: [], head: [] };
	/** @type {Record<string, import('./legSkin.js').LegSkin>} */
	const legs = { L: { points: [], weights: [], triangles: [] }, R: { points: [], weights: [], triangles: [] } };
	const at = new Map(rows.map((r, i) => [r.name, i]));
	const p = new Vector3(), v = new Vector3(), sum = new Vector3();
	root.traverse((/** @type {any} */ mesh) => {
		const index = mesh.isSkinnedMesh && mesh.geometry?.attributes?.skinIndex, weight = mesh.geometry?.attributes?.skinWeight, spot = mesh.geometry?.attributes?.position;
		if (!index || !weight || !spot || !mesh.skeleton) return;
		const names = mesh.skeleton.bones.map((/** @type {any} */ b) => b?.name ?? '');
		const pull = mesh.skeleton.bones.map((/** @type {any} */ b, /** @type {number} */ i) => {
			const row = at.get(b?.name);
			return row === undefined ? null : new Matrix4().multiplyMatrices(rest[row], mesh.skeleton.boneInverses[i]).multiply(mesh.bindMatrix);
		});
		const place = (/** @type {number} */ i) => {
			p.fromBufferAttribute(spot, i);
			sum.set(0, 0, 0);
			for (let k = 0; k < 4; k++) {
				const w = weight.getComponent(i, k), m = w > 0 ? pull[index.getComponent(i, k)] : null;
				if (m) sum.addScaledVector(v.copy(p).applyMatrix4(m), w);
			}
			return sum.toArray();
		};
		/** @type {Record<string, number[][]>} how much of a point hangs on each bone of a front leg, and where it went */
		const share = { L: [], R: [] }, went = { L: [], R: [] };
		const bone = names.map((n) => { const m = /^F(Upper|Lower|Foot|Toe)([LR])$/.exec(n); return m && { part: ['Upper', 'Lower', 'Foot', 'Toe'].indexOf(m[1]), side: m[2] }; });
		for (let i = 0; i < spot.count; i++) {
			for (let k = 0; k < 4; k++) {
				const b = bone[index.getComponent(i, k)], w = weight.getComponent(i, k);
				if (b && w > 0) (share[b.side][i] ??= [0, 0, 0, 0])[b.part] += w;
			}
			let best = 0;
			for (let k = 1; k < 4; k++) if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
			const name = names[index.getComponent(i, best)], to = /^(Head|Jaw)$/.test(name) ? 'head' : /^([FH])Toe[LR]$/.exec(name)?.[1];
			if (!to) continue;
			out[to].push(place(i));
		}
		const order = mesh.geometry.index, corners = order ? order.count : spot.count;
		for (let t = 0; t + 2 < corners; t += 3) {
			const three = [0, 1, 2].map((k) => (order ? order.getX(t + k) : t + k));
			const side = three.every((i) => share.L[i]) ? 'L' : three.every((i) => share.R[i]) ? 'R' : '';
			if (side) legs[side].triangles.push(three.map((i) => ((went[side][i] ??= [legs[side].points.push(place(i)) - 1, legs[side].weights.push(share[side][i])])[0])));
		}
	});
	return { ...out, legs };
}

/** the model's own clips (from its file or applied) that go by one of these names and are not covered by a clip file @param {any} root @param {string[]} names */
function ownClips(root, names) {
	const refs = clipRefsOf(root).map((r) => r.name);
	return clipInfo(root.uuid).map((c) => c.name).filter((n) => names.includes(n) && !refs.includes(n));
}

/**
 * The graph for an animal that keeps clips of its own. Its own walk, trot or gallop takes the full step alone: nobody knows
 * when its paws land, so there is no short step beside it and no foot lock. @param {any} graph (changed) @param {string[]} kept
 */
export function keepOwnClips(graph, kept) {
	const b = graph.states[0].blend, moving = ['walk', 'run', 'sprint'].filter((k) => kept.includes(b[k]));
	for (const k of moving) {
		delete b[k + 'Short'];
		delete b[k + 'ShortSpeed'];
		b.strides[k] = 1;
	}
	if (moving.length) delete b.legs;
	return moving.map((k) => b[k]);
}

/**
 * Why `creature` may not write on this model right now, or null. Clips of the same names and Animation states are replaced
 * only when asked: what a clip file says made it is anybody's word, so it is no reason to let go of one.
 * @param {any} root @param {string[]} names the clips to write @param {boolean} reset @param {string} [choice] what to do with the model's own clips: 'replace' or 'keep'
 * @param {boolean} [states] the states are written too
 * @returns {{error: string, own?: string[]} | null} own = the model's own clips somebody has to decide about
 */
function creatureBlocker(root, names, reset, choice, states = true) {
	if (get(lockedObjects).some((/** @type {any} */ l) => l[1] === root.uuid) || busyRefusal(root.uuid)) return { error: 'that object is being edited by another peer' };
	const own = choice ? [] : ownClips(root, names);
	if (own.length) return { error: label(root) + ' has its own clips with these names (' + own.join(', ') + '). Nothing changed. Ask the person which they want: own: "replace" puts the new ones in their place (undo brings theirs back), own: "keep" leaves theirs and adds the rest', own };
	if (reset) return null;
	const same = clipRefsOf(root).map((r) => r.name).filter((n) => names.includes(n));
	if (same.length) return { error: label(root) + ' already plays clips with these names (' + same.join(', ') + '): reset: true puts the new ones in their place' };
	return states && root.userData?.animGraph ? { error: label(root) + ' already has Animation states: reset: true replaces them' } : null;
}

/**
 * An animal's clips made from its own skeleton, nothing written (the Animations window shows them before one is used).
 * @param {any} root @param {string} [animal] without it its body decides
 */
export async function makeCreature(root, animal) {
	const { fitCreature, creatureClipsFor, restMatrices } = await import('./creatureFit.js');
	const rows = restRowsOf(root.uuid);
	const { head, legs, F, H } = creatureSkin(root, rows, restMatrices(rows));
	const fit = fitCreature(rows, { toes: { F, H }, head, legs, animal });
	if ('error' in fit) return { error: String(fit.error) };
	const made = creatureClipsFor(fit, Math.max(Math.abs(root.getWorldScale(new Vector3()).y), 0.001));
	const { AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack } = await import('three');
	const clips = made.clips.map((c) => {
		const tracks = c.tracks.map((t) => {
			const node = rows[t.row].name;
			return t.path === 'rotation' ? new QuaternionKeyframeTrack(node + '.quaternion', t.times, t.values) : new VectorKeyframeTrack(node + (t.path === 'scale' ? '.scale' : '.position'), t.times, t.values);
		});
		return { name: c.name, fps: c.fps, loop: c.loop, clip: new AnimationClip(c.name, c.seconds, tracks) };
	});
	return { animal: fit.animal, clips, graph: made.graph, short: made.short };
}

/**
 * creature: idle, walk, trot, gallop, sit and howl for an animal on four legs, made from its own skeleton, with the
 * Animation states graph that ties them together. ONE undo step. Everything is made before anything is written.
 * @param {any} spec {object, animal?: 'wolf' | 'cat', own?: 'replace' | 'keep', reset?, clip?} without animal its body decides; own = what happens to
 *   clips of the same names the model brought; clip = just that one, by its name, played at once and without the states (the Animations window's Use)
 */
export async function creatureCharacter(spec) {
	if (spec?.animal !== undefined && spec.animal !== 'wolf' && spec.animal !== 'cat') return { error: 'animal: "wolf" (dogs and foxes too) or "cat"; leave it out and its body decides' };
	if (spec?.own !== undefined && spec.own !== 'replace' && spec.own !== 'keep') return { error: 'own: "replace" (the new clips take the place of the model\'s own clips of the same names) or "keep" (its own stay)' };
	const root = rootOf(spec?.object);
	if (!root) return { error: refProblem(spec?.object) };
	if (!hasAnimatedImport(root.uuid)) return { error: label(root) + ' has no skeleton yet. Give it one first: bones with four-leg landmarks (create_bones)' };
	const made = await makeCreature(root, spec.animal);
	if ('error' in made) return { error: label(root) + ' cannot take the four-legged clips: ' + made.error + '. The clips need the bone names the four-leg landmarks of create_bones make' };
	const only = spec.clip === undefined ? null : String(spec.clip);
	const wanted = made.clips.filter((c) => !only || c.name === only);
	if (!wanted.length) return { error: 'clip: one of ' + made.clips.map((c) => c.name).filter((n) => !n.endsWith('Short')).join(', ') };
	const all = wanted.map((c) => c.name), file = embeddedClipsOf(root.uuid);
	// kept: its own clips, also one an earlier call had replaced
	const kept = spec.own === 'keep' ? all.filter((n) => ownClips(root, all).includes(n) || (!file.off && file.names.includes(n))) : [];
	const keptMoves = keepOwnClips(made.graph, kept);
	const clips = wanted.filter((c) => !kept.includes(c.name) && !(c.name.endsWith('Short') && kept.includes(c.name.slice(0, -5))));
	if (!clips.length) return { error: label(root) + ' keeps its own ' + kept.join(', ') + ', so there is nothing to make' };
	const names = clips.map((c) => c.name);
	const before = creatureBlocker(root, all, spec.reset === true, spec.own, !only);
	if (before) return before;
	const replaced = spec.own === 'replace' ? ownClips(root, all) : [];
	const { tpFromThreeClip } = await import('./format.js');
	const rest = restPoseOf(root.uuid);
	const keep = keepHistoryTag(); // the step is this call's, though it lands after the files are written
	/** @type {any[]} */
	const added = [];
	for (const c of clips) {
		const tp = tpFromThreeClip(root, c.clip, { rest, fps: c.fps, loop: c.loop, rootMotion: 'inplace', provenance: { tool: 'creature', source: root.name || 'model', date: new Date().toISOString().slice(0, 10) } });
		const saved = await saveClip(tp, (root.name ? root.name + ' - ' : '') + c.name);
		if (!saved) return { error: 'the clips could not be written to the Explorer. Nothing changed on ' + label(root) };
		added.push({ hash: saved.hash, name: c.name, ...(c.loop ? {} : { loop: false }) });
	}
	if (rootOf(root.uuid) !== root) return { error: label(root) + ' changed while its clips were being made. Try again' };
	const now = creatureBlocker(root, all, spec.reset === true, spec.own, !only); // somebody may have taken the model or given it clips since
	if (now) return now;
	await keep(async () => {
		const mine = !historyBatchOpen();
		if (mine) beginHistoryBatch();
		try {
			setClipRefs(root.uuid, [...clipRefsOf(root).filter((r) => !all.includes(r.name)), ...added]);
			if (!only) await setAnimGraph(root.uuid, made.graph);
		} finally {
			if (mine) endHistoryBatch('Four-legged clips');
		}
	});
	if (only) {
		setAnimationState(root.uuid, { clip: only, playing: true });
		return { ok: true, uuid: root.uuid, object: root.name, animal: made.animal, clip: only, ...(replaced.length ? { replaced } : {}) };
	}
	const move = made.graph.states[0].blend, short = made.short.filter((n) => names.includes(n));
	const warning = [
		...(short.length ? ['The feet do not reach every step in ' + short.join(', ') + ': look at them from the side'] : []),
		...(keptMoves.length ? ['Its own ' + keptMoves.join(', ') + ' plays at the speeds given here, which were not made for it: its paws may slide. own: "replace" with reset: true makes them stand still'] : [])
	].join('. ');
	return {
		ok: true,
		uuid: root.uuid,
		object: root.name,
		animal: made.animal,
		clips: names,
		states: made.graph.states.map((/** @type {any} */ s) => s.name),
		...(kept.length ? { kept } : {}),
		...(replaced.length ? { replaced } : {}),
		speeds: { ...(keptMoves.includes('Walk') ? {} : { slowest: Math.floor(standsBelow(move) * 100 + 1) / 100 }), walk: move.walkSpeed, run: move.runSpeed, sprint: move.sprintSpeed },
		params: { sit: 'yes / no: sit down and stay, or stand up', howl: 'trigger: howl once, standing or sitting' },
		...(warning ? { warning } : {}),
		note: (spec.animal ? '' : 'It moves like a ' + made.animal + ', by its body: animal: "' + (made.animal === 'cat' ? 'wolf' : 'cat') + '" with reset: true if that is wrong. ') + 'It idles now, and walks, trots and gallops by how fast ' + label(root) + ' moves (m/s in speeds; slowest = the slowest clean walk, below it stands). ' + (replaced.length ? 'Undo brings back its own ' + replaced.join(', ') + '. ' : '') + 'Set sit and howl with a Set Animation Parameter node or in Animation states. After resizing the model call this again with reset: true: the speeds follow its size. One undo step.'
	};
}

/** the actions animate_parts takes besides keys on parts @type {Record<string, (spec: any) => Promise<any>>} */
/**
 * 108 clip-keys — clip: a READ. One clip of a model, by name: a clip file on it, one of its own clips, or a clip of
 * keys in the Animation window (what Edit as keys makes) — its length and, per node, the properties keyed and how many
 * keys each has. The person turns a clip into keys (Animation window ▸ Edit as keys); a clip file is never changed.
 * @param {any} spec {object, clip}
 */
export async function characterClipRead(spec) {
	const root = rootOf(spec?.object);
	if (!root) return { error: refProblem(spec?.object) };
	const ap = await import('../animationPreview');
	const own = clipInfo(root.uuid).map((c) => c.name);
	const keyed = ap.clipList(root.uuid).map((c) => c.name);
	const names = [...own, ...keyed.filter((n) => !own.includes(n))];
	if (!names.length) return { error: label(root) + ' has no clips yet' };
	const picked = pickClip(names, spec?.clip);
	if ('error' in picked) return picked;
	const name = picked.name;
	/** @type {Map<string, Record<string, number>>} node -> property -> keys */
	const nodes = new Map();
	const add = (/** @type {string} */ node, /** @type {string} */ prop, /** @type {number} */ n) => {
		const row = nodes.get(node) ?? {};
		row[prop] = Math.max(row[prop] ?? 0, n);
		nodes.set(node, row);
	};
	let duration = 0;
	/** @type {any} */
	let about;
	if (own.includes(name)) {
		const clip = threeClipOf(root.uuid, name);
		if (!clip) return { error: '"' + name + '" is not bound on ' + label(root) + ' yet' };
		const { PropertyBinding } = await import('three');
		for (const t of clip.tracks) {
			const p = PropertyBinding.parseTrackName(t.name);
			add(p.nodeName, p.propertyName === 'quaternion' ? 'rotation' : p.propertyName, t.times.length);
		}
		duration = clip.duration;
		const ref = clipRefsOf(root).find((r) => r.name === name);
		const { itemByHash } = await import('../explorer');
		about = ref ? { kind: 'file', file: itemByHash(ref.hash)?.name ?? null } : { kind: 'own' };
	} else {
		const { parseNodeChannel } = await import('../nodeChannel.js');
		const id = ap.clipIdByName(root.uuid, name);
		const clip = id ? ap.getAnimSet(root.uuid)?.clips[id] : null;
		if (!clip) return { error: 'no clip "' + name + '" on ' + label(root) };
		for (const t of clip.tracks) {
			const nc = parseNodeChannel(t.channel);
			add(nc ? nc.node : root.name || 'the model', nc ? nc.channel : t.channel, t.keys.length);
		}
		duration = clip.duration;
		about = { kind: 'keys', ...(clip.source ? { from: clip.source.name } : {}) };
	}
	const rows = [...nodes].map(([node, props]) => ({ node, ...props }));
	const keys = rows.reduce((n, r) => n + Object.entries(r).reduce((m, [k, v]) => m + (k === 'node' ? 0 : Number(v)), 0), 0);
	return {
		object: root.name,
		uuid: root.uuid,
		clip: name,
		...about,
		duration: Math.round(duration * 1000) / 1000,
		nodes: rows.length,
		keys,
		tracks: rows.slice(0, 60),
		...(rows.length > 60 ? { more: rows.length - 60 } : {}),
		note:
			about.kind === 'keys'
				? 'Keys the person edits one by one in the Animation window; Save as clip file there writes them to a new clip file.'
				: 'A clip file plays as it is. The person opens it as keys in the Animation window (Edit as keys) to move them one by one; the file is never changed.'
	};
}

/** list: a READ. What a figure can do: its own clips, the ones made from its skeleton, packs, other figures, files @param {any} spec {object, clip?} */
export async function characterMoves(spec) {
	const root = rootOf(spec?.object);
	if (!root) return { error: refProblem(spec?.object) };
	return (await import('./movesRun.js')).listForTool(root, String(spec?.clip ?? ''));
}

export const CHARACTER_ACTIONS = { list: characterMoves, pose: poseCharacter, motion: animateCharacter, joints: characterJoints, apply: applyCharacterClip, locomotion: characterLocomotion, clip: characterClipRead, creature: creatureCharacter };
