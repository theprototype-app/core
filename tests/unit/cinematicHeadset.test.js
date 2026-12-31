// @ts-nocheck
// While the Cinematic view has the graphics card the standard renderer draws nothing: a bake says so, and a
// headset session is asked for only once the view is off.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const fake = vi.hoisted(() => ({ leave: () => {} }));
vi.mock('../../src/lib/cinematic/cinematicView.js', () => ({ leaveCinematic: async () => fake.leave() }));

import { setMainReleased } from '../../src/lib/render/view.js';
import { cinematicState } from '../../src/lib/cinematic/cinematicStore.js';
import { beforeHeadset } from '../../src/lib/cinematic/beforeHeadset.js';
import { leaveForHeadset } from '../../src/lib/cinematic/cinematicState.js';
import { renderBake, BAKE_NOT_IN_CINEMATIC } from '../../src/lib/shaderBake.js';
import { globalRenderer } from '../../src/stores/sceneStore';

const mode = (m) => cinematicState.update((s) => ({ ...s, mode: m }));
afterEach(() => {
	setMainReleased(false);
	mode('off');
	globalRenderer.set(undefined);
});

describe('what the view cannot give', () => {
	it('a bake says so', () => {
		globalRenderer.set({ readRenderTargetPixels() {} });
		setMainReleased(true);
		expect(renderBake({}, 256)).toEqual({ error: BAKE_NOT_IN_CINEMATIC });
	});
});

describe('before a headset session', () => {
	it('the view is off and the context is back', async () => {
		mode('on');
		setMainReleased(true);
		fake.leave = () => setTimeout(() => (mode('off'), setTimeout(() => setMainReleased(false), 60)), 30);
		expect(await leaveForHeadset(2000)).toBe(true);
		expect(get(cinematicState).mode).toBe('off');
	});
	it('a view that takes too long says no', async () => {
		mode('on');
		setMainReleased(true);
		fake.leave = () => {};
		expect(await leaveForHeadset(120)).toBe(false);
	});
	it('asks in the same task when the view is off, and after it when it is on', async () => {
		const ask = vi.fn();
		beforeHeadset(ask, 'again');
		expect(ask).toHaveBeenCalledTimes(1);
		mode('on');
		setMainReleased(true);
		fake.leave = () => setTimeout(() => (mode('off'), setMainReleased(false)), 30);
		beforeHeadset(ask, 'again');
		beforeHeadset(ask, 'again'); // a second press meanwhile asks no second time
		expect(ask).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
	});
});
