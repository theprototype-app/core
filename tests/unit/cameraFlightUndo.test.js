// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A camera flown from its preview is one undo step: Undo puts it back, Redo flies it again, others follow.
import { it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const H = await import('../../src/lib/history.js');
await import('../../src/lib/objectActions.js');
const C = await import('../../src/lib/cameraPreview.js');

it('undo and redo of a camera flight', () => {
	const sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	const cam = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	cam.userData.camera = { fov: 50 };
	cam.position.set(1, 2, 3);
	cam.rotation.set(0, 0.5, 0);
	const group = new THREE.Group();
	group.add(cam);
	objectsGroup.set(group);
	H.undoStack.set([]);
	C.cameraPreview.set({ uuid: cam.uuid, controlling: false });
	C.toggleCameraControl();
	cam.position.set(9, 9, 9);
	cam.rotation.set(0.1, 1, 0);
	C.toggleCameraControl();
	const place = () => [cam.position.toArray(), cam.rotation.toArray().slice(0, 3)];
	expect(get(H.undoStack)).toHaveLength(1);
	sent.length = 0;
	H.undo();
	expect(place()).toEqual([[1, 2, 3], [0, 0.5, 0]]);
	expect(sent.find((m) => m.type === 'move')).toMatchObject({ uuid: cam.uuid, pos: [1, 2, 3], rot: [0, 0.5, 0] });
	H.redo();
	expect(place()).toEqual([[9, 9, 9], [0.1, 1, 0]]);
});
