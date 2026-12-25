// THE FINISH CARD: this device's best time and score per game and level (src/lib/roundBest.js, RoundResult.svelte).
//
//   1  a HUD game on plain game states: a won round shows its time and "New best!"; a slower one shows the best;
//      the card covers no element of the finish screen and takes no click
//   2  after a reload the best is still there (this device), and another game does not see it
//   3  "time and best" off in the HUD editor takes the card away, on brings it back; a screen with its own best keeps
//      the card out
//   4  the AI: create_hud {showBest: false} reaches the document, and its game view reads the round's result
//   5  a phone (412 x 915): the card is inside the screen
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/round-best.test.cjs   (ROUND_BEST_SHOTS=<dir> keeps pictures)
const path = require('path');
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const SHOTS = process.env.ROUND_BEST_SHOTS || '';

const HUD = {
	active: '',
	screens: [
		{ id: 'play', name: 'Play', showWhile: 'playing', elements: [{ id: 'goal', kind: 'text', label: 'Find the door', anchor: 'top-center', x: 0, y: 20, w: 200, h: 30 }] },
		{
			id: 'over',
			name: 'Finish',
			showWhile: 'over',
			input: 'menu',
			elements: [
				{ id: 'won', kind: 'text', label: 'You made it', anchor: 'center', x: 0, y: -40, w: 280, h: 60, style: { fontSize: 36 } },
				{ id: 'again', kind: 'button', label: 'Play again', anchor: 'center', x: 0, y: 40, w: 180, h: 48 }
			]
		}
	]
};

/** put the HUD in and start playing as the game `id` */
const ready = (page, id) =>
	page.evaluate(
		async ({ hud, id }) => {
			const s = window.__tp.test.v1;
			(await import('/src/lib/gameSettings.js')).forceGameId(id);
			s.hudDocs.setHudDocFor('scene', hud);
			s.gameState.setGameState('menu');
			s.isLocked.set(true);
		},
		{ hud: HUD, id }
	);
/** one round that ends after `ms`, backdated so the suite does not wait it out */
const round = async (page, ms, outcome = 'won') => {
	await page.evaluate(() => window.__tp.test.v1.gameState.setGameState('playing'));
	// the card and its watcher load with the first round
	await page.waitForTimeout(1500);
	await page.evaluate(
		({ ms, outcome }) => {
			const G = window.__tp.test.v1.gameState;
			let g;
			G.gameState.subscribe((v) => (g = v))();
			G.commitGameState({ startedAt: Date.now() - ms });
			G.setGameState('over', { outcome });
		},
		{ ms, outcome }
	);
	await page.waitForTimeout(700);
};
const card = (page) =>
	page.evaluate(() => {
		const el = document.querySelector('#round-result');
		if (!el) return null;
		const r = el.getBoundingClientRect();
		const over = [...document.querySelectorAll('#hud-layer .hud-slot')].filter((n) => {
			const b = n.getBoundingClientRect();
			return b.bottom > r.top && b.top < r.bottom && b.right > r.left && b.left < r.right;
		}).length;
		return { text: el.textContent.replace(/\s+/g, ' ').trim(), over, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, clicks: getComputedStyle(el).pointerEvents };
	});
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png') }) : null);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	console.log('\n=== 1. a won round, then a slower one ===');
	await ready(page, 'e2e-maze');
	await round(page, 42000);
	let c = await card(page);
	h.check(/^Time 0:4[2-3]\.\d\d New best!$/.test(c?.text ?? ''), '1.1 the time and New best! (' + c?.text + ')');
	h.check(c?.over === 0 && c?.inside === true && c?.clicks === 'none', '1.2 clear of the finish screen, inside the window, no clicks taken (' + JSON.stringify(c) + ')');
	await shot(page, 'desk-new');
	await round(page, 65000);
	c = await card(page);
	h.check(/^Time 1:0[5-6]\.\d\d Best 0:4[2-3]\.\d\d$/.test(c?.text ?? ''), '1.3 a slower round names the best (' + c?.text + ')');
	await shot(page, 'desk-best');
	await round(page, 3000, 'lost');
	h.check((await card(page)) === null, '1.4 a lost round has no time to show');

	console.log('\n=== 2. a reload, and another game ===');
	await h.freshReload(A, { ready: () => window.__tp?.test.v1?.hudDocs });
	await ready(page, 'e2e-maze');
	await round(page, 50000);
	h.check(/Best 0:4[2-3]/.test((await card(page))?.text ?? ''), '2.1 the best is still there after a reload (' + (await card(page))?.text + ')');
	await ready(page, 'e2e-other');
	await round(page, 90000);
	h.check(/^Time 1:3[0-1]\.\d\d New best!$/.test((await card(page))?.text ?? ''), '2.2 another game starts without one (' + (await card(page))?.text + ')');

	console.log('\n=== 3. the switch in the HUD editor ===');
	const editor = async (/** @type {boolean} */ open) => {
		await page.evaluate((open) => {
			const s = window.__tp.test.v1;
			s.isLocked.set(open ? null : true);
			s.hudEditorClose.set(!open);
			if (open) s.bottomDock.activateDock('hud');
		}, open);
		await page.waitForTimeout(1200);
	};
	const flip = async () => {
		await editor(true);
		await page.locator('.hud-screen-name', { hasText: 'Finish' }).click();
		await page.locator('#hud-screen-best-over button').click({ timeout: 10000 });
		await shot(page, 'editor');
		const v = await page.evaluate(() => window.__tp.test.v1.hudDocs.hudDocOf('scene').screens.find((s) => s.id === 'over').showBest);
		await editor(false);
		return v;
	};
	h.check((await flip()) === false, '3.1 the switch writes showBest: false');
	await round(page, 80000);
	h.check((await card(page)) === null, '3.2 off: no card');
	h.check((await flip()) === undefined, '3.3 on again: the field is gone');
	await round(page, 79000);
	h.check(/Time 1:19/.test((await card(page))?.text ?? ''), '3.4 on: the card is back');
	await page.evaluate(() => window.__tp.test.v1.hudDocs.hudRuntime.update((r) => ({ ...r, won: { ...(r.won ?? {}), text: 'Best 0:41' } })));
	await page.waitForTimeout(300);
	h.check((await card(page)) === null, '3.5 a finish screen with its own best keeps the card out');

	console.log('\n=== 4. the AI ===');
	// a page of its own: the reload above gave the first one another session id
	await h.closePeer(A);
	const H = await h.setupPage(browser, 'host');
	const host = H.page;
	await ready(host, 'e2e-ai');
	await host.evaluate(() => window.__tp.test.v1.isLocked.set(null));
	const B = await startBridge([BASE + '/#' + H.id]);
	try {
		await h.approveButton(host).click({ timeout: 60000 });
		await h.eventually(async () => json(await call(B.client, 'status')), (st) => !!st?.joined && !st.loading, '4.0 the agent joined', 60000);
		await call(B.client, 'create_hud', { screens: [{ name: 'Quiet end', showWhile: 'over', showBest: false, elements: [{ kind: 'text', text: 'The end', anchor: 'center' }] }] });
		await h.eventually(
			() => host.evaluate(() => window.__tp.test.v1.hudDocs.hudDocOf('scene').screens.find((s) => s.name === 'Quiet end')?.showBest ?? null),
			(v) => v === false,
			'4.1 create_hud showBest: false reaches the document'
		);
		await host.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await round(host, 77000);
		// the best belongs to the device that played: the person's own AI reads it in their tab, an agent that only watched has none
		const seen = await host.evaluate(async () => (await import('/src/lib/ai/runtimeTools.js')).runtimeTool('inspect_runtime', {}));
		const result = seen?.game?.result;
		h.check(result?.newBestTime === true && result.time >= 77 && result.time < 79, '4.2 the AI reads the time and the new best (' + JSON.stringify(seen?.game ?? seen).slice(0, 200) + ')');
		const watched = json(await call(B.client, 'inspect_runtime', {}));
		h.check(watched?.game?.state === 'over' && !watched.game.result, '4.3 an agent that did not play has no result of its own');
	} finally {
		await B.client.close().catch(() => {});
	}
	await h.closePeer(H);

	console.log('\n=== 5. a phone ===');
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true } });
	await ready(P.page, 'e2e-phone');
	await P.page.evaluate(() => window.__tp.test.v1.gameState.setGameVar('score', 120));
	await round(P.page, 42000);
	const p = await card(P.page);
	h.check(p?.inside === true && p?.over === 0 && /Time .*New best!.*Score 120 New best!/.test(p?.text ?? ''), '5.1 time and score, inside the screen, clear of the finish screen (' + JSON.stringify(p) + ')');
	await shot(P.page, 'phone');

	await h.finish(browser);
});
