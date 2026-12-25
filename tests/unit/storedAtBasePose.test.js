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
describe('moved with the gizmo after its clip stopped', () => {
	const save = async () => (await import('../../src/lib/sessionFormat.js')).buildSessionPayload('x', { thumbnail: false });
	const moved = (how = 'stop') => {
		const o = playing();
		anim[how]('BOX');
		vi.useRealTimers();
		o.position.y = 9; o.rotation.y = 0.5; o.updateMatrix(); o.updateMatrixWorld(true);
		return o;
	};
	for (const how of ['stop', 'pause'])
		it(how + ': a save stores the new place, twice over, and the object stays there', async () => {
			const o = moved(how);
			expect(y((await save()).objects[0])).toBeCloseTo(9, 3);
			expect([o.position.y, o.rotation.y]).toEqual([9, 0.5]);
			expect(y((await save()).objects[0])).toBeCloseTo(9, 3);
			expect(o.position.y).toBe(9);
		});
	it('an undo step of something else leaves it there', () => {
		const o = moved();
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
		o.scale.setScalar(2); o.rotation.y = 0.5; o.updateMatrix();
		await save();
		expect([o.scale.x, o.rotation.y]).toEqual([2, 0.5]);
		expect(new THREE.Vector3().setFromMatrixScale(new THREE.Matrix4().fromArray((await save()).objects[0].object.matrix)).x).toBeCloseTo(2, 3);
	});
});
