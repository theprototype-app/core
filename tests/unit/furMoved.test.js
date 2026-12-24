// @ts-nocheck: plain fixtures
// A coat on a face that moves (furMoved.js): how far each corner has gone, as the shapes that are on add up.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { hasShapes, movedCorners } from '../../src/lib/fur/furMoved.js';

const one = { x: 1, y: 1, z: 1 };
/** five corners in a row; blink moves the second, snarl the second and the fourth @param {boolean} relative */
function face(relative = true) {
	const base = [0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0];
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(base, 3));
	const shape = (moves) => new THREE.Float32BufferAttribute(base.map((b, i) => (relative ? 0 : b) + (moves[i] ?? 0)), 3);
	g.morphAttributes.position = [shape({ 4: 1 }), shape({ 3: 0.5, 11: 2 })];
	g.morphTargetsRelative = relative;
	return g;
}
const at = (m, v) => [...m.texture.image.data.slice(v * 4, v * 4 + 3)];

describe('how far a face has moved its fur', () => {
	it.each([true, false])('shapes add up by their weight, and let go again (relative %s)', (relative) => {
		const m = movedCorners(face(relative), one);
		expect(m.texture.image.width * m.texture.image.height).toBeGreaterThanOrEqual(5);
		expect(m.follow([0, 0])).toBe(false);
		expect(m.follow([1, 0.5])).toBe(true);
		expect([0, 1, 2, 3, 4].map((v) => at(m, v))).toEqual([[0, 0, 0], [0.25, 1, 0], [0, 0, 0], [0, 0, 1], [0, 0, 0]]);
		const { version } = m.texture;
		expect(m.follow([1, 0.5])).toBe(false); // nothing new: nothing is sent to the card
		expect(m.texture.version).toBe(version);
		expect(m.follow([0, 1])).toBe(true);
		expect(at(m, 1)).toEqual([0.5, 0, 0]);
		m.follow([0, 0]);
		expect([...m.texture.image.data].every((x) => x === 0)).toBe(true);
	});
	it('goes in the space of the coat, and takes no number that is none', () => {
		const g = face();
		g.morphAttributes.position[1].setX(3, NaN);
		const m = movedCorners(g, { x: 1, y: 0.5, z: 1 });
		m.follow([1, NaN]);
		expect(at(m, 1)).toEqual([0, 0.5, 0]);
		m.follow([0, 1]);
		expect(at(m, 3)).toEqual([0, 0, 0]);
		expect(m.follow(undefined)).toBe(true);
	});
	it('a mesh without shapes has none', () => {
		expect([hasShapes(face()), hasShapes(new THREE.BoxGeometry())]).toEqual([true, false]);
	});
});
