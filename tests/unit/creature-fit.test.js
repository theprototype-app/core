import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { fitCreature, creatureClipsFor, restMatrices, missingCreatureBones, CREATURE_BONES } from '../../src/lib/tpanim/creatureFit.js';
import { ANIMALS } from '../../src/lib/tpanim/creatureClips.js';
import { fourLegBones } from '../../src/lib/rig/fourLegs.js';
import { wingBones } from '../../src/lib/rig/wings.js';
import { normalizeAnimGraph } from '../../src/lib/tpanim/animGraph.js';

/** a dog-like animal by landmarks: the same way create_bones makes one */
const POINTS = {
	nose: [0.46, 0.44, 0], skull: [0.33, 0.47, 0], earBase: [0.32, 0.5, -0.03], earTip: [0.31, 0.57, -0.04], neckBase: [0.185, 0.38, 0],
	shoulder: [0.15, 0.33, -0.044], elbow: [0.112, 0.232, -0.052], wrist: [0.135, 0.12, -0.049], frontPaw: [0.137, 0.03, -0.048], frontToe: [0.18, 0.012, -0.048],
	hip: [-0.18, 0.338, -0.04], knee: [-0.128, 0.246, -0.054], hock: [-0.226, 0.136, -0.05], hindPaw: [-0.2, 0.03, -0.048], hindToe: [-0.155, 0.012, -0.048],
	tail: [[-0.24, 0.36, 0], [-0.32, 0.3, 0], [-0.36, 0.22, 0], [-0.38, 0.14, 0]]
};
/** a wing on that animal, spread to its left */
const WINGS = { wingRoot: [0.12, 0.4, -0.04], wingElbow: [0.08, 0.46, -0.2], wingWrist: [0.16, 0.48, -0.36], wingTip: [0.06, 0.46, -0.62], wingFingers: [[-0.1, 0.44, -0.5], [-0.16, 0.42, -0.33]] };
/** a dragon as it was built in the app: metres, its right side at +z, the wings held UP and back, not out to the side */
const DRAGON = {
	nose: [1.55, 1.84, 0], skull: [1.17, 1.86, 0], earBase: [1.1, 1.9, 0.09], earTip: [0.95, 1.97, 0.16], neckBase: [0.68, 1.165, 0],
	shoulder: [0.42, 1.02, 0.165], elbow: [0.215, 0.645, 0.285], wrist: [0.365, 0.33, 0.285], frontPaw: [0.395, 0.1, 0.285], frontToe: [0.52, 0.04, 0.285],
	hip: [-0.5, 0.94, 0.15], knee: [-0.215, 0.605, 0.28], hock: [-0.62, 0.38, 0.285], hindPaw: [-0.565, 0.09, 0.285], hindToe: [-0.44, 0.04, 0.285],
	tail: [[-0.8, 0.85, 0], [-1.4, 0.45, 0], [-2.2, 0.235, 0], [-2.74, 0.345, 0]],
	wingRoot: [0.24, 1.14, 0.13], wingElbow: [-0.205, 1.575, 0.545], wingWrist: [0.345, 2.205, 0.825], wingTip: [-1.45, 2.9, 2.02], wingFingers: [[-1.92, 2.02, 1.74], [-1.72, 1.28, 1.27], [-1.14, 0.99, 0.74]]
};
/** rest rows of those bones, after `place`; `wings` adds the wing chain; `between` puts one more bone above the named one @param {{place?: THREE.Matrix4, holder?: any, between?: string, wings?: boolean, points?: any}} [o] `points` = another animal, wing points with it */
function rows(o = {}) {
	const made = /** @type {any} */ (fourLegBones(o.points ?? POINTS));
	if (o.wings) made.bones.push(.../** @type {any} */ (wingBones(o.points ?? WINGS, made)).bones);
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
/** where points that ride on bones (name -> a place in the rest pose) are at key i @param {any[]} rest @param {any} clip @param {number} i @param {Record<string, number[]>} on */
function ridden(rest, clip, i, on) {
	const now = rest.map((r) => ({ ...r }));
	for (const t of clip.tracks) {
		const w = t.path === 'rotation' ? 4 : 3;
		now[t.row][/** @type {'q'} */ ({ rotation: 'q', translation: 't', scale: 's' }[/** @type {'rotation'} */ (t.path)])] = [...t.values.slice(i * w, i * w + w)];
	}
	const m0 = restMatrices(rest), m = restMatrices(now);
	return Object.fromEntries(now.flatMap((r, k) => (on[r.name] ? [[r.name, new THREE.Vector3().fromArray(on[r.name]).applyMatrix4(m0[k].clone().invert()).applyMatrix4(m[k])]] : [])));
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

	it('says what is wrong with a skeleton it cannot move', () => {
		expect(/** @type {any} */ (fitCreature(plain.slice(0, 5))).error).toMatch(/^missing bones: /);
		const swap = plain.map((r) => ({ ...r, name: /[LR]$/.test(r.name) ? r.name.slice(0, -1) + (r.name.endsWith('L') ? 'R' : 'L') : r.name }));
		expect(/** @type {any} */ (fitCreature(swap)).error).toMatch(/swapped/);
		const loose = plain.map((r) => (r.name === 'FUpperL' ? { ...r, parent: plain.findIndex((q) => q.name === 'Hips') } : r));
		expect(/** @type {any} */ (fitCreature(loose)).error).toBe('FUpperL hangs on Hips, not on Chest');
	});

	it('an animal with wing bones moves like a dragon: wings carried on the ground, and a beat of its own', () => {
		const winged = rows({ wings: true }), fit = ok(fitCreature(winged)), made = creatureClipsFor(fit), clips = Object.fromEntries(made.clips.map((c) => [c.name, c]));
		expect(fit.animal).toBe('dragon');
		expect(made.short).toEqual([]);
		expect(made.clips.map((c) => c.name)).toEqual([...Object.keys(base), 'WingsOpen', 'Flap', 'WingsClose']);
		const rest = posed(winged, { tracks: [] }, 0);
		// carried: the wrists are nearer the back than spread, in every clip on the ground
		for (const name of ['Idle', 'Walk', 'Run', 'Sit']) for (const i of [0, 7]) {
			const now = posed(winged, clips[name], i);
			expect(Math.abs(now.WingHandL.z - now.Chest.z)).toBeLessThan(Math.abs(rest.WingHandL.z - rest.Chest.z) * 0.75);
			expect(now.WingHandL.z).toBeCloseTo(2 * now.Chest.z - now.WingHandR.z, 1);
		}
		// the beat: the wrists go well above and below where they are at rest, both sides alike, the paws stay, and the loop closes
		const n = clips.Flap.tracks[0].values.length / (clips.Flap.tracks[0].path === 'rotation' ? 4 : 3);
		let top = -Infinity, low = Infinity;
		for (let i = 0; i < n; i++) {
			const now = posed(winged, clips.Flap, i);
			top = Math.max(top, now.WingHandL.y - rest.WingHandL.y);
			low = Math.min(low, now.WingHandL.y - rest.WingHandL.y);
			expect(now.WingHandL.y).toBeCloseTo(now.WingHandR.y, 3);
			expect(now.FToeL.distanceTo(rest.FToeL)).toBeLessThan(0.02);
		}
		expect(top).toBeGreaterThan(0.1);
		expect(low).toBeLessThan(-0.02);
		const first = posed(winged, clips.Flap, 0), last = posed(winged, clips.Flap, n - 1);
		expect(first.WingHandL.distanceTo(last.WingHandL)).toBeLessThan(1e-4);
		// opening ends where the beat starts
		const opened = posed(winged, clips.WingsOpen, clips.WingsOpen.tracks[0].values.length / (clips.WingsOpen.tracks[0].path === 'rotation' ? 4 : 3) - 1);
		expect(opened.WingHandL.distanceTo(first.WingHandL)).toBeLessThan(0.03);
		const kept = normalizeAnimGraph(made.graph);
		expect(kept?.states.map((/** @type {any} */ s) => s.id)).toEqual(['move', 'down', 'sit', 'up', 'howl', 'sithowl', 'open', 'flap', 'close']);
		expect(kept?.params.map((/** @type {any} */ q) => q.name)).toContain('flap');
		// a wing that hangs on the wrong bone is named
		const loose = winged.map((r) => (r.name === 'WingHandL' ? { ...r, parent: winged.findIndex((q) => q.name === 'WingUpperL') } : r));
		expect(/** @type {any} */ (fitCreature(loose)).error).toBe('WingHandL hangs on WingUpperL, not on WingLowerL');
	});

	it('a dragon that sits keeps its folded wings off the ground: they tip up at the shoulder as the body does', () => {
		const made = /** @type {any} */ (fourLegBones(DRAGON)), wings = /** @type {any} */ (wingBones(DRAGON, made)).bones;
		const real = rows({ wings: true, points: DRAGON });
		const wing = Object.fromEntries(wings.filter((/** @type {any} */ b) => /Hand|Finger/.test(b.name)).map((/** @type {any} */ b) => [b.name, b.tail]));
		const clips = clipsOf(real, { wing }), H = posed(real, { tracks: [] }, 0).FUpperR.y;
		const lowest = (/** @type {string} */ name) => {
			let low = Infinity;
			const c = clips[name], n = c.tracks[0].values.length / (c.tracks[0].path === 'rotation' ? 4 : 3);
			for (let i = 0; i < n; i++) for (const v of Object.values(ridden(real, c, i, wing))) low = Math.min(low, v.y);
			return low;
		};
		for (const name of ['SitDown', 'Sit', 'StandUp', 'SitHowl']) expect(lowest(name), name).toBeGreaterThan(0.02 * H);
		// sitting they stay a hand's width off the floor and off the tail, not high up; standing they hang well clear
		expect(lowest('Sit')).toBeGreaterThan(0.1 * H);
		expect(lowest('Sit')).toBeLessThan(0.4 * H);
		expect(lowest('Idle')).toBeGreaterThan(0.3 * H);
	});
	it('a sitting dragon lays its tail in one bow: no link turns far on the one before, the tip lies to the side and off the ground', () => {
		const real = rows({ wings: true, points: DRAGON }), sat = posed(real, clipsOf(real).Sit, 0), H = posed(real, { tracks: [] }, 0).FUpperR.y;
		const chain = real.map((r) => r.name).filter((n) => /^Tail\d+$/.test(n)).map((n) => sat[n]);
		const along = chain.slice(1).map((v, i) => v.clone().sub(chain[i]).setY(0).normalize());
		for (let i = 1; i < along.length; i++) expect(along[i].angleTo(along[i - 1])).toBeLessThan(0.6);
		// it leaves to one side from its root, 25 to 60 degrees
		const off = along[0].angleTo(new THREE.Vector3(-1, 0, 0));
		expect(off).toBeGreaterThan(0.43);
		expect(off).toBeLessThan(1.05);
		expect(Math.abs(chain[chain.length - 1].z)).toBeGreaterThan(0.2 * H);
		for (const v of chain) expect(v.y).toBeGreaterThan(0);
	});

	it('sitting down, sitting and standing up, the wing points stay well clear of the tail', () => {
		const wings = /** @type {any} */ (wingBones(DRAGON, /** @type {any} */ (fourLegBones(DRAGON)))).bones, real = rows({ wings: true, points: DRAGON });
		const wing = Object.fromEntries(wings.filter((/** @type {any} */ b) => /Hand|Finger/.test(b.name)).map((/** @type {any} */ b) => [b.name, b.tail]));
		const clips = clipsOf(real, { wing }), H = posed(real, { tracks: [] }, 0).FUpperR.y, names = real.map((r) => r.name).filter((x) => /^Tail\d+$/.test(x));
		const least = (/** @type {string} */ name) => {
			const c = clips[name], n = c.tracks[0].values.length / (c.tracks[0].path === 'rotation' ? 4 : 3);
			let gap = Infinity;
			for (let i = 0; i < n; i += 4) {
				const now = posed(real, c, i), tips = Object.values(ridden(real, c, i, wing));
				for (let k = 0; k + 1 < names.length; k++) { const link = new THREE.Line3(now[names[k]], now[names[k + 1]]); for (const t of tips) gap = Math.min(gap, link.closestPointToPoint(t, true, new THREE.Vector3()).distanceTo(t)); }
			}
			return gap / H;
		};
		for (const [name, far] of /** @type {[string, number][]} */ ([['SitDown', 0.3], ['Sit', 0.42], ['StandUp', 0.22]])) expect(least(name), name).toBeGreaterThan(far); // in shoulder heights, to the middle of the tail
	});

	it('a large dragon takes its time, a small one is quick; a dog keeps its times at any size', () => {
		const big = rows({ wings: true, points: DRAGON }), small = (/** @type {any} */ v) => (typeof v === 'number' ? v * 0.3 : Object.fromEntries(Object.entries(v).map(([k, p]) => [k, p.map((/** @type {any} */ q) => (Array.isArray(q) ? q.map((n) => n * 0.3) : q * 0.3))])));
		const a = clipsOf(big), b = clipsOf(rows({ wings: true, points: small(DRAGON) }));
		for (const name of ['Walk', 'Flap', 'SitDown', 'StandUp']) expect(a[name].seconds, name).toBeGreaterThan(b[name].seconds * 1.4);
		// the same model made larger in the scene is a larger animal
		expect(clipsOf(big, { size: 3 }).Walk.seconds).toBeGreaterThan(a.Walk.seconds * 1.1);
		expect(clipsOf(rows({ points: small(POINTS) })).Walk.seconds).toBeCloseTo(clipsOf(rows()).Walk.seconds, 5);
	});

	it('in a beat the chest rises while the wings go down, and they go down faster than up', () => {
		const real = rows({ wings: true, points: DRAGON }), c = clipsOf(real).Flap, n = c.tracks[0].values.length / (c.tracks[0].path === 'rotation' ? 4 : 3), beat = Math.floor(n / 4);
		const wrist = [], chest = [];
		for (let i = 0; i <= beat; i++) { const now = posed(real, c, i); wrist.push(now.WingHandR.y); chest.push(now.WingUpperR.y); }
		const top = wrist.indexOf(Math.max(...wrist)), low = wrist.indexOf(Math.min(...wrist));
		expect(low).toBeGreaterThan(top);
		expect((low - top) / beat).toBeLessThan(0.48);
		expect(chest[low] - chest[top]).toBeGreaterThan(0.05);
	});

	it('the hand hangs from the wrist while the wing goes up and bends up while it comes down; the legs give, and it gathers itself before it opens', () => {
		const made = /** @type {any} */ (fourLegBones(DRAGON)), wings = /** @type {any} */ (wingBones(DRAGON, made)).bones, real = rows({ wings: true, points: DRAGON });
		const wing = Object.fromEntries(wings.filter((/** @type {any} */ b) => /Hand|Finger/.test(b.name)).map((/** @type {any} */ b) => [b.name, b.tail]));
		const clips = clipsOf(real, { wing }), c = clips.Flap, n = c.tracks[0].values.length / (c.tracks[0].path === 'rotation' ? 4 : 3), beat = Math.floor(n / 4);
		const arm = /** @type {number[]} */ ([]), hand = /** @type {number[]} */ ([]), hips = /** @type {number[]} */ ([]);
		for (let i = 0; i < beat; i++) { const now = posed(real, c, i); arm.push(now.WingHandR.y - now.WingUpperR.y); hand.push(ridden(real, c, i, wing).WingHandR.y - now.WingHandR.y); hips.push(now.Hips.y); }
		const level = (/** @type {boolean} */ up) => { let best = 1; for (let i = 1; i < beat - 1; i++) if ((arm[i + 1] > arm[i]) === up && Math.abs(arm[i]) < Math.abs(arm[best])) best = i; return hand[best]; };
		expect(level(true)).toBeLessThan(level(false) - 0.1);
		expect(Math.max(...hips) - Math.min(...hips)).toBeGreaterThan(0.05);
		const open = clips.WingsOpen, m = Math.round(open.seconds * 30), y = Array.from({ length: m + 1 }, (_, i) => posed(real, open, i).Hips.y);
		expect(Math.min(...y.slice(0, Math.ceil(m / 3)))).toBeLessThan(Math.min(y[0], y[m]) - 0.015);
		expect(open.seconds).toBeLessThan(1.25);
	});

	it('the fingers of a folded wing do not lie in one plane: each is further out than the one before, so the skin does not show through itself', () => {
		const made = /** @type {any} */ (fourLegBones(DRAGON)), wings = /** @type {any} */ (wingBones(DRAGON, made)).bones, real = rows({ wings: true, points: DRAGON });
		const wing = Object.fromEntries(wings.filter((/** @type {any} */ b) => /Hand|Finger/.test(b.name)).map((/** @type {any} */ b) => [b.name, b.tail]));
		// against the same fold with all fingers in the plane of the hand
		const tips = () => ridden(real, clipsOf(real, { wing }).Idle, 0, wing), was = ANIMALS.dragon.wingPleat, out = tips();
		ANIMALS.dragon.wingPleat = 0;
		const flat = tips();
		ANIMALS.dragon.wingPleat = was;
		const off = Object.keys(wing).filter((n) => /Finger\dR$/.test(n)).sort().map((n) => out[n].distanceTo(flat[n]));
		expect(off[0]).toBeGreaterThan(0.02);
		for (let i = 1; i < off.length; i++) expect(off[i]).toBeGreaterThan(off[i - 1] + 0.01);
	});

	it('a long neck shares its bend out over all its joints', () => {
		const real = rows({ wings: true, points: DRAGON });
		expect(real.map((r) => r.name)).toContain('Neck3');
		const clips = clipsOf(real), names = ['Chest', 'Neck', 'Neck2', 'Neck3', 'Head', 'EarR'];
		for (const name of ['Sit', 'Walk']) for (const i of [0, 40, 80]) {
			const now = posed(real, clips[name], i), was = posed(real, { tracks: [] }, 0);
			// how far each stretch of the neck has turned from rest: from one to the next never a sharp step
			const turn = names.slice(1, -1).map((n, k) => { const next = names[k + 2]; const v = (/** @type {any} */ o) => o[next].clone().sub(o[n]); const x = v(now), y = v(was); return Math.atan2(x.y, Math.hypot(x.x, x.z)) - Math.atan2(y.y, Math.hypot(y.x, y.z)); });
			for (let k = 1; k < 3; k++) expect(Math.abs(turn[k] - turn[k - 1]), name + i + names[k + 1]).toBeLessThan(0.3);
		}
	});

	it('wings held up at rest fold and beat like wings held out: they never cross over the back, and the beat stays off the ground', () => {
		const made = /** @type {any} */ (fourLegBones(DRAGON)), wings = /** @type {any} */ (wingBones(DRAGON, made)).bones;
		const real = rows({ wings: true, points: DRAGON });
		// where the skin of the hand and of each finger ends: the bones' own far ends
		const wing = Object.fromEntries(wings.filter((/** @type {any} */ b) => /Hand|Finger/.test(b.name)).map((/** @type {any} */ b) => [b.name, b.tail]));
		const clips = clipsOf(real, { wing }), rest = posed(real, { tracks: [] }, 0), H = rest.WingUpperR.y;
		const keys = (/** @type {any} */ c) => c.tracks[0].values.length / (c.tracks[0].path === 'rotation' ? 4 : 3);
		for (const name of ['Idle', 'Walk', 'Sit']) for (const i of [0, 5, 11]) {
			const now = posed(real, clips[name], i);
			for (const [S, side] of /** @type {[string, number][]} */ ([['R', 1], ['L', -1]])) for (const b of ['WingLower', 'WingHand']) {
				// each wing stays on its own side of the back, and near it
				expect((now[b + S].z - now.Chest.z) * side).toBeGreaterThan(0.05);
				expect((now[b + S].z - now.Chest.z) * side).toBeLessThan(0.6);
			}
			// the wrist stands above the back, the elbow lies behind the shoulder
			expect(now.WingHandR.y).toBeGreaterThan(now.WingUpperR.y + 0.3);
			expect(now.WingLowerR.x).toBeLessThan(now.WingUpperR.x - 0.3);
		}
		let top = -Infinity, low = Infinity, wide = 0;
		for (let i = 0; i < keys(clips.Flap); i++) {
			const now = posed(real, clips.Flap, i);
			top = Math.max(top, now.WingHandR.y);
			low = Math.min(low, now.WingHandR.y);
			wide = Math.max(wide, now.WingHandR.z - now.Chest.z);
			expect(now.WingHandL.y).toBeCloseTo(now.WingHandR.y, 3);
		}
		// the beat is out to the sides, wider than the wings were made, up above the back and down under the shoulder, never to the ground
		expect(wide).toBeGreaterThan(rest.WingHandR.z * 1.3);
		expect(top).toBeGreaterThan(H + 0.7);
		expect(low).toBeLessThan(H - 0.15);
		// (the wrist comes low, the hand then bends up: what must stay clear is the skin of the tips)
		expect(low).toBeGreaterThan(H * 0.4);
		let tips = Infinity;
		for (let i = 0; i < keys(clips.Flap); i++) for (const v of Object.values(ridden(real, clips.Flap, i, wing))) tips = Math.min(tips, v.y);
		expect(tips).toBeGreaterThan(0.2 * H);
		// without the skin's word a spread hand is assumed, and the wings still stay on their sides
		const blind = posed(real, clipsOf(real).Idle, 0);
		expect(blind.WingHandR.z - blind.Chest.z).toBeGreaterThan(0.05);
	});

	it('the speeds follow the size it has in the scene, and the graph is one the app keeps whole', () => {
		const fit = ok(fitCreature(plain));
		const one = creatureClipsFor(fit, 1).graph, two = creatureClipsFor(fit, 2).graph;
		for (const k of ['walkSpeed', 'runSpeed', 'sprintSpeed']) expect(two.states[0].blend[k]).toBeCloseTo(one.states[0].blend[k] * 2, 2);
		const kept = normalizeAnimGraph(one);
		expect(kept?.states.map((/** @type {any} */ s) => s.id)).toEqual(['move', 'down', 'sit', 'up', 'howl', 'sithowl']);
	});
});
