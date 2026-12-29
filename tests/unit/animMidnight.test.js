// The animation stamps are seconds of the UTC day: a parameter set, a state entered, a clip begun or a driver fed
// just before 00:00 UTC still counts right just after it, and an older order that arrives late stays refused.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { packGlb } from '../../src/lib/gltfOptimize/glbPost.js';
import { newTracker, trackPose } from '../../src/lib/avatars/locomotion.js';
const anim = await import('../../src/lib/animatedImports');
const rt = await import('../../src/lib/tpanim/animGraphRuntime.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

const MIDNIGHT = Date.UTC(2026, 11, 29);
/** a new model for every test: what was set on the last one stays with it */
let U = '';
let models = 0;
const when = (/** @type {string} */ param, /** @type {string} */ op, /** @type {any} */ value = undefined) => [{ param, op, value }];
const GRAPH = {
	params: [{ name: 'fly', type: 'bool' }, { name: 'speed', type: 'float' }, { name: 'land', type: 'trigger' }],
	states: [{ id: 'sit', clip: 'Sit' }, { id: 'fly', clip: 'Walk' }, { id: 'once', clip: 'Sit', loop: false }, { id: 'late', clip: 'Sit' }],
	transitions: [
		{ from: 'sit', to: 'fly', fade: 0.2, when: when('fly', 'true') },
		{ from: 'fly', to: 'sit', fade: 0.2, when: when('fly', 'false') },
		{ from: 'fly', to: 'once', fade: 0.2, when: when('land', 'trigger') },
		{ from: 'once', to: 'late', fade: 0, exitTime: 1, when: [] }
	],
	entry: 'sit'
};
/** Hips > Arm with two clips of 1 s, Walk and Sit */
function glb() {
	const f = new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]);
	const clip = (/** @type {string} */ name) => ({ name, samplers: [{ input: 0, output: 1 }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] });
	return packGlb({
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Hips', children: [1] }, { name: 'Arm', translation: [0, 1, 0] }],
		buffers: [{ byteLength: f.byteLength }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 32 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' }],
		animations: [clip('Walk'), clip('Sit')]
	}, new Uint8Array(f.buffer)).buffer;
}
/** the clock at `s` seconds from 00:00 UTC @param {number} s */
const at = (s) => vi.setSystemTime(MIDNIGHT + Math.round(s * 1000));
/** pictures from `a` to `b`, 20 a second @param {number} a @param {number} b */
function play(a, b) {
	for (let s = a; s <= b + 1e-9; s += 0.05) {
		at(s);
		anim.tickAnimatedMixers();
	}
}
const state = () => rt.animGraphReading(U)?.state;
const action = (/** @type {string} */ name) => /** @type {any} */ (anim.animatedRecordOf(U)).actions[name];
async function withGraph() {
	await anim.setAnimGraph(U, GRAPH);
	rt.syncAnimGraph(U);
}
beforeEach(async () => {
	anim.dropAllAnimatedImports();
	U = '11111111-1111-4111-8111-' + String(++models).padStart(12, '0');
	const group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, send: () => {} });
	await anim.applyObjectFile({ uuid: U, name: 'Bird', kind: 'gltf', buffer: glb() });
	vi.useFakeTimers({ toFake: ['Date'] });
	at(-10);
});
afterEach(() => vi.useRealTimers());

it('a bool and a number set before midnight can be set again after it', () => {
	for (const [name, a, b] of /** @type {[string, any, any][]} */ ([['m-bool', true, false], ['m-num', 1, 2]])) {
		at(-0.1);
		expect(rt.setAnimParam(U, name, a)).toBe(true);
		at(0.1);
		expect(rt.setAnimParam(U, name, b)).toBe(true);
	}
});
it('an older order that arrives late is refused, also over midnight; a peer slightly ahead is believed', () => {
	at(0.1);
	expect(rt.setAnimParam(U, 'm-late', 2)).toBe(true);
	at(0.3);
	expect(rt.setAnimParam(U, 'm-late', 1, { replicate: false, at: 86399.9 })).toBe(false);
	expect(rt.setAnimParam(U, 'm-late', 1, { replicate: false, at: 0.05 })).toBe(false);
	at(-0.1);
	expect(rt.setAnimParam(U, 'm-ahead', 2, { replicate: false, at: 0.05 })).toBe(true);
	expect(rt.setAnimParam(U, 'm-ahead', 1)).toBe(false);
	at(0.1);
	expect(rt.setAnimParam(U, 'm-ahead', 3)).toBe(true);
});
it('a set more than half a day after the last one is still the newer one', () => {
	at(3600);
	rt.setAnimParam(U, 'm-long', 1);
	at(15 * 3600);
	expect(rt.setAnimParam(U, 'm-long', 2)).toBe(true);
});
it('a state entered before midnight is left after it: bool, trigger, exit time', async () => {
	await withGraph();
	rt.setAnimParam(U, 'fly', true);
	play(-2, -0.05);
	expect(state()).toBe('fly');
	at(0.05);
	rt.setAnimParam(U, 'fly', false);
	play(0.1, 0.5);
	expect(state()).toBe('sit');

	at(86400 - 1);
	rt.setAnimParam(U, 'fly', true);
	play(86400 - 0.9, 86400 - 0.05);
	expect(state()).toBe('fly');
	at(86400 + 0.1);
	rt.fireAnimTrigger(U, 'land');
	play(86400 + 0.15, 86400 + 0.5);
	expect(state()).toBe('once');
	play(86400 + 0.55, 86400 + 1.6);
	expect(state()).toBe('late');
});
it('a play-once state goes on through midnight, and a trigger from before it works after it', async () => {
	await withGraph();
	rt.setAnimParam(U, 'fly', true);
	play(-2, -0.5);
	expect(state()).toBe('fly');
	at(-0.45);
	rt.fireAnimTrigger(U, 'land');
	play(-0.4, 0.3);
	expect(state()).toBe('once');
	expect(action('Sit').time).toBeCloseTo(0.7, 1);
});
it('a play-once clip stays over and a crossfade ends', () => {
	/** @type {any} */ (anim.animatedRecordOf(U)).clipOnce = { Sit: true };
	anim.setAnimationState(U, { clip: 'Walk', playing: true });
	play(-9, -0.3);
	at(-0.2);
	anim.setAnimationState(U, { clip: 'Sit', fade: 0.4 });
	play(-0.2, 0);
	expect(action('Sit').getEffectiveWeight()).toBeCloseTo(0.5, 1);
	expect(action('Sit').time).toBeCloseTo(0.2, 1);
	play(0.05, 1.5);
	expect(action('Walk').isScheduled()).toBe(false);
	expect(action('Sit').time).toBeGreaterThan(0.99);
	at(14 * 3600);
	anim.tickAnimatedMixers();
	expect(action('Sit').time).toBeGreaterThan(0.99);
});
it('a play-once clip begun at 22:00 is over for someone who first reads it at 12:00 the next day', () => {
	/** @type {any} */ (anim.animatedRecordOf(U)).clipOnce = { Sit: true };
	at(12 * 3600);
	anim.setAnimationState(U, { clip: 'Sit', playing: true, at: 22 * 3600 }, false);
	anim.tickAnimatedMixers();
	expect(action('Sit').time).toBeGreaterThan(0.99);
});
it('a pose driver keeps its place, and one nobody feeds lets go', () => {
	at(-0.02);
	anim.setPoseDriver(U, { Walk: 1 });
	anim.tickAnimatedMixers();
	const before = action('Walk').time;
	at(0.02);
	anim.tickAnimatedMixers();
	expect(anim.poseDriverOf(U)).toBeTruthy();
	expect((action('Walk').time - before + 1) % 1).toBeCloseTo(0.04, 3); // the clip is 1 s long
	at(2);
	expect(anim.poseDriverOf(U)).toBe(null);
});
it('the measured speed goes on after midnight', () => {
	const tr = newTracker();
	const walk = (/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ v) => {
		for (let s = from; s < to; s += 0.05) trackPose(tr, [s * v, 0, 0], (s + 86400) % 86400);
	};
	walk(-1, 0, 1);
	expect(tr.vel[0]).toBeCloseTo(1, 1);
	walk(0.001, 1, 1);
	expect(tr.vel[0]).toBeCloseTo(1, 1);
	for (let s = 1; s < 3; s += 0.05) trackPose(tr, [1, 0, 0], s);
	expect(Math.abs(tr.vel[0])).toBeLessThan(0.05);
});
