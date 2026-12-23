// @ts-nocheck (plain meshes in a real group stand in for a scene)
// What stands near an object (meshBake.js): what contact paint and soft shading read, and what they leave out.
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { nearbyMeshes, contactGrid, measureVertexAo, settleCloth, meshBakeRunning, setMeshBakeWorker } from '../../src/lib/meshBake.js';

const box = (x, y, z, seg = 1) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, seg, seg, seg), new THREE.MeshStandardMaterial());
	m.position.set(x, y, z);
	return m;
};
const scene = (...meshes) => {
	const g = new THREE.Group();
	g.add(...meshes);
	g.updateMatrixWorld(true);
	objectsGroup.set(g);
	return meshes;
};
afterEach(() => {
	setMeshBakeWorker(null);
	vi.useRealTimers();
	objectsGroup.set(undefined);
});

describe('nearbyMeshes and contactGrid', () => {
	it('takes what is within reach, not itself, not hidden or far things', () => {
		const [a, touching, far, hidden] = scene(box(0, 0, 0), box(1.01, 0, 0), box(5, 0, 0), box(0, 1, 0));
		hidden.visible = false;
		expect(nearbyMeshes(a, 0.05)).toEqual([touching]);
		expect(nearbyMeshes(far, 0.05)).toEqual([]);
	});
	it('answers distances in the object\'s own space, also when it is scaled', () => {
		const [a] = scene(box(0, 0, 0), box(1.6, 0, 0));
		a.scale.setScalar(2);
		a.parent.updateMatrixWorld(true);
		const g = contactGrid(a, 0.5); // a's right face is at x = 1, the other's left face at 1.1
		expect(g.near([0.5, 0, 0], 0.25)).toBeCloseTo(0.05);
		expect(g.near([-0.5, 0, 0], 0.25)).toBe(Infinity);
	});
	it('stops by the clock', () => {
		const [a] = scene(box(0, 0, 0), box(1.01, 0, 0));
		const g = contactGrid(a, 0.1);
		g.near([0.5, 0, 0], 0.1); // the clock starts here, not when the grid is made
		const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 60000);
		for (let i = 0; i < 300; i++) g.near([0.5, 0, 0], 0.1);
		now.mockRestore();
		expect(g.work).toBe(Infinity);
	});
});

describe('jobs in a worker', () => {
	const dead = () => ({ postMessage() {}, terminate: vi.fn() });
	it('a job past its time is ended and says nothing changed', async () => {
		const [a] = scene(box(0, 0, 0, 12));
		const w = dead();
		setMeshBakeWorker(() => w);
		const r = await measureVertexAo(a.uuid, { ms: 20 });
		expect(r.error).toMatch(/too long/);
		expect(w.terminate).toHaveBeenCalled();
		expect(meshBakeRunning()).toBe(false);
	});
	it('a cloth moved while it settles is refused, not put in the wrong place', async () => {
		const [a] = scene(box(0, 3, 0, 12));
		const w = { terminate() {}, postMessage(job) {
			a.position.x += 1;
			queueMicrotask(() => w.onmessage({ data: { result: { position: job.target.position.slice(), points: 1 } } }));
		} };
		setMeshBakeWorker(() => w);
		expect((await settleCloth(a.uuid)).error).toMatch(/moved/);
	});
	it('a plain box is too coarse and is marked so', async () => {
		const [a] = scene(box(0, 0, 0));
		expect(await measureVertexAo(a.uuid)).toMatchObject({ coarse: true });
	});
});
