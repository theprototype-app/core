// @ts-nocheck: test fixtures read as plain data
// A scene saved by an older version opens whole: from a file, from the Sessions list and from the checkpoints. The saves in
// tests/fixtures/saves/scene-<version>.json.br were written by those versions themselves (savedScene.js says how).
import { test, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { openWorld, differences, reset, seedIds } from './world.js';
import { buildScene, openAll, pictures, seen, writeAll } from './savedScene.js';

const dir = new URL('../../fixtures/saves/', import.meta.url);
const saves = readdirSync(dir).filter((f) => /^scene-.*\.json\.br$/.test(f));
let W;
beforeAll(async () => {
	W = await openWorld('A');
	pictures();
	seedIds(7);
}, 60000);

/** opens in all three places and is what it was @param {any} save */
const whole = async (save) => {
	const places = [];
	await openAll(W, save, (place, now, answer) => {
		places.push(place);
		expect(answer, place).toBeTruthy();
		expect(differences(save.seen, now), place).toEqual([]);
	});
	expect(places).toEqual(['file', 'session', 'checkpoint']);
};

// writes a fixture instead: in the tree of the version it is for (then brotli it)
if (process.env.SAVES_OUT)
	test.only('write', async () => {
		await buildScene(W);
		writeFileSync(process.env.SAVES_OUT, JSON.stringify(await writeAll(W)));
	}, 60000);

test('there is a save of 2.8.0, 2.9.0 and 2.9.1', () => expect(saves).toEqual(['2.8.0', '2.9.0', '2.9.1'].map((v) => 'scene-' + v + '.json.br')));
for (const name of saves)
	test(name.slice(6, -8) + ': a file, a stored session and a checkpoint open whole, and again after this version saved them', async () => {
		const save = JSON.parse(brotliDecompressSync(readFileSync(new URL(name, dir))).toString());
		// the fixture holds what it is about
		expect(Object.values(save.seen.objects).filter((o) => o.pictures?.map)).toHaveLength(8);
		expect([save.seen.graphs, save.seen.clips, save.seen.joints].map((x) => Object.keys(x).length)).toEqual([2, 1, 1]);
		await whole(save);
		await whole({ ...(await writeAll(W)), seen: save.seen });
	}, 60000);
test('this version: repeated pictures are stored once in all three places, and it opens whole', async () => {
	await reset(W);
	await buildScene(W);
	const save = await writeAll(W);
	expect(save.session.sharedPictures).toHaveLength(2);
	expect(save.checkpoint.sharedPictures).toHaveLength(2);
	expect(seen(W)).toEqual(save.seen);
	await whole(save);
}, 60000);
