// @ts-nocheck
// 2.0 TEMP-19: the core game rule modules are NOT in the boot list; their ids are named in moduleRequirements.js
// and one lazy chunk (games.js) holds the code. Boot, index and the id table must agree.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
const GAME_MODULE_IDS = [...readFileSync('src/lib/moduleRequirements.js', 'utf8').match(/GAME_MODULE_IDS = \[([^\]]*)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);

// the game modules pull in svelte components, which vitest does not transform: read the sources
const src = (/** @type {string} */ f) => readFileSync(f, 'utf8');
const importsOf = (/** @type {string} */ f) => [...src(f).matchAll(/^import \w+ from '\.\/(\w+)\/module\.js';/gm)].map((m) => m[1]);

describe('game modules load with their scene', () => {
	test('the id table equals the lazy chunk, in order', () => {
		expect(importsOf('src/modules/games.js')).toEqual(GAME_MODULE_IDS);
	});
	test('each module file declares the id it is listed under', () => {
		for (const id of GAME_MODULE_IDS) expect(src(`src/modules/${id}/module.js`)).toMatch(new RegExp(`^\\tid: '${id}',`, 'm'));
	});
	test('the boot list holds none of the games; the full list is boot + games', () => {
		const boot = importsOf('src/modules/boot.js');
		expect(boot.some((id) => GAME_MODULE_IDS.includes(id))).toBe(false);
		expect(src('src/modules/games.js')).toMatch(/\[\.\.\.bootModules, \.\.\.gameModules\]/);
	});
	test('the app entries boot from boot.js, never from the full list', () => {
		for (const f of ['src/App.svelte', 'src/PlayApp.svelte']) {
			const text = readFileSync(f, 'utf8');
			expect(text).toMatch(/modules\/boot\.js/);
			expect(text).not.toMatch(/modules\/games\.js/);
		}
	});
	test('no boot-path file imports games.js statically', () => {
		for (const f of ['src/lib/gameModules.js', 'src/lib/sessions.js', 'src/lib/sessionFormat.js', 'src/lib/sessionZip.js', 'src/lib/sessionApply.js', 'src/lib/sessionHandshake.js', 'src/lib/moduleRequirements.js', 'src/lib/peerHandler.svelte.js', 'src/lib/wire/receive.js', 'src/lib/wire/apply.js', 'src/lib/wire/handshake.js']) {
			expect(readFileSync(f, 'utf8')).not.toMatch(/^import .*modules\/games\.js/m);
		}
	});
});

describe('markers', () => {
	test('each game marker is the one its module wakes on', async () => {
		const GAME_MARKERS = Object.fromEntries([...src('src/lib/moduleRequirements.js').match(/GAME_MARKERS = \{([^}]*)\}/)[1].matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1], m[2]]));
		for (const id of GAME_MODULE_IDS) {
			expect(Object.keys(GAME_MARKERS)).toContain(id);
			expect(src(`src/modules/${id}/module.js`)).toContain(`'${GAME_MARKERS[id]}'`);
		}
	});
});
