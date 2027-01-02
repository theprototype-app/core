// play-diet-195: the VR controls are a lazy chunk. loadVRControls() loads them once, publishes the namespace
// on vrControlsModule, and a failed fetch can be retried by the next press.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const VR = '../../src/lib/vr/vrControls.js';
vi.mock('../../src/lib/vr/vrBootKeep.js', () => ({}));

describe('vrControlsLazy', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.doUnmock(VR);
	});

	it('is null before the first load, then publishes the module once', async () => {
		let loads = 0;
		vi.doMock(VR, () => {
			loads++;
			return { updateVRControls: () => 'vr' };
		});
		const lazy = await import('../../src/lib/vr/vrControlsLazy.js');
		expect(get(lazy.vrControlsModule)).toBe(null);
		expect(lazy.vrControlsNow()).toBe(null);
		const a = lazy.loadVRControls();
		expect(lazy.loadVRControls()).toBe(a); // one shared load
		const m = await a;
		expect(m.updateVRControls()).toBe('vr');
		expect(get(lazy.vrControlsModule)).toBe(m);
		expect(lazy.vrControlsNow()).toBe(m);
		expect(loads).toBe(1);
	});

	it('a failed load is retried by the next call', async () => {
		vi.doMock(VR, () => {
			throw new Error('chunk fetch failed');
		});
		const lazy = await import('../../src/lib/vr/vrControlsLazy.js');
		const first = lazy.loadVRControls();
		await expect(first).rejects.toThrow();
		expect(lazy.vrControlsNow()).toBe(null);
		vi.resetModules();
		vi.doMock(VR, () => ({ updateVRControls: () => 'vr' }));
		const second = lazy.loadVRControls();
		expect(second).not.toBe(first); // a new load, not the failed one
		const m = await second;
		expect(m.updateVRControls()).toBe('vr');
		expect(lazy.vrControlsNow()).toBe(m);
	});
});
