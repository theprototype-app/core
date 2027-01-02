// The Cinematic view names a Volumetric fog of the scene's Look it does not draw (night-street lost its blue haze without a word).
import { describe, it, expect, beforeEach } from 'vitest';
import { viewMode } from '../../src/stores/sceneStore.js';
import { POST_SCENE_KEY, postStacks } from '../../src/lib/scenePost.js';
import { volumetricFogOn } from '../../src/lib/cinematic/ownLook.js';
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
