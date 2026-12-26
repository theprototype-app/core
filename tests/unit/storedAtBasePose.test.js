// @ts-nocheck: scene fixtures built ad hoc
// A clip or a motion only SHOWS another pose: what is stored of the object is the pose it was given.
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
const hk = vi.hoisted(() => ({ disk: new Map(), refuse: false }));
vi.mock('../../src/lib/commandsHandler.svelte', async () => ({ clearSceneLocal: () => {}, sceneCommand: () => {}, ...Object.fromEntries(['sendObjects', 'sendObject', 'createObject', 'lockRestore', 'applyClearScene', 'checkLocks', 'healObjectTo', 'noteLoadFailed', 'handleDisconnected', 'quietLeaveOnce'].map((n) => [n, () => {}])) }));
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/idb', async (orig) => ({ ...(await orig()), idbGet: async (k) => hk.disk.get(k), idbPut: async (k, v) => { if (hk.refuse) throw new Error('QuotaExceededError'); hk.disk.set(k, structuredClone(v)); }, idbKeys: async () => [...hk.disk.keys()] }));
await import('../../src/lib/animatedImports.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const anim = await import('../../src/lib/animationPreview.js');
const history = await import('../../src/lib/history.js');
const prefabs = await import('../../src/lib/prefabs.js');

const playing = () => {
	anim.resetPreview('BOX'); // nothing of the test before
	const g = new THREE.Group();
	const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	o.uuid = 'BOX'; o.name = 'Box'; g.add(o); objectsGroup.set(g);
	anim.playback.set({});
	anim.animations.set({ BOX: { active: 'default', clips: { default: anim.normalizeClip({ duration: 100, loop: 'loop', tracks: [{ id: 'pos.y', channel: 'pos.y', keys: [{ t: 0, v: 0 }, { t: 100, v: 500 }] }] }) } } });
	vi.useFakeTimers({ toFake: ['Date', 'performance'], now: 1_700_000_000_000 });
	anim.play('BOX'); vi.advanceTimersByTime(2000); anim.tickAnimationPreview();
	o.updateMatrix(); o.updateMatrixWorld(true);
	expect(o.position.y, 'premise: the clip moved it').toBeGreaterThan(0.2);
	return o;
};
const y = (element) => new THREE.Matrix4().fromArray(element.object.matrix).elements[13];
describe('a playing object is stored at its base pose', () => {
	afterEach(() => { anim.stop('BOX'); vi.useRealTimers(); });
	it('CONTROL: the scene save has the base (y = 0)', async () => {
		playing();
		const { buildSessionPayload } = await import('../../src/lib/sessionFormat.js');
		expect(y(buildSessionPayload('x', { thumbnail: false }).objects[0])).toBeCloseTo(0, 3);
	});
	it('a prefab of it has the base', () => {
		playing();
		expect(y(prefabs.prefabElementFor(['BOX'], 'Box').element)).toBeCloseTo(0, 3);
	});
	it('the undo step of a delete has the base', () => {
		const o = playing();
		expect(y(history.captureObjectSnapshot(o).element)).toBeCloseTo(0, 3);
	});
	it('a prefab of several has the base, and the clip goes on where it was', () => {
		const o = playing();
		const other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		other.uuid = 'OTHER'; get(objectsGroup).add(other);
		const shown = o.position.y;
		const { element } = prefabs.prefabElementFor(['BOX', 'OTHER'], 'Both');
		const ys = element.object.children.map((c) => c.matrix[13]);
		expect(ys[0]).toBeCloseTo(ys[1], 3);
		expect(o.position.y).toBeCloseTo(shown, 3);
		expect(o.matrixWorld.elements[13]).toBeCloseTo(shown, 3);
	});
	it('delete in the middle of a clip, then undo: it stands where it was placed', async () => {
		const o = playing();
		history.recordObjectPresence('delete', o);
		o.removeFromParent();
		anim.stop('BOX');
		vi.useRealTimers();
		await history.undo();
		await new Promise((r) => setTimeout(r, 50));
		const back = get(objectsGroup).getObjectByProperty('uuid', 'BOX');
		expect(back, 'premise: undo brought it back').toBeTruthy();
		expect(back.position.y).toBeCloseTo(0, 3);
	});
	it('an object that does not move keeps the place it has now', () => {
		playing();
		const still = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		still.position.set(1, 2, 3); still.updateMatrix(); get(objectsGroup).add(still);
		expect(y(history.captureObjectSnapshot(still).element)).toBe(2);
	});
	it('a heavy model kept as it is: undo puts it where it was placed', async () => {
		const o = playing();
		history.registerHeldModels({ cost: () => ({ bytes: 1, heavy: true }), limit: 100, send: () => {} });
		history.recordObjectPresence('delete', o);
		expect(o.position.y, 'premise: it goes on moving').toBeGreaterThan(0.2);
		o.removeFromParent();
		await history.undo();
		history.registerHeldModels({ cost: () => null, limit: 100, send: () => {} });
		expect(get(objectsGroup).getObjectByProperty('uuid', 'BOX').position.y).toBeCloseTo(0, 3);
	});
});
describe('moved with the gizmo after its clip stopped', () => {
	const save = async () => (await import('../../src/lib/sessionFormat.js')).buildSessionPayload('x', { thumbnail: false });
	const pose = (o) => ({ pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
	/** a gizmo drag as the app records it when it is let go (Scene.svelte) */
	const drag = (o, change) => {
		const before = pose(o);
		change();
		o.updateMatrix(); o.updateMatrixWorld(true);
		history.recordTransform({ uuid: o.uuid, before, after: pose(o) });
	};
	const moved = (how = 'stop') => {
		const o = playing();
		anim[how]('BOX');
		vi.useRealTimers();
		const shown = o.position.y;
		drag(o, () => { o.position.y = 9; o.rotation.y = 0.5; });
		return { o, base: how === 'pause' ? 9 - shown : 9 }; // paused: the whole movement goes with the object
	};
	for (const how of ['stop', 'pause'])
		it(how + ': a save stores the new place, twice over, and the object stays there', async () => {
			const { o, base } = moved(how);
			expect(y((await save()).objects[0])).toBeCloseTo(base, 3);
			expect([o.position.y, o.rotation.y]).toEqual([9, 0.5]);
			expect(y((await save()).objects[0])).toBeCloseTo(base, 3);
			expect(o.position.y).toBe(9);
		});
	it('an undo step of something else leaves it there', () => {
		const { o } = moved();
		const other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		get(objectsGroup).add(other);
		history.captureObjectSnapshot(other);
		expect(o.position.y).toBe(9);
	});
	it('CONTROL: only paused, not moved: the save has the base and the picture stays', async () => {
		const o = playing();
		anim.pause('BOX');
		vi.useRealTimers();
		const shown = o.position.y;
		expect(y((await save()).objects[0])).toBeCloseTo(0, 3);
		expect(o.position.y).toBeCloseTo(shown, 6);
	});
	it('a size and a turn the clip itself keys are kept too', async () => {
		const o = playing();
		anim.stop('BOX');
		vi.useRealTimers();
		anim.animations.update((all) => { all.BOX.clips.default.tracks.push({ id: 's', channel: 'scale', keys: [{ t: 0, v: 1 }] }, { id: 'r', channel: 'rot.y', keys: [{ t: 0, v: 0 }] }); return { ...all }; });
		anim.play('BOX'); anim.stop('BOX');
		drag(o, () => { o.scale.setScalar(2); o.rotation.y = 0.5; });
		await save();
		expect([o.scale.x, o.rotation.y]).toEqual([2, 0.5]);
		expect(new THREE.Vector3().setFromMatrixScale(new THREE.Matrix4().fromArray((await save()).objects[0].object.matrix)).x).toBeCloseTo(2, 3);
	});
});
