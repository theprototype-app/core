// @ts-nocheck — the real rapier module, a fresh instance per test (vi.resetModules)
// mac-walls-load-hold — ONE RAPIER WARMUP AT A TIME. rapier3d-compat's init() is not re-entrant: two calls that overlap
// instantiate the wasm twice, and a world built between them dies on the second. Measured on #719: a guest's Play asked
// for rapier twice in one tick (sim-on-play and the walker's query world); "memory access out of bounds" from rapier's
// finalizers, and the Tavern guest's walker fell to the plane. physics.warmup() runs through singleFlight.
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { singleFlight } from '../../src/lib/sim/singleFlight.js';

/** a rapier module nobody has initialised yet */
async function freshRapier() {
	vi.resetModules();
	return (await import('@dimforge/rapier3d-simd-compat')).default;
}
/** rapier frees each wasm object from a FinalizationRegistry made when its module loads; this one never calls back */
class InertRegistry {
	register() {}
	unregister() {}
}
/** build a world after `first`, use it after `last` */
async function worldAcross(R, first, last) {
	await first;
	const world = new R.World({ x: 0, y: -9.81, z: 0 });
	world.createCollider(R.ColliderDesc.cuboid(5, 0.5, 5));
	await last;
	for (let i = 0; i < 5; i++) world.step();
	world.createCollider(R.ColliderDesc.ball(0.5).setTranslation(0, 2, 0));
	return world.colliders.len();
}

describe('one rapier init at a time', () => {
	beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
	afterEach(() => vi.unstubAllGlobals());
	// the GC timing is what made the red load-dependent: collect here, inside this file, so a leaked corrupt world
	// fails THIS file every time (5 in 5 without the inert registry) instead of a full run now and then
	afterAll(async () => {
		setFlagsFromString('--expose_gc');
		const gc = runInNewContext('gc');
		for (let i = 0; i < 3; i++) {
			gc();
			await new Promise((r) => setTimeout(r, 20));
		}
	});

	it('why: two overlapping init() calls break a world built between them', async () => {
		// 107b-int-3: the race does not reproduce on every try (measured on the Deck: 1 run in 4 resolved instead of
		// rejecting, alone and in the full run), so the counterfactual takes up to 8 fresh modules and needs ONE break
		// 1 Dec (claude:9, the Mac #775 run at load 30): 8 tries showed no break once, with no unhandled error, so the race
		// is timing; the GATE is the singleFlight test below, and this one REPORTS when the race does not show
		// warmup-rapier-unhandled (6 Dec, 1.93.0): the doubly-initialised wasm is corrupt, and the worlds built on it are
		// never freed. When the GC later collects them, rapier's finalizers free their pointers into the swapped memory and
		// throw "unreachable" / "memory access out of bounds" outside any test: vitest counts unhandled errors and the full
		// run exits 1 with every test green (Mac, two full runs at once: 3 runs in 6). The modules this test loads are
		// thrown away, so they load with a registry that never calls back (fresh module = registries made under the stub).
		vi.stubGlobal('FinalizationRegistry', InertRegistry);
		let broke = 0;
		let tries = 0;
		for (; tries < 8 && !broke; tries++) {
			const R = await freshRapier();
			await worldAcross(R, R.init(), R.init()).then(() => {}, () => broke++);
		}
		if (!broke) console.log(`NOTE warmupOnce: overlapping init() did not break a world in ${tries} tries here (timing); the singleFlight test is the gate`);
		expect(tries).toBeGreaterThan(0);
	});

	it('singleFlight: overlapping calls share one init, and that world keeps working', async () => {
		const R = await freshRapier();
		let runs = 0;
		const init = singleFlight(() => {
			runs++;
			return R.init();
		});
		const a = init();
		const b = init();
		expect(b).toBe(a);
		expect(await worldAcross(R, a, Promise.all([b, init()]))).toBe(2);
		expect(runs).toBe(1);
	});

	it('once it settles the next call runs again (a failed load is retried, not cached)', async () => {
		let runs = 0;
		const load = singleFlight(async () => {
			runs++;
			if (runs === 1) throw new Error('offline');
			return 'in';
		});
		await expect(load()).rejects.toThrow('offline');
		await expect(load()).resolves.toBe('in');
		expect(runs).toBe(2);
	});
});
