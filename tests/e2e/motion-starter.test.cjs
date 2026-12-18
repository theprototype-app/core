// AA5: the `motion-starter` template, the starter for animation. The file is authored ONLY through the app's
// agent tools (scripts/templates/motion-starter.cjs: agentSteps with key_object and create_flow_nodes). It comes
// from the sibling scenes checkout (templates/motion-starter/scene.tpscene) or MOTION_STARTER_TPSCENE=<path>
// (`node scripts/author-templates.cjs --only motion-starter --out <dir>`). FIXTURE MISSING when neither exists.
//   1  the file: five stations, each with its clip (Bounce, Turn, Breathe, Fade, Open) and its eases; the door's
//      graph is On Click -> Play Animation, the other four start their clip with On Play start
//   2  Play: the ball bounces (falls fast, rises slow), the sign turns, the lamp breathes, the cube fades, and
//      the door stays shut
//   3  a click on the door opens it (past -90 degrees and back: the overshoot), a second click closes it
//   MOTION_STARTER_TPSCENE=<file> APP_URL=https://localhost:5293/ node tests/e2e/motion-starter.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const SCENES_REPO = [path.resolve(__dirname, '../../../theprototype.app-scenes'), path.resolve(__dirname, '../../../scenes')].find((p) => fs.existsSync(p));
const TPSCENE = process.env.MOTION_STARTER_TPSCENE || (SCENES_REPO && path.join(SCENES_REPO, 'templates/motion-starter/scene.tpscene'));
const S = (/** @type {any} */ page, /** @type {any} */ fn, /** @type {any} */ arg) => page.evaluate(fn, arg);
const STATIONS = { 'Bouncing ball': 'Bounce', 'Turning sign': 'Turn', 'Lamp shade': 'Breathe', 'Fading cube': 'Fade', Door: 'Open' };

/** what each station shows now @param {any} page */
const pose = (page) =>
	S(page, () => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		/** @type {Record<string, any>} */ const out = {};
		g?.traverse((/** @type {any} */ o) => {
			if (!o.name || out[o.name]) return;
			const m = Array.isArray(o.material) ? o.material[0] : o.material;
			out[o.name] = { uuid: o.uuid, y: o.position.y, rotY: (o.rotation.y * 180) / Math.PI, opacity: m?.opacity ?? null, glow: m?.emissiveIntensity ?? null };
		});
		return out;
	});

h.run(async () => {
	if (!TPSCENE || !fs.existsSync(TPSCENE)) h.fixtureMissing('templates/motion-starter/scene.tpscene in a sibling scenes checkout and no MOTION_STARTER_TPSCENE');
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const page = A.page;
	await h.answerRestore(A).catch(() => {});

	console.log('\n=== 1. the file ===');
	await S(page, async (/** @type {number[]} */ arr) => {
		const s = window.__tp.test.v1;
		const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		await s.sessions.applySession(payload, { backup: false });
	}, Array.from(fs.readFileSync(TPSCENE)));
	await h.eventually(() => pose(page), (o) => Object.keys(STATIONS).every((n) => o[n]), '1. the five stations are in the scene', 30000);
	const p0 = await pose(page);
	const clips = await S(page, (/** @type {any} */ ids) => {
		const ap = window.__tp.test.v1.animationPreview;
		/** @type {Record<string, any>} */ const out = {};
		for (const [name, uuid] of Object.entries(ids)) {
			const c = ap.activeClip(uuid);
			out[name] = c && { name: c.name, loop: c.loop, tracks: c.tracks.map((/** @type {any} */ t) => t.channel + ':' + t.keys.length), eased: c.tracks.some((/** @type {any} */ t) => t.keys.some((/** @type {any} */ k) => Array.isArray(k.ease))) };
		}
		return out;
	}, Object.fromEntries(Object.keys(STATIONS).map((n) => [n, p0[n].uuid])));
	for (const [name, clip] of Object.entries(STATIONS)) h.check(clips[name]?.name === clip && clips[name].eased, `1. ${name} carries its clip "${clip}" with eased keys (${JSON.stringify(clips[name])})`);
	h.check(clips.Door?.loop === 'once', `1. the door's clip plays once (${clips.Door?.loop})`);
	const doorGraph = await S(page, (/** @type {string} */ id) => {
		let v;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (v = x))();
		const g = /** @type {any} */ (v)?.[id];
		return g ? { types: g.nodes.map((/** @type {any} */ n) => n.type).sort(), edges: g.edges.length, clip: g.nodes.find((/** @type {any} */ n) => n.type === 'playanim')?.data?.clip } : null;
	}, p0.Door.uuid);
	const starts = await S(page, (/** @type {string[]} */ ids) => {
		let v;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (v = x))();
		return ids.map((id) => (/** @type {any} */ (v)?.[id]?.nodes ?? []).map((/** @type {any} */ n) => n.type).sort().join('+'));
	}, ['Bouncing ball', 'Turning sign', 'Lamp shade', 'Fading cube'].map((n) => p0[n].uuid));
	h.check(starts.every((t) => t === 'onplaystart+playanim'), `1. the four looping stations start with On Play start -> Play Animation (${starts.join(' | ')})`);
	h.check(JSON.stringify(doorGraph?.types) === '["onclick","playanim"]' && doorGraph?.edges === 1 && doorGraph?.clip === 'Open', `1. the door's graph is On Click -> Play Animation "Open" (${JSON.stringify(doorGraph)})`);

	console.log('\n=== 2. Play ===');
	await S(page, () => window.__tp.test.v1.isLocked.set(true));
	await page.waitForTimeout(1500);
	/** @type {any[]} */ const samples = [];
	for (let i = 0; i < 24; i++) {
		samples.push(await pose(page));
		await page.waitForTimeout(110);
	}
	const span = (/** @type {string} */ n, /** @type {string} */ k) => {
		const v = samples.map((s) => s[n]?.[k]).filter((x) => typeof x === 'number');
		return { lo: Math.min(...v), hi: Math.max(...v) };
	};
	const ball = span('Bouncing ball', 'y');
	h.check(ball.hi - ball.lo > 1, `2. the ball bounces (y ${ball.lo.toFixed(2)}..${ball.hi.toFixed(2)})`);
	const sign = samples.map((s) => s['Turning sign'].rotY);
	h.check(new Set(sign.map((r) => r.toFixed(0))).size > 4, `2. the sign turns (${sign.slice(0, 5).map((r) => r.toFixed(0)).join(' ')} ...)`);
	const lamp = span('Lamp shade', 'glow');
	h.check(lamp.hi - lamp.lo > 0.5, `2. the lamp breathes (glow ${lamp.lo.toFixed(2)}..${lamp.hi.toFixed(2)})`);
	const cube = span('Fading cube', 'opacity');
	h.check(cube.hi - cube.lo > 0.3, `2. the cube fades (opacity ${cube.lo.toFixed(2)}..${cube.hi.toFixed(2)})`);
	const door = span('Door', 'rotY');
	h.check(Math.abs(door.lo) < 0.5 && Math.abs(door.hi) < 0.5, `2. the door stays shut until clicked (${door.lo.toFixed(1)}..${door.hi.toFixed(1)} deg)`);

	console.log('\n=== 3. click the door ===');
	await S(page, (/** @type {string} */ id) => window.__tp.test.v1.flowRuntime.fireObjectClick(id), p0.Door.uuid);
	/** @type {number[]} */ const swing = [];
	for (let i = 0; i < 16; i++) {
		await page.waitForTimeout(90);
		swing.push((await pose(page)).Door.rotY);
	}
	const least = Math.min(...swing);
	const end = swing[swing.length - 1];
	h.check(least < -96 && Math.abs(end + 95) < 1.5, `3. a click swings the door open past -95 degrees and back (least ${least.toFixed(1)}, end ${end.toFixed(1)})`);
	await page.waitForTimeout(500);
	await S(page, (/** @type {string} */ id) => window.__tp.test.v1.flowRuntime.fireObjectClick(id), p0.Door.uuid);
	await page.waitForTimeout(1600);
	const shut = (await pose(page)).Door.rotY;
	h.check(Math.abs(shut) < 1.5, `3. a second click closes it (${shut.toFixed(1)} deg)`);

	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
