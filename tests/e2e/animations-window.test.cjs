// 206 A1: the Animations window on a person, with a second person in the session:
//   1. Inspector > Character opens it on the picked figure; the list holds the avatar motions, grouped by kind;
//   2. the pictures move, and looking changes nothing: no undo step, no clip file, the figure stands still, B has nothing;
//   3. search narrows the list; a press shows the movement large; Use plays it for both, one undo step takes it back;
//   4. a clip file made for another skeleton says "Does not fit" and Use stays off;
//   5. View: a changed layout is kept after closing; "Uses it" puts a movement on with one press;
//   6. on a phone the window is the whole screen and Use is in reach; a late joiner has the movement.
// Counterfactual: on the base there is no #animations-window.
// The big page only (View > Place); the row, which is the start setting, has its own suite: animations-row.
// Run: APP_URL='https://localhost:7431/' node tests/e2e/animations-window.test.cjs
const h = require('./helpers.cjs');
const OUT = process.env.SHOTS || '';

const states = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.animatedImports.animatedObjects.subscribe((m) => r(JSON.parse(JSON.stringify(m))))()));
const uuidOf = (page, name) => page.evaluate((n) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.find((c) => c.name === n)?.uuid ?? null))()), name);
const undoSteps = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((s) => r(s.length))()));
/** what looking must not change */
const facts = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g.getObjectByProperty('uuid', u);
					const bones = [];
					o.traverse((b) => b.isBone && bones.push(...b.quaternion.toArray().map((v) => +v.toFixed(4))));
					r(JSON.stringify({ bones, refs: o.userData.clipRefs ?? [], cfg: o.userData.humanoid ?? null, at: o.position.toArray() }));
				})()
			),
		uuid
	);
/** a canvas's picture: how much of it is drawn, and a sum to compare two moments */
const picture = (page, sel) =>
	page.evaluate((s) => {
		const c = document.querySelector(s);
		if (!c || !c.width) return { ink: 0, sum: 0 };
		const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		let ink = 0, sum = 0;
		for (let i = 3; i < d.length; i += 4) if (d[i] > 40) ink++, (sum = (sum * 31 + i + d[i - 3]) % 1000000007);
		return { ink: ink / (d.length / 4), sum };
	}, sel);
const moves = async (page, sel) => {
	const a = await picture(page, sel);
	let b = a;
	for (let i = 0; i < 12 && b.sum === a.sum; i++) await page.waitForTimeout(250), (b = await picture(page, sel));
	return { a, b };
};
const shot = async (page, name) => OUT && page.screenshot({ path: OUT + '/' + name + '.png' });

(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await A.page.evaluate(async () => {
		const bytes = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		await window.__tp.test.v1.fileHandler.importFile(new File([bytes], 'knight.glb'), 'Knight', undefined, [0, 0, 0]);
	});
	await h.eventually(() => uuidOf(B.page, 'Knight'), (u) => !!u, 'premise: B has the knight', 30000);
	const knight = await uuidOf(A.page, 'Knight');

	console.log('\n=== 1. open ===');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), knight);
	await A.page.evaluate(() => localStorage.setItem('animations:layout', '{"place":"page"}')); // the big page; the row has its own suite (animations-row)
	await A.page.click('#character-animations');
	await A.page.waitForSelector('#animations-window [data-move="avatars:Walking_A"]', { timeout: 30000, state: 'attached' });
	h.check((await A.page.textContent('#animations-figure')).includes('Knight · Person'), '1. it opens on the picked figure');
	const heads = await A.page.$$eval('#animations-list h3', (l) => l.map((e) => e.textContent.trim().replace(/\s+\d+$/, '')));
	h.check(heads[0] === 'Moving' && heads.includes('Resting'), '1. grouped by kind: ' + heads.join(', '));

	console.log('\n=== 2. looking changes nothing ===');
	const before = { a: await facts(A.page, knight), undo: await undoSteps(A.page) };
	await A.page.fill('#animations-find', 'walking a');
	await h.eventually(() => A.page.$$eval('#animations-list [data-move]', (l) => l.map((e) => e.dataset.move)), (l) => l.includes('avatars:Walking_A') && l.length < 8, '2. search narrows the list');
	await A.page.click('[data-move="avatars:Walking_A"]');
	await h.eventually(() => picture(A.page, '#animations-stage'), (p) => p.ink > 0.01, '2. the large picture is drawn', 20000);
	const large = await moves(A.page, '#animations-stage'), tile = await moves(A.page, '[data-move="avatars:Walking_A"] canvas');
	h.check(large.a.sum !== large.b.sum, '2. it moves (drawn ' + (large.a.ink * 100).toFixed(0) + ' %)');
	h.check(tile.b.ink > 0.03 && tile.a.sum !== tile.b.sum, '2. and so does the small one (drawn ' + (tile.b.ink * 100).toFixed(0) + ' %)');
	h.check((await facts(A.page, knight)) === before.a, '2. the figure in the scene did not move and has nothing new');
	h.check((await undoSteps(A.page)) === before.undo, '2. no undo step');
	const wide = (await A.page.locator('#animations-window').boundingBox()).width;
	h.check(wide > 600 && wide <= 740, '2. the window leaves the scene in sight: ' + wide + ' px of 1280');
	h.check(!((await states(B.page))[knight]?.clips ?? []).includes('Walking_A'), '2. B got nothing');
	await shot(A.page, 'desktop');

	console.log('\n=== 3. use, and undo ===');
	await A.page.click('#animations-use');
	for (const [p, who] of [[A, 'A'], [B, 'B']]) await h.eventually(() => states(p.page), (m) => m[knight]?.clip === 'Walking_A' && m[knight]?.playing, '3. ' + who + ': the knight walks', 20000);
	h.check((await undoSteps(A.page)) === before.undo + 1, '3. one undo step');
	await A.page.waitForSelector('[data-move="own:Walking_A"]', { timeout: 10000 }).then(() => h.check(true, '3. the list has it under this figure now'), () => h.check(false, '3. the list has it under this figure now'));
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	for (const [p, who] of [[A, 'A'], [B, 'B']]) await h.eventually(() => states(p.page), (m) => !(m[knight]?.clips ?? []).includes('Walking_A'), '3. ' + who + ': one undo takes it away', 20000);

	// 4 builds its clip file through /src modules: a dev server only
	const devSources = await h.devOfficialListing(A.page);
	if (!devSources) h.sectionNotRun('4 a clip for another skeleton', 'dev', 'this app serves no /src modules (a built or live site); run on a dev server');
	let crab = '';
	if (devSources) {
		console.log('\n=== 4. a clip for another skeleton ===');
		crab = await A.page.evaluate(async () => {
			const T = window.__tp.test.v1.THREE;
			const { tpFromThreeClip, encodeTpanim } = await import('/src/lib/tpanim/format.js');
			const { addItemFromBytes } = await import('/src/lib/explorer.js');
			const root = new T.Group(), claw = new T.Bone();
			claw.name = 'Claw';
			root.add(claw);
			const clip = new T.AnimationClip('Pinch', 1, [new T.QuaternionKeyframeTrack('Claw.quaternion', [0, 1], [0, 0, 0, 1, 0, 0.7, 0, 0.7])]);
			const item = await addItemFromBytes(encodeTpanim(tpFromThreeClip(root, clip, { fps: 30 })), 'Pinch.tpanim');
			return item?.hash ?? '';
		});
		h.check(!!crab, '4. premise: a clip file for a claw');
	}
	await A.page.click('#animations-window [aria-label="Close"]');
	const open = (req) => A.page.evaluate((r) => window.__tp.test.v1.characterUi.openAnimations(r), req);
	await open({ targets: [knight] });
	if (devSources) {
		await A.page.fill('#animations-find', 'pinch');
		await A.page.click(`[data-move="file:${crab}"]`);
		await h.eventually(() => A.page.textContent(`[data-move="file:${crab}"]`), (t) => /Does not fit/.test(t), '4. the row says it does not fit', 15000);
		h.check(await A.page.isDisabled('#animations-use'), '4. Use is off');
		h.check(/made for another skeleton/.test(await A.page.textContent('.aw-why')), '4. and says why');
	}

	console.log('\n=== 5. View ===');
	await A.page.click('#animations-view');
	await A.page.locator('#animations-view-options').getByText('Uses it', { exact: true }).click();
	await A.page.locator('#animations-view-options').getByText('Source', { exact: true }).click();
	await A.page.click('#animations-window [aria-label="Close"]');
	await open({ targets: [knight] });
	await A.page.waitForSelector('[data-move="avatars:Idle"]', { state: 'attached', timeout: 20000 });
	h.check((await A.page.$$eval('#animations-list h3', (l) => l.map((e) => e.textContent))).some((t) => t.includes('Avatar motions')), '5. sorted by source after closing and opening');
	await A.page.fill('#animations-find', 'walking a');
	await A.page.click('[data-move="avatars:Walking_A"]');
	for (const [p, who] of [[A, 'A'], [B, 'B']]) await h.eventually(() => states(p.page), (m) => m[knight]?.clip === 'Walking_A' && m[knight]?.playing, '5. ' + who + ': one press puts it on', 20000);

	// asked for again while it is open: it goes to the figure asked for
	await A.page.evaluate(async () => {
		const bytes = await (await fetch('/avatars/barbarian.glb')).arrayBuffer();
		await window.__tp.test.v1.fileHandler.importFile(new File([bytes], 'barbarian.glb'), 'Barbarian', undefined, [2, 0, 0]);
	});
	const second = await uuidOf(A.page, 'Barbarian');
	await open({ targets: [second] });
	await h.eventually(() => A.page.textContent('#animations-figure'), (t) => t.includes('Barbarian'), '5. asked for on another figure while open: it shows that one', 20000);
	await open({ targets: [knight] });
	await h.eventually(() => A.page.textContent('#animations-figure'), (t) => t.includes('Knight'), '5. and back', 20000);

	console.log('\n=== 6. phone, late joiner ===');
	await A.page.setViewportSize({ width: 393, height: 852 });
	await A.page.fill('#animations-find', '');
	await A.page.waitForTimeout(800);
	const box = await A.page.locator('#animations-window').boundingBox(), use = await A.page.locator('#animations-use').boundingBox();
	h.check(box.width >= 390 && use.y + use.height <= 852 && use.height >= 32, '6. whole screen, Use in reach: ' + JSON.stringify([box.width, use.y, use.height]));
	h.check((await A.page.evaluate(() => document.querySelector('#animations-list').scrollWidth - document.querySelector('#animations-list').clientWidth)) <= 1, '6. nothing hangs over the side');
	await shot(A.page, 'phone');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => states(C.page), (m) => m[knight]?.clip === 'Walking_A' && m[knight]?.playing, '6. C, who joined late: the knight walks', 40000);
	await h.finish(browser);
})().catch((e) => {
	console.log('SCRIPT FAILED', e);
	process.exit(1);
});
