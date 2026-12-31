// WHO IS ONE ANIMAL, AND WHICH OF THEM HAVE A COAT on this screen (lazy, with furRuntime.js). A fur record is one coat; an animal can have several:
// a dense chest, short hair on the muzzle. What a level gives (furCore.js FUR_LEVELS) is counted in animals, and an animal has all of its coats or none:
// with some of them it has a bald head.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

/** One coat: every mesh one record covers. A coat is measured by the whole of it, or a leg would have shorter fur than the back.
 * @typedef {{ holder: any, span: number, radius: number, skin: number, box: any, had: boolean, list: [any, import('./furCore.js').Fur, number][] }} Herd span = longest side, in
 * the holder's own units | radius in the world | skin = how much it has | box = in the holder's own space | had = it is grown | list = mesh, record, its share of the coat's hairs */
/** @typedef {{ herds: Herd[], parts: number, radius: number, had: boolean, grass: boolean }} Animal */

/** pieces that touch are looked for among as many at most */
const PIECES = 200;
const box = new THREE.Box3();
const at = new THREE.Vector3();
const eye = new THREE.Vector3();

/** the highest bones of the skeletons a coat is on, or hangs on @param {Herd} h @returns {Set<any>} */
function skeletons(h) {
	const tops = new Set();
	const seen = new Set();
	const climb = (/** @type {any} */ o) => {
		let top = null;
		for (; o && !seen.has(o); o = o.parent) {
			seen.add(o);
			if (o.isBone) top = o;
			else if (top) break;
		}
		if (top && !top.parent?.isBone) tops.add(top);
	};
	for (const [m] of h.list) {
		if (m.isSkinnedMesh) for (const b of m.skeleton?.bones ?? []) climb(b);
		else climb(m.parent);
	}
	return tops;
}

/** The coats on one skeleton are one animal. Of those without one: the pieces of one object that touch each other, so a dog built of balls in a group is one
 * and two dogs in a group are two. Each ground of grass is by itself. @param {Herd[]} herds @param {any} root what the scene's objects hang on @returns {Animal[]} */
export function animalsOf(herds, root) {
	const of = herds.map((_, i) => i);
	const find = (/** @type {number} */ i) => {
		while (of[i] !== i) i = of[i] = of[of[i]];
		return i;
	};
	/** @type {Map<any, number>} */
	const bones = new Map();
	/** @type {Map<any, { i: number, box: any }[]>} */
	const loose = new Map();
	herds.forEach((h, i) => {
		if (grassy(h)) return;
		const tops = skeletons(h);
		for (const b of tops) bones.has(b) ? (of[find(i)] = find(/** @type {number} */ (bones.get(b)))) : bones.set(b, i);
		if (tops.size) return;
		let top = h.holder;
		while (top.parent && top.parent !== root) top = top.parent;
		const piece = { i, box: box.copy(h.box).applyMatrix4(h.holder.matrixWorld).clone() };
		loose.get(top)?.push(piece) ?? loose.set(top, [piece]);
	});
	for (const pieces of loose.values())
		if (pieces.length <= PIECES) for (const a of pieces) for (const b of pieces) if (a.i < b.i && a.box.intersectsBox(b.box)) of[find(b.i)] = find(a.i);
	/** @type {Map<number, Animal>} */
	const out = new Map();
	herds.forEach((h, i) => {
		const a = out.get(find(i));
		if (!a) return void out.set(find(i), { herds: [h], parts: h.list.length, radius: h.radius, had: h.had, grass: grassy(h) });
		a.herds.push(h);
		a.parts += h.list.length;
		a.radius = Math.max(a.radius, h.radius);
		a.had ||= h.had;
	});
	return [...out.values()];
}
/** How many hairs a coat needs beside the others of its animal, for all to be as thick: the more skin the more, and the shorter they are. By skin alone a face had
 * a few hundred spikes. @param {Herd} h */
export const needOf = (h) => h.skin / Math.max(h.list[0][1].length * h.radius, 1e-6);
/** @param {Herd} h */
const grassy = (h) => h.list[0][1].kind === 'grass';

/** How big an animal is in the picture, wherever one looks: one that is behind the person now is there again at the next turn. Nearer than its own size is all the
 * same. @param {Animal} a @param {any} camera */
function seen(a, camera) {
	if (!camera || camera.isOrthographicCamera) return a.radius;
	eye.setFromMatrixPosition(camera.matrixWorld);
	const h = a.herds.reduce((m, x) => (x.radius > m.radius ? x : m));
	const far = h.box.getCenter(at).applyMatrix4(h.holder.matrixWorld).distanceTo(eye);
	return a.radius / Math.max(a.radius, far, 1e-6) || 0; // not a number: it came from beyond all of them
}

/** Which animals have a coat: the biggest in the picture, one that has it before one that has not. One that does not fit with all of its parts has none, nor has
 * any after it. Only grass, and something of more parts than a level has at all, is drawn in part: its biggest ones, in the room that is left.
 * @param {Animal[]} animals @param {import('./furCore.js').Level} l @param {any} camera @returns {{ animals: Animal[], parts: { m: any, fur: import('./furCore.js').Fur, share: number, h: Herd, a: Animal }[] }} */
export function choose(animals, l, camera) {
	const ranked = animals
		.map((a) => ({ a, by: seen(a, camera) * (a.had ? 1.5 : 1) }))
		.sort((x, y) => y.by - x.by || y.a.radius - x.a.radius)
		.slice(0, l.coats)
		.map((x) => x.a);
	const inPart = (/** @type {Animal} */ a) => a.grass || a.parts > l.parts;
	const whole = ranked.filter((a) => !inPart(a));
	let room = l.parts;
	const end = whole.findIndex((a) => (room -= a.parts) < 0);
	if (end >= 0) room = 0, whole.length = end;
	const all = (/** @type {Animal[]} */ list) => list.flatMap((a) => a.herds.flatMap((h) => h.list.map(([m, fur, share]) => ({ m, fur, share, h, a })))).sort((x, y) => y.share * y.h.radius - x.share * x.h.radius);
	const parts = [...all(whole), ...all(ranked.filter(inPart)).slice(0, room)];
	const drawn = new Set(parts.map((p) => p.a));
	return { animals: ranked.filter((a) => drawn.has(a)), parts };
}
