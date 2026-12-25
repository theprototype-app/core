// hair-built: the BUILT app draws long hair on a phone and on a computer without one shader message. The build changes the
// shader text (it drops comments), so a dev server can be green while the shipped page draws bald heads.
//   node scripts/serve-build.cjs --port 5323 & APP_URL=https://localhost:5323/ node tests/e2e/hair-built.test.cjs
const h = require('./helpers.cjs');

const CUTS = ['bob', 'short', 'long', 'curly', 'spiky'];

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	for (const [level, context] of /** @type {[string, object][]} */ ([
		['phone', { viewport: { width: 781, height: 525 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }],
		['computer', { viewport: { width: 1000, height: 640 } }]
	])) {
		const { page } = await h.setupPage(browser, level, { context, storage: { autoQuality: 'false' } });
		/** @type {Set<string>} */
		const bad = new Set();
		page.on('console', (m) => /Shader Error|ERROR:|long hair stopped/.test(m.text()) && bad.add(m.text().split('\n').filter((l) => /ERROR|stopped/.test(l))[0] ?? m.text().slice(0, 160)));
		h.check(await page.evaluate(() => [...document.querySelectorAll('link[href], script[src]')].some((e) => /_app\/immutable\//.test(e.getAttribute('href') ?? e.getAttribute('src') ?? '')) || /_app\/immutable\//.test(document.documentElement.innerHTML)), `${level}: this is the built app`);
		await page.evaluate(() => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			window.__read = read;
			s.commandsHandler.sceneCommand('/create sphere');
			const o = (window.__head = read(s.selectedObject));
			o.position.set(0, 1.6, 0);
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			s.selectedObject?.set?.(null);
			const c = read(s.globalCamera), k = s.orbitControls && read(s.orbitControls);
			c.position.set(0, 1.9, 2.6);
			k?.target?.set(0, 1.6, 0);
			c.lookAt(0, 1.6, 0);
			c.updateMatrixWorld(true);
		});
		for (const style of CUTS)
			for (const wet of [0, 1]) {
				await page.evaluate(([style, wet]) => {
					const s = window.__tp.test.v1, id = window.__head.uuid;
					s.hairActions.setObjectHair(id, { style });
					s.wetActions.setObjectWet(id, { amount: wet });
				}, [style, wet]);
				const drawn = await page.waitForFunction((wet) => {
					const d = window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? [];
					return d.length === 1 && d[0].strands > 500 && (wet ? d[0].wet > 0.9 : d[0].wet < 0.1);
				}, wet, { timeout: 40000 }).then(() => true, () => false);
				await page.waitForTimeout(700); // a program is linked with its first picture
				h.check(drawn && !bad.size, `${level}: ${style} ${wet ? 'wet' : 'dry'} is drawn, no shader message${bad.size ? ': ' + [...bad][0].slice(0, 140) : ''}`);
				bad.clear();
			}
		await page.context().close();
	}
	await h.finish(browser);
});
