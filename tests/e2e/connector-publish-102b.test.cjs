// 102b-publish (AI tier "prepare only, the person presses", claude:9 1 Dec; canonical cloud #563) — through a real
// connector tab (the fake relay). One page; nothing is published (the Publish tab body is a stand-in mount, the
// cloud plugin's own form is covered by the cloud suite and publishDraftCore's tests).
//   1. show {publish, state: check} reads the publish check: no question, nothing opens; a read-scoped link may call it
//   2. show {publish} fills title / summary / tags and opens Publish / Export on the Publish tab; visibility and
//      licence are ignored and named; the draft carries the app's name; a read-scoped link may not fill
//   3. THE PROOF ROW: the connector cannot publish or unpublish: tools named publish / unpublish / republish are
//      unknown, show {panel: "Publish"} stays refused (deny-list), and the stand-in tab was never pressed
//   4. back closes the form and forgets the draft
// Run: APP_URL='https://theprototype.app:7104/' node tests/e2e/connector-publish-102b.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-button').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'p' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const stores = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1.exportStores;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			return { open: read(s.publishExportOpen), tab: read(s.publishExportTab), draft: read(s.publishDraft), presses: window.__publishPresses ?? 0 };
		});

	// a stand-in Publish tab: what a plugin mounts. Its button counts presses; nothing here may ever press it
	await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		window.__publishPresses = 0;
		s.publishDraft.set(null);
		s.publishSlot.set((el) => {
			const b = document.createElement('button');
			b.id = 'tp-publish-go';
			b.textContent = 'Publish';
			b.onclick = () => (window.__publishPresses = (window.__publishPresses ?? 0) + 1);
			el.append(b);
			return () => b.remove();
		});
	});

	// 1. the check reads
	const c1 = await call('show', { action: 'publish', state: 'check' });
	h.check(Array.isArray(res(c1).check?.problems) && res(c1).check?.target === 'publish' && /cannot do either/.test(res(c1).note ?? ''), '1 show publish check answers the check rows (' + short(c1) + ')');
	h.check(await stores().then((s) => s.open === false && s.draft === null), '1 the check opens nothing and fills nothing');
	const c1r = await call('show', { action: 'publish', state: 'check' }, 'read');
	h.check(Array.isArray(res(c1r).check?.problems), '1 a read-scoped link may read the check (' + short(c1r) + ')');

	// 2. the fill
	const f0 = await call('show', { action: 'publish', title: 'x' }, 'read');
	h.check(!!err(f0) && (await stores()).draft === null, '2 a read-scoped link may not fill the form (' + short(f0) + ')');
	const f1 = await call('show', { action: 'publish', title: 'Marble run', summary: 'Roll the marble to the cup.', tags: ['Physics', 'marble'], visibility: 'unlisted', license: 'CC0-1.0' });
	const s2 = await stores();
	h.check(res(f1).opened === true && short(res(f1).filled) === '["title","summary","tags"]' && short(res(f1).ignored) === '["visibility","license"]', '2 fills title / summary / tags and names what it ignored (' + short(f1) + ')');
	h.check(s2.open === true && s2.tab === 'publish', '2 the Publish / Export dialog is open on the Publish tab (' + short(s2) + ')');
	h.check(s2.draft?.title === 'Marble run' && s2.draft?.tags?.join(',') === 'physics,marble' && /Claude/.test(s2.draft?.by ?? '') && !('visibility' in (s2.draft ?? {})) && !('license' in (s2.draft ?? {})), '2 the draft is text only and carries the app name (' + short(s2.draft) + ')');
	h.check((await page.locator('#tp-publish-go').isVisible().catch(() => false)) && s2.presses === 0, '2 the stand-in tab is on screen and was never pressed');

	// 3. the proof row: nothing publishes or unpublishes
	for (const name of ['publish', 'unpublish', 'republish', 'publish_scene', 'unpublish_scene']) {
		const r = await call(name, { scene: 'abc' });
		h.check(!!err(r) && !res(r).ok, '3 tool "' + name + '" does not exist (' + short(r) + ')');
	}
	const p3 = await call('show', { action: 'panel', name: 'Publish' });
	h.check(/publish/i.test(err(p3)), '3 show panel "Publish" stays refused (deny-list) (' + short(p3) + ')');
	const u3 = await call('show', { action: 'publish', unpublish: true, publish: true });
	h.check(short(res(u3).ignored) === '["publish","unpublish"]' && (await stores()).presses === 0, '3 publish / unpublish fields are ignored, never acted on (' + short(u3) + ')');

	// 4. back
	await call('show', { action: 'back' });
	const b4 = await call('show', { action: 'back' });
	const s4 = await stores();
	h.check(s4.open === false && s4.draft === null && s4.presses === 0, '4 back closes the form and forgets the draft (' + short(b4) + ' ' + short(s4) + ')');

	await page.evaluate(() => window.__tp.test.v1.exportStores.publishSlot.set(null));
	await h.finish(browser);
});
