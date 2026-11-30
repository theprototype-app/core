// mac-play-notices — THE NOTICES A PLAYER MUST SEE REACH PLAY. Every toast lives inside #editor-chrome, which Play
// hides, so no toast has ever reached a player (v1.88.0 too). A toast a player must see (`{ play: '<icon>' }`) is
// ALSO drawn by the Play notice surface (#play-notice): top centre under the banner, one at a time, the toast's own
// dismiss rules, reachable by touch and keyboard, never over the HUD's own buttons. Three of the set, in Play, on a
// desktop (1280 x 720) and a 390 px portrait phone, each in both themes (a screenshot each):
//   1. connection lost: a second tab (B, joined to A) is CLOSED while A plays -> "<B> disconnected"
//   2. the world is held: a slow-step stop during Play -> the held card (sticky), Resume (P / a tap) frees it
//   3. a script error that stopped the game: the flow runtime pauses after repeated errors -> sticky, Resume
//      (keyboard: Tab reaches the button, Enter presses it; touch: a tap)
// Then: leaving Play, the editor's toast stack and the notification history still hold what was said; and the
// play entry (/play, the slim runtime of play links) draws the same surface.
// Counterfactual (v1.88.0 / #716): no #play-notice exists (1 and 3 never reach a player; 2 is #716's own card).
//
//   APP_URL=https://localhost:7690/ OUT=/tmp node tests/e2e/play-notices.test.cjs
const h = require('./helpers.cjs');

const OUT = process.env.OUT || 'test-results';
const VIEWS = [
	{ id: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, touch: false },
	{ id: 'phone-390', ctx: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, touch: true }
];

/** @param {any} page @param {string} name a store on the test facade */
const val = (page, name) => page.evaluate((n) => { let v; window.__tp.test.v1[n].subscribe((x) => (v = x))(); return v; }, name);

async function enterPlay(page) {
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	for (let i = 0; i < 40 && (await val(page, 'isLocked')) !== true; i++) await page.waitForTimeout(100);
	await page.waitForTimeout(300);
}

/** the notice on screen: key, text, rect, buttons @param {any} page */
const notice = (page) =>
	page.evaluate(() => {
		const el = document.querySelector('#play-notice');
		if (!el) return null;
		const r = el.getBoundingClientRect();
		const cs = getComputedStyle(el);
		return {
			key: el.getAttribute('data-notice'),
			text: el.querySelector('.pn-text')?.textContent ?? '',
			rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
			visible: r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none',
			buttons: [...el.querySelectorAll('button')].map((b) => b.textContent?.trim() || b.getAttribute('aria-label')),
			bg: cs.backgroundColor,
			color: cs.color
		};
	});

/** every visible HUD button's rect @param {any} page */
const hudButtons = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('#hud-layer button')].map((b) => b.getBoundingClientRect()).filter((r) => r.width && r.height).map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }))
	);
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** the checks every shown notice must pass, then a screenshot in each theme */
async function proveShown(page, view, tag, n) {
	const W = view.ctx.viewport.width;
	h.check(!!n?.visible, `${view.id}/${tag}: the notice is on screen in Play (${JSON.stringify(n?.text ?? null)})`);
	if (!n) return;
	h.check(n.rect.left >= 0 && n.rect.right <= W + 0.5, `${view.id}/${tag}: …inside the viewport width (${Math.round(n.rect.left)}..${Math.round(n.rect.right)} of ${W})`);
	const banner = await page.locator('#play-banner').boundingBox().catch(() => null);
	if (banner) h.check(n.rect.top >= banner.y + banner.height - 0.5, `${view.id}/${tag}: …under the banner (notice top ${Math.round(n.rect.top)}, banner bottom ${Math.round(banner.y + banner.height)})`);
	const covered = (await hudButtons(page)).filter((b) => overlap(n.rect, b));
	h.check(covered.length === 0, `${view.id}/${tag}: …covering none of the HUD's own buttons (${covered.length} covered)`);
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(250);
		await page.screenshot({ path: `${OUT}/play-notices-${view.id}-${tag}-${theme}.png` });
		const c = await notice(page);
		h.check(!!c && c.bg !== c.color, `${view.id}/${tag}/${theme}: the card reads in this theme (bg ${c?.bg}, text ${c?.color})`);
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
}

h.run(async () => {
	const browser = await h.launch();
	for (const view of VIEWS) {
		const H = view.ctx.viewport.height;
		const A = await h.setupPage(browser, 'A-' + view.id, { context: view.ctx, storage: { theme: 'dark' } });
		const B = await h.setupPage(browser, 'B-' + view.id, { context: { viewport: { width: 1024, height: 700 } } });
		await h.connect(B, A);
		h.check((await A.page.evaluate(() => window.__tp.test.v1.peers && (() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p.openedPeers.size; })())) >= 1, `${view.id}: premise: B joined A`);

		// a scene to play in: a dynamic box (so a simulation runs), and a HUD button CENTRE-anchored where the notice
		// would sit (centre ~80 px from the top) — the starter games anchor every button to the centre
		await A.page.evaluate((y) => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const box = g.children[g.children.length - 1];
			box.position.set(0, 2, -4);
			box.userData.physics = { mode: 'dynamic' };
			box.updateMatrixWorld(true);
			s.hudDocs.setHudDocFor('scene', {
				screens: [{ id: 'main', name: 'Main', elements: [{ id: 'hudbtn', kind: 'button', label: 'HUD button', anchor: 'center', x: 0, y, w: 260, h: 44 }] }],
				active: 'main'
			});
		}, 80 - H / 2);
		await enterPlay(A.page);
		h.check((await val(A.page, 'isLocked')) === true, `${view.id}: premise: A is playing`);
		h.check((await hudButtons(A.page)).length > 0, `${view.id}: premise: the HUD's button is on screen in Play`);

		// ---- 1. CONNECTION LOST: the second tab is closed while A plays ------------------------------------------
		// a real tab close: pagehide sends B's goodbye (a context torn down without one takes the ~15 s silent
		// reconnect window first, then says the same)
		await B.page.close({ runBeforeUnload: true });
		await B.ctx.close().catch(() => {});
		await h.eventually(() => notice(A.page), (n) => !!n && /disconnected/.test(n.text), `${view.id}/lost: A, in Play, is told the second tab left`, 30000);
		const lost = await notice(A.page);
		if (!lost) console.log('  toasts: ' + JSON.stringify(await A.page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((x) => x?.text ?? x); })));
		await proveShown(A.page, view, 'connection-lost', lost);
		const lostToast = await A.page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.some((x) => typeof x === 'string' && /disconnected/.test(x)); });
		h.check(lostToast, `${view.id}/lost: …and the editor's toast is the same as ever (it is in the stack too)`);
		await h.eventually(() => notice(A.page), (n) => !n || !/disconnected/.test(n.text), `${view.id}/lost: a plain line leaves by itself, as a toast does (5 s)`, 9000);

		// ---- 2. THE WORLD IS HELD: a stop the app makes during Play ---------------------------------------------
		await A.page.evaluate(() => { const p = window.__tp.test.v1.physics; if (!p.isInitiator()) p.toggleSimulation(); });
		await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator()), (v) => v === true, `${view.id}/held: premise: A steps a world`, 10000);
		await A.page.evaluate(() => window.__tp.test.v1.physics.noteSlowStepsForTest(30, 50));
		await h.eventually(() => notice(A.page), (n) => n?.key === 'world-held', `${view.id}/held: the held card is the notice`, 5000);
		const held = await notice(A.page);
		await proveShown(A.page, view, 'world-held', held);
		h.check(!!held && held.buttons.some((b) => /Resume/.test(b)) && !held.buttons.includes('Dismiss'), `${view.id}/held: …Resume and no close (it is a state, not a message): ${JSON.stringify(held?.buttons)}`);
		await A.page.waitForTimeout(6000);
		h.check((await notice(A.page))?.key === 'world-held', `${view.id}/held: …still up after 6 s (sticky while the hold lasts)`);
		if (view.touch) await A.page.locator('#play-notice .pn-act').tap();
		else await A.page.keyboard.press('KeyP');
		await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator()), (v) => v === true, `${view.id}/held: ${view.touch ? 'a tap on Resume' : 'P'} starts the world again`, 10000);
		await h.eventually(() => notice(A.page), (n) => n?.key !== 'world-held', `${view.id}/held: …and the card goes with the hold`, 5000);

		// ---- 3. A SCRIPT ERROR THAT STOPPED THE GAME: the flow runtime pauses -----------------------------------
		await A.page.evaluate(() => {
			const rt = window.__tp.test.v1.flowRuntime;
			rt.failTicksForTest(130);
			for (let i = 0; i < 130; i++) rt.pumpFlowTick(performance.now());
			rt.failTicksForTest(0);
		});
		await h.eventually(() => notice(A.page), (n) => n?.key === 'flow-paused', `${view.id}/script: the paused runtime is the notice in Play`, 5000);
		const script = await notice(A.page);
		await proveShown(A.page, view, 'script-error', script);
		h.check(!!script && /Flow runtime paused/.test(script.text) && script.buttons.some((b) => /Resume/.test(b)), `${view.id}/script: …with the toast's own words and its Resume (${JSON.stringify(script?.buttons)})`);
		if (view.touch) await A.page.locator('#play-notice .pn-act').tap();
		else {
			// keyboard: Tab reaches the notice's button (real buttons in the tab order), Enter presses it
			let reached = false;
			for (let i = 0; i < 40 && !reached; i++) {
				await A.page.keyboard.press('Tab');
				reached = await A.page.evaluate(() => !!document.activeElement?.closest?.('#play-notice'));
			}
			h.check(reached, `${view.id}/script: Tab reaches the notice's Resume`);
			if (reached) await A.page.keyboard.press('Enter');
			else await A.page.locator('#play-notice .pn-act').click();
		}
		await h.eventually(() => A.page.evaluate(() => { let v; window.__tp.test.v1.flowPaused.subscribe((x) => (v = x))(); return v?.paused; }), (p) => p === false, `${view.id}/script: Resume in Play restarts the flow runtime`, 5000);
		await h.eventually(() => notice(A.page), (n) => n?.key !== 'flow-paused', `${view.id}/script: …and the notice goes`, 5000);

		// ---- an editor hint stays out of the game -------------------------------------------------------------------
		await A.page.evaluate(() => window.__tp.test.v1.showToast('An editor hint'));
		await A.page.waitForTimeout(1500);
		h.check(!/An editor hint/.test((await notice(A.page))?.text ?? ''), `${view.id}: a toast without \`play\` never reaches Play`);

		// ---- the editor still records what was said ----------------------------------------------------------------
		h.check(await h.leavePlay(A), `${view.id}: premise: A left Play`);
		const history = await A.page.evaluate(() => { let n; window.__tp.test.v1.notifications.subscribe((v) => (n = v))(); return n.map((x) => x.text); });
		// (a sticky info card — the paused flow — never had a history entry: its card is the state, unchanged here)
		h.check(history.some((t) => /disconnected/.test(t)) && history.some((t) => /Physics stopped/.test(t)), `${view.id}: the notification history holds what Play showed, as before (${JSON.stringify(history)})`);
		h.check((await notice(A.page)) === null, `${view.id}: no Play notice in the editor (the toasts are back)`);
		await h.closePeer(A);
	}

	// ---- the play entry (the slim runtime of /p/, /e/ and play links): the same surface ----------------------------
	{
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
		await ctx.addInitScript(() => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
		});
		const page = await ctx.newPage();
		await page.goto(h.URL + 'play', { waitUntil: 'domcontentloaded', timeout: 90000 });
		const ready = await page.waitForFunction(() => !!window.__tp?.test.v1?.showToast, null, { timeout: 60000 }).then(() => true, () => false);
		h.check(ready, '/play: premise: the play entry booted with its test hook');
		if (ready) {
			await page.evaluate(() => window.__tp.test.v1.showToast('Bob disconnected', undefined, { play: 'wifi-off' }));
			await h.eventually(() => notice(page), (x) => !!x?.visible, '/play: a Play notice is drawn on the play entry (it has no toasts at all)', 5000);
			const n = await notice(page);
			await page.screenshot({ path: `${OUT}/play-notices-play-entry-phone-390.png` });
			h.check(!!n && /disconnected/.test(n.text), `/play: …with the toast's words (${JSON.stringify(n?.text ?? null)})`);
		}
		await ctx.close();
	}
	await h.finish(browser);
});
