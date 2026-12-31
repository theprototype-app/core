// @ts-nocheck
// The glide's lazy half: when it cannot be loaded (offline for a moment, an old page after a release) the player loop asks
// again every few seconds, never at every frame, and flies as soon as it is here. No change of the controller is needed.
import { it, expect, vi, afterEach } from 'vitest';

const load = vi.hoisted(() => ({ asked: 0, fails: true }));
vi.mock('../../src/lib/flight/flightPlay.js', () => {
	load.asked++;
	if (load.fails) throw new TypeError('Failed to fetch dynamically imported module: flightPlay.js');
	return { flightPlay: { reset() {}, now: () => null } };
});
// the real controller store pulls the whole editor in: two plain stores are enough here
vi.mock('../../src/lib/inputRuntime', async () => ({ inputClaims: (await import('svelte/store')).writable([]) }));
vi.mock('../../src/lib/charController', async () => ({ charControl: (await import('svelte/store')).writable(null) }));
import { glidePlay } from '../../src/lib/playViewSeam.js';
import { charControl } from '../../src/lib/charController';

afterEach(() => vi.restoreAllMocks());

it('a failed load is asked again after a pause, not at every frame', async () => {
	let at = 1e6;
	vi.spyOn(performance, 'now').mockImplementation(() => at);
	const frames = async (n) => {
		for (let i = 0; i < n; i++) {
			glidePlay();
			await new Promise((r) => setTimeout(r, 1));
		}
	};
	await frames(5);
	expect(load.asked).toBe(0); // nobody glides: nothing is loaded
	charControl.set({ mode: 'fly', glide: { style: 'glider' } });
	await vi.waitFor(() => expect(load.asked).toBe(1));
	await frames(30);
	at += 4900;
	await frames(10);
	expect(load.asked).toBe(1);
	expect(glidePlay()).toBe(null);
	load.fails = false;
	at += 200;
	await frames(1);
	await vi.waitFor(() => expect(load.asked).toBe(2));
	await vi.waitFor(() => expect(glidePlay()).not.toBe(null));
	at += 60000;
	await frames(5);
	expect(load.asked).toBe(2); // it is here: never asked again
	charControl.set(null);
});
