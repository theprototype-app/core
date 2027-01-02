#!/usr/bin/env node
// @ts-nocheck — a probe driver (page.evaluate callbacks run in the browser)
// 36-fb-water F19 — THE PERFORMANCE PROTOCOL for the water / sim scenes this lane changed
// (31 rules: per scene after 10 s, draw calls + triangles per display frame, geometries /
// textures / texture MB, lights + shadow casters, p50/p95 frame ms under CDP CPU x4; run under
// `e2e-slot --exclusive`). Shares the in-page probe with perf-games/perf-levels (perfProbe.cjs).
//
//   APP_URL=... node scripts/perf-water.cjs --dir <scenes repo>/examples [--only pool-party]
//        [--seconds 6] [--out <dir>] [--label after]
//
// Two tiers per scene, each on a FRESH page:
//   desktop — the scene's own look (post stack + AO), water quality High, the simulation running
//             (sims start on load where the scene says so; otherwise P is pressed here);
//   quest   — the headset analogue: post off, Shaded, shadows off, water quality Low (the
//             Quest tier: no pre-pass, points-tier fluid). The Quest budget applies to it:
//             <= 150 draw calls, <= 300k triangles.
// Extra scenes: `pour` (a Water tank with a pour emitter + a spout, both at their defaults) and
// `spill` (the Fluid tank toy with the Honey tank tipped over) — the F16/F17 costs — and
// `tankpool` (49-water W1: the Fluid tank toy standing in a pool whose surface crosses both
// tanks, the Honey tank's emitter + drain on, so a pour lands on the pool every frame).
const path = require('path');
const fs = require('fs');
const h = require('../tests/e2e/helpers.cjs');
const { startRecorder, readScene } = require('./perfProbe.cjs');
const os = require('os');

const argv = process.argv.slice(2);
const arg = (/** @type {string} */ name, /** @type {any} */ fallback) => {
	const i = argv.indexOf('--' + name);
	return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const DIR = arg('dir', path.resolve(__dirname, '../../scenes-lane-36-fb-water/examples'));
const ONLY = String(arg('only', '')).split(',').filter(Boolean);
const SECONDS = Number(arg('seconds', '6'));
const SETTLE = Number(arg('settle', '10'));
const OUT = arg('out', path.join(os.homedir(), '.code/lanes-30/after-36/36-fb-water/perf'));
const LABEL = arg('label', 'run');
const SCENES = ['pool-party', 'aquarium', 'island-ocean', 'jelly-room', 'fluid-tank-toy', 'pour', 'spill', 'tankpool'];
const BUDGET = { calls: 150, triangles: 300000 };

h.run(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await h.launch({ args: h.GPU_ARGS });
	/** @type {any[]} */
	const rows = [];
	for (const slug of SCENES.filter((s) => !ONLY.length || ONLY.includes(s))) {
		for (const tier of ['desktop', 'quest']) {
			const P = await h.setupPage(browser, slug + '-' + tier, {
				context: { viewport: { width: 1280, height: 720 } },
				storage: { 'water:quality': tier === 'quest' ? 'low' : 'high' }
			});
			const page = P.page;
			await page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
			const file = path.join(DIR, slug === 'pour' ? 'pool-party' : slug === 'spill' || slug === 'tankpool' ? 'fluid-tank-toy' : slug, 'scene.tpscene');
			const bytes = Array.from(fs.readFileSync(file));
			await page.evaluate(async (arr) => {
				const s = window.__tp?.test.v1;
				const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
				await s.sessions.applySession(payload, { backup: false });
				s.objectActions.deselectObject?.();
			}, bytes);
			await page.waitForTimeout(3000);
			if (slug === 'pour')
				await page.evaluate(() => {
					const st = window.__tp?.test.v1;
					const water = st.addObjects.buildAddChildren(() => [0, 0, 6]).find((g) => g.label === 'Water');
					water.children.find((c) => c.label === 'Water tank').action();
					let g;
					st.objectsGroup.subscribe((v) => (g = v))();
					const tank = g.children[g.children.length - 1];
					tank.position.set(0, 0.6, 6);
					st.waterActions.setObjectPour(tank.uuid, {});
					st.addObjects.buildAddChildren(() => [-3, 0, 6]).find((x) => x.label === 'Water').children.find((c) => c.label === 'Pour').action();
					st.objectActions.deselectObject?.();
				});
			if (slug === 'tankpool')
				await page.evaluate(() => {
					const st = window.__tp?.test.v1;
					let g;
					st.objectsGroup.subscribe((v) => (g = v))();
					const tanks = g.children.filter((o) => o.userData?.fluid);
					const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, mid: 0 };
					for (const t of tanks) {
						t.geometry.computeBoundingBox();
						const b = t.geometry.boundingBox.clone().applyMatrix4(t.matrixWorld);
						box.minX = Math.min(box.minX, b.min.x);
						box.maxX = Math.max(box.maxX, b.max.x);
						box.minZ = Math.min(box.minZ, b.min.z);
						box.maxZ = Math.max(box.maxZ, b.max.z);
						box.mid += (b.min.y + b.max.y) / 2 / tanks.length;
					}
					const w = box.maxX - box.minX + 1, d = box.maxZ - box.minZ + 1;
					const pool = st.addObjects.spawnAtPoint(`/create Box ${w.toFixed(2)} ${box.mid.toFixed(2)} ${d.toFixed(2)}`, [(box.minX + box.maxX) / 2, box.mid / 2, (box.minZ + box.maxZ) / 2]);
					st.waterActions.makeWater(pool, 'pool');
					const honey = g.getObjectByName('Honey tank') ?? tanks[0];
					st.sim.setFluidFor(honey.uuid, { emitter: { on: true, rate: 700, speed: 2 }, drain: { on: true, rate: 900, radius: 0.2 } });
					st.objectActions.deselectObject?.();
				});
			if (tier === 'quest')
				await page.evaluate(() => {
					const s = window.__tp?.test.v1;
					s.viewportOverrides.setRenderLayer('post', false);
					s.viewMode.set('shaded');
					s.lightParams.shadowQuality.set('off');
				});
			const running = await page.evaluate(() => new Promise((r) => window.__tp.test.v1.physics.simulating.subscribe(r)()));
			if (!running) await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
			if (slug === 'spill')
				await page.evaluate(() => {
					let g;
					window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
					const t = g.getObjectByName('Honey tank');
					t.rotation.z = -1.9;
					t.updateMatrixWorld(true);
				});
			const cdp = await page.context().newCDPSession(page);
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
			await page.waitForTimeout(SETTLE * 1000);
			await page.evaluate(startRecorder);
			await page.waitForTimeout(SECONDS * 1000);
			const r = await page.evaluate(readScene);
			const extra = await page.evaluate(() => ({
				drops: window.__tp.test.v1.sim.totalDropCount?.() ?? null,
				fluid: window.__tp.test.v1.sim.fluidDebug().map((t) => t.count),
				// 49-water W1: the solver's own ms per step (worker), and what landed on a pool
				fluidMs: window.__tp.test.v1.sim.fluidDebug().map((t) => t.ms),
				landed: window.__tp.test.v1.sim.fluidDebug().reduce((a, t) => a + (t.landed ?? 0), 0),
				water: window.__tp.test.v1.waterRuntime.waterDebug?.().drawCalls ?? null
			}));
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
			rows.push({ slug, tier, ...r, ...extra });
			console.log(`${slug.padEnd(15)} ${tier.padEnd(7)} calls ${String(r.medianCalls).padStart(4)} (max ${r.maxCalls})  tris ${r.medianTriangles}  p50 ${r.p50?.toFixed(1)} p95 ${r.p95?.toFixed(1)} ms  geo ${r.geometries} tex ${r.textures} (${r.textureMB} MB)  lights ${r.lights}/${r.castLights}  drops ${extra.drops}`);
			await P.ctx.close();
		}
	}
	const md = [
		`# Perf protocol — 36-fb-water (${LABEL}, ${new Date().toISOString().slice(0, 16)})`,
		'',
		`CPU x4, 1280x720, ${SETTLE} s settle + ${SECONDS} s recorded, simulation running. calls / triangles = median per display frame (every render pass summed). Quest budget ${BUDGET.calls} calls / ${BUDGET.triangles / 1000}k triangles applies to the quest rows.`,
		'',
		'| scene | tier | calls (max) | triangles | p50 / p95 ms | geometries | textures (MB) | lights / shadow | drops | fluid particles | solver ms/step | landed on a pool | budget |',
		'|---|---|---|---|---|---|---|---|---|---|---|---|---|',
		...rows.map(
			(r) =>
				`| ${r.slug} | ${r.tier} | ${r.medianCalls} (${r.maxCalls}) | ${r.medianTriangles} | ${r.p50?.toFixed(1)} / ${r.p95?.toFixed(1)} | ${r.geometries} | ${r.textures} (${r.textureMB}) | ${r.lights} / ${r.castLights} | ${r.drops ?? ''} | ${r.fluid.join(' + ') || ''} | ${(r.fluidMs ?? []).join(' + ')} | ${r.landed ?? ''} | ${r.tier === 'quest' ? (r.medianCalls <= BUDGET.calls && r.medianTriangles <= BUDGET.triangles ? 'OK' : '**OVER**') : ''} |`
		),
		''
	].join('\n');
	fs.writeFileSync(path.join(OUT, `perf-${LABEL}.md`), md);
	fs.writeFileSync(path.join(OUT, `perf-${LABEL}.json`), JSON.stringify(rows, null, 1));
	console.log(md);
	await h.finish(browser);
});
