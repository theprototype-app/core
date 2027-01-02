#!/usr/bin/env node
// late-joiner-big-scene-meshes-slow: a late joiner of the Tavern template (354 kit pieces from 60 pack files, 2 lights,
// 5 animated imports; 419 meshes) holds every mesh the host holds soon after its link opens.
//
// The scene is TAVERN_TPSCENE (else SCENES_DIR's or the sibling scenes checkout's templates/tavern-interior); its kit
// pieces come from PACKS_DIR (a local packs checkout) through a route, so the public CDN is not part of the measure.
// FIXTURE MISSING without either. Knobs:
//   CPU (default 1)        CDP throttle on B's main thread for the measured join
//   LJT_MAX_MS (20000)     the bound on "B holds every mesh" from its link opening
//   LJT_MBPS (0 = off)     the route answers each pack file no faster than this many megabits a second (one shared
//                          pipe), to stand in for a download
//   LJT_HOST_DRAWS=1       the host keeps DRAWING during the measured join. By default it stops (its session keeps
//                          running): the two pages share one machine and, in a headless browser, one software-GL GPU
//                          process, so the host's frames queue ahead of every GL call the joiner makes (measured: 54 s
//                          against 9 s); a real host is another device. With it set the time row reports, ungated.
//   LJT_CDN=1              no route: the pieces come from the public CDN (a measurement, never a gate)
// Prints LJT-METRIC {...}: the arrival curve (stubs, filled pieces, meshes per second), the pack files' fetch window,
// long tasks.
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const CPU = Number(process.env.CPU || 1);
const MAX_MS = Number(process.env.LJT_MAX_MS || 20000);
const MBPS = Number(process.env.LJT_MBPS || 0);
const CDN = process.env.LJT_CDN === '1';
const HOST_QUIET = process.env.LJT_HOST_DRAWS !== '1';
const PROFILE = process.env.PROFILE === '1';
const PROFILE_HOST = process.env.PROFILE_HOST === '1';
const PROFILE_DEPTH = Number(process.env.PROFILE_DEPTH || 3);
const PACKS_DIR = process.env.PACKS_DIR || '';
const TAVERN = [
	process.env.TAVERN_TPSCENE,
	process.env.SCENES_DIR && path.join(process.env.SCENES_DIR, 'templates/tavern-interior/scene.tpscene'),
	path.resolve(__dirname, '../../../scenes/templates/tavern-interior/scene.tpscene')
].find((p) => p && fs.existsSync(p));

/** one shared pipe: each body is answered when the bytes before it and its own have "arrived" at MBPS */
let pipeFreeAt = 0;
const served = [];
const packsRoute = [
	'**/cdn.jsdelivr.net/**',
	async (route) => {
		const m = route.request().url().match(/\/theprototype-app\/packs@[^/]+\/(.*)$/);
		if (m && PACKS_DIR) {
			const file = path.join(PACKS_DIR, decodeURIComponent(m[1]));
			if (fs.existsSync(file)) {
				const body = fs.readFileSync(file);
				if (MBPS > 0) {
					const now = Date.now();
					pipeFreeAt = Math.max(pipeFreeAt, now) + (body.length * 8) / (MBPS * 1000);
					await new Promise((r) => setTimeout(r, pipeFreeAt - now));
				}
				served.push([Date.now(), body.length, m[1]]);
				return route.fulfill({ body, headers: { 'access-control-allow-origin': '*', 'content-type': 'model/gltf-binary' } });
			}
		}
		return route.continue();
	}
];

/** PROFILE=1: B's CPU profile over the join: top self times, then every busy sample charged to its outermost app
 * frames (a frame's render, a message handler, a timer) @param {any} profile */
function printProfile(profile) {
	const byId = new Map(profile.nodes.map((n) => [n.id, n]));
	const parent = new Map();
	for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
	const self = new Map();
	const roots = new Map();
	const dt = profile.timeDeltas;
	const label = (f) => `${f.functionName || '(anon)'}@${String(f.url).split('/').pop().split('?')[0]}:${f.lineNumber + 1}`;
	for (let i = 0; i < profile.samples.length; i++) {
		const n = byId.get(profile.samples[i]);
		const ms = (dt[i] ?? 0) / 1000;
		const name = n.callFrame.functionName || '(anon)';
		self.set(label(n.callFrame), (self.get(label(n.callFrame)) ?? 0) + ms);
		if (name === '(idle)' || name === '(program)' || name === '(garbage collector)') continue;
		const chain = [];
		for (let cur = n.id, d = 0; cur !== undefined && d < 120; cur = parent.get(cur), d++) {
			const f = byId.get(cur).callFrame;
			if (f.url) chain.push(label(f));
		}
		const key = chain.length ? chain.slice(-PROFILE_DEPTH).reverse().join(' > ') : '(native) ' + name;
		roots.set(key, (roots.get(key) ?? 0) + ms);
	}
	const total = [...self.values()].reduce((a, b) => a + b, 0);
	console.log(`PROFILE total ${Math.round(total)} ms`);
	for (const [k, ms] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 35)) console.log(`  ${String(Math.round(ms)).padStart(6)} ms  ${k}`);
	console.log('PROFILE by task:');
	for (const [k, ms] of [...roots.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(`  ${String(Math.round(ms)).padStart(6)} ms  ${k.slice(0, 300)}`);
}

const state = (page) =>
	page.evaluate(() => {
		const s = /** @type {any} */ (window).__tp?.test.v1;
		/** @type {any} */ let g, pending;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.packRefs.packRefsPending.subscribe((v) => (pending = v))();
		let refs = 0, hollow = 0, meshes = 0, tops = 0;
		tops = g.children.length;
		g.traverse((n) => {
			if (n.userData?.packRef) refs++;
			if (n.userData?.packStub) hollow++;
			if (n.isMesh) meshes++;
		});
		return { tops, refs, hollow, pending, meshes, marker: !!g.getObjectByName('Balcony stairs') };
	});

h.run(async () => {
	if (!TAVERN) h.fixtureMissing('no tavern-interior scene (TAVERN_TPSCENE or SCENES_DIR/templates/tavern-interior)');
	if (!CDN && (!PACKS_DIR || !fs.existsSync(path.join(PACKS_DIR, 'architecture-kit'))))
		h.fixtureMissing(`a local packs checkout for the kit pieces (PACKS_DIR=${PACKS_DIR || 'unset'})`);
	const browser = await h.launch();
	const opts = CDN ? {} : { route: packsRoute };
	const A = await h.setupPage(browser, 'A', opts);
	await A.page.evaluate(
		async (arr) => {
			const s = /** @type {any} */ (window).__tp?.test.v1;
			const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
			await s.sessions.applySession(payload, { backup: false });
		},
		Array.from(fs.readFileSync(TAVERN))
	);
	const ready = (r) => r && r.marker && r.refs > 80 && r.hollow === 0 && r.pending === 0;
	await h.eventually(() => state(A.page), ready, 'premise: the Tavern loads on the host, every kit piece filled', 120000);
	// the animated imports land after the kit pieces: wait until the host's mesh count holds still
	let host = await state(A.page);
	for (let same = 0; same < 4; ) {
		await A.page.waitForTimeout(500);
		const now = await state(A.page);
		same = now.meshes === host.meshes ? same + 1 : 0;
		host = now;
	}
	h.check(host.meshes >= 400, `premise: the host holds the Tavern's meshes (${host.meshes} meshes, ${host.refs} kit pieces, ${host.tops} top objects)`);

	const B = await h.setupPageQuiet(browser, 'B', [A], opts);
	const cdp = await B.page.context().newCDPSession(B.page);
	await B.page.evaluate((want) => {
		const w = /** @type {any} */ (window);
		const r = (w.__ljt = { on: false, t0: 0, conn: -1, firstStub: -1, allStubs: -1, firstFill: -1, allFilled: -1, all: -1, curve: [], longtasks: [], frames: 0, have: null });
		new PerformanceObserver((l) => {
			if (r.on) for (const e of l.getEntries()) r.longtasks.push([Math.round(e.startTime - r.t0), Math.round(e.duration)]);
		}).observe({ type: 'longtask', buffered: false });
		const v1 = w.__tp.test.v1;
		const tick = () => {
			if (r.on && r.all < 0) {
				r.frames++;
				/** @type {any} */ let g, p;
				v1.objectsGroup.subscribe((v) => (g = v))();
				let refs = 0, hollow = 0, meshes = 0;
				g.traverse((n) => {
					if (n.userData?.packRef) refs++;
					if (n.userData?.packStub) hollow++;
					if (n.isMesh) meshes++;
				});
				const t = Math.round(performance.now() - r.t0);
				if (r.conn < 0) {
					v1.peers.subscribe((v) => (p = v))();
					if (Object.values(p?.connections ?? {}).some((c) => c?.open)) r.conn = t;
				}
				if (refs > 0 && r.firstStub < 0) r.firstStub = t;
				if (refs >= want.refs && r.allStubs < 0) r.allStubs = t;
				if (refs - hollow > 0 && r.firstFill < 0) r.firstFill = t;
				if (refs >= want.refs && hollow === 0 && r.allFilled < 0) r.allFilled = t;
				if (meshes >= want.meshes && hollow === 0) r.all = t;
				let gap = 0;
				v1.qualityGovernor?.ingestDrawGap?.subscribe?.((x) => (gap = x))();
				r.maxGap = Math.max(r.maxGap ?? 0, gap);
				if (gap > 0 && r.gapAt === undefined) r.gapAt = t;
				// LJT_DEBUG: what the governor reads, twice a second: [t, a load job runs, refillLeft, loadingLeft, gap]
				if (t - (r.dbgAt ?? -1e9) >= 500) {
					r.dbgAt = t;
					let m;
					v1.sceneBudget?.sceneMetrics?.subscribe?.((x) => (m = x))();
					(r.dbg ??= []).push([t, v1.sceneLoader?.loading?.() ? 1 : 0, m?.refillLeft ?? -1, m?.loadingLeft ?? -1, gap].join(':'));
				}
				const key = refs + '/' + hollow + '/' + meshes;
				if (key !== r.have) r.curve.push([t, refs, refs - hollow, meshes]);
				r.have = key;
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}, host);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
	if (PROFILE) {
		await cdp.send('Profiler.enable');
		await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
		await cdp.send('Profiler.start');
	}
	const cdpA = PROFILE_HOST ? await A.page.context().newCDPSession(A.page) : null;
	if (cdpA) {
		await cdpA.send('Profiler.enable');
		await cdpA.send('Profiler.setSamplingInterval', { interval: 500 });
	}
	await (await h.openDial(B.page)).fill(A.id);
	await B.page.getByRole('button', { name: 'Connect', exact: true }).click();
	await h.approveButton(A.page).waitFor({ timeout: 30000 });
	await B.page.evaluate(() => { const r = /** @type {any} */ (window).__ljt; r.on = true; r.t0 = performance.now(); });
	served.length = 0;
	const t0 = Date.now();
	if (cdpA) await cdpA.send('Profiler.start');
	await h.approveButton(A.page).click();
	// after the click: a page that draws no frame cannot be clicked
	if (HOST_QUIET) await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.overloadGuard.pauseRendering('e2e: the joiner is measured'));
	// a diagnostic wait, not the gate: the row below reads the time
	const deadline = Date.now() + Math.max(90000, MAX_MS * 3);
	/** @type {any} */ let r;
	for (;;) {
		r = await B.page.evaluate(() => /** @type {any} */ (window).__ljt);
		if (r.all >= 0 || Date.now() > deadline) break;
		await B.page.waitForTimeout(250);
	}
	if (cdpA) {
		console.log('HOST profile (approval to the end of the join):');
		printProfile((await cdpA.send('Profiler.stop')).profile);
	}
	if (PROFILE) printProfile((await cdp.send('Profiler.stop')).profile);
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
	if (HOST_QUIET) await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.overloadGuard.resumeRendering());
	const end = await state(B.page);
	const gl = await B.page.evaluate(() => {
		/** @type {any} */ let r;
		/** @type {any} */ (window).__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		const g = r?.getContext?.();
		const ext = g?.getExtension('WEBGL_debug_renderer_info');
		return ext ? String(g.getParameter(ext.UNMASKED_RENDERER_WEBGL)).slice(0, 80) : 'unknown';
	});
	const perSecond = {};
	for (const [t, refs, filled, meshes] of r.curve) perSecond[Math.floor(t / 1000)] = `${refs}/${filled}/${meshes}`;
	const lt = r.longtasks.map((x) => x[1]);
	const metric = {
		cpu: CPU,
		mbps: MBPS,
		cdn: CDN,
		hostQuiet: HOST_QUIET,
		gl,
		host: { meshes: host.meshes, refs: host.refs },
		connMs: r.conn,
		firstStubMs: r.firstStub,
		allStubsMs: r.allStubs,
		firstFillMs: r.firstFill,
		allFilledMs: r.allFilled,
		allMs: r.all,
		// what the row gates: from the joiner's link opening
		applyMs: r.all >= 0 && r.conn >= 0 ? r.all - r.conn : -1,
		end: { meshes: end.meshes, refs: end.refs, hollow: end.hollow, pending: end.pending },
		files: served.length,
		fileBytes: served.reduce((n, x) => n + x[1], 0),
		firstFileMs: served.length ? served[0][0] - t0 : -1,
		lastFileMs: served.length ? served[served.length - 1][0] - t0 : -1,
		longtasks: lt.length,
		longtaskSumMs: lt.reduce((a, b) => a + b, 0),
		maxLongtaskMs: lt.length ? Math.max(...lt) : 0,
		frames: r.frames,
		// the governor's draw gap while the scene lands: its largest value and when it first engaged
		maxDrawGap: r.maxGap ?? -1,
		drawGapAtMs: r.gapAt ?? -1,
		// per second after the approval: stubs / filled pieces / meshes
		curve: Object.entries(perSecond).map(([k, v]) => k + 's:' + v).join(' ')
	};
	console.log('LJT-METRIC ' + JSON.stringify(metric));
	if (process.env.LJT_DEBUG === '1') console.log('LJT-DEBUG t:loading:refillLeft:loadingLeft:gap ' + (r.dbg ?? []).join(' '));
	if (process.env.LJT_LONGTASKS === '1') console.log('LJT-LONGTASKS ' + r.longtasks.map((x) => x.join(':')).join(' '));
	h.check(end.refs === host.refs && end.hollow === 0, `every kit piece reached the joiner and is filled (${end.refs} of ${host.refs}, ${end.hollow} hollow)`);
	h.check(end.meshes === host.meshes, `the joiner holds every mesh the host holds (${end.meshes} of ${host.meshes})`);
	if (CDN || !HOST_QUIET) console.log(`  (${CDN ? 'LJT_CDN=1' : 'LJT_HOST_DRAWS=1'}: the time is reported, not gated: ${metric.applyMs} ms from the link)`);
	else
		h.check(
			metric.applyMs >= 0 && metric.applyMs <= MAX_MS,
			`the joiner holds all ${host.meshes} meshes within ${MAX_MS} ms of its link opening, at CPU x${CPU} (${metric.applyMs} ms; link ${r.conn} ms, all stubs ${r.allStubs} ms, last file ${metric.lastFileMs} ms)`
		);
	await h.finish(browser);
});
