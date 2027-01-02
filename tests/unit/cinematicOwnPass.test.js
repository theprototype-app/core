// The effects pass walks only what it draws (a second walk of the whole scene cost over a millisecond in a town), and that
// must leave out what the scene would have left out: a hidden group's particles, a twin whose source was taken away.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { shownIn } from '../../src/lib/cinematic/pipeline.js';

describe('what an own pass draws', () => {
	const scene = new THREE.Scene();
	const group = new THREE.Group();
	const twin = new THREE.Mesh();
	group.add(twin);
	scene.add(group);
	it('in the scene and shown', () => expect(shownIn(twin, scene)).toBe(true));
	it('not in a hidden group', () => {
		group.visible = false;
		expect(shownIn(twin, scene)).toBe(false);
		group.visible = true;
	});
	it('not when its source left the scene', () => {
		group.removeFromParent();
		expect(shownIn(twin, scene)).toBe(false);
	});
});
