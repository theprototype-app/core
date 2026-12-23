// @ts-nocheck: the modules environment only draws with are stood in
// The scene's wind as replicated scene data: wire in, wire out, save, restore, undo. An old scene stays as it was.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/lib/moduleSDK', () => ({ registerSystemGroup: () => {} }));
vi.mock('../../src/lib/geometries.svelte', () => ({ createLight: () => null }));

const { peers } = await import('../../src/stores/appStore');
const env = await import('../../src/lib/environment.js');
const { sceneWind } = await import('../../src/lib/wind/windField.js');
const { get } = await import('svelte/store');
const setup = await import('../../src/lib/ai/sceneSetupHistory.js');
const history = await import('../../src/lib/history.js');

const breeze = { direction: 90, strength: 6, gust: 0.5 };
let sent;
beforeEach(() => {
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	env.environmentRestore(null);
});
const stamp = () => (get(env.environment).changedAt || 0) + 5;

describe('environment.wind', () => {
	it('a scene with no wind saves nothing about it', () => {
		expect(env.environmentSnapshot()).toBeNull();
		env.setEnvironment('sunset');
		expect('wind' in env.environmentSnapshot()).toBe(false);
		expect(sceneWind()).toBeNull();
	});
	it('a set wind is live, sent, saved and restored', () => {
		env.setWind(breeze);
		expect(sceneWind()).toEqual(breeze);
		expect(sent.at(-1)).toMatchObject({ type: 'environment', wind: breeze });
		const saved = JSON.parse(JSON.stringify(env.environmentSnapshot()));
		env.environmentRestore(null);
		expect(sceneWind()).toBeNull();
		env.environmentRestore(saved);
		expect(sceneWind()).toEqual(breeze);
	});
	it('the same wind again sends nothing', () => {
		env.setWind(breeze);
		env.setWind({ ...breeze });
		expect(sent.length).toBe(1);
	});
	it('a received or loaded wind is data: range and keys', () => {
		env.applyRemoteEnvironment({ preset: 'studio', changedAt: stamp(), wind: { strength: 1e12, direction: 'x', gust: -4, script: 'no' } });
		expect(get(env.environment).wind).toEqual({ strength: 40, direction: 0, gust: 0 });
		env.environmentRestore({ preset: 'studio', wind: { strength: 1e12, script: 'no' } });
		expect(get(env.environment).wind).toEqual({ strength: 40, direction: 0, gust: 0.5 });
		env.applyRemoteEnvironment({ preset: 'studio', changedAt: stamp(), wind: 'storm' });
		expect(sceneWind()).toBeNull();
	});
	it('a sky change, and a commit that does not name the wind, leave it alone; null stills it', () => {
		env.setWind(breeze);
		env.setEnvironment('sunset');
		env.commitEnvironment({ preset: 'daylight' });
		expect(sceneWind()).toEqual(breeze);
		env.commitEnvironment({ preset: 'daylight', wind: null });
		expect(sceneWind()).toBeNull();
		expect('wind' in env.environmentSnapshot()).toBe(false);
	});
	it('undo and redo of a hand edit put the wind back', async () => {
		env.setWind(breeze);
		setup.sealHandEditsForTest();
		await history.undo();
		expect(sceneWind()).toBeNull();
		await history.redo();
		expect(sceneWind()).toEqual(breeze);
	});
});
