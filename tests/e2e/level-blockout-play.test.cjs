// TEMP-10: the `level-blockout` template is a greybox you can WALK. This is its scripted play test: it
// loads the BUNDLED file the way the Templates window does and plays it to the goal.
//   1  the file: the course, a spawn, a walking Character Controller, and no old value or logic node
//      (each marker is a Pickup and a Tally counts them: library instances pinned to the file's library)
//   2  Play: the walker stands on the floor at the start pad, the three markers show, the tally reads 0
//   3  the ramp WORKS: held W from the foot of the ramp walks the player up onto the platform (real keys,
//      real physics), and on into the goal column: "Goal! 0 of 3 markers found" (the GOAL)
//   4  the three markers: each counts once and is announced once, a taken marker is gone
//   5  the goal again says 3 of 3; the start pad puts the markers back and the tally reads 0
//
//   APP_URL=https://theprototype.app:5800/ node tests/e2e/level-blockout-play.test.cjs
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
		/** @type {Record<string, {uuid: string, visible: boolean, physics: any}>} */ const out = {};
		g?.traverse((o) => {
			if (o.name && !out[o.name]) out[o.name] = { uuid: o.uuid, visible: o.visible, physics: o.userData?.physics ?? null };
		});
		return out;
	});
const said = (page) =>
	S(page, () => {
		let log = [];
		window.__tp.test.v1.gameAnnounce?.announceLog?.subscribe((v) => (log = v))();
		return log.map((l) => l.text);
	});
const walker = (page) =>
	S(page, () => {
		let st;
		window.__tp.test.v1.charController.walkerState.subscribe((v) => (st = v))();
		return st ? { source: st.source, grounded: st.grounded, ground: st.ground } : null;
	});
const eye = (page) =>
	S(page, () => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((c) => (cam = c))();
		return cam.getWorldPosition(cam.position.clone()).toArray();
	});
/** put the player at a spot (the rig the walker carries) */
const stand = (page, p) =>
	S(page, (e) => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((v) => (cam = v))();
		cam.position.set(e[0], e[1], e[2]);
		cam.updateMatrixWorld(true);
	}, p);
const walkInto = (page, uuid) => S(page, (u) => window.__tp.test.v1.flowRuntime.fireObjectEnter(u, 'player'), uuid);
const MARKERS = ['Marker 1', 'Marker 2', 'Marker 3'];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await h.answerRestore(A).catch(() => {});

	console.log('\n=== 1. the file ===');
	const loaded = await S(page, () =>
		window.__tp.test.v1.sceneTemplates.loadRemoteScene({ sceneUrl: '/templates/level-blockout/scene.tpscene', title: 'Level blockout', slug: 'level-blockout' })
	);
	h.check(loaded === true, '1. the bundled template loads (loadRemoteScene, the Templates window path)');
	await h.eventually(() => objects(page), (o) => !!(o['Floor'] && o['Ramp'] && o['Platform'] && o['Goal'] && o['Start'] && MARKERS.every((m) => o[m])), '1. the floor, the ramp, the platform, the start pad, three markers and the goal are in the scene', 30000);
	const obj = await objects(page);
	h.check(['Floor', 'Ramp', 'Platform', 'Step 1', 'Step 2', 'Cover A'].every((n) => obj[n]?.physics?.mode === 'static' && !obj[n].physics.sensor), '1. the course is solid (static bodies)');
	h.check(['Start', 'Goal', ...MARKERS].every((n) => obj[n]?.physics?.sensor === true), '1. the start pad, the markers and the goal are sensors (walked into, not bumped)');
	const spawn = await S(page, async () => {
		const sp = await window.__tp.test.v1.scenePhysics;
		let v;
		sp.scenePhysicsState_.subscribe((x) => (v = x))();
		return v?.play?.spawn ?? null;
	});
	h.check(Array.isArray(spawn?.position) && spawn.position[2] === 9, '1. the file has a spawn on the start pad (' + JSON.stringify(spawn) + ')');
	const all = await graphs(page);
	const every = Object.values(all).flatMap((g) => g.nodes ?? []);
	const scene = all.scene?.nodes ?? [];
	h.check(every.filter((n) => n.type === 'charcontroller').map((n) => n.data?.mode).join() === 'walk', '1. one Character Controller in walk mode');
	const old = every.filter((n) => OLD_VALUE_OR_LOGIC.includes(n.type)).map((n) => n.type);
	h.check(old.length === 0, '1. no old value or logic node in any graph (' + JSON.stringify(old) + ')');
	const inst = scene.filter((n) => n.type === 'script');
	const uses = inst.map((n) => String(n.data?.use ?? '').replace(/@.*/, '')).sort();
	h.check(JSON.stringify(uses) === JSON.stringify(['std/pickup', 'std/pickup', 'std/pickup', 'std/tally']), '1. the marker count is four library instances: ' + uses.join(' '));
	const lib = await S(page, () => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	h.check(inst.length === 4 && inst.every((n) => !('code' in n.data) && lib[n.data.use]?.hash === n.data.hash), '1. each one is a pin on the file\'s own library (no code of its own)');
	h.check(Object.keys(lib).length === 2, '1. the file embeds the two modules it uses, once each (' + Object.keys(lib).join(' ') + ')');
	const tally = scene.find((n) => n.data?.label === 'Markers found')?.id;

	console.log('\n=== 2. Play ===');
	await S(page, () => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(() => walker(page), (s) => !!s && s.source === 'rapier' && s.grounded && Math.abs(s.ground) < 0.2, '2. the walker stands on the floor (physics tier)', 60000);
	const e0 = await eye(page);
	h.check(Math.abs(e0[0]) < 0.5 && Math.abs(e0[2] - 9) < 0.5, '2. Play starts on the start pad (' + e0.map((v) => v.toFixed(2)).join(', ') + ')');
	await h.eventually(() => handles(page, tally), (v) => v?.count === 0 && v.left === 3, '2. the tally reads 0 markers, 3 left', 30000);
	await h.eventually(() => objects(page), (o) => MARKERS.every((m) => o[m].visible), '2. the three markers show');

	console.log('\n=== 3. up the ramp to the goal ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await stand(page, [8, 1.75, 5.5]);
	await h.eventually(() => walker(page), (s) => !!s && s.grounded && Math.abs(s.ground) < 0.2, '3. premise: at the foot of the ramp, on the floor');
	let top = 0;
	let onRamp = false;
	await page.keyboard.down('KeyW');
	const t0 = Date.now();
	let goal = false;
	while (Date.now() - t0 < 40000 && !goal) {
		await page.waitForTimeout(150);
		const s = await walker(page);
		if (s?.grounded) {
			top = Math.max(top, s.ground);
			if (s.ground > 0.5 && s.ground < 1.7) onRamp = true;
		}
		goal = (await said(page)).some((t) => t.startsWith('Goal!'));
	}
	await page.keyboard.up('KeyW');
	h.check(onRamp, '3. held W: the feet rise along the ramp');
	h.check(top > 1.9 && top < 2.1, '3. and arrive on the platform, 2 m up (highest ground ' + top.toFixed(2) + ')');
	h.check(goal, '3. GOAL: walking on into the goal column is announced (' + JSON.stringify(await said(page)) + ')');
	h.check((await said(page)).includes('Goal! 0 of 3 markers found'), '3. it says no marker was found on the way');

	console.log('\n=== 4. the markers ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	for (let i = 0; i < 3; i++) {
		await walkInto(page, obj[MARKERS[i]].uuid);
		await h.eventually(() => handles(page, tally), (v) => v?.count === i + 1, '4. ' + MARKERS[i] + ' counts: ' + (i + 1) + ' of 3');
		await h.eventually(() => objects(page), (o) => o[MARKERS[i]].visible === false, '4. and is gone from the course');
		if (i === 0) {
			await walkInto(page, obj[MARKERS[0]].uuid);
			await page.waitForTimeout(500);
			h.check((await handles(page, tally))?.count === 1, '4. touching it again does not count twice');
		}
	}
	await h.eventually(() => said(page), (l) => l.includes('Marker 3 of 3'), '4. "Marker 3 of 3" is announced');
	const log = await said(page);
	h.check(log.filter((t) => /^Marker \d of 3$/.test(t)).length === 3, '4. each marker was announced once (' + JSON.stringify(log) + ')');

	console.log('\n=== 5. the goal with all three, then again ===');
	await walkInto(page, obj['Goal'].uuid);
	await h.eventually(() => said(page), (l) => l.includes('Goal! 3 of 3 markers found'), '5. the goal says 3 of 3');
	// the real start pad: standing on it is walking into its sensor
	await stand(page, [0, 1.75, 9]);
	await h.eventually(() => objects(page), (o) => MARKERS.every((m) => o[m].visible), '5. back on the start pad: the markers are back', 20000);
	await h.eventually(() => handles(page, tally), (v) => v?.count === 0, '5. and the tally reads 0');

	await h.leavePlay(A);
	h.check(h.pageErrors(A).length === 0, 'no page errors: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await h.finish(browser);
});
