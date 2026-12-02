// 102-boot-diet-4 — THE OBJECT MENU AND THE VECTOR ROWS LOAD ON FIRST USE; THE VECTOR CHECK HOLDS WHAT ARRIVES FIRST.
// objectMenu.js (the object right-click menu + the viewport menu's Selected submenu) and vector/vectorBoot.js (the VR
// radial rows, the pen / point key rows) left the editor's boot; they ride ONE lazy chunk (objectMenu.js imports
// vectorBoot.js). The boot keeps objectMenuLazy.js (the loader) and vector/vectorKeys.js (Alt+V, the order keys, the
// extrude watch, the load triggers). vectorGate.js stays in the boot (QUESTIONS Q1): the CHECK, cleanVector, is in the
// lazy vectorCore chunk, and vectorGate holds every vector record that arrives before it.
//
// What this suite holds (BUILT app: `npm run build`, served by scripts/serve-build.cjs):
//   0. the build: one chunk holds both modules; NEITHER page's static boot carries it; the export manifest lists it
//      and the full build stays within its 900-file ceiling;
//   1. a player never fetches it (/play boots, renders, idles);
//   2. the editor fetches it AFTER its first paint (the idle prefetch), and the fetch time is printed;
//   3. first use, COLD (test page with `debugFirstUse` = 'cold' + `debugPanelPrefetch` = 'off': nothing preloaded):
//      a. a right-click on an object while its chunk is THROTTLED: the menu opens when the chunk lands, not dropped;
//      b. Shift+F10 on the 3D view (the key): the selection's menu opens;
//      c. Ctrl+K: Draw shapes is listed on the first open, running it arms the tool, the pen rows load; then Alt+V;
//      d. the agent tool (create_vector): the shape is built, the vector rows load, its menu offers Shape;
//   4. offline first use after one online boot: prefetched, then offline, a right-click opens the menu; COLD offline
//      the request is dropped without an error, and back online the next right-click opens it (nothing latched);
//   5. two peers, the receiver COLD with the vector core chunk THROTTLED (4 s): the FIRST vector messages from a
//      sender arrive before the check has loaded -- a heavy shape (record only), two edits of a light shape, a
//      HOSTILE raw record -- nothing is built while held, and after the load every shape is built from the CHECKED
//      record, the edits in order (the last wins), nothing lost; from this branch (5a) and from a built 1.84 peer
//      (5b, OLD_APP_URL; SKIP without it); 5c the core chunk ABORTED: the shape stays unbuilt (keeps refusing).
// Counterfactual (base 9c09dd83): objectMenu sits in an editor boot chunk -- 0b and 2 are red.
// Dev server: 0-2, 4 and the throttles are SECTION NOT RUN (runs in built: a dev server serves modules, not chunks);
// 3-5 still run unthrottled.
// THE DETECTOR (mac-skip-is-red-sweep-2, claude:9 1.89.0 read): the lazy files are what the SERVED app fetches for
// each load, found on a cold probe page through the app's own loaders (loadObjectMenu, loadVectorCore), never names
// read from this tree's vite manifest: a built app served from another tree or another build has other hashes, and the
// manifest-keyed detector saw nothing there (red on 1.88.1 and 1.89.0 alike: the test, not the app). Section 0 reads
// the tree's manifest only when it describes the served build (its objectMenu file is among the served ones).
// Positive control: MENU_CONTROL=play-fetch makes /play fetch the menu files itself, so 1c must go red.
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const { check } = h;
const ROOT = path.resolve(__dirname, '../..');
const MANIFEST = path.join(ROOT, '.svelte-kit/output/client/.vite/manifest.json');
// 5b: a peer on the previous release; the built pass (scripts/ci/mac-desk/built.sh) serves it as LJ_OTHER_URL
const OLD_URL = process.env.OLD_APP_URL || process.env.LJ_OTHER_URL;
const CONTROL = process.env.MENU_CONTROL || '';
const COLD = { debugFirstUse: 'cold', debugPanelPrefetch: 'off', debugLazyPanels: 'cold' };

/** a second copy of the helpers whose URL is the old tree's (helpers.cjs reads APP_URL at load) */
function helpersFor(url) {
	const file = require.resolve('./helpers.cjs');
	const keep = process.env.APP_URL;
	const cached = require.cache[file];
	delete require.cache[file];
	process.env.APP_URL = url;
	const copy = require(file);
	process.env.APP_URL = keep;
	require.cache[file] = cached;
	return copy;
}

/** a fresh context without the debug hooks; every request's path + time */
async function plainPage(browser, query, storage = {}) {
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
	await ctx.addInitScript((extra) => {
		try {
			performance.setResourceTimingBufferSize?.(200000);
			localStorage.setItem('hasSeenDisclaimer', 'true');
			localStorage.setItem('hasSeenWelcome', 'true');
			for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
		} catch {
			/* no storage */
		}
	}, storage);
	const page = await ctx.newPage();
	/** @type {{path: string, at: number}[]} */
	const requests = [];
	const t0 = Date.now();
	page.on('request', (r) => requests.push({ path: new globalThis.URL(r.url()).pathname, at: Date.now() - t0 }));
	const res = await page.goto(h.URL + query, { waitUntil: 'domcontentloaded', timeout: 90000 });
	return { ctx, page, requests, status: res?.status() ?? 0 };
}

/** a cold test page whose requests are recorded from now on */
async function coldPage(browser, name, helpers = h) {
	const P = await helpers.setupPage(browser, name, { storage: COLD });
	/** @type {string[]} */
	P.requests = [];
	P.page.on('request', (r) => P.requests.push(new globalThis.URL(r.url()).pathname));
	return P;
}

/**
 * the JS files the SERVED app fetches for one on-demand load: a cold probe page (nothing preloaded), quiet, then
 * the app's own loader; the new /_app/immutable/ files are that load's set (the entry and the dependencies only it
 * needs). Empty on a dev server (it serves /src modules).
 * @param {any} browser @param {string} load an in-page expression returning the loader's promise @returns {Promise<string[]>}
 */
async function lazyFiles(browser, load) {
	const P = await coldPage(browser, 'probe');
	const quiet = async () => {
		for (let n = P.requests.length, still = 0, until = Date.now() + 30000; still < 6 && Date.now() < until; ) {
			await P.page.waitForTimeout(250);
			still = P.requests.length === n ? still + 1 : 0;
			n = P.requests.length;
		}
	};
	await quiet();
	const before = new Set(P.requests);
	await P.page.evaluate(`(${load})`);
	await quiet();
	const got = [...new Set(P.requests.filter((r) => !before.has(r) && /\/_app\/immutable\/.*\.js$/.test(r)))];
	await h.closePeer(P);
	return got;
}

/** in-page: a store's value */
const READ = `(s) => { let v; s.subscribe((x) => (v = x))(); return v; }`;

/** a box at the origin, selected; returns its uuid and where it sits on screen */
async function boxOnScreen(P) {
	return P.page.evaluate(async () => {
		const w = window.__tp.test.v1;
		const read = (s) => {
			let v;
			s.subscribe((x) => (v = x))();
			return v;
		};
		w.commandsHandler.sceneCommand('/create box 1 1 1');
		await new Promise((r) => setTimeout(r, 600));
		const g = read(w.objectsGroup);
		const o = g.children[g.children.length - 1];
		o.position.set(0, 0, 0);
		o.updateMatrixWorld(true);
		w.objectsGroup.update((v) => v);
		const cam = read(w.globalCamera);
		const canvas = read(w.globalRenderer)?.domElement;
		const v = o.position.clone().project(cam);
		const r = canvas.getBoundingClientRect();
		return { uuid: o.uuid, x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
	});
}

/** the open menu's top-level row labels (ContextMenu rows are role=menuitem) */
const menuRows = (P) =>
	P.page.evaluate(() => {
		const menu = document.querySelector('[role="menu"]');
		return menu ? [...menu.querySelectorAll('[role="menuitem"]')].map((r) => (r.textContent ?? '').trim()) : null;
	});

h.run(async () => {
	const html = await new Promise((resolve) => {
		const mod = h.URL.startsWith('https:') ? require('https') : require('http');
		mod.get(h.URL, { rejectUnauthorized: false }, (res) => {
			let body = '';
			res.on('data', (c) => (body += c));
			res.on('end', () => resolve(body));
		}).on('error', () => resolve(''));
	});
	// built = the SERVED page is a build (no dependence on this tree having one)
	const built = /_app\/immutable\//.test(html) && !/@vite\/client/.test(html);
	const browser = await h.launch();
	/** the served app's on-demand files: the object menu's, the vector check's @type {string[]} */
	let menuFiles = [];
	/** @type {string[]} */
	let coreFiles = [];
	const notBuilt = 'not a built app: npm run build, then serve it with scripts/serve-build.cjs';

	if (!built) h.sectionNotRun('0-2 the object menu chunk (build, /play, the idle prefetch) and the throttles', 'built', notBuilt);
	else {
		menuFiles = await lazyFiles(browser, 'window.__tp.test.v1.objectMenuLazy.loadObjectMenu()');
		coreFiles = await lazyFiles(browser, 'window.__tp.test.v1.vectorGate.loadVectorCore()');
		check(menuFiles.length > 0, `0 premise: loading the object menu fetches lazy files of its own on the served app (${menuFiles.join(' ')})`);
		check(coreFiles.length > 0, `0d premise: loading the vector check fetches lazy files of its own (${coreFiles.join(' ')})`);
		// ---- 0. the build (this tree's manifest, when it is the served build) --------------------------------
		const bs = require('../../scripts/boot-size.cjs');
		const m = fs.existsSync(MANIFEST) ? bs.loadManifest() : null;
		const rec = m?.m['src/lib/objectMenu.js'];
		const same = !!rec?.file && menuFiles.some((f) => f.endsWith('/' + rec.file));
		if (!m || !same) h.sectionNotRun('0a-0c the build from its manifest', 'built', m ? `this tree's manifest (${rec?.file}) is not the served build (${menuFiles.join(' ')})` : `no ${path.relative(ROOT, MANIFEST)} in this tree`);
		else {
		const body = rec?.file && fs.existsSync(path.join(ROOT, 'build', rec.file)) ? fs.readFileSync(path.join(ROOT, 'build', rec.file), 'utf8') : '';
		check(!!rec?.isDynamicEntry && !!body, `0a objectMenu.js is a lazy chunk of its own (${rec?.file})`);
		check(body.includes('vec:pen-finish') && body.includes('vector.pen-finish'), '0a ...and the vector rows (vectorBoot.js) ride the same file');
		check(!m.m['src/lib/vector/vectorBoot.js'], '0a vectorBoot.js is no chunk or entry of its own');
		for (const [name, htmlFile] of [['play', 'play.html'], ['editor', 'index.html']]) {
			const r = bs.measurePage(htmlFile, m);
			check(!!rec?.file && !(rec.file in r.chunks), `0b the ${name} page's boot does not carry it (${(r.jsGz / 1024).toFixed(1)} KB gz)`);
		}
		const exp = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/export-manifest.json'), 'utf8'));
		const files = (exp.files ?? []).map((f) => (typeof f === 'string' ? f : f.path));
		check(files.some((f) => rec?.file && f.endsWith(rec.file)), '0c the export manifest lists the chunk (an exported game carries it)');
		check(files.length <= 900, `0c the full build stays within its file ceiling (${files.length} / 900)`);
		}

		// ---- 1. a player never fetches it -------------------------------------------------------------------
		const P = await plainPage(browser, 'play');
		check(P.status === 200, `1a /play answers 200 (${P.status})`);
		await P.page.waitForFunction(() => !!window.tpPlay, null, { timeout: 90000 });
		const ready = await P.page.evaluate(() => Promise.race([window.tpPlay.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 90000))]));
		check(ready, '1b /play renders a first frame');
		if (CONTROL === 'play-fetch') await P.page.evaluate((fs) => Promise.all(fs.map((f) => fetch(f))), menuFiles);
		await P.page.waitForTimeout(8000);
		check(P.requests.filter((r) => menuFiles.includes(r.path)).length === 0, `1c /play never fetched the object menu (${P.requests.length} requests)`);
		await P.ctx.close();

		// ---- 2. the editor fetches it after its first paint --------------------------------------------------
		const E = await plainPage(browser, '');
		const t = await E.page.evaluate(async (c) => {
			const deadline = performance.now() + 90000;
			let entry = null;
			while (performance.now() < deadline && !(entry = performance.getEntriesByType('resource').find((e) => c.includes(new URL(e.name).pathname)))) await new Promise((r) => setTimeout(r, 250));
			const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
			return entry ? { start: entry.startTime, duration: entry.duration, fcp } : { start: null, duration: null, fcp };
		}, menuFiles);
		check(t.start != null, `2a the idle prefetch fetched it (${t.start == null ? 'never' : Math.round(t.start) + ' ms after navigation'})`);
		check(t.fcp != null && t.start != null && t.start > t.fcp, `2b ...AFTER the first contentful paint (fcp ${t.fcp == null ? '?' : Math.round(t.fcp)} ms)`);
		console.log(`object menu chunk fetch: ${t.duration == null ? '?' : Math.round(t.duration)} ms (the worst-case first-use delay on this machine)`);
		await E.ctx.close();
	}

	// ---- 3a. a right-click, the chunk throttled -------------------------------------------------------------
	{
		const A = await coldPage(browser, 'A');
		const pre = await A.page.evaluate(() => ({ menu: !!window.__tp.test.v1.objectMenuLazy.objectMenuNow(), pen: window.__tp.test.v1.shortcutsRegistry.bindingOf('vector.pen-finish') }));
		check(!pre.menu && pre.pen === null, `3a premise: cold page, nothing loaded (${JSON.stringify(pre)})`);
		const DELAY = 1500;
		for (const f of menuFiles) await A.page.route('**' + f, (route) => setTimeout(() => route.continue(), DELAY));
		const box = await boxOnScreen(A);
		await A.page.waitForTimeout(700);
		const t0 = Date.now();
		await A.page.mouse.click(box.x, box.y, { button: 'right' });
		let rows = null;
		const deadline = Date.now() + 20000;
		while (Date.now() < deadline && !(rows = await menuRows(A))?.some((r) => r.startsWith('Duplicate'))) await A.page.waitForTimeout(50);
		const took = Date.now() - t0;
		check(!!rows?.some((r) => r.startsWith('Duplicate')), `3a the right-click opens the object menu (${took} ms; rows: ${(rows ?? []).slice(0, 4).join(' | ')})`);
		if (menuFiles.length) {
			check(menuFiles.some((f) => A.requests.includes(f)), '3a ...its chunk was fetched by the right-click');
			check(took >= DELAY - 100, `3a ...and the menu waited for the throttled chunk (${took} ms >= ${DELAY}): the first right-click is not dropped`);
		}
		check(!(A.page.__errors ?? []).length, `3a no page errors (${(A.page.__errors ?? []).slice(0, 2).join(' | ')})`);
		await h.closePeer(A);
	}

	// ---- 3b. Shift+F10 on the 3D view ---------------------------------------------------------------------
	{
		const B = await coldPage(browser, 'B');
		const box = await boxOnScreen(B);
		await B.page.waitForTimeout(700);
		await B.page.mouse.click(box.x, box.y); // selects the box and puts the keyboard on the 3D view
		await B.page.waitForTimeout(300);
		const sel = await B.page.evaluate((r) => new Function('return ' + r)()(window.__tp.test.v1.selectedObjects), READ);
		check(Array.isArray(sel) && sel.includes(box.uuid), `3b premise: the click selected the box (${JSON.stringify(sel)})`);
		await B.page.keyboard.press('Shift+F10');
		await h.eventually(() => menuRows(B), (rows) => !!rows?.some((r) => r.startsWith('Duplicate')), '3b Shift+F10 opens the selection\'s object menu on a cold page', 20000);
		await h.closePeer(B);
	}

	// ---- 3c. Ctrl+K: Draw shapes on the first open, then Alt+V -----------------------------------------------
	{
		const C = await coldPage(browser, 'C');
		await C.page.waitForTimeout(700);
		await C.page.mouse.click(5, 300); // the keyboard on the page, not a field
		await C.page.keyboard.press('Control+k');
		await h.eventually(() => C.page.evaluate(() => !!document.querySelector('#command-palette-input')), (v) => v, '3c Ctrl+K opens the palette', 10000);
		await C.page.keyboard.type('Draw shapes');
		await C.page.waitForTimeout(300);
		const listed = await C.page.evaluate(() => (document.body.innerText || '').includes('Draw shapes (rectangle'));
		check(listed, '3c the palette lists Draw shapes on its FIRST open (the row is in the boot)');
		await C.page.keyboard.press('Enter');
		const tool = () => C.page.evaluate((r) => new Function('return ' + r)()(window.__tp.test.v1.vectorGate.vectorTool), READ);
		await h.eventually(tool, (v) => v === 'rect', '3c running it arms the draw tool', 15000);
		await h.eventually(
			() => C.page.evaluate(() => window.__tp.test.v1.shortcutsRegistry.bindingOf('vector.pen-finish')),
			(v) => v === 'Enter',
			'3c ...and the pen / point rows loaded (Settings lists them, rebinding works)',
			15000
		);
		await C.page.keyboard.press('Escape');
		await h.eventually(tool, (v) => v === null, '3c Escape disarms', 5000);
		await C.page.mouse.click(5, 300);
		await C.page.keyboard.press('Alt+v');
		await h.eventually(tool, (v) => v === 'rect', '3c Alt+V arms it again', 10000);
		await h.closePeer(C);
	}

	// ---- 3d. the agent tool ------------------------------------------------------------------------------
	{
		const D = await coldPage(browser, 'D');
		const res = await D.page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_vector', { kind: 'star', count: 5, radius: 0.6, fill: '#ffcc00', position: [0, 1, 0], name: 'Agent star' }));
		const made = await D.page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g.children.find((c) => c.name === 'Agent star');
			return o ? { uuid: o.uuid, verts: o.geometry?.attributes?.position?.count ?? 0 } : null;
		});
		check(!!made && made.verts > 0, `3d the agent's create_vector builds the shape on a cold page (${JSON.stringify(made)}; ${String(JSON.stringify(res)).slice(0, 80)})`);
		await h.eventually(
			() => D.page.evaluate(() => window.__tp.test.v1.shortcutsRegistry.bindingOf('vector.pen-finish')),
			(v) => v === 'Enter',
			'3d the first vector shape in the scene loads the vector rows',
			15000
		);
		if (made) {
			await D.page.evaluate((uuid) => window.__tp.test.v1.objectContextMenu.set({ x: 300, y: 200, uuid }), made.uuid);
			await h.eventually(() => menuRows(D), (rows) => !!rows?.some((r) => r.startsWith('Shape')), '3d its object menu offers the Shape submenu', 15000);
		}
		await h.closePeer(D);
	}

	// ---- 4. offline first use after one online boot -------------------------------------------------------
	if (built) {
		const W = await h.setupPage(browser, 'W', { storage: { debugFirstUse: 'cold', debugLazyPanels: 'cold' } }); // the prefetch ON
		await h.eventually(() => W.page.evaluate(() => !!window.__tp.test.v1.objectMenuLazy.objectMenuNow()), (v) => v, '4a online, the idle prefetch loads the object menu', 60000);
		const box = await boxOnScreen(W);
		await W.ctx.setOffline(true);
		await W.page.evaluate((uuid) => window.__tp.test.v1.objectContextMenu.set({ x: 300, y: 200, uuid }), box.uuid);
		await h.eventually(() => menuRows(W), (rows) => !!rows?.some((r) => r.startsWith('Duplicate')), '4a OFFLINE, the first right-click opens it (nothing left to fetch)', 10000);
		await W.ctx.setOffline(false);
		await h.closePeer(W);

		const X = await coldPage(browser, 'X'); // the prefetch OFF: nothing fetched before going offline
		const xb = await boxOnScreen(X);
		await X.ctx.setOffline(true);
		await X.page.evaluate((uuid) => window.__tp.test.v1.objectContextMenu.set({ x: 300, y: 200, uuid }), xb.uuid);
		await h.eventually(
			() => X.page.evaluate((r) => new Function('return ' + r)()(window.__tp.test.v1.objectContextMenu), READ),
			(v) => v === null,
			'4b COLD offline: the request is dropped (the chunk cannot load), not left hanging',
			20000
		);
		check(!(await menuRows(X)), '4b ...no half-open menu');
		await X.ctx.setOffline(false);
		await X.page.evaluate((uuid) => window.__tp.test.v1.objectContextMenu.set({ x: 300, y: 200, uuid }), xb.uuid);
		await h.eventually(() => menuRows(X), (rows) => !!rows?.some((r) => r.startsWith('Duplicate')), '4c back online the next right-click opens it (nothing latched)', 20000);
		await h.closePeer(X);
	} else h.sectionNotRun('4 offline first use', 'built', notBuilt);

	// ---- 5. two peers: the first vector messages arrive before the check has loaded -------------------------
	/**
	 * @param {string} label @param {any} sender a setupPage peer (this branch or the 1.84 tree) @param {{abort?: boolean}} [opts]
	 */
	async function holdRow(label, sender, opts = {}) {
		const R = await coldPage(browser, 'R' + label);
		const coreNull = await R.page.evaluate(() => window.__tp.test.v1.vectorGate.vectorCore() === null);
		check(coreNull, `5${label} premise: the receiver has not loaded the vector check`);
		const HOLD = 4000;
		for (const f of coreFiles) await R.page.route('**' + f, (route) => (opts.abort ? route.abort() : setTimeout(() => route.continue(), HOLD)));
		await h.connect(sender, R);
		await R.page.waitForTimeout(1500);
		// the sender: a light rect, a heavy radial ellipse, two edits of the rect, a light star then a HOSTILE raw record for it
		const made = await sender.page.evaluate(async () => {
			const w = window.__tp.test.v1;
			const v = w.vectorActions;
			const rect = v.placeVectorShape('rect', [-2, 0, 0]);
			const heavy = v.placeVectorShape('ellipse', [2.5, 0, 0], { width: 1.4, height: 0.7, fillType: 'radial', fill: '#ffffff', fill2: '#0044ff' });
			const star = v.placeVectorShape('star', [0, 1.5, 0]);
			await new Promise((r) => setTimeout(r, 400));
			v.setVectorParams(rect.uuid, { corner: 0.1 });
			v.setVectorParams(rect.uuid, { corner: 0.25, width: 1.5 });
			let pc;
			w.peers.subscribe((x) => (pc = x))();
			const raw = { kind: 'star', points: 9999, radius: 1e9, innerRatio: -4, fill: 'red; background:url(x)', evil: '<img src=x onerror=alert(1)>', paths: 'nope' };
			pc.send({ type: 'geometry', uuid: star.uuid, gtype: 'Vector', params: raw });
			const rec = (o) => ({ uuid: o.uuid, params: JSON.parse(JSON.stringify(o.userData.geometryParams.params)), verts: o.geometry?.attributes?.position?.count ?? 0 });
			return { rect: rec(rect), heavy: rec(heavy), star: { uuid: star.uuid }, raw, t: Date.now() };
		});
		/** every shape on the receiver: verts + its record */
		const theirs = () =>
			R.page.evaluate((ids) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				/** @type {Record<string, any>} */
				const out = {};
				for (const id of ids) {
					const o = g?.getObjectByProperty('uuid', id);
					out[id] = o ? { verts: o.geometry?.attributes?.position?.count ?? 0, params: JSON.parse(JSON.stringify(o.userData?.geometryParams?.params ?? null)), core: !!window.__tp.test.v1.vectorGate.vectorCore() } : null;
				}
				return out;
			}, [made.rect.uuid, made.heavy.uuid, made.star.uuid]);
		// while held (well inside the 4 s throttle): the shapes exist, the ones the check must pass are NOT built
		await h.eventually(theirs, (s) => !!s[made.heavy.uuid] && !!s[made.star.uuid], `5${label} the shapes arrive on the receiver`, 3000);
		const held = await theirs();
		if (coreFiles.length) {
			check(!held[made.heavy.uuid].core, `5${label} premise: the check's chunk has not landed yet (throttled)`);
			check(held[made.heavy.uuid].verts === 0, `5${label} HELD: the heavy shape (record only) is not built from an unchecked record (${held[made.heavy.uuid].verts} verts)`);
			check(held[made.star.uuid].verts === 0, `5${label} HELD: the hostile record is not built (${held[made.star.uuid].verts} verts)`);
			check(held[made.rect.uuid]?.verts === 0, `5${label} HELD: the edited rect waits for the check too (${held[made.rect.uuid]?.verts} verts)`);
		}
		if (opts.abort && !coreFiles.length) {
			// a dev server serves modules, not chunks: there is no chunk to abort, so the check loads
			h.sectionNotRun(`5${label} the check's chunk aborted`, 'built', 'a dev server has no check chunk to fail');
		} else if (opts.abort) {
			await R.page.waitForTimeout(6000);
			const after = await theirs();
			check(!after[made.heavy.uuid].core && after[made.heavy.uuid].verts === 0 && after[made.star.uuid].verts === 0, `5${label} the check's chunk FAILED to load: still nothing built (keeps refusing): ${JSON.stringify({ heavy: after[made.heavy.uuid].verts, star: after[made.star.uuid].verts })}`);
			const fatal = (R.page.__errors ?? []).filter((e) => !/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(e));
			check(!fatal.length, `5${label} no page error beyond the failed fetch (${fatal.slice(0, 2).join(' | ')})`);
		} else {
			await h.eventually(theirs, (s) => s[made.heavy.uuid].core && s[made.heavy.uuid].verts > 0, `5${label} after the load every held shape is built`, 20000);
			const after = await theirs();
			const cleanRaw = await R.page.evaluate((raw) => window.__tp.test.v1.vectorGate.vectorCore().cleanVector(raw), made.raw);
			check(after[made.heavy.uuid].verts === made.heavy.verts, `5${label} the heavy shape is built from its record: ${after[made.heavy.uuid].verts} verts = the sender's ${made.heavy.verts}`);
			check(after[made.rect.uuid].verts === made.rect.verts && after[made.rect.uuid].params.corner === 0.25 && after[made.rect.uuid].params.width === 1.5, `5${label} the rect's two edits applied IN ORDER (the last wins: corner ${after[made.rect.uuid].params.corner}, width ${after[made.rect.uuid].params.width}; ${after[made.rect.uuid].verts} verts)`);
			check(JSON.stringify(after[made.star.uuid].params) === JSON.stringify(cleanRaw), `5${label} the hostile record was CHECKED before it was built (stored = cleanVector(raw): points ${after[made.star.uuid].params.points}, radius ${after[made.star.uuid].params.radius}, no 'evil' key: ${!('evil' in after[made.star.uuid].params)})`);
			check(after[made.star.uuid].verts > 0, `5${label} ...and it is built from the checked record (${after[made.star.uuid].verts} verts)`);
			check(Object.values(after).every((s) => !!s), `5${label} nothing lost: all three shapes are there`);
			check(!(R.page.__errors ?? []).length, `5${label} no page errors on the receiver (${(R.page.__errors ?? []).slice(0, 2).join(' | ')})`);
		}
		await h.closePeer(R);
	}

	const S = await h.setupPage(browser, 'S');
	await holdRow('a', S);
	await holdRow('c', S, { abort: true });
	await h.closePeer(S);
	if (!OLD_URL) h.sectionNotRun('5b a peer on the previous release', 'built', 'OLD_APP_URL / LJ_OTHER_URL not set (the built pass serves the previous release as LJ_OTHER_URL)');
	else {
		const hOld = helpersFor(OLD_URL);
		const O = await hOld.setupPage(browser, 'O');
		check(await O.page.evaluate(() => !!window.__tp.test.v1.vectorActions?.placeVectorShape), '5b premise: the older peer has vector shapes');
		await holdRow('b', O);
		await hOld.closePeer(O);
	}
	await h.finish(browser);
});
