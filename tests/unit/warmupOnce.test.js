// @ts-nocheck — the real rapier module, a fresh instance per test (vi.resetModules)
// mac-walls-load-hold — ONE RAPIER WARMUP AT A TIME. rapier3d-compat's init() is not re-entrant: two calls that overlap
// instantiate the wasm twice, and a world built between them dies on the second. Measured on #719: a guest's Play asked
// for rapier twice in one tick (sim-on-play and the walker's query world); "memory access out of bounds" from rapier's
// finalizers, and the Tavern guest's walker fell to the plane. physics.warmup() runs through singleFlight.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { singleFlight } from '../../src/lib/sim/singleFlight.js';

/** a rapier module nobody has initialised yet */
async function freshRapier() {
	vi.resetModules();
	return (await import('@dimforge/rapier3d-compat')).default;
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

	it('why: two overlapping init() calls break a world built between them', async () => {
		const R = await freshRapier();
		await expect(worldAcross(R, R.init(), R.init())).rejects.toThrow();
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
