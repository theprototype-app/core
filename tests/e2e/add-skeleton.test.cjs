// 205 ADD SKELETON: a still four-legged model gets bones by hand, on a phone, with a second person in the session.
//   1. the row in the object menu opens it; the app has guessed the points and says which it is not sure of;
//   2. one finger drags a point (the magnifier shows), beside a point it does nothing; the scene is unchanged;
//   3. "Show the bones" changes nothing in the scene; "Try a movement" gives bones and moves them on this screen only;
//   4. closing without Keep takes the bones out again, for both people;
//   5. Keep: bones and movements for both, ONE undo step takes all of it back, for both;
//   6. the AI, through the agent package, gets the same points from edit_shape bones (guess), changes nothing with it, and can make the bones.
//   7. a model that has bones is refused in plain words, with the way to the Skeleton window.
// Counterfactual: without the window there is no row, sections 1 to 5 are red; without `guess` section 6 is.
// Run: APP_URL='https://localhost:7460/' node tests/e2e/add-skeleton.test.cjs
const h = require('./helpers.cjs');
const { foxParts } = require('./lib/foxFixture.cjs');
const { birdMesh } = require('./lib/birdFixture.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

/** bones, clips and the pose of one bone, as this page has them */
const facts = (page, uuid) =>
	page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		let bones = 0,
			shapes = null;
		o.traverse((n) => {
			if (n.isBone) bones++;
			if (n.morphTargetDictionary?.WingsShut !== undefined) shapes = Object.fromEntries(Object.entries(n.morphTargetDictionary).map(([k, i]) => [k, +n.morphTargetInfluences[i].toFixed(2)]));
		});
		return { bones, shapes, clips: (o.userData.clips ?? o.userData.clipRefs ?? []).length, graph: !!o.userData.animGraph, wing: !!o.getObjectByName('WingUpperL'), leg: o.getObjectByName('FUpperL')?.quaternion.toArray().map((v) => +v.toFixed(3)).join() ?? '' };
	}, uuid);
const steps = (page) => page.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.map((e) => e.label ?? e.kind); });
const camera = (page) => page.evaluate(() => { let c; window.__tp.test.v1.globalCamera.subscribe((v) => (c = v))(); return c.position.toArray().map((v) => +v.toFixed(3)).join(); });
const dot = (page, name) => page.locator(`[data-point="${name}"]`).evaluate((e) => [parseFloat(e.style.left), parseFloat(e.style.top)]);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } }), h.setupPage(browser, 'B')]);
	const page = A.page;
	const pet = await page.evaluate(async (parts) => {
		const run = window.__tp.test.v1.aiTools.executeAiTool;
		const made = [];
		for (const p of parts) made.push((await run('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color }))?.created?.[0]?.uuid);
		return (await run('set_pivot', { group: true, objects: made, at: [0, 0, 0], name: 'Pet' }))?.groupUuid ?? '';
	}, foxParts());
	// two birds with their wings out, beside the animal: one for the person (8), one for the AI (6)
	const [gull, tern] = await page.evaluate(async (m) => {
		const run = window.__tp.test.v1.aiTools.executeAiTool;
		const out = [];
		for (const [name, x] of [['Gull', 3], ['Tern', -3]]) out.push((await run('create_mesh', { name, vertices: m.vertices, faces: m.faces, color: '#d8d8d0', position: [x, 0, 0] }))?.created?.[0]?.uuid ?? '');
		return out;
	}, birdMesh());
	await h.connect(B, A);
	await h.eventually(() => facts(B.page, pet), (f) => !!f, '0. (setup) the second person has the animal', 60000);
	await page.setViewportSize(PHONE.viewport); // the phone shell cannot dial: it is linked first, then made small
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
	const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
	const drag = async (from, to, mid) => {
		await touch('touchStart', from);
		for (let i = 1; i <= 5; i++) await touch('touchMove', from.map((v, k) => v + ((to[k] - v) * i) / 5));
		const seen = mid ? await mid() : null;
		await touch('touchEnd');
		return seen;
	};
	const open = async (which = pet) => {
		await page.evaluate(async (u) => {
			const rows = [];
			const walk = (list) => list.forEach((r) => (rows.push(r), r.children && walk(r.children)));
			walk(window.__tp.test.v1.objectMenu.buildObjectMenuItems(u));
			const row = rows.find((r) => r.label === 'Add skeleton…');
			if (!row) throw new Error('no row Add skeleton');
			window.__addSkeletonRow = row; // section 7: a menu that was open when the bones came
			await row.action();
		}, which);
		await page.locator('[data-point="hip"]').waitFor({ timeout: 30000 });
		await page.waitForTimeout(700); // the camera flies to the animal
	};
	const button = (name) => page.locator('#add-skeleton').getByRole('button', { name, exact: true });

	console.log('\n=== 1. the points ===');
	const before = await steps(page);
	await open();
	const unsure = await page.locator('.dot.unsure').evaluateAll((l) => l.map((e) => e.dataset.point));
	h.check((await page.locator('[data-point]').count()) >= 17, '1. every joint of one side has a point');
	h.check(unsure.includes('shoulder') && unsure.includes('hip'), '1. shoulder and hip are marked as not sure: ' + short(unsure));
	h.check((await page.locator('.name').count()) === unsure.length, '1. only the unsure points have a name');
	h.check((await page.locator('#add-skeleton').getByRole('radio', { name: 'Top', exact: true }).count()) === 0 && (await page.locator('[data-point="wingTip"]').count()) === 0, '1. four legs: no Top view and no wing points');

	console.log('\n=== 2. one finger ===');
	const at = await dot(page, 'hip'), to = [at[0] + 14, at[1] - 10];
	const glass = await drag(at, to, () => page.locator('.glass canvas').isVisible());
	h.check(glass === true, '2. the magnifier shows while a point is dragged');
	await h.eventually(() => dot(page, 'hip'), (p) => Math.hypot(p[0] - to[0], p[1] - to[1]) < 2, '2. the point is where the finger left it', 5000);
	h.check(!(await page.locator('.dot.unsure').evaluateAll((l) => l.map((e) => e.dataset.point))).includes('hip'), '2. a placed point is sure');
	const cam = await camera(page);
	await drag([40, 130], [200, 230]);
	h.check((await camera(page)) === cam, '2. one finger beside the points does not turn the view');
	h.check(short(await steps(page)) === short(before), '2. nothing in the scene changed');

	console.log('\n=== 3. bones, then a movement ===');
	await button('Show the bones').click();
	await h.eventually(() => page.locator('.bone').count(), (n) => n >= 20, '3. the bones are drawn', 5000);
	h.check((await facts(page, pet)).bones === 0 && short(await steps(page)) === short(before), '3. and still nothing changed');
	await button('Try a movement').click();
	await button('Keep').waitFor({ timeout: 60000 });
	const chips = await page.locator('#add-skeleton [aria-label="Movements"] button').evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).map((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight));
	h.check(chips.length >= 9 && chips.every(Boolean), '3. every movement is on the phone screen: ' + short(chips));
	const one = await facts(page, pet);
	await h.eventually(() => facts(page, pet), (f) => f.leg !== one.leg, '3. the front leg moves', 8000);
	await h.eventually(() => facts(B.page, pet), (f) => f?.bones === one.bones && f.bones > 0, '3. the second person has the bones', 60000);
	const still = await facts(B.page, pet);
	await page.waitForTimeout(500);
	h.check((await facts(B.page, pet)).leg === still.leg, '3. and does not see the trial move');

	console.log('\n=== 4. closed without Keep ===');
	await button('Close without keeping').click();
	await h.eventually(() => facts(page, pet), (f) => f?.bones === 0, '4. the bones are gone', 15000);
	await h.eventually(() => facts(B.page, pet), (f) => f?.bones === 0, '4. for the second person too', 30000);
	h.check(short(await steps(page)) === short(before), '4. no step is left to undo: ' + short(await steps(page)));

	console.log('\n=== 5. Keep ===');
	await open();
	await button('Show the bones').click();
	await button('Try a movement').click();
	await button('Keep').waitFor({ timeout: 60000 });
	await button('Keep').click();
	await page.locator('#add-skeleton').waitFor({ state: 'detached', timeout: 30000 });
	const kept = await facts(page, pet);
	h.check(kept.bones > 0 && kept.graph, '5. bones and movements stay: ' + short(kept));
	h.check(short(await steps(page)) === short([...before, 'Add skeleton']), '5. one step to undo: ' + short(await steps(page)));
	await h.eventually(() => facts(B.page, pet), (f) => f?.bones === kept.bones && f.graph, '5. the second person has both', 60000);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => facts(page, pet), (f) => f?.bones === 0 && !f.graph, '5. one undo takes all of it', 15000);
	await h.eventually(() => facts(B.page, pet), (f) => f?.bones === 0 && !f.graph, '5. for the second person too', 30000);

	console.log('\n=== 6. the AI ===');
	await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
	await page.setViewportSize({ width: 1280, height: 800 });
	let changed = 0;
	const agent = await startBridge([h.URL.replace(/\/+$/, '') + '/#' + A.id], () => changed++);
	const ai = async (args) => {
		const r = await call(agent.client, 'create_bones', args);
		try {
			return json(r);
		} catch {
			return { error: r.content?.[0]?.text };
		}
	};
	try {
		await page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject()); // an object the maker holds is not the agent's
		await h.approveButton(page).click({ timeout: 60000 });
		await h.eventually(async () => changed, (n) => n > 0, '6. (setup) the agent package is in the session', 60000);
		await h.eventually(async () => json(await call(agent.client, 'status')), (st) => st?.joined && !st.loading, '6. (setup) and has the scene', 60000);
		const g = await ai({ object: pet, guess: true });
		h.check(g?.ok === true && g.landmarks?.tail?.length >= 2 && 'hip' in g.unsure, '6. it gets the points and which are unsure: ' + short(g, 500));
		h.check((await facts(page, pet)).bones === 0 && short(await steps(page)) === short(before), '6. asking changes nothing');
		const put = await ai({ object: pet, guess: true, landmarks: { hip: g.landmarks.hip } });
		h.check(put?.ok === true && !('hip' in put.unsure), '6. a point it gives is no longer unsure: ' + short(put?.unsure));
		const rig = await ai({ object: pet, landmarks: g.landmarks });
		h.check(rig?.ok === true, '6. the points make the bones: ' + short(rig));
		const bg = await ai({ object: tern, guess: true });
		h.check(bg?.ok === true && bg.kind === 'bird' && Array.isArray(bg.landmarks?.wingTip) && !bg.landmarks.shoulder, '6. a bird: it gets the bird points: ' + short({ kind: bg?.kind, unsure: bg?.unsure, error: bg?.error }, 400));
		const brig = await ai({ object: tern, landmarks: bg?.landmarks ?? {} });
		h.check(brig?.ok === true, '6. a bird: the points make the bones: ' + short(brig, 200));
		await h.eventually(() => facts(page, tern), (f) => f?.wing === true && f.bones > 20, '6. a bird: wing bones in the scene', 30000);
		const moves = json(await call(agent.client, 'animate_parts', { action: 'creature', object: tern }));
		h.check(moves?.ok === true && moves.animal === 'bird' && ['Fly', 'Glide', 'Peck'].every((n) => moves.clips?.includes(n)), '6. a bird: its movements by the agent package: ' + short({ animal: moves?.animal, clips: moves?.clips, speeds: moves?.speeds, error: moves?.error }, 300));
	} finally {
		await bounded(agent.client.close().catch(() => {}), 10000);
		try {
			if (agent.transport.pid) process.kill(agent.transport.pid);
		} catch {}
	}
	console.log('\n=== 7. a model that has bones ===');
	await page.evaluate(() => window.__addSkeletonRow.action());
	const said = (await page.locator('#add-skeleton [role="alert"]').innerText({ timeout: 15000 })).trim();
	h.check(/already has a skeleton\. Open the Skeleton window/.test(said) && !/call/.test(said), '7. it says so in a person\'s words: ' + said);
	await button('Open Skeleton').click();
	await h.eventually(async () => [await page.locator('#add-skeleton').count(), await page.locator('#skeleton-window').count()].join(), (v) => v === '0,1', '7. and opens the Skeleton window', 15000);

	console.log('\n=== 8. a bird ===');
	const steps8 = await steps(page);
	await open(gull);
	const tab = (name) => page.locator('#add-skeleton').getByRole('radio', { name, exact: true });
	h.check((await page.locator('[data-point="wingTip"]').count()) === 1 && (await page.locator('[data-point="wingWrist"]').count()) === 1 && (await page.locator('[data-point="shoulder"]').count()) === 0, '8. the app sees a bird: wing points, no front leg');
	const side = await camera(page);
	await tab('Top').click();
	await h.eventually(() => camera(page), (c) => c !== side, '8. Top turns the view over the wings', 5000);
	await button('Show the bones').click();
	await h.eventually(() => page.locator('.bone').count(), (n) => n >= 20, '8. the bird bones are drawn', 5000);
	await button('Try a movement').click();
	await button('Keep').waitFor({ timeout: 60000 });
	const chips8 = await page.locator('[aria-label="Movements"] .chip').evaluateAll((l) => l.map((e) => e.textContent.trim()));
	h.check(chips8.length >= 6 && !chips8.some((c) => /trot|howl/i.test(c)), '8. the movements are a bird\'s: ' + short(chips8));
	await button('Keep').click();
	await page.locator('#add-skeleton').waitFor({ state: 'detached', timeout: 30000 });
	const kept8 = await facts(page, gull);
	h.check(kept8.wing === true && kept8.bones > 20 && kept8.graph && kept8.leg === '', '8. wing bones and movements stay: ' + short(kept8));
	h.check(short(await steps(page)) === short([...steps8, 'Add skeleton']), '8. one step to undo');
	await h.eventually(() => facts(B.page, gull), (f) => f?.bones === kept8.bones && f.graph && f.wing, '8. the second person has both', 60000);
	// the shut wings and the thighs have shapes of their own on the skin: on while it stands, for both
	const stands = (f) => f?.shapes?.WingsShut === 1 && f.shapes.ThighForwardL === 0 && f.shapes.ThighForwardR === 0;
	for (const [p, who] of [[page, 'this person'], [B.page, 'the second person']]) await h.eventually(() => facts(p, gull), stands, '8. the wings lie shut for ' + who, 20000);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	for (const [p, who] of [[page, 'this person'], [B.page, 'the second person']]) await h.eventually(() => facts(p, gull), (f) => f?.bones === 0 && !f.shapes, '8. undo takes bones and shapes away for ' + who, 30000);
	await page.evaluate(() => window.__tp.test.v1.history.redo());
	for (const [p, who] of [[page, 'this person'], [B.page, 'the second person']]) await h.eventually(() => facts(p, gull), (f) => f?.bones === kept8.bones && stands(f), '8. redo brings them back for ' + who, 60000);
	await page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(page, gull), (f) => f?.bones === kept8.bones && f.graph && stands(f), '8. saved and loaded again it still stands with its wings shut', 60000);

	await h.finish(browser);
});
