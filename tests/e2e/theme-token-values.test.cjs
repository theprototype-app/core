// theme values (1.96): a custom theme's values are data from a file. Each is kept only when it is of its token's
// type (a colour, or three numbers for the -rgb tokens); anything else is left out, at every way in: the theme
// file, the saved list on load, the settings file. The measure here is the page itself: with such a theme
// loaded, the page asks for nothing outside. The per-type rows are tests/unit/themeTokenValues.test.js.
const h = require('./helpers.cjs');

const PROBE = 'https://theme-probe.invalid/';
const BAD = {
	'--surface': `url(${PROBE}surface.png)`,
	'--surface-2': `image-set("${PROBE}s2.png" 1x)`,
	'--accent': `#fff url(${PROBE}accent.png)`,
	'--bg-app': `u\\72l(${PROBE}esc.png)`,
	'--surface-rgb': `1 2 3), url(${PROBE}rgb.png`
};
const GOOD = { '--text': 'rgb(9, 8, 7)', '--border': '#123456', '--surface-deep-rgb': '4 5 6' };

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const P = A.page;
	/** every request the page makes for the probe host (answered here: nothing leaves the machine) @type {string[]} */
	const hits = [];
	await P.route(/theme-probe\.invalid/, (r) => {
		hits.push(r.request().url());
		return r.fulfill({ status: 204, body: '' });
	});
	const quiet = async (/** @type {string} */ what) => {
		await P.waitForTimeout(2500);
		const mine = hits.filter((u) => !u.includes('witness'));
		h.check(mine.length === 0, `${what}: the page asks for nothing outside (${mine.length} request${mine.length === 1 ? '' : 's'}${mine.length ? ': ' + mine.slice(0, 3).join(' ') : ''})`);
	};
	const rootState = () =>
		P.evaluate(() => {
			const root = document.documentElement;
			const T = /** @type {any} */ (window).__tp.test.v1.themes;
			let list;
			T.customThemes.subscribe((/** @type {any} */ v) => (list = v))();
			let active;
			T.theme.subscribe((/** @type {any} */ v) => (active = v))();
			return { css: root.style.cssText, text: root.style.getPropertyValue('--text'), border: root.style.getPropertyValue('--border'), list, active, stored: localStorage.getItem('customThemes') };
		});

	// ---- 0. the witness: this suite can see such a request ----------------------------------------------------------
	await P.evaluate((u) => {
		for (const t of ['--surface', '--surface-1', '--surface-2', '--bg-app']) document.documentElement.style.setProperty(t, `url(${u}witness.png)`);
	}, PROBE);
	for (const end = Date.now() + 8000; Date.now() < end && !hits.length; await P.waitForTimeout(200));
	h.check(hits.some((u) => u.includes('witness')), `witness: a url() set straight on a theme variable makes the page ask for it (${hits.length} seen)`);
	await P.evaluate(() => {
		for (const t of ['--surface', '--surface-1', '--surface-2', '--bg-app']) document.documentElement.style.removeProperty(t);
	});

	// ---- 1. the theme file ------------------------------------------------------------------------------------------
	const reg = await P.evaluate(
		({ bad, good }) => {
			const T = /** @type {any} */ (window).__tp.test.v1.themes;
			/** @type {{dropped?: string[]}} */
			const report = {};
			const id = T.registerCustomTheme({ name: 'Mixed', tokens: { ...good, ...bad } }, report);
			const onlyBad = T.registerCustomTheme({ name: 'Only bad', tokens: bad });
			return { id, dropped: report.dropped, onlyBad };
		},
		{ bad: BAD, good: GOOD }
	);
	let s = await rootState();
	const mixed = s.list.find((/** @type {any} */ t) => t.id === reg.id);
	h.check(!!reg.id && s.active === reg.id, 'theme file: a theme with some good values still loads');
	h.check(JSON.stringify((reg.dropped || []).slice().sort()) === JSON.stringify(Object.keys(BAD).sort()), `theme file: every value that is not a colour is named as left out (${JSON.stringify(reg.dropped)})`);
	h.check(!!mixed && JSON.stringify(mixed.tokens) === JSON.stringify(GOOD), `theme file: the stored theme holds only the good values (${JSON.stringify(mixed?.tokens)})`);
	h.check(s.text === GOOD['--text'] && s.border === GOOD['--border'] && !/url|image-set|theme-probe/i.test(s.css), `theme file: the good values are applied, the others are not on the page (${s.css.slice(0, 160)})`);
	h.check(reg.onlyBad === null && s.list.length === 1, 'theme file: a file with no usable value is not a theme');
	h.check(!/theme-probe/.test(s.stored || ''), 'theme file: nothing of the left-out values is saved');
	await quiet('theme file');

	// ---- 2. the same file through Settings ▸ Interface: the message says what was left out ---------------------------
	await P.evaluate(() => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		S.settingsSection.set('interface');
		S.settingsOpen.set(true);
	});
	await P.waitForSelector('#row-custom-theme', { state: 'visible', timeout: 15000 });
	await P.locator('#row-custom-theme input[type=file]').setInputFiles({
		name: 'mixed.theme.json',
		mimeType: 'application/json',
		buffer: Buffer.from(JSON.stringify({ name: 'From disk', tokens: { ...GOOD, '--surface': BAD['--surface'], '--accent': BAD['--accent'] } }))
	});
	let said = false;
	for (const end = Date.now() + 8000; Date.now() < end && !said; await P.waitForTimeout(200)) said = await h.toastShown(P, /Theme imported\. 2 values were left out: not a colour/);
	h.check(said, 'Settings: loading the file says "Theme imported. 2 values were left out: not a colour"');
	s = await rootState();
	h.check(s.list.length === 2 && s.list[1].name === 'From disk' && !/url|theme-probe/i.test(s.css), 'Settings: the theme is loaded without those values');
	await P.evaluate(() => /** @type {any} */ (window).__tp.test.v1.settingsOpen.set(false));
	await quiet('Settings');

	// ---- 3. the saved list on load (what an older version, or a settings file, left in storage) ----------------------
	await P.evaluate(
		({ bad, good }) => {
			localStorage.setItem('customThemes', JSON.stringify([{ id: 'custom-777', name: 'Saved', tokens: { ...good, ...bad } }, { id: 'x" onload="', name: 'Not a theme', tokens: good }]));
			localStorage.setItem('theme', 'custom-777');
		},
		{ bad: BAD, good: GOOD }
	);
	await h.freshReload(A, { label: 'saved-list' });
	s = await rootState();
	h.check(s.active === 'custom-777' && s.list.length === 1 && JSON.stringify(s.list[0].tokens) === JSON.stringify(GOOD), `saved list: read back with only the good values (${JSON.stringify(s.list)})`);
	h.check(s.text === GOOD['--text'] && !/url|image-set|theme-probe/i.test(s.css), 'saved list: the active saved theme applies its good values only');
	h.check(!/theme-probe|onload/.test(s.stored || ''), `saved list: storage holds the cleaned list (${(s.stored || '').slice(0, 120)})`);
	await quiet('saved list');

	// ---- 4. the settings file ---------------------------------------------------------------------------------------
	await P.evaluate(() => {
		localStorage.removeItem('customThemes');
		localStorage.setItem('theme', 'dark');
	});
	await h.freshReload(A, { label: 'clean' });
	const file = JSON.stringify({
		format: 'theprototype-settings',
		version: 1,
		app: '1.0.0',
		created: '2026-12-07T00:00:00.000Z',
		sections: { interface: { theme: 'custom-888', customThemes: JSON.stringify([{ id: 'custom-888', name: 'In a settings file', tokens: { ...GOOD, ...BAD } }]) } },
		keys: null
	});
	await P.evaluate(() => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		S.settingsSection.set('account');
		S.settingsOpen.set(true);
	});
	await P.waitForSelector('#settings-account #settings-export-row', { state: 'visible', timeout: 15000 });
	await P.locator('#settings-import-btn').click();
	await P.waitForSelector('#sx-import', { state: 'visible', timeout: 15000 });
	await P.locator('#sx-import-file').setInputFiles({ name: 'theprototype-settings.json', mimeType: 'application/json', buffer: Buffer.from(file) });
	await P.waitForSelector('#sx-import-sections [data-section="interface"]', { timeout: 10000 });
	const notes = (await P.locator('#sx-import-notes').innerText().catch(() => '')).replace(/\s+/g, ' ');
	h.check(/5 custom theme values are not a colour: left out\./.test(notes), `settings file: the preview says what is left out (${notes})`);
	await P.evaluate(() => (/** @type {any} */ (window).__ttvBefore = 1));
	const since = Date.now();
	await P.locator('#sx-import-go').click();
	await h.waitForBoot(P, 'settings-import', { since, ready: () => !(/** @type {any} */ (window).__ttvBefore) && !!(/** @type {any} */ (window).__tp?.test.v1?.moduleSDK) });
	s = await rootState();
	h.check(s.active === 'custom-888' && s.list.length === 1 && JSON.stringify(s.list[0].tokens) === JSON.stringify(GOOD), `settings file: the theme arrives with only the good values (${JSON.stringify(s.list)})`);
	h.check(s.text === GOOD['--text'] && !/url|image-set|theme-probe/i.test(s.css) && !/theme-probe/.test(s.stored || ''), 'settings file: applied and stored without the other values');
	await quiet('settings file');

	// ---- 5. nothing else changed: every built-in theme exports values that load back ---------------------------------
	const round = await P.evaluate(() => {
		const T = /** @type {any} */ (window).__tp.test.v1.themes;
		/** @type {Record<string, string[]>} */
		const lost = {};
		for (const id of ['dark', 'light', 'green', 'bit8', 'contrast']) {
			T.theme.set(id);
			const tokens = T.activeThemeTokens();
			/** @type {{dropped?: string[]}} */
			const report = {};
			const nid = T.registerCustomTheme({ name: id + ' copy', tokens }, report);
			if (!nid || report.dropped?.length) lost[id] = (report.dropped || ['(not a theme)']).map((k) => `${k}=${tokens[k]}`);
			if (nid) T.removeCustomTheme(nid);
		}
		T.theme.set('dark');
		return lost;
	});
	h.check(Object.keys(round).length === 0, `every built-in theme's exported values load back whole (${JSON.stringify(round).slice(0, 300)})`);

	await h.finish(browser);
});
