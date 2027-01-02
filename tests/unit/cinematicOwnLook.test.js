// The Cinematic view names a Volumetric fog of the scene's Look it does not draw (night-street lost its blue haze without a word).
import { describe, it, expect, beforeEach } from 'vitest';
import { viewMode } from '../../src/stores/sceneStore.js';
import { POST_SCENE_KEY, postStacks } from '../../src/lib/scenePost.js';
import { volumetricFogOn, lookSteps, lookForView, lookKey } from '../../src/lib/cinematic/ownLook.js';
import * as W from 'three/webgpu';
import * as T from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { withLook } from '../../src/lib/cinematic/pipeline.js';
import { cinematicPrefs } from '../../src/lib/cinematic/cinematicStore.js';
import { notShownText } from '../../src/lib/cinematic/cinematicCore.js';

const look = (/** @type {any} */ params = {}, on = true, enabled = true) => postStacks.set(/** @type {any} */ ({ [POST_SCENE_KEY]: { enabled, effects: [{ id: 'f', kind: 'volumetricfog', enabled: on, params }] } }));

describe('Volumetric fog in the chip line', () => {
	beforeEach(() => void (viewMode.set('shaded'), postStacks.set({})));
	it('is named while the scene shows one', () => {
		expect(volumetricFogOn()).toBe(false);
		look({ amount: 1, density: 0.03 });
		expect(volumetricFogOn()).toBe(true);
		expect(notShownText(['volumetricfog'])).toBe('Not shown in Cinematic view: Volumetric fog');
	});
	it('is not named when nobody would see it', () => {
		look({ amount: 0 });
		expect(volumetricFogOn()).toBe(false);
		look({}, false);
		expect(volumetricFogOn()).toBe(false);
		look({}, true, false);
		expect(volumetricFogOn()).toBe(false);
		look({});
		viewMode.set('wireframe');
		expect(volumetricFogOn()).toBe(false);
	});
});

describe("the scene's own look", () => {
	const entries = [{ id: 't', kind: 'tonemapping', enabled: true, params: { mode: 'AGX' } }, { id: 's', kind: 'smaa', enabled: true, params: {} }, { id: 'b', kind: 'bloom', enabled: true, params: { intensity: 0.6, luminanceThreshold: 0 } }];
	it('takes the curve and the bloom, in the scene’s order, and nothing else', () => {
		const steps = lookSteps(entries);
		expect(steps.map((s) => s.kind)).toEqual(['curve', 'bloom']);
		expect(steps[1]).toMatchObject({ threshold: 0, radius: 0.85 });
		expect(/** @type {any} */ (steps[1]).strength).toBeCloseTo(0.2);
		expect(lookKey(lookSteps([...entries].reverse()))).toBe('bloom+curve:AGX');
		expect(lookKey(steps)).toBe(lookKey(lookSteps([entries[0], { ...entries[2], params: { intensity: 3 } }]))); // a slider makes no new program
	});
	it('only while this device asks for it and the scene has one', () => {
		viewMode.set('shaded');
		postStacks.set(/** @type {any} */ ({ [POST_SCENE_KEY]: { enabled: true, effects: entries } }));
		expect(lookForView()).toBe(null);
		cinematicPrefs.update((p) => ({ ...p, ownLook: true }));
		expect(lookForView()?.length).toBe(2);
		postStacks.set({});
		expect(lookForView()).toBe(null);
	});
	it('two blooms: the pipeline gets both to give back, and each keeps its own numbers', () => {
		const look = lookSteps([entries[2], entries[0], { ...entries[2], id: 'b2', params: { intensity: 1.5 } }]);
		/** @type {Record<string, any>} */
		const nodes = {};
		const own = withLook(W, T, bloom, T.vec4(1), look, nodes);
		expect(Object.keys(nodes)).toEqual(['bloom', 'bloom2']);
		expect(nodes.bloom).not.toBe(nodes.bloom2);
		expect([nodes.bloom.strength.value, nodes.bloom2.strength.value]).toEqual([expect.closeTo(0.2), expect.closeTo(0.5)]);
		own.set(lookSteps([entries[2], entries[0], { ...entries[2], params: { intensity: 3 } }]));
		expect([nodes.bloom.strength.value, nodes.bloom2.strength.value]).toEqual([expect.closeTo(0.2), expect.closeTo(1)]);
	});
});
