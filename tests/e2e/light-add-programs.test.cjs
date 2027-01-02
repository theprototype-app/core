// ADDING A LIGHT MAKES NO PROGRAM IN A PICTURE. One more light asks every lit program again (hair and fur have many);
// they used to be made in the frame that first drew the light: a stop of 1 to 3 s. Now the light is held out of the
// drawing while render/lightArrival.js makes them beside it, then let in. Checked here by counting program creations
// (WebGL links, WebGPU render pipelines): some are made WHILE the light is held, none from the moment it is let in.
//   1. the standard view, first and second light   2. a light the connected AI adds (create_objects, agent package)
//   3. the Cinematic view, first and second light there
// Counterfactual: without the hold (createLight in geometries.svelte.js) the light is never held and the programs are
// made after it is in: the "held" and "none after" rows of every part go red.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/light-add-programs.test.cjs
const path = require('path');
const h = require('./helpers.cjs');
const { agentDir, sdk, call, bounded } = require('./lib/agentBridge.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const BASE = h.URL.replace(/\/+$/, '');

/** before the app: every program creation of the page with its time, and if it asks for the lights (WebGL: its source has the point lights; WebGPU: all count) */
const COUNT_PROGRAMS = () => {
	const made = (window.__made = []);
	for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
		if (!C) continue;
		const link = C.prototype.linkProgram, source = C.prototype.shaderSource, attach = C.prototype.attachShader;
		const litShader = new WeakSet(), litProgram = new WeakSet();
		C.prototype.shaderSource = function (sh, text) {
			if (/uniform PointLight pointLights/.test(text)) litShader.add(sh);
			return source.apply(this, arguments);
		};
		C.prototype.attachShader = function (p, sh) {
			if (litShader.has(sh)) litProgram.add(p);
			return attach.apply(this, arguments);
		};
		C.prototype.linkProgram = function (...a) {
			made.push({ t: performance.now(), lit: litProgram.has(a[0]) });
			return link.apply(this, a);
		};
	}
	if (window.GPUDevice) {
		for (const n of ['createRenderPipeline', 'createRenderPipelineAsync']) {
			const f = GPUDevice.prototype[n];
			GPUDevice.prototype[n] = function (...a) {
				made.push({ t: performance.now(), lit: true });
				return f.apply(this, a);
			};
		}
	}
};

/**
 * Watch for the next light that enters the scene of `page` (start BEFORE it is added): was it held when it came, when
 * was it let in, and how many programs were made while it was held (counted from the start of the watch: the first
 * compile can run before the next frame sees the light) and in the `afterMs` from the let-in on.
 * The hold is read between the page's tasks, not once a frame: with the driver's shaders warm the whole hold (60 ms)
 * fits between two frames, and a light seen only then looks as if it had never been held.
 * @param {any} page @param {number} afterMs
 */
const watchLight = (page, afterMs) =>
	page.evaluate(
		(after) =>
			new Promise((done) => {
				const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
				const lights = () => { const l = []; read(s.globalScene).traverse((x) => x.isLight && l.push(x)); return l; };
				const had = new Set(lights()), arrivals0 = s.lightArrival?.lightArrivalDebug?.().length ?? 0, t00 = performance.now(), made0 = window.__made.length;
				/** @type {any} */ let light = null, t0 = 0, tIn = 0, held = false, last = t00, gap = 0, gapAfter = 0;
				const look = () => {
					const t = performance.now();
					if (!light) {
						light = lights().find((x) => !had.has(x)) ?? null;
						if (light) { t0 = t; held = Object.hasOwn(light.layers, 'test'); }
						else if (t - t00 > 60000) return done({ error: 'no light came in 60 s' });
					}
					if (light && !Object.hasOwn(light.layers, 'test')) return void (tIn = t);
					if (light && t - t0 > 20000) return done({ error: 'the light is still held after 20 s', held });
					tasks.port2.postMessage(0);
				};
				const tasks = new MessageChannel();
				tasks.port1.onmessage = look;
				tasks.port2.postMessage(0);
				const frame = () => {
					const t = performance.now();
					if (light) {
						gap = Math.max(gap, t - last);
						if (tIn) gapAfter = Math.max(gapAfter, t - last);
					}
					last = t;
					if (tIn && t - tIn > after) {
						const m = window.__made, all = s.lightArrival?.lightArrivalDebug?.() ?? [];
						return done({
							held,
							arriveMs: Math.round(tIn - t0),
							whileHeld: m.slice(made0).filter((x) => x.lit && x.t < tIn - 1).length,
							after: m.filter((x) => x.lit && x.t >= tIn - 1).length,
							unlitAfter: m.filter((x) => !x.lit && x.t >= tIn - 1).length,
							arrival: all.length > arrivals0 ? all[all.length - 1] : null,
							ownTest: Object.hasOwn(light.layers, 'test'),
							drawnWith: light.layers.test(read(s.globalCamera).layers),
							longestStopMs: Math.round(gap),
							longestStopAfterMs: Math.round(gapAfter),
							lights: lights().length
						});
					}
					requestAnimationFrame(frame);
				};
				requestAnimationFrame(frame);
			}),
		afterMs
	);
const short = (/** @type {any} */ v) => JSON.stringify(v ?? null).slice(0, 400);

/** the rows of one added light @param {string} label @param {any} r @param {'normal' | 'cinematic'} how */
function rows(label, r, how) {
	h.check(!r.error && r.held === true, `${label}: the new light is in the scene and held out of the drawing: ${short(r)}`);
	h.check(r.whileHeld > 0, `${label}: programs with the light are made while it is held (${r.whileHeld})`);
	h.check(r.after === 0, `${label}: no program with the lights is made from the moment the light is let in (${r.after})`);
	// the light's own marker (wire sphere + click target) is new too, unlit, and drawn when the pictures come to it: 2 at most
	h.check(r.unlitAfter <= 2, `${label}: of the programs without lights only the light's own marker may come later (${r.unlitAfter}, at most 2)`);
	h.check(r.arrival?.how === how && r.arrival?.ready === true, `${label}: the arrival was a ${how} one and was ready in time: ${short(r.arrival)}`);
	h.check((r.arrival?.failed ?? -1) === 0, `${label}: no preparation ended in an error (${r.arrival?.failed})`);
	h.check(r.ownTest === false && r.drawnWith === true, `${label}: the hold is off the light again and the pictures take it`);
	console.log(`   (${label}: let in after ${r.arriveMs} ms, longest stop ${r.longestStopMs} ms, after the let-in ${r.longestStopAfterMs} ms)`);
}

async function startBridge(/** @type {string[]} */ args, /** @type {() => void} */ onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged());
	await client.connect(transport);
	return { client };
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'host', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1', autoQuality: 'false' }, init: COUNT_PROGRAMS });
	const { page } = A;
	const state = () => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	// a head with hair and a ball with fur: the programs a light asks again
	await page.evaluate(() => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		s.cinematicState.setCinematicQuality('basic');
		const ball = (x) => {
			s.commandsHandler.sceneCommand('/create sphere');
			const o = read(s.selectedObject);
			o.position.set(x, 2, 0);
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			return o.uuid;
		};
		s.hairActions.setObjectHair(ball(-1.2), { style: 'bob' });
		s.furActions.setObjectFur(ball(1.2), { preset: 'fox' });
		const cam = read(s.globalCamera), k = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 2, 6);
		k?.target?.set(0, 1.5, 0);
		cam.lookAt(0, 1.5, 0);
		k?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.().length ?? 0), (n) => n >= 1, 'premise: the head has hair', 60000);
	await page.waitForTimeout(6000);
	const quiet = await page.evaluate(async () => { const n = window.__made.length; await new Promise((f) => setTimeout(f, 2000)); return { made: n, more: window.__made.length - n }; });
	h.check(quiet.made > 0 && quiet.more === 0, `premise: the count sees the scene's programs (${quiet.made}) and the scene is at rest (${quiet.more} more in 2 s)`);

	const addLight = async (/** @type {number} */ afterMs) => {
		const seen = watchLight(page, afterMs);
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/light point'));
		return seen;
	};

	// ---- 1. the standard view
	rows('1. first light, standard view', await addLight(3000), 'normal');
	rows('1. second light, standard view', await addLight(3000), 'normal');

	// ---- 2. the connected AI adds a light (create_objects through the agent package; the host's pictures are watched)
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	try {
		await h.approveButton(page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		// the tools are listed a moment before the agent is let in: an edit in between is refused
		await h.eventually(async () => { const a = await call(B.client, 'status'); try { return JSON.parse(a.content?.[0]?.text ?? ''); } catch { return null; } }, (st) => st?.joined && !st.loading, 'premise: the agent is in the session', 60000);
		const seen = watchLight(page, 3000);
		const ans = await call(B.client, 'create_objects', { objects: [{ kind: 'light', light: 'point', name: 'ai lamp', position: [0, 3, 1] }] });
		h.check(!ans.isError, '2. create_objects made a light: ' + short(ans.content?.[0]?.text));
		rows('2. a light of the AI, standard view', await seen, 'normal');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}

	// ---- 3. the Cinematic view (the hair lines there ask for the light a little later: 5 s are watched)
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(async () => (await state()).mode, (m) => m === 'on', 'premise: the Cinematic view is on', 90000);
	await page.waitForTimeout(6000);
	rows('3. first light in the Cinematic view', await addLight(5000), 'cinematic');
	rows('3. second light in the Cinematic view', await addLight(5000), 'cinematic');
	h.check((await state()).mode === 'on', '3. the Cinematic view is still on');

	await bounded(h.finish(browser), 30000);
});
