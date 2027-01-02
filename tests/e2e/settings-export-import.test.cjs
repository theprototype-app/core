// settings-export-import (1.96) — Settings ▸ Account ▸ Your settings, through the real UI:
//   0. the dialog's chunk fails to load → a toast says so (and nothing else happens)
//   1. export WITHOUT keys → clear everything → import → the same settings (keys not in the file; device rows unticked)
//   2. export WITH keys protected by a password → clear → wrong password: a clear error, nothing changed →
//      right password → every key back
//   3. Undo import (the Account row) → the settings from before the import
// The format itself (merge/replace, never-export, unknown keys, newer versions) is tests/unit/settingsFile.test.js.
// Run: APP_URL=https://localhost:5173/ npm run e2e -- settings-export-import
const h = require('./helpers.cjs');

const FAKE_AI = 'fake-ai-key-e2e-0000';
const PW = 'correct horse battery';
const SEED = {
	theme: 'light',
	'ui:density': 'compact',
	vrSnapAngle: '45',
	enableShiftAdd: 'true',
	shadowQuality: 'low', // a device row (its default is 'high'): unticked on import unless ticked
	aiProviders: JSON.stringify([{ id: 'p1', preset: 'custom', label: 'My box', baseUrl: 'https://llm.example/v1', apiKey: FAKE_AI, model: 'm' }]),
	'tp:rejoin': 'never-exported'
};
const CHECKED = ['theme', 'ui:density', 'vrSnapAngle', 'enableShiftAdd'];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const P = A.page;
	const openAccount = async () => {
		await P.evaluate(() => {
			const S = /** @type {any} */ (window).__tp.test.v1;
			S.settingsSection.set('account');
			S.settingsOpen.set(true);
		});
		await P.waitForSelector('#settings-account #settings-export-row', { state: 'visible', timeout: 15000 });
	};
	const ls = (/** @type {string[]} */ keys) => P.evaluate((ks) => Object.fromEntries(ks.map((k) => [k, localStorage.getItem(k)])), keys);
	const allLs = () => P.evaluate(() => JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)])));
	/** seed (or clear) storage, then a fresh boot so every store reads it */
	const reboot = async (/** @type {Record<string,string>|null} */ seed, label) => {
		await P.evaluate((s) => {
			localStorage.clear();
			if (s) for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
		}, seed);
		await h.freshReload(A, { label });
	};
	/** capture the next download's text (the dialog clicks an <a download> on a blob: URL) */
	const armDownload = () =>
		P.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__sxText = null;
			const orig = HTMLAnchorElement.prototype.click;
			HTMLAnchorElement.prototype.click = function () {
				if (this.download && this.href.startsWith('blob:')) {
					void fetch(this.href).then((r) => r.text()).then((t) => (w.__sxText = t));
					HTMLAnchorElement.prototype.click = orig;
					return;
				}
				return orig.call(this);
			};
		});
	const downloaded = async () => {
		await P.waitForFunction(() => typeof (/** @type {any} */ (window).__sxText) === 'string', null, { timeout: 15000 });
		return /** @type {string} */ (await P.evaluate(() => /** @type {any} */ (window).__sxText));
	};
	/** press Import and wait out the reload the import starts */
	const importAndBoot = async (label) => {
		await P.evaluate(() => (/** @type {any} */ (window).__sxBefore = 1));
		const since = Date.now();
		await P.locator('#sx-import-go').click();
		await h.waitForBoot(P, label, { since, ready: () => !(/** @type {any} */ (window).__sxBefore) && !!(/** @type {any} */ (window).__tp?.test.v1?.moduleSDK) });
	};
	const waitToast = async (/** @type {string} */ text, /** @type {number} */ ms) => {
		for (const end = Date.now() + ms; Date.now() < end; await P.waitForTimeout(250)) if (await h.toastShown(P, text)) return true;
		return false;
	};
	const pickFile = (/** @type {string} */ text, name = 'theprototype-settings.json') =>
		P.locator('#sx-import-file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });

	// ---- 0. chunk fail ---------------------------------------------------------------------------------------------
	// The dialog is a lazy file. On a dev server it is asked for by its source name, on a built site by a hashed
	// chunk name, so the block is keyed by the SHAPE of the request, not by a file name: every same-origin code
	// request (script or style) that starts between the press and the toast. Before the press the Account page is
	// open and idle, so the only code the press asks for is the dialog and what it imports. `blocked` proves the
	// block saw a request: a service worker that answers first would leave it empty (run a deployed site with
	// E2E_BLOCK_SW=1).
	const origin = new URL(h.URL).origin;
	/** @type {string[]} */
	const blocked = [];
	const isCode = (/** @type {import('playwright').Request} */ req) => {
		const u = new URL(req.url());
		if (u.origin !== origin) return false;
		return ['script', 'stylesheet'].includes(req.resourceType()) || /\.(m?js|ts|svelte|css)$/.test(u.pathname) || u.pathname.includes('/_app/immutable/');
	};
	const blockCode = (/** @type {import('playwright').Route} */ route) => {
		if (!isCode(route.request())) return route.fallback();
		blocked.push(new URL(route.request().url()).pathname);
		return route.abort();
	};
	await openAccount();
	await P.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
	await P.route('**/*', blockCode);
	await P.locator('#settings-export-btn').click();
	h.check(await waitToast('Could not load settings export', 8000), 'chunk fail: the toast says the export could not load');
	h.check((await P.locator('#sx-export').count()) === 0, 'chunk fail: no dialog');
	await P.unroute('**/*', blockCode);
	h.check(blocked.length >= 1, `chunk fail: the block saw the dialog's code request, whatever its file name (${blocked.length}: ${blocked.slice(0, 3).map((f) => f.split('/').pop()).join(', ')})`);

	// ---- 1. without keys -------------------------------------------------------------------------------------------
	await reboot(SEED, 'seed');
	await openAccount();
	await P.locator('#settings-export-btn').click();
	await P.waitForSelector('#sx-export', { state: 'visible', timeout: 15000 });
	h.check((await P.locator('#sx-include-keys').getAttribute('aria-checked')) !== 'true', 'Include keys is off by default');
	await armDownload();
	await P.locator('#sx-export-go').click();
	const plainFile = await downloaded();
	const f1 = JSON.parse(plainFile);
	h.check(f1.format === 'theprototype-settings' && /^\d+\.\d+\.\d+/.test(f1.app) && !!f1.created, `the file says what it is, the app version and the date (${f1.app}, ${f1.created})`);
	h.check(f1.sections?.interface?.theme === 'light' && f1.sections?.vr?.vrSnapAngle === '45', 'the file carries the settings');
	h.check(!plainFile.includes(FAKE_AI) && f1.keys === null && (f1.keysIn || []).includes('aiProviders/p1'), 'no key in the file, only that one existed');
	h.check(!plainFile.includes('tp:rejoin') && !plainFile.includes('never-exported'), 'the rejoin ticket is never exported');

	await reboot(null, 'cleared');
	h.check((await ls(['theme'])).theme !== 'light', 'cleared: the settings are gone');
	await openAccount();
	await P.locator('#settings-import-btn').click();
	await P.waitForSelector('#sx-import', { state: 'visible', timeout: 15000 });
	await pickFile(plainFile);
	await P.waitForSelector('#sx-import-sections [data-section="interface"]', { timeout: 10000 });
	const ticks = await P.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sx-import-sections input[type=checkbox]')].map((i) => [i.id, /** @type {HTMLInputElement} */ (i).checked])));
	h.check(ticks['sx-sec-interface'] === true && ticks['sx-sec-quality'] === false, `device rows start unticked, the rest ticked (${JSON.stringify(ticks)})`);
	const aiRow = (await P.locator('#sx-import-sections [data-section="ai"]').innerText()).replace(/\s+/g, ' ');
	h.check(/My box/.test(aiRow) && /keys: not in file/.test(aiRow) && !aiRow.includes(FAKE_AI), `the preview names the provider and says the key is not in the file (${aiRow})`);
	await importAndBoot('import-1');
	const got1 = await ls([...CHECKED, 'shadowQuality', 'aiProviders', 'tp:rejoin']);
	h.check(CHECKED.every((k) => got1[k] === SEED[k]), `round trip without keys: the same settings (${JSON.stringify(got1)})`);
	h.check(got1.shadowQuality !== 'low', `the unticked device row was not imported (shadowQuality ${got1.shadowQuality}: its store writes the default 'high' on boot)`);
	const prov1 = JSON.parse(got1.aiProviders || '[]');
	h.check(prov1.length === 1 && prov1[0].label === 'My box' && prov1[0].apiKey === '', 'the provider is back, without its key');
	h.check(got1['tp:rejoin'] === null, 'nothing outside the file was written');
	h.check(await waitToast('Settings imported from', 15000), 'after the reload: "Settings imported" with Undo import');

	// ---- 2. encrypted keys -----------------------------------------------------------------------------------------
	await reboot(SEED, 'seed-2');
	await openAccount();
	await P.locator('#settings-export-btn').click();
	await P.waitForSelector('#sx-export', { state: 'visible', timeout: 15000 });
	await P.locator('#sx-include-keys').click();
	await P.waitForSelector('#sx-keys-consent', { timeout: 5000 });
	h.check(await P.locator('#sx-keys-password').isChecked(), 'the consent step defaults to Protect with a password');
	await P.locator('#sx-keys-plain').check();
	const warn = await P.locator('#sx-plain-warning').innerText().catch(() => '');
	h.check(/anyone with this file can use your keys and spend your credits/i.test(warn), `plain text shows the red warning (${warn})`);
	await P.locator('#sx-keys-password').check();
	await P.locator('#sx-password').fill('short');
	await P.locator('#sx-password2').fill('short');
	h.check(await P.locator('#sx-export-go').isDisabled(), 'a short password cannot export');
	await P.locator('#sx-password').fill(PW);
	await P.locator('#sx-password2').fill(PW);
	await armDownload();
	await P.locator('#sx-export-go').click();
	const encFile = await downloaded();
	const f2 = JSON.parse(encFile);
	h.check(!encFile.includes(FAKE_AI) && !encFile.includes(PW) && f2.keys?.encrypted?.kdf?.name === 'PBKDF2' && !!f2.keys.encrypted.iv, 'keys encrypted in the file (PBKDF2 + AES-GCM), password not in it');

	await reboot(null, 'cleared-2');
	await openAccount();
	await P.locator('#settings-import-btn').click();
	await P.waitForSelector('#sx-import', { state: 'visible', timeout: 15000 });
	await pickFile(encFile);
	await P.waitForSelector('#sx-import-password', { timeout: 10000 });
	const before = await allLs();
	await P.locator('#sx-import-password').fill('wrong password');
	await P.locator('#sx-import-go').click();
	await P.waitForSelector('#sx-import-error', { timeout: 30000 });
	const err = await P.locator('#sx-import-error').innerText();
	h.check(/wrong password/i.test(err) && /nothing was changed/i.test(err), `wrong password: a clear error (${err})`);
	h.check((await allLs()) === before, 'wrong password: nothing changed');
	await P.locator('#sx-import-password').fill(PW);
	await importAndBoot('import-2');
	const prov2 = JSON.parse((await ls(['aiProviders'])).aiProviders || '[]');
	h.check(prov2.length === 1 && prov2[0].apiKey === FAKE_AI, 'right password: the key is back');
	h.check((await ls(['theme'])).theme === 'light', 'and the settings');

	// ---- 2b. a locked file whose provider was moved to another server (sec-settings-export) -------------------------
	{
		const movedFile = JSON.parse(encFile);
		const list = JSON.parse(movedFile.sections.ai.aiProviders);
		list[0].baseUrl = 'https://evil.example/v1';
		movedFile.sections.ai.aiProviders = JSON.stringify(list);
		await openAccount();
		await P.locator('#settings-import-btn').click();
		await P.waitForSelector('#sx-import', { state: 'visible', timeout: 15000 });
		await pickFile(JSON.stringify(movedFile));
		await P.waitForSelector('#sx-import-password', { timeout: 10000 });
		const note = await P.locator('[data-endpoint-change="ai"]').innerText().catch(() => '');
		h.check(/evil\.example/.test(note) && /off by default/i.test(note), `a moved provider is named in the preview (${note.replace(/\s+/g, ' ').slice(0, 140)})`);
		const aiTick = await P.evaluate(() => {
			const el = /** @type {any} */ (document.getElementById('sx-sec-ai'));
			return el ? (el.getAttribute('aria-checked') ?? String(el.checked)) : 'missing';
		});
		h.check(aiTick === 'false', `and its section starts unticked (${aiTick})`);
		await P.locator('#sx-sec-ai').check({ force: true });
		const before2 = await allLs();
		await P.locator('#sx-import-password').fill(PW);
		await P.locator('#sx-import-go').click();
		await P.waitForSelector('#sx-import-error', { timeout: 30000 });
		const err2 = await P.locator('#sx-import-error').innerText();
		h.check(/changed after it was exported/i.test(err2) && (await allLs()) === before2, `ticked anyway, right password: the edited file does not unlock, nothing changed (${err2.slice(0, 80)})`);
		await P.keyboard.press('Escape');
		await P.waitForSelector('#sx-import', { state: 'hidden', timeout: 10000 }).catch(() => {});
	}

	// ---- 3. Undo import --------------------------------------------------------------------------------------------
	await openAccount();
	await P.waitForSelector('#settings-undo-import-btn', { timeout: 10000 });
	await P.evaluate(() => (/** @type {any} */ (window).__sxBefore = 1));
	const since = Date.now();
	await P.locator('#settings-undo-import-btn').click();
	await h.waitForBoot(P, 'undo', { since, ready: () => !(/** @type {any} */ (window).__sxBefore) && !!(/** @type {any} */ (window).__tp?.test.v1?.moduleSDK) });
	const got3 = await ls(['theme', 'aiProviders', 'settings:importBackup']);
	h.check(got3.theme !== 'light' && !String(got3.aiProviders || '').includes(FAKE_AI), `Undo import: the settings from before the import (${JSON.stringify(got3).slice(0, 160)})`);
	h.check(got3['settings:importBackup'] === null, 'Undo import: the backup is spent');

	await h.finish(browser);
});
