// @ts-nocheck
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { lightElement } from '../../src/lib/lightParams.js';

const placed = (element) => new THREE.ObjectLoader().parse(element).position.toArray();

describe('a light on the wire', () => {
	it('carries the place it has now, not the one of the last drawn frame', () => {
		const light = new THREE.PointLight('#ffc26a', 5, 8);
		light.position.set(2, 0.4, 2);
		expect(placed(light.toJSON())).toEqual([0, 0, 0]); // three writes the stored matrix
		expect(placed(lightElement(light))).toEqual([2, 0.4, 2]);
	});
	it('inside a group it carries its place in the group', () => {
		const lamp = new THREE.Group();
		lamp.position.set(2, 0, 2);
		const light = new THREE.PointLight();
		lamp.attach(light); // keeps the world place: [-2, 0, -2] in the lamp
		light.position.set(0, 0.19, 0);
		expect(placed(lightElement(light))).toEqual([0, 0.19, 0]);
	});
	it('a light that keeps its own matrix is sent with it', () => {
		const light = new THREE.PointLight();
		light.matrixAutoUpdate = false;
		light.matrix.setPosition(1, 2, 3);
		expect(lightElement(light).object.matrix.slice(12, 15)).toEqual([1, 2, 3]);
	});
});
