// TEMP-13 (2.0): the `starter-game` template, rebuilt in the kit look as a game of two levels whose logic is
// library nodes only. This is its scripted play test, on the REAL .tpscene: the sibling scenes checkout's
// templates/starter-game/scene.tpscene, or STARTER_GAME_TPSCENE=<path> (a lane builds it into a scratch
// --out dir with scripts/author-templates.cjs --only starter-game).
//   1  the file: the village, the hill, the two levels, the menus, the third-person walker; the beacon's
//      graph is nine library instances pinned to the file's own library; no old value or logic node
//   2  Play opens on the title screen; Play starts in the village; the Guide talks to who walks up
//   3  a click on the beacon without wood: "The beacon needs wood", no flame
//   4  the portal past the gate: the hill level, the walker stands on the ground there
//   5  three logs: each gone and announced once, then "That is all the wood"; still no flame
//   6  the click: "The beacon is lit!" (the GOAL); the flame stays after the spark is over
//   7  back through the portal: the village level, the beacon is still lit
//
//   STARTER_GAME_TPSCENE=<file> APP_URL=https://theprototype.app:5800/ node tests/e2e/starter-game-play.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const SCENES_REPO = [path.resolve(__dirname, '../../../theprototype.app-scenes'), path.resolve(__dirname, '../../../scenes')].find((p) => fs.existsSync(p));
const TPSCENE = process.env.STARTER_GAME_TPSCENE || (SCENES_REPO && path.join(SCENES_REPO, 'templates/starter-game/scene.tpscene'));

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
		/** @type {Record<string, {uuid: string, visible: boolean}>} */ const out = {};
		g?.traverse((o) => {
			if (o.name && !out[o.name]) out[o.name] = { uuid: o.uuid, visible: o.visible };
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
const walker = (page) =>
	S(page, () => {
		let st;
		window.__tp.test.v1.charController.walkerState.subscribe((v) => (st = v))();
		return st;
	});
const level = (page) => S(page, () => window.__tp.test.v1.kit.kit.impls.levels?.current?.() ?? null);
/** put the player at a spot (the rig the walker carries) */
const stand = (page, p) =>
	S(page, (e) => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((v) => (cam = v))();
		cam.position.set(e[0], e[1], e[2]);
		cam.updateMatrixWorld(true);
	}, p);
const LOGS = ['Log 1', 'Log 2', 'Log 3'];

h.run(async () => {
	if (!TPSCENE || !fs.existsSync(TPSCENE)) h.fixtureMissing('templates/starter-game/scene.tpscene in a sibling scenes checkout and no STARTER_GAME_TPSCENE');
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	await h.answerRestore(A).catch(() => {});

	console.log('\n=== 1. the file ===');
	const bytes = Array.from(fs.readFileSync(TPSCENE));
	await S(page, async (arr) => {
		const s = window.__tp.test.v1;
		const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		await s.sessions.applySession(payload, { backup: false });
	}, bytes);
	const NAMES = ['Guide', 'Well', 'Village gate', 'To the hill', 'Hill pad', 'Halfway up', 'Back to the village', 'Beacon', 'Beacon flame', ...LOGS];
	await h.eventually(() => objects(page), (o) => NAMES.every((n) => o[n]), '1. the village, the hill, the portals, the checkpoints, the logs and the beacon are in the scene', 60000);
	const obj = await objects(page);
	const all = await graphs(page);
	const every = Object.values(all).flatMap((g) => g.nodes ?? []);
	const old = every.filter((n) => OLD_VALUE_OR_LOGIC.includes(n.type)).map((n) => n.type);
	h.check(old.length === 0, '1. no old value or logic node in any graph (' + JSON.stringify(old) + ')');
	const cc = every.filter((n) => n.type === 'charcontroller').map((n) => n.data?.mode + '/' + n.data?.camera);
	h.check(cc.length === 1 && cc[0] === 'walk/third', '1. one Character Controller: walk, third person (' + JSON.stringify(cc) + ')');
	h.check((all[obj['Guide'].uuid]?.nodes ?? []).some((n) => n.type === 'dialogue'), '1. the Guide has its Dialogue');
	const beacon = all[obj['Beacon'].uuid]?.nodes ?? [];
	const inst = beacon.filter((n) => n.type === 'script');
	const uses = inst.map((n) => String(n.data?.use ?? '').replace(/@.*/, '')).sort();
	const WANT = ['std/gate', 'std/pickup', 'std/pickup', 'std/pickup', 'std/pickup', 'std/tally', 'std/tally', 'std/tally', 'std/timer'];
	h.check(JSON.stringify(uses) === JSON.stringify(WANT), "1. the beacon's graph is nine library instances: " + uses.join(' '));
	const lib = await S(page, () => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	h.check(inst.length === 9 && inst.every((n) => !('code' in n.data) && lib[n.data.use]?.hash === n.data.hash), "1. each one is a pin on the file's own library (no code of its own)");
	const setup = await S(page, () => {
		const g = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const s = window.__tp.test.v1;
		return { levels: (g(s.scenePhysics.scenePhysicsState_)?.levels?.list ?? []).map((l) => l.id), title: g(s.scenePhysics.scenePlay)?.menus?.title?.title, saves: g(s.scenePhysics.scenePlay)?.menus?.saves?.on };
	});
	h.check(JSON.stringify(setup.levels) === JSON.stringify(['village', 'hill']), '1. two levels: village, hill (' + JSON.stringify(setup.levels) + ')');
	h.check(setup.title === 'The Beacon' && setup.saves === true, '1. the title screen and the save slots are set (' + JSON.stringify(setup) + ')');
	const id = Object.fromEntries(beacon.map((n) => [n.data?.label, n.id]));
	const wood = id['Logs gathered'];
	const lit = id['The beacon is lit'];

	console.log('\n=== 2. Play: the title, the village, the Guide ===');
	await S(page, () => window.__tp.test.v1.isLocked.set(true));
	await page.locator('#game-title-screen').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
	h.check(await page.locator('#game-title-screen').isVisible(), '2. entering Play opens on the title screen');
	h.check((await page.locator('#game-title-screen .ts-title').textContent())?.trim() === 'The Beacon', '2. the title reads "The Beacon"');
	await page.locator('[data-title-item="play"]').click();
	await h.eventually(() => page.locator('#game-title-screen').isVisible(), (v) => v === false, '2. Play closes the title');
	await h.eventually(() => walker(page), (s) => !!s && s.source === 'rapier' && s.grounded && Math.abs(s.ground) < 0.06, '2. the walker stands on the village ground (rapier tier)', 30000);
	const lv = await level(page);
	h.check(lv === 'village' || lv === '', '2. the game starts in the village, the first level ("' + lv + '")');
	await h.eventually(() => handles(page, wood), (v) => v?.count === 0 && v.left === 3 && v.all === false, '2. the tally reads 0 logs, 3 left', 60000);
	h.check((await objects(page))['Beacon flame'].visible === false, '2. the beacon is out');
	await stand(page, [1.5, 1.75, 7]);
	await h.eventually(() => page.locator('#dialogue-box .dialogue-speaker').textContent().catch(() => ''), (t) => /Guide/.test(t ?? ''), '2. walking up to the Guide opens the talk', 15000);
	await stand(page, [0, 1.75, -4]);
	await page.keyboard.press('Escape').catch(() => {});
	await page.waitForTimeout(600);
	if (await page.locator('#game-pause-menu, [data-pause-item="resume"]').first().isVisible().catch(() => false)) await page.locator('[data-pause-item="resume"]').click().catch(() => {});

	console.log('\n=== 3. the beacon without wood ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await page.waitForTimeout(600); // the event pass reads "no click yet" once before the first click
	await click(page, obj['Beacon'].uuid);
	await h.eventually(() => said(page), (l) => l.includes('The beacon needs wood'), '3. a click without wood: "The beacon needs wood"');
	await page.waitForTimeout(2200); // the spark is over
	h.check((await objects(page))['Beacon flame'].visible === false && (await handles(page, lit))?.taken === false, '3. no flame');

	console.log('\n=== 4. the portal ===');
	await stand(page, [0, 1.75, -12]);
	await h.eventually(() => level(page), (l) => l === 'hill', '4. walking into the portal goes to the hill level', 30000);
	await h.eventually(() => walker(page), (s) => !!s && s.source === 'rapier' && s.grounded && Math.abs(s.ground) < 0.06, '4. the walker stands on the hill ground', 20000);

	console.log('\n=== 5. three logs ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	for (let i = 0; i < 3; i++) {
		await walkInto(page, obj[LOGS[i]].uuid);
		await h.eventually(() => handles(page, wood), (v) => v?.count === i + 1, '5. ' + LOGS[i] + ' counts: ' + (i + 1) + ' of 3');
		await h.eventually(() => objects(page), (o) => o[LOGS[i]].visible === false, '5. ' + LOGS[i] + ' is gone');
		if (i === 0) {
			await walkInto(page, obj[LOGS[0]].uuid);
			await page.waitForTimeout(500);
			h.check((await handles(page, wood))?.count === 1, '5. touching it again does not count twice');
		}
	}
	await h.eventually(() => said(page), (l) => l.includes('That is all the wood'), '5. "That is all the wood" is announced');
	const log5 = await said(page);
	h.check(log5.filter((t) => /^Log \d of 3$/.test(t)).length === 3, '5. each log was announced once (' + JSON.stringify(log5) + ')');
	await page.waitForTimeout(600);
	h.check((await objects(page))['Beacon flame'].visible === false, '5. wood alone does not light the beacon');

	console.log('\n=== 6. the click: the goal ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await click(page, obj['Beacon'].uuid);
	await h.eventually(() => said(page), (l) => l.includes('The beacon is lit!'), '6. GOAL: "The beacon is lit!" is announced');
	await h.eventually(() => objects(page), (o) => o['Beacon flame'].visible === true, '6. the flame shows');
	await page.waitForTimeout(2500); // the spark is over
	h.check((await objects(page))['Beacon flame'].visible === true && (await handles(page, lit))?.taken === true, '6. the beacon stays lit after the spark');
	h.check(!(await said(page)).includes('The beacon needs wood'), '6. no "needs wood" with all the wood');

	console.log('\n=== 7. back to the village ===');
	await stand(page, [68, 1.75, 10]);
	await h.eventually(() => level(page), (l) => l === 'village', '7. the portal back goes to the village level', 30000);
	await page.waitForTimeout(1000);
	const end = await objects(page);
	h.check(end['Beacon flame'].visible === true && LOGS.every((n) => end[n].visible === false), '7. the beacon is still lit and the logs stay taken');

	h.check(h.pageErrors(A).length === 0, 'no page errors: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await h.leavePlay(A).catch(() => {});
	await h.finish(browser);
});
