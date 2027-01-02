import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { skinParts } from '../../src/lib/weather/wetSkin.js';

const SKIN = '#c99a78';
/** @param {string} color @param {any} [more] */
function part(color, { size = 1, ...more } = {}) {
	const m = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), new THREE.MeshStandardMaterial({ color, ...more }));
	m.updateMatrixWorld(true);
	return m;
}
function head(color = SKIN, more = {}) {
	const m = part(color, more);
	m.userData.hair = { length: 0.4 };
	return m;
}
/** @param {any[]} parts */
function character(...parts) {
	const g = new THREE.Group();
	g.add(...parts);
	return g;
}
/** @param {any[]} things */
const scene = (...things) => character(...things);

describe('which parts of a character are skin', () => {
	it('a neck in the colour of the head, also a little lighter or darker', () => {
		const [neck, face] = [part(SKIN), part('#bf9070')];
		expect([...skinParts(scene(character(head(), neck, face)))]).toEqual([neck, face]);
	});
	it('not the head itself, a shirt, cloth, metal or the ground', () => {
		const others = [part('#3a62a8'), part('#ffffff'), part('#6b4a30'), part(SKIN, { metalness: 1 }), part(SKIN, { size: 20 })];
		const cloth = new THREE.Mesh(new THREE.SphereGeometry(1), new THREE.MeshPhysicalMaterial({ color: SKIN, sheen: 1 }));
		expect(skinParts(scene(character(head(), cloth, ...others))).size).toBe(0);
	});
	it('nobody where no hair grows, and not what stands by itself beside the head', () => {
		expect(skinParts(scene(character(part(SKIN), part(SKIN)))).size).toBe(0);
		expect(skinParts(scene(head(), part(SKIN))).size).toBe(0);
	});
	it('each character by its own skin', () => {
		const [pale, dark] = [part('#f0d0b8'), part('#5a3825')];
		expect([...skinParts(scene(character(head('#f0d0b8'), pale), character(head('#5a3825'), dark, part('#f0d0b8'))))]).toEqual([pale, dark]);
	});
	it('reads the picture where a part lies in it: a neck and a shirt on one picture', () => {
		// left half skin, right half blue
		const data = new Uint8ClampedArray(64 * 64 * 4);
		for (let i = 0; i < 64 * 64; i++) data.set(i % 64 < 32 ? [201, 154, 120, 255] : [58, 98, 168, 255], i * 4);
		const map = new THREE.Texture();
		const lay = (/** @type {any} */ m, /** @type {number} */ from, /** @type {number} */ wide) => {
			const uv = m.geometry.attributes.uv;
			for (let i = 0; i < uv.count; i++) uv.setX(i, from + 0.02 + (uv.getX(i) % 1) * wide);
			return m;
		};
		const parts = [lay(head('#ffffff', { map }), 0, 0.4), lay(part('#ffffff', { map }), 0, 0.4), lay(part('#ffffff', { map }), 0.5, 0.4), lay(part('#ffffff', { map }), 0, 0.9)];
		expect([...skinParts(scene(character(...parts)), () => ({ data }))]).toEqual([parts[1]]);
		expect(skinParts(scene(character(...parts)), () => null).size).toBe(0); // a picture nobody can read
	});
});
