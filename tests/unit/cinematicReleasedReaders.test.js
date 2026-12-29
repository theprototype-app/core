// @ts-nocheck
// While the Cinematic view has the graphics card the standard renderer draws nothing: a saved picture is the view's own or none, and a
// headset session is asked for only once the view is off.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const fake = vi.hoisted(() => ({ leave: () => {}, shot: null }));
vi.mock('../../src/lib/cinematic/cinematicView.js', () => ({ leaveCinematic: async () => fake.leave(), viewShot: async (o) => fake.shot(o), viewStill: async () => null }));

import { setMainReleased, keepThumbnail, keptThumbnail, thumbnailFirst } from '../../src/lib/render/view.js';
import { cinematicState } from '../../src/lib/cinematic/cinematicStore.js';
import { leaveForHeadset } from '../../src/lib/cinematic/cinematicState.js';
import { viewportThumbnail } from '../../src/lib/sessionFormat.js';
import { renderBake, BAKE_NOT_IN_CINEMATIC } from '../../src/lib/shaderBake.js';
import { captureThumb } from '../../src/lib/film/filmThumb.js';
import { globalRenderer, globalScene, globalCamera } from '../../src/stores/sceneStore';

const mode = (m) => cinematicState.update((s) => ({ ...s, mode: m }));
afterEach(() => {
	setMainReleased(false);
	keepThumbnail(null);
	mode('off');
	globalRenderer.set(undefined);
	vi.useRealTimers();
});

describe('a saved picture', () => {
	it('waits for nothing while the standard renderer draws', () => {
		expect(thumbnailFirst()).toBe(null);
	});
	it('is none, never an empty one, when the view made none', () => {
		const render = vi.fn();
		globalRenderer.set({ render, domElement: {} });
		setMainReleased(true);
		expect(viewportThumbnail()).toBe(null);
		expect(render).not.toHaveBeenCalled();
	});
	it('is the one the view made a moment ago, and an old one does not count', () => {
		vi.useFakeTimers();
		setMainReleased(true);
		keepThumbnail('data:image/webp;base64,AA');
		expect(viewportThumbnail()).toBe('data:image/webp;base64,AA');
		vi.advanceTimersByTime(6000);
		expect(keptThumbnail()).toBe(null);
	});
	it('that fails leaves the save without one', async () => {
		fake.shot = () => { throw new Error('No picture'); };
		setMainReleased(true);
		keepThumbnail('data:old');
		await thumbnailFirst();
		expect(viewportThumbnail()).toBe(null);
	});
});

describe('what the view cannot give', () => {
	it('a bake says so', () => {
		globalRenderer.set({ readRenderTargetPixels() {} });
		setMainReleased(true);
		expect(renderBake({}, 256)).toEqual({ error: BAKE_NOT_IN_CINEMATIC });
	});
	it("a take's row has no picture", async () => {
		globalRenderer.set({ render() { throw new Error('drawn'); } });
		globalScene.set({});
		globalCamera.set({});
		setMainReleased(true);
		expect(await captureThumb({})).toBe(null);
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
});
