// hair-built: the BUILT app draws long hair on a phone and on a computer without one shader message. The build changes the
// shader text (it drops comments), so a dev server can be green while the shipped page draws bald heads.
//   node scripts/serve-build.cjs --port 5323 & APP_URL=https://localhost:5323/ node tests/e2e/hair-built.test.cjs
// It waits for PICTURES, not for seconds: drawn in software one picture of wet curls takes longer than any sensible limit.
// HAIR_ROWS=dry leaves the wet rows out: CI has no graphics card, the desk's battery draws them on one (battery.json desk.gpu).
const h = require('./helpers.cjs');

const CUTS = ['bob', 'short', 'long', 'curly', 'spiky'];
const WET = process.env.HAIR_ROWS === 'dry' ? [0] : [0, 1];
/** wet is there after one or two pictures, on every machine tried */
const PICTURES = 60;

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
			for (const wet of WET) {
				await page.evaluate(([style, wet]) => {
					const s = window.__tp.test.v1, id = window.__head.uuid;
					window.__was = wet ? null : window.__read(s.globalScene).children.find((c) => c.name === 'hair-strands'); // another cut is other hair; wet, it may stay the same
					s.hairActions.setObjectHair(id, { style });
					s.wetActions.setObjectWet(id, { amount: wet });
				}, [style, wet]);
				const { drawn, pictures } = await page.evaluate(async ([wet, most]) => {
					const there = () => {
						const d = window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? [];
						// (the old hair goes when a picture has drawn the new: until then there are two)
						const hairs = window.__read(window.__tp.test.v1.globalScene).children.filter((c) => c.name === 'hair-strands');
						return hairs.length === 1 && hairs[0].visible && hairs[0] !== window.__was && d.length === 1 && d[0].strands > 500 && (wet ? d[0].wet > 0.9 : d[0].wet < 0.1);
					};
					const t0 = performance.now();
					let pictures = 0;
					// (the part that draws hair is loaded with the first one: pictures of an empty head do not count against it)
					while (!there() && (pictures < most || performance.now() - t0 < 40000)) {
						await new Promise((r) => requestAnimationFrame(r));
						pictures++;
					}
					const drawn = there();
					for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
					return { drawn, pictures };
				}, [wet, PICTURES]);
				await page.waitForTimeout(700); // a program is linked with its first picture
				h.check(drawn && !bad.size, `${level}: ${style} ${wet ? 'wet' : 'dry'} is drawn, no shader message (${pictures} pictures)${bad.size ? ': ' + [...bad][0].slice(0, 140) : ''}`);
				bad.clear();
			}
		await page.context().close();
	}
	await h.finish(browser);
});
