// 106 S1 — SHADOW QUALITY IS SCENE DATA: it syncs like the rest of the scene look, saves, survives a reload,
// and an old scene / an old release read it as Basic.
//   1. two peers: A sets Far / Soft / Off / Basic, B follows each (stored level, drawn level, what is drawn)
//   2. Far draws the rig sun's two cascades; Soft the wide kernel; Basic after both is today's Basic again
//      (radius 1, the same map size and shadow class as before anything was asked)
//   3. a save carries the level (only when it is not Basic), a reload of the joiner rejoins at the same level
//   4. an old scene (a payload with no level) loads as Basic on both peers
//   5. view-off: a scene that never asks loads no Soft / Far code and runs no contact pass
//   7. the Softness slider under Soft / Far reads and writes the light's own value: sent, saved, undone, on Basic
//   6. (OLD_APP_URL = the PREVIOUS release, served by the compat pass, desk.compat) a file saved here at Far opens
//      there with no error, the same sky and the same level: the additive-save promise (claude:9 S3 on #814)
//
//   APP_URL=https://theprototype.app:7201/ e2e-slot --dev $PWD 7201 -- node tests/e2e/shadow-sync-106.test.cjs
const h = require('./helpers.cjs');

const OLD_URL = process.env.OLD_APP_URL || '';

/** what a page holds and draws for the shadow level */
const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const env = read(s.environment.environment);
		const scene = read(s.globalScene);
		const r = read(s.globalRenderer);
		const sun = scene.getObjectByName('env-rig-sun');
		const sh = sun?.shadow;
		return {
			stored: env.shadowLevel ?? null,
			drawn: s.environment.drawnSceneShadowLevel(),
			loaded: s.environment.shadowLevelsLoadedForTest(),
			contact: read(s.lightParams.contactShadowsWanted),
			mapOn: r.shadowMap.enabled,
			sun: sun
				? {
						cascaded: !!sun.isSunLight,
						// by flag, not constructor.name: a production build shortens class names
						cls: sh?.isSunLightShadow ? 'SunLightShadow' : sh ? 'other' : undefined,
						radius: sh?.radius,
						map: [sh?.mapSize?.x, sh?.mapSize?.y],
						far: sh?.camera?.far
					}
				: null,
			preset: env.preset
		};
	});
const setLevel = (page, level) =>
	page.evaluate((l) => window.__tp.test.v1.environment.setSceneShadowLevel(l), level);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');

	// 5 (first, while nothing has asked): view-off = zero change
	const fresh = await state(A.page);
	h.check(
		fresh.stored === null && fresh.drawn === 'basic',
		`5. a fresh scene is Basic (stored ${fresh.stored}, drawn ${fresh.drawn})`
	);
	h.check(
		fresh.loaded === false,
		'5. the Soft / Far chunk is not loaded by a scene that never asks'
	);
	h.check(fresh.contact === false, '5. no contact pass');
	const basicSun = fresh.sun;
	h.check(
		!!basicSun && basicSun.radius === 1 && !basicSun.cascaded,
		`5. today's rig sun: ${JSON.stringify(basicSun)}`
	);

	await h.connect(B, A);

	// 1 + 2: Far
	await setLevel(A.page, 'far');
	await h.eventually(
		() => state(B.page),
		(s) => s.stored === 'far' && s.drawn === 'far' && s.sun?.cascaded,
		'1. B follows Far (stored, drawn, the sun cascaded)',
		15000
	);
	// A loads the same lazy chunk as B: wait for its own sun too (a single read raced it in chain 5)
	let farA = await state(A.page);
	const tA = Date.now();
	while (!(farA.sun?.cascaded && farA.sun.cls === 'SunLightShadow') && Date.now() - tA < 15000) {
		await new Promise((r) => setTimeout(r, 500));
		farA = await state(A.page);
	}
	h.check(
		farA.sun?.cascaded && farA.sun.cls === 'SunLightShadow',
		`2. Far: the rig sun draws SunLightShadow cascades (${JSON.stringify(farA.sun)}, after ${Date.now() - tA} ms)`
	);
	h.check(farA.contact === false, '2. Far: no contact pass (no tier draws it in this release, Q6)');
	// the pass itself still works where a tier turns it on (forced here: the suites' switch)
	await A.page.evaluate(() => window.__tp.test.v1.shadowLevels.contactForTest(true));
	await h.eventually(
		() => state(A.page),
		(s) => s.contact === true,
		'2. Far with the contact switch on: the pass is in the post stack',
		10000
	);
	await A.page.evaluate(() => window.__tp.test.v1.shadowLevels.contactForTest(null));
	await h.eventually(
		() => state(A.page),
		(s) => s.contact === false,
		'2. the switch back to the tier table: no pass',
		10000
	);

	// 3: the save carries it; a reload rejoins at the same level
	const payload = await B.page.evaluate(() =>
		window.__tp.test.v1.sessions.buildSessionPayload('shadow-sync-106')
	);
	h.check(
		payload?.environment?.shadowLevel === 'far',
		`3. a save carries shadowLevel far (${JSON.stringify(payload?.environment?.shadowLevel)})`
	);
	await h.freshReload(B);
	await h.eventually(
		() => state(B.page),
		(s) => s.stored === 'far' && s.drawn === 'far',
		'3. B reloaded and rejoined at Far',
		60000
	);

	// Soft
	await setLevel(A.page, 'soft');
	await h.eventually(
		() => state(B.page),
		(s) => s.stored === 'soft' && s.sun && !s.sun.cascaded && s.sun.radius === 3,
		'1. B follows Soft (radius 3, no cascades)',
		15000
	);

	// Off
	await setLevel(A.page, 'off');
	await h.eventually(
		() => state(B.page),
		(s) => s.stored === 'off' && s.mapOn === false,
		'1. B follows Off (shadow map off)',
		15000
	);

	// Basic again: today's Basic, byte for byte where it is measurable
	await setLevel(A.page, 'basic');
	for (const [P, name] of [
		[A, 'A'],
		[B, 'B']
	]) {
		await h.eventually(
			() => state(P.page),
			(s) => s.stored === null && s.drawn === 'basic' && s.mapOn === true && s.contact === false,
			`1. ${name} back to Basic (nothing stored, map on, no contact)`,
			15000
		);
		const s = await state(P.page);
		h.check(
			s.sun &&
				!s.sun.cascaded &&
				s.sun.cls === basicSun.cls &&
				s.sun.radius === 1 &&
				s.sun.map[0] === basicSun.map[0] &&
				s.sun.map[1] === basicSun.map[1],
			`2. ${name}: Basic after Far / Soft is today's Basic (${JSON.stringify(s.sun)} vs ${JSON.stringify(basicSun)})`
		);
	}

	// 4: an old scene (no level in the file) loads as Basic
	await setLevel(A.page, 'far');
	await h.eventually(
		() => state(B.page),
		(s) => s.stored === 'far',
		'4. (setup) both at Far',
		15000
	);
	const old = JSON.parse(JSON.stringify(payload));
	if (old.environment) delete old.environment.shadowLevel;
	await A.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), old);
	for (const [P, name] of [
		[A, 'A'],
		[B, 'B']
	])
		await h.eventually(
			() => state(P.page),
			(s) => s.stored === null && s.drawn === 'basic',
			`4. an old scene loads as Basic on ${name}`,
			20000
		);

	// 7: the Softness slider under Soft and Far changes the light's OWN value (unit twin: shadowSoftnessEdited.test.js)
	await setLevel(A.page, 'basic');
	const lamps = await A.page.evaluate(async () => {
		const w = window.__tp.test.v1;
		localStorage.setItem('inspector:sec:Light', 'open');
		for (let i = 0; i < 2; i++) w.commandsHandler.sceneCommand('/create spotlight');
		await new Promise((r) => setTimeout(r, 600));
		const group = await new Promise((r) => w.objectsGroup.subscribe(r)());
		const two = group.children.filter((o) => o.isSpotLight).slice(-2);
		const peer = await new Promise((r) => w.peers.subscribe(r)());
		two.forEach((l, i) => {
			l.position.set(i * 3, 4, 0);
			l.castShadow = true;
			l.shadow.radius = i ? 2 : 7;
			l.updateMatrix();
			peer.send({ type: 'object', element: l.toJSON(), override: true });
		});
		return two.map((l) => l.uuid);
	});
	h.check(lamps.length === 2, `7. (setup) two spot lights (${lamps.length})`);
	/** per light: the value a save or a send holds, and the one drawn */
	const lampState = (page) =>
		page.evaluate(async (ids) => {
			const group = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			return ids.map((id) => {
				const l = group.getObjectByProperty('uuid', id);
				return l ? { own: l.toJSON().object.shadow.radius, drawn: l.shadow.radius } : null;
			});
		}, lamps);
	const owns = (want) => (s) => JSON.stringify(s.map((x) => x?.own)) === JSON.stringify(want);
	const pick = (ids) =>
		A.page.evaluate(async (list) => {
			const w = window.__tp.test.v1;
			w.objectActions.selectObject(list[0], true);
			await new Promise((r) => setTimeout(r, 300));
			w.objectActions.applySelectionSet(list);
			await new Promise((r) => setTimeout(r, 500));
		}, ids);
	const soft = A.page.locator('.pr', { has: A.page.locator('.pr-label', { hasText: /^Softness$/ }) }).locator('.dn-input').first();
	const hint = A.page.locator('#light-softness-note');
	const type = async (v) => {
		await soft.scrollIntoViewIfNeeded();
		await soft.click();
		await soft.fill(v);
		await soft.press('Enter');
		await A.page.waitForTimeout(700); // the slider's undo step closes after 500 ms
	};
	const step = (name) => A.page.evaluate((n) => window.__tp.test.v1.history[n](), name);
	await h.eventually(() => lampState(B.page), owns([7, 2]), '7. (setup) B holds 7 and 2', 15000);
	await pick([lamps[0]]);
	h.check((await hint.count()) === 0, '7. Basic: no note by the slider');
	for (const lvl of ['soft', 'far']) {
		await setLevel(A.page, lvl);
		for (const P of [A, B]) await h.eventually(() => lampState(P.page), (s) => s[0]?.drawn === 3 && s[0].own === 7, `7. ${lvl}: drawn 3, own 7`, 15000);
		await pick([lamps[0]]);
		h.check((await soft.inputValue()) === '7.0', `7. ${lvl}: the slider shows the own value (${await soft.inputValue()})`);
		h.check((await hint.count()) === 1, `7. ${lvl}: the note by the slider is there`);
		await type('5');
		const a = await lampState(A.page);
		h.check(a[0].own === 5 && a[0].drawn === 3, `7. ${lvl}: set to 5: own 5, still drawn 3 (${JSON.stringify(a[0])})`);
		h.check((await soft.inputValue()) === '5.0', `7. ${lvl}: the slider shows 5 (${await soft.inputValue()})`);
		await h.eventually(() => lampState(B.page), owns([5, 2]), `7. ${lvl}: B holds 5`, 15000);
		await step('undo');
		await h.eventually(() => lampState(A.page), owns([7, 2]), `7. ${lvl}: undo gives 7`, 5000);
		await h.eventually(() => lampState(B.page), owns([7, 2]), `7. ${lvl}: undo reaches B`, 15000);
		await step('redo');
		await h.eventually(() => lampState(B.page), owns([5, 2]), `7. ${lvl}: redo reaches B`, 15000);
		await step('undo');
		// both lights at once
		await pick(lamps);
		h.check((await soft.inputValue()) === '—', `7. ${lvl}: two lights, 7 and 2, show a dash (${await soft.inputValue()})`);
		await type('5');
		await h.eventually(() => lampState(B.page), owns([5, 5]), `7. ${lvl}: both set to 5, on B too`, 15000);
		await setLevel(A.page, 'basic');
		for (const P of [A, B]) await h.eventually(() => lampState(P.page), (s) => s.every((x) => x?.own === 5 && x.drawn === 5), `7. ${lvl}: back on Basic both draw 5`, 15000);
		// the level may be a step of its own: undo until the lights change, which they do together
		let after;
		for (let i = 0; i < 2; i++) {
			await step('undo');
			after = (await lampState(A.page)).map((x) => x.own);
			if (after[0] !== 5 || after[1] !== 5) break;
		}
		h.check(after[0] === 7 && after[1] === 2, `7. ${lvl}: one undo gives each its own value back (${after})`);
		await setLevel(A.page, 'basic');
		await h.eventually(() => lampState(B.page), owns([7, 2]), `7. ${lvl}: and on B`, 15000);
	}

	// 6: the previous release opens a file saved here (claude:9 S3 on #814: "an older build opens what this build
	// saves" is the additive-save promise; it runs in the compat pass against the release before the tree)
	if (!OLD_URL) h.sectionNotRun('6 the previous release opens a Far file saved here', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	else {
		// a plain context straight on the old build (setupPage boots this tree first: a third dev page timed out at 90 s)
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
		await ctx.addInitScript(() => {
			localStorage.setItem('debugStores', 'true');
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
		});
		const C = { ctx, page: await ctx.newPage(), errors: /** @type {string[]} */ ([]) };
		C.page.on('pageerror', (e) => C.errors.push(String(e?.message ?? e)));
		await C.page.goto(OLD_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
		await C.page.waitForFunction(() => !!(window.__tp?.test?.v1 ?? window.__tp?.test.v1)?.sessions?.applySession, null, { timeout: 240000 });
		const res = await C.page.evaluate(async (p) => {
			const s = window.__tp?.test?.v1 ?? window.__tp?.test.v1;
			let err = null;
			try {
				await s.sessions.applySession(p);
			} catch (e) {
				err = String(e && e.message);
			}
			let env;
			s.environment.environment.subscribe((v) => (env = v))();
			return { err, preset: env.preset, level: env.shadowLevel ?? null, app: document.querySelector('meta[name="app-version"]')?.getAttribute('content') ?? null };
		}, payload);
		console.log('previous release:', JSON.stringify(res));
		h.check(res.err === null, `6. the previous release (${res.app}) opens a file saved here at Far (${res.err ?? 'no error'})`);
		h.check(res.preset === payload.environment.preset, `6. with the same sky (${res.preset})`);
		h.check(res.level === 'far', `6. at the same level, Far (${res.level})`);
		h.check(C.errors.length === 0, `6. no page errors there (${JSON.stringify(C.errors).slice(0, 200)})`);
		await C.ctx.close();
	}

	h.check(
		h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0,
		`no page errors (${JSON.stringify([...h.pageErrors(A), ...h.pageErrors(B)]).slice(0, 300)})`
	);
	await h.finish(browser);
});
