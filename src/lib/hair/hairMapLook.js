// What the hair's shaders read of the colours by hand (hairMap.js): one small picture an object. Lazy: hairRuntime.js asks for it
// when a record has a map, hairMapActions.js when somebody colours one.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { anyIn, emptyMap, readMap, LAYERS, PLACES, STEPS } from './hairMap.js';

/** the object with the record -> its picture @type {WeakMap<any, { text: string | null, at: number, texture: any, live: boolean, more: number, of?: any }>} more = 0: one layer, else 1 + how wide its tresses are */
const looks = new WeakMap();

/** @param {any} holder */
function lookOf(holder) {
	let e = looks.get(holder);
	if (!e) {
		const texture = new THREE.DataTexture(new Uint8Array(PLACES * PLACES * STEPS * LAYERS.length * 4), PLACES, PLACES * STEPS * LAYERS.length);
		texture.magFilter = texture.minFilter = THREE.LinearFilter;
		texture.needsUpdate = true;
		looks.set(holder, (e = { text: null, at: 0.5, texture, live: false, more: 0 }));
	}
	return e;
}

/** @param {{ at: number, texture: any, more: number, of?: any }} e @param {import('./hairMap.js').HairMap} map @param {number[]} [layers] only these are others than when it was drawn last */
function draw(e, map, layers) {
	const to = e.texture.image.data, from = map.rgba, size = to.length / LAYERS.length;
	// times how much of it there is: between a coloured place and a bare one it fades, it does not go dark
	for (const l of (e.of === map && layers) || LAYERS.keys())
		for (let i = l * size, end = i + size; i < end; i += 4) {
			const a = from[i + 3];
			for (let k = 0; k < 3; k++) to[i + k] = Math.round((from[i + k] * a) / 255);
			to[i + 3] = a;
		}
	e.of = map;
	e.at = map.at;
	e.more = LAYERS.some((_, l) => l && anyIn(map, l)) ? 1 + map.wide : 0;
	e.texture.needsUpdate = true;
}

/** The picture of a record's map, read only when it is another one; null = no colours, or no map @param {any} holder @param {string | null} text */
export function mapLook(holder, text) {
	const e = looks.get(holder);
	if (e?.live) return e;
	if (!text) return null;
	const own = lookOf(holder);
	if (own.text !== text) {
		own.text = text;
		draw(own, readMap(text) ?? emptyMap());
	}
	return own;
}

/** A stroke that is being drawn on this screen: its map is shown as it is, whatever the record says meanwhile @param {any} holder @param {import('./hairMap.js').HairMap} map @param {number[]} [layers] the ones the stroke is on */
export function showLive(holder, map, layers) {
	const e = lookOf(holder);
	const first = !e.live;
	e.live = true;
	draw(e, map, first ? undefined : layers);
	return first;
}
/** @param {any} holder */
export function endLive(holder) {
	const e = looks.get(holder);
	if (e) [e.live, e.text, e.of] = [false, null, null];
}
