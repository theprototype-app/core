// library-bytes-safari (7 Dec 2026) — EVERY LIBRARY FILE IS KEPT IN SAFARI PRIVATE BROWSING.
// A WebKit ephemeral session (Safari Private Browsing) refuses a Blob or File in IndexedDB ("Error preparing Blob/File
// data to be stored in object store") and keeps an ArrayBuffer. moment-files-row moved moments and recordings to
// `explorer.storedBytes`; every other library write still stored a Blob, so a dropped file, an imported model and a file
// pulled from a peer were refused there. A Playwright newContext() on WebKit IS that ephemeral store (section 1 asserts
// it), so on WebKit this suite runs in Safari Private Browsing's conditions; on Chromium it shows nothing changed.
//   1. premise: does this context refuse a Blob in IndexedDB (WebKit: yes)
//   2. a file dropped into the Explorer is kept and reads back whole
//   3. a model (.glb) dropped into the Explorer is kept, as an object, with its type
//   4. a file another participant shares is pulled, kept and reads back whole
//   5. a project saved with its library keeps its files, and they read back
//   6. after a reload all of it is still there (the bytes were really stored)
// Counterfactual (base e66d6ff3c, WebKit): sections 2-6 red (nothing but the moment path stored bytes).
// Run: E2E_BROWSER=webkit (built app; two peers on WebKit need a held mic capture for ICE), or Chromium.
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

/** one page's Explorer as plain rows */
const records = (P) =>
	P.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.explorer.explorerItems.subscribe((v) =>
					r(v.map((i) => ({ id: i.id, name: i.name, hash: i.hash, kind: i.kind, size: i.size, share: i.share ?? null })))
				)()
			)
	);
const named = async (P, name) => (await records(P)).find((i) => i.name === name) ?? null;

/** the stored bytes of a record, read back through the app: size, type and a checksum */
const readBack = (P, id) =>
	P.page.evaluate(async (id) => {
		const blob = await window.__tp.test.v1.explorer.itemBlob(id);
		if (!blob) return null;
		const u = new Uint8Array(await blob.arrayBuffer());
		let sum = 0;
		for (let i = 0; i < u.length; i++) sum = (sum * 31 + u[i]) >>> 0;
		return { size: blob.size, type: blob.type, sum };
	}, id);
const sumOf = (/** @type {Uint8Array} */ u) => {
	let sum = 0;
	for (let i = 0; i < u.length; i++) sum = (sum * 31 + u[i]) >>> 0;
	return sum;
};

/** drop files on the Explorer grid, the way a person's drag does: bytes go in as base64 */
const drop = (P, files) =>
	P.page.evaluate((files) => {
		const dt = new DataTransfer();
		for (const f of files) {
			const bin = atob(f.b64);
			const u = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
			dt.items.add(new File([u], f.name, { type: f.type }));
		}
		document.querySelector('#explorer-grid').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
	}, files);

h.run(async () => {
	const browser = await h.launch();
	const engine = browser.browserType().name();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const stamp = Date.now();

	// ---------- 1. premise ----------
	const refusesBlob = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				const open = indexedDB.open('lbs-blob-probe', 1);
				open.onupgradeneeded = () => open.result.createObjectStore('s');
				open.onerror = () => resolve('open failed');
				open.onsuccess = () => {
					try {
						const tx = open.result.transaction('s', 'readwrite');
						tx.objectStore('s').put(new Blob(['x']), 'k');
						tx.oncomplete = () => resolve(false);
						tx.onerror = tx.onabort = () => resolve(true);
					} catch {
						resolve(true);
					}
				};
			})
	);
	console.log(`LBS-IDB ${engine}: this context refuses a Blob in IndexedDB: ${refusesBlob}`);
	if (engine === 'webkit') h.check(refusesBlob === true, `1. (WebKit) this context is the ephemeral, Private Browsing store: a Blob is refused (${refusesBlob})`);
	else h.check(refusesBlob === false, `1. (${engine}) this context keeps a Blob, as before (${refusesBlob})`);

	await A.page.locator('#explorer-slot').click();
	await A.page.waitForTimeout(600);

	// ---------- 2. a dropped file ----------
	const text = new TextEncoder().encode(`dropped at ${stamp}\n`.repeat(200));
	await drop(A, [{ name: 'dropped.txt', type: 'text/plain', b64: Buffer.from(text).toString('base64') }]);
	await h.eventually(() => named(A, 'dropped.txt'), (i) => !!i, '2. the dropped file is in the Explorer', 15000);
	const dropped = await named(A, 'dropped.txt');
	const droppedBack = dropped ? await readBack(A, dropped.id) : null;
	h.check(
		!!droppedBack && droppedBack.size === text.length && droppedBack.sum === sumOf(text),
		`2. …and reads back whole (${droppedBack?.size} of ${text.length} bytes, sum ${droppedBack?.sum === sumOf(text) ? 'equal' : 'differs'})`
	);

	// ---------- 3. a model ----------
	const glb = fs.readFileSync(path.join(__dirname, 'fixtures', 'test-door.glb'));
	await drop(A, [{ name: `door-${stamp}.glb`, type: 'model/gltf-binary', b64: glb.toString('base64') }]);
	await h.eventually(() => named(A, `door-${stamp}.glb`), (i) => !!i, '3. the dropped model is in the Explorer', 20000);
	const model = await named(A, `door-${stamp}.glb`);
	const modelBack = model ? await readBack(A, model.id) : null;
	h.check(model?.kind === 'object', `3. …as an object (${model?.kind})`);
	h.check(
		!!modelBack && modelBack.size === glb.length && modelBack.sum === sumOf(glb) && modelBack.type === 'model/gltf-binary',
		`3. …and reads back whole with its type (${modelBack?.size} of ${glb.length} bytes, ${modelBack?.type})`
	);

	// ---------- 4. a peer pull ----------
	await h.connect(A, B);
	const shared = new TextEncoder().encode(`shared by B at ${stamp}\n`.repeat(300));
	const X = await B.page.evaluate(async ({ b64 }) => {
		const bin = atob(b64);
		const u = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
		const item = await window.__tp.test.v1.explorer.addItemFromBytes(u.buffer, 'from-b.txt', null, { thumbnail: null });
		window.__tp.test.v1.sharedLibrary.shareItem(item.id);
		return { id: item.id, hash: item.hash };
	}, { b64: Buffer.from(shared).toString('base64') });
	await h.eventually(
		() => records(A),
		(rows) => rows.some((r) => r.hash === X.hash && r.share === 'peer'),
		'4. A holds the file B shared',
		40000
	);
	const pulledRow = (await records(A)).find((r) => r.hash === X.hash);
	const pulledBack = pulledRow ? await readBack(A, pulledRow.id) : null;
	h.check(
		!!pulledBack && pulledBack.size === shared.length && pulledBack.sum === sumOf(shared),
		`4. …and its pulled bytes read back whole on A (${pulledBack?.size} of ${shared.length} bytes)`
	);

	// ---------- 5. a project saved with its library ----------
	const project = await A.page.evaluate(async (name) => {
		const s = window.__tp.test.v1.sessions;
		const saved = await s.saveSessionWithLibrary(name);
		if (!saved) return { saved: false };
		const back = await s.getSession(saved.id);
		const rows = back?.library?.items ?? [];
		const sizes = [];
		for (const r of rows) sizes.push(r?.blob instanceof Blob ? (await r.blob.arrayBuffer()).byteLength : -1);
		return { saved: true, id: saved.id, rows: rows.length, sizes };
	}, `lbs-project-${stamp}`);
	h.check(project.saved === true, `5. a project saved with its library is kept (${JSON.stringify(project.saved)})`);
	h.check(
		project.rows >= 3 && project.sizes.every((n) => n > 0),
		`5. …and its ${project.rows} files read back as bytes (${JSON.stringify(project.sizes)})`
	);

	// ---------- 6. after a reload ----------
	await A.page.reload();
	await h.eventually(() => A.page.evaluate(() => !!window.__tp?.test?.v1?.explorer), (v) => v, '6. the app is back after a reload', 30000);
	await h.eventually(
		() => records(A),
		(rows) => ['dropped.txt', `door-${stamp}.glb`].every((n) => rows.some((r) => r.name === n)) && rows.some((r) => r.hash === X.hash),
		'6. after a reload the dropped file, the model and the pulled file are all still listed',
		20000
	);
	const again = [];
	for (const r of (await records(A)).filter((r) => r.name === 'dropped.txt' || r.name === `door-${stamp}.glb` || r.hash === X.hash))
		again.push(((await readBack(A, r.id)) || { size: -1 }).size === r.size);
	h.check(again.length === 3 && again.every(Boolean), `6. …and each reads back at its recorded size (${JSON.stringify(again)})`);
	const projectAgain = await A.page.evaluate(async (id) => {
		const back = await window.__tp.test.v1.sessions.getSession(id);
		return (back?.library?.items ?? []).filter((r) => r?.blob instanceof Blob && r.blob.size > 0).length;
	}, project.id);
	h.check(projectAgain === project.rows, `6. the saved project still holds its ${project.rows} files (${projectAgain})`);

	await h.finish(browser);
});
