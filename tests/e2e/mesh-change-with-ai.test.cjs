// "Change with AI" in Edit Mesh, and the plain toast it was found beside.
//   1  a toast that is plain text shows only that text (String.prototype.sub is not a second line)
//   2  the button waits for a pick; pressed, it opens the Assistant with the request started and focused, sends
//      nothing and leaves Edit Mesh open with the pick
//   3  the words already typed are kept behind it
//   4  the AI's edit_mesh select {picked: true} then changes that face only: the other five faces stay where they were
const h = require('./helpers.cjs');
const { installProvider } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });

	// ---- 1 the toast
	await page.evaluate(() => window.__tp.test.v1.showToast('Session loaded: plain words'));
	const card = page.locator('.tp-toast', { hasText: 'Session loaded: plain words' }).first();
	await card.waitFor({ timeout: 15000 });
	h.check(!/native code|function/.test(await card.innerText()), 'a plain-text toast shows no second line');
	h.check((await card.locator('.tp-toast-sub').count()) === 0, 'and draws no element for one');

	// ---- 2 the button
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await installProvider(page);
	await page.evaluate(() => window.__tp.test.v1.aiProviders.aiEnabled.set(true)); // the assistant is opt-in
	const uuid = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const r = await s.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Vase', position: [0, 1, 0] }] }, { person: true });
		const id = r.created[0].uuid;
		s.objectActions.selectObject(id, true);
		await s.faceEdit.enterFaceEdit(id);
		return id;
	});
	const button = page.locator('#mesh-change-with-ai');
	await button.waitFor({ timeout: 20000 });
	h.check(await button.isDisabled(), 'nothing picked: the button waits');
	await page.evaluate(() => window.__tp.test.v1.faceEdit.toggleFaceSelection(4));
	await h.eventually(() => button.isEnabled(), (x) => x === true, 'a picked face enables it', 10000);
	await button.click();
	const input = page.locator('#ai-assistant-window input[type="text"]');
	const START = 'Change only the faces I picked on "Vase": ';
	await h.eventually(() => input.inputValue().catch(() => ''), (v) => v === START, 'the Assistant opens with the request started', 20000);
	await h.eventually(() => input.evaluate((el) => document.activeElement === el && /** @type {any} */ (el).selectionStart === /** @type {any} */ (el).value.length), (x) => x === true, 'the caret waits at its end', 10000);
	h.check((await page.evaluate(() => window.__tp.test.v1.faceEdit.faceSelectionInfo().faces)) === 1, 'Edit Mesh keeps the pick');

	// ---- 3 typed words stay
	await input.fill('make it round');
	await button.click();
	await h.eventually(() => input.inputValue(), (v) => v === START + 'make it round', 'words already typed are kept', 10000);

	// ---- 4 the AI changes that part only
	const zsum = () =>
		page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			const p = /** @type {any} */ (g).getObjectByProperty('uuid', u).geometry;
			p.computeBoundingBox();
			return p.boundingBox.min.toArray().concat(p.boundingBox.max.toArray()).map((/** @type {number} */ n) => Math.round(n * 1000) / 1000);
		}, uuid);
	const before = await zsum();
	const r = await page.evaluate((u) => window.__tp.test.v1.aiTools.executeAiTool('edit_mesh', { object: u, uuid: u, select: { picked: true }, ops: [{ op: 'extrude', distance: 0.5 }] }, { person: true }), uuid);
	h.check(r?.updated?.[0]?.ok === true, 'edit_mesh takes the pick: ' + JSON.stringify(r).slice(0, 200));
	const after = await zsum();
	h.check(after.filter((n, i) => n !== before[i]).length === 1, 'only the picked side moved: ' + JSON.stringify({ before, after }));
	h.check(!JSON.stringify(r.changed ?? '').includes('edit-overlay'), 'the answer names no editing helper');
	await h.finish(browser);
});
