// 205 C5 ADD SKELETON, WINGS: a still four-legged model that holds its wings open gets wing bones too, by hand and by the AI.
//   1. the window shows the wing points the app found (where it starts, elbow, wrist, tip, finger tips) beside the four-leg ones;
//   2. "Show the bones" draws wing bones and changes nothing; "Try a movement" gives the bones, Flap moves the wing;
//      closing without Keep takes all of it out again;
//   3. the AI, through the agent package, gets the wing points from edit_shape bones (guess), may hand them back, makes the
//      bones from them, and animate_parts (creature, dragon) gives the movements with `flap`.
// Counterfactual: without the wing guess (guessPoints.js) there are no wing dots and no wing landmarks: 1 to 3 are red.
// Run: APP_URL='https://localhost:7460/' node tests/e2e/add-skeleton-wings.test.cjs
const h = require('./helpers.cjs');
const { foxParts } = require('./lib/foxFixture.cjs');
const { WING, wingPart } = require('./lib/wingFixture.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
const WINGS = ['wingRoot', 'wingElbow', 'wingWrist', 'wingTip'];
const far = (a, b) => Math.hypot(Math.abs(a[0]) - Math.abs(b[0]), a[1] - b[1], a[2] - b[2]);

/** bones and the pose of one wing bone, as this page has them */
const facts = (page, uuid) =>
	page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		const names = [];
		o.traverse((n) => n.isBone && names.push(n.name));
		return { bones: names.length, wing: names.filter((n) => /^Wing/.test(n)).sort().join(), graph: !!o.userData.animGraph, hand: o.getObjectByName('WingUpperL')?.quaternion.toArray().map((v) => +v.toFixed(3)).join() ?? '' };
	}, uuid);
const steps = (page) => page.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.map((e) => e.label ?? e.kind); });

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	const pet = await page.evaluate(async (parts) => {
		const run = window.__tp.test.v1.aiTools.executeAiTool;
		const made = [];
		for (const p of parts) made.push((await run('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color }))?.created?.[0]?.uuid);
		return (await run('set_pivot', { group: true, objects: made, at: [0, 0, 0], name: 'Winged pet' }))?.groupUuid ?? '';
	}, [...foxParts(), wingPart(1), wingPart(-1)]);
	h.check(!!pet, '0. (setup) a fox with two open wings is in the scene');
	const button = (name) => page.locator('#add-skeleton').getByRole('button', { name, exact: true });
	const before = await steps(page);

	console.log('\n=== 1. the wing points ===');
	await page.evaluate(async (u) => {
		const rows = [];
		const walk = (list) => list.forEach((r) => (rows.push(r), r.children && walk(r.children)));
		walk(window.__tp.test.v1.objectMenu.buildObjectMenuItems(u));
		const row = rows.find((r) => r.label === 'Add skeleton…');
		if (!row) throw new Error('no row Add skeleton');
		await row.action();
	}, pet);
	await page.locator('[data-point="hip"]').waitFor({ timeout: 30000 });
	await page.waitForTimeout(700); // the camera flies to the animal
	const dots = await page.locator('[data-point]').evaluateAll((l) => l.map((e) => e.getAttribute('data-point')));
	h.check([...WINGS, 'wingFinger1', 'wingFinger2'].every((n) => dots.includes(n)) && !dots.includes('wingFinger3'), '1. the wing points are shown, two finger tips: ' + short(dots.filter((n) => /^wing/.test(n))));
	const names = (await page.locator('.name').allTextContents()).map((s) => s.trim());
	const shot = (name) => (process.env.WING_SHOTS ? page.screenshot({ path: process.env.WING_SHOTS + '/' + name + '.png' }) : null); // pictures to look at, on request
	await shot('points');
	h.check(names.includes('Wing, where it starts') && names.includes('Wing elbow') && !names.includes('Wing tip'), '1. the two the shape does not mark are named as unsure, the tip is not: ' + short(names));

	console.log('\n=== 2. bones, then a movement ===');
	await button('Show the bones').click();
	await h.eventually(() => page.locator('.bone').count(), (n) => n >= 34, '2. the bones are drawn, wing bones among them', 5000);
	h.check((await page.locator('#add-skeleton .error').count()) === 0, '2. nothing is refused');
	await shot('bones');
	h.check((await facts(page, pet)).bones === 0 && short(await steps(page)) === short(before), '2. and nothing changed in the scene');
	await button('Try a movement').click();
	await button('Keep').waitFor({ timeout: 60000 });
	const one = await facts(page, pet);
	h.check(one.wing === 'WingFinger1L,WingFinger1R,WingFinger2L,WingFinger2R,WingHandL,WingHandR,WingLowerL,WingLowerR,WingUpperL,WingUpperR', '2. the model has the wing bones: ' + one.wing);
	const chips = await page.locator('#add-skeleton [aria-label="Movements"] button').allTextContents();
	const flap = chips.find((c) => /flap/i.test(c));
	h.check(!!flap, '2. Flap is among the movements: ' + short(chips));
	if (flap) await page.locator('#add-skeleton [aria-label="Movements"] button', { hasText: flap }).first().click();
	const seen = new Set();
	await h.eventually(async () => (seen.add((await facts(page, pet)).hand), seen.size), (n) => n >= 3, '2. the wing moves when Flap plays', 8000);
	await shot('flap');
	await button('Close without keeping').click();
	await h.eventually(() => facts(page, pet), (f) => f?.bones === 0, '2. closed without Keep: the bones are gone', 15000);
	h.check(short(await steps(page)) === short(before), '2. no step is left to undo: ' + short(await steps(page)));

	console.log('\n=== 3. the AI ===');
	let changed = 0;
	const agent = await startBridge([h.URL.replace(/\/+$/, '') + '/#' + A.id], () => changed++);
	const ai = async (tool, args) => {
		const r = await call(agent.client, tool, args);
		try {
			return json(r);
		} catch {
			return { error: r.content?.[0]?.text };
		}
	};
	try {
		await page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject()); // an object the maker holds is not the agent's
		await h.approveButton(page).click({ timeout: 60000 });
		await h.eventually(async () => changed, (n) => n > 0, '3. (setup) the agent package is in the session', 60000);
		await h.eventually(async () => json(await call(agent.client, 'status')), (st) => st?.joined && !st.loading, '3. (setup) and has the scene', 60000);
		const g = await ai('create_bones', { object: pet, guess: true });
		const L = g?.landmarks ?? {};
		h.check(g?.ok === true && WINGS.every((n) => Array.isArray(L[n])) && L.wingFingers?.length === 2 && 'wingRoot' in (g.unsure ?? {}), '3. it gets the wing points and which are unsure: ' + short({ wingTip: L.wingTip, wingFingers: L.wingFingers, unsure: g?.unsure }, 500));
		h.check(g?.ok === true && far(L.wingTip ?? [9, 9, 9], WING.wingTip) < 0.03 && far(L.wingWrist ?? [9, 9, 9], WING.wingWrist) < 0.03 && far(L.wingFingers?.[0] ?? [9, 9, 9], WING.finger1) < 0.03, '3. tip, wrist and first finger are where the wing has them');
		h.check((await facts(page, pet)).bones === 0 && short(await steps(page)) === short(before), '3. asking changes nothing');
		const put = await ai('create_bones', { object: pet, guess: true, landmarks: { wingElbow: L.wingElbow, wingFingers: L.wingFingers } });
		h.check(put?.ok === true && !('wingElbow' in (put.unsure ?? {})) && put.landmarks?.wingFingers?.length === 2, '3. points it hands back stay, and are no longer unsure: ' + short(put?.error ?? put?.unsure));
		const rig = await ai('create_bones', { object: pet, landmarks: L });
		h.check(rig?.ok === true, '3. the points make the bones: ' + short(rig));
		await h.eventually(() => facts(page, pet), (f) => f?.wing === one.wing, '3. the same wing bones as by hand', 30000);
		const cl = await ai('animate_parts', { action: 'creature', object: pet, animal: 'dragon' });
		h.check(cl?.ok === true && (cl.clips ?? []).includes('Flap') && typeof cl.params?.flap === 'string', '3. the dragon movements come with flap: ' + short({ error: cl?.error, clips: cl?.clips, params: Object.keys(cl?.params ?? {}) }, 400));
		await h.eventually(() => facts(page, pet), (f) => !!f?.graph, '3. the person has the movements', 30000);
	} finally {
		await bounded(agent.client.close().catch(() => {}), 10000);
		try {
			if (agent.transport.pid) process.kill(agent.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
