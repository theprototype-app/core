// mac-play-notices-3 — IN THE EDITOR, NOTICES FROM MODULES, PLUGINS AND SCENE SCRIPTS NAME THEIR SOURCE. The toast
// raised through a module's / the cloud plugin's api.toast, a scene script's error and an installed module's load
// failure (appStore apiToast / apiToastLine) is drawn in the editor's toast stack with the registered record's source
// as a line above the words ("Module · <name>", "Plugin · <name>", "Scene script · <scene>"), the kind's icon, and
// every button the caller passed, with its label, in a plain style; the Connect drawer's Toasts tab and the
// notification history name it too. One source keeps at most 3 toasts in the stack (older ones stay in the history),
// and a Script node's error is ONE live line (a repeat updates it in place). The app's own toasts are unchanged.
// Desktop 1280 x 720 (dark + light screenshots) and a 390 px portrait phone, in the editor:
//   1. a module: 3 buttons with long labels + keep; the app's own action toast beside it; each module button works
//   2. the history and (desktop) the bell's panel and the drawer's Toasts tab name the module; their buttons are plain
//   3. a module floods 50: 3 of its cards in the stack, the app's toast kept (+1 more), all 50 in the history
//   4. the cloud plugin, under setPluginInfo's name, both buttons
//   5. a scene script: a new error every frame for 2 s = ONE live card, one history entry; a second node = a second card
//   6. an installed module that throws while loading
//
//   APP_URL=https://localhost:7730/ OUT=/tmp node tests/e2e/editor-notices-api.test.cjs
const h = require('./helpers.cjs');

const OUT = process.env.OUT || 'test-results';
const VIEWS = [
	{ id: 'desktop', ctx: { viewport: { width: 1280, height: 720 } }, touch: false, shots: true },
	{
		id: 'phone-390',
		ctx: {
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			isMobile: true,
			deviceScaleFactor: 2
		},
		touch: true,
		shots: false
	}
];
const MODULE = 'Notice Test';
const SCENE = 'Castle Run';
const LABELS = ['Play again', 'Share my score with everyone in this session', 'Leaderboard'];

/** @param {any} page @param {string} name a store on the test facade */
const val = (page, name) =>
	page.evaluate((n) => {
		let v;
		window.__tp.test.v1[n].subscribe((x) => (v = x))();
		return v;
	}, name);

/** the editor's toast cards, as a user sees them @param {any} page */
const cards = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('.toasts-regular .tp-toast')]
			.filter((el) => el.getBoundingClientRect().height > 0)
			.map((el) => {
				const acts = [...el.querySelectorAll('.tp-toast-action')];
				return {
					source: el.getAttribute('data-source'),
					sourceLine: el.querySelector('.tp-toast-src')?.textContent ?? null,
					text: el.querySelector('.tp-toast-text')?.textContent ?? '',
					icon: [...(el.querySelector('svg')?.classList ?? [])].join(' '),
					acts: acts.map((b) => {
						const cs = getComputedStyle(b);
						return {
							label: b.textContent?.trim() ?? '',
							plain: b.classList.contains('tp-toast-action--plain'),
							color: cs.color,
							border: cs.borderTopWidth,
							visible: b.getBoundingClientRect().width > 0
						};
					})
				};
			})
	);
const more = (page) =>
	page.evaluate(() => document.querySelector('#toast-overflow-more')?.textContent?.trim() ?? '');
const rows = (page) => val(page, 'toastStore');
const history = (page) => val(page, 'notifications');

async function press(page, view, locator) {
	if (view.touch) await locator.tap();
	else await locator.click();
	await page.waitForTimeout(150);
}

async function clearStack(page) {
	await page.evaluate(() => {
		window.__tp.test.v1.toastStore.set([]);
		window.__tp.test.v1.notifications.set([]);
	});
	await page.waitForTimeout(250);
}

async function shots(page, view, tag) {
	if (!view.shots) return;
	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(250);
		await page.screenshot({ path: `${OUT}/editor-notices-api-${view.id}-${tag}-${theme}.png` });
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
}

/** the checks every sourced card must pass */
function proveCard(view, tag, c, kind, line, labels) {
	h.check(!!c, `${view.id}/${tag}: the card is in the editor's stack`);
	if (!c) return;
	h.check(
		c.source === kind && c.sourceLine === line,
		`${view.id}/${tag}: …with the source line from the record: ${JSON.stringify(c.sourceLine)} (want ${JSON.stringify(line)})`
	);
	h.check(
		JSON.stringify(c.acts.map((a) => a.label)) === JSON.stringify(labels),
		`${view.id}/${tag}: …every button it passed, with its label: ${JSON.stringify(c.acts.map((a) => a.label))}`
	);
	h.check(
		c.acts.every((a) => a.plain && a.visible && a.border === '1px'),
		`${view.id}/${tag}: …each drawn plain (${JSON.stringify(c.acts.map((a) => [a.plain, a.border]))})`
	);
}

/** a Script node on a box (the script-nodes idiom: script -> objectselector, or it never runs) */
const addScript = (page, id, code, uuid) =>
	page.evaluate(
		([nodeId, src, target]) => {
			const s = window.__tp.test.v1;
			s.flowNodes.update((n) => [
				...n,
				{
					id: nodeId,
					type: 'script',
					position: { x: 0, y: 0 },
					data: { type: 'script', code: src },
					class: 'w-[150px]'
				},
				{
					id: nodeId + '-sel',
					type: 'objectselector',
					position: { x: 300, y: 0 },
					data: { type: 'objectselector', selected: target },
					class: 'w-[150px]'
				}
			]);
			s.flowEdges.update((e) => [
				...e,
				{ id: 'e-' + nodeId, source: nodeId, target: nodeId + '-sel' }
			]);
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
		const A = await h.setupPage(browser, 'A-' + view.id, {
			context: view.ctx,
			storage: { theme: 'dark' }
		});
		const box = await A.page.evaluate(
			([mod, scene]) => {
				const s = window.__tp.test.v1;
				s.commandsHandler.sceneCommand('/create box');
				let g;
				s.objectsGroup.subscribe((v) => (g = v))();
				const uuid = g.children[g.children.length - 1].uuid;
				window.__ntPressed = [];
				s.moduleSDK.initModules([
					{
						id: 'notice-test',
						name: mod,
						version: '1.0.0',
						description: 'raises editor notices',
						sdk: 2, register(api) {
							window.__ntApi = api;
						}
					}
				]);
				s.levels.currentLevel.set({ name: scene });
				return uuid;
			},
			[MODULE, SCENE]
		);
		h.check(
			await A.page.evaluate(() => typeof window.__ntApi?.toast === 'function'),
			`${view.id}: premise: the module registered and holds api.toast`
		);
		h.check((await val(A.page, 'isLocked')) !== true, `${view.id}: premise: A is in the editor`);
		await clearStack(A.page);

		// ---- 1. A MODULE'S TOAST: the source line, every button with its label, plain; the app's toast beside it --------
		await A.page.evaluate(() =>
			window.__tp.test.v1.showToast('Bob wants to load a session', [
				{ label: 'Accept', action: () => {} }
			])
		);
		await A.page.evaluate(
			(labels) =>
				window.__ntApi.toast(
					'Game over. Score 42',
					labels.map((l) => ({ label: l, action: () => window.__ntPressed.push(l) })),
					{ keep: true }
				),
			LABELS
		);
		await h.eventually(
			() => cards(A.page),
			(c) => c.some((x) => x.source === 'module'),
			`${view.id}/module: the module's toast is in the stack`,
			5000
		);
		const c1 = await cards(A.page);
		const mod = c1.find((x) => x.source === 'module');
		const app = c1.find((x) => !x.source);
		proveCard(view, 'module', mod, 'module', 'Module · ' + MODULE, LABELS);
		h.check(
			!!mod && /lucide-puzzle/.test(mod.icon),
			`${view.id}/module: …with the module kind's icon (${mod?.icon})`
		);
		h.check(
			!!app &&
				app.sourceLine === null &&
				app.acts.length === 1 &&
				!app.acts[0].plain &&
				app.acts[0].border === '0px',
			`${view.id}/app: the app's own toast is unchanged (no source line, its link-style button): ${JSON.stringify(app)}`
		);
		h.check(
			!!app && !!mod && app.acts[0].color !== mod.acts[0].color,
			`${view.id}/app: …and its button ink differs from the plain one (${app?.acts[0]?.color} vs ${mod?.acts[0]?.color})`
		);
		await shots(A.page, view, 'module');
		// each module button works: press the middle one
		await press(
			A.page,
			view,
			A.page.locator('.toasts-regular .tp-toast[data-source="module"] .tp-toast-action', {
				hasText: LABELS[1]
			})
		);
		h.check(
			JSON.stringify(await A.page.evaluate(() => window.__ntPressed)) ===
				JSON.stringify([LABELS[1]]),
			`${view.id}/module: a module button runs the module's own action (${JSON.stringify(await A.page.evaluate(() => window.__ntPressed))})`
		);
		await h.eventually(
			() => cards(A.page),
			(c) => !c.some((x) => x.source === 'module'),
			`${view.id}/module: …and the card goes`,
			3000
		);

		// ---- 2. THE HISTORY AND THE DRAWER NAME IT --------------------------------------------------------------------
		const hist = await history(A.page);
		const hm = hist.find((n) => n.text === 'Game over. Score 42');
		h.check(
			hm?.source === 'Module · ' + MODULE,
			`${view.id}/history: the history entry names the module (${JSON.stringify(hm)})`
		);
		h.check(
			hist.find((n) => n.text === 'Bob wants to load a session') &&
				!('source' in hist.find((n) => n.text === 'Bob wants to load a session')),
			`${view.id}/history: …the app's entry has no source`
		);
		if (!view.touch) {
			await A.page.evaluate(
				(labels) =>
					window.__ntApi.toast(
						'Join the red team?',
						labels.map((l) => ({ label: l, action: () => window.__ntPressed.push('h:' + l) })),
						{ keep: true }
					),
				['Join', 'Later']
			);
			await press(A.page, view, A.page.locator('#notif-bell'));
			await h.eventually(
				() =>
					A.page.evaluate(() =>
						[...document.querySelectorAll('#notif-panel .notif-row')].map((r) => ({
							src: r.querySelector('.notif-src')?.textContent ?? null,
							text: r.querySelector('.notif-text')?.textContent,
							plain: [...r.querySelectorAll('.notif-act')].map((b) =>
								b.classList.contains('notif-act--plain')
							)
						}))
					),
				(list) =>
					list.some(
						(r) =>
							r.text === 'Join the red team?' &&
							r.src === 'Module · ' + MODULE &&
							r.plain.length === 2 &&
							r.plain.every(Boolean)
					) && list.some((r) => r.text === 'Bob wants to load a session' && r.src === null),
				`${view.id}/history: the bell's panel names the module above its words, its kept buttons plain; the app's row has no source`,
				4000
			);
			await shots(A.page, view, 'history');
			await press(A.page, view, A.page.locator('#notif-panel .notif-act', { hasText: 'Later' }));
			h.check(
				(await A.page.evaluate(() => window.__ntPressed)).includes('h:Later'),
				`${view.id}/history: a kept module button works from the history`
			);
			await A.page.evaluate(() => window.__tp.test.v1.notificationCenterOpen.set(false));
		}
		// the drawer: desktop only — on the 390 px phone shell the Connect drawer's Toasts list is in the DOM but has no
		// size (measured: zero-size for the app's own toast and a module's alike), so there is nothing to press there
		if (!view.touch) {
			await A.page.evaluate(() =>
				window.__ntApi.toast('Round 2 starts', [
					{ label: 'Ready', action: () => window.__ntPressed.push('d:Ready') },
					{ label: 'Not yet', action: () => {} }
				])
			);
			await A.page.evaluate(() => {
				const s = window.__tp.test.v1;
				s.connectDrawerTab.set('toasts');
				s.connectDrawerOpen.set(true);
			});
			await h.eventually(
				() =>
					A.page.evaluate(() =>
						[...document.querySelectorAll('li.cxd-toast[data-source="module"]')].map((li) => ({
							src: li.querySelector('.cxd-toast-src')?.textContent,
							btns: [...li.querySelectorAll('.cxd-live-actions button')].map(
								(b) => b.className.split(' ')[0] + ':' + b.textContent.trim()
							)
						}))
					),
				(list) =>
					list.some(
						(r) =>
							r.src === 'Module · ' + MODULE &&
							JSON.stringify(r.btns) ===
								JSON.stringify(['cxd-cancel:Ready', 'cxd-cancel:Not yet', 'cxd-reject:Dismiss'])
					),
				`${view.id}/drawer: the Toasts tab names the module; both its buttons are the plain (outlined) style, never the accent Approve`,
				4000
			);
			await shots(A.page, view, 'drawer');
			await press(
				A.page,
				view,
				A.page.locator('li.cxd-toast[data-source="module"] button', { hasText: 'Ready' })
			);
			h.check(
				(await A.page.evaluate(() => window.__ntPressed)).includes('d:Ready'),
				`${view.id}/drawer: a module button works from the drawer`
			);
			await A.page.evaluate(() => window.__tp.test.v1.connectDrawerOpen.set(false));
		}
		await clearStack(A.page);

		// ---- 3. A FLOOD OF 50: 3 per source in the stack, the app's toast kept, all 50 in the history -----------------
		await A.page.evaluate(() =>
			window.__tp.test.v1.showToast('Bob wants to load a session', [
				{ label: 'Accept', action: () => {} }
			])
		);
		await A.page.evaluate(() => {
			for (let i = 1; i <= 50; i++)
				window.__ntApi.toast('Notice ' + i, [{ label: 'OK', action: () => {} }]);
		});
		await A.page.waitForTimeout(400);
		const r3 = await rows(A.page);
		const f3 = await cards(A.page);
		h.check(
			r3.filter((r) => r?.source).length === 3 &&
				r3
					.filter((r) => r?.source)
					.map((r) => r.text)
					.join() === 'Notice 48,Notice 49,Notice 50',
			`${view.id}/flood: the stack keeps the module's newest 3 (${r3.filter((r) => r?.source).map((r) => r.text)})`
		);
		h.check(
			r3.some((r) => r?.text === 'Bob wants to load a session'),
			`${view.id}/flood: …the app's toast is kept in the stack`
		);
		h.check(
			f3.filter((c) => c.source === 'module').length === 3,
			`${view.id}/flood: 3 module cards on screen (${f3.length} cards)`
		);
		h.check(
			(await more(A.page)) === '+1 more…',
			`${view.id}/flood: the overflow line counts only the app's one toast, not 47 module ones (${JSON.stringify(await more(A.page))})`
		);
		const h3 = (await history(A.page)).filter((n) => n.source === 'Module · ' + MODULE);
		h.check(
			h3.length === 50,
			`${view.id}/flood: all 50 are in the notification history (${h3.length})`
		);
		await shots(A.page, view, 'flood');
		await clearStack(A.page);

		// ---- 4. THE CLOUD PLUGIN ------------------------------------------------------------------------------------
		await A.page.evaluate(() => {
			const api = window.__tp.test.v1.cloudPlugin.makeCloudApi();
			api.setPluginInfo({ name: 'Studio Cloud', version: '1.0' });
			api.toast('Your role changed to Viewer.', [
				{ label: 'Ask for edit access', action: () => {} },
				{ label: 'OK', action: () => {} }
			]);
		});
		await h.eventually(
			() => cards(A.page),
			(c) => c.some((x) => x.source === 'plugin'),
			`${view.id}/plugin: the plugin's toast is in the stack`,
			5000
		);
		const p4 = (await cards(A.page)).find((x) => x.source === 'plugin');
		proveCard(view, 'plugin', p4, 'plugin', 'Plugin · Studio Cloud', ['Ask for edit access', 'OK']);
		h.check(
			!!p4 && /lucide-package/.test(p4.icon),
			`${view.id}/plugin: …with the plugin kind's icon (${p4?.icon})`
		);
		await shots(A.page, view, 'plugin');
		await clearStack(A.page);

		// ---- 5. A SCENE SCRIPT: one live line per Script node ------------------------------------------------------
		await addScript(
			A.page,
			'nt-live-' + view.id,
			"throw new Error('frame ' + Math.floor(time * 1000));",
			box
		);
		await h.eventually(
			() => cards(A.page),
			(c) => c.some((x) => x.source === 'script'),
			`${view.id}/script: the script's error is in the stack`,
			8000
		);
		let most = 0;
		const texts = new Set();
		for (let i = 0; i < 10; i++) {
			await A.page.waitForTimeout(200);
			const s = (await cards(A.page)).filter((x) => x.source === 'script');
			most = Math.max(most, s.length);
			s.forEach((x) => texts.add(x.text));
		}
		const s5 = (await cards(A.page)).find((x) => x.source === 'script');
		proveCard(view, 'script', s5, 'script', 'Scene script · ' + SCENE, []);
		h.check(
			most === 1,
			`${view.id}/script: a new error every frame for 2 s is ONE card throughout (most ${most})`
		);
		h.check(
			texts.size > 1,
			`${view.id}/script: …a live one: its words follow the newest error (${texts.size} distinct readings)`
		);
		const r5 = (await rows(A.page)).filter((r) => r?.source?.kind === 'script');
		const h5 = (await history(A.page)).filter((n) => n.source === 'Scene script · ' + SCENE);
		h.check(
			r5.length === 1 && h5.length === 1,
			`${view.id}/script: one row in the stack, one entry in the history (${r5.length} / ${h5.length})`
		);
		await shots(A.page, view, 'script');
		await addScript(A.page, 'nt-two-' + view.id, "throw new Error('the other node');", box);
		await h.eventually(
			() => cards(A.page),
			(c) => c.filter((x) => x.source === 'script').length === 2,
			`${view.id}/script: a second Script node is a second line (one per node)`,
			8000
		);
		await dropScript(A.page, 'nt-live-' + view.id);
		await dropScript(A.page, 'nt-two-' + view.id);
		await A.page.waitForTimeout(300);
		await clearStack(A.page);

		// ---- 6. AN INSTALLED MODULE THAT THROWS WHILE LOADING -------------------------------------------------------
		await A.page.evaluate(() =>
			window.__tp.test.v1.userModules.activateUserModule({
				id: 'nt-bad-load',
				name: 'Bad Loader',
				entry: 'index.js',
				files: { 'index.js': new TextEncoder().encode("throw new Error('missing asset');") }
			})
		);
		await h.eventually(
			() => cards(A.page),
			(c) => c.some((x) => x.sourceLine === 'Module · Bad Loader'),
			`${view.id}/load: the load failure is in the stack under the module's name`,
			8000
		);
		await clearStack(A.page);

		// ---- the app's own plain toast, after all of it ------------------------------------------------------------
		await A.page.evaluate(() => window.__tp.test.v1.showToast('Scene saved'));
		await h.eventually(
			() => cards(A.page),
			(c) =>
				c.some(
					(x) => x.text === 'Scene saved' && x.sourceLine === null && /lucide-info/.test(x.icon)
				),
			`${view.id}/app: the app's own plain toast is as it was (info icon, no source line)`,
			3000
		);
		h.check(
			(await rows(A.page)).includes('Scene saved'),
			`${view.id}/app: …still a plain string row`
		);
		await h.closePeer(A);
	}
	await h.finish(browser);
});
