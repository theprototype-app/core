// build-with-code-data: a large built model is not lost: a redo after a save is saved again soon (a tab that closes 12 s
// later has it), a reload restores it whole, a project file holds it, and a studio screenshot changes nothing.
// END TO END through the agent bridge (a real MCP stdio client).
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/build-with-code-data.test.cjs
const h = require('./helpers.cjs');
const { short, hostWithAgent } = require('./lib/agentExport.cjs');
const { PROGRAM, modelOn, same, build } = require('./lib/builtModel.cjs');

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: build-with-code-data passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/** what the last autosave holds, by top-level count @param {any} page */
const saved = (page) =>
	page.evaluate(async () => {
		const s = await /** @type {any} */ (window).__tp.test.v1.idb.idbGet('latest');
		return s ? { ts: s.ts, objects: s.objects } : null;
	});
/** the scene's lights, sky and fog as one line @param {any} page */
const light = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let s;
		/** @type {any} */ (window).__tp.test.v1.globalScene.subscribe((/** @type {any} */ x) => (s = x))();
		/** @type {any[]} */ const on = [];
		s.traverse((/** @type {any} */ o) => o.isLight && on.push(o.type + ':' + o.visible + ':' + o.intensity));
		return JSON.stringify([on, s.background?.uuid ?? s.background?.getHexString?.() ?? null, s.environment?.uuid ?? null, !!s.fog, s.environmentIntensity, s.children.length]);
	});

h.run(async () => {
	const browser = await h.launch();
	const { A, T, B, close } = await hostWithAgent(browser);
	const { call } = require('./lib/agentBridge.cjs');
	try {
		const made = await build(A.page, T, { code: PROGRAM, name: 'Stone ball' });
		const uuid = made.uuid;
		await h.eventually(() => modelOn(A.page, uuid), (m) => m?.meshes === 2 && m.maps >= 3, 'premise: the host has the model', 60000);
		const first = await modelOn(A.page, uuid);
		await h.eventually(() => saved(A.page), (s) => s?.objects === 1, '1. a new model is saved within seconds', 20000);

		// --- the studio picture, and nothing else changed
		const before = await light(A.page);
		const shot = async (/** @type {any} */ a) => (await call(B.client, 'screenshot', { view: 'focus', uuid, width: 256, height: 256, ...a })).content;
		const studio = await shot({ shading: 'studio' }), plain = await shot({});
		const pic = (/** @type {any} */ c) => c.find((/** @type {any} */ x) => x.type === 'image')?.data ?? '';
		h.check(pic(studio).length > 1000 && pic(studio) !== pic(plain), '2. shading "studio" gives its own picture');
		h.check((await light(A.page)) === before, '2. the scene\'s own light is as it was');

		// --- undo, a save, redo: the scene was empty at that save, so the model is new to it
		await A.page.evaluate((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.deleteObjectsByUuid([u]), uuid);
		await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.autosave.saveNow());
		const without = await saved(A.page);
		await A.page.waitForTimeout(500);
		await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.history.undo());
		await h.eventually(() => modelOn(A.page, uuid), (m) => same(m, first), '3. undo brings the model back', 30000);
		await h.eventually(() => saved(A.page), (s) => s.ts > without.ts && s.objects === 1, '3. and it is saved within 12 s', 12000);

		// --- a project file holds it (made before the reload, read after it)
		const file = await A.page.evaluate(async () => {
			const t = /** @type {any} */ (window).__tp.test.v1;
			await t.levels.saveSceneAsLevel('Stone');
			const out = await t.projectFile.exportProject({});
			const b = out.bytes;
			let o = '';
			for (let i = 0; i < b.length; i += 32768) o += String.fromCharCode(...b.subarray(i, i + 32768));
			return btoa(o);
		});
		h.check(file.length > 100000, '4. the project file is written: ' + Math.round(file.length * 0.75 / 1024) + ' KB');

		// --- the tab closes without a last save, and comes back
		await close();
		await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.autosave.autosaveEnabled.set(false));
		await h.freshReload(A);
		await h.answerRestore(A, 'restore', 30000);
		const bare = (/** @type {any} */ m) => m && { ...m, name: '' };
		await h.eventually(() => modelOn(A.page, uuid), (m) => same(bare(m), bare(first)), '5. restored whole after a reload', 60000);

		// --- opening the file
		await A.page.evaluate((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.deleteObjectsByUuid([u]), uuid);
		const opening = A.page.evaluate(async (/** @type {string} */ b64) => !!(await /** @type {any} */ (window).__tp.test.v1.projectFile.openProject(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer)), file);
		await A.page.locator('#confirm-dialog-ok').click({ timeout: 30000 });
		h.check(await opening, '6. the project file opens');
		await h.eventually(() => modelOn(A.page, uuid), (m) => same(bare(m), bare(first)), '6. and holds the whole model', 60000);
	} catch (e) {
		await close();
		throw e;
	}
	// --- a host whose app cannot show the program is not asked (wireProto FEATURES 'askprogram', switched off)
	const old = await hostWithAgent(browser, { storage: { debugFeaturesOff: 'askprogram' } });
	const r = await old.T('build_with_code', { code: 'add(box(1, 1, 1));', name: 'Box' });
	h.check(r.refused === true && /too old to show the program/.test(r.error), '7. an older host: refused, in words: ' + short(r));
	h.check((await old.A.page.locator('.tp-toast', { hasText: 'program' }).count()) === 0, '7. and no card there');
	await old.close();
	await h.finish(browser);
});
