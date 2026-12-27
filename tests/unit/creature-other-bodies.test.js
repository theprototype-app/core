// 206 A2: the four-legged clips on a body they were not drawn for. A paw that steps is carried, one that stands stays.
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { animal, walk, LEGS } from './helpers/creatureWalker.js';

/** every paw of one clip, 60 pictures a second: [along the body, over the ground], in shares of the leg @param {any} A @param {string} name */
function paws(A, name) {
	const act = A.actions[name].play(), v = new Vector3(), out = /** @type {Record<string, number[][]>} */ ({ FL: [], FR: [], HL: [], HR: [] });
	for (let t = 0; t < A.durations[name]; t += 1 / 60) {
		act.time = t;
		A.mixer.update(0);
		A.root.updateMatrixWorld(true);
		for (const l of LEGS) (A.by[A.tips[l].bone].localToWorld(v.copy(A.tips[l].at)), out[l].push([v.x / A.H, (v.y - A.tips[l].rest) / A.H]));
	}
	act.stop();
	return out;
}

describe.each(['wolf', 'cat', 'horse'])('the clips of a %s', (name) => {
	it.each(['SitDown', 'StandUp'])('%s: no paw is dragged over the ground', (clip) => {
		for (const [leg, at] of Object.entries(paws(animal(name), clip))) {
			let drag = 0, from = at[0][0];
			for (const [x, y] of at) {
				if (y > 0.006) from = NaN;
				else if (Number.isNaN(from)) from = x;
				else drag = Math.max(drag, Math.abs(x - from));
			}
			expect(drag, leg + ' slides, share of the leg').toBeLessThan(0.02);
			expect(Math.min(...at.map(([, y]) => y)), leg + ' in the ground').toBeGreaterThan(-0.012);
		}
	});

	it('at walk, trot and gallop a standing paw drifts under 2 % of the leg', () => {
		for (const k of ['walkSpeed', 'runSpeed', 'sprintSpeed']) {
			const A = animal(name), s = A.blend[k], seen = walk(A, () => s, 5, { fps: 60 }).slice(120);
			for (const l of LEGS) {
				let from = NaN, drift = 0, stands = 0;
				for (const { paw } of seen) {
					const [x, y] = paw[l];
					if (y > A.H * 0.006) from = NaN;
					else if (Number.isNaN(from)) (from = x), stands++;
					else drift = Math.max(drift, Math.abs(x - from) / A.H);
				}
				expect(stands, k + ' ' + l + ' does stand').toBeGreaterThan(2);
				expect(drift, k + ' ' + l).toBeLessThan(0.02);
			}
		}
	});
});
