// prepare-at-once: THE SET OF LIGHTS CHANGES, the picture does not stop for it.
//
// Both renderers build the lights into every lit program (how many of each kind, which cast a shadow; the Cinematic view:
// which ones), so one light more, one less or one more shadow asks for ALL of them again, in the frame that first draws
// it: 1 to 4.5 s without a picture in a scene with hair or fur. So the DRAWING keeps the set it has until
// render/lightArrival.js (lazy) has made the programs of the new one beside it. The scene itself changes at once: what a
// save, an undo, the Inspector and other people read is never held.
//   more   (holdLight)    : both renderers ask `layers.test`, which answers no for the new light;
//   less   (lightsLeave)  : the light that went is still drawn, at strength 0: it is dark at once, the set is the same;
//   shadow (switchShadow) : `castShadow` answers the old value while a picture is drawn, the new one to everybody else.
// Boot path: small, the work is in the lazy half.
import { Layers, Object3D } from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../../stores/sceneStore';
import { frameExact } from '../recording/recordingStores.js';
import { loading } from '../sceneLoader';
import { picture } from './view.js';

/** @typedef {{ open: (on: boolean) => void, here: (scene: any) => boolean, taken: (lights: any[]) => boolean, end: () => void }} LightChange
 * `open`: does the set count as changed right now; `here`: is it still wanted; `taken`: does this list of lights show it; `end`: the pictures have it for good (again = nothing) */

/** a scene that opens brings its lights together; a video made frame by frame waits for every frame */
const noHold = () => loading() || get(frameExact);

/** @param {any} light @param {any} scene is it in the pictures now */
function drawn(light, scene) {
	if (Object.hasOwn(light.layers, 'test')) return false; // still held itself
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
	if (noHold() || leaving.has(light)) return; // (one that is still drawn as it leaves: the pictures have its programs)
	let open = false;
	light.layers.test = function (/** @type {any} */ l) {
		return open && Layers.prototype.test.call(this, l);
	};
	prepare({
		open: (on) => void (open = on),
		here: (scene) => inScene(light, scene),
		taken: (lights) => lights.includes(light),
		end: () => void delete light.layers.test
	});
}

/** The lights in `root`, before an undo or redo puts it back. @param {any} root */
export function lightsReturn(root) {
	root?.traverseVisible?.((/** @type {any} */ o) => void (o.isLight && holdLight(o)));
}

/** lights that left and are still drawn, dark @type {WeakSet<any>} */
const leaving = new WeakSet();

/**
 * The lights in `root`, which is about to be removed for good. Call it after its undo step was taken and before it
 * leaves the scene. @param {any} root
 * @returns {any[]} their shadows: the pictures use them a moment longer, whoever frees `root` leaves them alone (disposeTree `keep`)
 */
export function lightsLeave(root) {
	const scene = /** @type {any} */ (get(globalScene));
	if (!scene || !root || noHold()) return [];
	/** @type {any[]} */
	const lights = [];
	root.traverseVisible((/** @type {any} */ o) => void (o.isLight && drawn(o, scene) && lights.push(o)));
	if (!lights.length) return [];
	// They stand in a list of the scene without being anybody's child: `root` stays whole, an undo may put it back.
	const stand = new Object3D();
	stand.name = 'lights-leaving';
	stand.userData.local = stand.userData.localOnly = true;
	stand.children = lights;
	stand.updateMatrixWorld = stand.updateWorldMatrix = () => {}; // where they were
	const strength = lights.map((l) => l.intensity);
	lights.forEach((l) => leaving.add(l));
	lights.forEach((l, i) =>
		// whatever still writes it (a light node that hands the maker's value back) is kept for later, the light stays dark
		Object.defineProperty(l, 'intensity', { configurable: true, enumerable: true, get: () => 0, set: (v) => void (strength[i] = v) })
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
	return lights.map((l) => l.shadow).filter(Boolean);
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
