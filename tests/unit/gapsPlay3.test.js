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
