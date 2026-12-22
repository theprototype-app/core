import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects, globalCamera } from '../../src/stores/sceneStore';
import { sequences, activeSequence, createSequence, sequenceOf } from '../../src/lib/sequences';
import { normalizeTrack } from '../../src/lib/sequenceCore.js';
import { sampleCurve } from '../../src/lib/curveCore.js';
import { readShot } from '../../src/lib/cameraMoveLibrary.js';
import { addSavedMove } from '../../src/lib/cameraMoveRun.js';

// a rune file (no compiler here): the shot's camera is made the plain way, nothing is sent
vi.mock('../../src/lib/geometries.svelte.js', () => ({
	createGeometry: (/** @type {string} */ _c, /** @type {string} */ uuid) => {
		const c = new THREE.Object3D();
		c.uuid = uuid;
		c.userData.camera = { kind: 'perspective', fov: 50 };
		/** @type {any} */ (get(objectsGroup)).add(c);
	},
	sendCreated: () => true
}));

/** @type {THREE.Group} */
let group;
/** @type {any} */
let cam;
/** @type {any} */
let hero;
const box = (/** @type {string} */ name, /** @type {number[]} */ at, size = 1) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size));
	m.name = name;
	m.position.set(at[0], at[1], at[2]);
	group.add(m);
	return m;
};
const camera = (/** @type {number[]} */ at, /** @type {number[]} */ to) => {
	const c = new THREE.Object3D();
	c.userData.camera = { kind: 'perspective', fov: 40 };
	c.position.set(at[0], at[1], at[2]);
	c.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(c.position, new THREE.Vector3(...to), new THREE.Vector3(0, 1, 0)));
	group.add(c);
	return c;
};
const prop = (/** @type {any} */ o, /** @type {string} */ path, /** @type {string} */ type, /** @type {any[]} */ keys) => normalizeTrack({ kind: 'prop', target: o.uuid, path, type, keys });
/** a sequence with one shot @param {any[]} tracks @param {any} [item] */
function shot(tracks, item = {}) {
	const id = createSequence('S', { duration: 10, tracks: [normalizeTrack({ kind: 'camera', items: [{ id: 'shot', t: 1, dur: 4, camera: cam.uuid, ...item }] }), ...tracks] });
	return /** @type {any} */ (readShot(id, 'shot'));
}
const slide = () => prop(cam, 'position', 'vec3', [{ t: 1, v: [0, 1, 6] }, { t: 5, v: [2, 1, 4] }]);

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(/** @type {any} */ (group));
	selectedObjects.set([]);
	sequences.set({});
	activeSequence.set(null);
	hero = box('Hero', [0, 0.5, 0]);
	box('Ground', [0, -10, 0], 20);
	cam = camera([0, 1, 6], [0, 0.5, 0]);
});

describe('reading a shot off the Timeline', () => {
	it('is kept around the selected object; a selected camera does not count', () => {
		const other = box('Other', [3, 0.5, 0]);
		selectedObjects.set(/** @type {any} */ ([other.uuid]));
		expect(shot([slide()])).toMatchObject({ about: 'Other', picked: true });
		selectedObjects.set(/** @type {any} */ ([cam.uuid]));
		expect(shot([slide()])).toMatchObject({ about: 'Hero', picked: false, move: { fov: 40, seconds: 4 } });
	});
	it('plain keys stay as many as they were', () => {
		expect(shot([slide()]).move.position.length).toBe(2);
	});
	it('a glide between two cameras, single-axis tracks and a moving parent are read off the poses', () => {
		selectedObjects.set(/** @type {any} */ ([hero.uuid]));
		const end = camera([4, 2, 3], [0, 0.5, 0]);
		const r = Math.hypot(1, 1, 1) / 2;
		const last = (/** @type {any} */ m) => m.position[m.position.length - 1].v.map((/** @type {number} */ x) => x * r);
		const glide = shot([], { to: end.uuid });
		expect(glide.move.position.length).toBeGreaterThan(2);
		for (const [i, x] of [4, 1.5, 3].entries()) expect(last(glide.move)[i]).toBeCloseTo(x, 1);
		const axis = shot([prop(cam, 'position.x', 'number', [{ t: 1, v: 0 }, { t: 5, v: 3 }])]);
		for (const [i, x] of [3, 0.5, 6].entries()) expect(last(axis.move)[i]).toBeCloseTo(x, 1);
		const rig = new THREE.Group();
		group.add(rig);
		rig.add(cam);
		const moved = shot([prop(rig, 'position', 'vec3', [{ t: 1, v: [0, 0, 0] }, { t: 5, v: [0, 2, 0] }])]);
		for (const [i, x] of [0, 2.5, 6].entries()) expect(last(moved.move)[i]).toBeCloseTo(x, 1);
		// the scene is only read
		expect(cam.position.toArray()).toEqual([0, 1, 6]);
	});
	it('says why a shot cannot be saved', () => {
		expect(shot([]).error).toMatch(/does not move/);
		expect(shot([slide()], { camera: '' }).error).toMatch(/no camera yet/);
		expect(shot([slide()], { camera: 'gone' }).error).toMatch(/not in the scene/);
		cam.userData.constraints = [{ id: 'a', kind: 'copy', mute: false, weight: 1 }];
		expect(shot([slide()]).error).toMatch(/constraint/);
		cam.userData.constraints = null;
		cam.userData.camera.kind = 'orthographic';
		expect(shot([slide()]).error).toMatch(/perspective/);
		cam.userData.camera.kind = 'perspective';
		cam.rotation.set(1.2, 0, 0);
		expect(shot([slide()]).error).toMatch(/does not look at an object/);
	});
	it('used from the Timeline: a camera and ordinary tracks, once round the selected object', async () => {
		const { move } = shot([slide()]);
		const id = /** @type {string} */ (get(activeSequence));
		const house = box('House', [20, 1, 0], 2);
		selectedObjects.set(/** @type {any} */ ([house.uuid]));
		const eye = new THREE.PerspectiveCamera();
		eye.position.set(40, 3, 0);
		globalCamera.set(/** @type {any} */ (eye));
		const made = /** @type {any} */ (await addSavedMove({ name: 'Swoop', move, duration: 2, t: 6 }));
		const seq = /** @type {any} */ (sequenceOf(id));
		expect(made).toMatchObject({ sequence: id, end: 8 });
		const item = seq.tracks[0].items.find((/** @type {any} */ i) => i.id === made.item);
		expect(item).toMatchObject({ t: 6, dur: 2 });
		const mine = seq.tracks.filter((/** @type {any} */ t) => t.target === item.camera);
		expect(mine.map((/** @type {any} */ t) => t.path)).toEqual(['position', 'quaternion']);
		const end = sampleCurve('vec3', mine[0].keys, 8);
		// (2, 0.5, 4) from the hero, twice as large, a quarter further round
		for (const [i, x] of [28, 2, -4].entries()) expect(end[i]).toBeCloseTo(x, 3);
		const made3d = /** @type {any} */ (group.getObjectByProperty('uuid', item.camera));
		expect(made3d.name).toBe('Swoop camera');
		expect(made3d.userData.camera.fov).toBe(40);
	});
});
