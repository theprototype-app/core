// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';

// fileHandler.svelte.js uses runes (the autosaveParks shim)
globalThis.$state ??= Object.assign((v) => v, { raw: (v) => v });
import { retiredByPlay, DIRECT_TARGET_TYPES } from '../../src/lib/flowRuntime.js';
import { findNodeSpec } from '../../src/lib/nodeCatalog.js';

// gaps-play-3: a Latch / Once with `perPlay` reads a stamp from before the session's Play began as never set.
describe('reset each Play (Latch / Once)', () => {
	const latch = (data) => ({ id: 'l', type: 'latch', data });
	it('a stamp from before this Play is retired; one from inside it is not', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 100, 200)).toBe(true);
		expect(retiredByPlay(latch({ perPlay: true }), 250, 200)).toBe(false);
	});
	it('no Play seen yet, a saved node without the key, or a round-scoped node: untouched', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 100, null)).toBe(false);
		expect(retiredByPlay(latch({}), 100, 200)).toBe(false);
		expect(retiredByPlay(latch({ perPlay: true, perRound: true }), 100, 200)).toBe(false);
	});
	it('the midnight wrap: a stamp 23 h "older" is the far side, not the last Play', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 86000, 100)).toBe(false);
	});
	it('new Latch and Once nodes default to reset each Play, and show the toggle', () => {
		for (const type of ['latch', 'once']) {
			const spec = findNodeSpec(type);
			expect(spec.defaults.perPlay).toBe(true);
			expect(spec.params.some((p) => p.key === 'perPlay' && p.kind === 'toggle')).toBe(true);
		}
	});
});

// gaps-play-3: a click in one graph drives Particles / Sound on another object by `target`.
describe('Particles and Sound name their object', () => {
	it('both are direct-target types (create_flow_nodes keeps `target`, the runtime emits there)', () => {
		expect(DIRECT_TARGET_TYPES.has('particle')).toBe(true);
		expect(DIRECT_TARGET_TYPES.has('sound')).toBe(true);
	});
});

// gaps-play-3: Save scene / project as file says "not saved" + Try again when the browser storage is stuck.
describe('a failed file save says so', () => {
	it('a timed-out storage read: false, a toast naming it, and a Try again button', async () => {
		const { fileSaveOrSay } = await import('../../src/lib/fileHandler.svelte.js');
		const { toastStore } = await import('../../src/stores/appStore');
		const stuck = Object.assign(new Error('idb get timed out after 10000ms'), { timedOut: true });
		const ok = await fileSaveOrSay('tpscene', () => Promise.reject(stuck));
		expect(ok).toBe(false);
		let list = [];
		toastStore.subscribe((v) => (list = v))();
		const t = list.find((x) => String(x?.text).startsWith('Scene not saved'));
		expect(String(t?.text)).toContain('did not answer in time');
		expect(t?.actions?.map((a) => a.label)).toEqual(['Try again']);
	});
	it('a save that works answers true', async () => {
		const { fileSaveOrSay } = await import('../../src/lib/fileHandler.svelte.js');
		expect(await fileSaveOrSay('tp', async () => {})).toBe(true);
	});
});

// gaps-play-3: a playtest walk to an object stops short of it, on the floor.
describe('playtest walk to an object', () => {
	it('an object name or uuid is a walk point; stop is checked', async () => {
		const { normalizePlaytest } = await import('../../src/lib/ai/runtimeCore.js');
		const r = normalizePlaytest([{ walk: 'Guide' }, { walk: [[0, 2], 'door-uuid'], stop: 2 }]);
		expect(r.steps[0]).toEqual({ walk: [{ object: 'Guide' }], speed: 3, stop: 1 });
		expect(r.steps[1].walk[1]).toEqual({ object: 'door-uuid' });
		expect(r.steps[1].stop).toBe(2);
		expect(normalizePlaytest([{ walk: 'x', stop: 50 }]).error).toMatch(/stop/);
		// points only: the step shape is unchanged
		expect(normalizePlaytest([{ walk: [1, 2] }]).steps[0]).toEqual({ walk: [[1, null, 2]], speed: 3 });
	});
	it('approachPoint ends stop m short, coming from where the walker is', async () => {
		const { approachPoint } = await import('../../src/lib/ai/runtimeCore.js');
		expect(approachPoint([0, 1.6, 0], [10, 0.5, 0], 1)).toEqual([9, null, 0]);
		expect(approachPoint([9.5, 1.6, 0], [10, 0, 0], 1)).toEqual([9.5, null, 0]);
	});
});

// gaps-play-4: a parts clip (animate_parts) on a door: a send taken mid-swing must carry the rest pose, and a Lid
// re-sent by a peer (the same model, a new Lid instance) must not leave the clip driving the old, detached Lid.
describe('parts clip: park at rest + rebind a swapped part', async () => {
	const ai = await import('../../src/lib/animatedImports.js');
	const { runParkHooks } = await import('../../src/lib/parkHooks.js');
	const { objectsGroup } = await import('../../src/stores/sceneStore.js');
	// a clip stamp is a time of day (UTC): pin the clock at noon, so 11:00 is an hour ago whenever this runs
	beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2030, 0, 1, 12) }));
	afterEach(() => vi.useRealTimers());
	const Z = new THREE.Vector3(0, 0, 1);
	const door = () => {
		const group = new THREE.Group();
		const root = new THREE.Group();
		root.name = 'Door';
		const lid = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.1));
		lid.name = 'Lid';
		root.add(lid);
		group.add(root);
		objectsGroup.set(group);
		const q = (a) => new THREE.Quaternion().setFromAxisAngle(Z, a).toArray();
		const clip = new THREE.AnimationClip('Open', 0.5, [new THREE.QuaternionKeyframeTrack('Lid.quaternion', [0, 0.5], [...q(0), ...q(Math.PI / 2)])]);
		expect(ai.ensureClipModel(root)).toBe(true);
		ai.addClipAction(root.uuid, clip, 'h');
		ai.setClipPlayback(root.uuid, [{ name: 'Open', loop: false }]);
		ai.setAnimationState(root.uuid, { clip: 'Open', playing: true, speed: 1, at: 11 * 3600 }, false);
		return { root, clip };
	};
	const turn = (o) => 2 * Math.acos(Math.min(1, Math.abs(o.quaternion.w)));

	it('a playing parts clip is parked at rest for a send and comes back after', () => {
		const { root } = door();
		ai.tickAnimatedMixers();
		const lid = root.getObjectByName('Lid');
		expect(Math.abs(turn(lid) - Math.PI / 2)).toBeLessThan(1e-3); // played once long ago: held open
		const live = lid.quaternion.clone();
		const unpark = runParkHooks();
		expect(turn(lid)).toBeLessThan(1e-3);
		unpark();
		expect(lid.quaternion.angleTo(live)).toBeLessThan(1e-3);
	});

	it('a Lid swapped 1:1 by a sync re-registers the model: the clip drives the NEW Lid and keeps playing', () => {
		const { root, clip } = door();
		const before = ai.animatedRecordOf(root.uuid);
		const old = root.getObjectByName('Lid');
		const fresh = old.clone();
		fresh.quaternion.setFromAxisAngle(Z, 1); // the pose the sync caught it in
		root.remove(old);
		root.add(fresh);
		const t0 = Date.now();
		const spy = vi.spyOn(Date, 'now').mockReturnValue(t0 + 60000); // the synced clock, past the sweep's 0.5 s throttle
		try {
			ai.tickAnimatedMixers();
		} finally {
			spy.mockRestore();
		}
		const after = ai.animatedRecordOf(root.uuid);
		expect(after).not.toBe(before);
		expect(after.rest.has(fresh)).toBe(true);
		expect(ai.animationState(root.uuid)?.playing).toBe(true);
		ai.addClipAction(root.uuid, clip, 'h'); // what clipAssets' re-bind does (bytes by hash)
		ai.setClipPlayback(root.uuid, [{ name: 'Open', loop: false }]);
		ai.tickAnimatedMixers();
		expect(Math.abs(turn(fresh) - Math.PI / 2)).toBeLessThan(1e-3);
	});
});
