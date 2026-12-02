// 33 G1: A PHONE STARTS LIGHTER. The report: "Stars room is too heavy for mobile users, it
// lags". The quality governor never acted on a phone: it judged by the desktop budgets, where a
// 100-call game is LIGHT, and a light scene is never governed — so a phone drew every scene at
// its full pixel ratio through shadows, the authored AO, bloom and SMAA (32 passes a frame on
// the Stars Room, measured with scripts/perf-games.cjs --phone).
//
// A phone-profile page (412x915 @2.625, isMobile + hasTouch = a coarse pointer, no hover)
// against a desktop page: the phone boots at PHONE_START_LEVEL (shadows off, 72 % resolution,
// AO off), its drawing buffer shrinks with it, and slow frames on a LIGHT scene still step it
// further — which the desktop correctly refuses. Then the real Stars Room on the phone.
//
// 1.89.1 (owner report, 1 Dec 2026): THE START IS READ WHERE IT HAPPENS. The start rows used to
// read the governor 1.5 s after two pages had booted and assumed the start level still stood.
// It need not: "no floor" is the design (a phone that holds its frames walks back up after its
// hold, 4 -> 3 measured about 9 s in) and a host that misses frames steps the phone further
// (4 -> 5 on the release run), both before the read. So the governor's states are recorded
// from the first one a page can read (options.init), the start rows judge the FIRST of them,
// and the two rows about "now" compare with what is in force now.
// And the owner's phone (UA 'Android 10; K', 691x634 @3.25): its problem report said profile
// 'vr', tier red at a steady 60 frames per second.
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const SCENES = process.env.SHELL_SCENES_DIR || [path.resolve(__dirname, '../../../scenes/games')].find((p) => fs.existsSync(p));

// every state the governor publishes, with the overrides it set just before (publish() sets them first), from the
// first one this page can read: the test hook appears with the app, the store hands over its current value
const recorder = () => {
	/** @type {any} */ (window).__qlog = [];
	const iv = setInterval(() => {
		const q = /** @type {any} */ (window).__tp?.test?.v1?.qualityGovernor;
		if (!q?.qualityState) return;
		clearInterval(iv);
		/** @type {any} */
		let ov = null;
		q.qualityOverrides.subscribe((/** @type {any} */ v) => (ov = v));
		q.qualityState.subscribe((/** @type {any} */ s) => /** @type {any} */ (window).__qlog.push({ t: Math.round(performance.now()), level: s.level, reason: s.reason, overrides: ov ? { ...ov } : null }));
	}, 20);
};
const OWNER_PHONE = {
	viewport: { width: 691, height: 634 },
	deviceScaleFactor: 3.25,
	isMobile: true,
	hasTouch: true,
	userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const P = await h.setupPage(browser, 'phone', { context: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true }, init: recorder });
	const D = await h.setupPage(browser, 'desk', { context: { viewport: { width: 1280, height: 720 } } });

	const read = (page) =>
		page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
			const r = get(s.globalRenderer);
			return {
				phone: s.qualityGovernor.phoneQuality(),
				state: get(s.qualityGovernor.qualityState),
				overrides: get(s.qualityGovernor.qualityOverrides),
				dpr: window.devicePixelRatio,
				pixelRatio: r.getPixelRatio(),
				shadowMap: r.shadowMap.enabled,
				coarse: matchMedia('(pointer: coarse)').matches
			};
		});
	// the drawing buffer follows a step on the next frame: wait for the two to agree, the row below judges it
	const settled = (/** @type {any} */ page) =>
		page
			.waitForFunction(() => {
				const s = /** @type {any} */ (window).__tp?.test.v1;
				const get = (/** @type {any} */ store) => { let v; store.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
				return Math.abs(get(s.globalRenderer).getPixelRatio() - window.devicePixelRatio * get(s.qualityGovernor.qualityOverrides).dprScale) < 0.02;
			}, null, { timeout: 8000 })
			.catch(() => null);
	const qlog = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__qlog);
	await settled(P.page);
	const p0 = await read(P.page);
	const d0 = await read(D.page);
	const pLog = await qlog(P.page);
	const pStart = pLog[0] ?? { level: null, reason: '', overrides: {} };
	console.log(`  phone governor states: ${JSON.stringify(pLog.map((/** @type {any} */ e) => [e.t, e.level, e.reason, e.overrides?.dprScale]))}`);
	h.check(p0.coarse && p0.dpr > 2.5, `premise: the phone page has a coarse pointer at dpr ${p0.dpr}`);
	h.check(p0.phone === true && d0.phone === false, `the phone is judged a phone, the desktop is not (${p0.phone}/${d0.phone})`);
	h.check(pStart.level === 4 && /phone/.test(pStart.reason), `the phone boots at the phone start level: the first state it publishes (${pStart.level}, "${pStart.reason}")`);
	h.check(pStart.overrides.shadowsOff && pStart.overrides.aoOff && pStart.overrides.dprScale === 0.72 && !pStart.overrides.postOff, `phone start = shadows off, AO off, 72 % resolution, the look kept (${JSON.stringify(pStart.overrides)})`);
	h.check(p0.overrides.dprScale < 1 && Math.abs(p0.pixelRatio - p0.dpr * p0.overrides.dprScale) < 0.02, `the phone draws at the governed share of its pixel ratio (${p0.pixelRatio.toFixed(2)} of ${p0.dpr} = ${Math.round(p0.overrides.dprScale * 100)} %, level ${p0.state.level})`);
	h.check(d0.state.level === 0 && d0.pixelRatio === d0.dpr, `the desktop boots at full quality (${d0.state.level}, dpr ${d0.pixelRatio})`);

	// ---- slow frames on a LIGHT scene: the phone steps further, the desktop never does
	const slowLight = (page) =>
		page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.sceneBudget.stopSceneMetrics();
			s.sceneBudget.sceneMetrics.set({ at: Date.now(), profile: 'desktop', objects: 30, meshes: 30, triangles: 6000, calls: 100 });
			const q = s.qualityGovernor.governorForTest;
			const get = (/** @type {any} */ store) => { let v; store.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
			const before = get(s.qualityGovernor.qualityState);
			let t = 1e7;
			// the level in force is the level we have: let its hold pass, then 3 s of 50 ms frames
			for (let i = 0; i < 80; i++) q.frame(50, (t += 50));
			const out = s.qualityGovernor.decideNow(t);
			return { before: before.level, max: before.max, moved: out.moved, level: out.level };
		});
	const ps = await slowLight(P.page);
	h.check(ps.before < ps.max && ps.moved === 'up' && ps.level === ps.before + 1, `a phone missing frames on a light scene steps further, one step up from where it stands (${JSON.stringify(ps)})`);
	const ds = await slowLight(D.page);
	h.check(ds.moved !== 'up' && ds.level === 0, `the desktop never governs a light scene (${JSON.stringify(ds)})`);
	await D.ctx.close();

	// ---- 1.89.1: the owner's phone. It starts as a phone, and its problem report judges it as one
	const O = await h.setupPage(browser, 'owner', { context: OWNER_PHONE, init: recorder });
	await O.page.waitForFunction(() => /** @type {any} */ (window).__tp?.test.v1.sceneBudget.frameStats().n >= 120, null, { timeout: 30000 }).catch(() => null);
	const o0 = await read(O.page);
	const oStart = (await qlog(O.page))[0] ?? { level: null, reason: '', overrides: {} };
	const report = await O.page.evaluate(() => {
		const b = /** @type {any} */ (window).__tp.test.v1.sceneBudget;
		const r = b.budgetSummary();
		return { profile: r.profile, tier: r.tier, display: r.display ?? null, frame: r.budgets.find((/** @type {any} */ x) => x.key === 'frameP95') ?? null, red: r.budgets.filter((/** @type {any} */ x) => x.tier === 'red').map((/** @type {any} */ x) => x.key), frames: b.frameStats() };
	});
	h.check(o0.phone === true && o0.coarse && o0.dpr === 3.25, `the owner's phone (691x634 @3.25, Android 10; K) is judged a phone (${o0.phone}, dpr ${o0.dpr})`);
	h.check(oStart.level === 4 && /phone/.test(oStart.reason) && oStart.overrides.dprScale === 0.72, `it starts at the phone start level (${oStart.level}, "${oStart.reason}", ${oStart.overrides.dprScale})`);
	h.check(report.profile === 'phone', `its problem report judges the scene by phone limits (profile ${report.profile})`);
	// the report's red was the frame row: a steady 60 held to a headset's limit. Judged only when this host holds 60
	// (a page that misses frames here may honestly be red; the unit suite sceneBudgetPhone covers that side)
	const p95 = report.frames?.p95;
	if (p95 != null && p95 <= 17.5) h.check(report.tier !== 'red' && !report.red.includes('frameP95'), `at the display's 60 frames per second the report is not red (tier ${report.tier}, p95 ${p95.toFixed(1)} ms, red rows [${report.red}], display "${report.display}")`);
	else h.sectionNotRun("the report's tier at a steady 60", 'a slot that holds 60 frames per second (a GPU slot); the judging itself: unit sceneBudgetPhone', `this host missed frames, p95 ${p95}`);
	await O.ctx.close();

	// ---- the real Stars Room on the phone: AO is gone from the stack, shadows off
	const file = SCENES && path.join(SCENES, 'stars-room', 'scene.tpscene');
	if (file && fs.existsSync(file)) {
		await P.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.qualityGovernor.governorForTest.setLevel(4);
		});
		await P.page.evaluate(async (arr) => {
			const s = window.__tp?.test.v1;
			s.templatesModalOpen.set(false);
			const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
			await s.sessions.applySession(payload, { backup: false });
		}, Array.from(fs.readFileSync(file)));
		await P.page.waitForTimeout(3000);
		const stars = await P.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			const get = (store) => { let v; store.subscribe((x) => (v = x))(); return v; };
			const r = get(s.globalRenderer);
			const post = window.__postDebug ? window.__postDebug() : null;
			return { kinds: post?.kinds ?? null, shadowMap: r.shadowMap.enabled, level: get(s.qualityGovernor.qualityState).level };
		});
		h.check(stars.level >= 4 && stars.shadowMap === false, `Stars Room on the phone: level ${stars.level}, shadows off (${stars.shadowMap})`);
		h.check(Array.isArray(stars.kinds) && !stars.kinds.includes('ao'), `Stars Room on the phone: the authored AO is off, the rest of the look stays (${JSON.stringify(stars.kinds)})`);
	} else console.log('SKIP the Stars Room section: no scene at ' + SCENES);
	await h.finish(browser);
});
