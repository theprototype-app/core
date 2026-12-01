// 108 clip-keys — A CLIP FILE BECOMES KEYS (pure but for three's math). The reverse of clipEdit's
// partsKeysToClip: the THREE.AnimationClip a model PLAYS for a clip (its mixer's own binding — a
// humanoid clip already retargeted onto this rig, a skeleton clip already fitted, In place already
// stripped) is sampled per node and written as authored NODE CHANNELS (`@<node>/rot.x` …, see
// nodeChannel.js) for the model's root: one Animation window clip the person edits key by key.
//
// DENSE BAKED TRACKS ARE REDUCED: every channel is sampled on its own key times plus a 30 fps grid,
// then thinned by Ramer-Douglas-Peucker on the LINEAR segments the authored keys play (a key with no
// `ease` is linear), so every sample stays within the tolerance of the original: ROT_TOL_DEG per
// rotation axis, POS_TOL metres (world scale) for a position, SCALE_TOL for a scale factor. The
// answer measures what came out (keys, samples, the largest rotation error at any sample).
//
// ROTATION is an Euler per node in the node's own rotation order (what the Animation window edits
// in degrees), made CONTINUOUS: each sample picks, of the two Euler triples that name the same
// rotation and every 2-pi wrap of them, the one nearest the previous sample — or a wrist that turns
// past 180 degrees would spin the long way round between two keys.
//
// A node group that never leaves its rest (within the tolerance) writes NO channel: a humanoid
// retarget animates every mapped bone, and a wave should open as the arm's keys, not 160 flat rows.

import * as THREE from 'three';
import { nodeChannel } from '../nodeChannel.js';

export const ROT_TOL_DEG = 0.5;
export const POS_TOL = 0.001;
export const SCALE_TOL = 0.001;
/** the sampling grid between a track's own keys */
export const SAMPLE_FPS = 30;
/** samples per channel, at most (a 2-minute take at 30 fps) */
export const MAX_SAMPLES = 3601;

const PROPS = /** @type {Record<string, 'pos'|'rot'|'scale'>} */ ({ position: 'pos', quaternion: 'rot', scale: 'scale' });
const AXES = ['x', 'y', 'z'];
const TWO_PI = Math.PI * 2;

/**
 * Indices of the samples to keep so that linear interpolation between them stays within `tol` of
 * every sample (Ramer-Douglas-Peucker, iterative). A series that never leaves `tol` of its first
 * value keeps only that one (one key holds a value for the whole clip).
 * @param {ArrayLike<number>} times @param {ArrayLike<number>} values @param {number} tol
 * @returns {number[]}
 */
export function reduceIndices(times, values, tol) {
	const n = values.length;
	if (n <= 1) return n ? [0] : [];
	let flat = true;
	for (let i = 1; i < n && flat; i++) if (Math.abs(values[i] - values[0]) > tol) flat = false;
	if (flat) return [0];
	const keep = new Uint8Array(n);
	keep[0] = 1;
	keep[n - 1] = 1;
	/** @type {[number, number][]} */
	const stack = [[0, n - 1]];
	while (stack.length) {
		const [a, b] = /** @type {[number, number]} */ (stack.pop());
		const ta = times[a];
		const span = times[b] - ta;
		let worst = -1;
		let at = -1;
		for (let i = a + 1; i < b; i++) {
			const k = span > 1e-9 ? (times[i] - ta) / span : 0;
			const d = Math.abs(values[i] - (values[a] + (values[b] - values[a]) * k));
			if (d > worst) {
				worst = d;
				at = i;
			}
		}
		if (at >= 0 && worst > tol) {
			keep[at] = 1;
			stack.push([a, at], [at, b]);
		}
	}
	/** @type {number[]} */
	const out = [];
	for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
	return out;
}

/** @param {number} v @param {number} near */
function unwrap(v, near) {
	return v + TWO_PI * Math.round((near - v) / TWO_PI);
}

/**
 * Continuous Euler components for a run of quaternions (xyzw, flat).
 * @param {ArrayLike<number>} quats @param {string} [order] @returns {[number[], number[], number[]]}
 */
export function continuousEulers(quats, order = 'XYZ') {
	const n = Math.floor(quats.length / 4);
	/** @type {[number[], number[], number[]]} */
	const out = [[], [], []];
	const q = new THREE.Quaternion();
	const e = new THREE.Euler(0, 0, 0, /** @type {any} */ (order));
	/** @type {number[] | null} */
	let prev = null;
	for (let i = 0; i < n; i++) {
		q.set(quats[i * 4], quats[i * 4 + 1], quats[i * 4 + 2], quats[i * 4 + 3]).normalize();
		e.setFromQuaternion(q, /** @type {any} */ (order));
		// the other triple naming the same rotation, for any Tait-Bryan order: (a + pi, pi - b, c + pi)
		const cands = [
			[e.x, e.y, e.z],
			[e.x + Math.PI, Math.PI - e.y, e.z + Math.PI]
		];
		let pick = cands[0];
		if (prev) {
			const p = /** @type {number[]} */ (prev);
			let best = Infinity;
			for (const c of cands) {
				const u = c.map((v, k) => unwrap(v, p[k]));
				const d = Math.abs(u[0] - p[0]) + Math.abs(u[1] - p[1]) + Math.abs(u[2] - p[2]);
				if (d < best) {
					best = d;
					pick = u;
				}
			}
		}
		out[0].push(pick[0]);
		out[1].push(pick[1]);
		out[2].push(pick[2]);
		prev = pick;
	}
	return out;
}

/** the sample times for one track: its own keys and a `fps` grid over the clip, sorted, deduped
 * @param {ArrayLike<number>} own @param {number} duration @param {number} [fps] */
export function sampleTimes(own, duration, fps = SAMPLE_FPS) {
	const all = [];
	for (let i = 0; i < own.length; i++) if (own[i] >= 0 && own[i] <= duration + 1e-6) all.push(Math.min(own[i], duration));
	const n = Math.max(1, Math.round(duration * fps));
	for (let i = 0; i <= n; i++) all.push(Math.min(duration, i / fps));
	all.sort((a, b) => a - b);
	/** @type {number[]} */
	const out = [];
	for (const t of all) if (!out.length || t - out[out.length - 1] > 1e-5) out.push(t);
	if (out.length <= MAX_SAMPLES) return out;
	// too long: an even grid of MAX_SAMPLES (the take's own keys past it are what the grid samples)
	const step = duration / (MAX_SAMPLES - 1);
	return Array.from({ length: MAX_SAMPLES }, (_, i) => Math.min(duration, i * step));
}

const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;
const r4 = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4;

/** linear value between kept samples at sample `i` @param {number[]} times @param {number[]} values @param {number[]} kept @param {number} i @param {number[]} cursor */
function between(times, values, kept, i, cursor) {
	while (cursor[0] < kept.length - 1 && kept[cursor[0] + 1] <= i) cursor[0]++;
	const a = kept[cursor[0]];
	const b = kept[Math.min(cursor[0] + 1, kept.length - 1)];
	if (a === b || i <= a) return values[a];
	const k = (times[i] - times[a]) / (times[b] - times[a] || 1);
	return values[a] + (values[b] - values[a]) * k;
}

/**
 * @typedef {{p?: number[], q?: number[], s?: number[]}} Rest a node's rest TRS (absent = the node as it stands)
 * @typedef {{channel: string, keys: {t: number, v: number}[]}} KeyTrack
 * @typedef {{nodes: number, tracks: number, keys: number, samples: number, atRest: number, skipped: string[], maxRotErrDeg: number, maxPosErr: number, rotTolDeg: number, posTol: number}} KeyStats
 */

/**
 * A bound clip -> authored node channels for its root.
 * @param {any} clip a THREE.AnimationClip bound to `root` (track names resolve under it)
 * @param {any} root the model
 * @param {{rest?: (node: any) => Rest | null, fps?: number}} [opts]
 * @returns {{tracks: KeyTrack[], duration: number, stats: KeyStats}}
 */
export function clipToKeyTracks(clip, root, opts = {}) {
	const duration = Math.max(clip?.duration ?? 0, 1 / SAMPLE_FPS);
	const rotTol = (ROT_TOL_DEG * Math.PI) / 180;
	/** @type {KeyTrack[]} */
	const tracks = [];
	/** @type {KeyStats} */
	const stats = { nodes: 0, tracks: 0, keys: 0, samples: 0, atRest: 0, skipped: [], maxRotErrDeg: 0, maxPosErr: 0, rotTolDeg: ROT_TOL_DEG, posTol: POS_TOL };
	/** @type {Set<any>} */
	const moved = new Set();
	/** @type {Set<any>} */
	const seen = new Set();
	const ws = new THREE.Vector3();
	const qa = new THREE.Quaternion();
	const qb = new THREE.Quaternion();
	for (const track of clip?.tracks ?? []) {
		const parsed = THREE.PropertyBinding.parseTrackName(track.name);
		const prop = PROPS[parsed.propertyName];
		if (!prop || parsed.propertyIndex) {
			stats.skipped.push(track.name + ' (not a position, rotation or scale)');
			continue;
		}
		const node = /** @type {any} */ (THREE.PropertyBinding.findNode(root, parsed.nodeName));
		if (!node || node === root) {
			stats.skipped.push(track.name + (node === root ? ' (the model itself: its own movement stays where it is)' : ' (no such node)'));
			continue;
		}
		// a node found only by its uuid (an unnamed node) has another uuid on every other peer
		if (!node.name || node.name !== parsed.nodeName) {
			stats.skipped.push(track.name + ' (an unnamed node: other peers could not find it)');
			continue;
		}
		seen.add(node);
		const times = sampleTimes(track.times, duration, opts.fps);
		const interp = track.createInterpolant();
		const size = prop === 'rot' ? 4 : 3;
		const flat = new Float64Array(times.length * size);
		times.forEach((t, i) => {
			const v = interp.evaluate(t);
			for (let k = 0; k < size; k++) flat[i * size + k] = v[k];
		});
		const rest = opts.rest?.(node) ?? null;
		node.parent ? node.parent.getWorldScale(ws) : ws.set(1, 1, 1);
		const unit = Math.max(Math.abs(ws.x), 1e-9);
		let tol;
		/** @type {number[][]} */
		let comps;
		if (prop === 'rot') {
			const rq = rest?.q ?? node.quaternion.toArray();
			qb.fromArray(rq);
			let still = true;
			for (let i = 0; i < times.length && still; i++) if (qa.fromArray(/** @type {any} */ (flat), i * 4).normalize().angleTo(qb) > rotTol) still = false;
			if (still) continue;
			comps = continuousEulers(flat, node.rotation.order);
			tol = rotTol;
		} else {
			const rv = prop === 'pos' ? (rest?.p ?? node.position.toArray()) : (rest?.s ?? node.scale.toArray());
			tol = prop === 'pos' ? POS_TOL / unit : SCALE_TOL;
			let still = true;
			for (let i = 0; i < times.length && still; i++) for (let k = 0; k < 3; k++) if (Math.abs(flat[i * 3 + k] - rv[k]) > tol) still = false;
			if (still) continue;
			comps = [0, 1, 2].map((k) => Array.from({ length: times.length }, (_, i) => flat[i * 3 + k]));
		}
		/** @type {number[][]} */
		const kept = comps.map((values) => reduceIndices(times, values, tol));
		comps.forEach((values, k) => {
			const keys = kept[k].map((i) => ({ t: r4(times[i]), v: r6(values[i]) }));
			tracks.push({ channel: nodeChannel(node.name, prop + '.' + AXES[k]), keys });
			stats.keys += keys.length;
			stats.samples += times.length;
			stats.tracks++;
		});
		moved.add(node);
		// measure: the rotation (or position) rebuilt from the kept keys at every sample
		const cursors = [[0], [0], [0]];
		const e = new THREE.Euler(0, 0, 0, node.rotation.order);
		for (let i = 0; i < times.length; i++) {
			const v = [0, 1, 2].map((k) => between(times, comps[k], kept[k], i, cursors[k]));
			if (prop === 'rot') {
				qa.setFromEuler(e.set(v[0], v[1], v[2], node.rotation.order));
				qb.fromArray(/** @type {any} */ (flat), i * 4).normalize();
				stats.maxRotErrDeg = Math.max(stats.maxRotErrDeg, (qa.angleTo(qb) * 180) / Math.PI);
			} else if (prop === 'pos') {
				const d = Math.hypot(v[0] - flat[i * 3], v[1] - flat[i * 3 + 1], v[2] - flat[i * 3 + 2]) * unit;
				stats.maxPosErr = Math.max(stats.maxPosErr, d);
			}
		}
	}
	stats.nodes = moved.size;
	stats.atRest = [...seen].filter((n) => !moved.has(n)).length;
	return { tracks, duration, stats };
}

/** the line a person reads after Edit as keys @param {KeyStats} s @param {string} [noun] joint (a rig) or part */
export function keysSummary(s, noun = 'joint') {
	const n = (/** @type {number} */ v, /** @type {string} */ w) => v + ' ' + w + (v === 1 ? '' : 's');
	return (
		n(s.keys, 'key') +
		' on ' +
		n(s.nodes, noun) +
		' (from ' +
		n(s.samples, 'sample') +
		', within ' +
		s.rotTolDeg +
		' degrees and ' +
		s.posTol * 1000 +
		' mm per axis' +
		(s.atRest ? '; ' + n(s.atRest, noun) + ' that never move' + (s.atRest === 1 ? 's' : '') + ' left out' : '') +
		')'
	);
}
