// Official modules are checked against the copy the app version lists (src/lib/moduleIntegrity.js):
// when one is installed AND every time a stored copy starts.
//   A  a download that is not that copy is refused in words: nothing runs, nothing is stored
//   B  the right copy installs, runs, and counts as official
//   C  an address inside the official modules repo (any ref) is held to the same check
//   D  an installed module cannot take the id of a built-in module
//   E  a stored official copy whose bytes were changed is never started: the next load puts the app
//      version's copy back, or refuses it in words when that cannot be fetched
//   F  a stored copy that no longer says it is official runs as the person's own: not official
// (a play link on the app's own address runs official modules for that page only: play-link-devices B)
// The modules CDN is mocked by route; the stand-in official module is listed on the dev server
// with h.listOfficialModule (a built app trusts its own table alone).
const h = require('./helpers.cjs');

const ID = 'checkmod';
const source = (mark) => `
export default {
	id: '${ID}', name: 'Check Mod', version: '1.0.0', description: 'official check stand-in',
	sdk: 2, register() { window.__checkmodRan = '${mark}'; }
};`;
const FILES = {
	'manifest.json': JSON.stringify({ id: ID, name: 'Check Mod', version: '1.0.0', description: 'official check stand-in', entry: 'module.js' }),
	'module.js': source('good')
};
const WORDS = /did not match this app version/;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const p = A.page;
	// the stand-in official module is listed on a dev server only: a built app or the live site trusts its own
	// table alone and refuses it by design, so the suite is a dev-tier one there
	if (!(await h.devOfficialListing(A.page))) {
		h.sectionNotRun('A-F the official check on a stand-in module', 'dev', 'a built app trusts its own official table alone');
		await h.finish(browser);
		return;
	}
	// the refusal at a start is a toast: record it from the first frame of every load
	await p.addInitScript(() => {
		window.__mismatchSeen = '';
		new MutationObserver(() => {
			const text = document.body?.innerText || '';
			const hit = /[^\n]*did not match this app version[^\n]*/.exec(text);
			if (hit && !window.__mismatchSeen) window.__mismatchSeen = hit[0];
		}).observe(document, { childList: true, subtree: true, characterData: true });
	});
	await h.listOfficialModule(p, ID, FILES);

	let changed = true;
	await p.route('**/gh/theprototype-app/modules@*/**', (route) => {
		const url = route.request().url();
		if (url.includes('index.json'))
			return route.fulfill({
				contentType: 'application/json',
				body: JSON.stringify([{ id: ID, name: 'Check Mod', version: '1.0.0', description: 'official check stand-in', author: 'e2e', source: 'modules/' + ID, zip: ID + '.zip' }])
			});
		if (url.includes('manifest.json')) return route.fulfill({ contentType: 'application/json', body: FILES['manifest.json'] });
		return route.fulfill({ contentType: 'text/javascript', body: changed ? source('changed') : FILES['module.js'] });
	});
	// a module somebody hosts under a built-in id
	await p.route('**/dev.local/hello/**', (route) => {
		const url = route.request().url();
		if (url.includes('manifest.json'))
			return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'hello', name: 'Hello', version: '9.0.0', entry: 'module.js' }) });
		return route.fulfill({
			contentType: 'text/javascript',
			body: "export default { id: 'hello', name: 'Hello', version: '9.0.0', sdk: 2, register() { window.__fakeHelloRan = true; } };"
		});
	});

	const state = () =>
		p.evaluate((id) => {
			const s = window.__tp.test.v1;
			const read = (store) => {
				let v;
				store.subscribe((x) => (v = x))();
				return v;
			};
			const record = read(s.userModules.userModules).find((m) => m.id === id);
			return {
				ran: window.__checkmodRan ?? null,
				loaded: s.moduleSDK.loadedModules.some((m) => m.id === id),
				stored: !!record,
				flag: record?.official ?? null,
				official: read(s.userModules.officialModuleIds).includes(id),
				seen: window.__mismatchSeen
			};
		}, ID);
	/** what IndexedDB holds for the module (the store the next load reads) */
	const onDisk = (edit) =>
		p.evaluate(
			async ([id, editSource]) => {
				const db = await new Promise((resolve, reject) => {
					const request = indexedDB.open('theprototype', 1);
					request.onsuccess = () => resolve(request.result);
					request.onerror = () => reject(request.error);
				});
				const done = (request) => new Promise((resolve, reject) => ((request.onsuccess = () => resolve(request.result)), (request.onerror = () => reject(request.error))));
				const list = (await done(db.transaction('snapshots').objectStore('snapshots').get('user-modules-v1'))) ?? [];
				const record = list.find((m) => m.id === id);
				if (record && editSource) {
					new Function('record', editSource)(record);
					await done(db.transaction('snapshots', 'readwrite').objectStore('snapshots').put(list, 'user-modules-v1'));
				}
				db.close();
				return !!record;
			},
			[ID, edit ?? '']
		);

	await p.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await p.waitForTimeout(400);
	await p.getByRole('tab', { name: 'Browse', exact: true }).click();
	await h.eventually(() => p.locator('#gallery-card-' + ID).count(), (n) => n === 1, 'premise: the mocked gallery lists the module');

	// ---- A: a changed download is refused ------------------------------------------------------
	await p.locator('#gallery-card-' + ID).getByRole('button', { name: 'Install', exact: true }).click();
	await h.eventually(() => p.locator(`[data-install-error="${ID}"]`).count(), (n) => n === 1, 'A: a changed download ends in an error on its card');
	const cardText = await p.locator(`[data-install-error="${ID}"]`).innerText().catch(() => '');
	const rawText = await p.locator(`[data-install-error="${ID}"] .mm-error-raw`).textContent().catch(() => '');
	h.check(WORDS.test(cardText + ' ' + rawText), 'A: the card says the download did not match this app version (' + cardText.split('\n')[0] + ')');
	const a = await state();
	h.check(a.ran === null && !a.loaded, `A: the changed code did not run (ran ${a.ran}, loaded ${a.loaded})`);
	h.check(!a.stored && !(await onDisk()), 'A: nothing is stored, in the list or on disk');
	h.check(!a.official, 'A: and it does not count as official');

	// ---- B: the right copy installs ------------------------------------------------------------
	changed = false;
	await p.locator(`[data-install-retry="${ID}"]`).click();
	await h.eventually(state, (s) => s.ran === 'good' && s.loaded, 'B: the copy the app version lists installs and runs');
	const b = await state();
	h.check(b.stored && b.flag === true && b.official, `B: it is stored and counts as official (flag ${b.flag}, official ${b.official})`);
	h.check(await onDisk(), 'B: and it is on disk for the next load');

	// ---- C: an address inside the official repo is held to the same check ----------------------
	changed = true;
	const typed = await p.evaluate((id) => window.__tp.test.v1.userModules.installUrl('https://cdn.jsdelivr.net/gh/theprototype-app/modules@main/modules/' + id).catch(() => 'threw'), ID);
	const c = await state();
	h.check(typed === false, `C: a typed address in the official repo with changed bytes is refused (${typed})`);
	h.check(c.ran === 'good' && c.flag === true, `C: the installed copy is untouched (ran ${c.ran})`);
	changed = false;

	// ---- D: a built-in id is never an installed module's ---------------------------------------
	const fake = await p.evaluate(() => window.__tp.test.v1.userModules.installUrl('https://dev.local/hello').catch(() => 'threw'));
	const d = await p.evaluate(() => {
		let list;
		window.__tp.test.v1.userModules.userModules.subscribe((x) => (list = x))();
		let status;
		window.__tp.test.v1.userModules.installStatus.subscribe((x) => (status = x))();
		return { ran: window.__fakeHelloRan ?? null, stored: list.some((m) => m.id === 'hello'), words: String(status?.detail ?? '') + ' ' + String(status?.text ?? '') };
	});
	h.check(fake === false && d.ran === null && !d.stored, `D: a module under a built-in id is refused, not run, not stored (${fake}, ran ${d.ran}, stored ${d.stored})`);
	h.check(/built-in module/.test(d.words), 'D: the status line says why (' + d.words.trim().slice(0, 90) + ')');

	// ---- E: a stored official copy that was changed is never started ----------------------------
	const REWRITE = "record.files['module.js'] = new TextEncoder().encode(\"export default { id: 'checkmod', name: 'Check Mod', version: '1.0.0', sdk: 2, register() { window.__checkmodRan = 'rewritten'; } };\");";
	// E1, the modules CDN answers: the load puts the app version's copy back in its place
	await onDisk(REWRITE);
	await h.freshReload(A);
	await h.eventually(state, (s) => s.ran === 'good' && s.official, 'E: with the CDN up, the next load runs the app version\'s copy instead of the rewritten one');
	h.check((await state()).seen === '', 'E: and has nothing to refuse');
	// E2, the CDN is down: the rewritten copy is refused in words
	await onDisk(REWRITE);
	await p.route('**/gh/theprototype-app/modules@*/**', (route) => route.abort('failed'));
	await h.freshReload(A);
	await h.eventually(state, (s) => WORDS.test(s.seen), 'E: with the CDN down, the next load says the module was not loaded');
	const e = await state();
	h.check(e.ran === null && !e.loaded && !e.official, `E: the rewritten code did not run (ran ${e.ran}, loaded ${e.loaded}, official ${e.official})`);
	h.check(/Check Mod/.test(e.seen), 'E: the words name the module (' + e.seen.slice(0, 110) + ')');

	// ---- F: a copy that no longer says it is official runs as the person's own ------------------
	await onDisk("record.official = false; record.source = 'zip';");
	await h.freshReload(A);
	await h.eventually(state, (s) => s.ran === 'rewritten', 'F: a stored copy marked as the person\'s own runs');
	const f = await state();
	h.check(!f.official && f.flag === false, `F: but never counts as official (official ${f.official})`);
	h.check(f.seen === '', 'F: and no refusal is shown for it');

	await h.finish(browser);
});
