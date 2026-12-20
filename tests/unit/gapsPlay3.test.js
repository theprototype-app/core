// @ts-nocheck
import { describe, it, expect } from 'vitest';

// fileHandler.svelte.js uses runes (the autosaveParks shim)
globalThis.$state ??= Object.assign((v) => v, { raw: (v) => v });
import { retiredByPlay, DIRECT_TARGET_TYPES } from '../../src/lib/flowRuntime.js';
import { findNodeSpec } from '../../src/lib/nodeCatalog.js';

// gaps-play-3: a Latch / Once with `perPlay` reads a stamp from before the session's Play began as never set.
describe('reset each Play (Latch / Once)', () => {
	const latch = (data) => ({ id: 'l', type: 'latch', data });
	it('a stamp from before this Play is retired; one from inside it is not', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 100, 200)).toBe(true);
		expect(retiredByPlay(latch({ perPlay: true }), 250, 200)).toBe(false);
	});
	it('no Play seen yet, a saved node without the key, or a round-scoped node: untouched', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 100, null)).toBe(false);
		expect(retiredByPlay(latch({}), 100, 200)).toBe(false);
		expect(retiredByPlay(latch({ perPlay: true, perRound: true }), 100, 200)).toBe(false);
	});
	it('the midnight wrap: a stamp 23 h "older" is the far side, not the last Play', () => {
		expect(retiredByPlay(latch({ perPlay: true }), 86000, 100)).toBe(false);
	});
	it('new Latch and Once nodes default to reset each Play, and show the toggle', () => {
		for (const type of ['latch', 'once']) {
			const spec = findNodeSpec(type);
			expect(spec.defaults.perPlay).toBe(true);
			expect(spec.params.some((p) => p.key === 'perPlay' && p.kind === 'toggle')).toBe(true);
		}
	});
});

// gaps-play-3: a click in one graph drives Particles / Sound on another object by `target`.
describe('Particles and Sound name their object', () => {
	it('both are direct-target types (create_flow_nodes keeps `target`, the runtime emits there)', () => {
		expect(DIRECT_TARGET_TYPES.has('particle')).toBe(true);
		expect(DIRECT_TARGET_TYPES.has('sound')).toBe(true);
	});
});

// gaps-play-3: Save scene / project as file says "not saved" + Try again when the browser storage is stuck.
describe('a failed file save says so', () => {
	it('a timed-out storage read: false, a toast naming it, and a Try again button', async () => {
		const { fileSaveOrSay } = await import('../../src/lib/fileHandler.svelte.js');
		const { toastStore } = await import('../../src/stores/appStore');
		const stuck = Object.assign(new Error('idb get timed out after 10000ms'), { timedOut: true });
		const ok = await fileSaveOrSay('tpscene', () => Promise.reject(stuck));
		expect(ok).toBe(false);
		let list = [];
		toastStore.subscribe((v) => (list = v))();
		const t = list.find((x) => String(x?.text).startsWith('Scene not saved'));
		expect(String(t?.text)).toContain('did not answer in time');
		expect(t?.actions?.map((a) => a.label)).toEqual(['Try again']);
	});
	it('a save that works answers true', async () => {
		const { fileSaveOrSay } = await import('../../src/lib/fileHandler.svelte.js');
		expect(await fileSaveOrSay('tp', async () => {})).toBe(true);
	});
});

// gaps-play-3: a playtest walk to an object stops short of it, on the floor.
describe('playtest walk to an object', () => {
	it('an object name or uuid is a walk point; stop is checked', async () => {
		const { normalizePlaytest } = await import('../../src/lib/ai/runtimeCore.js');
		const r = normalizePlaytest([{ walk: 'Guide' }, { walk: [[0, 2], 'door-uuid'], stop: 2 }]);
		expect(r.steps[0]).toEqual({ walk: [{ object: 'Guide' }], speed: 3, stop: 1 });
		expect(r.steps[1].walk[1]).toEqual({ object: 'door-uuid' });
		expect(r.steps[1].stop).toBe(2);
		expect(normalizePlaytest([{ walk: 'x', stop: 50 }]).error).toMatch(/stop/);
		// points only: the step shape is unchanged
		expect(normalizePlaytest([{ walk: [1, 2] }]).steps[0]).toEqual({ walk: [[1, null, 2]], speed: 3 });
	});
	it('approachPoint ends stop m short, coming from where the walker is', async () => {
		const { approachPoint } = await import('../../src/lib/ai/runtimeCore.js');
		expect(approachPoint([0, 1.6, 0], [10, 0.5, 0], 1)).toEqual([9, null, 0]);
		expect(approachPoint([9.5, 1.6, 0], [10, 0, 0], 1)).toEqual([9.5, null, 0]);
	});
});
