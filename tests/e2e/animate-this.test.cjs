// AA2 "Animate this": the Inspector's field menu (right-click, or a long press) on a keyable value adds a key at the
// object's playhead with the value now, and the Animation window opens at that track. AI CAN USE IT TOO: the same
// channel keys are the ones key_object writes and list_clips reads (no new tool, no new field). Tier: Free.
//   1  Rotation Y axis box -> "Animate this": one rot.y track, ONE key at the playhead holding the value now, only Y
//      keyed; the Animation window is open and took the focus (animFocus consumed); ONE undo step takes it back
//   2  the Position NAME (vector menu) keys X, Y and Z; a second key at another playhead lands on the same tracks
//   3  a material slider (Roughness) and the colour row key the first material's channels
//   4  two objects selected: no "Animate this" (a set has no single playhead)
//   5  the agent package: list_clips names the channels the person keyed; key_object writes that channel on the
//      same clip, and the person's other channels stay
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/animate-this.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');

/** @param {any} page @param {number[]} pos @returns {Promise<string>} */
const makeBox = (page, pos) =>
	page.evaluate(async (p) => {
		const w = window.__tp?.test.v1;
		w.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		/** @type {any} */ let g = null;
		w.objectsGroup.subscribe((v) => (g = v))();
		const box = g.children[g.children.length - 1];
		box.position.set(p[0], p[1], p[2]);
		box.userData.physics = { mode: 'static' };
		return box.uuid;
	}, pos);

/** @param {any} page @param {string} uuid */
const select = async (page, uuid) => {
	await page.evaluate((id) => {
		localStorage.setItem('inspector:sec:Transform', 'open');
		localStorage.setItem('inspector:sec:Material', 'open');
		window.__tp.test.v1.objectActions.selectObject(id, true);
	}, uuid);
	await page.waitForTimeout(500);
};

/** the active clip's tracks as {channel: [[t, v], ...]} @param {any} page @param {string} uuid */
const tracksOf = (page, uuid) =>
	page.evaluate((id) => {
		const clip = window.__tp.test.v1.animationPreview.activeClip(id);
		/** @type {Record<string, number[][]>} */
		const out = {};
		for (const t of clip?.tracks ?? []) out[t.channel] = t.keys.map((/** @type {any} */ k) => [Math.round(k.t * 1000) / 1000, Math.round(k.v * 1000) / 1000]);
		return out;
	}, uuid);

const menuItem = (page, label) => page.locator('[role="menuitem"]').filter({ hasText: label }).first();

/** right-click a locator near its left edge @param {any} loc */
async function rclick(loc) {
	await loc.evaluate((/** @type {any} */ el) => el.scrollIntoView({ block: 'center' }));
	await loc.page().waitForTimeout(150);
	const box = await loc.boundingBox();
	const x = box.x + Math.min(box.width / 2, 20);
	const y = box.y + box.height / 2;
	const aim = await loc.page().evaluate(([px, py]) => {
		const el = document.elementFromPoint(px, py);
		return `${el?.tagName}.${String(el?.className).slice(0, 50)} "${(el?.textContent ?? '').slice(0, 20)}"`;
	}, [x, y]);
	if (process.env.AA_DEBUG) console.log(`[rclick] ${Math.round(x)},${Math.round(y)} -> ${aim}`);
	await loc.page().mouse.click(x, y, { button: 'right' });
	await loc.page().waitForTimeout(150);
}
/** @param {any} page @param {string} label */
async function pick(page, label) {
	const item = menuItem(page, label);
	try {
		await item.waitFor({ state: 'visible', timeout: 5000 });
	} catch (err) {
		const items = await page.evaluate(() => {
			/** @type {any} */ let v;
			window.__tp.test.v1.fieldMenu.fieldMenu.subscribe((x) => (v = x))();
			return JSON.stringify((v?.items ?? []).map((/** @type {any} */ i) => i.label ?? i.section));
		});
		console.log(`[pick "${label}"] menu items: ${items}`);
		throw err;
	}
	await item.click();
	await page.waitForTimeout(600);
}
const closeMenu = async (page) => {
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);
};

/** park the object's playhead at `t` (the Animation window's transport) @param {any} page @param {string} uuid @param {number} t */
const parkAt = (page, uuid, t) => page.evaluate(([id, s]) => window.__tp.test.v1.animationPreview.scrub(id, s), [uuid, t]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host', { context: { viewport: { width: 1440, height: 900 } } });
	const P = A.page;
	await P.waitForFunction(() => !!window.__tp?.test.v1?.animationPreview?.keyChannelsNow, { timeout: 20000 });

	const box = await makeBox(P, [1, 0.5, -2]);
	await P.evaluate((id) => {
		/** @type {any} */ let g = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		g.getObjectByProperty('uuid', id).rotation.set(0, 0.6, 0);
	}, box);
	await select(P, box);
	await P.evaluate(() => window.__tp.test.v1.animationClose.set(true));

	// ---------- 1  one axis of Rotation ----------
	const rotRow = P.locator('.pr', { has: P.locator('#inspector-rotation') });
	await rclick(rotRow.locator('.dn-wrap').nth(1));
	// the menu is asked for right after the click: on a loaded machine it opens some frames later (1.1 then picks the
	// very item, so an instant look was red while the item was there), so the row waits for it
	const offered = await menuItem(P, 'Animate this')
		.waitFor({ state: 'visible', timeout: 5000 })
		.then(() => true)
		.catch(() => false);
	h.check(offered, '1.0 the Rotation Y box menu offers "Animate this"');
	await pick(P, 'Animate this');
	let tr = await tracksOf(P, box);
	h.check(JSON.stringify(Object.keys(tr)) === '["rot.y"]', '1.1 only Y is keyed: ' + JSON.stringify(tr));
	h.check(JSON.stringify(tr['rot.y']) === '[[0,0.6]]', '1.2 ONE key at the playhead (0 s) holding the value now: ' + JSON.stringify(tr['rot.y']));
	// the window's code is fetched by the click: wait for it, do not time it
	await P.waitForFunction(() => { let c; window.__tp.test.v1.animationClose.subscribe((v) => (c = v))(); return c === false; }, null, { timeout: 15000 }).catch(() => {});
	const open = await P.evaluate(() => {
		/** @type {any} */ let c, f;
		window.__tp.test.v1.animationClose.subscribe((v) => (c = v))();
		window.__tp.test.v1.animationPreview.animFocus.subscribe((v) => (f = v))();
		return { closed: c, focus: f };
	});
	h.check(open.closed === false, '1.3 the Animation window opened');
	const where = await P.evaluate(() => window.__tp.test.v1.dockMenu.windowWhere('animation'));
	h.check(where === 'dock', '1.3b it opened in the bottom dock, not over the Inspector (' + where + ')');
	await h.eventually(
		() => P.evaluate(() => { /** @type {any} */ let f; window.__tp.test.v1.animationPreview.animFocus.subscribe((v) => (f = v))(); return f; }),
		(f) => f === null,
		'1.4 the window took the focus to the keyed track (animFocus consumed)',
		5000
	);
	await P.evaluate(() => window.__tp.test.v1.history.undo());
	await P.waitForTimeout(300);
	h.check(Object.keys(await tracksOf(P, box)).length === 0, '1.5 ONE Undo takes the track and its key back');
	await P.evaluate(() => window.__tp.test.v1.history.redo());
	await P.waitForTimeout(300);
	h.check(JSON.stringify((await tracksOf(P, box))['rot.y']) === '[[0,0.6]]', '1.6 Redo brings it back');
	await P.evaluate(() => window.__tp.test.v1.history.undo());
	await P.waitForTimeout(300);

	// ---------- 2  the Position vector, then a second key at another playhead ----------
	await rclick(P.locator('.pr', { has: P.locator('#inspector-position') }).locator('.pr-label'));
	await pick(P, 'Animate this');
	tr = await tracksOf(P, box);
	h.check(['pos.x', 'pos.y', 'pos.z'].every((c) => tr[c]?.length === 1), '2.1 the Position name keys X, Y and Z: ' + JSON.stringify(tr));
	await parkAt(P, box, 1);
	await P.waitForTimeout(200);
	await rclick(P.locator('.pr', { has: P.locator('#inspector-position') }).locator('.pr-label'));
	await pick(P, 'Animate this');
	tr = await tracksOf(P, box);
	h.check(Object.keys(tr).length === 3 && tr['pos.x'].map((k) => k[0]).join() === '0,1', '2.2 a second key at 1 s lands on the same three tracks: ' + JSON.stringify(tr['pos.x']));

	// ---------- 3  material rows ----------
	await parkAt(P, box, 0);
	await select(P, box);
	const rough = P.locator('.pr', { has: P.locator('.pr-label', { hasText: /^Roughness$/ }) }).first();
	await rclick(rough.locator('.pr-label'));
	await pick(P, 'Animate this');
	const matSection = P.locator('.sec-panel', { has: P.locator('.sec-panel-head', { hasText: 'Material' }) }).first();
	await rclick(matSection.locator('[data-field="Color"] input').first());
	await pick(P, 'Animate this');
	tr = await tracksOf(P, box);
	h.check(!!tr.roughness && !!tr['color.r'] && !!tr['color.g'] && !!tr['color.b'], '3.1 Roughness and Color key the material channels: ' + Object.keys(tr).join(','));

	// ---------- 4  a set of two: no Animate this ----------
	const other = await makeBox(P, [-3, 0.5, -2]);
	await P.evaluate((ids) => window.__tp.test.v1.objectActions.applySelectionSet(ids, true), [box, other]);
	await P.waitForTimeout(600);
	await rclick(P.locator('.pr', { has: P.locator('#inspector-position') }).locator('.pr-label'));
	const opened = await menuItem(P, 'Copy vector')
		.waitFor({ state: 'visible', timeout: 5000 })
		.then(() => true)
		.catch(() => false);
	h.check(opened, '4.0 premise: the field menu opened on the set');
	h.check(!(await menuItem(P, 'Animate this').isVisible().catch(() => false)), '4.1 two selected: no "Animate this"');
	await closeMenu(P);
	await select(P, box);

	// ---------- 5  the agent package reaches the same keys ----------
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(P).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, '5.0 premise: the agent joined');
		const lc = json(await call(B.client, 'list_clips', { object: box }));
		const text = JSON.stringify(lc);
		h.check(!lc.error && /position/.test(text) && /roughness/.test(text) && /color/.test(text), '5.1 list_clips names the channels the person keyed: ' + text.slice(0, 300));
		// the host lets go of the box: a selected object is the person's edit lock
		await P.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
		await P.waitForTimeout(500);
		const ko = json(await call(B.client, 'key_object', { object: box, keys: [{ t: 0, roughness: 0.1 }, { t: 2, roughness: 0.9 }], play: false }));
		h.check(!ko.error, '5.2 key_object answers: ' + JSON.stringify(ko).slice(0, 200));
		await h.eventually(() => tracksOf(P, box), (t) => JSON.stringify(t.roughness) === '[[0,0.1],[2,0.9]]', '5.3 key_object wrote the same Roughness channel the person keyed', 10000);
		tr = await tracksOf(P, box);
		const roughTracks = await P.evaluate((id) => window.__tp.test.v1.animationPreview.activeClip(id).tracks.filter((/** @type {any} */ t) => t.channel === 'roughness').length, box);
		h.check(!!tr['pos.x'] && !!tr['color.r'] && roughTracks === 1, '5.4 one Roughness track (' + roughTracks + '), the person\'s other channels stay: ' + Object.keys(tr).join(','));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
