import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { topOf } from '../../src/lib/weather/wetRuntime.js';

/** @param {any} geometry @param {[number, number, number]} at @param {number} [size] */
function mesh(geometry, at, size = 1) {
	const m = new THREE.Mesh(geometry);
	m.position.set(...at);
	m.scale.setScalar(size);
	m.updateMatrixWorld(true);
	return m;
}
const near = (/** @type {number[]} */ got, /** @type {number[]} */ want) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 5));

describe('where an object is asked whether a roof is over it', () => {
	it('a big head: on its crown, not in its middle, where it is its own roof', () => near(topOf(mesh(new THREE.SphereGeometry(1, 16, 12), [3, 2, -1], 0.5)), [3, 2.5, -1]));
	it('a figure whose origin lies at its feet: on top of it', () => near(topOf(mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3).translate(0, 0.9, 0), [0, 0, 4])), [0, 1.8, 4]));
	it('lying on its side: the side that is up now', () => {
		const m = mesh(new THREE.BoxGeometry(0.5, 1.8, 0.3).translate(0, 0.9, 0), [0, 1, 0]);
		m.rotation.z = Math.PI / 2;
		m.updateMatrixWorld(true);
		near(topOf(m), [-0.9, 1.25, 0]);
	});
	/** a head of 25 cm at 1.7 m and other parts, in one character @param {any[]} parts */
	const character = (...parts) => {
		const head = mesh(new THREE.SphereGeometry(0.125, 16, 12), [0, 1.7, 0]);
		new THREE.Group().add(head, ...parts);
		return head;
	};
	it('a hat is worn, not a roof: also a tall one with a feather on it, also as a child of the head', () => {
		const hat = () => mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.5), [0, 2.05, 0]), feather = mesh(new THREE.BoxGeometry(0.05, 0.4, 0.05), [0, 2.5, 0]);
		near(topOf(character(hat())), [0, 2.3, 0]);
		near(topOf(character(feather, hat())), [0, 2.7, 0]);
		const head = mesh(new THREE.SphereGeometry(0.125, 16, 12), [0, 1.7, 0]);
		head.add(mesh(new THREE.CylinderGeometry(0.1, 0.2, 0.5), [0, 0.35, 0]));
		head.updateMatrixWorld(true);
		near(topOf(head), [0, 2.3, 0]);
	});
	it('a body under the head and an arm beside it change nothing', () => near(topOf(character(mesh(new THREE.BoxGeometry(0.5, 1.5, 0.3), [0, 0.8, 0]), mesh(new THREE.BoxGeometry(0.1, 0.8, 0.1), [0.4, 2, 0]))), [0, 1.825, 0]));
	it('an umbrella over the head and a house around it are roofs, in the same group too', () => {
		near(topOf(character(mesh(new THREE.CylinderGeometry(0.1, 0.6, 0.2), [0, 2.2, 0]))), [0, 1.825, 0]);
		near(topOf(character(mesh(new THREE.BoxGeometry(5, 3, 5), [0, 1.5, 0]))), [0, 1.825, 0]);
	});
	it('things that only lie in the scene are nobody\'s part', () => {
		const head = character(mesh(new THREE.BoxGeometry(2, 0.5, 2), [0, 2.05, 0]));
		near(topOf(head, head.parent), [0, 1.825, 0]);
	});
	it('a coat that is a group of parts: on top of them, not at the feet where the group stands', () => {
		const coat = new THREE.Group();
		coat.add(mesh(new THREE.BoxGeometry(1, 0.8, 2), [0, 1, 0]), mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), [0, 1.3, 0.7]));
		coat.position.set(4, 0, 0);
		coat.updateMatrixWorld(true);
		near(topOf(coat), [4, 1.6, 0]);
	});
	it('nothing to measure: its origin', () => {
		const g = new THREE.Group();
		g.position.set(1, 2, 3);
		g.updateMatrixWorld(true);
		near(topOf(g), [1, 2, 3]);
		near(topOf(mesh(new THREE.BufferGeometry(), [1, 2, 3])), [1, 2, 3]);
	});
});
