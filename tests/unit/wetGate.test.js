// The boot half of rain (wetGate.js) while its chunk is slow, or does not come at all.
import { it, expect, vi, beforeEach } from 'vitest';

const chunk = vi.hoisted(() => ({ fail: 0, tries: 0, bad: false, calls: /** @type {any[]} */ ([]), open: () => {}, gate: Promise.resolve() }));
/** @type {any} */
let gate;
/** @type {any} */
let isLocked;
let now = 0;

beforeEach(async () => {
	vi.resetModules();
	Object.assign(chunk, { fail: 0, tries: 0, bad: false, calls: [], gate: Promise.resolve() });
	now = 1000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	vi.doMock('../../src/lib/weather/wetRuntime.js', async () => {
		chunk.tries++;
		await chunk.gate;
		if (chunk.tries <= chunk.fail) throw new Error('offline');
		const say = (/** @type {string} */ name) => (/** @type {any[]} */ ...args) => void chunk.calls.push([name, ...args]);
		return { wake: say('wake'), noteWet: say('noteWet'), runPlayRain: say('runPlayRain'), tick: (/** @type {any[]} */ ...a) => {
			if (chunk.bad) throw new Error('bad frame');
			chunk.calls.push(['tick', ...a]);
		}, stop: say('stop'), driedOut: () => true };
	});
	({ isLocked } = await import('../../src/stores/sceneStore.js'));
	gate = await import('../../src/lib/weather/wetGate.js');
});
const settle = () => new Promise((r) => setTimeout(r, 30));
const hold = () => (chunk.gate = new Promise((r) => (chunk.open = () => r(undefined))));

it('keeps one call of a kind while the chunk is on its way, the newest', async () => {
	hold();
	for (let i = 0; i < 500; i++) gate.wet('noteWet', i);
	gate.wet('wake');
	chunk.open();
	await vi.waitFor(() => expect(chunk.calls).toEqual([['noteWet', 499], ['wake']]));
	expect(chunk.tries).toBe(1);
});

it('asks again after a failed load, with a pause, and the call still lands', async () => {
	chunk.fail = 1;
	isLocked.set(true);
	gate.wet('runPlayRain', 1);
	await settle();
	for (let i = 0; i < 50; i++) gate.tickWetLazy(null);
	await settle();
	expect(chunk.calls).toEqual([]);
	expect(chunk.tries).toBe(1); // not once a frame
	now += 6000;
	gate.tickWetLazy(null);
	await vi.waitFor(() => expect(chunk.calls).toEqual([['runPlayRain', 1]]));
});

it('rain from a run that ended does not fall in the next one', async () => {
	hold();
	isLocked.set(true);
	gate.wet('runPlayRain', 1);
	isLocked.set(false);
	isLocked.set(true);
	gate.wet('wake');
	chunk.open();
	await vi.waitFor(() => expect(chunk.calls).toEqual([['wake']]));
});

it('an error in the effect never reaches the frame: it stops, rests and comes back', async () => {
	gate.wet('wake');
	await vi.waitFor(() => expect(chunk.calls).toEqual([['wake']]));
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	chunk.bad = true;
	for (let i = 0; i < 10; i++) gate.tickWetLazy(null);
	expect(log).toHaveBeenCalledTimes(1);
	expect(chunk.calls).toEqual([['wake'], ['stop']]);
	chunk.bad = false;
	now += 6000;
	gate.tickWetLazy(null);
	expect(chunk.calls.at(-1)).toEqual(['tick', null]);
	log.mockRestore();
});
