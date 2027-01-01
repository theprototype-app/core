// prepare-at-once: THE SET OF LIGHTS CHANGES, the picture does not stop for it.
//
// Both renderers build the lights into every lit program (how many of each kind, which cast a shadow; the Cinematic view:
// which ones), so one light more, one less or one more shadow asks for ALL of them again, in the frame that first draws
// it: 1 to 4.5 s without a picture in a scene with hair or fur. So the DRAWING keeps the set it has until
// render/lightArrival.js (lazy) has made the programs of the new one beside it. The scene itself changes at once: what a
// save, an undo, the Inspector and other people read is never held.
//   more   (holdLight)    : both renderers ask `layers.test`, which answers no for the new light;
//   less   (lightsLeave)  : the light that went is still drawn, at strength 0: it is dark at once, the set is the same;
//   hidden (switchVisible): shown = more, hidden = less, for every light in what is shown or hidden;
//   shadow (switchShadow) : `castShadow` answers the old value while a picture is drawn, the new one to everybody else.
// Boot path: small, the work is in the lazy half.
import { Layers, Object3D } from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../../stores/sceneStore';
import { frameExact } from '../recording/recordingStores.js';
import { cappedShadowSize, ownSoftness, setOwnSoftness } from '../lightParams';
import { loading } from '../sceneLoader';
import { loading as announced } from '../../stores/appStore';
import { picture } from './view.js';

/** @typedef {{ open: (on: boolean) => void, here: (scene: any) => boolean, taken: (lights: any[]) => boolean, end: () => void }} LightChange
 * `open`: does the set count as changed right now; `here`: is it still wanted; `taken`: does this list of lights show it; `end`: the pictures have it for good (again = nothing) */

/** a scene that opens brings its lights together; a video made frame by frame waits for every frame */
const noHold = () => loading() || get(frameExact);

/** @param {any} light @param {any} scene is it in the pictures now */
const drawn = (light, scene) => !Object.hasOwn(light.layers, 'test') && shown(light, scene); // (own `test`: still held itself)

/** @param {any} light @param {any} scene is it in the scene, and nothing above it hidden */
function shown(light, scene) {
	for (let p = light; p; p = p.parent) {
		if (p === scene) return true;
		if (p.visible === false) return false;
	}
	return false;
}

/** @param {any} o @param {any} scene */
function inScene(o, scene) {
	for (let p = o; p; p = p.parent) if (p === scene) return true;
	return false;
}

/** @param {LightChange} change */
function prepare(change) {
	import('./lightArrival.js')
		.then((m) => m.lightsChange(change))
		.catch(() => {})
		.finally(change.end);
}

/**
 * A new light, before it enters the scene (createLight; commandsHandler: applyCreateObject, a `made` message). Its
 * helper, selection, undo, save and message are there at once; its mask is untouched.
 * @param {any} light
 */
export function holdLight(light) {
	const going = leaving.get(light);
	if (going) return going(); // still drawn as it leaves: the pictures have its programs
	if (noHold()) return;
	let open = false;
	light.layers.test = function (/** @type {any} */ l) {
		return open && Layers.prototype.test.call(this, l);
	};
	prepare({
		open: (on) => void (open = on),
		here: (scene) => shown(light, scene),
		taken: (lights) => lights.includes(light),
		end: () => void delete light.layers.test
	});
}

/** The lights in `root`, before an undo or redo puts it back. @param {any} root */
export function lightsReturn(root) {
	root?.traverseVisible?.((/** @type {any} */ o) => void (o.isLight && holdLight(o)));
}

/** is what was announced a few objects more for a scene that is here, not that scene itself */
let few = false;
/** Another person announced objects. @param {number} count @param {any} group the objects that are here */
export function lightsAnnounced(count, group) {
	let here = 0;
	group?.traverse((/** @type {any} */ o) => void (o.isMesh && here++));
	few = count < here;
}

/** The lights in `root`, which arrives from another person: made there, or brought back with an undo or redo. Those of a
 * whole scene that is still arriving come together. @param {any} root @param {boolean} [made] */
export function lightsArrive(root, made = false) {
	if (made || few || !get(announced).length) lightsReturn(root);
}

/** lights that left (or were hidden) and are still drawn, dark, and what a light that is wanted again does about it @type {WeakMap<any, () => void>} */
const leaving = new WeakMap();

/** The shadows in `root` the pictures still use: whoever frees `root` leaves them alone (disposeTree `keep`). @param {any} root @returns {any[]} */
export function shadowsInUse(root) {
	/** @type {any[]} */
	const out = [];
	root?.traverse?.((/** @type {any} */ o) => void (o.isLight && o.shadow && leaving.has(o) && out.push(o.shadow)));
	return out;
}

/** A place in the scene for lights that are nobody's child there: whoever has them stays whole. @param {any[]} lights */
function standFor(lights) {
	const stand = new Object3D();
	stand.name = 'lights-leaving';
	stand.userData.local = stand.userData.localOnly = true;
	stand.children = lights;
	stand.updateMatrixWorld = stand.updateWorldMatrix = () => {}; // where they were
	return stand;
}

/**
 * The lights in `root`, which is about to be removed for good. Call it after its undo step was taken and before it
 * leaves the scene. @param {any} root
 * @returns {any[]} shadowsInUse(root)
 */
export function lightsLeave(root) {
	const scene = /** @type {any} */ (get(globalScene));
	if (!scene || !root || noHold()) return [];
	/** @type {any[]} */
	const lights = [];
	root.traverseVisible((/** @type {any} */ o) => void (o.isLight && drawn(o, scene) && lights.push(o)));
	if (!lights.length) return shadowsInUse(root);
	const stand = standFor(lights); // (an undo may put `root` back)
	const strength = lights.map((l) => l.intensity);
	lights.forEach((l) => leaving.set(l, () => {})); // (put back = `again`)
	lights.forEach((l, i) =>
		// whatever still writes it (a light node that hands the maker's value back) is kept for later, the light stays dark
		Object.defineProperty(l, 'intensity', { configurable: true, enumerable: true, get: () => 0, set: (v) => void (strength[i] = v) })
	);
	// only the lights: what is below one is gone at once, a light below one stands here itself
	const below = lights.map((l) => l.children);
	lights.forEach((l, i) =>
		Object.defineProperty(l, 'children', { configurable: true, enumerable: true, get: () => (picture.drawing ? NONE : below[i]), set: (v) => void (below[i] = v) })
	);
	scene.add(stand);
	let back = false;
	let over = false;
	const end = () => {
		if (over) return;
		over = true;
		root.removeEventListener('added', again);
		scene.remove(stand);
		lights.forEach((l, i) => {
			leaving.delete(l);
			delete l.intensity;
			l.intensity = strength[i];
			delete l.children;
			l.children = below[i];
			if (back || !l.shadow?.map) return;
			l.shadow.dispose();
			l.shadow.map = null;
		});
	};
	/** the same object is put back (undo): it is a light like any other from this moment */
	const again = () => {
		back = true;
		end();
	};
	root.addEventListener('added', again);
	prepare({ open: (on) => void (stand.visible = !on), here: () => !over, taken: (list) => !lights.some((l) => list.includes(l)), end });
	return shadowsInUse(root);
}

/** nothing is below a hidden light in a picture @type {any[]} */
const NONE = [];

/** A light that was just hidden goes on being drawn, dark, until the programs without it are there. In the pictures only:
 * the light panel, a save and other people read what the maker set. @param {any} light @param {any} scene @param {boolean} self it was hidden itself, not something above it */
function fadeHidden(light, scene, self) {
	let open = false;
	let over = false;
	const kept = () => picture.drawing && !open;
	/** @type {Record<string, any>} what the pictures read instead */
	const dark = self ? { intensity: 0, visible: true, children: NONE } : { intensity: 0, children: NONE };
	/** @type {Record<string, any>} */
	const own = {};
	for (const key of Object.keys(dark)) {
		own[key] = light[key];
		Object.defineProperty(light, key, { configurable: true, enumerable: true, get: () => (kept() ? dark[key] : own[key]), set: (v) => void (own[key] = v) });
	}
	const stand = self ? null : standFor([light]);
	if (stand) {
		Object.defineProperty(stand, 'visible', { get: () => kept() && !shown(light, scene) }); // (shown again by an effect: drawn in its own place, once)
		scene.add(stand);
	}
	const end = () => {
		if (over) return;
		over = true;
		leaving.delete(light);
		if (stand) scene.remove(stand);
		for (const key of Object.keys(dark)) {
			delete light[key];
			light[key] = own[key];
		}
		if (inScene(light, scene) || !light.shadow?.map) return;
		light.shadow.dispose(); // deleted meanwhile
		light.shadow.map = null;
	};
	leaving.set(light, end);
	prepare({ open: (on) => void (open = on), here: () => !over, taken: (lights) => !lights.includes(light), end });
}

/** Show or hide an object, by a person, the AI, an undo or somebody else: the lights in it come and go with their programs. @param {any} object @param {boolean} on */
export function switchVisible(object, on) {
	if (!!object.visible === !!on) return;
	const scene = /** @type {any} */ (get(globalScene));
	const hold = !!scene && !noHold();
	/** @type {any[]} */
	const lights = [];
	const collect = () => object.traverseVisible((/** @type {any} */ o) => void (o.isLight && drawn(o, scene) && lights.push(o)));
	if (hold && !on) collect();
	object.visible = on;
	if (hold && on) collect();
	for (const light of lights) on ? holdLight(light) : fadeHidden(light, scene, light === object);
}

/** lights whose shadow is being switched, and what waits for the end of it @type {WeakMap<any, Map<any, () => void>>} */
const switching = new WeakMap();

/** Is the light's shadow being switched right now? Then `then` runs once when the pictures have the new value (`key` = whose it is).
 * @param {any} light @param {any} key @param {() => void} then */
export function whileSwitched(light, key, then) {
	switching.get(light)?.set(key, then);
	return switching.has(light);
}

/** A light's shadow on or off. @param {any} light @param {boolean} on */
export function switchShadow(light, on) {
	if (!!light.castShadow === !!on) return;
	const scene = get(globalScene);
	if (switching.has(light) || noHold() || !scene || !drawn(light, scene)) {
		light.castShadow = on; // (being switched already: the newest value counts at the end)
		return;
	}
	const was = light.castShadow;
	let is = on;
	let open = false;
	switching.set(light, new Map());
	Object.defineProperty(light, 'castShadow', { configurable: true, enumerable: true, get: () => (picture.drawing && !open ? was : is), set: (v) => void (is = v) });
	prepare({
		open: (o) => void (open = o),
		here: (s) => inScene(light, s),
		taken: () => true,
		end: () => {
			const after = switching.get(light);
			if (!after) return;
			switching.delete(light);
			delete light.castShadow;
			light.castShadow = is;
			after.forEach((f) => f());
		}
	});
}

/** @param {any} o @param {any} top is it visible as far as `top` says (its own switch left out) */
function under(o, top) {
	for (let p = o; p !== top && p.parent; ) if ((p = p.parent).visible === false) return false;
	return true;
}

/**
 * `next` comes in the place of `had` (both lists of objects): a light that is in both, by its id, stays the light it is
 * and takes the new values; the others leave and arrive with their programs. Call it before `had` leaves the scene.
 * @param {any[]} had @param {any[]} next its lights are exchanged in place, in the list itself too
 * @param {any} [root] stays what it is: whoever calls puts this very object into the scene
 */
function exchangeLights(had, next, root) {
	/** @type {Map<string, { light: any, top: any }>} */
	const here = new Map();
	for (const top of had) top.traverse((/** @type {any} */ o) => void (o.isLight && here.set(o.uuid, { light: o, top })));
	const walk = (/** @type {any} */ o, /** @type {any} */ top) => {
		const old = o.isLight && o !== root ? here.get(o.uuid) : null;
		if (old && old.light.type === o.type && !leaving.has(old.light) && under(old.light, old.top) === under(o, top)) {
			const { light } = old;
			const into = o.parent;
			const at = into ? into.children.indexOf(o) : next.indexOf(o);
			const left = takeLight(light, o) ?? [];
			light.removeFromParent();
			if (into) {
				o.removeFromParent();
				into.add(light);
				into.children.splice(at, 0, into.children.pop());
			} else next[at] = light;
			// what was below it and did not come again goes with the rest of the old ones
			if (left.length) had.push(...left);
			return;
		}
		if (o.isLight && o.visible && under(o, top)) holdLight(o);
		for (const child of o.children.slice()) walk(child, top);
	};
	for (const top of next.slice()) walk(top, top);
}

/**
 * An object comes in the place of the one that is here (a prefab update, an object sent again): its lights stay, leave or
 * arrive. Call it before the old one leaves the scene. (An object that is a light itself: takeLight first.)
 * @param {any} had @param {any} next @returns {any[]} shadows of `had` that are still drawn with (disposeTree `keep`)
 */
export function lightsReplace(had, next) {
	const old = [had];
	exchangeLights(old, [next], next);
	const keep = old.flatMap((o) => lightsLeave(o));
	had.children.push(...old.slice(1)); // (freed with it; add() would tell them they are back)
	return keep;
}

/**
 * A light that is here already comes again from another person (their light panel, a shadow, an undo of either sends the
 * whole light). It is written into the light that is here: a new object in its place would be another set of lights for
 * the Cinematic view, and a shadow switched there would be a new light here instead of a switch.
 * `next` gives its children away; a light among them that is here too stays, like this one. The children `light` had and
 * has no more are returned, out of the scene: whoever calls frees them (all but shadowsInUse).
 * @param {any} light @param {any} next @returns {any[] | null} null: not the same kind of light, nothing was written
 */
export function takeLight(light, next) {
	if (!light?.isLight || !next?.isLight || light.type !== next.type) return null;
	const had = light.children.slice();
	const come = next.children.slice();
	const visible = next.visible;
	next.visible = light.visible;
	next.remove(...come); // (some lights' copy() clones the children under new ids)
	const { shadow, target } = light;
	const on = next.castShadow;
	next.castShadow = light.castShadow;
	light.copy(next, false);
	if (target) light.target = target;
	if (shadow) {
		light.shadow = shadow; // its map and what the pictures keep for it
		for (const k of ['intensity', 'bias', 'normalBias', 'blurSamples']) shadow[k] = next.shadow[k];
		setOwnSoftness(shadow, /** @type {number} */ (ownSoftness(next.shadow)));
		// a directional light's reach is its own (a point's and a spot's follow the light)
		if (shadow.camera.isOrthographicCamera && next.shadow.camera.isOrthographicCamera) {
			for (const k of ['left', 'right', 'top', 'bottom', 'near', 'far', 'zoom']) shadow.camera[k] = next.shadow.camera[k];
			shadow.camera.updateProjectionMatrix();
		}
	}
	const size = cappedShadowSize(light.userData.shadowMapSize ?? next.shadow?.mapSize.x);
	if (shadow && shadow.mapSize.x !== size) {
		shadow.mapSize.set(size, size);
		shadow.map?.dispose();
		shadow.map = null;
	}
	switchShadow(light, on);
	exchangeLights(had, come);
	const gone = had.filter((/** @type {any} */ o) => !come.some((/** @type {any} */ c) => inScene(o, c))); // (it may be deeper in what came)
	gone.forEach(lightsLeave);
	light.remove(...gone);
	if (come.length) light.add(...come);
	switchVisible(light, visible);
	return gone;
}
