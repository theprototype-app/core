// @ts-nocheck: a hand-made scene stands in for the app's
// A clean picture (covers, checkpoints, saved scenes) is the game without the editor: everything a game draws beside its objects
// stays in it, and the maker's notes, pings and measure lines are never in it.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import * as THREE from 'three';

vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let store, clean, scene, rig, group;
beforeAll(async () => {
	globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
	globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
	globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
	store = await import('../../src/stores/sceneStore');
	clean = await import('../../src/lib/cleanView.js');
}, 120000);
const named = (name, parent) => {
	const o = new THREE.Group();
	o.name = name;
	parent.add(o);
	return o;
};
beforeEach(() => {
	scene = new THREE.Scene();
	rig = named('world-grab-rig', scene);
	group = named('sceneObjects', rig);
	store.globalScene.set(scene);
	store.objectsGroup.set(group);
});
afterAll(() => {
	store.globalScene.set(null);
	store.objectsGroup.set(null);
});
/** is it drawn in the clean picture? it is as before afterwards */
const inPicture = (o) => {
	let seen = null;
	clean.withCleanView(scene, new THREE.PerspectiveCamera(), () => {
		seen = true;
		for (let n = o; n; n = n.parent) seen &&= n.visible;
	});
	expect(o.visible).toBe(true);
	return seen;
};

describe('what a clean picture shows', () => {
	it.each(['rain-fall', 'sprite-batch-root', 'splat-renderer', 'splat-visual', 'lights-leaving', '__breakCrash'])('the game draws %s: it stays', (name) => {
		expect(inPicture(named(name, scene))).toBe(true);
	});
	const MARKS = ['annotation-pins', 'note-marks', 'ping-marker', 'ping-highlights', 'path-waypoints', 'lock-highlights', 'grab-indicators', 'measure-overlay', 'busy-markers', 'slot-flash', '__moduleHandles'];
	it.each(MARKS)('%s is the maker\'s: it goes', (name) => {
		expect(inPicture(named(name, rig))).toBe(false);
	});
	it.each(MARKS)('%s goes from the Cinematic picture too, and comes back', (name) => {
		const o = named(name, rig);
		const back = clean.hideMarks(scene);
		expect(o.visible).toBe(false);
		back();
		expect(o.visible).toBe(true);
	});
	it('an object somebody NAMED like one of them is still the scene', () => {
		expect(inPicture(named('ping-marker', group))).toBe(true);
		expect(inPicture(named('annotation-pins', named('a group', group)))).toBe(true);
	});
	it('one that was hidden stays hidden', () => {
		const o = named('annotation-pins', rig);
		o.visible = false;
		clean.withCleanView(scene, new THREE.PerspectiveCamera(), () => {});
		expect(o.visible).toBe(false);
	});
	it('what is not known at the scene root is the editor\'s', () => expect(inPicture(named('snap-marker', scene))).toBe(false));
});
