// @ts-nocheck — a model built inline
// A clip's own speed (set in the Animation window) counts in the Animation states too: for a play-once
// clip, for a loop that begins at its beginning (fromStart), and for the moment a play-once clip is over.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore';
import { registerAnimatedImport, setClipPlayback, tickAnimatedMixers } from '../../src/lib/animatedImports';
import { animGraphReading, setAnimParam, syncAnimGraph } from '../../src/lib/tpanim/animGraphRuntime.js';

/** clips that move the model's part 1 m a second along one axis each: where it stands is the clip's time */
const slide = (name, axis, seconds) => { const end = [0, 0, 0]; end[axis] = seconds; return new THREE.AnimationClip(name, seconds, [new THREE.VectorKeyframeTrack('part.position', [0, seconds], [0, 0, 0, ...end])]); };

/** the part's place `after` seconds into the state, with this speed on every clip */
function play(speed, after, state) {
	let now = 1000.37;
	vi.spyOn(performance, 'now').mockImplementation(() => now * 1000);
	vi.spyOn(Date, 'now').mockImplementation(() => now * 1000);
	const root = new THREE.Group(), part = new THREE.Object3D(), group = new THREE.Group();
	part.name = 'part'; root.add(part); group.add(root);
	root.userData.animGraph = {
		version: 1, entry: 'wait', driver: 'none', params: [{ name: 'go', type: 'bool', default: false }],
		states: [{ id: 'wait', clip: 'Wait' }, { id: 'once', clip: 'Once', loop: false }, { id: 'loop', clip: 'Loop', fromStart: true }],
		transitions: [{ from: 'wait', to: state, fade: 0, when: [{ param: 'go', op: 'true' }] }, ...(state === 'once' ? [{ from: 'once', to: 'loop', fade: 0, when: [], exitTime: 1 }] : [])]
	};
	objectsGroup.set(group);
	registerAnimatedImport(root, [slide('Wait', 2, 1), slide('Once', 0, 2), slide('Loop', 1, 3)], new ArrayBuffer(8));
	setClipPlayback(root.uuid, ['Wait', 'Once', 'Loop'].map((name) => ({ name, speed })));
	syncAnimGraph(root.uuid);
	tickAnimatedMixers();
	setAnimParam(root.uuid, 'go', true, { replicate: false });
	for (let i = 0; i <= Math.round(after * 50); i++) { if (i) now += 0.02; tickAnimatedMixers(); }
	return { x: part.position.x, y: part.position.y, state: animGraphReading(root.uuid)?.state };
}

describe('a clip speed inside the Animation states', () => {
	afterEach(() => { vi.restoreAllMocks(); objectsGroup.set(new THREE.Group()); });
	it('at its own speed both kinds run a second a second', () => {
		expect(play(1, 1, 'once').x).toBeCloseTo(1, 3);
		expect(play(1, 1, 'loop').y).toBeCloseTo(1, 3);
	});
	it('a loop that begins at its beginning runs at half speed', () => {
		expect(play(0.5, 1, 'loop').y).toBeCloseTo(0.5, 3);
	});
	it('a play-once clip runs at half speed, and is only over when it has played to its end', () => {
		expect(play(0.5, 1, 'once').x).toBeCloseTo(0.5, 3);
		expect(play(0.5, 3, 'once')).toMatchObject({ state: 'once' });
		expect(play(0.5, 4.1, 'once')).toMatchObject({ state: 'loop' });
	});
});
