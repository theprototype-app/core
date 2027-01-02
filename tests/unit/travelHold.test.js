// A Travel node goes through one door (levels.travelFromNode), and a hold on that door (a Play the person did not
// start themselves) keeps the open scene: the asked-for scene is noted, nothing is opened.
import { describe, it, expect } from 'vitest';
import game from '../../src/lib/nodes/families/game.js';
import { readFileSync } from 'node:fs';
import { holdNodeTravel, nodeTravelHeld } from '../../src/lib/travelHold.js';

describe('Travel node', () => {
	it('fires through travelFromNode only, with its scene name or frozen version', () => {
		/** @type {any[]} */
		const calls = [];
		const levels = {
			travelFromNode: (/** @type {any} */ to) => calls.push(['node', to]),
			travelToScene: (/** @type {any} */ n) => calls.push(['scene', n]),
			travelToLevel: (/** @type {any} */ h) => calls.push(['level', h])
		};
		const run = /** @type {any} */ (game.nodes.find((/** @type {any} */ n) => n.type === 'travel')).fire.run;
		run({}, { data: { sceneName: 'Arena', level: '', levelName: '' } }, { levelsRef: levels });
		run({}, { data: { sceneName: '', level: 'h2', levelName: 'Cave' } }, { levelsRef: levels });
		run({}, { data: { sceneName: '', level: '' } }, { levelsRef: levels });
		expect(calls).toEqual([
			['node', { sceneName: 'Arena', hash: '', levelName: '' }],
			['node', { sceneName: '', hash: 'h2', levelName: 'Cave' }]
		]);
	});

	it('a hold notes what was asked; release ends it', () => {
		expect(nodeTravelHeld('Arena')).toBe(false);
		const hold = holdNodeTravel();
		const second = holdNodeTravel();
		expect(nodeTravelHeld('Arena')).toBe(true);
		expect(nodeTravelHeld('Cave')).toBe(true);
		expect(nodeTravelHeld('Arena')).toBe(true);
		expect(hold.asked).toEqual(['Arena', 'Cave']);
		hold.release();
		expect(nodeTravelHeld('Later')).toBe(true);
		expect(hold.asked).toEqual(['Arena', 'Cave']);
		expect(second.asked).toEqual(['Arena', 'Cave', 'Later']);
		second.release();
		expect(nodeTravelHeld('Arena')).toBe(false);
		// the holder hears each asked scene once
		/** @type {string[]} */
		const heard = [];
		const third = holdNodeTravel((scene) => heard.push(scene));
		nodeTravelHeld('Arena');
		nodeTravelHeld('Arena');
		nodeTravelHeld('');
		expect(heard).toEqual(['Arena', 'another scene']);
		third.release();
	});

	it('game travel has one door: only travelFromNode opens a scene for a node or the Levels kit, behind the hold', () => {
		const read = (/** @type {string} */ f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
		const levels = read('levels.js');
		const door = levels.slice(levels.indexOf('export async function travelFromNode('), levels.indexOf('export async function travelFromNode(') + 4300);
		expect(door.indexOf('nodeTravelHeld(')).toBeGreaterThan(0);
		expect(door.indexOf('nodeTravelHeld(')).toBeLessThan(door.indexOf('travelToScene('));
		expect(door).toMatch(/travelToScene\(sceneName, \{ node: true \}\)/);
		expect(door).toMatch(/travelToLevel\(hash, levelName, \{ node: true \}\)/);
		// outside Play the question comes before any open, and it is a plain toast with buttons (a person's)
		expect(door.indexOf('nodeTravelAsk(')).toBeGreaterThan(door.indexOf('get(isLocked) === true'));
		expect(door).toMatch(/showToastById\(id, 'The game wants to go to "' \+ label \+ '"\.', armActions\(\[/);
		// Go opens the version the question named, and looks at the hold again at the press
		expect(door).toMatch(/if \(nodeTravelHeld\(label\)\) return void showToast\([^\n]*\n[^\n]*\n\s*void travelToLevel\(key, name, \{ node: true, within: TRAVEL_PULL_MS \}\)/);
		for (const f of ['nodes/families/game.js', 'gameLevels/travel.js', 'flowRuntime.js']) expect(read(f)).not.toMatch(/\.travelTo(Scene|Level)\(/);
		// the AI's Play takes the hold before it presses Play, and a check keeps it through its put-back
		const play = read('ai/playTool.js');
		const take = play.indexOf('travelHold ??= holdNodeTravel(');
		expect(take).toBeGreaterThan(0);
		expect(take).toBeLessThan(play.indexOf('started_ =\n'));
		// a start that throws lets go of it
		expect(play.slice(take, take + 1400)).toMatch(/catch \(e\) \{\s*endTravelHold\(\);/);
	});
});
