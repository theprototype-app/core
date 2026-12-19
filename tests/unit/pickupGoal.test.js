// gaps-logic-nodes: a GOAL pickup has its own event and stands outside "all pickups taken" / "left",
// so the flag at the end of a level can share a scene with the coins.
import { describe, it, expect } from 'vitest';
import pickups from '../../src/lib/kit/pickups.js';
import spec from '../../src/lib/kit/pickups.spec.js';

function world() {
	const local = {};
	let slice = pickups.initial();
	/** @type {any[]} */
	const requests = [];
	const ctx = { local, slice: () => slice, now: () => 100000, read: () => null, from: 'p1', on: () => () => {}, request: (/** @type {any} */ op, /** @type {any} */ args) => requests.push([op, args]) };
	const api = pickups.make(ctx);
	const take = (/** @type {string} */ id) => {
		const r = pickups.ops.collect(slice, [id, 1, 0, ''], ctx);
		if (r.slice) slice = r.slice;
		return (r.events ?? []).map((e) => e[0]);
	};
	return { api, take, requests };
}

describe('goal pickup', () => {
	it('the spec offers the option and the event', () => {
		const collect = /** @type {any} */ (spec.calls.find((c) => c.name === 'collect'));
		expect(collect.nodeArgs.find((/** @type {any} */ a) => a.key === 'goal')).toMatchObject({ type: 'boolean', default: false, label: 'Goal pickup' });
		expect(spec.calls.find((c) => c.name === 'goalCollected')).toMatchObject({ kind: 'event', label: 'On goal pickup taken' });
		for (const c of spec.calls) expect(c.doc ?? '').not.toMatch(/\u2014/);
	});
	it('coins pulse collected and allCollected; the goal pulses goalCollected only and is not counted', () => {
		const w = world();
		w.api.extra.register({ id: 'coin1' });
		w.api.extra.register({ id: 'coin2' });
		w.api.extra.register({ id: 'flag', goal: true });
		expect(w.api.left()).toBe(2);
		expect(w.take('coin1')).toEqual(['collected']);
		expect(w.take('flag')).toEqual(['goalCollected']);
		expect(w.api.left()).toBe(1);
		expect(w.take('coin2')).toEqual(['collected', 'allCollected']);
		expect(w.take('flag')).toEqual([]); // already taken
	});
	it('the goal taken last does not pulse allCollected a second time; a scene with only a goal never does', () => {
		const w = world();
		w.api.extra.register({ id: 'coin' });
		w.api.extra.register({ id: 'flag', goal: true });
		expect(w.take('coin')).toEqual(['collected', 'allCollected']);
		expect(w.take('flag')).toEqual(['goalCollected']);
		const only = world();
		only.api.extra.register({ id: 'flag', goal: true });
		expect(only.take('flag')).toEqual(['goalCollected']);
	});
	it('touch: false keeps a registered pickup out of the walk-over check', () => {
		const w = world();
		w.api.extra.register({ id: 'coin' });
		w.api.extra.register({ id: 'flag', goal: true, touch: false });
		const asked = w.api.extra.touchCheck([0, 1.6, 0], () => [0, 0, 0], 0);
		expect(asked).toEqual(['coin']);
	});
});
