// slot-tex-2048: a material slot texture keeps up to 2048 px on desktop (1024 px on phones and VR). The picker says so,
// a 2048 Explorer image lands in the slot at 2048 px, and the size survives a save and a reload.
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const OUT = process.env.EVIDENCE_DIR || path.join('test-results', 'slot-tex-2048');

/** the slot's colour-map image size as the stored data URL decodes (long side) */
const storedSide = (page, uuid) =>
	page.evaluate(async (id) => {
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((g) => (group = g))();
		const o = group?.getObjectByProperty('uuid', id);
		const url = (Array.isArray(o?.material) ? o.material[0] : o?.material)?.userData?.mapDataUrl;
		if (!url) return 0;
		const img = new Image();
		img.src = url;
		await img.decode();
		return Math.max(img.naturalWidth, img.naturalHeight);
	}, uuid);

h.run(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	const rec = await page.evaluate(async () => {
		const c = document.createElement('canvas');
		c.width = c.height = 2048;
		const g = c.getContext('2d');
		g.fillStyle = '#336699';
		g.fillRect(0, 0, 2048, 2048);
		g.fillStyle = '#ffcc00';
		g.fillRect(1500, 1500, 400, 400);
		const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
		const item = (await window.__tp.test.v1.explorer.importFiles([new File([blob], 'big-2048.png', { type: 'image/png' })], null))[0];
		return { id: item.id };
	});
	h.check(!!rec.id, '0.1 premise: a 2048 px image in the Explorer');
	const box = await page.evaluate(async () => {
		const w = window.__tp.test.v1;
		const group = await new Promise((r) => w.objectsGroup.subscribe(r)());
		const before = new Set(group.children.map((c) => c.uuid));
		w.commandsHandler.sceneCommand('/create box');
		for (let i = 0; i < 40; i++) {
			await new Promise((r) => setTimeout(r, 100));
			const made = group.children.find((c) => !before.has(c.uuid) && c.isMesh);
			if (made) return made.uuid;
		}
		return '';
	});
	h.check(!!box, '0.2 premise: a box');
	await page.evaluate((id) => {
		window.__tp.test.v1.inspectorClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(id);
	}, box);
	await page.waitForSelector('#texture-explorer', { timeout: 30000, state: 'attached' });

	console.log('\n=== 1. the picker names the cap ===');
	await page.locator('#texture-explorer').click();
	await page.waitForSelector('#explorer-picker', { timeout: 15000 });
	const hint = await page.locator('#explorer-picker-hint').innerText();
	h.check(/2048/.test(hint) && /1024/.test(hint) && /desktop/i.test(hint) && /phones/i.test(hint), '1.1 the picker says up to 2048 on desktop, 1024 on phones and VR (' + hint + ')');
	await page.locator('[data-pick-id="' + rec.id + '"]').first().click();

	console.log('\n=== 2. a 2048 slot texture stays 2048 ===');
	await h.eventually(() => storedSide(page, box), (n) => n > 0, '2.1 the slot has a colour map', 30000);
	const side = await storedSide(page, box);
	h.check(side === 2048, '2.2 the stored slot texture is 2048 px on desktop (' + side + ')');

	console.log('\n=== 3. save and reload ===');
	await page.evaluate(async () => window.__tp.test.v1.autosave.saveNow());
	await page.waitForTimeout(800);
	await h.freshReload(A);
	await page.waitForTimeout(2500);
	await page.evaluate(async () => window.__tp.test.v1.autosave.restoreSnapshot());
	await h.eventually(() => storedSide(page, box), (n) => n > 0, '3.1 the texture is back after the reload', 30000);
	h.check((await storedSide(page, box)) === 2048, '3.2 still 2048 px after the reload');

	h.check((await h.pageErrors(A)).length === 0, '4.1 no page errors');
	await h.finish(browser);
});
