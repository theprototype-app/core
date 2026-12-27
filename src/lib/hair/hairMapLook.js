// What the hair's shaders read of the colours by hand (hairMap.js): one small picture an object. Lazy: hairRuntime.js asks for it
// when a record has a map, hairMapActions.js when somebody colours one.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { emptyMap, readMap, PLACES, STEPS } from './hairMap.js';

/** @typedef {'map' | 'glitter'} Field which of a record's maps */
/** the object with the record -> its picture, the colours' and the glitter's @type {Record<Field, WeakMap<any, { text: string | null, at: number, texture: any, live: boolean }>>} */
const all = { map: new WeakMap(), glitter: new WeakMap() };

/** @param {any} holder @param {Field} field */
function lookOf(holder, field) {
	const looks = all[field];
	let e = looks.get(holder);
	if (!e) {
		const texture = new THREE.DataTexture(new Uint8Array(PLACES * PLACES * STEPS * 4), PLACES, PLACES * STEPS);
		texture.magFilter = texture.minFilter = THREE.LinearFilter;
		texture.needsUpdate = true;
		looks.set(holder, (e = { text: null, at: 0.5, texture, live: false }));
	}
	return e;
}

/** @param {{ at: number, texture: any }} e @param {import('./hairMap.js').HairMap} map */
function draw(e, map) {
	const to = e.texture.image.data, from = map.rgba;
	// times how much of it there is: between a coloured place and a bare one it fades, it does not go dark
	for (let i = 0; i < to.length; i += 4) {
		const a = from[i + 3];
		for (let k = 0; k < 3; k++) to[i + k] = Math.round((from[i + k] * a) / 255);
		to[i + 3] = a;
	}
	e.at = map.at;
	e.texture.needsUpdate = true;
}

/** The picture of a record's map, read only when it is another one; null = no colours, or no map @param {any} holder @param {string | null} text @param {Field} [field] */
export function mapLook(holder, text, field = 'map') {
	const e = all[field].get(holder);
	if (e?.live) return e;
	if (!text) return null;
	const own = lookOf(holder, field);
	if (own.text !== text) {
		own.text = text;
		draw(own, readMap(text) ?? emptyMap());
	}
	return own;
}

/** A stroke that is being drawn on this screen: its map is shown as it is, whatever the record says meanwhile @param {any} holder @param {import('./hairMap.js').HairMap} map @param {Field} [field] */
export function showLive(holder, map, field = 'map') {
	const e = lookOf(holder, field);
	const first = !e.live;
	e.live = true;
	draw(e, map);
	return first;
}
/** @param {any} holder @param {Field} [field] */
export function endLive(holder, field = 'map') {
	const e = all[field].get(holder);
	if (e) [e.live, e.text] = [false, null];
}
