// dataloss-index: THE LIBRARY INDEX WITH TWO TABS, AND AFTER A FAILED READ. Real IndexedDB, one browser
// context, two pages (two tabs of the app on one origin).
//  1. Tab A adds a file, then tab B (booted before it) adds another: both are in the stored index and both
//     tabs show both. Before: B wrote its whole list and A's file was gone after a reload.
//  2. A read of the index that fails (a forced aborted transaction) followed by a write: the stored index
//     keeps every row and gains the new one. Before: the write put a near-empty index over the real one.
// Counterfactual (origin/main 7c25e6530): section 1's "A's file survives B's write" row and section 2 are red.
const h = require('./helpers.cjs');

const names = (page) =>
	page.evaluate(() => {
		let list;
		window.__tp.test.v1.explorer.explorerItems.subscribe((x) => (list = x))();
		return list.map((i) => i.name).sort();
	});
const folderNames = (page) =>
	page.evaluate(() => {
		let list;
		window.__tp.test.v1.explorer.explorerFolders.subscribe((x) => (list = x))();
		return list.map((f) => f.name).sort();
	});
const storedNames = (page) =>
	page.evaluate(async () => {
		const index = await window.__tp.test.v1.idb.idbGet('explorer:index');
		return { items: (index?.items ?? []).map((i) => i.name).sort(), folders: (index?.folders ?? []).map((f) => f.name).sort() };
	});
const addText = (page, name) =>
	page.evaluate(
		(name) => window.__tp.test.v1.explorer.importFiles([new File([new Blob(['hello ' + name])], name, { type: 'text/plain' })], null),
		name
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	// tab B: a second page of the SAME context (same origin storage), booted before A writes anything
	const pageB = await A.ctx.newPage();
	const since = Date.now();
	await pageB.goto(h.URL, { waitUntil: 'domcontentloaded', timeout: Math.max(60000, h.BOOT_CAP_MS) });
	await h.waitForBoot(pageB, 'B setup', { since, atLeast: 90000 });
	for (const page of [A.page, pageB]) await page.evaluate(() => window.__tp.test.v1.explorer.loadExplorer());

	// ---- 1. two tabs ----
	await addText(A.page, 'from-a.txt');
	h.check((await storedNames(A.page)).items.includes('from-a.txt'), 'premise: tab A wrote its file to the index');
	await addText(pageB, 'from-b.txt');
	const stored = await storedNames(A.page);
	h.check(stored.items.includes('from-a.txt'), "A's file survives B's write", JSON.stringify(stored.items));
	h.check(stored.items.includes('from-b.txt'), "B's file is stored too", JSON.stringify(stored.items));
	await h.eventually(
		() => names(pageB),
		(list) => list.includes('from-a.txt') && list.includes('from-b.txt'),
		'tab B shows both files',
		8000
	);
	await h.eventually(
		() => names(A.page),
		(list) => list.includes('from-a.txt') && list.includes('from-b.txt'),
		'tab A shows both files (it re-read after B wrote)',
		8000
	);
	await pageB.close();

	// ---- 2. a failed read, then a write ----
	const before = await storedNames(A.page);
	h.check(before.items.length >= 2, 'premise: the stored index has rows', JSON.stringify(before));
	const forced = await A.page.evaluate(async () => {
		const t = window.__tp.test.v1;
		// a fresh boot's state: nothing known about the stored index, empty lists
		t.explorer.resetLibraryIndexForTest();
		t.explorer.explorerItems.set([]);
		t.explorer.hiddenItems.set([]);
		t.explorer.explorerFolders.set([]);
		t.idb.debugForceNextTx('abort');
		await t.explorer.loadExplorer();
		return t.explorer.libraryIndexAtRisk();
	});
	h.check(forced === true, 'premise: the forced read failed and the app knows it');
	await A.page.evaluate(() => window.__tp.test.v1.explorer.createFolder('After the failed read', null));
	await h.eventually(
		() => storedNames(A.page),
		(s) => s.folders.includes('After the failed read'),
		'the write after the failed read landed',
		8000
	);
	const after = await storedNames(A.page);
	h.check(
		before.items.every((n) => after.items.includes(n)),
		'every stored file is still in the index after that write',
		JSON.stringify({ before: before.items, after: after.items })
	);
	h.check(
		(await names(A.page)).includes('from-a.txt'),
		'the Library shows the stored files again (the write read the whole index)'
	);
	h.check((await folderNames(A.page)).includes('After the failed read'), 'and the new folder is in it');
	h.check(
		(await A.page.evaluate(() => window.__tp.test.v1.explorer.libraryIndexAtRisk())) === false,
		'nothing is at risk once the write has landed'
	);

	// a reload reads what is really on disk
	await h.freshReload(A);
	await A.page.evaluate(() => window.__tp.test.v1.explorer.loadExplorer());
	const reloaded = await names(A.page);
	h.check(
		reloaded.includes('from-a.txt') && reloaded.includes('from-b.txt'),
		'after a reload both tabs\' files are in the Library',
		JSON.stringify(reloaded)
	);

	await h.finish(browser);
});
