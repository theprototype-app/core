// boot-diet-191 — WHAT LEFT THE BOOT IN 1.91, ON ITS REAL FIRST USE. Test page with `debugFirstUse` = 'cold' (the debug
// hooks leave these modules unloaded, src/lib/debugHooks.js COLD_191), so every row below is the module's first load.
// P  premise: the boot fetched none of them (the Reference images window + gizmo/edit/pose, uvEditor, the recorder,
//    the scripts guest's sources).
// UF a drop menu whose window chunk FAILS (after the retry): the drop menu and the window close, no image is added
//    (nothing is placed while the code is not there); the next drop loads it.
// U  the first drop menu shows "Use as reference"; choosing it adds the image and opens the window (in that order);
//    the first press on the window's Move button puts the gizmo on that image.
// R  the first recording: opening the dialog loads the recorder; Start records through RecordingDriver's two stages
//    (now in recordingStores.js) and finishes.
// S  the scripts guest: its sources load with the engine (not before the first ask); once ready the guest exists.
// uvEditor on a remote's first stroke: uv-paint (B watches A's stroke) runs the same import() path; not repeated here.
// Run: APP_URL='https://theprototype.app:6167/' npm run e2e -- first-use-191
const h = require('./helpers.cjs');

const MOD = {
	window: /\/src\/components\/menu\/UnderlayWindow\.svelte/,
	gizmo: /\/src\/lib\/underlayGizmo\.js/,
	edit: /\/src\/lib\/underlayEdit\.js/,
	pose: /\/src\/lib\/underlayPose\.js/,
	uv: /\/src\/lib\/uvEditor\.js/,
	recorder: /\/src\/lib\/recording\/recorder\.js/,
	guest: /\/src\/lib\/sandbox\/guest(Sources|Rig|Math)\.js/
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	/** @type {{key: string, at: number}[]} */
	const log = [];
	let step = 0;
	const A = await h.setupPage(browser, 'A', {
		storage: { debugFirstUse: 'cold', debugLazyPanels: 'cold', debugPanelPrefetch: 'off' },
		context: { viewport: { width: 1280, height: 800 } },
		init: () => {
			delete (/** @type {any} */ (window).VideoEncoder);
			delete (/** @type {any} */ (window).VideoFrame);
		}
	});
	const page = A.page;
	page.on('request', (r) => {
		const p = new URL(r.url()).pathname;
		for (const k of Object.keys(MOD)) if (MOD[k].test(p)) log.push({ key: k, at: step });
	});
	const seen = (k) => log.filter((x) => x.key === k).length;
	const firstAt = (k) => log.find((x) => x.key === k)?.at ?? -1;
	await page.waitForTimeout(1500);

	// ---- P ----------------------------------------------------------------------------------------------------
	const loadedAtBoot = await page.evaluate(() =>
		performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname).filter((p) => /UnderlayWindow\.svelte|underlay(Gizmo|Edit|Pose)\.js|uvEditor\.js|recording\/recorder\.js|sandbox\/guest(Sources|Rig|Math)\.js/.test(p))
	);
	h.check(loadedAtBoot.length === 0, `P the boot fetched none of the 1.91 first-use modules (${JSON.stringify(loadedAtBoot)})`);

	const drop = () =>
		page.evaluate(async () => {
			const c = document.createElement('canvas');
			c.width = 64;
			c.height = 32;
			c.getContext('2d').fillRect(0, 0, 64, 32);
			const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
			window.__tp.test.v1.underlays.underlayDropMenu.set({ x: 420, y: 300, files: [new File([blob], 'plan.png', { type: 'image/png' })] });
		});
	const ul = () =>
		page.evaluate(() => {
			const u = window.__tp.test.v1.underlays;
			let open, menu;
			u.underlayWindowOpen.subscribe((v) => (open = v))();
			u.underlayDropMenu.subscribe((v) => (menu = v))();
			return { open, menu: !!menu, mine: u.underlaysDebug().mine.length };
		});

	// ---- UF a failed window chunk -----------------------------------------------------------------------------
	const cdp = await page.context().newCDPSession(page);
	let failing = true;
	let failed = 0;
	cdp.on('Fetch.requestPaused', (ev) => {
		if (failing && MOD.window.test(new URL(ev.request.url).pathname)) {
			failed++;
			return void cdp.send('Fetch.failRequest', { requestId: ev.requestId, errorReason: 'Failed' }).catch(() => {});
		}
		cdp.send('Fetch.continueRequest', { requestId: ev.requestId }).catch(() => {});
	});
	await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*UnderlayWindow*' }] });
	step = 1;
	await drop();
	await h.eventually(ul, (s) => !s.menu && !s.open, 'UF the failed load closes the drop menu', 15000);
	const uf = await ul();
	h.check(failed > 0, `UF premise: the drop fetched the window chunk (${failed} requests, failed)`);
	h.check(!!uf && !uf.menu && !uf.open && uf.mine === 0, `UF the chunk failed: drop menu closed, window closed, no image added (${JSON.stringify(uf)})`);
	h.check((await page.locator('[role="menuitem"]', { hasText: 'Use as reference' }).count()) === 0, 'UF ...and no "Use as reference" item is on screen');
	failing = false;
	await cdp.send('Fetch.disable').catch(() => {});

	// ---- U the first drop menu, the window, the first gizmo press ---------------------------------------------
	step = 2;
	await drop();
	const item = page.locator('[role="menuitem"]', { hasText: 'Use as reference — on the ground' }).first();
	await item.waitFor({ state: 'visible', timeout: 15000 });
	h.check(true, 'U1 the next drop loads the window: "Use as reference — on the ground" is offered');
	step = 3;
	await item.click();
	await h.eventually(ul, (s) => s.mine === 1 && s.open, 'U2 choosing it adds the image, then the window opens', 15000);
	const added = await ul();
	h.check(!!added && added.mine === 1 && added.open, `U2 the image is added and the Reference images window opens (${JSON.stringify(added)})`);
	await page.waitForSelector('#underlay-window [data-ul="gizmo-translate"]', { timeout: 10000 });
	// 1.92 (084fc9822, reference trace): ai/referenceTools imports underlayPose statically, and the debug hooks' aiTools
	// row (not cold: assistant and other rows reach ai/tools too) loads it before this page logs: pose -1 = that preload.
	// The real boot never loads ai/tools (the boot-size gate's initial chunks), so the person's first use is unchanged.
	h.check((firstAt('pose') >= 2 || firstAt('pose') === -1) && firstAt('gizmo') >= 2, `U2 order: the gizmo code was fetched by the drop, not at boot; pose by the drop or by the debug hooks' AI tools row (gizmo at step ${firstAt('gizmo')}, pose ${firstAt('pose')})`);
	step = 4;
	await page.click('#underlay-window [data-ul="gizmo-translate"]');
	const gzRead = () => page.evaluate(() => import('/src/lib/underlayGizmo.js').then((m) => m.underlayGizmoDebug()));
	await h.eventually(
		gzRead,
		(g) => !!g?.attached,
		'U3 the first Move press puts the gizmo on the image',
		10000
	);
	const gz = await gzRead();
	h.check(!!gz?.attached && gz.mode === 'translate', `U3 the first Move press puts the gizmo on the image, in Move (${JSON.stringify(gz && { attached: gz.attached, mode: gz.mode })})`);
	await page.click('#underlay-window [data-ul="gizmo-translate"]');
	await page.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(false));

	// ---- R the first recording --------------------------------------------------------------------------------
	h.check(seen('recorder') === 0, `R premise: nothing fetched the recorder yet (${seen('recorder')})`);
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(800);
	step = 5;
	await page.evaluate(() => window.__tp.test.v1.recordingStores.recordingOpen.set(true));
	await page.waitForSelector('#recording-dialog', { timeout: 15000 });
	h.check(firstAt('recorder') === 5, `R1 opening the dialog loaded the recorder (first fetched at step ${firstAt('recorder')})`);
	await page.click('#recording-mode-turntable');
	await page.fill('#recording-duration', '1');
	await page.locator('#recording-duration').dispatchEvent('change');
	await page.waitForTimeout(300);
	await page.click('#recording-start');
	const rec = () => page.evaluate(() => { let s; window.__tp.test.v1.recordingStores.recordingState.subscribe((v) => (s = v))(); return s; });
	await h.eventually(rec, (s) => s.status === 'recording' || s.status === 'done', 'R2 the first take starts recording', 20000);
	const seenRec = await rec();
	h.check(!!seenRec && (seenRec.status === 'recording' || seenRec.status === 'done'), `R2 the first take records through the driver's stages (${seenRec?.status})`);
	await h.eventually(rec, (s) => s.status === 'done' || s.status === 'error', 'R3 the first take finishes', 30000);
	const done = await rec();
	h.check(done?.status === 'done' && (done.frames ?? 0) > 0, `R3 ...and finishes with frames (${done?.status} ${done?.frames} ${done?.error || ''})`);
	await page.evaluate(() => window.__tp.test.v1.recordingStores.recordingOpen.set(false));

	// ---- S the scripts guest ------------------------------------------------------------------------------------
	h.check(seen('guest') === 0, `S premise: nothing fetched the guest sources yet (${seen('guest')})`);
	step = 6;
	const first = await page.evaluate(() => window.__tp.test.v1.scriptBones.scriptSandboxReady());
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.scriptBones.scriptSandboxReady()), (r) => r === true, 'S1 the guest is ready once the engine loaded', 30000);
	const ready = await page.evaluate(() => window.__tp.test.v1.scriptBones.scriptSandboxReady());
	h.check(first === false && ready === true, `S1 the first ask starts the load (ready ${first}), the guest follows (${ready})`);
	h.check(firstAt('guest') === 6, `S2 the guest sources loaded with the engine, on that first ask (step ${firstAt('guest')})`);
	h.check(await page.evaluate(() => !!window.__tp.test.v1.scriptBones.scriptGuestForTest()), 'S3 ...and the scripts guest exists');
	h.check(seen('uv') === 0, `uvEditor stayed unloaded throughout (no UV paint here) (${seen('uv')})`);

	await h.finish(browser);
});
