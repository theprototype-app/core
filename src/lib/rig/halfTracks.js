// HELPER BONES IN A FILE FOR OTHER APPS: only this app turns a helper by itself (halfLive.js), so a clip that leaves with
// the model gets keys for the helpers too. Read back here they do no harm: the live pose goes over them.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { followsOf, halfTurn, plumpOfNode, swell } from './halfMark.js';

/** @typedef {{name: string, of: string, plump?: number}} Helper */

/** the helpers inside these objects @param {any[]} roots @returns {Helper[]} */
export function helpersIn(roots) {
	/** @type {Helper[]} */
	const out = [];
	for (const root of roots) root?.traverse?.((/** @type {any} */ o) => followsOf(o) && out.push({ name: o.name, of: followsOf(o), plump: plumpOfNode(o) }));
	return out;
}

/** the helpers of a file @param {any} json */
export const helpersOfJson = (json) =>
	(json.nodes ?? []).flatMap((/** @type {any} */ n) => {
		const node = { userData: n.extras },
			of = followsOf(node);
		return of ? [{ name: String(n.name), of, plump: plumpOfNode(node) }] : [];
	});

/** the clip with keys for the helpers its bones have; the same clip when there are none @param {any} clip @param {Helper[]} helpers */
export function withHalfTracks(clip, helpers) {
	const have = new Set(clip.tracks.map((/** @type {any} */ t) => t.name));
	/** @type {any[]} */
	const more = [];
	for (const { name, of, plump = 0 } of helpers) {
		for (const [path, size] of /** @type {[string, number][]} */ ([['quaternion', 4], ['position', 3]])) {
			const from = clip.tracks.find((/** @type {any} */ t) => t.name === of + '.' + path);
			if (!from || have.has(name + '.' + path)) continue;
			const n = from.times.length,
				cubic = from.values.length === n * size * 3; // [in, value, out] a key
			const values = new Float32Array(n * size),
				sizes = path === 'quaternion' && plump && !have.has(name + '.scale') && !have.has(of + '.scale') ? new Float32Array(n * 3) : null;
			for (let i = 0; i < n; i++) {
				const at = cubic ? (i * 3 + 1) * size : i * size,
					v = from.values.slice(at, at + size);
				values.set(path === 'quaternion' ? halfTurn(v) : v, i * size);
				sizes?.fill(swell(v, plump), i * 3, i * 3 + 3);
			}
			const step = !cubic && from.getInterpolation() === THREE.InterpolateDiscrete ? THREE.InterpolateDiscrete : THREE.InterpolateLinear;
			more.push(new (path === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack)(name + '.' + path, from.times.slice(), values, step));
			if (sizes) more.push(new THREE.VectorKeyframeTrack(name + '.scale', from.times.slice(), sizes, step));
		}
	}
	if (!more.length) return clip;
	const out = new THREE.AnimationClip(clip.name, clip.duration, [...clip.tracks, ...more], clip.blendMode);
	out.userData = clip.userData;
	return out;
}
