// @ts-nocheck
// environment.storm at every boundary: commit, wire, save, restore, undo
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { environment, commitEnvironment, applyRemoteEnvironment, environmentSnapshot, environmentRestore, setEnvironment } from '../../src/lib/environment';
import { setSceneStorm } from '../../src/lib/environmentEdit.js';
import { environmentNow } from '../../src/lib/ai/sceneSetupHistory.js';
import { STORM_PRESETS } from '../../src/lib/storm/stormPresets.js';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

const storm = STORM_PRESETS.rolling;
beforeEach(() => environmentRestore(null));

describe('environment.storm', () => {
	it('a scene without one saves exactly as before', () => {
		expect(environmentSnapshot()).toBe(null);
		commitEnvironment({ preset: 'night' });
		expect('storm' in environmentSnapshot()).toBe(false);
	});
	it('is saved, restored and survives a preset change', () => {
		setSceneStorm(storm);
		expect(environmentSnapshot().storm).toEqual(storm);
		setEnvironment('night');
		const saved = JSON.parse(JSON.stringify(environmentSnapshot()));
		environmentRestore(null);
		expect(get(environment).storm).toBeUndefined();
		environmentRestore(saved);
		expect(get(environment).storm).toEqual(storm);
	});
	it('a received or loaded storm is cleaned', () => {
		const dirty = { intensity: 5, rate: 9999, evil: 'x' };
		applyRemoteEnvironment({ preset: 'night', storm: dirty, changedAt: Date.now() + 60_000 });
		expect(get(environment).storm).toMatchObject({ intensity: 1, rate: 20 });
		expect(get(environment).storm.evil).toBeUndefined();
		environmentRestore({ preset: 'night', storm: dirty });
		expect(get(environment).storm.evil).toBeUndefined();
		environmentRestore({ preset: 'night', storm: 'x' });
		expect('storm' in get(environment)).toBe(false);
	});
	it('a peer that turns it off turns it off here', () => {
		setSceneStorm(storm);
		applyRemoteEnvironment({ preset: 'night', changedAt: (get(environment).changedAt ?? 0) + 5 });
		expect(get(environment).storm).toBeUndefined();
	});
	it('a caller that does not name the storm leaves it alone, null ends it (undo)', () => {
		const before = environmentNow();
		expect(before.storm).toBe(null);
		setSceneStorm(storm);
		commitEnvironment({ preset: 'night' });
		expect(get(environment).storm).toEqual(storm);
		expect(environmentNow().storm).toEqual(storm);
		commitEnvironment(before);
		expect(get(environment).storm).toBeUndefined();
	});
});
