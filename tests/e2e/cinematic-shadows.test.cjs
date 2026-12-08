// r187-leak-fix — SHADOWS IN THE CINEMATIC VIEW ARE REDRAWN (core #864, three r187).
//
// The Cinematic view's WebGPU renderer draws the scene's own lights with three's shadow nodes, which redraw a map
// only on `shadow.needsUpdate || shadow.autoUpdate`. The standard view's redraw-on-change wrapper
// (render/shadowUpdates.js) had left every light `autoUpdate = false`, so the view never redrew a shadow map:
// on r186 the sun's map was never drawn (every receiver in shadow, the sun lit nothing), on r187 it was drawn once
// when the node was set up (a room built afterwards let the sun in: "light inside a sealed room", r187-shadow-ab).
// The view now holds the wrapper while it is live (shadowUpdates.holdShadowUpdates).
// shadow-needsupdate: and it drives the same redraw-on-change for its own renderer (renderHeldShadows): a map is
// drawn when a caster or its light changed, not every frame (section 3d-3f count the draws).
//
//   1. premise: the view is on, the wrapper is held, the sun's shadow is on three's every-frame redraw
//   2. a sealed room BUILT WHILE THE VIEW IS ON gets nothing from a low sun (sun on = sun off on its floor),
//      while open ground does get the sun (not "everything in shadow")
//   3. a post's long shadow is there, and follows the post when it moves
//   4. counterfactual: with the hold taken off and the lights as the standard view left them, the shadow does NOT
//      follow the post (the row sees the stale map); held again, it does
//   5. leaving the view releases the hold and the standard view takes its lights back
//
// GPU: a desk.gpu suite (real WebGPU; see cinematic-view.test.cjs). On PC: remote d3d11 slots only.
//   APP_URL=https://theprototype.app:7388/ e2e-slot --dev $PWD 7388 -- env E2E_GPU=1 node tests/e2e/cinematic-shadows.test.cjs
const h = require('./helpers.cjs');

setTimeout(() => {
	console.log('SCRIPT FAILED: cinematic-shadows watchdog — the suite ran over 600 s');
	process.exit(1);
}, 600000).unref();

const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {string} name @param {number[]} params @param {number[]} position */
const box = (name, params, position) => ({ kind: 'primitive', primitive: 'Box', name, params, position, color: name === 'Post' ? '#8a5a3c' : '#c8c8c8' });
const T = 0.2; // wall thickness
// open ground, a sealed 6 x 6 x 3 m room on it (four walls and a ceiling), and a post out in the open
const OBJECTS = [
	box('Ground', [40, 0.2, 40], [0, -0.1, 0]),
	box('Ceil', [6 + 2 * T, T, 6 + 2 * T], [0, 3 + T / 2, 0]),
	box('WBack', [6 + 2 * T, 3, T], [0, 1.5, -3 - T / 2]),
	box('WFront', [6 + 2 * T, 3, T], [0, 1.5, 3 + T / 2]),
	box('WLeft', [T, 3, 6], [-3 - T / 2, 1.5, 0]),
	box('WRight', [T, 3, 6], [3 + T / 2, 1.5, 0]),
	box('Post', [0.6, 2, 0.6], [6, 1, -8])
];
// the sun about 10 degrees up, shining towards +x +z: the post's shadow is 11 m long
const SUN = [-20, 5, -20];
const POST_AWAY = [6, 1, -14];
const POST_HOME = [6, 1, -8];
// ground points: S 4 m down the post's shadow, L beside it in the open (2 m off the shadow's line)
const S = [8.83, 0, -5.17];
const L = [10.24, 0, -6.58];
const INSIDE = { cam: [2.4, 1.7, 2.4], at: [-3, 0.6, -3], pts: { f1: [-1, 0, -1], f2: [0, 0, -2] } };
const OUTSIDE = { cam: [12, 7, -12], at: [8.8, 0, -5.2], pts: { S, L } };

/** @param {any} page @param {{cam:number[], at:number[]}} v */
const pose = (page, v) =>
	page.evaluate(({ cam, at }) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let c;
		/** @type {any} */ let oc;
		s.globalCamera.subscribe((/** @type {any} */ x) => (c = x))();
		s.orbitControls.subscribe((/** @type {any} */ x) => (oc = x))();
		c.position.set(...cam);
		if (oc?.target) {
			oc.target.set(...at);
			oc.update?.();
		}
		c.lookAt(...at);
		c.updateMatrixWorld(true);
	}, v);

/**
 * Mean luma (0-255) of a 9 px patch of the view's own frame at each named world point.
 * @param {any} page @param {{cam:number[], at:number[], pts:Record<string, number[]>}} v @returns {Promise<Record<string, number> | null>}
 */
async function sample(page, v) {
	await pose(page, v);
	return page.evaluate(async (pts) => {
		const view = await window.__tp.test.v1.cinematicState.cinematicView();
		for (let i = 0; i < 20; i++) await new Promise((r) => requestAnimationFrame(r));
		const url = await view.grabCinematic();
		if (!url) return null;
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
		ctx.drawImage(img, 0, 0);
		/** @type {any} */ let cam;
		window.__tp.test.v1.globalCamera.subscribe((/** @type {any} */ x) => (cam = x))();
		const V = new window.__tp.test.v1.THREE.Vector3();
		/** @type {Record<string, number>} */
		const out = {};
		for (const [k, p] of Object.entries(pts)) {
			V.set(p[0], p[1], p[2]).project(cam);
			const x = Math.round((V.x * 0.5 + 0.5) * c.width);
			const y = Math.round((-V.y * 0.5 + 0.5) * c.height);
			if (V.z > 1 || x < 4 || y < 4 || x > c.width - 5 || y > c.height - 5) {
				out[k] = -1;
				continue;
			}
			const d = ctx.getImageData(x - 4, y - 4, 9, 9).data;
			let s = 0;
			for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
			out[k] = +(s / 81).toFixed(1);
		}
		return out;
	}, v.pts);
}

/**
 * Sample until `ok` holds (the sun's map refits to the scene a few seconds after objects land); the last sample.
 * @param {any} page @param {any} v @param {(s: Record<string, number>) => boolean} ok @param {number} [ms]
 */
async function settle(page, v, ok, ms = 20000) {
	const t0 = Date.now();
	/** @type {Record<string, number> | null} */
	let s = null;
	do {
		s = await sample(page, v);
		if (s && Object.values(s).every((x) => x >= 0) && ok(s)) return s;
		await sleep(500);
	} while (Date.now() - t0 < ms);
	return s ?? {};
}

/** @param {any} page @param {{auto?: boolean}} [set] the shadow-casting lights' flags (and, for the counterfactual, set them) */
const sunFlags = (page, set) =>
	page.evaluate((set) => {
		/** @type {any} */ let scene;
		window.__tp.test.v1.globalScene.subscribe((/** @type {any} */ x) => (scene = x))();
		/** @type {any[]} */
		const out = [];
		scene.traverse((/** @type {any} */ o) => {
			if (!o.isDirectionalLight || !o.castShadow || !o.shadow) return;
			if (set?.auto !== undefined) {
				o.shadow.autoUpdate = set.auto;
				o.shadow.needsUpdate = false;
			}
			out.push({ auto: o.shadow.autoUpdate, intensity: o.intensity });
		});
		return out;
	}, set ?? null);
/** @param {any} page */
const held = (page) => page.evaluate(() => window.__tp.test.v1.shadowUpdates.shadowUpdatesHeld());
/** @param {any} page @param {string} uuid @param {number[]} position */
const move = (page, uuid, position) => page.evaluate(([uuid, position]) => window.__tp.test.v1.aiTools.executeAiTool('update_objects', { updates: [{ uuid, position }] }), [uuid, position]);

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 800 } },
		// reflections and global light off: this is about the sun's shadow map alone (and PC d3d11 slots cannot build them)
		storage: { cinematicView: JSON.stringify({ on: true, quality: 'high', reflections: 'off', globalLight: 'off' }) }
	});
	const page = A.page;
	await page.waitForFunction(() => !!window.__tp?.test.v1?.environment?.editRigComponent && !!window.__tp?.test.v1?.orbitControls, null, { timeout: 120000 });
	const offered = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view is not offered here (no WebGPU)');
	await h.webgpuPremise(page);
	await page.evaluate(() => window.__tp.test.v1.qualityGovernor?.keepFullQuality?.());
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(true));
	const mode = () => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((/** @type {any} */ v) => (s = v))(); return s.mode; });
	await h.eventually(mode, (m) => m === 'on', 'the Cinematic view is on', 120000);

	// ---- 1. premise ----
	console.log('--- 1. the view holds the redraw-on-change wrapper ---');
	const three = await page.evaluate(() => window.__tp.test.v1.THREE.REVISION);
	console.log(`INFO three r${three}`);
	h.check((await held(page)) === true, '1a the shadow-update wrapper is held while the view is on');
	const f0 = await sunFlags(page);
	h.check(f0.length >= 1 && f0.every((f) => f.auto === false), `1b the sun's shadow redraws on a change, not every frame (${JSON.stringify(f0)})`);
	const sunI = f0[0]?.intensity ?? 1;

	// ---- 2. a sealed room built while the view is on ----
	console.log('--- 2. a sealed room built while the view is on ---');
	const uuids = await page.evaluate(async (objs) => {
		const r = await window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: objs });
		return (r.created ?? []).map((/** @type {any} */ c) => c.uuid);
	}, OBJECTS);
	h.check(uuids.length === OBJECTS.length, `2a built ${uuids.length}/${OBJECTS.length} objects`);
	const post = uuids[OBJECTS.length - 1];
	await page.evaluate((p) => window.__tp.test.v1.environment.editRigComponent('sun', { position: p }), SUN);
	await page.evaluate(() => window.__tp.test.v1.environment.setSceneShadowLevel('soft'));
	await pose(page, OUTSIDE);
	await sleep(4000);
	const DARKER = 10; // luma: the post's shadow against open ground in this light measures about 19 (RTX 4090, d3d11)
	const SAME = 5;
	const outOn = await settle(page, OUTSIDE, (s) => s.L - s.S >= DARKER);
	const inOn = await sample(page, INSIDE);
	await page.evaluate((p) => window.__tp.test.v1.environment.editRigComponent('sun', { position: p, intensity: 0 }), SUN);
	const outOff = await settle(page, OUTSIDE, (s) => Math.abs(s.L - s.S) <= SAME);
	const inOff = await sample(page, INSIDE);
	await page.evaluate(([p, i]) => window.__tp.test.v1.environment.editRigComponent('sun', { position: p, intensity: i }), [SUN, sunI]);
	console.log(`MEASURE sun on  outside ${JSON.stringify(outOn)} inside ${JSON.stringify(inOn)}`);
	console.log(`MEASURE sun off outside ${JSON.stringify(outOff)} inside ${JSON.stringify(inOff)}`);
	const leak = Math.max(Math.abs((inOn?.f1 ?? 999) - (inOff?.f1 ?? 0)), Math.abs((inOn?.f2 ?? 999) - (inOff?.f2 ?? 0)));
	h.check(leak <= 3, `2b the sealed room's floor gets nothing from the sun (sun on vs off: ${leak.toFixed(1)} luma, at most 3)`);
	h.check(outOn.L - outOff.L >= DARKER, `2c open ground does get the sun (lit ${outOn.L} vs sun off ${outOff.L}, at least ${DARKER} apart)`);

	// ---- 3. the long shadow, and it follows ----
	console.log('--- 3. a long shadow that follows its caster ---');
	h.check(outOn.L - outOn.S >= DARKER, `3a 4 m down the post's shadow the ground is dark (${outOn.S} vs ${outOn.L} beside it)`);
	await move(page, post, POST_AWAY);
	const away = await settle(page, OUTSIDE, (s) => Math.abs(s.L - s.S) <= SAME);
	h.check(Math.abs(away.L - away.S) <= SAME, `3b the post moved away: its shadow left (${away.S} vs ${away.L})`);
	await move(page, post, POST_HOME);
	const home = await settle(page, OUTSIDE, (s) => s.L - s.S >= DARKER);
	h.check(home.L - home.S >= DARKER, `3c the post moved back: its shadow is back (${home.S} vs ${home.L})`);

	// shadow-needsupdate: the draws are counted. Nothing moves: no map is drawn; one move: a draw, then none again
	const counted = async (/** @type {number} */ ms, /** @type {(() => Promise<any>) | null} */ act = null) => {
		await page.evaluate(() => (window.__tp.test.v1.shadowUpdates.shadowUpdateWhy(true), window.__tp.test.v1.shadowUpdates.resetShadowUpdateStats()));
		if (act) await act();
		await sleep(ms);
		return page.evaluate(() => ({ ...window.__tp.test.v1.shadowUpdates.shadowUpdateStats(), why: window.__tp.test.v1.shadowUpdates.shadowUpdateWhy(false) }));
	};
	await sleep(1500);
	const still = await counted(3000);
	const leftOut = still.skipped; // shadow maps not redrawn (a MEASURE count, not a section of the test)
	console.log(`MEASURE static 3 s: frames ${still.frames} maps drawn ${still.drawn} left out ${leftOut} check ${(still.checkMs / Math.max(1, still.checks)).toFixed(3)} ms ${JSON.stringify(still.why)}`);
	h.check(still.frames >= 30, `3d the view ran its shadow check every frame (${still.frames} frames in 3 s)`);
	h.check(still.drawn === 0, `3e nothing moved: no shadow map was drawn (${still.drawn} in ${still.frames} frames)`);
	const moved = await counted(3000, () => move(page, post, [POST_HOME[0] + 0.5, POST_HOME[1], POST_HOME[2]]));
	console.log(`MEASURE one move, 3 s: frames ${moved.frames} maps drawn ${moved.drawn} ${JSON.stringify(moved.why)}`);
	h.check(moved.drawn >= 1 && moved.drawn <= 12, `3f one move: the sun's map was redrawn for it and then left alone (${moved.drawn} draws in ${moved.frames} frames)`);
	// the A/B switch: three's every-frame redraw, what the view did before
	await page.evaluate(() => window.__tp.test.v1.shadowUpdates.setShadowUpdatesEnabled(false));
	await sleep(500);
	const offFlags = await sunFlags(page);
	h.check(offFlags.every((f) => f.auto === true), `3g switched off (the A/B): the sun is back on three's every-frame redraw (${JSON.stringify(offFlags)})`);
	await page.evaluate(() => window.__tp.test.v1.shadowUpdates.setShadowUpdatesEnabled(true));
	await move(page, post, POST_HOME);
	const home2 = await settle(page, OUTSIDE, (s) => s.L - s.S >= DARKER);
	h.check(home2.L - home2.S >= DARKER, `3h switched on again: the shadow follows the post (${home2.S} vs ${home2.L})`);

	// ---- 4. counterfactual ----
	console.log('--- 4. counterfactual: the lights as the standard view left them ---');
	await move(page, post, POST_AWAY);
	await settle(page, OUTSIDE, (s) => Math.abs(s.L - s.S) <= SAME);
	await page.evaluate(() => window.__tp.test.v1.shadowUpdates.holdShadowUpdates(false));
	await sunFlags(page, { auto: false });
	await move(page, post, POST_HOME);
	await sleep(3000);
	const stale = await sample(page, OUTSIDE);
	h.check(!!stale && Math.abs(stale.L - stale.S) <= SAME, `4a not held: the shadow does not follow the post (${stale?.S} vs ${stale?.L}: a stale map)`);
	// taking the hold redraws every map once
	await page.evaluate(() => window.__tp.test.v1.shadowUpdates.holdShadowUpdates(true));
	const again = await settle(page, OUTSIDE, (s) => s.L - s.S >= DARKER);
	h.check(again.L - again.S >= DARKER, `4b held again: the shadow is where the post is (${again.S} vs ${again.L})`);

	// ---- 5. leaving ----
	console.log('--- 5. leaving the view ---');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(mode, (m) => m === 'off', '5a the view is off', 60000);
	h.check((await held(page)) === false, '5b the hold is released');
	await h.eventually(async () => (await sunFlags(page)).every((f) => f.auto === false), (x) => x === true, '5c the standard view took the sun back (redraw on change)', 20000);

	await h.finish(browser);
});
