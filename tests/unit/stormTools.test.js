// @ts-nocheck
// the storm for the AI (set_look sky {storm}) and in the graph (Lightning, Set Storm, On Lightning)
import { describe, it, expect } from 'vitest';
import { planStorm } from '../../src/lib/ai/sceneSetupCore.js';
import { STORM_PRESETS } from '../../src/lib/storm/stormCore.js';
import setLook from '../../src/lib/agent/catalog/set_look.js';
import scene from '../../src/lib/nodes/families/scene.js';
import { setStormHandler, runStorm, stormMoment } from '../../src/lib/playLookHook.js';

describe('set_look sky {storm}', () => {
	it('takes a preset, fields, null and off', () => {
		expect(planStorm('violent').storm).toEqual(STORM_PRESETS.violent);
		expect(planStorm({ preset: 'distant', rate: 2 }).storm).toEqual({ ...STORM_PRESETS.distant, rate: 2 });
		expect(planStorm(null).storm).toBe(null);
		expect(planStorm('off').storm).toBe(null);
	});
	it('the question names what is asked for', () => {
		const w = planStorm({ preset: 'violent', rate: 20 }).words.join();
		for (const part of ['violent', '20 strikes a minute', 'thunder']) expect(w).toContain(part);
	});
	it('says what it does not know instead of guessing', () => {
		expect(planStorm('tornado').error).toContain('violent');
		expect(planStorm({ speed: 3 }).error).toContain('storm.speed');
		expect(planStorm({ preset: '__proto__' }).error).toBeTruthy();
		expect(planStorm(7).error).toBeTruthy();
	});
});

describe('the listing', () => {
	it('has the storm under the sky action, behind the same question as the sky', () => {
		const sky = JSON.stringify(setLook).match(/"storm":\{"type":\["string","object","null"\]/g);
		expect(sky?.length).toBe(1);
	});
});

describe('the nodes hand over the replicated stamp', () => {
	it('no handler yet (no environment): silent', () => {
		setStormHandler(null);
		expect(() => runStorm('lightning', { data: {}, id: 'a', at: 1 })).not.toThrow();
		expect(stormMoment({}, 5, 0)).toBe(null);
	});
	it('Lightning and Set Storm fire on a seen stamp only, On Lightning is derived', () => {
		const by = Object.fromEntries(scene.nodes.map((n) => [n.type, n]));
		const calls = [];
		for (const t of ['lightning', 'setstorm']) {
			expect(by[t].fire.gate).toBe('seen');
			by[t].fire.run({ id: 'n', type: t }, { data: by[t].defaults, stamp: 42 }, { runStorm: (n, d, s) => calls.push([n.type, s]) });
		}
		expect(calls).toEqual([['lightning', 42], ['setstorm', 42]]);
		expect(by.onlightning.schedule).toEqual({ beat: 'storm' });
	});
});
