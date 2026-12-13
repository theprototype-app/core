// 102b-publish (AI tier "prepare only, the person presses", claude:9 1 Dec; canonical cloud #563) — through a real
// connector tab (the fake relay). One page; nothing is published (the Publish tab body is a stand-in mount, the
// cloud plugin's own form is covered by the cloud suite and publishDraftCore's tests).
//   1. show {publish, state: check} reads the publish check: no question, nothing opens; a read-scoped link may call it
//   2. show {publish} fills title / summary / tags and opens Publish / Export on the Publish tab; visibility and
//      licence are ignored and named; the draft carries the app's name; a read-scoped link may not fill
//   3. THE PROOF ROW: the connector cannot publish or unpublish: tools named publish / unpublish / republish are
//      unknown, show {panel: "Publish"} only opens the prepared form (2.0: prepare-only), and the stand-in tab was never pressed
//   4. back closes the form and forgets the draft
//   102b-publish-2 (claude:9): 2 also proves FIRST USE ASKS (the panel kind's Always / This time / No; nothing opens
//   before the answer); 5 NO ACCIDENTAL PRESS: after the app's open / fill the Publish button does not hold the focus,
//   a real click within 1.5 s does not land, Enter in a field does not submit, and after the hold a click does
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
	await page.locator('#connect-claude-switch').click();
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
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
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

	// a stand-in Publish tab: what a plugin mounts (a title field and a Publish button in a form, the worst case: the
	// button grabs the focus on mount). Every submit counts as a press; nothing the app does may ever press it
	await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		window.__publishPresses = 0;
		s.publishDraft.set(null);
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
		window.__tp.test.v1.showGrants.setAlways('panel', false, 'Claude');
		s.publishSlot.set((el) => {
			const f = document.createElement('form');
			const t = document.createElement('input');
			t.id = 'tp-publish-title';
			const b = document.createElement('button');
			b.id = 'tp-publish-go';
			b.type = 'submit';
			b.textContent = 'Publish';
			f.onsubmit = (e) => {
				e.preventDefault();
				window.__publishPresses = (window.__publishPresses ?? 0) + 1;
			};
			f.append(t, b);
			el.append(f);
			setTimeout(() => b.focus(), 0);
			return () => f.remove();
		});
	});
	const focusAndHold = () =>
		page.evaluate(() => {
			let hold = 0;
			window.__tp.test.v1.exportStores.publishPressHold.subscribe((x) => (hold = x))();
			return { active: document.activeElement?.id ?? '', left: hold - Date.now(), presses: window.__publishPresses ?? 0 };
		});

	// 1. the check reads
	const c1 = await call('show', { action: 'publish', publish: { state: 'check' } });
	h.check(Array.isArray(res(c1).check?.problems) && res(c1).check?.target === 'publish' && /cannot do either/.test(res(c1).note ?? ''), '1 show publish check answers the check rows (' + short(c1) + ')');
	h.check(await stores().then((s) => s.open === false && s.draft === null), '1 the check opens nothing and fills nothing');
	const c1r = await call('show', { action: 'publish', publish: { state: 'check' } }, 'read');
	h.check(Array.isArray(res(c1r).check?.problems), '1 a read-scoped link may read the check (' + short(c1r) + ')');

	// 2. the fill
	const f0 = await call('show', { action: 'publish', publish: { title: 'x' } }, 'read');
	h.check(!!err(f0) && (await stores()).draft === null, '2 a read-scoped link may not fill the form (' + short(f0) + ')');
	const fill1 = { action: 'publish', publish: { title: 'Marble run', summary: 'Roll the marble to the cup.', tags: ['Physics', 'marble'], visibility: 'unlisted', license: 'CC0-1.0' } };
	const ask1 = await call('show', fill1);
	const s1a = await stores();
	h.check(res(ask1).needsConfirm === true && ['Always', 'This time', 'No'].every((c) => (res(ask1).choices ?? []).includes(c)) && /open and close your panels/.test(res(ask1).summary ?? ''), '2 FIRST USE ASKS: the fill rides the panel kind\'s Always / This time / No (' + short(ask1) + ')');
	h.check(s1a.open === false && s1a.draft === null, '2 nothing opens and nothing is filled before the person answers (' + short(s1a) + ')');
	h.check((await answerAsk('This time')) !== 'none', '2 the person answers This time');
	const f1 = await call('show', { ...fill1, confirmId: res(ask1).confirmId, wait: 10 });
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
	const p3 = await call('show', { action: 'panel', panel: { name: 'Publish' } });
	// 2.0 EDIT-07: Publish / Export is a prepare-only window by its panel name: the same prepared form, nothing pressed
	h.check(!err(p3) && res(p3).prepareOnly === true && (await stores()).presses === 0, '3 show panel "Publish" is prepare-only: the form is the person\'s, nothing was pressed (' + short(p3) + ')');
	const u3 = await call('show', { action: 'publish', publish: { unpublish: true, publish: true } });
	h.check(short(res(u3).ignored) === '["publish","unpublish"]' && (await stores()).presses === 0, '3 publish / unpublish fields are ignored, never acted on (' + short(u3) + ')');

	// 4. back
	await call('show', { action: 'back' });
	const b4 = await call('show', { action: 'back' });
	const s4 = await stores();
	h.check(s4.open === false && s4.draft === null && s4.presses === 0, '4 back closes the form and forgets the draft (' + short(b4) + ' ' + short(s4) + ')');

	// 5. no accidental press (core's guard around the plugin's tab; the cloud plugin also disables its own button)
	console.log('\n=== 5. no accidental press ===');
	// The relay round trip can take longer than the 1.5 s hold under headless load (9 s seen), so the rows read the
	// hold the fill set (draft.at + 1500, the link the unit rows also pin) and then re-arm the same store for the
	// press rows: what is proven is the guard a fresh fill arms, not the relay's speed
	await call('show', { action: 'publish', publish: { title: 'Hold test' } });
	await page.locator('#tp-publish-go').waitFor({ state: 'visible', timeout: 10000 });
	await page.waitForTimeout(50);
	const f5 = await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		let hold = 0, draft = null;
		s.publishPressHold.subscribe((x) => (hold = x))();
		s.publishDraft.subscribe((x) => (draft = x))();
		return { holdMs: hold - (draft?.at ?? 0), active: document.activeElement?.id ?? '' };
	});
	h.check(f5.holdMs === 1500 && f5.active !== 'tp-publish-go', '5 the fill arms a 1.5 s hold and the Publish button does not hold the focus, though it grabbed it on mount (' + short(f5) + ')');
	// (a real click takes ~3 s on a loaded headless page: the press rows re-arm a longer hold than the 1.5 s one)
	const rearm = () =>
		page.evaluate(() => {
			window.__tp.test.v1.exportStores.publishPressHold.set(Date.now() + 8000);
			document.getElementById('tp-publish-go')?.focus();
		});
	await rearm();
	const fo5 = await focusAndHold();
	h.check(fo5.left > 0 && fo5.active !== 'tp-publish-go', '5 during the hold a button that takes the focus loses it (' + short(fo5) + ')');
	await rearm();
	const b5 = await focusAndHold();
	await page.locator('#tp-publish-go').click({ timeout: 15000, force: true }).catch(() => {});
	const c5 = await focusAndHold();
	h.check(c5.left > 0 && c5.presses === b5.presses, '5 a real click within the hold does not land on Publish (' + short(c5) + ')');
	await page.waitForTimeout(Math.max(0, c5.left) + 200);
	await page.locator('#tp-publish-title').click({ timeout: 15000 });
	await page.keyboard.press('Enter');
	const e5 = await focusAndHold();
	h.check(e5.left <= 0 && e5.presses === c5.presses && e5.active === 'tp-publish-title', '5 Enter in a field of an app-filled form does not submit, after the hold too (' + short(e5) + ')');
	await page.locator('#tp-publish-go').click({ timeout: 15000 });
	const p5 = await focusAndHold();
	h.check(p5.presses === e5.presses + 1, '5 after the hold the person\'s own click lands (positive control) (' + short(p5) + ')');
	await call('show', { action: 'back' });

	await page.evaluate(() => window.__tp.test.v1.exportStores.publishSlot.set(null));
	await h.finish(browser);
});
