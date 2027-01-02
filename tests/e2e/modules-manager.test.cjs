// Phase 45: modules manager — cards with actions, disable persists on reload,
// live re-enable, download-as-example zip matches the package layout.
const h = require('./helpers.cjs');
const fs = require('fs');

const loadedIds = (page) =>
	page.evaluate(() => window.__tp.test.v1.moduleSDK.loadedModules.map((m) => m.id));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// open the manager through the single sidebar button (drawer first)
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(500);
	await A.page.locator('#open-modules-manager').click();
	// the manager is loaded on its first use: wait for its first card, not for a time
	await A.page.locator('#module-card-pong').waitFor({ timeout: 10000 }).catch(() => {});
	await A.page.waitForTimeout(500);
	h.check(await A.page.locator('#module-card-pong').isVisible(), 'manager opens with module cards');

	// opening the manager hides side panels like Settings (the sidebar drawer closes)
	const menuClosed = await A.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.closeMenu.subscribe(r)())
	);
	h.check(menuClosed === true, 'manager hides panels like Settings');

	// module primitives spawn from their card (no Modules group in the sidebar)
	await A.page.locator('#module-card-button').getByRole('button', { name: '+ Button' }).click();
	await h.eventually(
		() =>
			A.page.evaluate(
				() =>
					new Promise((r) =>
						window.__tp.test.v1.objectsGroup.subscribe((g) =>
							r(g?.children.some((c) => c.name === 'Button'))
						)()
					)
			),
		(v) => v === true,
		'Button primitive spawns from its manager card'
	);

	// module action runs from its card
	await A.page.locator('#module-card-pong').getByRole('button', { name: 'Pong: spawn / remove' }).click();
	await h.eventually(
		() =>
			A.page.evaluate(
				() =>
					new Promise((r) =>
						window.__tp.test.v1.globalScene.subscribe((s) => r(!!s?.getObjectByName('pong-module')))()
					)
			),
		(v) => v === true,
		'pong spawns from its card'
	);

	// download-as-example: zip with manifest + module.js
	const downloadPromise = A.page.waitForEvent('download');
	await A.page.locator('#module-card-hello').getByRole('button', { name: /Download as example/ }).click();
	const download = await downloadPromise;
	const zipPath = await download.path();
	const { unzipSync } = require('fflate');
	const entries = Object.keys(unzipSync(new Uint8Array(fs.readFileSync(zipPath))));
	h.check(
		entries.includes('manifest.json') && entries.includes('module.js'),
		`example zip has the package layout (${entries.join(', ')})`
	);

	// disable button -> unloads live -> persists -> still gone after reload
	await A.page.locator('#enable-module-button').click();
	await A.page.waitForTimeout(300);
	const disabled = await A.page.evaluate(() => localStorage.getItem('disabledModules'));
	h.check(disabled?.includes("button"), "disable persisted");
	// 34 R6: a CORE module unloads LIVE now (it used to stay loaded until a reload) — and
	// completely: its primitive leaves the sidebar with it
	h.check(!(await loadedIds(A.page)).includes('button'), 'unloaded live, no reload needed');
	const primitiveGone = await A.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.moduleSDK.modulePrimitiveGroups.subscribe((groups) =>
					r(!groups.some((g) => g.items.some((i) => i.moduleId === 'button')))
				)()
			)
	);
	h.check(primitiveGone, 'its primitive is gone with it');

	await h.freshReload(A);
	await A.page.waitForTimeout(4000);
	await h.answerRestore(A);
	let ids = await loadedIds(A.page);
	h.check(!ids.includes('button') && ids.includes('hello'), `button gone after reload (${ids.join(',')})`);

	// live re-enable (no reload needed)
	await A.page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await A.page.waitForTimeout(400);
	await A.page.locator('#enable-module-button').click();
	await A.page.waitForTimeout(500);
	ids = await loadedIds(A.page);
	h.check(ids.includes('button'), 'live re-enable registers the module again');
	// the button module contributes a PRIMITIVE, so its card action returning is
	// the proof that re-enabling re-registered everything
	const primitiveBack = await A.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.moduleSDK.modulePrimitiveGroups.subscribe((groups) =>
					r(groups.some((g) => g.items.some((i) => i.moduleId === 'button')))
				)()
			)
	);
	h.check(primitiveBack, 'its actions are back');

	await h.finish(browser);
});
