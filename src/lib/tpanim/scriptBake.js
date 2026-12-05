// 96 R7 (lane mac-96-bake) — BAKE WHAT A SCRIPT POSES TO A `.tpanim` CLIP.
//
// A Script node (96 R2: api.bone / api.ik / ...) poses a rigged model's bones every tick. Baking
// samples those poses for N seconds on the frame as drawn (constraintHub.oncePosed, after the pose stage
// where a bone script runs since the 96 union), and writes them as ONE clip file through the shipped
// writers: tpFromThreeClip -> resample (a fixed fps) -> clipEdit.saveClip -> the model's clip refs
// (one undo step). The file is an ordinary `.tpanim` (TPANIM_FORMAT 1, no new field): it plays, saves,
// splits, joins and downloads like any other clip, and plays the same poses with the script off.
//
// ROOT MOTION is not baked (left to Follow Path, as decided). Only the skeleton's own nodes are
// sampled; the model's own transform (what a Follow Path or the script moves) is not in the clip, so
// the file says `rootMotion: 'inplace'`. A root BONE the script moves (a hip bob) is a bone like any
// other and is in the clip.
//
// Lazy: the edit_clip tool imports it; nothing here is on the boot graph.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { moduleFrameTasks } from '../sdk/registries.js';
import { oncePosed } from '../rig/constraintHub.js';
import { clipRefsOf, setClipRefs, restPoseOf } from '../animatedImports';
import { skeletonNodesOf, sanitizeName, tpFromThreeClip } from './format.js';
import { resample } from './clipOps.js';

/** [min, max, default] */
export const BAKE_SECONDS = Object.freeze([0.25, 30, 4]);
export const BAKE_FPS = Object.freeze([10, 60, 30]);
/** a quaternion component / a metre closer than this is "did not move" */
const EPS = 1e-5;
/** a frame gap longer than this (a hidden tab, a stall) counts as one 60 Hz frame */
const MAX_GAP = 0.5;

/** @param {any} v @param {readonly number[]} range */
const clampTo = (v, range) => {
	const n = Number(v);
	return Number.isFinite(n) ? Math.min(range[1], Math.max(range[0], n)) : range[2];
};

/**
 * PURE: the sampled frames -> one THREE track per channel that needs one.
 * A node's rotation is keyed when it moves or sits away from its rest (a pose held all clip long must
 * play with the script off too); its translation likewise. A node with no rest known is keyed.
 * Quaternions are kept on one hemisphere frame to frame (q and -q are the same turn; a sign flip would
 * make the interpolation take the long way round).
 * @param {{name: string, rest: {p: number[], q: number[]} | null}[]} nodes
 * @param {{t: number, pose: ArrayLike<number>}[]} frames pose = 7 numbers per node: px py pz qx qy qz qw
 * @returns {{tracks: THREE.KeyframeTrack[], keyed: string[], moved: boolean, duration: number}}
 */
export function bakedTracks(nodes, frames) {
	const times = Float32Array.from(frames.map((f) => f.t));
	const duration = times.length ? times[times.length - 1] : 0;
	/** @type {THREE.KeyframeTrack[]} */
	const tracks = [];
	/** @type {string[]} */
	const keyed = [];
	let moved = false;
	nodes.forEach((node, i) => {
		const o = i * 7;
		const q = new Float32Array(frames.length * 4);
		const p = new Float32Array(frames.length * 3);
		let qKey = !node.rest,
			pKey = !node.rest,
			qMoved = false,
			pMoved = false;
		frames.forEach((f, k) => {
			let x = f.pose[o + 3],
				y = f.pose[o + 4],
				z = f.pose[o + 5],
				w = f.pose[o + 6];
			if (k > 0 && x * q[k * 4 - 4] + y * q[k * 4 - 3] + z * q[k * 4 - 2] + w * q[k * 4 - 1] < 0) {
				x = -x;
				y = -y;
				z = -z;
				w = -w;
			}
			q.set([x, y, z, w], k * 4);
			p.set([f.pose[o], f.pose[o + 1], f.pose[o + 2]], k * 3);
			if (k > 0) {
				for (let c = 0; c < 4; c++) if (Math.abs(q[k * 4 + c] - q[c]) > EPS) qMoved = true;
				for (let c = 0; c < 3; c++) if (Math.abs(p[k * 3 + c] - p[c]) > EPS) pMoved = true;
			}
			if (node.rest) {
				// away from rest: either sign of the rest quaternion is the same turn
				const r = node.rest.q;
				const d = Math.abs(x * r[0] + y * r[1] + z * r[2] + w * r[3]);
				if (1 - d > EPS * EPS) qKey = true;
				for (let c = 0; c < 3; c++) if (Math.abs(p[k * 3 + c] - node.rest.p[c]) > EPS) pKey = true;
			}
		});
		if (qMoved || pMoved || (node.rest && (qKey || pKey))) moved = true;
		const name = sanitizeName(node.name);
		if (qKey || qMoved) tracks.push(new THREE.QuaternionKeyframeTrack(name + '.quaternion', times, q));
		if (pKey || pMoved) tracks.push(new THREE.VectorKeyframeTrack(name + '.position', times, p));
		if (qKey || qMoved || pKey || pMoved) keyed.push(node.name);
	});
	return { tracks, keyed, moved, duration };
}

/** uuid -> the bake in flight (one per model) @type {Map<string, Promise<any>>} */
const running = new Map();

/** whether a bake is sampling this model now @param {string} uuid */
export function bakeRunning(uuid) {
	return running.has(uuid);
}

/**
 * Sample the model's skeleton for `seconds`, once per flow tick, on the frame AS DRAWN.
 * 96 union: a Script that poses bones runs in the pose stage (Scene's task: mixer -> script -> gait ->
 * constraints), not in the flow tick, so the bones are read at constraintHub.oncePosed, the end of that
 * stage. The clip's clock is the flow tick's live clock (a module frame task notes it): the pose the stage
 * draws is the one the script computed for that tick's time. A render with no new tick between (same
 * time, same pose) is not sampled twice.
 * @param {any} root @param {any[]} nodes @param {number} seconds
 * @returns {Promise<{frames: {t: number, pose: Float32Array}[], from: number, error?: string}>}
 */
function sample(root, nodes, seconds) {
	return new Promise((resolve) => {
		/** @type {{t: number, pose: Float32Array}[]} */
		const frames = [];
		let tick = NaN, // the latest flow tick's live clock (s)
			last = NaN, // the tick the last sample was taken at
			from = NaN,
			t = 0,
			done = false;
		/** @type {ReturnType<typeof setTimeout> | undefined} */
		let guard;
		/** @type {() => void} */
		let forget = () => {};
		const finish = (/** @type {string} */ error = '') => {
			if (done) return;
			done = true;
			const i = moduleFrameTasks.indexOf(task);
			if (i >= 0) moduleFrameTasks.splice(i, 1);
			forget();
			clearTimeout(guard);
			resolve(error ? { frames, from, error } : { frames, from });
		};
		/** @param {number} time the flow tick's live clock (s) */
		function task(time) {
			tick = time;
		}
		function posed() {
			if (done) return;
			if (!root.parent) return finish('the model was removed while baking');
			if (Number.isFinite(tick) && tick !== last) {
				if (!Number.isFinite(from)) from = tick;
				else {
					const dt = tick - last;
					t += dt > 0 && dt < MAX_GAP ? dt : 1 / 60;
				}
				last = tick;
				const pose = new Float32Array(nodes.length * 7);
				nodes.forEach((n, i) => {
					pose.set([n.position.x, n.position.y, n.position.z, n.quaternion.x, n.quaternion.y, n.quaternion.z, n.quaternion.w], i * 7);
				});
				frames.push({ t, pose });
				if (t >= seconds) return finish();
			}
			forget = oncePosed(posed);
		}
		moduleFrameTasks.push(task);
		forget = oncePosed(posed);
		// frames stop in a hidden tab: give up instead of waiting for ever
		guard = setTimeout(() => finish('the scene stopped ticking (is the tab hidden?)'), seconds * 1000 + 10000);
	});
}

/**
 * BAKE: sample what drives the model's bones (its Script nodes) for `seconds`, write a `.tpanim` and add
 * it to the model's clips (one undo step). It does not start playing: the script still runs (bypass it,
 * then play the clip).
 * @param {string} uuid the model
 * @param {{seconds?: number, fps?: number, name?: string, loop?: boolean}} [opts]
 * @returns {Promise<{error: string} | {object: string, clip: string, file: string, hash: string, seconds: number, fps: number, frames: number, samples: number, from: number, bones: number, keyed: string[], rootMotion: 'inplace'}>}
 */
export async function bakeScriptClip(uuid, opts = {}) {
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!root) return { error: 'no object ' + uuid };
	const nodes = skeletonNodesOf(root);
	if (!nodes.length) return { error: '"' + (root.name || 'this object') + '" has no bones (give it a skeleton first: edit_shape {action: "bones"})' };
	const odd = nodes.filter((n) => sanitizeName(n.name) !== n.name || !n.name);
	if (odd.length) return { error: 'bones whose names a clip cannot address: ' + odd.slice(0, 5).map((n) => JSON.stringify(n.name)).join(', ') };
	if (running.has(uuid)) return { error: '"' + (root.name || 'this object') + '" is being baked already' };
	const seconds = clampTo(opts.seconds, BAKE_SECONDS);
	const fps = Math.round(clampTo(opts.fps, BAKE_FPS));
	const job = (async () => {
		const got = await sample(root, nodes, seconds);
		if (got.error) return { error: got.error };
		if (got.frames.length < 2) return { error: 'too few frames to bake' };
		const restOf = restPoseOf(uuid);
		const rows = nodes.map((n) => {
			const r = restOf(n);
			return { name: n.name, rest: r ? { p: r.p, q: r.q } : null };
		});
		const baked = bakedTracks(rows, got.frames);
		if (!baked.moved) return { error: 'no bone moved in ' + seconds + ' s: is a Script posing "' + (root.name || 'it') + '" (and not bypassed)?' };
		const refs = clipRefsOf(root);
		const base = String(opts.name ?? '').trim().replace(/\.tpanim$/i, '') || 'Baked';
		let clipName = base;
		for (let i = 2; refs.some((r) => r.name === clipName); i++) clipName = base + ' ' + i;
		// a whole number of frames (trim / split / join work in frames); the samples run to at least this
		const clip = new THREE.AnimationClip(clipName, Math.round(seconds * fps) / fps, baked.tracks);
		const tp = resample(
			tpFromThreeClip(root, clip, {
				fps,
				loop: !!opts.loop,
				rootMotion: 'inplace',
				name: clipName,
				rest: (o) => restOf(o),
				provenance: /** @type {any} */ ({ tool: 'script bake', source: root.name || 'model', date: new Date().toISOString().slice(0, 10) })
			})
		);
		if (!root.parent) return { error: 'the model was removed while baking' };
		const { saveClip } = await import('./clipEdit.js');
		const saved = await saveClip(tp, (root.name ? root.name + ' - ' : '') + clipName);
		if (!saved) return { error: 'the clip could not be written to the Explorer' };
		setClipRefs(uuid, [...clipRefsOf(root).filter((r) => r.name !== clipName), { hash: saved.hash, name: clipName, ...(opts.loop ? { loop: true } : {}) }]);
		return {
			object: uuid,
			clip: clipName,
			file: saved.name,
			hash: saved.hash,
			seconds: Math.round(tp.duration * 1000) / 1000,
			fps,
			frames: tp.frames,
			samples: got.frames.length,
			from: got.from, // the flow tick's live clock at the clip's 0 (a suite lines its own samples up on it)
			bones: nodes.length,
			keyed: baked.keyed,
			rootMotion: /** @type {'inplace'} */ ('inplace')
		};
	})();
	running.set(uuid, job);
	try {
		return await job;
	} finally {
		running.delete(uuid);
	}
}
