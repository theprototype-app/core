// play-join-answer-reachable — THE HOST ANSWERS A JOIN WITHOUT LEAVING PLAY (claude:9, 2 Dec, from
// play-guest-viewer-measure): the host is in Play with the pointer held, a join request arrives. The in-game card says
// "Esc to answer"; Escape (and the pause menu's Join requests page) must reach Admit and Decline in ANY played scene,
// not only in a scene that counts as a game. The answer stays the person's press (nothing is let in before it), and
// Admit gives the newcomer the viewer role (the cloud plugin's roles). No role, wire or consent rule changes.
//
//  1 a plain scene (no spawn, no game HUD) played: the card shows, nobody is let in, Escape opens the menu with
//    Join requests and the host is still in Play; Decline by keyboard (arrows + Enter): B hears no, not in
//  2 a second dial (C): Admit by the keyboard on the Join requests page → C is in as a VIEWER, the host never left
//    Play; with nobody waiting the plain scene's Escape leaves Play again (the 1.89 behaviour, unchanged)
//  3 a game scene (a spawn): the card's "Esc to answer" and the menu still work the same way (the neighbour)
//
// The cloud plugin (roles) is loaded by default (E2E_CLOUD_PLUGIN overrides; needs the network).
// DEV SERVER ONLY for the default plugin: a built app allows scripts from its own address (script-src self), refuses
// the plugin and stands in for it safely (guests are viewers, rolesInfo stays empty). The premise then fails and the
// suite stops there.
//   APP_URL=https://localhost:6080/ node tests/e2e/play-join-answer-reachable.test.cjs
process.env.E2E_CLOUD_PLUGIN = process.env.E2E_CLOUD_PLUGIN || 'https://theprototype.pages.dev/cloud-plugin.js';
const h = require('./helpers.cjs');

const one = (page, path) =>
	page.evaluate((p) => {
		let obj = window.__tp?.test.v1;
		for (const k of p.split('.')) obj = obj?.[k];
		let v;
		obj?.subscribe?.((x) => (v = x))();
		return v;
	}, path);
const locked = (page) => one(page, 'isLocked');
const openTo = (peer, id) => peer.page.evaluate((x) => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(!!p?.connections?.[x]?.open))()), id);
const roleOf = (page, id) =>
	page.evaluate((cid) => {
		let ri;
		window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
		return ri?.roleOf?.(cid) ?? null;
	}, id);
const diag = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const g = (st) => { let v; st?.subscribe?.((x) => (v = x))(); return v; };
		return {
			locked: g(s.isLocked),
			free: g(s.playPointerFree),
			shell: g(s.gameKit.gameShell.shellMenu),
			available: s.gameKit.gameShell.shellMenuAvailable?.(),
			pending: (g(s.pendingApprovals) ?? []).map((a) => a.peerId),
			plock: document.pointerLockElement ? document.pointerLockElement.tagName : null,
			keys: (/** @type {any} */ (window).__pjKeys ?? []).slice(-6),
			dbg: (() => { const d = s.gameKit.gameShell.gameShellDebug(); return { opens: d.opens, items: d.items.slice(-5) }; })(),
			title: g(s.gameMenusKit?.gameMenus?.titleScreen)?.open,
			card: !!document.querySelector('#play-join-card'),
			menu: !!document.querySelector('#game-shell-menu'),
			items: [...document.querySelectorAll('[data-shell-item]')].map((b) => b.getAttribute('data-shell-item')),
			active: document.activeElement?.tagName + '#' + (document.activeElement?.id || '') + '.' + String(document.activeElement?.className || '').slice(0, 30)
		};
	});
async function poll(fn, ms) {
	const until = Date.now() + ms;
	let last = null;
	while (Date.now() < until) {
		last = await fn().catch(() => null);
		if (last) return last;
		await new Promise((r) => setTimeout(r, 400));
	}
	return last;
}
async function enterPlay(page) {
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	for (let i = 0; i < 40 && (await locked(page)) !== true; i++) await page.waitForTimeout(100);
	await page.waitForTimeout(400);
}
async function dial(P, hostId) {
	await (await h.openDial(P.page)).fill(hostId);
	await P.page.getByRole('button', { name: 'Connect', exact: true }).click();
}
/** the keyboard only: arrows until `sel` has focus, then Enter. @returns {Promise<boolean>} */
async function pressByKeys(page, sel, max = 16) {
	for (let i = 0; i < max; i++) {
		if (await page.evaluate((s) => !!document.activeElement?.matches?.(s), sel)) {
			await page.keyboard.press('Enter');
			return true;
		}
		await page.keyboard.press('ArrowDown');
		await page.waitForTimeout(80);
	}
	return false;
}
/** a card waits, then Escape and the menu's Join requests page by keys; @returns where the keys landed */
async function toJoinsPage(page, tag) {
	await page.locator('#play-join-card').waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
	const card = await page.locator('#play-join-card').isVisible();
	h.check(card, tag + '.1 the in-game join card shows over Play');
	h.check((await locked(page)) === true, tag + '.2 the host is in Play');
	await page.waitForTimeout(2500);
	const pend = (await one(page, 'pendingApprovals')) ?? [];
	h.check(pend.length === 1, tag + '.3 nothing answers for the host: the card still waits after 2.5 s (' + pend.length + ')');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);
	const menu = await page.locator('#game-shell-menu').isVisible().catch(() => false);
	if (!menu) console.log('  ' + tag + '.4 state: ' + JSON.stringify(await diag(page)));
	h.check(menu, tag + '.4 Escape opens the pause menu');
	h.check((await locked(page)) === true, tag + '.5 …and the host is still in Play');
	const joins = menu && (await pressByKeys(page, '[data-shell-item="joins"]'));
	h.check(joins, tag + '.6 the keyboard reaches Join requests (arrows + Enter)');
	const t0 = Date.now();
	// the row waits on the event, not on a number (190-int, measured 2 Dec): the list mounts in 4-5 task hops, and on a
	// software-GL slot (2 fps) every hop waits one whole frame = 1.7-4.3 s, against 0-1 frames (2-25 ms) on real GPUs;
	// 60 s is a hang guard only, the note below keeps the measured time in the log
	await page.locator('#game-join-requests').waitFor({ state: 'visible', timeout: 60000 }).catch(() => {});
	const list = await page.locator('#game-join-requests').isVisible().catch(() => false);
	// (a note, not a row) how long the page took to show its list, against the cards waiting: the list is a lazy
	// part of the menu, and a host who does not see a request is the bug this suite exists for (190-int, preview 1)
	console.log('  ' + tag + '.7 note: list ' + (list ? 'shown' : 'NOT shown') + ' ' + (Date.now() - t0) + ' ms after the press, ' + ((await one(page, 'pendingApprovals')) ?? []).length + ' waiting');
	if (!list) console.log('  ' + tag + '.7 state: ' + JSON.stringify(await diag(page)));
	if (!list)
		console.log(
			'  ' + tag + '.7 menu DOM: ' +
				JSON.stringify(await page.evaluate(() => (document.querySelector('#game-shell-menu')?.innerHTML ?? '(no menu)').replace(/<svg[\s\S]*?<\/svg>/g, '').slice(0, 1500)))
		);
	h.check(list, tag + '.7 the Join requests page lists the card');
	return list;
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => { const w = /** @type {any} */ (window); w.__pjKeys = []; window.addEventListener('keydown', (e) => w.__pjKeys.push(e.code + (e.defaultPrevented ? '!' : '')), true); document.addEventListener('pointerlockchange', () => w.__pjKeys.push('lock:' + !!document.pointerLockElement)); });
	// hasCapabilityProvider is also true for core's stand-in for a refused plugin; only the real one fills rolesInfo
	const provider = await page.evaluate(() => window.__tp.test.v1.cloudHooks.hasCapabilityProvider());
	const roles = await poll(
		() =>
			page.evaluate(() => {
				let ri;
				window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
				return typeof ri?.roleOf === 'function';
			}),
		15000
	);
	h.check(provider && !!roles, 'premise: the cloud plugin is loaded on the host (roles exist; provider ' + provider + ', rolesInfo ' + !!roles + ')');
	if (!roles) {
		console.log('  no roles from the plugin: run on a dev server (a built app refuses a plugin from another address)');
		await h.finish(browser);
		return;
	}

	console.log('\n=== 1. a plain scene played: a join arrives, Decline by the keyboard ===');
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(600);
	await enterPlay(page);
	h.check((await locked(page)) === true, 'premise: the host is in Play');
	h.check((await page.evaluate(() => window.__tp.test.v1.gameKit.gameShell.shellSceneIsGame())) === false, 'premise: the scene is not a game (no spawn, no game HUD)');
	const B = await h.setupPage(browser, 'B');
	await dial(B, A.id);
	if (await toJoinsPage(page, '1')) {
		const decl = await pressByKeys(page, '[data-join-decline]');
		h.check(decl, '1.8 the keyboard reaches Decline');
		await page.waitForTimeout(3000);
		h.check(!(await openTo(B, A.id)), '1.9 Decline: B is not in');
		h.check(((await one(page, 'pendingApprovals')) ?? []).length === 0, '1.10 the card is answered');
		h.check((await locked(page)) === true, '1.11 the host never left Play');
		await page.keyboard.press('Escape');
		await page.waitForTimeout(500);
		h.check(!(await page.locator('#game-shell-menu').isVisible().catch(() => false)) && (await one(page, 'playPointerFree')) === false, '1.12 Escape closes the menu and gives the game the pointer back');
		h.check((await locked(page)) === true, '1.13 …in Play');
	}
	await h.closePeer(B);

	console.log('\n=== 2. a second dial: Admit by the keyboard gives a viewer ===');
	const C = await h.setupPage(browser, 'C');
	await dial(C, A.id);
	if (await toJoinsPage(page, '2')) {
		h.check(!(await openTo(C, A.id)), '2.8 before the press nobody is let in');
		const adm = await pressByKeys(page, '[data-join-admit]');
		h.check(adm, '2.9 the keyboard reaches Admit');
		const cOpen = await poll(() => openTo(C, A.id), 45000);
		h.check(!!cOpen, '2.10 Admit: C is in');
		const role = await poll(() => roleOf(page, C.id), 15000);
		h.check(role === 'viewer', '2.11 Admit = viewer (' + role + ')');
		h.check((await locked(page)) === true, '2.12 the host never left Play');
	}
	await page.keyboard.press('Escape');
	await page.waitForTimeout(600);
	const menuGone = !(await page.locator('#game-shell-menu').isVisible().catch(() => false));
	if (!menuGone) console.log('  2.13 state: ' + JSON.stringify(await diag(page)));
	h.check(menuGone && (await one(page, 'playPointerFree')) === false, '2.13 Escape closes the menu and gives the game the pointer back');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(600);
	h.check((await locked(page)) !== true, '2.14 nobody waiting: the plain scene\'s Escape leaves Play (unchanged)');
	await h.closePeer(C);

	console.log('\n=== 3. a game scene (a spawn): the card and the menu, the neighbour ===');
	await page.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { spawn: { position: [0, 0.1, 3], yaw: 0 } } }));
	await page.waitForTimeout(400);
	await enterPlay(page);
	h.check((await page.evaluate(() => window.__tp.test.v1.gameKit.gameShell.shellSceneIsGame())) === true, 'premise: the scene is a game (a spawn)');
	const D = await h.setupPage(browser, 'D');
	await dial(D, A.id);
	if (await toJoinsPage(page, '3')) {
		const b = await page.evaluate(() => {
			const x = document.querySelector('[data-join-admit]');
			if (!x) return false;
			const r = x.getBoundingClientRect();
			return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === x;
		});
		h.check(b, '3.8 Admit is the top element under the pointer (a mouse reaches it too)');
		await page.locator('[data-join-admit]').first().click({ timeout: 8000, force: true }).catch(() => {}); // a real press; Admit answers once its card has waited (long over here)
		h.check(!!(await poll(() => openTo(D, A.id), 45000)), '3.9 Admit by the mouse: D is in');
		h.check((await poll(() => roleOf(page, D.id), 15000)) === 'viewer', '3.10 Admit = viewer');
	}
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);
	h.check(!(await page.locator('#game-shell-menu').isVisible().catch(() => false)), '3.10a Escape closes the menu');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(500);
	h.check(await page.locator('#game-shell-menu').isVisible().catch(() => false), '3.11 a game\'s Escape still opens the pause menu with nobody waiting');
	h.check((await locked(page)) === true, '3.12 …in Play');
	await h.closePeer(D);
	await h.finish(browser);
});
