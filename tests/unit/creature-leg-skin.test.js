// 204: a landing front leg is DRAWN straight, whatever way its bones lie in it: the wrist is measured on the model's own skin.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fitCreature, creatureClipsFor, restMatrices } from '../../src/lib/tpanim/creatureFit.js';
import { drawnLeg, wristFor } from '../../src/lib/tpanim/legSkin.js';
import { ANIMALS } from './helpers/creatureWalker.js';

const wolf = ANIMALS.wolf, BONES = ['Upper', 'Lower', 'Foot', 'Toe'];
const at = (/** @type {any[]} */ rows, /** @type {string} */ name) => new THREE.Vector3().setFromMatrixPosition(restMatrices(rows)[rows.findIndex((r) => r.name === name)]);
/** shoulder, elbow, wrist, knuckle, toe tip @param {any[]} rows @param {string} s */
const line = (rows, s) => [...BONES.map((b) => at(rows, 'F' + b + s)), new THREE.Vector3(...wolf.toes.F[0].slice(0, 2), at(rows, 'FToe' + s).z)];

/**
 * A front leg's skin: a flat band along its bones, `ahead` = how far its middle lies in front of the wrist bone (0 at the elbow and the
 * knuckle), `soft` = how much of the foot's skin stays with the forearm.
 * @param {any[]} rows @param {string} s @param {{ahead?: number, soft?: number}} [o]
 */
function band(rows, s, { ahead = 0, soft = 0 } = {}) {
	const J = line(rows, s), out = { points: /** @type {number[][]} */ ([]), weights: /** @type {number[][]} */ ([]), triangles: /** @type {number[][]} */ ([]) }, N = 8;
	for (let k = 0; k < 4; k++) for (let i = 0; i <= N; i++) {
		const t = i / N, p = J[k].clone().lerp(J[k + 1], t), way = J[k + 1].clone().sub(J[k]).normalize(), out1 = new THREE.Vector3(-way.y, way.x, 0);
		const mid = ahead * (k === 1 ? t : k === 2 ? 1 - t : 0), w = [0, 0, 0, 0];
		w[k] = k === 2 ? 1 - soft : 1;
		if (k === 2) w[1] = soft;
		for (const e of [-0.015, 0.015]) out.points.push(p.clone().addScaledVector(out1, mid + e).toArray()), out.weights.push(w);
		if (i) { const n = out.points.length; out.triangles.push([n - 4, n - 3, n - 2], [n - 3, n - 1, n - 2]); }
	}
	return out;
}
const flat = (/** @type {any} */ q) => ({ ...q, points: q.points.map((/** @type {number[]} */ p) => p.slice(0, 2)) });
const both = (/** @type {any[]} */ rows, /** @type {any} */ o = {}) => ({ L: band(rows, 'L', o), R: band(rows, 'R', o) });
const fit = (/** @type {any[]} */ rows, /** @type {any} */ o = {}) => { const f = fitCreature(rows, { toes: wolf.toes, animal: 'wolf', ...o }); if ('error' in f) throw new Error(f.error); return f; };

describe('the wrist is measured on the skin', () => {
	const J = line(wolf.rows, 'L').map((p) => [p.x, p.y]);

	it('bones in the middle of the leg: the drawn leg bends as they do', () => {
		const bend = drawnLeg(flat(band(wolf.rows, 'L')), J);
		expect(bend).not.toBeNull();
		if (bend) for (const w of [-20, -10, 0, 10, 20]) expect(Math.abs(bend(w) - (180 - w)), String(w)).toBeLessThan(4);
	});
	it('it opens to the wanted line or, where straight bones draw past it already, closes just enough not to bend backwards', () => {
		let opened = 0, closed = 0;
		for (const ahead of [-0.02, -0.01, 0, 0.01, 0.02]) for (const soft of [0, 0.5]) for (const want of [160, 170, 175]) {
			const skin = flat(band(wolf.rows, 'L', { ahead, soft })), w = /** @type {number} */ (wristFor([{ skin, joints: J }], want)), bend = /** @type {(w: number) => number} */ (drawnLeg(skin, J)), what = `${ahead} ${soft} ${want}`;
			expect(w, what).toBeGreaterThanOrEqual(-40);
			expect(w, what).toBeLessThanOrEqual(20);
			if (bend(0) > want) closed++, expect(w, what).toBeGreaterThanOrEqual(0), w && w < 20 && (expect(bend(w), what).toBeLessThanOrEqual(178), expect(bend(w - 1), what).toBeGreaterThan(178));
			else opened++, expect(w, what).toBeLessThanOrEqual(0), w > -40 && w < 0 && (expect(bend(w), what).toBeGreaterThanOrEqual(want), expect(bend(w + 1), what).toBeLessThan(want));
		}
		expect(Math.min(opened, closed)).toBeGreaterThan(2);
	});
	it('skin that follows the wrist only half way: the bones open further', () => {
		const own = fit(wolf.rows, { legs: both(wolf.rows) }).M.wrist ?? NaN, half = fit(wolf.rows, { legs: both(wolf.rows, { ahead: 0.012, soft: 0.5 }) }).M.wrist ?? NaN;
		expect(own).toBeGreaterThanOrEqual(0); // bones that draw straight are not pushed past straight
		expect(half).toBeLessThan(own - 5);
	});
	it('no skin, or too little of it: nothing is measured, and the clips are those of the bones alone', () => {
		const none = { points: [], weights: [], triangles: [] }, few = band(wolf.rows, 'L');
		expect(fit(wolf.rows).M.wrist).toBeNull();
		expect(fit(wolf.rows, { legs: { L: none, R: none } }).M.wrist).toBeNull();
		expect(wristFor([{ skin: flat({ ...few, triangles: few.triangles.slice(0, 6) }), joints: J }], 172)).toBeNull();
		expect(creatureClipsFor(fit(wolf.rows, { legs: { L: none, R: none } })).clips).toEqual(creatureClipsFor(fit(wolf.rows)).clips);
	});
	it('a turned model has the same legs', () => {
		const turn = new THREE.Matrix4().makeRotationY(Math.PI / 2), q = new THREE.Quaternion().setFromRotationMatrix(turn).toArray(), o = { ahead: 0.012, soft: 0.5 };
		const rows = [{ name: 'Turned', parent: -1, t: [0, 0, 0], q, s: [1, 1, 1] }, ...wolf.rows.map((/** @type {any} */ r) => ({ ...r, parent: r.parent + 1 }))];
		const go = (/** @type {number[]} */ p) => new THREE.Vector3().fromArray(p).applyMatrix4(turn).toArray(), legs = both(wolf.rows, o);
		const toes = Object.fromEntries(Object.entries(wolf.toes).map(([k, v]) => [k, /** @type {number[][]} */ (v).map(go)]));
		const turned = Object.fromEntries(Object.entries(legs).map(([k, v]) => [k, { ...v, points: v.points.map(go) }]));
		expect(fit(rows, { toes, legs: turned }).M.wrist).toBe(fit(wolf.rows, { legs }).M.wrist);
	});
});

describe('a wrist folds back, however straight it stands', () => {
	it.each([[-0.004], [0], [0.004]])('the wrist %s ahead of a straight line: the foot never turns over', (by) => {
		// the knuckle moved until elbow, wrist and knuckle make one line, then a hair to either side
		const [, e, w, k] = line(wolf.rows, 'L'), x = w.x + ((w.x - e.x) * (k.y - w.y)) / (w.y - e.y) - k.x + by;
		const rows = wolf.rows.map((/** @type {any} */ r) => (/^FToe/.test(r.name) ? { ...r, t: [r.t[0] + x, r.t[1], r.t[2]] } : r));
		const made = creatureClipsFor(fit(rows)), walk = /** @type {any} */ (made.clips.find((c) => c.name === 'Walk')), frames = walk.tracks[0].times.length;
		expect(made.short).not.toContain('Walk');
		let least = 0, most = -180;
		for (let i = 0; i < frames; i++) {
			const now = rows.map((/** @type {any} */ r) => ({ ...r }));
			for (const t of walk.tracks) if (t.path !== 'scale') now[t.row][t.path === 'rotation' ? 'q' : 't'] = Array.from(t.values.slice(i * (t.path === 'rotation' ? 4 : 3), (i + 1) * (t.path === 'rotation' ? 4 : 3)));
			const [, a, b, c] = line(now, 'L'), turn = (((Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)) * 180) / Math.PI + 540) % 360 - 180;
			least = Math.min(least, turn), (most = Math.max(most, turn));
		}
		expect(least).toBeGreaterThan(-140); // folds back in the air
		expect(least).toBeLessThan(-60);
		expect(most).toBeLessThan(15); // and never over to the front
	});
});
