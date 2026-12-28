import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fitCreature, creatureClipsFor, restMatrices, missingCreatureBones, CREATURE_BONES } from '../../src/lib/tpanim/creatureFit.js';
import { fourLegBones } from '../../src/lib/rig/fourLegs.js';
import { STYLE, walkSwingFits } from '../../src/lib/tpanim/creatureClips.js';
import { normalizeAnimGraph } from '../../src/lib/tpanim/animGraph.js';

/** a dog-like animal by landmarks: the same way create_bones makes one */
const POINTS = {
	nose: [0.46, 0.44, 0], skull: [0.33, 0.47, 0], earBase: [0.32, 0.5, -0.03], earTip: [0.31, 0.57, -0.04], neckBase: [0.185, 0.38, 0],
	shoulder: [0.15, 0.33, -0.044], elbow: [0.112, 0.232, -0.052], wrist: [0.135, 0.12, -0.049], frontPaw: [0.137, 0.03, -0.048], frontToe: [0.18, 0.012, -0.048],
	hip: [-0.18, 0.338, -0.04], knee: [-0.128, 0.246, -0.054], hock: [-0.226, 0.136, -0.05], hindPaw: [-0.2, 0.03, -0.048], hindToe: [-0.155, 0.012, -0.048],
	tail: [[-0.24, 0.36, 0], [-0.32, 0.3, 0], [-0.36, 0.22, 0], [-0.38, 0.14, 0]]
};
/** rest rows of those bones, after `place`; `between` puts one more bone above the named one @param {{place?: THREE.Matrix4, holder?: any, between?: string}} [o] */
function rows(o = {}) {
	const made = /** @type {any} */ (fourLegBones(POINTS));
	const place = o.place ?? new THREE.Matrix4();
	/** @type {any[]} */
	const out = o.holder ? [{ name: 'Armature', parent: -1, ...o.holder }] : [];
	const base = out.length ? restMatrices(out)[0] : new THREE.Matrix4();
	/** @type {THREE.Matrix4[]} */
	const world = out.length ? [base] : [];
	const push = (/** @type {string} */ name, /** @type {number} */ parent, /** @type {THREE.Vector3} */ at) => {
		// each bone has a turn of its own, as bones from a file have
		const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3 * out.length, 0.2, 0.1));
		const scale = new THREE.Vector3().setFromMatrixScale(base);
		const m = new THREE.Matrix4().compose(at, turn, scale);
		const local = parent >= 0 ? world[parent].clone().invert().multiply(m) : m.clone();
		const t = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
		local.decompose(t, q, s);
		world.push(m);
		out.push({ name, parent, t: t.toArray(), q: q.toArray(), s: s.toArray() });
	};
	for (const b of made.bones) {
		const at = new THREE.Vector3().fromArray(b.head).applyMatrix4(place);
		let parent = b.parent ? out.findIndex((r) => r.name === b.parent) : o.holder ? 0 : -1;
		if (o.between === b.name) {
			push('Extra', parent, at.clone().addScalar(0.01));
			parent = out.length - 1;
		}
		push(b.name, parent, at);
	}
	return out;
}
/** where every bone is at key i of a clip, in the model's own space @param {any[]} rest @param {any} clip @param {number} i */
function posed(rest, clip, i) {
	const now = rest.map((r) => ({ ...r }));
	for (const t of clip.tracks) {
		const w = t.path === 'rotation' ? 4 : 3;
		now[t.row][/** @type {'q'} */ ({ rotation: 'q', translation: 't', scale: 's' }[/** @type {'rotation'} */ (t.path)])] = [...t.values.slice(i * w, i * w + w)];
	}
	const m = restMatrices(now);
	return Object.fromEntries(now.map((r, k) => [r.name, new THREE.Vector3().setFromMatrixPosition(m[k])]));
}
const ok = (/** @type {any} */ v) => {
	expect(v.error).toBeUndefined();
	return v;
};
const clipsOf = (/** @type {any[]} */ r, /** @type {any} */ opts = undefined) => Object.fromEntries(creatureClipsFor(ok(fitCreature(r, opts))).clips.map((c) => [c.name, c]));

describe('creature clips for an animal in the scene', () => {
	const plain = rows(), base = clipsOf(plain);

	it('the four-leg landmarks make every bone the clips need', () => {
		expect(missingCreatureBones(plain.map((r) => r.name))).toEqual([]);
		expect(missingCreatureBones(['Hips', 'Spine']).length).toBe(CREATURE_BONES.length - 2);
	});

	const turned = new THREE.Matrix4().makeRotationY(2.1).setPosition(3, 0, -2);
	const holder = { t: [0, 0, 0], q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2).toArray(), s: [0.01, 0.01, 0.01] };
	it.each([
		['turned and moved in its own space', { place: turned }, turned],
		['under a turned, tiny armature', { holder }, new THREE.Matrix4()],
		['with one more bone in the neck', { between: 'Head' }, new THREE.Matrix4()],
		['with one more bone above a front leg', { between: 'FUpperL' }, new THREE.Matrix4()]
	])('an animal %s makes the same movement', (_, o, place) => {
		const r = rows(o), clips = clipsOf(r);
		for (const name of ['Walk', 'Run', 'Sprint', 'SitHowl']) for (const i of [0, 7, 19]) {
			const a = posed(plain, base[name], i), b = posed(r, clips[name], i);
			for (const bone of ['Root', 'Head', 'FToeL', 'FToeR', 'HToeL', 'HToeR', 'HLowerR', 'Tail3']) expect(b[bone].distanceTo(a[bone].applyMatrix4(place)), name + ' ' + i + ' ' + bone).toBeLessThan(2e-4);
		}
	});

	it('the ground is the lowest skin of the paws, wherever the model stands in its own space', () => {
		const up = new THREE.Matrix4().makeTranslation(0, 1.5, 0);
		const toes = { F: [[0.18, 0, -0.05], [0.15, 0.02, -0.05]], H: [[-0.155, 0, -0.05]] };
		const lifted = Object.fromEntries(Object.entries(toes).map(([k, v]) => [k, v.map(([x, y, z]) => [x, y + 1.5, z])]));
		const a = posed(plain, clipsOf(plain, { toes }).Walk, 11), r = rows({ place: up }), b = posed(r, clipsOf(r, { toes: lifted }).Walk, 11);
		for (const bone of ['Root', 'FToeL', 'HToeR']) expect(b[bone].y - a[bone].y).toBeCloseTo(1.5, 3);
	});

	const skull = (/** @type {number} */ face) => [[0.33 + face, 0.44, 0], [0.33, 0.47, 0.06], [0.33, 0.47, -0.06]];
	const tailed = (/** @type {any[]} */ r, /** @type {number} */ k) => r.map((b) => (/^Tail[2-9]/.test(b.name) ? { ...b, t: b.t.map((/** @type {number} */ v) => v * k) } : b));
	const long = tailed(plain, 1.4);
	it.each([
		['a short face and a long tail', long, skull(0.07), 'cat'],
		['a long face and a long tail (a fox)', long, skull(0.12), 'wolf'],
		['a short face and a short tail (a pug)', tailed(plain, 0.4), skull(0.07), 'wolf'],
		['no skin on its head', long, [], 'wolf']
	])('%s: it moves like the right animal, and a named one wins', (_, r, head, animal) => {
		expect(ok(fitCreature(r, { head })).animal).toBe(animal);
		for (const named of ['wolf', 'cat']) expect(ok(fitCreature(r, { head, animal: named })).animal).toBe(named);
	});
	it('a turned and lifted model is the same animal', () => {
		const head = skull(0.07).map((p) => new THREE.Vector3().fromArray(p).applyMatrix4(turned).toArray());
		expect(ok(fitCreature(tailed(rows({ place: turned }), 1.4), { head })).animal).toBe('cat');
	});
	it('a cat keeps its feet in reach and moves its own way', () => {
		const cat = creatureClipsFor(ok(fitCreature(plain, { animal: 'cat' }))), wolf = creatureClipsFor(ok(fitCreature(plain, { animal: 'wolf' })));
		expect(cat.clips.map((c) => c.name)).toEqual(wolf.clips.map((c) => c.name));
		const tail = (/** @type {any} */ of) => posed(plain, of.clips.find((/** @type {any} */ c) => c.name === 'Walk'), 9).Tail3.y;
		expect(tail(cat)).toBeGreaterThan(tail(wolf) + 0.03); // carried high
	});

	it('names the clips in which the feet do not reach, and only those', () => {
		expect(creatureClipsFor(ok(fitCreature(plain))).short).toEqual([]);
		// hind legs as short as half the front ones cannot make these steps
		const at = plain.findIndex((r) => r.name === 'HLowerL');
		const stub = plain.map((r, i) => (/^H(Lower|Foot)/.test(r.name) && i >= at ? { ...r, t: r.t.map((/** @type {number} */ v) => v * 0.6) } : r));
		expect(creatureClipsFor(ok(fitCreature(stub))).short.length).toBeGreaterThan(0);
	});

	it('the wolf front swing is used only on a body whose Walk passes with it', () => {
		const fit = ok(fitCreature(plain)), M = fit.M;
		// this dog passes: it has the swing, and the check says so again on its own
		expect(M.style.walkSwing).toBe(STYLE.walkSwing);
		expect(walkSwingFits(M)).toBe(true);
		expect(ok(fitCreature(plain)).M.style.walkSwing).toBe(STYLE.walkSwing); // remembered per body: the same answer
		// a body whose feet do not reach keeps the plain swing, and so does a cat
		const at = plain.findIndex((r) => r.name === 'FLowerL');
		const stub = plain.map((r, i) => (/^F(Lower|Foot)/.test(r.name) && i >= at ? { ...r, t: r.t.map((/** @type {number} */ v) => v * 0.6) } : r));
		const short = ok(fitCreature(stub)).M;
		expect(short.style.walkSwing).toBe(null);
		expect(walkSwingFits({ ...short, style: { ...short.style, walkSwing: STYLE.walkSwing } })).toBe(false);
		expect(ok(fitCreature(plain, { animal: 'cat' })).M.style.walkSwing).toBe(null);
	});

	it('says what is wrong with a skeleton it cannot move', () => {
		expect(/** @type {any} */ (fitCreature(plain.slice(0, 5))).error).toMatch(/^missing bones: /);
		const swap = plain.map((r) => ({ ...r, name: /[LR]$/.test(r.name) ? r.name.slice(0, -1) + (r.name.endsWith('L') ? 'R' : 'L') : r.name }));
		expect(/** @type {any} */ (fitCreature(swap)).error).toMatch(/swapped/);
		const loose = plain.map((r) => (r.name === 'FUpperL' ? { ...r, parent: plain.findIndex((q) => q.name === 'Hips') } : r));
		expect(/** @type {any} */ (fitCreature(loose)).error).toBe('FUpperL hangs on Hips, not on Chest');
	});

	it('the speeds follow the size it has in the scene, and the graph is one the app keeps whole', () => {
		const fit = ok(fitCreature(plain));
		const one = creatureClipsFor(fit, 1).graph, two = creatureClipsFor(fit, 2).graph;
		for (const k of ['walkSpeed', 'runSpeed', 'sprintSpeed']) expect(two.states[0].blend[k]).toBeCloseTo(one.states[0].blend[k] * 2, 2);
		const kept = normalizeAnimGraph(one);
		expect(kept?.states.map((/** @type {any} */ s) => s.id)).toEqual(['move', 'down', 'sit', 'up', 'howl', 'sithowl']);
	});
});
