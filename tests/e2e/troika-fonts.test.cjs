// 49 J4 — the 3D labels' font data comes from this deployment, never a third-party CDN.
//
// troika-three-text (threlte's <Text>) resolved glyphs through unicode-font-resolver, fetching
// its index, font metadata and the font itself from cdn.jsdelivr.net at RUN TIME: labels broke
// offline or behind a blocker, and a failed fetch was an uncaught page error (48 G1). Now
// src/lib/troikaFonts.js points troika at static/fonts/unicode-font-resolver/.
//
// The network log is the proof: a ping draws a name label (Latin + an accented letter + the VR
// panels' ✓), and every font request it causes must be same-origin.
//
// Then letters we do NOT ship (label-fonts-hang): every label must finish, in the order that used to hang it (a second
// label with the same font waited for ever, v2.10.2), with the font CDN blocked and reachable; and the VR keyboard's
// typed line, on IWER, draws and asks the CDN nothing.
//
// Counterfactual: v1.39.0 — the requests go to cdn.jsdelivr.net, the same-origin premise is red.
// Run: e2e-slot --dev <lane> 5484 -- env APP_URL=https://localhost:5484/ npm run e2e -- troika-fonts
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const CDN = /cdn\.jsdelivr\.net\/gh\/lojjic\/unicode-font-resolver/;
const ORDER = ['Hi', 'Hi▏', 'Hi│', 'Hi▏', '日本', '日本 a', '한국', '한국 b', '😀', '😀 c', 'Hello|'];

/** lays each text out as a new label, one after the other: [text, glyphs or 'HANGS', width] @param {any} page */
const labels = (page) =>
	page.evaluate(async (texts) => {
		const scene = await new Promise((r) => window.__tp.test.v1.globalScene.subscribe(r)());
		let Text = null;
		scene.traverse((o) => (Text ??= typeof o.text === 'string' && typeof o.sync === 'function' ? o.constructor : null));
		if (!Text) return null;
		const out = [];
		for (const text of texts)
			out.push(
				await new Promise((done) => {
					const label = new Text();
					label.text = text;
					label.fontSize = 0.1;
					const late = setTimeout(() => done([text, 'HANGS', 0]), 15000);
					label.sync(() => {
						clearTimeout(late);
						const b = label.textRenderInfo.blockBounds;
						done([text, label.textRenderInfo.glyphBounds.length / 4, +(b[2] - b[0]).toFixed(3)]);
					});
				})
			);
		return out;
	}, ORDER);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const origin = new URL(h.URL).origin;
	/** @type {string[]} */
	const fontRequests = [];
	// the resolver runs in troika's worker: the CONTEXT sees worker requests too
	A.ctx.on('request', (req) => {
		const url = req.url();
		if (/unicode-font-resolver|\/font-files\/|\/font-meta\/|\/codepoint-index\//.test(url)) fontRequests.push(url);
	});
	await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.username?.set?.('Zoë ✓');
		s.ping.sendPing([0, 1.2, 0]);
	});
	await h.eventually(
		async () => fontRequests.length,
		(n) => n >= 3,
		'premise: the ping label fetched its font data (index, font meta, font file)',
		20000
	);
	await A.page.waitForTimeout(2000);
	const foreign = fontRequests.filter((u) => !u.startsWith(origin + '/'));
	const own = fontRequests.filter((u) => u.startsWith(origin + '/fonts/unicode-font-resolver/'));
	console.log(`  font requests: ${fontRequests.length} (${own.length} same-origin)`);
	for (const u of fontRequests) console.log('    ' + u.replace(origin, ''));
	h.check(foreign.length === 0, `no font request leaves this origin (${foreign.length}: ${foreign.slice(0, 3).join(' ')})`);
	h.check(own.some((u) => /\/font-files\/latin\//.test(u)), 'the Latin font file came from this deployment');
	h.check(own.some((u) => /\/font-files\/symbols-2\//.test(u)), "and the VR panels' symbol font (the ✓) too");
	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).join(' | ')})`);
	await A.ctx.close();

	const reachable = await fetch('https://cdn.jsdelivr.net/gh/lojjic/unicode-font-resolver@v1.0.1/packages/data/font-meta/latin.json').then((r) => r.ok, () => false);
	for (const blocked of [true, false]) {
		const leg = blocked ? 'CDN blocked' : 'CDN open';
		if (!blocked && !reachable) {
			console.log('  the font CDN is not reachable from here: open leg not run');
			continue;
		}
		const P = await h.setupPage(browser, blocked ? 'blocked' : 'open');
		const far = [];
		P.ctx.on('request', (r) => CDN.test(r.url()) && far.push(r.url()));
		const lost = [];
		P.ctx.on('response', (r) => /\/font-files\//.test(r.url()) && r.status() >= 400 && lost.push(r.url()));
		if (blocked) await P.ctx.route(CDN, (r) => r.abort('failed'));
		await P.page.evaluate(() => window.__tp.test.v1.ping.sendPing([0, 1.2, 0]));
		await P.page.waitForTimeout(1500);
		const got = (await labels(P.page)) || [];
		console.log('  ' + leg + ': ' + JSON.stringify(got));
		h.check(got.length === ORDER.length && got.every(([, n, w]) => n > 0 && w > 0), `${leg}: every label draws (${got.filter(([, n]) => !(n > 0)).map(([t]) => t).join(' ') || 'all'})`);
		h.check(lost.length === 0, `${leg}: no font is asked where it is not (${lost.slice(0, 2).join(' ') || 'none'})`);
		if (!blocked) for (const id of ['jp-', 'kr-', 'emoji']) h.check(far.some((u) => u.includes('/font-files/' + id)), `${leg}: the ${id} letters came from the CDN`);
		h.check(h.pageErrors(P).length === 0 && h.externalErrors(P).length === 0, `${leg}: no page errors (${[...h.pageErrors(P), ...h.externalErrors(P)].join(' | ')})`);
		await P.ctx.close();
	}

	const V = await h.setupPage(browser, 'VR', { init: iwer.initScript() });
	const asked = [];
	V.ctx.on('request', (r) => CDN.test(r.url()) && asked.push(r.url()));
	await iwer.enter(V.page);
	await V.page.evaluate(() => window.__tp.test.v1.vrKeyboard.openVRKeyboard({ title: 'Name', initial: 'Hello', onCommit() {} }));
	await h.eventually(
		() =>
			V.page.evaluate(async () => {
				const scene = await new Promise((r) => window.__tp.test.v1.globalScene.subscribe(r)());
				let n = 0;
				scene.traverse((o) => typeof o.text === 'string' && o.text.startsWith('Hello') && (n = (o.textRenderInfo?.glyphBounds.length || 0) / 4));
				return n;
			}),
		(n) => n === 6,
		'VR keyboard: the typed line draws, with its cursor',
		20000
	);
	h.check(asked.length === 0, `VR keyboard: nothing asked at the font CDN (${asked.slice(0, 2).join(' ') || 'none'})`);
	await h.finish(browser);
});
