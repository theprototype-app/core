// light-pixels — LIGHTING READ IN PIXELS, on a fixed scene, in the Standard view (Basic and Soft) and the Cinematic view.
//
// Lighting regressions were found by eye (the 6 Dec light leak on two screenshots). This suite reads the rendered
// frame in the browser and compares NAMED REGIONS by luma bands (never a whole-image golden: GPUs differ):
//   - the sun's own share of a region = luma with the sun on minus luma with the sun off (same frame, same pose);
//   - a shadow = the region against a lit point beside it, both with the sun on.
// The scene (built through the AI's create_objects, the sun through the environment rig):
//   - open ground 40 x 40 m; the sun low in the west (SUN, ~35 degrees up, ~17 m out: a preset's distance);
//   - a sealed 6 x 6 x 3 m room (walls, ceiling) with ONE window in its sun-side wall: a lit patch on its floor,
//     the rest of its floor dark;
//   - a 1 m cube on the ground (its shadow lies east of it);
//   - a far caster: a 10 m post 20 m out on the sun side, its shadow ~14 m long, reaching back toward the scene.
// Rows per view (Cinematic first, then Standard Basic and Soft):
//   N.1 open ground is lit by the sun           N.2 the room's floor gets nothing from the sun (no light leak)
//   N.3 the window's patch is lit                N.4 the shadow under the cube    N.5 the far caster's shadow is there
//   Cinematic also: 1.6 the sun moved while the view is on, the cube's shadow follows it (no stale sun).
// The Cinematic view is started BEFORE the scene is built (as the 6 Dec leak was seen: a room built while the view
// was on let the sun in, r187 before core #864's dbcea2180).
// What it caught (lane light-pixel-test, Mac Metal): (a) r187 light leak, (b) the Cinematic stale sun of 1.92,
// (c) the far caster cut off by the sun map's near plane (main before core #893).
//
// GPU: desk.gpu (real WebGPU for the Cinematic view; the Standard view's pixel reads are calibrated on real GPUs).
//   APP_URL=https://localhost:7571/ e2e-slot --dev $PWD 7571 -- env E2E_GPU=1 node tests/e2e/light-pixels.test.cjs
// env: OUT=<dir> writes one screenshot per view and pose (for eyes; nothing is compared against them).
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

setTimeout(() => {
	console.log('SCRIPT FAILED: light-pixels watchdog -- the suite ran over 900 s');
	process.exit(1);
}, 900000).unref();

const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const OUT = process.env.OUT || '';
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {string} name @param {number[]} params @param {number[]} position @param {string} [color] */
const box = (name, params, position, color = '#c8c8c8') => ({ kind: 'primitive', primitive: 'Box', name, params, position, color });
const T = 0.2; // wall thickness
// the room: inside x -3..3, z 4..10, 3 m high; the window in the west wall: z 6.4..7.6, 1..2 m up
const OBJECTS = [
	box('LP Ground', [40, 0.2, 40], [0, -0.1, 0]),
	box('LP Ceil', [6 + 2 * T, T, 6 + 2 * T], [0, 3 + T / 2, 7]),
	box('LP WallN', [6 + 2 * T, 3, T], [0, 1.5, 4 - T / 2]),
	box('LP WallS', [6 + 2 * T, 3, T], [0, 1.5, 10 + T / 2]),
	box('LP WallE', [T, 3, 6], [3 + T / 2, 1.5, 7]),
	box('LP WallW low', [T, 1, 6], [-3 - T / 2, 0.5, 7]),
	box('LP WallW high', [T, 1, 6], [-3 - T / 2, 2.5, 7]),
	box('LP WallW north', [T, 1, 2.4], [-3 - T / 2, 1.5, 5.2]),
	box('LP WallW south', [T, 1, 2.4], [-3 - T / 2, 1.5, 8.8]),
	box('LP Cube', [1, 1, 1], [0, 0.5, -4], '#8a5a3c'),
	box('LP Far post', [1, 10, 1], [-20, 5, -8], '#8a5a3c')
];
// the sun ~35 degrees up in the west, 17.2 m out (light travels +x): the far post is 20 m out on its side
const SUN = [-14, 10, 0];
// the same height from the north (light travels +z): the cube's shadow swings from east to south
const SUN2 = [0, 10, -14];
// ground points (y = 0). With SUN: C_S east of the cube in its shadow, C_L 2 m beside it; F_S 11 m down the far
// post's shadow, F_L 2.5 m beside it; G open ground. With SUN2: C_S2 south of the cube in its shadow.
const OUTSIDE = {
	name: 'outside',
	cam: [6, 14, 3],
	at: [-4, 0, -6],
	pts: { G: [-4, 0, -3], C_S: [1.1, 0, -4], C_L: [1.1, 0, -6], C_S2: [0, 0, -2.9], F_S: [-9, 0, -8], F_L: [-9, 0, -10.5] }
};
// inside the room: W the window's patch on the floor, D1..D3 floor the sun cannot reach
const INSIDE = {
	name: 'inside',
	cam: [2.6, 2.6, 9.6],
	at: [-2, 0, 5],
	pts: { W: [-0.9, 0, 7], D1: [1, 0, 5], D2: [-2, 0, 5], D3: [-0.5, 0, 5.2] }
};

/**
 * Mean luma (0-255) of a 9 x 9 patch of the frame at each named world point (-1 = off the frame). Poses the camera,
 * waits for the app's frames (shadow maps redraw on change), hides lines and the editor grid, then reads the frame in
 * the same task: the Standard view renders the scene with the app's renderer, the Cinematic view grabs its canvas.
 * @param {any} page @param {'standard' | 'cinematic'} mode @param {{name:string, cam:number[], at:number[], pts:Record<string, number[]>}} v
 * @returns {Promise<Record<string, number>>}
 */
async function sample(page, mode, v) {
	return page.evaluate(
		async ({ mode, v }) => {
			const s = window.__tp?.test.v1;
			/** @param {any} st */
			const read = (st) => {
				/** @type {any} */ let x;
				st.subscribe((/** @type {any} */ y) => (x = y))();
				return x;
			};
			const cam = read(s.globalCamera);
			const oc = read(s.orbitControls);
			const pose = () => {
				cam.position.set(...v.cam);
				if (oc?.target) {
					oc.target.set(...v.at);
					oc.update?.();
				}
				cam.lookAt(...v.at);
				cam.updateMatrixWorld(true);
			};
			pose();
			for (let i = 0; i < 20; i++) await new Promise((r) => requestAnimationFrame(r));
			pose();
			const scene = read(s.globalScene);
			/** @type {any[]} */
			const hidden = [];
			scene.traverse((/** @type {any} */ o) => {
				if ((o.isLine || o.isLineSegments || o.isSprite || o.isPoints || o.name === 'editor-grid') && o.visible) {
					o.visible = false;
					hidden.push(o);
				}
			});
			const c = document.createElement('canvas');
			/** @type {CanvasRenderingContext2D} */
			let ctx;
			try {
				if (mode === 'cinematic') {
					const view = await window.__tp.test.v1.cinematicState.cinematicView();
					const url = await view.grabCinematic();
					if (!url) return {};
					const img = new Image();
					img.src = url;
					await img.decode();
					c.width = img.naturalWidth;
					c.height = img.naturalHeight;
					ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
					ctx.drawImage(img, 0, 0);
				} else {
					const r = read(s.globalRenderer);
					r.setRenderTarget(null);
					r.render(scene, cam);
					r.render(scene, cam);
					c.width = r.domElement.width;
					c.height = r.domElement.height;
					ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
					ctx.drawImage(r.domElement, 0, 0);
				}
			} finally {
				for (const o of hidden) o.visible = true;
			}
			const V = new s.THREE.Vector3();
			/** @type {Record<string, number>} */
			const out = {};
			for (const [k, p] of Object.entries(v.pts)) {
				V.set(p[0], p[1], p[2]).project(cam);
				const x = Math.round((V.x * 0.5 + 0.5) * c.width);
				const y = Math.round((-V.y * 0.5 + 0.5) * c.height);
				if (V.z > 1 || x < 4 || y < 4 || x > c.width - 5 || y > c.height - 5) {
					out[k] = -1;
					continue;
				}
				const d = ctx.getImageData(x - 4, y - 4, 9, 9).data;
				let sum = 0;
				for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
				out[k] = +(sum / 81).toFixed(1);
			}
			return out;
		},
		{ mode, v }
	);
}

/**
 * Sample until `ok` holds (the sun's map refits a few seconds after the scene changes); the last sample.
 * @param {any} page @param {'standard' | 'cinematic'} mode @param {any} v @param {(s: Record<string, number>) => boolean} ok @param {number} [ms]
 */
async function settle(page, mode, v, ok, ms = 20000) {
	const t0 = Date.now();
	/** @type {Record<string, number>} */
	let s = {};
	do {
		s = await sample(page, mode, v);
		if (Object.keys(s).length && Object.values(s).every((x) => x >= 0) && ok(s)) return s;
		await sleep(500);
	} while (Date.now() - t0 < ms);
	return s;
}

/** @param {any} page @param {string} name */
async function shot(page, name) {
	if (!OUT) return;
	fs.mkdirSync(OUT, { recursive: true });
	await page.screenshot({ path: path.join(OUT, name + '.png') }).catch(() => {});
}

// BANDS (luma 0-255, a 9 x 9 patch). LIT: the sun's share of a lit region; LEAK: the most the sun may add to the
// sealed room's floor; DARKER: a shadow against the lit point beside it. Measured on Mac Metal (apple metal-3, 6 Dec):
// the sun adds 49 to lit ground in every view, 0.0 to the room's floor, a shadow is 48 darker; caught: the r187 leak
// added 49 to the room's floor, 1.92's Cinematic sun added 0.1 to open ground, the cut-off far caster 1. The bands
// sit where cinematic-shadows measured an RTX 4090 (d3d11: a shadow 19 darker); this suite's 4090 run is owed.
const LIT = 10;
const LEAK = 3;
const DARKER = 10;

/** @param {any} page @param {number[]} position @param {number} [intensity] */
const setSun = (page, position, intensity) =>
	page.evaluate(([p, i]) => window.__tp.test.v1.environment.editRigComponent('sun', i === null ? { position: p } : { position: p, intensity: i }), [
		position,
		intensity ?? null
	]);
/** @param {any} page @returns {Promise<number>} */
const sunIntensity = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let scene;
		window.__tp.test.v1.globalScene.subscribe((/** @type {any} */ x) => (scene = x))();
		return scene.getObjectByName('env-rig-sun')?.intensity ?? 1;
	});

/**
 * Rows N.1-N.5 of one view: sun on (settled to the expected picture, or the last sample), sun off, the bands.
 * @param {any} page @param {'standard' | 'cinematic'} mode @param {string} n @param {string} label @param {number} sunI
 */
async function rows(page, mode, n, label, sunI) {
	await setSun(page, SUN, sunI);
	const outOn = await settle(page, mode, OUTSIDE, (s) => s.C_L - s.C_S >= DARKER && s.F_L - s.F_S >= DARKER);
	await shot(page, `${label}-outside`);
	const inOn = await settle(page, mode, INSIDE, (s) => Math.max(s.D1, s.D2, s.D3) < s.W - LIT, 8000);
	await shot(page, `${label}-inside`);
	await setSun(page, SUN, 0);
	const outOff = await settle(page, mode, OUTSIDE, (s) => Math.abs(s.C_L - s.C_S) <= LEAK, 8000);
	const inOff = await settle(page, mode, INSIDE, (s) => Math.abs(s.W - s.D3) <= LEAK, 8000);
	await setSun(page, SUN, sunI);
	console.log(`MEASURE ${label} sun on  outside ${JSON.stringify(outOn)} inside ${JSON.stringify(inOn)}`);
	console.log(`MEASURE ${label} sun off outside ${JSON.stringify(outOff)} inside ${JSON.stringify(inOff)}`);
	const seen = (/** @type {Record<string, number>} */ o) => Object.values(o).length > 0 && Object.values(o).every((x) => x >= 0);
	h.check(seen(outOn) && seen(inOn) && seen(outOff) && seen(inOff), `${n}.0 ${label}: every named region is on the frame`);
	const g = outOn.G - outOff.G;
	h.check(g >= LIT, `${n}.1 ${label}: open ground is lit by the sun (sun adds ${g.toFixed(1)} luma, at least ${LIT})`);
	const leak = Math.max(...['D1', 'D2', 'D3'].map((k) => Math.abs((inOn[k] ?? 999) - (inOff[k] ?? 0))));
	h.check(leak <= LEAK, `${n}.2 ${label}: the sealed room's floor gets nothing from the sun (sun on vs off: ${leak.toFixed(1)} luma, at most ${LEAK})`);
	const w = inOn.W - inOff.W;
	h.check(w >= LIT, `${n}.3 ${label}: the window's patch on the floor is lit (sun adds ${w.toFixed(1)} luma, at least ${LIT})`);
	const cube = outOn.C_L - outOn.C_S;
	h.check(cube >= DARKER, `${n}.4 ${label}: the shadow under the cube (${outOn.C_S} vs ${outOn.C_L} beside it, at least ${DARKER} darker)`);
	const far = outOn.F_L - outOn.F_S;
	h.check(far >= DARKER, `${n}.5 ${label}: the far caster's shadow is there, 11 m down it (${outOn.F_S} vs ${outOn.F_L} beside it, at least ${DARKER} darker)`);
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 800 } },
		// reflections and global light off: the sun and its shadow maps alone (PC d3d11 slots cannot build them either)
		storage: { cinematicView: JSON.stringify({ on: true, quality: 'high', reflections: 'off', globalLight: 'off' }) }
	});
	const page = A.page;
	await page.waitForFunction(() => !!window.__tp?.test.v1?.environment?.editRigComponent && !!window.__tp?.test.v1?.orbitControls, null, { timeout: 120000 });
	const offered = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view is not offered here (no WebGPU)');
	await h.webgpuPremise(page);
	await page.evaluate(() => window.__tp.test.v1.qualityGovernor?.keepFullQuality?.());
	const mode = () =>
		page.evaluate(() => {
			/** @type {any} */ let s;
			window.__tp.test.v1.cinematicState.cinematicState.subscribe((/** @type {any} */ v) => (s = v))();
			return s.mode;
		});
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(mode, (m) => m === 'on', 'the Cinematic view is on before the scene is built', 120000);
	console.log(`INFO three r${await page.evaluate(() => window.__tp.test.v1.THREE.REVISION)}`);

	// ---- the scene, built while the Cinematic view is on ----
	await page.evaluate(() => window.__tp.test.v1.environment.setSceneShadowLevel('soft'));
	await setSun(page, SUN);
	const uuids = await page.evaluate(async (objs) => {
		const r = await window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: objs });
		return (r.created ?? []).map((/** @type {any} */ c) => c.uuid);
	}, OBJECTS);
	h.check(uuids.length === OBJECTS.length, `0.1 the scene is built (${uuids.length}/${OBJECTS.length} objects)`);
	const sunI = await sunIntensity(page);
	await sleep(3000);

	// ---- 1. the Cinematic view ----
	console.log('--- 1. the Cinematic view (Soft) ---');
	await rows(page, 'cinematic', '1', 'cinematic', sunI);
	// 1.6 the sun moves while the view is on: the cube's shadow swings from east (C_S) to south (C_S2)
	await setSun(page, SUN2, sunI);
	const moved = await settle(page, 'cinematic', OUTSIDE, (s) => s.C_S - s.C_S2 >= DARKER);
	await shot(page, 'cinematic-sun2-outside');
	await setSun(page, SUN, sunI);
	const back = await settle(page, 'cinematic', OUTSIDE, (s) => s.C_S2 - s.C_S >= DARKER);
	console.log(`MEASURE cinematic sun2 ${JSON.stringify(moved)} back ${JSON.stringify(back)}`);
	h.check(moved.C_S - moved.C_S2 >= DARKER, `1.6a the sun moved north while the view is on: the cube's shadow is south of it (${moved.C_S2} vs ${moved.C_S} east)`);
	h.check(back.C_S2 - back.C_S >= DARKER, `1.6b the sun back in the west: the shadow is east again (${back.C_S} vs ${back.C_S2} south)`);

	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(mode, (m) => m === 'off', 'the Cinematic view is off', 60000);

	// ---- 2. / 3. the Standard view ----
	for (const [n, level] of /** @type {const} */ ([
		['2', 'basic'],
		['3', 'soft']
	])) {
		console.log(`--- ${n}. the Standard view (${level}) ---`);
		await page.evaluate((l) => window.__tp.test.v1.environment.setSceneShadowLevel(l), level);
		await sleep(2000);
		await rows(page, 'standard', n, `standard-${level}`, sunI);
	}

	await h.finish(browser);
});
