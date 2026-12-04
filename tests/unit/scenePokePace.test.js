// @ts-nocheck
// fix-late-joiners row 1: while an ingest batch is open, scene pokes are paced by what a flush costs (3x, 16..1000 ms),
// so a big scene's object list does not eat the drain. Counterfactual: on v1.74.0 the batch cadence is a flat 16 ms.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { get } from 'svelte/store';

const S = await import('../../src/stores/sceneStore.js');

// The store measures a flush with performance.now(). On the real clock a loaded machine stretched every measured
// cost (a 20 ms flush read 359 ms; a "cheap" one could pass 5.3 ms and leave the 16 ms cadence), so the cost is
// a fake clock that only `busy` moves: what a flush costs is exactly what its subscribers spent.
let now = 1000; // non-zero: the store skips the measure when performance.now() reads 0
const busy = (ms) => {
	now += ms;
};
const settle = () => new Promise((r) => setTimeout(r, 0));
/** wait for the armed batch timer to flush (the revision moves), then for the microtask that records its cost */
async function batchFlushed(from) {
	const end = Date.now() + 10_000;
	while (get(S.sceneRevision) === from) {
		if (Date.now() > end) throw new Error('the batch timer never flushed');
		await new Promise((r) => setTimeout(r, 5));
	}
	await settle();
}
/** @type {any} */
let clock;
beforeAll(() => {
	clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterAll(() => clock.mockRestore());
S.objectsGroup.set({ children: [] }); // an object, so every poke notifies (the app's objectsGroup is a THREE.Group)

describe('batch poke pacing', () => {
	it('a cheap flush keeps the frame cadence', async () => {
		S.flushScenePokes();
		S.pokeScene();
		await settle();
		expect(S.batchPokeInterval()).toBe(16);
	});

	it('a flush that costs 20 ms spaces the next batch flush 60 ms out, and the cap holds', async () => {
		let heavy = 20;
		const off = S.objectsGroup.subscribe(() => busy(heavy));
		S.beginSceneBatch();
		const rev = get(S.sceneRevision);
		S.pokeScene();
		await batchFlushed(rev); // the batch timer flushes
		expect(S.batchPokeInterval()).toBe(60);
		heavy = 400;
		S.flushScenePokes();
		S.pokeScene();
		S.flushScenePokes();
		await settle();
		expect(S.batchPokeInterval()).toBe(1000);
		S.endSceneBatch();
		off();
		heavy = 0;
		S.pokeScene();
		await settle();
		expect(S.batchPokeInterval()).toBe(16);
	});
});
