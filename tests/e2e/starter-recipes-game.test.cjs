// TEMP-24 / TEMP-12: the `starter-recipes` template is a small game built from the three shared game
// nodes of the standard library. This is its scripted play test: it loads the BUNDLED file the way
// the Templates window does and plays it to the goal.
//   1  the file: the four recipes, the key hunt in the scene graph, and no old value or logic node
//      (Timer, Pickup, Tally and Gate are library instances pinned to the file's own library)
//   2  before the bell: a key walked into is gone, but it does not count
//   3  the bell: the timer runs, every key is back, the banner says so
//   4  three keys inside the time: each announced once, the vault opens, the timer stops (the GOAL)
//   5  the bell again: the vault shuts, the keys are back; one key, then the time runs out:
//      "Time is up", the key is back and nothing counts
//
//   APP_URL=https://theprototype.app:5800/ node tests/e2e/starter-recipes-game.test.cjs
const h = require('./helpers.cjs');

const OLD_VALUE_OR_LOGIC = ['math', 'compare', 'gate', 'select', 'maprange', 'random', 'latch', 'counter', 'once', 'clamp', 'logic', 'not', 'and', 'or'];
const S = (page, fn, arg) => page.evaluate(fn, arg);
const graphs = (page) => S(page, () => new Promise((r) => window.__tp.test.v1.flowGraphs.subscribe((g) => r(JSON.parse(JSON.stringify(g))))()));
const handles = (page, id) =>
	S(page, (id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__handles : null;
	}, id);
const objects = (page) =>
	S(page, () => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		/** @type {Record<string, {uuid: string, y: number, visible: boolean}>} */ const out = {};
		g?.traverse((o) => {
			if (o.name && !out[o.name]) out[o.name] = { uuid: o.uuid, y: o.position.y, visible: o.visible };
		});
		return out;
	});
const said = (page) =>
	S(page, () => {
		let log = [];
		window.__tp.test.v1.gameAnnounce?.announceLog?.subscribe((v) => (log = v))();
		return log.map((l) => l.text);
	});
const click = (page, uuid) => S(page, (u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), uuid);
const walkInto = (page, uuid) => S(page, (u) => window.__tp.test.v1.flowRuntime.fireObjectEnter(u, 'player'), uuid);
const KEYS = ['Key 1', 'Key 2', 'Key 3'];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await h.answerRestore(A).catch(() => {});

	console.log('\n=== 1. the file ===');
	const loaded = await S(page, () =>
		window.__tp.test.v1.sceneTemplates.loadRemoteScene({ sceneUrl: '/templates/starter-recipes/scene.tpscene', title: 'Doors, a bell and a guard', slug: 'starter-recipes' })
	);
	h.check(loaded === true, '1. the bundled template loads (loadRemoteScene, the Templates window path)');
	await h.eventually(() => objects(page), (o) => !!(o['Bell'] && o['Vault door'] && KEYS.every((k) => o[k]) && o['Guard route']), '1. the yard, the bell, three keys, the vault and the guard route are in the scene', 30000);
	const obj = await objects(page);
	const all = await graphs(page);
	const every = Object.values(all).flatMap((g) => g.nodes ?? []);
	const scene = all.scene?.nodes ?? [];
	const types = (g) => (g?.nodes ?? []).map((n) => n.type);
	h.check(types(all[obj['Door']?.uuid]).includes('toggleanim') && types(all[obj['Gate']?.uuid]).includes('onenter') && types(all[obj['Bell']?.uuid]).includes('hoveranimate') && types(all[obj['Guard']?.uuid]).includes('pathpatrol'), '1. the four recipes are in their objects\' own flows');
	const old = every.filter((n) => OLD_VALUE_OR_LOGIC.includes(n.type)).map((n) => n.type);
	h.check(old.length === 0, '1. no old value or logic node in any graph (' + JSON.stringify(old) + ')');
	const inst = scene.filter((n) => n.type === 'script');
	const uses = inst.map((n) => String(n.data?.use ?? '').replace(/@.*/, '')).sort();
	h.check(JSON.stringify(uses) === JSON.stringify(['std/gate', 'std/gate', 'std/gate', 'std/pickup', 'std/pickup', 'std/pickup', 'std/tally', 'std/timer']), '1. the key hunt is eight library instances: ' + uses.join(' '));
	const lib = await S(page, () => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	h.check(inst.length === 8 && inst.every((n) => !('code' in n.data) && lib[n.data.use]?.hash === n.data.hash), '1. each one is a pin on the file\'s own library (no code of its own)');
	const id = Object.fromEntries(scene.map((n) => [n.data?.label, n.id]));
	const timer = id['Time to find the keys'];
	const tally = id['Keys found'];
	const door0 = obj['Vault door'].y;

	console.log('\n=== 2. before the bell ===');
	await S(page, () => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(() => handles(page, tally), (v) => v?.count === 0 && v.left === 3 && v.all === false, '2. Play: the tally reads 0 keys, 3 left', 60000);
	await h.eventually(() => objects(page), (o) => KEYS.every((k) => o[k].visible), '2. the three keys show');
	await page.waitForTimeout(600); // the event pass reads "not taken" once before the first take
	await walkInto(page, obj['Key 1'].uuid);
	await h.eventually(() => objects(page), (o) => o['Key 1'].visible === false, '2. a key walked into is gone');
	await page.waitForTimeout(500);
	const early = await handles(page, tally);
	h.check(early?.count === 0 && (await handles(page, timer))?.on === false, '2. it does not count while the timer is off (count ' + early?.count + ')');

	console.log('\n=== 3. the bell ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await click(page, obj['Bell'].uuid);
	await h.eventually(() => handles(page, timer), (v) => v?.on === true && v.left > 20 && v.left <= 30, '3. ringing the bell starts the timer (30 s)');
	await h.eventually(() => objects(page), (o) => KEYS.every((k) => o[k].visible), '3. every key is back');
	await h.eventually(() => said(page), (l) => l.includes('Find the three keys'), '3. "Find the three keys" is announced');

	console.log('\n=== 4. three keys: the goal ===');
	for (let i = 0; i < 3; i++) {
		await walkInto(page, obj[KEYS[i]].uuid);
		// the third key ends the round at once (the tally stops the timer), so its count never rests at 3: the GOAL row says it
		if (i < 2) await h.eventually(() => handles(page, tally), (v) => v?.count === i + 1, '4. ' + KEYS[i] + ' counts: ' + (i + 1) + ' of 3');
		if (i === 0) {
			// a second touch of a key already taken is not a second key
			await walkInto(page, obj[KEYS[0]].uuid);
			await page.waitForTimeout(500);
			h.check((await handles(page, tally))?.count === 1, '4. touching it again does not count twice');
		}
	}
	await h.eventually(() => said(page), (l) => l.includes('The vault is open!'), '4. GOAL: "The vault is open!" is announced');
	const log = await said(page);
	h.check(log.filter((t) => /^Key \d of 3$/.test(t)).length === 3, '4. each key was announced once (' + JSON.stringify(log) + ')');
	await h.eventually(() => objects(page), (o) => o['Vault door'].y < door0 - 2.2, '4. the vault door slid down', 15000);
	await h.eventually(() => handles(page, timer), (v) => v?.on === false, '4. the timer stopped');
	await page.waitForTimeout(800);
	h.check(!(await said(page)).includes('Time is up'), '4. a stopped timer does not say "Time is up"');

	console.log('\n=== 5. again, and the time runs out ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await click(page, obj['Bell'].uuid);
	await h.eventually(() => objects(page), (o) => Math.abs(o['Vault door'].y - door0) < 0.05 && KEYS.every((k) => o[k].visible), '5. the bell again: the vault shuts and the keys are back', 15000);
	await walkInto(page, obj['Key 2'].uuid);
	await h.eventually(() => handles(page, tally), (v) => v?.count === 1, '5. one key found');
	await h.eventually(() => said(page), (l) => l.includes('Time is up'), '5. 30 s later: "Time is up"', 45000);
	await h.eventually(() => objects(page), (o) => o['Key 2'].visible === true, '5. the key is back');
	const end = await handles(page, tally);
	h.check(end?.count === 0 && !(await said(page)).includes('The vault is open!'), '5. nothing counts and the vault stays shut (count ' + end?.count + ')');

	h.check(h.pageErrors(A).length === 0, 'no page errors: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await h.finish(browser);
});
