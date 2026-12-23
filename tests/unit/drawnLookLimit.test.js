// @ts-nocheck
// the look that is DRAWN keeps to the flash limit whatever asks for the change: a look node in Play, a scene load,
// a look switch, the look of a watched person. A change made by hand on this device is shown at once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
import { environment, environmentRestore, commit, playLookPreset, clearPlayLook, applyEnvironment } from '../../src/lib/environment';
import { globalScene, isLocked, backgroundColor } from '../../src/stores/sceneStore';
import { applyRemoteScenePost, postStackFor, scenePostRestore, registerPostEffect, setLookOverride, clearLookOverride, resolvedDoc, POST_SCENE_KEY } from '../../src/lib/scenePost';
import { applyRemoteLookState, watchedLookOf, dropPeerLook } from '../../src/lib/lookPresence';
import { flashGuard, FLASHES_PER_SECOND } from '../../src/lib/storm/flashGuard.js';
import { flashPref } from '../../src/lib/motion';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

registerPostEffect('testgrade2', { label: 'Test grade' });
const sky = (background) => ({ background, fog: null, hemi: { sky: '#ffffff', ground: '#444444', intensity: 1 }, sun: { color: '#ffffff', intensity: 1, position: [1, 2, 3] } });
const save = (background) => ({ preset: 'custom', customPreset: sky(background), exposure: 1 });
const drawn = () => get(backgroundColor);

/** run `step(i)` every 10 ms for `ms`, then wait; @returns the times at which `read()` changed */
function watch(read, step, ms = 3000, wait = 5000) {
	const changes = [];
	let last = read();
	const note = () => {
		const v = read();
		if (v !== last) changes.push(performance.now());
		last = v;
	};
	for (let i = 0; i < (ms + wait) / 10; i++) {
		if (i < ms / 10) step(i);
		note();
		vi.advanceTimersByTime(10);
		note();
	}
	return changes;
}
const withinLimit = (changes, per = FLASHES_PER_SECOND, span = 1000) => {
	for (const t of changes) expect(changes.filter((u) => u >= t && u - t < span).length).toBeLessThanOrEqual(per);
};

describe('the look that is drawn', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
		flashPref.set('standard');
		flashGuard.reset(); // the fake clock starts at 0 again: marks of the row before would lie ahead of it
		isLocked.set(false);
		globalScene.set(new THREE.Scene());
		clearPlayLook();
		environmentRestore(save('#101010'));
		scenePostRestore({});
		vi.advanceTimersByTime(5000);
		flashGuard.reset();
	});
	afterEach(() => {
		vi.advanceTimersByTime(5000); // nothing waits on into the next row (its timer would be lost with the fake clock)
		globalScene.set(null);
		isLocked.set(false);
		vi.useRealTimers();
	});

	it('scene loads with opposite skies in a row: at most two sky changes in any second, the last load shows', () => {
		const changes = watch(drawn, (i) => environmentRestore(save(i % 2 ? '#ffffff' : '#000000')));
		expect(drawn()).toBe('#ffffff');
		expect(changes.length).toBeGreaterThan(2);
		withinLimit(changes);
	});
	it('with reduced flashing, one in two seconds', () => {
		flashPref.set('reduce');
		const changes = watch(drawn, (i) => environmentRestore(save(i % 2 ? '#ffffff' : '#000000')));
		expect(drawn()).toBe('#ffffff');
		withinLimit(changes, 1, 2000);
	});
	it('a sky change made by hand here shows at once, every time', () => {
		for (let i = 0; i < 50; i++) {
			const colour = '#0000' + String(10 + i);
			commit({ preset: 'custom', customPreset: sky(colour) }, false);
			expect(drawn()).toBe(colour);
			vi.advanceTimersByTime(5);
		}
	});
	it('a load is not hidden behind a change made by hand', () => {
		environmentRestore(save('#aaaaaa'));
		environmentRestore(save('#bbbbbb'));
		environmentRestore(save('#cccccc'));
		expect(drawn()).toBe('#bbbbbb');
		commit({ exposure: 2 }, false);
		expect(drawn()).toBe('#cccccc');
	});
	it('look preset nodes fired in turn with no blend, in Play: at most two changes in any second, the last one shows', () => {
		isLocked.set(true);
		// (seven steps each, so a retry does not always meet the same one of the two)
		const changes = watch(drawn, (i) => expect(playLookPreset(Math.floor(i / 7) % 2 ? 'Sunset' : 'Night', 0)).toBe(true));
		const night = drawn(); // the last one sent
		expect(changes.length).toBeGreaterThan(2);
		withinLimit(changes);
		playLookPreset('Sunset', 0);
		vi.advanceTimersByTime(3000);
		expect(drawn()).not.toBe(night);
		playLookPreset('Night', 0);
		vi.advanceTimersByTime(3000);
		expect(drawn()).toBe(night);
		isLocked.set(false);
	});
	it('a first look preset in Play shows at once, and the authored sky is back after Play', () => {
		const authored = drawn();
		isLocked.set(true);
		expect(playLookPreset('Night', 0)).toBe(true);
		expect(drawn()).not.toBe(authored);
		clearPlayLook();
		vi.advanceTimersByTime(3000);
		expect(drawn()).toBe(authored);
	});
	it('a node that asks for the look on screen every tick uses up nothing of the limit', () => {
		isLocked.set(true);
		for (let i = 0; i < 50; i++) {
			playLookPreset('Night', 0);
			vi.advanceTimersByTime(5);
		}
		// one change was drawn, so one more may flash within the second
		expect(flashGuard.allow(performance.now(), false)).toBe(true);
		expect(flashGuard.allow(performance.now(), false)).toBe(false);
	});
	it('the sky drawn does not change when only the scene object is new', () => {
		environmentRestore(save('#aaaaaa'));
		environmentRestore(save('#bbbbbb'));
		environmentRestore(save('#cccccc'));
		globalScene.set(new THREE.Scene());
		applyEnvironment();
		expect(drawn()).toBe('#bbbbbb');
		vi.advanceTimersByTime(3000);
		expect(drawn()).toBe('#cccccc');
	});

	const doc = (level, more = {}) => ({ enabled: true, effects: [{ id: 'g', kind: 'testgrade2', enabled: true, params: { level } }], ...more });
	const level = (key = POST_SCENE_KEY) => postStackFor(key).effects[0]?.params.level;
	it('scene loads with different post effects in a row: at most two changes in any second, the last load shows', () => {
		const changes = watch(level, (i) => scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(i % 2) } }));
		expect(level()).toBe(1);
		expect(changes.length).toBeGreaterThan(2);
		withinLimit(changes);
	});
	it('a load that takes the post effects away keeps to the limit too, and a new camera document is taken at once', () => {
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(1) } });
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(0) } });
		vi.advanceTimersByTime(20);
		scenePostRestore({ stacks: { cam1: doc(5) } });
		expect(level()).toBe(0);
		expect(level('cam1')).toBe(5);
		vi.advanceTimersByTime(3000);
		expect(postStackFor(POST_SCENE_KEY).effects.length).toBe(0);
	});
	it('a load that waits is what a joiner and the room are told', () => {
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(1) } });
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(0) } });
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(7) } });
		expect(level()).toBe(0);
		// a newer document from the room still wins over the one that waits
		expect(applyRemoteScenePost({ type: 'scenepost', ...doc(9), changedAt: postStackFor(POST_SCENE_KEY).changedAt })).toBe(false);
		vi.advanceTimersByTime(3000);
		expect(level()).toBe(7);
	});

	const on = (key = POST_SCENE_KEY) => resolvedDoc(key).enabled;
	it('a look switch flipped every tick: at most two changes in any second, the last one holds', () => {
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(1) } });
		vi.advanceTimersByTime(3000);
		const changes = watch(on, (i) => setLookOverride(POST_SCENE_KEY, i % 2 === 0));
		expect(on()).toBe(false);
		expect(changes.length).toBeGreaterThan(2);
		withinLimit(changes);
		clearLookOverride(POST_SCENE_KEY);
		vi.advanceTimersByTime(3000);
		expect(on()).toBe(true);
	});
	it('handing a switch back keeps to the limit too', () => {
		scenePostRestore({ stacks: { [POST_SCENE_KEY]: doc(1) } });
		vi.advanceTimersByTime(3000);
		const changes = watch(on, (i) => (i % 2 ? clearLookOverride(POST_SCENE_KEY) : setLookOverride(POST_SCENE_KEY, false)));
		expect(on()).toBe(true);
		withinLimit(changes);
	});
	it('a switch on a document with no effects changes nothing drawn and is free', () => {
		for (let i = 0; i < 20; i++) {
			setLookOverride('camX', i % 2 === 0);
			expect(on('camX')).toBe(i % 2 === 0);
		}
	});

	const row = (i) => ({ peerId: 'p1', type: 'lookstate', camera: i % 2 ? 'camA' : 'camB', mode: i % 2 ? 'shaded' : 'wireframe', overrides: { post: i % 2 === 0 }, look: { scene: i % 2 === 0 } });
	it('the look of a watched person changing at message rate: at most two changes in any second, the last one shows', () => {
		applyRemoteLookState(row(0));
		expect(watchedLookOf('p1').camera).toBe('camB');
		vi.advanceTimersByTime(3000);
		flashGuard.reset();
		const changes = watch(() => JSON.stringify(watchedLookOf('p1')), (i) => applyRemoteLookState(row(i + 1)));
		expect(watchedLookOf('p1').camera).toBe('camB');
		expect(changes.length).toBeGreaterThan(2);
		withinLimit(changes);
	});
	it('each field of the row counts, a field that draws nothing does not', () => {
		applyRemoteLookState(row(0));
		watchedLookOf('p1');
		for (const patch of [{ look: { scene: false } }, { overrides: { post: false } }, { mode: 'shaded' }]) {
			applyRemoteLookState({ ...row(0), ...patch });
			watchedLookOf('p1');
		}
		expect(watchedLookOf('p1').mode).toBe('wireframe'); // the third change waits
		vi.advanceTimersByTime(3000);
		expect(watchedLookOf('p1').mode).toBe('shaded');
		flashGuard.reset();
		for (let i = 0; i < 10; i++) {
			applyRemoteLookState({ ...row(0), mode: 'shaded', note: i });
			expect(watchedLookOf('p1').note).toBe(i);
		}
	});
	it('starting to watch someone else shows their look at once, and a person who left is not kept', () => {
		applyRemoteLookState(row(0));
		applyRemoteLookState({ ...row(1), peerId: 'p2' });
		for (let i = 0; i < 6; i++) expect(watchedLookOf(i % 2 ? 'p2' : 'p1').camera).toBe(i % 2 ? 'camA' : 'camB');
		dropPeerLook('p1');
		vi.advanceTimersByTime(3000);
		expect(watchedLookOf('p1')).toBe(null);
	});
});
