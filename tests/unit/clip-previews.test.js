// 206 A2: the small pictures of the Motion pack read back as clips, and the ordinary fitting takes them.
import { describe, expect, it } from 'vitest';
import { previewClip } from '../../src/lib/tpanim/clipPreviews.js';
import { tpToThreeClip } from '../../src/lib/tpanim/format.js';
import { retargetClip, tpSnapshot } from '../../src/lib/humanoid/retarget.js';

/** the turns of one bone as the pack's tool writes them: x of every key, then y, z, w, each the step from the key before @param {number[][]} quats */
const written = (quats) => {
	const out = new Int8Array(quats.length * 4);
	for (let d = 0; d < 4; d++) quats.reduce((was, q, k) => { const n = Math.round(q[d] * 127); out[d * quats.length + k] = n - was; return n; }, 0);
	return out;
};
const about = (/** @type {number} */ a) => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
const swing = [about(0), about(1), about(-1), about(0)];
const spin = [[0, 1, 0, 0], [0, -1, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1]]; // steps of 254: more than a byte holds
const BONES = ['hips', 'spine', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const UP = [-1, 0, 1, 1, 3, 4, 1, 6, 7, 0, 9, 10, 0, 12, 13];
const AT = [[0, 1, 0], [0, 0.2, 0], [0, 0.4, 0], [0.2, 0.3, 0], [0.3, 0, 0], [0.3, 0, 0], [-0.2, 0.3, 0], [-0.3, 0, 0], [-0.3, 0, 0], [0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0], [-0.1, 0, 0], [0, -0.45, 0], [0, -0.45, 0]];
const file = () => ({
	format: 1, fps: 15,
	rigs: [{ nodes: BONES.map((n, i) => [n, UP[i], AT[i], [0, 0, 0, 1], [1, 1, 1]]), humanoid: Object.fromEntries(BONES.map((n, i) => [n, i])) }],
	clips: { Wave: { rig: 0, seconds: 0.2, keys: 4, turns: [3, 9], turn: Buffer.concat([written(swing), written(spin)].map((a) => Buffer.from(a.buffer))).toString('base64'), move: 0, at: [0, 1000, 0, 0, 900, 0, 0, 1000, 0, 0, 1000, 250] } }
});

describe('the small pictures of the Motion pack', () => {
	it('reads the turns and the way of a clip back', () => {
		const tp = /** @type {any} */ (previewClip(file(), 'Wave'));
		expect(tp).toMatchObject({ name: 'Wave', duration: 0.2, fps: 15, frames: 3 });
		expect([...tp.tracks[0].times].map((t) => +t.toFixed(4))).toEqual([0, 0.0667, 0.1333, 0.2]);
		for (const [i, want] of [swing, spin].entries()) want.flat().forEach((x, k) => expect(tp.tracks[i].values[k], i + ' ' + k).toBeCloseTo(x, 1));
		expect(tp.tracks.map((/** @type {any} */ t) => [t.node, t.path])).toEqual([[3, 'rotation'], [9, 'rotation'], [0, 'translation']]);
		expect([...tp.tracks[2].values].slice(-3)).toEqual([0, 1, 0.25]);
	});

	it('is fitted to a figure like a whole clip', () => {
		const tp = /** @type {any} */ (previewClip(file(), 'Wave')), rig = tpSnapshot(tp);
		const clip = /** @type {any} */ (retargetClip(tpToThreeClip(tp), rig, rig, { fps: 15, name: 'Wave' }));
		expect(clip.duration).toBeCloseTo(0.2, 3);
		expect(clip.tracks.some((/** @type {any} */ t) => t.name === 'leftUpperArm.quaternion')).toBe(true);
	});

	it('says no to a clip it does not have, a newer form and cut-off data', () => {
		const f = file();
		expect(previewClip(f, 'Other')).toBeNull();
		expect(previewClip(f, 'constructor')).toBeNull();
		expect(previewClip({ ...f, format: 2 }, 'Wave')).toBeNull();
		expect(previewClip(null, 'Wave')).toBeNull();
		f.clips.Wave.turn = f.clips.Wave.turn.slice(0, 16);
		expect(previewClip(f, 'Wave')).toBeNull();
	});
});
