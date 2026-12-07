// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// edit-cat-squares (1.93 owner report, OPPO Find N6, Edit mode): the tiny-object dot is for an object that
// has NO SIZE LEFT (scaled or animated to nothing), never for a small part of a model that is merely far away.
// The first rule ("under 8 css px") put a flat 14 px square over a cat's head, ears, eyes and paws.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';

const { wantsTinyDot, DOT_DEVICE_PX, DOT_WORLD_MAX, updateTinyMarkers, tinyMarkerCount, disposeTinyMarkers } = await import('../../src/lib/tinyMarkers.js');
const { objectsGroup, globalScene, globalCamera, globalRenderer } = await import('../../src/stores/sceneStore');

/** projected css px of a world size at a distance, the way tinyMarkers measures it */
const projected = (size, distance, height, fov = 50) => size / ((2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2) * distance) / height);

describe('wantsTinyDot: collapsed, not far away', () => {
	it('the cat parts of the report get no dot (6 cm ear, 9 m away, phone 412x915 at DPR 2.6)', () => {
		const px = projected(0.06, 9, 915);
		expect(px).toBeGreaterThan(2);
		expect(px).toBeLessThan(8); // the OLD rule dotted this
		expect(wantsTinyDot(0.06, px, 2.6)).toBe(false);
	});
	it('...nor on the unfolded 790x900 view, nor at DPR 1', () => {
		expect(wantsTinyDot(0.06, projected(0.06, 9, 900), 2.6)).toBe(false);
		expect(wantsTinyDot(0.06, projected(0.06, 9, 900), 1)).toBe(false);
	});
	it('a small part seen from very far (sub-pixel on screen) is far, not lost: still no dot', () => {
		const px = projected(0.03, 200, 915);
		expect(px * 2.6).toBeLessThan(DOT_DEVICE_PX);
		expect(wantsTinyDot(0.03, px, 2.6)).toBe(false);
	});
	it('an object scaled to nothing gets the dot (zero, and the 0.5 mm box of interact-clean-view)', () => {
		expect(wantsTinyDot(0, 0, 2.6)).toBe(true);
		expect(wantsTinyDot(0.0005, projected(0.0005, 5, 915), 2.6)).toBe(true);
		expect(wantsTinyDot(0.0005, projected(0.0005, 5, 720), 1)).toBe(true);
	});
	it('a collapsed object that still draws a few device pixels (camera right on it) needs no dot', () => {
		const px = projected(0.004, 0.2, 915);
		expect(px * 2.6).toBeGreaterThan(DOT_DEVICE_PX);
		expect(wantsTinyDot(0.004, px, 2.6)).toBe(false);
	});
	it('the world limit is exclusive and bad numbers never dot', () => {
		expect(wantsTinyDot(DOT_WORLD_MAX, 0.1, 1)).toBe(false);
		expect(wantsTinyDot(NaN, 0.1, 1)).toBe(false);
		expect(wantsTinyDot(0.001, NaN, 1)).toBe(false);
		expect(wantsTinyDot(0.001, 0.5, 0)).toBe(true); // no ratio reads as 1
	});
});

describe('updateTinyMarkers on a real scene graph', () => {
	const stage = (pixelRatio, width, height) => {
		const scene = new THREE.Scene();
		const group = new THREE.Group();
		scene.add(group);
		const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 500);
		camera.position.set(0, 1, 9);
		camera.updateMatrixWorld(true);
		globalScene.set(scene);
		objectsGroup.set(group);
		globalCamera.set(camera);
		globalRenderer.set({ domElement: { clientHeight: height }, getPixelRatio: () => pixelRatio });
		return { scene, group };
	};
	const part = (group, size, at, scale = 1) => {
		const mesh = new THREE.Mesh(new THREE.SphereGeometry(size / 2, 8, 6), new THREE.MeshBasicMaterial());
		mesh.position.set(...at);
		mesh.scale.setScalar(scale);
		group.add(mesh);
		return mesh;
	};

	it('a cat of small spheres draws NO dots; one part scaled to nothing draws exactly one, round', () => {
		for (const [ratio, w, hgt] of [[2.6, 412, 915], [2.6, 790, 900], [1, 1280, 720]]) {
			disposeTinyMarkers();
			const { scene, group } = stage(ratio, w, hgt);
			part(group, 0.4, [0, 0.2, 0]); // body
			part(group, 0.12, [0, 0.5, 0]); // head
			part(group, 0.05, [-0.05, 0.58, 0]); // ears
			part(group, 0.05, [0.05, 0.58, 0]);
			part(group, 0.02, [-0.03, 0.52, 0.06]); // eyes
			part(group, 0.02, [0.03, 0.52, 0.06]);
			const paw = part(group, 0.06, [0.1, 0.03, 0.1]);
			updateTinyMarkers();
			expect(tinyMarkerCount(), `${w}x${hgt}@${ratio}`).toBe(0);
			paw.scale.setScalar(0);
			updateTinyMarkers();
			expect(tinyMarkerCount(), `${w}x${hgt}@${ratio} collapsed`).toBe(1);
			const layer = scene.getObjectByName('tiny-object-markers');
			expect(layer.parent).toBe(scene); // scene root: never synced or saved
			const shader = { fragmentShader: 'void main() {\n#include <clipping_planes_fragment>\n}' };
			layer.material.onBeforeCompile(shader);
			expect(shader.fragmentShader).toMatch(/gl_PointCoord[^;]*> 0\.5 \) discard/);
		}
		disposeTinyMarkers();
	});
});
