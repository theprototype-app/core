// Phase 61: clear scene v2 — confirmation, replicates to peers, module content clears.
const h = require('./helpers.cjs');

const childCount = (page) =>
	page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.length ?? -1))())
	);

const pongPresent = (page) =>
	page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.globalScene.subscribe((s) => r(!!s?.getObjectByName('pong-module')))()
			)
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// content everywhere: objects from both sides + pong module content
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await B.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere 1'));
	await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.moduleSDK.moduleMenuItems.subscribe((items) => {
					items.find((i) => i.label === 'Pong: spawn / remove')?.action();
					resolve();
				})();
			})
	);
	await h.eventually(() => childCount(B.page), (n) => n === 2, 'both objects on B');
	await h.eventually(() => pongPresent(B.page), (v) => v === true, 'pong content on B');

	// clear via the sidebar: one confirm modal (6eb2bc9b, 33 L3 replaced the
	// "Clear the scene for everyone?" toast). Pong is loaded, so the modal also
	// offers the "reset the game setup" box; it starts OFF while objects exist.
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(400);
	await A.page.locator('#clear-scene').click();
	await h.eventually(() => A.page.locator('#confirm-clear-scene').isVisible(), (v) => v, 'clear-scene modal shows', 8000);
	h.check(
		(await A.page.locator('#confirm-dialog-clear').textContent()).trim() === 'Clear objects',
		'confirmation modal appears (primary: Clear objects)'
	);

	// cancel first — nothing happens
	await A.page.locator('#confirm-dialog-cancel').click();
	await h.eventually(() => A.page.locator('#confirm-clear-scene').isVisible(), (v) => v === false, 'modal closed on cancel', 5000);
	h.check((await childCount(A.page)) === 2, 'cancel keeps the scene');

	// confirm — everything clears on BOTH peers, including module content
	// (the sidebar row closes the menu behind the modal, 6eb2bc9b: reopen it)
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(400);
	await A.page.locator('#clear-scene').click();
	await h.eventually(() => A.page.locator('#confirm-clear-scene').isVisible(), (v) => v, 'clear-scene modal shows again', 8000);
	await A.page.locator('#confirm-dialog-clear').click();
	await h.eventually(() => childCount(A.page), (n) => n === 0, 'objects cleared on A');
	await h.eventually(() => childCount(B.page), (n) => n === 0, 'clear replicated to B');
	await h.eventually(() => pongPresent(A.page), (v) => v === false, 'module content cleared on A');
	await h.eventually(() => pongPresent(B.page), (v) => v === false, 'module content cleared on B');

	// B gets told who did it
	const toasts = await B.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.toastStore.subscribe((t) =>
					r(t.map((x) => (typeof x === 'string' ? x : x.text)).join('|'))
				)()
			)
	);
	h.check(toasts.includes('cleared the scene'), 'peers see who cleared');

	// 15-J: viewer send-gate — with a roles plugin publishing viewer, Clear warns
	// instead of clearing (peers would drop the broadcast → desync). Spy on send.
	await A.page.evaluate(async () => {
		const w = window.__tp?.test.v1;
		const p = await new Promise((r) => w.peers.subscribe((v) => r(v))());
		window.__clearSends = 0;
		const orig = p.send.bind(p);
		p.send = (d) => {
			if (d && d.type === 'clearscene') window.__clearSends++;
			return orig(d);
		};
		w.cloudHooks.rolesInfo.set({
			myId: p.peer?.id || 'me',
			myRole: 'viewer',
			amAdmin: false,
			order: ['viewer', 'editor', 'admin'],
			roleOf: () => 'viewer',
			setRole: () => {}
		});
	});
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(300);
	await A.page.locator('#clear-scene').click();
	await A.page.waitForTimeout(300);
	// the toast card, not the a11y live region that mirrors its text (e3edaee5)
	h.check(
		await A.page.locator('.tp-toast-text', { hasText: /View-only — ask an editor to clear the scene/ }).first().isVisible(),
		'viewer gets the view-only toast'
	);
	h.check(
		(await A.page.evaluate(() => window.__clearSends)) === 0,
		'viewer clear sends no clearscene'
	);
	// the chat-command path is gated too
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	h.check(
		(await A.page.evaluate(() => window.__clearSends)) === 0,
		'viewer /clear all sends no clearscene'
	);
	// drop the roles plugin → behavior returns to normal (empty scene clears w/o confirm)
	await A.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(300);
	await A.page.locator('#clear-scene').click();
	await h.eventually(
		() => A.page.evaluate(() => window.__clearSends),
		(n) => n === 1,
		'editor clear broadcasts again'
	);

	await h.finish(browser);
});
