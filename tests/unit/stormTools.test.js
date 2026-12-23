// @ts-nocheck
// the storm for the AI (set_look sky {storm}) and in the graph (Lightning, Set Storm, On Lightning)
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { planStorm, planNamedLook, planSky, skyWords } from '../../src/lib/ai/sceneSetupCore.js';
import { lookKindOf, cleanSummary } from '../../src/lib/agent/confirmCore.js';
import { STORM_PRESETS } from '../../src/lib/storm/stormPresets.js';

import setLook from '../../src/lib/agent/catalog/set_look.js';
import scene from '../../src/lib/nodes/families/scene.js';
import { stormMoment } from '../../src/lib/storm/stormHook.js';

describe('set_look sky {storm}', () => {
	it('takes a preset, fields, null and off', () => {
		expect(planStorm('violent').storm).toEqual(STORM_PRESETS.violent);
		expect(planStorm({ style: 'distant', rate: 2 }).storm).toEqual({ ...STORM_PRESETS.distant, rate: 2 });
		expect(planStorm(null).storm).toBe(null);
		expect(planStorm('off').storm).toBe(null);
	});
	it('the question names what is asked for', () => {
		const w = planStorm({ style: 'violent', rate: 20 }).words.join();
		for (const part of ['violent', '20 strikes a minute', 'thunder']) expect(w).toContain(part);
	});
	it('says what it does not know instead of guessing', () => {
		expect(planStorm('tornado').error).toContain('violent');
		expect(planStorm({ speed: 3 }).error).toContain('storm.speed');
		expect(planStorm({ style: '__proto__' }).error).toBeTruthy();
		expect(planStorm(7).error).toBeTruthy();
	});
});

describe('the listing', () => {
	it('a storm alone is enough to ask for, and it never hides the rain (or the sky) asked for beside it', () => {
		const more = (/** @type {any} */ args) => /** @type {any} */ (planNamedLook(args, { scene: {}, project: {}, builtins: {} })).more;
		expect(more({ storm: 'violent' })).toBe(false);
		expect(more({ storm: 'violent', rain: { level: 1 } })).toBe(true); // planSky checks the rain and names it in the question
		expect(more({ storm: 'violent', fog: null })).toBe(true);
		expect(more({})).toBe(true); // nothing asked: planSky says what to give
	});
	it('the question names the storm, the wind and the rain however long the rest is (it is cut at a length)', () => {
		const long = (/** @type {string} */ c) => c.repeat(60);
		const named = /** @type {any} */ (planNamedLook({ preset: long('a'), saveLook: long('b'), rain: { level: 1 }, fog: null }, { scene: { [long('a')]: { background: '#101010' } }, project: {}, builtins: {} }));
		expect(named.words.join()).toMatch(/a{23}…/);
		const storm = /** @type {any} */ (planStorm({ style: 'distant', near: 5000, far: 5000, intensity: 1, rate: 13.5 })).words;
		const sky = /** @type {any} */ (planSky({ rain: { level: 1 }, fog: null, exposure: 2 }, { presets: {}, hdris: {}, payload: {}, preset: 'studio', exposure: 1 })).words;
		const asked = cleanSummary('the sky: ' + skyWords({ storm, wind: ['wind 39.5 m/s toward -180°, gusts 100 %'], named: named.words, sky, rain: true }).join(', '));
		for (const w of ['storm with lightning', '13.5 strikes a minute', 'thunder', 'wind 39.5 m/s', 'rain at 100 %']) expect(asked).toContain(w);
	});
	it('a style is named only while its distance and strength are its own', () => {
		expect(planStorm({ style: 'distant' }).words[0]).toContain('a distant storm');
		const w = planStorm({ style: 'distant', near: 20, far: 20, intensity: 1 }).words[0];
		expect(w).not.toContain('distant');
		expect(w).toContain('from 20 m, strength 100 %');
	});
	it('asks as itself: an Always for the sky was given before it could flash on every screen', () => {
		const tool = readFileSync('src/lib/ai/sceneSetupTools.js', 'utf8');
		expect(tool).toMatch(/args\?\.storm !== undefined \? \{ askAs: 'set_storm' \}/);
		expect(tool).toMatch(/LOOK_FIELDS = \[[^\]]*'storm'/); // beside a wind, the storm is still planned
		expect(lookKindOf('set_sky')).toBe('sky');
		expect(lookKindOf('set_storm')).toBe(null); // no standing answer covers it
	});
	it('a rain asks as itself too: an Always for the sky was given before it could wet every surface', () => {
		const tool = readFileSync('src/lib/ai/sceneSetupTools.js', 'utf8');
		expect(tool).toMatch(/args\?\.rain !== undefined \? \{ askAs: 'set_rain' \}/);
		expect(lookKindOf('set_rain')).toBe(null);
		const now = { presets: {}, hdris: {}, payload: {}, preset: 'studio', exposure: 1 };
		const words = (/** @type {any} */ rain) => /** @type {any} */ (planSky({ rain }, now)).words[0];
		expect(words({ level: 0.75, puddles: 1 })).toBe('rain at 75 %');
		expect(words({ level: 7 })).toBe('rain at 100 %');
		expect(words({ puddles: 1 })).toBe('the rain');
		expect(words({ level: 0, puddles: 1 })).toBe('no rain'); // standing water is level x puddles: nothing stays wet
		expect(words(null)).toBe('no rain');
	});
	it('has the storm under the sky action, behind the same question as the sky', () => {
		const sky = JSON.stringify(setLook).match(/"storm":\{"type":\["string","object","null"\]/g);
		expect(sky?.length).toBe(1);
	});
});

describe('the nodes hand over the replicated stamp', () => {
	it('nothing loaded yet: On Lightning has no moment', () => {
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
