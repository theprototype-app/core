// Owner bug (10 Nov): a reload a few seconds after importing an object lost it. The autosave
// waited 30 s after a change (2 min and more once a heavy save had slowed its cadence), and the
// only save on the way out was a best-effort one in `beforeunload` that never finished.
// Fixed in autosave.js: a NEW object in the scene (import, drop, prefab place, paste) is saved
// within a couple of seconds whatever the cadence, and a hidden or closing page saves at once.
//
// 1. import a .glb, reload 5 s later: the restore brings it back
// 2. the same with the cadence backed off to 2 min (what a heavy GLB scene does)
// 3. a page that goes hidden (tab switch, app switch on a phone) writes its change at once
// 4. a scene file only just opened, reload 5 s later: the app asks, and Restore brings the scene back
const h = require('./helpers.cjs');

/** names of the scene's top-level objects */
const names = (p) =>
	p.page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return (g?.children ?? []).map((c) => c.name);
	});

const writes = (p) =>
	p.page.evaluate(() => {
		let s;
		window.__tp.test.v1.autosave.autosaveStatus.subscribe((v) => (s = v))();
		return s.writes;
	});

/** reload, take the restore offer if there is one, and return the scene's names */
async function reloadAndRestore(p, label) {
	await h.freshReload(p, { label });
	await h.eventually(
		() =>
			p.page.evaluate(() => {
				let offer;
				window.__tp.test.v1.autosave.restoreAvailable.subscribe((v) => (offer = v))();
				return !!offer;
			}),
		(v) => v === true,
		`${label}: the restore offer appears after the reload`
	);
	await p.page.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
	let list = [];
	await h.eventually(
		async () => (list = await names(p)),
		(l) => l.length > 0,
		`${label}: the restore put objects back`
	);
	return list;
}

/** import `bytes` as a dropped .glb named `name` through the app's own import path */
function importGlb(p, name) {
	return p.page.evaluate(async (name) => {
		const s = window.__tp.test.v1;
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const base = g.children.find((c) => c.name === 'Base');
		const bytes = await s.fileHandler.gltfBytesFor([base], { binary: true });
		const file = new File([bytes], name + '.glb', { type: 'model/gltf-binary' });
		await s.fileHandler.importFile(file, name, 'glb', [2, 0, 0]);
		const after = await new Promise((r) => s.objectsGroup.subscribe(r)());
		return after.children.some((c) => c.name === name);
	}, name);
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// a saved scene with one box: the baseline a reload would restore
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		g.children[g.children.length - 1].name = 'Base';
		await s.autosave.saveNow();
	});
	h.check((await names(A)).includes('Base'), 'a saved scene with one box');

	// ---- 1. normal cadence --------------------------------------------------------------
	h.check(await importGlb(A, 'Dropped'), 'a .glb is imported into the scene');
	await A.page.waitForTimeout(5000);
	let list = await reloadAndRestore(A, 'import');
	h.check(list.includes('Dropped'), `a reload 5 s after an import keeps the imported object (${list.join(',')})`);

	// ---- 2. heavy-scene cadence (2 min after a slow save) --------------------------------
	await A.page.evaluate(() =>
		window.__tp.test.v1.autosave.autosaveStatus.update((s) => ({ ...s, debounceMs: 120_000 }))
	);
	h.check(await importGlb(A, 'DroppedHeavy'), 'a second .glb is imported while the cadence is 2 min');
	await A.page.waitForTimeout(5000);
	list = await reloadAndRestore(A, 'heavy');
	h.check(
		list.includes('DroppedHeavy'),
		`…and a reload 5 s later keeps it too, whatever the cadence (${list.join(',')})`
	);

	// ---- 3. a hidden page saves its change at once ----------------------------------------
	const before = await writes(A);
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const base = g.children.find((c) => c.name === 'Base');
		base.position.set(0, 0, -3); // an edit that is not a new object: the 30 s cadence
		s.pokeScene();
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
		delete document.visibilityState;
	});
	await h.eventually(() => writes(A), (n) => n > before, 'the hidden page wrote a snapshot', 10000);
	list = await reloadAndRestore(A, 'hidden');
	const z = await A.page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return g.children.find((c) => c.name === 'Base')?.position.z ?? null;
	});
	h.check(z !== null && Math.abs(z + 3) < 1e-3, `the move made just before the page hid came back (z ${z})`);

	// ---- 4. a scene that was only just opened -------------------------------------------------
	const file = Buffer.from(
		await A.page.evaluate(async () => {
			const s = window.__tp.test.v1;
			const { buildSessionPayload, exportSessionZip } = s.sessions;
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			g.children[0].name = 'Opened';
			return [...new Uint8Array(await exportSessionZip(buildSessionPayload('just opened'), {}))];
		})
	);
	const B = await h.setupPage(browser, 'B');
	h.check(!(await names(B)).includes('Opened'), '4 premise: the new page has none of it');
	await B.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false)); // the menu holds the file input
	await B.page.locator('#load-file').setInputFiles({ name: 'just-opened.tpscene', mimeType: 'application/zip', buffer: file });
	await h.eventually(() => names(B), (l) => l.includes('Opened'), '4 premise: the scene file is open', 20000);
	await B.page.waitForTimeout(5000);
	h.check((await writes(B)) === 1, `4: one save soon after it, not more (${await writes(B)})`);
	list = await reloadAndRestore(B, 'opened');
	h.check(list.includes('Opened'), `4: a reload 5 s after opening a file keeps the scene (${list.join(',')})`);
	await B.page.waitForTimeout(4000);
	h.check((await writes(B)) === 0, `4: a restore is not saved again at once (${await writes(B)})`);

	await h.finish(browser);
});
