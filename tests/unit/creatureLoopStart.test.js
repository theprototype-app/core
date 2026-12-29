// @ts-nocheck -- a small graph built inline
// A four-legged animal comes back to Idle and Sit at the clip's beginning, whatever the scene's clock says.
import { describe, expect, it } from 'vitest';
import { STYLE, creatureGraph } from '../../src/lib/tpanim/creatureClips.js';
import { newRun, normalizeAnimGraph, stepGraph } from '../../src/lib/tpanim/animGraph.js';

const durations = { Idle: 7, Walk: 1, Run: 0.6, Sprint: 0.5, SitDown: 1.5, Sit: 6, StandUp: 1.2, Howl: 3, SitHowl: 3 };
const names = Object.keys(durations), FPS = 60;
const graph = normalizeAnimGraph(creatureGraph({ style: STYLE.wolf ?? STYLE, H: 0.6 }));

/** run the graph; `set(seconds)` gives the parameters. Every frame: {state, times} */
function play(start, seconds, set, speeds = {}, g = graph) {
	const run = newRun(g, start), out = [];
	for (let i = 0; i <= seconds * FPS; i++) out.push(stepGraph(g, run, { speed: 0, sit: false, howl: -Infinity, ...set(i / FPS, start) }, start + i / FPS, names, durations, speeds));
	return out;
}
/** the clip's times from the frame its state came back (or first came) after `after` */
const since = (frames, state, clip, after) => {
	const from = frames.findIndex((f, i) => f.state === state && i > 0 && frames[i - 1].state === after);
	expect(from, `${after} -> ${state}`).toBeGreaterThan(0);
	return frames.slice(from).map((f) => f.times[clip]);
};

describe.each([0, 1.234, 77.7])('a four-legged animal at %s s of the scene', (start) => {
	const sit = (t) => ({ sit: t > 1 && t < 5 });
	const howl = (t, at) => (t > 1 ? { howl: at + 1 } : {}); // a trigger holds the moment it fired
	const fromZero = (times) => {
		expect(times[0]).toBeCloseTo(0, 6);
		expect(times[30]).toBeCloseTo(0.5, 5);
	};
	it('sits from the start of Sit after sitting down', () => fromZero(since(play(start, 8, sit), 'sit', 'Sit', 'down')));
	it('idles from the start of Idle after standing up', () => fromZero(since(play(start, 10, sit), 'move', 'Idle', 'up')));
	it('idles from the start of Idle after a howl', () => fromZero(since(play(start, 8, howl), 'move', 'Idle', 'howl')));
	it('sits from the start of Sit after a howl sitting', () => fromZero(since(play(start, 10, (t, at) => ({ sit: t > 1, ...(t > 4 ? { howl: at + 4 } : {}) })), 'sit', 'Sit', 'sithowl')));
});

describe('the edges of it', () => {
	it('half speed: Idle after a howl runs at half its time, and the howl is over only at its end', () => {
		const frames = play(0, 10, (t) => (t > 1 ? { howl: 1 } : {}), { Idle: 0.5, Howl: 0.5 });
		expect(since(frames, 'move', 'Idle', 'howl')[60]).toBeCloseTo(0.5, 5);
		expect(frames.filter((f) => f.state === 'howl').length / FPS).toBeGreaterThan(5.7);
	});
	it('the loop goes round', () => {
		const times = since(play(0, 14, (t) => (t > 1 ? { howl: 1 } : {})), 'move', 'Idle', 'howl');
		expect(times[7.5 * FPS]).toBeCloseTo(0.5, 4);
	});
	it('the Idle an animal starts in stays on the scene clock, so everyone sees the same', () => {
		expect(play(5, 1, () => ({})).every((f) => f.times.Idle === undefined)).toBe(true);
	});
	it('a plain idle / walk / run blend can begin at its beginning too', () => {
		const g = normalizeAnimGraph({ version: 1, entry: 'wave', params: [{ name: 'speed', type: 'float' }], states: [{ id: 'wave', clip: 'Howl', loop: false }, { id: 'move', fromStart: true, blend: { param: 'speed', idle: 'Idle', walk: 'Walk', run: 'Run' } }], transitions: [{ from: 'wave', to: 'move', fade: 0, when: [], exitTime: 1 }] });
		const times = since(play(12.3, 5, () => ({}), {}, g), 'move', 'Idle', 'wave');
		expect(times[0]).toBeCloseTo(0, 6);
		expect(times[60]).toBeCloseTo(1, 5);
	});
});
