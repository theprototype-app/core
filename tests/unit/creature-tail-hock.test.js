// The sit of a four-legged animal: a bushy tail lies on the ground, not in it, and the hock never opens past straight.
import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { fitCreature } from '../../src/lib/tpanim/creatureFit.js';
import { creatureClips } from '../../src/lib/tpanim/creatureClips.js';
import { ANIMALS } from './helpers/creatureWalker.js';

/** a ring of skin round every tail joint @param {any} M @param {number} r */
const ring = (M, r) => M.tail.flatMap((/** @type {string} */ n) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => { const p = M.J[n].p; return [p.x, p.y + r * Math.cos((k * Math.PI) / 4), p.z + r * Math.sin((k * Math.PI) / 4)]; }));
const fitOf = (/** @type {'wolf' | 'cat' | 'horse'} */ name, /** @type {any} */ more = {}) => { const a = ANIMALS[name], fit = /** @type {any} */ (fitCreature(a.rows, { toes: a.toes, animal: name, ...more })); expect(fit.error).toBeUndefined(); return fit; };

/** every joint in the maker's frame, picture by picture @param {any} M @param {string} name @param {(at: (n: string) => Vector3, turn: (n: string) => any) => void} see */
function watch(M, name, see) {
	const c = creatureClips(M).find((/** @type {any} */ k) => k.name === name);
	if (!c) throw new Error(name);
	for (let i = 0; i < c.times.length; i++) {
		const D = /** @type {Record<string, any>} */ ({}), P = /** @type {Record<string, any>} */ ({});
		for (const j of M.order) {
			const J = M.J[j], par = J.parent, q = J.q.clone(), p = J.p.clone();
			if (c.rot[j]) q.fromArray(c.rot[j], i * 4); else if (par) q.premultiply(M.J[par].q.clone().invert());
			if (par) p.sub(M.J[par].p).applyQuaternion(M.J[par].q.clone().invert());
			if (c.pos[j]) p.fromArray(c.pos[j], i * 3);
			D[j] = par ? D[par].clone().multiply(q) : q;
			P[j] = par ? p.applyQuaternion(D[par]).add(P[par]) : p;
		}
		see((n) => P[n], (n) => D[n]);
	}
}

describe('sitting', () => {
	it('a thick tail lies as high as it is thick', () => {
		const thin = fitOf('wolf').M, r = 0.2 * thin.H, back = fitOf('wolf').back;
		const skin = ring(thin, r).map((/** @type {number[]} */ p) => new Vector3().fromArray(p).applyMatrix4(back).toArray());
		const M = fitOf('wolf', { tail: skin }).M, last = M.tail[M.tail.length - 1];
		expect(M.tailThick[1]).toBeCloseTo(r, 1);
		let low = Infinity, before = Infinity;
		watch(M, 'Sit', (at) => (low = Math.min(low, at(last).y)));
		watch(thin, 'Sit', (at) => (before = Math.min(before, at(last).y)));
		expect(low).toBeGreaterThan(r);
		expect(before).toBeLessThan(r);
	});
	it.each(/** @type {const} */ (['wolf', 'cat']))('%s: the hock never opens past straight', (name) => {
		const M = fitOf(name).M;
		for (const clip of ['SitDown', 'StandUp']) for (const s of ['L', 'R']) watch(M, clip, (at) => {
			const f = at('HFoot' + s), up = at('HLower' + s).clone().sub(f), toe = at('HToe' + s).clone().sub(f);
			expect(up.angleTo(toe) * (180 / Math.PI), clip).toBeLessThan(156);
			expect(up.x * toe.y - up.y * toe.x, clip + ' bends the right way').toBeLessThan(0);
		});
	});
	it.each(/** @type {const} */ (['wolf', 'cat', 'horse']))('%s: no tail bone jumps, in any clip', (name) => {
		const M = fitOf(name).M;
		for (const c of creatureClips(M)) {
			/** @type {any[] | null} */
			let was = null;
			const most = 30 * (c.times[1] / (1 / 30)); // degrees in a picture of 30 a second
			watch(M, c.name, (_, turn) => {
				const now = M.tail.map((/** @type {string} */ n) => turn(n).clone());
				if (was) for (let i = 0; i < now.length; i++) expect(now[i].angleTo(was[i]) * (180 / Math.PI), c.name + ' ' + M.tail[i]).toBeLessThan(most);
				was = now;
			});
		}
	});
});
