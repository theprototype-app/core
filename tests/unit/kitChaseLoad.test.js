// @ts-nocheck
// kit.chase: when its lazy rules cannot be loaded (offline, an old page after a release) the kit asks again every few
// seconds, never at every tick, and runs them as soon as they are here.
import { it, expect, vi, afterEach } from 'vitest';

const load = vi.hoisted(() => ({ asked: 0, fails: true, ticks: 0 }));
vi.mock('../../src/lib/chase/chasePlay.js', () => {
	load.asked++;
	if (load.fails) throw new TypeError('Failed to fetch dynamically imported module: chasePlay.js');
	return { tickChase: () => void load.ticks++, chaseDebug: () => null };
});
import { kit, tickKit } from '../../src/lib/kit/runtime.js';

afterEach(() => vi.restoreAllMocks());

it('a failed load is asked again after a pause, not at every tick', async () => {
	let at = 1e6;
	vi.spyOn(performance, 'now').mockImplementation(() => at);
	const ticks = async (n) => {
		for (let i = 0; i < n; i++) {
			tickKit();
			await new Promise((r) => setTimeout(r, 1));
		}
	};
	await ticks(5);
	expect(load.asked).toBe(0); // no wall in the scene: nothing is loaded
	kit.impls.chase.extra.configure({ points: [[0, 0, 0], [0, 0, 100]] });
	await ticks(1);
	await vi.waitFor(() => expect(load.asked).toBe(1));
	await ticks(30);
	at += 4900;
	await ticks(10);
	expect(load.asked).toBe(1);
	load.fails = false;
	at += 200;
	await ticks(1);
	await vi.waitFor(() => expect(load.asked).toBe(2));
	await vi.waitFor(() => {
		tickKit();
		expect(load.ticks).toBeGreaterThan(0);
	});
	kit.impls.chase.extra.configure(null);
});
