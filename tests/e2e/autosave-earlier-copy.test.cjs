// The session-restore copy is not one key any more, and a broken snapshot never replaces a good one.
//   1. an edit made while the restore question is open: the copy that was offered is kept as the
//      EARLIER copy, the next boot offers it beside the newest one, and "Restore earlier copy" brings
//      it back (before: the one edit replaced the only copy)
//   2. a second boot does not rotate the larger earlier copy away; restoring the earlier copy swaps the
//      two (the newest one, passed over, is kept)
//   3. a page that goes hidden MID-LOAD writes nothing until the load settles (before: a picture of
//      half a scene replaced the full copy), and writes at once when it has
//   4. an export that fails with objects on screen keeps the copy on disk and says so (before: a
//      scene with a flow node was written as "no objects", marked saved, nothing said)
//   5. Version history's Restore on a scene whose unsaved work cannot be kept as a version (a loose
//      file here) asks first; Cancel leaves the scene as it was (before: replaced, no copy, no word)
// "Closed" = autosave switched off before the reload, so the reload's own flush cannot write.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.waitForFunction(() => !!window.__tp?.test.v1?.levels && !!window.__tp?.test.v1?.sceneLoader && !!window.__tp?.test.v1?.confirmDialog, { timeout: 30000 });

	const copyOf = (key) =>
		page.evaluate(async (k) => {
			const s = await window.__tp.test.v1.idb.idbGet(k);
			return s ? { ts: s.ts, objects: s.objects, holdsScene: !!s.scene } : null;
		}, key);
	const count = () =>
		page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			return g?.children?.length ?? 0;
		});
	const offer = () =>
		page.evaluate(
			() =>
				new Promise((r) =>
					window.__tp.test.v1.autosave.restoreAvailable.subscribe((v) => r(v ? { objects: v.objects, earlier: v.earlier ? { objects: v.earlier.objects, ts: v.earlier.ts } : null } : null))()
				)
		);
	const boxes = (n) =>
		page.evaluate(async (many) => {
			const t = window.__tp.test.v1;
			for (let i = 0; i < many; i++) t.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 600));
			t.objectActions?.deselectObject?.();
		}, n);
	const saveNow = () => page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	const status = () =>
		page.evaluate(() => {
			let st;
			window.__tp.test.v1.autosave.autosaveStatus.subscribe((v) => (st = v))();
			return { lastError: st.lastError, writes: st.writes };
		});
	const setHidden = (hidden) =>
		page.evaluate((hide) => {
			Object.defineProperty(document, 'visibilityState', { get: () => (hide ? 'hidden' : 'visible'), configurable: true });
			document.dispatchEvent(new Event('visibilitychange'));
		}, hidden);
	const closeAndReopen = async () => {
		await page.evaluate(() => window.__tp.test.v1.autosave.autosaveEnabled.set(false));
		await h.freshReload(A);
		await page.evaluate(() => window.__tp.test.v1.autosave.autosaveEnabled.set(true));
		await h.eventually(offer, (v) => !!v, 'the restore offer appears after the reopen');
		return (await offer()) ?? {};
	};

	// --- 1. an edit while the restore question is open ---------------------------------------------
	await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		await t.autosave.clearSavedSession();
		t.autosave.autoRestoreEnabled.set(false);
	});
	await boxes(3);
	await saveNow();
	const first = await copyOf('latest');
	h.check(first?.objects === 3, `setup: a three-object session is saved (${first?.objects})`);

	const o1 = await closeAndReopen();
	h.check(o1.objects === 3 && !o1.earlier, `the reopen offers the three objects, with no earlier copy yet (${JSON.stringify(o1)})`);
	// the person does not answer and starts over: one new object, written while the question is open
	await boxes(1);
	await saveNow();
	const newest = await copyOf('latest');
	const kept = await copyOf('latest-previous');
	h.check(newest?.objects === 1, `the newest copy holds the fresh start (${newest?.objects} object)`);
	h.check(kept?.objects === 3 && kept?.ts === first?.ts, `the copy that was offered is kept as the earlier copy (${JSON.stringify(kept)})`);

	// --- 2. a second boot does not rotate the larger earlier copy away -------------------------------
	const o2 = await closeAndReopen();
	h.check(o2.objects === 1, `the next boot offers the newest copy (${o2.objects} object)`);
	h.check(o2.earlier?.objects === 3, `and names the earlier copy beside it (${JSON.stringify(o2.earlier)})`);
	// again no answer, again one edit written while the question is open
	await boxes(1);
	await saveNow();
	const still = await copyOf('latest-previous');
	h.check(still?.objects === 3 && still?.ts === first?.ts, `the one-object copy did not push the three-object earlier copy out (${JSON.stringify(still)})`);

	const o3 = await closeAndReopen();
	h.check(o3.objects === 1 && o3.earlier?.objects === 3, `a third boot still offers both (${JSON.stringify(o3)})`);
	const note = page.locator('#restore-session-earlier-note');
	h.check((await note.count()) === 1 && /3 objects/.test((await note.textContent().catch(() => '')) ?? ''), 'the restore question says an earlier copy with 3 objects is kept');
	const earlierButton = page.locator('#restore-session-earlier');
	h.check((await earlierButton.count()) === 1, 'the restore question has a "Restore earlier copy" button');
	const passedOver = await copyOf('latest');
	if (await earlierButton.count()) await earlierButton.click();
	await h.eventually(count, (n) => n === 3, 'the earlier copy came back: three objects', 30000);
	// the two copies swap: the newest one, passed over, is kept as the earlier copy at the next write
	await boxes(1);
	await saveNow();
	const after = await copyOf('latest');
	const swapped = await copyOf('latest-previous');
	h.check(after?.objects === 4, `the restored scene and its new object are the newest copy (${after?.objects})`);
	h.check(swapped?.objects === 1 && swapped?.ts === passedOver?.ts, `the copy that was passed over is kept as the earlier one (${JSON.stringify(swapped)})`);

	// --- 3. hidden mid-load: nothing is written until the load settles ------------------------------
	// a question still open here (no earlier-copy button to press) is closed by its real answer
	await page.evaluate(() => window.__tp.test.v1.autosave.dismissRestore());
	// let the new object settle and its own write finish: a write that STARTED before the load is not the subject
	await page.waitForTimeout(2500);
	await saveNow();
	await h.eventually(
		() => page.evaluate(() => ({ saving: window.__tp.test.v1.autosave.isSaving(), dirty: window.__tp.test.v1.autosave.isDirty() })),
		(st) => !st.saving && !st.dirty,
		'setup: nothing is waiting to be written before the load starts'
	);
	const beforeLoad = await copyOf('latest');
	await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		window.__job = t.sceneLoader.beginLoad('a scene', 9, { phase: 'objects' });
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		g.children[0].position.z = 3; // what a load does: the scene changes while it runs
		t.pokeScene();
	});
	const midLoad = await page.evaluate(() => ({ loading: window.__tp.test.v1.sceneLoader.loading(), dirty: window.__tp.test.v1.autosave.isDirty() }));
	h.check(midLoad.loading && midLoad.dirty, `setup: a load is running and the scene has a change (${JSON.stringify(midLoad)})`);
	await setHidden(true);
	await page.waitForTimeout(4000);
	const whileLoading = await copyOf('latest');
	h.check(whileLoading?.ts === beforeLoad?.ts, 'a page hidden mid-load wrote no snapshot (the full copy is still the one on disk)');
	await page.evaluate(() => window.__tp.test.v1.sceneLoader.endLoad(window.__job));
	await h.eventually(() => copyOf('latest'), (c) => !!c && c.ts > (beforeLoad?.ts ?? 0), 'the load settled on a hidden page: the change is written at once', 15000);
	await setHidden(false);

	// --- 4. a failed export keeps the copy on disk and says so --------------------------------------
	const boxUuid = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		const box = g.children[0];
		// a flow node: "nothing to save" only held for a scene with no nodes at all
		t.flowGraphsCtl.createObjectGraph(box.uuid);
		t.nodesHandler.createFlowNode({ id: 'spin-kept', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', axis: 'y', speed: 2 } }, box.uuid);
		await t.autosave.saveNow();
		return box.uuid;
	});
	const good = await copyOf('latest');
	h.check(good?.holdsScene && good?.objects === 4, `setup: the copy on disk holds the objects (${JSON.stringify(good)})`);
	const writesBefore = (await status()).writes;
	await page.evaluate(async (uuid) => {
		const t = window.__tp.test.v1;
		const g = await new Promise((r) => t.objectsGroup.subscribe(r)());
		const box = g.children.find((c) => c.uuid === uuid);
		box.position.x = 2;
		t.pokeScene();
		// only the exporter lists a geometry's userData keys: this fails the export and nothing else
		const real = box.geometry.userData;
		box.geometry.userData = new Proxy({}, { ownKeys: () => { throw new Error('export breaks here'); } });
		try {
			await t.autosave.saveNow();
		} finally {
			box.geometry.userData = real;
		}
	}, boxUuid);
	const afterFail = await copyOf('latest');
	const failed = await status();
	h.check(afterFail?.ts === good?.ts && afterFail?.holdsScene, `the failed export left the good copy on disk (${JSON.stringify(afterFail)})`);
	h.check(failed.lastError === 'export-failed' && failed.writes === writesBefore, `and autosave reports the failure (${JSON.stringify(failed)})`);
	h.check(await page.evaluate(() => window.__tp.test.v1.autosave.isDirty()), 'the change is still unsaved, so the next tick tries again');
	h.check((await page.getByText('Autosave could not write this scene', { exact: false }).count()) > 0, 'the person is told autosave could not write the scene');
	await saveNow();
	const healed = await status();
	h.check(healed.lastError === null && healed.writes === writesBefore + 1, `the next good write clears the failure (${JSON.stringify(healed)})`);

	// --- 5. Version history's Restore asks before replacing work it cannot keep ---------------------
	await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const uuids = (g?.children ?? []).map((c) => c.uuid);
		if (uuids.length) s.objectActions.deleteObjectsByUuid(uuids);
		await s.explorer.clearLibrary();
		s.projectManifest.manifestRestore({ scenes: {}, assets: [], changedAt: 1 }, false);
		s.levels.currentLevel.set(null);
	});
	await page.waitForTimeout(700);
	const save = () => page.evaluate(() => window.__tp.test.v1.levels.saveSceneAsLevel('Arena'));
	await boxes(1);
	const v0 = await save();
	await page.waitForTimeout(900);
	await boxes(1);
	const v1 = await save();
	await page.waitForTimeout(900);
	h.check(!!v0?.hash && !!v1?.hash && v0.hash !== v1.hash, 'setup: two versions of Arena are saved');
	// the scene on screen becomes one whose unsaved work is NOT kept as a version on the way out
	// (a loose file; a private scene and a guest take the same branch), then gets unsaved work
	await page.evaluate(() => window.__tp.test.v1.levels.currentLevel.update((at) => ({ ...at, unsaved: true })));
	await boxes(1);
	h.check((await count()) === 3, 'setup: three objects are open, one of them unsaved');
	// the panel, through the real UI
	await page.evaluate(() => window.__tp.test.v1.explorer.activeFolder.set(null));
	const slot = page.locator('#explorer-slot');
	if (!(await page.locator('.explorer-card[title="Arena.tpscene"]').first().isVisible().catch(() => false))) await slot.click();
	const card = page.locator('.explorer-card[title="Arena.tpscene"]').first();
	await card.waitFor({ state: 'visible', timeout: 15000 });
	await card.click({ button: 'right' });
	await page.waitForTimeout(350);
	await page.locator('[role="menu"]').getByText('Version history', { exact: false }).first().click();
	await page.waitForTimeout(500);
	const dialogOf = () =>
		page.evaluate(() => {
			let d;
			window.__tp.test.v1.confirmDialog.confirmDialog.subscribe((x) => (d = x))();
			return d ? { title: d.title, message: d.message, choices: (d.choices ?? []).map((c) => c.label) } : null;
		});
	await page.locator(`#version-history .vh-row[data-hash="${v0.hash}"] .vh-restore`).click();
	await h.eventually(dialogOf, (d) => !!d, 'a question opens before anything is replaced', 6000);
	const asked = await dialogOf();
	h.check(!!asked && /Arena \(earlier version\)/.test(asked.title ?? ''), `Restore asks first when the unsaved work has no copy (${JSON.stringify(asked)})`);
	h.check(JSON.stringify(asked?.choices) === JSON.stringify(['Save and open', 'Open anyway']), `with the question every scene open asks (${JSON.stringify(asked?.choices)})`);
	h.check((await count()) === 3, 'nothing was replaced while the question is open');
	if (asked) await page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm(null));
	await page.waitForTimeout(1500);
	h.check((await count()) === 3, 'Cancel leaves the scene as it was, unsaved object included');
	// "Save and open" keeps the work, then the version loads
	await page.locator(`#version-history .vh-row[data-hash="${v0.hash}"] .vh-restore`).click();
	await h.eventually(dialogOf, (d) => !!d, 'the question opens again', 6000);
	if (await dialogOf()) await page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm('save'));
	await h.eventually(count, (n) => n === 1, 'after "Save and open" the first version is on screen', 30000);

	await h.finish(browser);
});
