// 206 A2: SMALL MOVING PICTURES of the Motion pack. The pack's 87 clips are 6 MB; `motion-kit/previews.json` (packs repo,
// tools/motion-kit/previews.mjs) holds all of them in about 100 KB, without fingers. One is read here as
// an ordinary clip, so it is fitted to a figure by the same code as the whole one. For pictures only: what is put on a
// figure is always the whole clip.
// Pure (the unit suite runs it in Node).

/** @typedef {import('./format.js').TpClip} TpClip */

/** @param {string} text base64 @returns {Int8Array} */
function steps(text) {
	const raw = atob(text), out = new Int8Array(raw.length);
	for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
	return out;
}

/**
 * One clip of the file as a clip.
 * @param {any} file previews.json @param {string} name @returns {TpClip | null} null = the file does not have it, or not in a form this version reads
 */
export function previewClip(file, name) {
	const c = file?.format === 1 && Object.hasOwn(file.clips ?? {}, name) ? file.clips[name] : null;
	const rig = c && file.rigs?.[c.rig];
	if (!rig || !(c.keys > 1) || !(c.seconds > 0)) return null;
	const nodes = rig.nodes.map((/** @type {any[]} */ [n, parent, t, r, s]) => ({ name: n, parent, t, r, s }));
	const times = Float32Array.from({ length: c.keys }, (_, k) => (k / (c.keys - 1)) * c.seconds);
	const turn = steps(c.turn);
	if (turn.length !== c.turns.length * c.keys * 4 || (c.at && c.at.length !== c.keys * 3)) return null;
	/** @type {import('./format.js').TpTrack[]} */
	const tracks = c.turns.map((/** @type {number} */ node, /** @type {number} */ b) => {
		const values = new Float32Array(c.keys * 4);
		for (let d = 0; d < 4; d++) {
			// each value is the step from the key before; a step past a byte's end comes round again
			for (let k = 0, sum = 0; k < c.keys; k++) {
				sum = ((sum + turn[(b * 4 + d) * c.keys + k]) << 24) >> 24;
				values[k * 4 + d] = sum / 127;
			}
		}
		for (let k = 0; k < c.keys; k++) {
			const l = Math.hypot(values[k * 4], values[k * 4 + 1], values[k * 4 + 2], values[k * 4 + 3]) || 1;
			for (let d = 0; d < 4; d++) values[k * 4 + d] /= l;
		}
		return { node, path: 'rotation', times, values, interp: 'LINEAR' };
	});
	if (c.at) tracks.push({ node: c.move, path: 'translation', times, values: Float32Array.from(c.at, (/** @type {number} */ n) => n / 1000), interp: 'LINEAR' });
	return { name, duration: c.seconds, fps: file.fps, frames: c.keys - 1, loop: true, rootMotion: 'moving', nodes, tracks, humanoid: rig.humanoid, sig: '', provenance: null, tpExtras: false };
}
