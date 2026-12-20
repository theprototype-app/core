// @ts-nocheck
import { describe, it, expect } from 'vitest';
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
