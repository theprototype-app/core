// 106 release gate — OLD SCENES ARE UNCHANGED. Ten shipped scenes saved before 106 (the scenes CDN, format-2) load on
// this build (A) and on the release before it (B, BASE_URL) at the same camera pose and canvas size, and must:
//   · read as Basic: no shadowLevel in the environment, drawn level Basic, the Soft / Far chunk never loaded;
//   · draw the same shadows: every casting light with the same type / shadow class / map size / radius / frustum;
//   · cost no more: no more draw calls and triangles for one frame (fewer is the shadow-map saving), within what the scene itself varies between two
//     frames of one page (particles, streamed LODs), and no shader program on A that B lacks (the deterministic part
//     of "cost"; the frame times are printed beside them, not gated: they are noise on a shared box);
//   · be pixel-identical: on every pixel that holds still on BOTH pages (A drawn twice, B drawn twice: within 2/255),
//     at most 0.1 % of them differ between A and B by more than 2/255 in any channel. Water, particles and clocks
//     move and run on each page's own clock, so the moving pixels are compared only against the frame-to-frame
//     floor (printed). The scene is drawn by renderer.render (shadows, no post: the contact pass is checked as data
//     instead — the drawn level never asks for it).
//
//   BASE_URL=https://localhost:7200/ (a v1.74.0 tree)
//   APP_URL=https://theprototype.app:7201/ e2e-slot --dev $PWD 7201 -- env BASE_URL=... node tests/e2e/shadow-identity-106.test.cjs
// env: SCENES (comma list of slugs, default the ten below), E2E_GPU=1 for a GPU slot.
const h = require('./helpers.cjs');

const BASE_URL = process.env.BASE_URL || '';
const SCENES = (
	process.env.SCENES ||
	'product-shot,castle-courtyard,forest-clearing,tavern-interior,wizards-tower,market-square,film-set,level-blockout,architecture-shell,island-ocean'
)
	.split(',')
	.filter(Boolean);
const VIEW = { width: 1280, height: 720 };
const TOL = 0.001;
// EXPECTED CHANGE (claude:2 ruling): the sun map keeps its depth span (far - near, the casters it reaches), so
// shadows that the old far plane clipped now draw. Measured A vs B on still pixels: forest-clearing 0.14 %,
// market-square 0.29 %. These two scenes alone may differ by that; every other scene keeps TOL.
const EXPECTED_SHARE = { 'forest-clearing': 0.0015, 'market-square': 0.003 };

/**
 * 103-int-1 (claude:9 Q8 ruling for #640): LAND ONLY — the A vs B share on pixels that hold still on both pages AND
 * where the base agrees with ITSELF (B vs a third base page C within 2/255), so the water's own base-vs-base spread is
 * masked out. island-ocean's land must be <= TOL. @param {...Uint8Array} px a1, a2, b1, b2, b3, c1
 */
function landDiff(a1, a2, b1, b2, b3, c1) {
	const near = (x, y, i) =>
		Math.abs(x[i] - y[i]) <= 2 &&
		Math.abs(x[i + 1] - y[i + 1]) <= 2 &&
		Math.abs(x[i + 2] - y[i + 2]) <= 2;
	let land = 0;
	let n = 0;
	for (let i = 0; i < a1.length; i += 4) {
		if (!near(a1, a2, i) || !near(b1, b2, i) || !near(b3, c1, i)) continue;
		land++;
		if (!near(a1, b1, i)) n++;
	}
	return { share: land ? n / land : 1, land: land / (a1.length / 4) };
}
/** scenes gated on LAND ONLY instead of the control rule (comma list) */
const LAND_ONLY = (process.env.LAND_ONLY ?? 'island-ocean').split(',').filter(Boolean);

/** page side: load a shelf scene by slug (templates / examples / games), settle, return its camera pose */
const loadScene = (page, slug) =>
	page.evaluate(async (slug) => {
		const s = window.__tp?.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

		s.sceneSwitch?.modulesOnOpen?.set('keep');
		let ok = 'not tried';
		for (let i = 0; i < 3 && ok !== true; i++) {
			try {
				const T = s.sceneTemplates;
				await T.loadTemplatesIndex(true);
				const list = [...read(T.templates), ...read(T.examples), ...(T.games ? read(T.games) : [])];
				const e = list.find((x) => x.slug === slug);
				ok = !e ? 'no scene ' + slug : (await T.loadRemoteScene(e)) === true ? true : 'load failed';
			} catch (err) {
				ok = 'threw ' + String(err && err.message);
			}
			if (ok !== true) {
				document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
				await sleep(4000);
			}
		}
		// settled = the object count AND the drawn triangles hold for three reads 2 s apart (a shelf scene adds its
		// objects first and streams their meshes after: the count alone settles while the castle is still 7 calls)
		const r = read(s.globalRenderer);
		const sc = read(s.globalScene);
		const cam0 = read(s.globalCamera);
		let last = '';
		let same = 0;
		let c = 0;
		for (let i = 0; i < 60 && same < 2; i++) {
			c = 0;
			read(s.objectsGroup)?.traverse(() => c++);
			r.setRenderTarget(null);
			r.render(sc, cam0);
			// the rig sun's frustum too: it refits to the scene's radius after the meshes land (castle: 30 -> 75 m)
			const sun = sc.getObjectByName('env-rig-sun');
			const fit = sun?.shadow?.camera
				? +(sun.shadow.camera.right - sun.shadow.camera.left).toFixed(1)
				: 0;
			const key = c + '|' + r.info.render.triangles + '|' + fit;
			same = key === last && c > 0 ? same + 1 : 0;
			last = key;
			await sleep(2000);
		}
		const lastCount = c;
		await sleep(2000);
		// hold the governor at full quality: the two pages must not step differently
		s.qualityGovernor?.keepFullQuality?.();
		const cam = read(s.globalCamera);
		return {
			ok,
			objects: lastCount,
			settled: last,
			pose: { p: cam.position.toArray(), q: cam.quaternion.toArray() }
		};
	}, slug);

/** page side: auto LOD off. Its coarse levels are built in a worker on each page's own clock, so the two pages drew
 * different levels of one mesh (castle: 128 vs 88 calls, 0.76 vs 0.96 M triangles, 7 % of pixels) for a reason
 * that is not this lane's. Off on both, each draws the full meshes. Dev servers serve the app's own module. */
const autoLodOff = (page) =>
	page.evaluate(async () => {
		try {
			const m = await import(/* @vite-ignore */ '/src/lib/lod.js');
			m.lodEnabled.set(false);
			return true;
		} catch (e) {
			return String(e && e.message);
		}
	});

/** page side: measure the scene bounds now and re-apply the environment. The rig sun refits only when the bounds
 * sweep (every 2.5 s) sees the radius move by more than 1 m, so where it ends up depends on when each page's
 * meshes streamed in (castle: A fitted 75 m, B still 30 m; wizards-tower 61.96 vs 61.21). That is v1.74.0's code
 * on both pages, so both refit from the same settled scene before anything is compared. */
const refit = (page) =>
	page.evaluate(async () => {
		try {
			const b = await import(/* @vite-ignore */ '/src/lib/sceneBounds.js');
			b.refreshSceneBounds();
			const e = await import(/* @vite-ignore */ '/src/lib/environment.js');
			e.applyEnvironment();
			// an ocean moves most of its frame (island-ocean: ~59 % frame to frame), and two pages never sample its
			// clock at one instant, so A vs B differed on the few "still" pixels by more than v1.74.0 differs from
			// ITSELF (measured 0.38 %). Hold the water clock at one time on both pages: test/evidence hook, both builds.
			try {
				const w = await import(/* @vite-ignore */ '/src/lib/water/waterRuntime.js');
				w.freezeWaterClock?.(120);
			} catch {
				/* no water module: nothing to hold */
			}
			const sun =
				window.__tp?.test.v1 &&
				(() => {
					let v;
					window.__tp.test.v1.globalScene.subscribe((x) => (v = x))();
					return v;
				})()?.getObjectByName('env-rig-sun');
			const c = sun?.shadow?.camera;
			return { radius: +b.sceneRadius().toFixed(2), fit: c ? +(c.right - c.left).toFixed(2) : 0 };
		} catch (err) {
			return { error: String(err && err.message) };
		}
	});

/** page side: wait again until A holds still (it kept streaming while B loaded) */
const loadSettleOnly = (page) =>
	page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const r = read(s.globalRenderer);
		const sc = read(s.globalScene);
		const cam = read(s.globalCamera);
		let last = '';
		for (let i = 0, same = 0; i < 30 && same < 2; i++) {
			r.setRenderTarget(null);
			r.render(sc, cam);
			const sun = sc.getObjectByName('env-rig-sun');
			const key =
				r.info.render.triangles + '|' + (sun?.shadow?.camera ? sun.shadow.camera.right : 0);
			same = key === last ? same + 1 : 0;
			last = key;
			await new Promise((res) => setTimeout(res, 2000));
		}
		return last;
	});

/** page side: pin the pose, draw one frame, describe it and read its pixels (grey-level-preserving downscale off) */
const frame = (page, pose) =>
	page.evaluate((pose) => {
		const s = window.__tp?.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const r = read(s.globalRenderer);
		const scene = read(s.globalScene);
		const cam = read(s.globalCamera);
		cam.position.fromArray(pose.p);
		cam.quaternion.fromArray(pose.q);
		cam.updateMatrixWorld(true);
		r.setRenderTarget(null);
		r.render(scene, cam);
		const t0 = performance.now();
		r.render(scene, cam);
		const info = {
			calls: r.info.render.calls,
			tris: r.info.render.triangles,
			programs: r.info.programs?.length ?? null
		};
		// the programs THIS frame draws the scene with (material -> its current program), by full cache key. Not
		// r.info.programs: that is every program still alive, and when a page frees the last scene's ones is its own
		// timing (chain 5: the same names, "A only" on every scene)
		const used = new Map();
		scene.traverse((o) => {
			if (!o.visible || !o.material) return;
			for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
				const pr = r.properties.get(m)?.currentProgram;
				if (pr) used.set(String(pr.cacheKey), pr.name || m.type);
			}
		});
		const progs = [...used].map(([key, name]) => [name, key]);
		const w = 320,
			hh = 180;
		const k = document.createElement('canvas');
		k.width = w;
		k.height = hh;
		const x = k.getContext('2d', { willReadFrequently: true });
		x.imageSmoothingEnabled = false;
		x.drawImage(r.domElement, 0, 0, w, hh);
		const ms = performance.now() - t0;
		const px = Array.from(x.getImageData(0, 0, w, hh).data);
		const lights = [];
		scene.traverse((o) => {
			if (!o.isLight || !o.castShadow || !o.visible) return;
			const sh = o.shadow;
			const c = sh?.camera;
			lights.push(
				[
					o.isSunLight ? 'sun' : o.type,
					o.name,
					sh?.constructor?.name,
					sh?.mapSize?.x,
					sh?.mapSize?.y,
					sh?.radius,
					c?.isOrthographicCamera ? +(c.right - c.left).toFixed(2) : 'p',
					c ? +(c.far - c.near).toFixed(2) : null
				].join('|')
			);
		});
		lights.sort();
		const env = read(s.environment.environment);
		return {
			info,
			progs,
			ms: +ms.toFixed(1),
			px,
			lights,
			shadowLevel: env.shadowLevel ?? null,
			drawn: s.environment.drawnSceneShadowLevel
				? s.environment.drawnSceneShadowLevel()
				: 'n/a (base)',
			loaded: s.environment.shadowLevelsLoadedForTest
				? s.environment.shadowLevelsLoadedForTest()
				: 'n/a (base)',
			// the contact pass is added by the drawn level only (absent on the base release)
			contactInPost: s.lightParams?.contactShadowsWanted
				? read(s.lightParams.contactShadowsWanted)
				: false,
			shadowMapOn: r.shadowMap.enabled
		};
	}, pose);

/** share of pixels where any channel differs by more than 2 */
function diff(a, b) {
	if (a.length !== b.length) return 1;
	let n = 0;
	for (let i = 0; i < a.length; i += 4)
		if (
			Math.abs(a[i] - b[i]) > 2 ||
			Math.abs(a[i + 1] - b[i + 1]) > 2 ||
			Math.abs(a[i + 2] - b[i + 2]) > 2
		)
			n++;
	return n / (a.length / 4);
}
/** on the pixels that hold still on both pages (a1 ~ a2 and b1 ~ b2): the share where A and B differ; and that share of the frame */
function stillDiff(a1, a2, b1, b2) {
	const near = (x, y, i) =>
		Math.abs(x[i] - y[i]) <= 2 &&
		Math.abs(x[i + 1] - y[i + 1]) <= 2 &&
		Math.abs(x[i + 2] - y[i + 2]) <= 2;
	let still = 0;
	let n = 0;
	for (let i = 0; i < a1.length; i += 4) {
		if (!near(a1, a2, i) || !near(b1, b2, i)) continue;
		still++;
		if (!near(a1, b1, i)) n++;
	}
	return { share: still ? n / still : 1, still: still / (a1.length / 4) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

h.run(async () => {
	if (!BASE_URL) {
		h.fixtureMissing('BASE_URL (a server of the release before 106)');
	}
	const browser = await h.launch({ args: process.env.E2E_GPU === '1' ? h.GPU_ARGS : [] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: VIEW } });
	const B = await h.setupPage(browser, 'B', { context: { viewport: VIEW } });
	await B.page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
	await B.page.waitForFunction(
		() => !!window.__tp?.test.v1?.environment && !!window.__tp?.test.v1?.sceneTemplates,
		null,
		{ timeout: 240000 }
	);
	await sleep(4000);
	const lodA = await autoLodOff(A.page);
	const lodB = await autoLodOff(B.page);
	h.check(lodA === true && lodB === true, `auto LOD off on both pages (A ${lodA}, B ${lodB})`);
	const table = [];
	for (const slug of SCENES) {
		const la = await loadScene(A.page, slug);
		const lb = await loadScene(B.page, slug);
		if (la.ok !== true || lb.ok !== true) {
			h.check(false, `${slug}: loads on both (A ${la.ok}, B ${lb.ok})`);
			continue;
		}
		await loadSettleOnly(A.page);
		const ra = await refit(A.page);
		const rb = await refit(B.page);
		console.log(`REFIT ${slug} A ${JSON.stringify(ra)} B ${JSON.stringify(rb)}`);
		await sleep(600);
		const pose = la.pose;
		const a1 = await frame(A.page, pose);
		const b1 = await frame(B.page, pose);
		await sleep(600);
		const a2 = await frame(A.page, pose);
		const b2 = await frame(B.page, pose);
		const floor = Math.max(diff(a1.px, a2.px), diff(b1.px, b2.px));
		const ab = diff(a1.px, b1.px);
		const sd = stillDiff(a1.px, a2.px, b1.px, b2.px);
		table.push({
			slug,
			still: +(sd.still * 100).toFixed(1),
			stillAB: +(sd.share * 100).toFixed(3),
			ab: +(ab * 100).toFixed(3),
			floor: +(floor * 100).toFixed(3),
			callsA: a1.info.calls,
			callsB: b1.info.calls,
			trisA: a1.info.tris,
			trisB: b1.info.tris,
			msA: a1.ms,
			msB: b1.ms
		});
		// what the scene itself varies between two frames of one page
		const varCalls = Math.max(
			Math.abs(a1.info.calls - a2.info.calls),
			Math.abs(b1.info.calls - b2.info.calls)
		);
		const varTris = Math.max(
			Math.abs(a1.info.tris - a2.info.tris),
			Math.abs(b1.info.tris - b2.info.tris)
		);
		const extraOf = (ap, bp) => {
			const bKeys = new Set(bp.map((x) => x[1]));
			return ap
				.filter((x) => !bKeys.has(x[1]))
				.map(([name, key]) => {
					// why: the tokens that differ from B's closest program of the same name
					const ta = key.split(',');
					let best = null;
					for (const [bn, bk] of bp) {
						if (bn !== name) continue;
						const tb = bk.split(',');
						const d = [];
						for (let i = 0; i < Math.max(ta.length, tb.length); i++)
							if (ta[i] !== tb[i])
								d.push(`#${i} ${String(ta[i]).slice(0, 60)} / ${String(tb[i]).slice(0, 60)}`);
						if (!best || d.length < best.length) best = d;
					}
					return `${name} [${best ? best.slice(0, 3).join('; ') : 'no same-name program on B'}]`;
				});
		};
		// a program can differ for a moment (a texture still streaming in on one page compiles its material without
		// the uv define; a pass that drew to a target first): read both again after 5 s and fail only if it persists
		let extra = extraOf(a2.progs, b2.progs);
		let progNote = '';
		if (extra.length) {
			progNote = `; first read A only: ${extra.join(', ')}, read again after 5 s`;
			await sleep(5000);
			const a3 = await frame(A.page, pose);
			const b3 = await frame(B.page, pose);
			extra = extraOf(a3.progs, b3.progs);
			a2.progs = a3.progs;
			b2.progs = b3.progs;
		}
		h.check(
			a1.shadowLevel === null && a1.drawn === 'basic',
			`${slug}: reads as Basic (stored ${a1.shadowLevel}, drawn ${a1.drawn})`
		);
		h.check(a1.loaded === false, `${slug}: the Soft / Far chunk is never loaded (${a1.loaded})`);
		h.check(!a1.contactInPost, `${slug}: no contact-shadow pass in the post stack`);
		h.check(
			a1.shadowMapOn === b1.shadowMapOn,
			`${slug}: shadow map on the same (${a1.shadowMapOn} / ${b1.shadowMapOn})`
		);
		h.check(
			JSON.stringify(a1.lights) === JSON.stringify(b1.lights),
			`${slug}: the same casting lights (${a1.lights.join(' ; ')}${JSON.stringify(a1.lights) === JSON.stringify(b1.lights) ? '' : ' vs ' + b1.lights.join(' ; ')})`
		);
		// mac-shadow-cubes: a COST gate is one-sided. Since a shadow map redraws only when something it shows changed,
		// this build's measured frame (the second of two at a pose nothing moves in) draws no shadow pass where the
		// release before redrew every map: fewer calls and triangles than B is the saving, not a difference
		h.check(
			a1.info.calls - b1.info.calls <= varCalls && a1.info.tris - b1.info.tris <= varTris,
			`${slug}: no more cost, draw calls ${a1.info.calls}/${b1.info.calls}, triangles ${a1.info.tris}/${b1.info.tris} (the scene's own frame-to-frame spread ${varCalls} calls / ${varTris} triangles; frame ${a1.ms} / ${b1.ms} ms, printed only)`
		);
		h.check(
			extra.length === 0,
			`${slug}: the frame draws with no shader program B lacks (${a2.progs.length}/${b2.progs.length} in use${extra.length ? '; A only: ' + extra.join(', ') : ''}${progNote})`
		);
		// CONTROL, only when the plain check misses: a third page of the SAME release as B (C) draws the scene, and
		// B vs C is how far v1.74.0 differs from ITSELF on still pixels. island-ocean measured 0.27-0.38 % base vs base
		// (water clock held: 0.27 %) — over the 0.1 % tolerance with no 106 code in either page. The lane then passes
		// only if it differs from B by no more than B differs from C, plus the tolerance.
		let ctrlNote = '';
		let ctrlOk = false;
		if (sd.still >= 0.2 && sd.share > TOL) {
			// the third page boots with A and B paused (setupPageQuiet): beside two pages drawing the island it
			// took over 90 s on a local slot, and a failed boot is a CONTROL note, not a crash of the whole run
			/** @type {any} */
			let C = null;
			try {
				C = await h.setupPageQuiet(browser, 'C', [A, B], { context: { viewport: VIEW } });
				await C.page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
				await C.page.waitForFunction(
					() => !!window.__tp?.test.v1?.environment && !!window.__tp?.test.v1?.sceneTemplates,
					null,
					{ timeout: 240000 }
				);
				await sleep(4000);
				await autoLodOff(C.page);
				const lc = await loadScene(C.page, slug);
				if (lc.ok === true) {
					await loadSettleOnly(C.page);
					await refit(C.page);
					await sleep(600);
					const c1 = await frame(C.page, pose);
					const b3 = await frame(B.page, pose);
					await sleep(600);
					const c2 = await frame(C.page, pose);
					const b4 = await frame(B.page, pose);
					const ctrl = stillDiff(b3.px, b4.px, c1.px, c2.px);
					ctrlOk = ctrl.still >= 0.2 && sd.share <= ctrl.share + TOL;
					ctrlNote = `; CONTROL base vs base ${(ctrl.share * 100).toFixed(3)} % of ${(ctrl.still * 100).toFixed(1)} % still, the lane may differ by that + ${(TOL * 100).toFixed(1)} %`;
					table[table.length - 1].ctrl = +(ctrl.share * 100).toFixed(3);
					const ld = landDiff(a1.px, a2.px, b1.px, b2.px, b3.px, c1.px);
					table[table.length - 1].land = +(ld.share * 100).toFixed(3);
					ctrlNote += `; LAND ONLY (base self-diff masked) ${(ld.share * 100).toFixed(3)} % of ${(ld.land * 100).toFixed(1)} % of the frame`;
					if (LAND_ONLY.includes(slug)) {
						ctrlOk = ld.land >= 0.2 && ld.share <= TOL;
						h.check(
							ctrlOk,
							`${slug}: LAND ONLY A vs B ${(ld.share * 100).toFixed(3)} % <= ${(TOL * 100).toFixed(1)} % on ${(ld.land * 100).toFixed(1)} % of the frame (the water's base-vs-base pixels masked)`
						);
					}
				} else ctrlNote = `; CONTROL page did not load the scene (${lc.ok})`;
			} catch (err) {
				ctrlNote = `; CONTROL failed: ${String(err && err.message).slice(0, 120)}`;
			} finally {
				if (C)
					await C.page
						.context()
						.close()
						.catch(() => {});
			}
		}
		h.check(
			sd.still >= 0.2 && (sd.share <= (EXPECTED_SHARE[slug] ?? TOL) || ctrlOk),
			`${slug}: pixel-identical where the frame holds still (${(sd.still * 100).toFixed(1)} % of it): A vs B ${(sd.share * 100).toFixed(3)} % of those > 2/255 (moving pixels: A vs B ${(ab * 100).toFixed(3)} % of the frame, frame-to-frame floor ${(floor * 100).toFixed(3)} %)${ctrlNote}`
		);
	}
	console.log('TABLE ' + JSON.stringify(table));
	h.check(
		h.pageErrors(A).length === 0,
		`no page errors on A (${JSON.stringify(h.pageErrors(A)).slice(0, 300)})`
	);
	await h.finish(browser);
});
