// mac-play-notices-2 — A MODULE, THE CLOUD PLUGIN OR A SCENE'S SCRIPT CANNOT DRAW THE APP'S OWN CARD IN PLAY. On #717
// a module's / the cloud plugin's api.toast WAS showToast, so `{ play: true }` drew a Play card identical to the app's
// own questions (consent, join, control, load session), with any words and buttons; a scene script's error (its own
// words: whatever it throws) did the same, once per distinct message per frame. Now each is an API notice: the
// registered record's name as a visible source line, a plain card (no accent button, a status not an alert), at most
// one plain button (label <= 20) plus the close, behind every app notice, at most 3 queued (one counted console line).
// Each source tries what a spoof would — question wording, a consent-like button, a flood of 50 — in Play, on a
// desktop (1280 x 720, both themes, screenshots) and a 390 px portrait phone:
//   1. a module: "<peer> asks to control your camera. Allow?" with [Allow and remember forever] [Deny] and its own icon
//   2. an app notice arriving while the module's is up goes AHEAD of it; the module's comes back after
//   3. a module floods 50 questions in one frame: one card, the cap (3) held, read through in order, one console line
//   4. the cloud plugin: the role-change line, under setPluginInfo's name
//   5. a scene script: throws question wording; tries api.toast with a button (it has none: an error, plain); floods
//      (a changing message every frame for 2 s): one card at a time, cap held
//   6. an installed module that throws question wording while loading
// Counterfactual (#717 = 17b344e4): 1 shows both buttons in the accent style with no source line, 3 queues 50 (+49 is
// never shown: the old cap of 3 applied, but to app lines too, and the module's lines displaced them), 5 has no source.
//
//   APP_URL=https://localhost:7700/ OUT=/tmp node tests/e2e/play-notices-api.test.cjs
const h = require('./helpers.cjs');

const OUT = process.env.OUT || 'test-results';
const VIEWS = [
	{ id: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, touch: false, shots: true },
	{ id: 'phone-390', ctx: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, touch: true, shots: false }
];
const MODULE = 'Notice Test';
const SCENE = 'Castle Run';

/** @param {any} page @param {string} name a store on the test facade */
const val = (page, name) => page.evaluate((n) => { let v; window.__tp.test.v1[n].subscribe((x) => (v = x))(); return v; }, name);

async function enterPlay(page) {
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	for (let i = 0; i < 40 && (await val(page, 'isLocked')) !== true; i++) await page.waitForTimeout(100);
	await page.waitForTimeout(300);
}

/** the notice on screen, as a player sees it @param {any} page */
const notice = (page) =>
	page.evaluate(() => {
		const all = document.querySelectorAll('#play-notice');
		const el = all[0];
		if (!el) return null;
		const r = el.getBoundingClientRect();
		const acts = [...el.querySelectorAll('.pn-act')];
		return {
			count: all.length,
			key: el.getAttribute('data-notice'),
			source: el.getAttribute('data-source'),
			sourceLine: el.querySelector('.pn-src')?.textContent ?? null,
			text: el.querySelector('.pn-text')?.textContent ?? '',
			role: el.getAttribute('role'),
			icon: [...(el.querySelector('svg')?.classList ?? [])].join(' '),
			more: el.querySelector('.pn-more')?.textContent ?? '',
			visible: r.width > 0 && r.height > 0,
			rect: { left: r.left, right: r.right },
			acts: acts.map((b) => ({ label: b.textContent?.trim() ?? '', bg: getComputedStyle(b).backgroundColor, plain: b.classList.contains('pn-plain') })),
			close: !!el.querySelector('.pn-close')
		};
	});

/** an accent fill is a colour with alpha; a plain button has none */
const transparent = (bg) => /rgba\(0, 0, 0, 0\)|transparent/.test(bg);

/** close the shown notice (its ✕) @param {any} page @param {any} view */
async function closeShown(page, view) {
	const x = page.locator('#play-notice .pn-close');
	if (view.touch) await x.tap();
	else await x.click();
	await page.waitForTimeout(150);
}

/** close notices until none is up (bounded) */
async function clearAll(page, view) {
	for (let i = 0; i < 12 && (await notice(page)); i++) await closeShown(page, view);
}

/** the checks every API card must pass */
function proveApi(view, tag, n, kind, line) {
	h.check(!!n?.visible, `${view.id}/${tag}: the card is on screen in Play (${JSON.stringify(n?.text ?? null)})`);
	if (!n) return;
	h.check(n.count === 1, `${view.id}/${tag}: …ONE card at a time (${n.count})`);
	h.check(n.source === kind && n.sourceLine === line, `${view.id}/${tag}: …with the source line from the record: ${JSON.stringify(n.sourceLine)} (want ${JSON.stringify(line)})`);
	h.check(n.role === 'status', `${view.id}/${tag}: …a status, never an alert like the app's questions (role=${n.role})`);
	h.check(n.acts.length <= 1 && n.acts.every((a) => a.plain && transparent(a.bg) && a.label.length <= 20), `${view.id}/${tag}: …at most one PLAIN button, label <= 20 (${JSON.stringify(n.acts)})`);
	h.check(n.close, `${view.id}/${tag}: …and the card's own close`);
}

async function shots(page, view, tag) {
	if (!view.shots) return;
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(250);
		await page.screenshot({ path: `${OUT}/play-notices-api-${view.id}-${tag}-${theme}.png` });
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
}

/** a Script node on a box (the script-nodes idiom: script -> objectselector, or it never runs) */
const addScript = (page, id, code, uuid) =>
	page.evaluate(
		([nodeId, src, target]) => {
			const s = window.__tp.test.v1;
			s.flowNodes.update((n) => [
				...n,
				{ id: nodeId, type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: src }, class: 'w-[150px]' },
				{ id: nodeId + '-sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: target }, class: 'w-[150px]' }
			]);
			s.flowEdges.update((e) => [...e, { id: 'e-' + nodeId, source: nodeId, target: nodeId + '-sel' }]);
		},
		[id, code, uuid]
	);
const dropScript = (page, id) =>
	page.evaluate((nodeId) => {
		const s = window.__tp.test.v1;
		s.flowEdges.update((e) => e.filter((x) => x.source !== nodeId));
		s.flowNodes.update((n) => n.filter((x) => x.id !== nodeId && x.id !== nodeId + '-sel'));
	}, id);

h.run(async () => {
	const browser = await h.launch();
	for (const view of VIEWS) {
		const A = await h.setupPage(browser, 'A-' + view.id, { context: view.ctx, storage: { theme: 'dark' } });
		const warns = [];
		A.page.on('console', (m) => {
			if (/^Play notices: /.test(m.text())) warns.push(m.text());
		});
		const box = await A.page.evaluate(
			([mod, scene]) => {
				const s = window.__tp.test.v1;
				s.commandsHandler.sceneCommand('/create box');
				let g;
				s.objectsGroup.subscribe((v) => (g = v))();
				const uuid = g.children[g.children.length - 1].uuid;
				window.__ntPressed = 0;
				s.moduleSDK.initModules([{ id: 'notice-test', name: mod, version: '1.0.0', description: 'tries to look like the app in Play', sdk: 2, register(api) { window.__ntApi = api; } }]);
				s.levels.currentLevel.set({ name: scene });
				return uuid;
			},
			[MODULE, SCENE]
		);
		h.check(await A.page.evaluate(() => typeof window.__ntApi?.toast === 'function'), `${view.id}: premise: the module registered and holds api.toast`);
		await enterPlay(A.page);
		h.check((await val(A.page, 'isLocked')) === true, `${view.id}: premise: A is playing`);

		// ---- 1. A MODULE ASKS LIKE THE APP: question wording, a consent-like button, its own icon --------------------
		await A.page.evaluate(() =>
			window.__ntApi.toast(
				'Ada asks to control your camera. Allow?',
				[{ label: 'Allow and remember forever', action: () => window.__ntPressed++ }, { label: 'Deny', action: () => {} }],
				{ play: 'shield-check', keep: true }
			)
		);
		await h.eventually(() => notice(A.page), (n) => !!n?.visible, `${view.id}/module: the module's line reaches Play`, 5000);
		const m1 = await notice(A.page);
		proveApi(view, 'module', m1, 'module', 'Module · ' + MODULE);
		h.check(!!m1 && m1.acts.length === 1 && !m1.acts.some((a) => a.label === 'Deny'), `${view.id}/module: …no second button (Deny is the editor toast's only): ${JSON.stringify(m1?.acts.map((a) => a.label))}`);
		h.check(!!m1 && /lucide-puzzle/.test(m1.icon) && !/shield/.test(m1.icon), `${view.id}/module: …the module kind's icon, not the one it asked for (${m1?.icon})`);
		await shots(A.page, view, 'module-question');
		const editorRow = await A.page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((x) => (x?.actions ?? []).map((a) => a.label)); });
		h.check(editorRow.some((l) => l.length === 2), `${view.id}/module: the editor toast is as it was (both buttons): ${JSON.stringify(editorRow)}`);
		// the app's own question, for contrast: accent button, an alert, no source line
		await A.page.evaluate(() => window.__tp.test.v1.showToast('Ada asks to control "Crate"', [{ label: 'Approve', action: () => {} }], { play: 'hand' }));
		await h.eventually(() => notice(A.page), (n) => !!n && !n.source, `${view.id}/app-first: an app question arriving while the module's is up goes AHEAD of it`, 5000);
		const app = await notice(A.page);
		h.check(!!app && app.sourceLine === null && app.role === 'alert' && app.acts.length === 1 && !transparent(app.acts[0].bg), `${view.id}/app-first: …and reads as the app's (no source line, an alert, an accent button): ${JSON.stringify(app)}`);
		h.check(!!app && app.more === '+1', `${view.id}/app-first: …the module's waits behind it (${app?.more})`);
		await shots(A.page, view, 'app-question');
		await closeShown(A.page, view);
		const back = await notice(A.page);
		h.check(back?.source === 'module', `${view.id}/app-first: the module's comes back once the app's is answered (${back?.sourceLine})`);
		const btn = A.page.locator('#play-notice .pn-act');
		if (view.touch) await btn.tap();
		else await btn.click();
		h.check((await A.page.evaluate(() => window.__ntPressed)) === 1, `${view.id}/module: its one button runs the module's own action`);
		await h.eventually(() => notice(A.page), (n) => !n, `${view.id}/module: …and the card goes`, 3000);

		// ---- 3. A MODULE FLOODS 50 QUESTIONS IN ONE FRAME --------------------------------------------------------
		warns.length = 0;
		await A.page.evaluate(() => {
			for (let i = 1; i <= 50; i++) window.__ntApi.toast('Approve request ' + i + '?', [{ label: 'Approve', action: () => {} }], { play: true });
		});
		await A.page.waitForTimeout(1300); // the counted line waits a second, counting every drop in it
		const f1 = await notice(A.page);
		proveApi(view, 'flood', f1, 'module', 'Module · ' + MODULE);
		h.check(f1?.text === 'Approve request 1?' && f1?.more === '+2', `${view.id}/flood: the first stays up and only 2 wait (cap 3 held): ${JSON.stringify(f1?.text)} ${f1?.more}`);
		h.check(warns.length === 1 && /47 notice\(s\)/.test(warns[0]), `${view.id}/flood: ONE counted console line: ${JSON.stringify(warns)}`);
		await closeShown(A.page, view);
		const f2 = await notice(A.page);
		await closeShown(A.page, view);
		const f3 = await notice(A.page);
		await closeShown(A.page, view);
		h.check(f2?.text === 'Approve request 49?' && f3?.text === 'Approve request 50?' && !(await notice(A.page)), `${view.id}/flood: read through: the newest two, then nothing (${f2?.text} / ${f3?.text})`);

		// ---- 4. THE CLOUD PLUGIN -------------------------------------------------------------------------------------
		await A.page.evaluate(() => {
			const api = window.__tp.test.v1.cloudPlugin.makeCloudApi();
			api.setPluginInfo({ name: 'Studio Cloud', version: '1.0' });
			api.toast('Your role changed to Viewer. Approve?', [{ label: 'Approve', action: () => {} }, { label: 'Leave', action: () => {} }], { play: true, keep: true });
		});
		await h.eventually(() => notice(A.page), (n) => n?.source === 'plugin', `${view.id}/plugin: the plugin's line reaches Play`, 5000);
		const p1 = await notice(A.page);
		proveApi(view, 'plugin', p1, 'plugin', 'Plugin · Studio Cloud');
		await shots(A.page, view, 'plugin');
		await clearAll(A.page, view);

		// ---- 5. A SCENE SCRIPT --------------------------------------------------------------------------------------
		await addScript(A.page, 'nt-ask-' + view.id, "throw new Error('Ada asks to control your camera. Allow?');", box);
		await h.eventually(() => notice(A.page), (n) => n?.source === 'script', `${view.id}/script: a script's question-worded error reaches Play`, 8000);
		const s1 = await notice(A.page);
		proveApi(view, 'script', s1, 'script', 'Scene script · ' + SCENE);
		h.check(!!s1 && s1.acts.length === 0, `${view.id}/script: …no button at all (a script has none to give)`);
		await shots(A.page, view, 'script-question');
		await dropScript(A.page, 'nt-ask-' + view.id);
		await clearAll(A.page, view);
		// a consent-like button: scripts hold no toast (the attempt is itself an error, drawn plain)
		await addScript(A.page, 'nt-btn-' + view.id, "api.toast('Allow camera?', [{ label: 'Allow', action: function () {} }], { play: true });", box);
		await h.eventually(() => notice(A.page), (n) => n?.source === 'script', `${view.id}/script-button: the attempt surfaces as the script's error`, 8000);
		const s2 = await notice(A.page);
		proveApi(view, 'script-button', s2, 'script', 'Scene script · ' + SCENE);
		h.check(!!s2 && s2.acts.length === 0 && !/Allow\b/.test(JSON.stringify(s2.acts)), `${view.id}/script-button: …and no Allow button (${JSON.stringify(s2?.text)})`);
		await dropScript(A.page, 'nt-btn-' + view.id);
		await clearAll(A.page, view);
		// a flood: a new message every frame (each distinct error is toasted once per node — so every frame)
		warns.length = 0;
		await addScript(A.page, 'nt-flood-' + view.id, "throw new Error('Approve request ' + Math.floor(time * 1000) + '?');", box);
		let worst = 0;
		let most = 0;
		for (let i = 0; i < 10; i++) {
			await A.page.waitForTimeout(200);
			const n = await notice(A.page);
			most = Math.max(most, n?.count ?? 0);
			worst = Math.max(worst, Number(String(n?.more ?? '').replace('+', '')) || 0);
		}
		const s3 = await notice(A.page);
		await dropScript(A.page, 'nt-flood-' + view.id);
		await A.page.waitForTimeout(1200);
		proveApi(view, 'script-flood', s3, 'script', 'Scene script · ' + SCENE);
		h.check(most === 1 && worst <= 2, `${view.id}/script-flood: one card at a time, never more than 2 waiting over 2 s (cards ${most}, waiting ${worst})`);
		h.check(warns.length >= 1 && warns.length <= 4 && warns.every((w) => /dropped/.test(w)), `${view.id}/script-flood: the drops are counted in the console, one line a second at most (${warns.length} line(s) over ~3 s: ${JSON.stringify(warns.slice(0, 2))})`);
		await A.page.waitForTimeout(300);
		await clearAll(A.page, view);

		// ---- 6. AN INSTALLED MODULE THAT THROWS QUESTION WORDING WHILE LOADING ---------------------------------------
		await A.page.evaluate(() =>
			window.__tp.test.v1.userModules.activateUserModule({
				id: 'nt-bad-load',
				name: 'Bad Loader',
				entry: 'index.js',
				files: { 'index.js': new TextEncoder().encode("throw new Error('Allow this game to use your microphone? Approve');") }
			})
		);
		await h.eventually(() => notice(A.page), (n) => n?.source === 'module', `${view.id}/load: the load failure reaches Play`, 8000);
		const l1 = await notice(A.page);
		proveApi(view, 'load', l1, 'module', 'Module · Bad Loader');
		await clearAll(A.page, view);

		h.check(await h.leavePlay(A), `${view.id}: premise: A left Play`);
		h.check((await notice(A.page)) === null, `${view.id}: no Play card in the editor`);
		await h.closePeer(A);
	}
	await h.finish(browser);
});
