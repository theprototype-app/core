// 27-D (audit C1) — A RUNAWAY SCRIPT NO LONGER TAKES THE SESSION WITH IT.
//
// A Script node runs on EVERY peer, every frame, on the main thread. So `while (true)`
// in one node is not one person's mistake: it freezes the tab of everyone in the room,
// with no way out but closing it. That is the audit's only CRITICAL finding, and this
// suite is the proof that it is fixed.
//
// What it pins:
//   1. a `while (true)` node reports an error badge instead of hanging
//   2. THE PAGE IS STILL ALIVE afterwards — the check that actually matters, and the one
//      a store read alone cannot make, so it is measured by driving the real UI
//   3. the scene keeps rendering and other nodes keep running
//   4. a SLOW-but-terminating node is paused after a sustained run, not on one bad frame
//   5. `#safe` boots with the runtime paused, which is how a hanging scene gets repaired
//
// The node setup mirrors `script-nodes`: a `script` node needs an `objectselector` and an
// edge, or the runtime resolves no target and the script never runs at all — which would
// make every check here pass while testing nothing.
//
// Run: APP_URL=https://theprototype.app:5175/ npm run e2e -- script-guard
const h = require('./helpers.cjs');

const makeBox = (peer) =>
	peer.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) =>
			window.__tp.test.v1.objectsGroup.subscribe((g) =>
				resolve(g.children[g.children.length - 1].uuid)
			)()
		);
	});

/**
 * the script-nodes idiom: script -> objectselector, both stores written, both broadcast. The text is marked
 * made here first, as the code editor does on Save: this suite measures the guard on the person's OWN code.
 * Code written straight into the stores without that mark is someone else's and runs in the shared sandbox
 * slot, where one runaway pauses that whole slot on purpose (community-sandbox covers that path).
 */
const addScript = (peer, id, code, uuid) =>
	peer.page.evaluate(
		async ([nodeId, src, target]) => {
			const mh = await (async () => {
				for (let i = 0; i < 200 && !window.__tp?.test?.v1?.madeHere; i++) await new Promise((r) => setTimeout(r, 100));
				return window.__tp?.test?.v1?.madeHere;
			})();
			if (!mh?.markMadeHere(src)) throw new Error('script-guard: could not mark the fixture made here');
			const nodes = [
				{
					id: nodeId,
					type: 'script',
					position: { x: 0, y: 0 },
					data: { type: 'script', code: src },
					class: 'w-[150px]'
				},
				{
					id: nodeId + '-sel',
					type: 'objectselector',
					position: { x: 300, y: 0 },
					data: { type: 'objectselector', selected: target },
					class: 'w-[150px]'
				}
			];
			const edge = { id: 'e-' + nodeId, source: nodeId, target: nodeId + '-sel' };
			window.__tp.test.v1.flowNodes.update((n) => [...n, ...nodes]);
			window.__tp.test.v1.flowEdges.update((e) => [...e, edge]);
		},
		[id, code, uuid]
	);

const badge = (peer, id) =>
	peer.page.evaluate((nodeId) => {
		let v = {};
		window.__tp.test.v1.scriptErrors.subscribe((m) => (v = m))();
		return v[nodeId] ?? null;
	}, id);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// ---- 1. a runaway loop reports instead of hanging ----------------------------------
	const uuid = await makeBox(A);
	h.check(!!uuid, `premise: an object for the script to target (${uuid})`);
	// 1.92 test-health: the script engine (and, since boot-diet-191, its guest sources) loads lazily on the
	// first script; on a starved CI runner's dev server that load alone ate the row's 15 s (badge null, 4
	// frames in 3 s). Load it first as a timed premise, so the 15 s below measure the loop guard only.
	const engineMs = await A.page
		.waitForFunction(() => !!window.__tp?.test.v1?.sandbox, null, { timeout: 60000 })
		.then(() =>
			A.page.evaluate(async () => {
				const t0 = performance.now();
				await window.__tp.test.v1.sandbox.loadSandbox();
				return window.__tp.test.v1.sandbox.sandboxReady() ? Math.round(performance.now() - t0) : -1;
			})
		)
		.catch((e) => String(e).slice(0, 120));
	h.check(typeof engineMs === 'number' && engineMs >= 0, `premise: the script engine is loaded before the runaway is added (${engineMs} ms)`);
	await addScript(A, 'runaway', 'while (true) { object.position.x += 0.001; }', uuid);

	await h.eventually(
		() => badge(A, 'runaway'),
		// 1.92 test-health: two guards stop a runaway: the 1e6-iteration loop limit, or (first, on a slow CPU) the
		// engine's 250 ms entry deadline, which pauses the node with 'paused: too slow' (scriptRuntime 69 T1). Both are
		// "stopped and told"; which one fires depends on the machine (8x throttle on the Deck = the deadline).
		(b) => !!b && /loop limit|paused: too slow/i.test(String(b)),
		'a while(true) node is stopped with a badge (loop limit, or the 250 ms deadline on a slow CPU) instead of freezing',
		15000
	);

	// ---- 2. THE PAGE IS STILL ALIVE ----------------------------------------------------
	// The load-bearing check. With the guard removed this is where the suite dies: the
	// page stops answering and every later call times out.
	const alive = await A.page.evaluate(() => 1 + 1).catch(() => null);
	h.check(alive === 2, 'the page still answers after the runaway ran');

	const clicked = await A.page
		.locator('#logo-button, .logo, header')
		.first()
		.isVisible()
		.catch(() => null);
	h.check(clicked !== null, 'and the real UI is still there to be driven');

	// the frame loop kept going: rAF still fires
	const FRAME_WINDOW_MS = 3000;
	const frames = await A.page.evaluate(
		(FRAME_WINDOW_MS) =>
			new Promise((resolve) => {
				let n = 0;
				const t0 = performance.now();
				const step = () => {
					n++;
					if (performance.now() - t0 > FRAME_WINDOW_MS) return resolve(n);
					requestAnimationFrame(step);
				};
				requestAnimationFrame(step);
			}),
		FRAME_WINDOW_MS
	);
	// 1800 ms, not 600: headless SwiftShader runs ~5 fps and the runaway costs part of every frame, so 600 ms
	// was 2-4 frames on either side of the threshold (1.24.0 and 1.25 both measure 9 frames / 2 s — 36-int-125);
	// a frozen loop reads 0-1. test-health-1: 3000 ms and >= 3 — a GitHub runner measured exactly 3 in 1800 ms
	// (ci.yml e2e-smoke, 2026-10-23/24), red at `> 3` with the loop plainly alive.
	h.check(frames >= 3, `the render loop is still running (${frames} frames in ${FRAME_WINDOW_MS}ms)`);

	// ---- 3. a healthy node beside it still works ---------------------------------------
	const uuid2 = await makeBox(A);
	await addScript(A, 'healthy', 'object.position.y = base.pos[1] + Math.sin(time * 3);', uuid2);
	// poll, not one read after a fixed wait: a slow CI runner draws ~1 frame/s beside the runaway, so 1200 ms
	// could pass before the new node's first frame (y=0 exactly, 18 Dec on three PRs while main was green)
	const readY = () => A.page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', id);
		return o ? o.position.y : null;
	}, uuid2);
	let moved = null;
	for (const end = Date.now() + 10000; Date.now() < end; ) {
		moved = await readY();
		if (moved !== null && Math.abs(moved) > 0.0001) break;
		await A.page.waitForTimeout(400);
	}
	h.check(
		moved !== null && Math.abs(moved) > 0.0001,
		`a healthy script node beside the runaway still animates (y=${moved})`
	);
	h.check(!(await badge(A, 'healthy')), 'and it carries no error badge of its own');

	// ---- 4. a SLOW node is paused, and only after a sustained run ------------------------
	// The runaway has made its point (sections 1-3); it burns its loop limit on every frame, which
	// on a ~4 fps runner makes the 30 slow runs below take minutes (54 X10), so it goes first.
	await A.page.evaluate(() => {
		window.__tp.test.v1.flowNodes.update((n) => n.filter((x) => x.id !== 'runaway' && x.id !== 'runaway-sel'));
		window.__tp.test.v1.flowEdges.update((e) => e.filter((x) => x.id !== 'e-runaway'));
	});
	const uuid3 = await makeBox(A);
	// Slow but TERMINATING, so only the time budget can catch it — the loop counter never
	// trips. That constrains the fixture in a way worth stating: the guard stops every
	// script at a million iterations, so it cannot buy time by looping MORE, it has to do
	// more work per iteration. 900k plain additions measured about a millisecond here and
	// the check failed for the fixture's sake rather than the feature's.
	// The run counter rides the target box's position.z: since 69 T1 a script runs in the sandbox
	// guest, whose globalThis is not the page's, while `object` is diffed back onto the real box.
	// It tells "the node did not run" from "it ran and was never paused" when the badge never comes.
	// CALIBRATED to the machine (mac-triage-repair-c): one sin*cos term per iteration took 10+ ms on the Deck and
	// CI but 5.4 ms on an Apple-silicon Mac, under the 8 ms budget, so the premise failed for the fixture's sake.
	// The loop length cannot grow (the million-iteration guard), so the WORK PER ITERATION scales: a probe times
	// one term, and the fixture carries enough terms for ~20 ms (2.5x the budget) here. Never fewer than one, so
	// a slow runner keeps the old fixture verbatim. The premise check below still measures the real fixture.
	const slowSrcOf = (terms) =>
		'let s = 0; for (let i = 0; i < 500000; i++) { s += ' +
		Array.from({ length: terms }, (_, k) => `Math.sin(i + ${k}) * Math.cos(i - ${k})`).join(' + ') +
		'; } data.s = s; object.position.z += 1;';
	const timeBody = (src) =>
		A.page.evaluate((s) => {
			const fn = new Function('object', 'data', s);
			fn({ position: { z: 0 } }, {}); // warm the JIT, so the probe times steady state
			const t0 = performance.now();
			fn({ position: { z: 0 } }, {});
			return performance.now() - t0;
		}, src);
	const oneTermMs = await timeBody(slowSrcOf(1));
	const terms = Math.max(1, Math.min(16, Math.ceil(20 / Math.max(oneTermMs, 0.5))));
	const SLOW_SRC = slowSrcOf(terms);
	const bodyMs = await timeBody(SLOW_SRC);
	console.log(`[script-guard] slow fixture: ${terms} term(s) per iteration (one term ${oneTermMs.toFixed(1)} ms)`);
	h.check(
		bodyMs > 8,
		`premise: the slow fixture really is over the 8ms budget on this machine (${bodyMs.toFixed(1)}ms)`
	);
	await addScript(A, 'slow', SLOW_SRC, uuid3);
	const slowStarted = Date.now();
	const slowBadge = await A.page
		.waitForFunction(
			(id) => {
				let v = {};
				window.__tp.test.v1.scriptErrors.subscribe((m) => (v = m))();
				if (/too slow/i.test(String(v['slow'] ?? ''))) return v['slow'];
				// 40 runs and still no badge is a real red (a run under 8 ms resets the streak, so not 31)
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				const runs = Math.round(g?.getObjectByProperty('uuid', id)?.position.z ?? 0);
				return runs >= 40 ? 'NO BADGE' : false;
			},
			uuid3,
			// the guard pauses on the 30th slow RUN in a row (SLOW_FRAMES), so the wait counts runs: a time
			// estimate from the measured frame rate ended at exactly 29 runs twice on a GitHub runner (this
			// node slows the frames it is measured by). Badge, or the node has run well past 30 — bounded.
			// The options are the THIRD argument: in the second they were the page function's arg and the
			// wait ended at Playwright's 30 s default (red on main CI since 1.44.0 at runs ≈ 20, 54 X10).
			{ timeout: 180000 }
		)
		.then((r) => r.jsonValue())
		.catch(() => null);
	const badged = !!slowBadge && slowBadge !== 'NO BADGE';
	const slowWhy = badged
		? slowBadge
		: JSON.stringify(
				await A.page
					.evaluate((/** @type {string} */ id) => {
						/** @type {any} */ let errs = {};
						/** @type {any} */ let paused = null;
						window.__tp.test.v1.scriptErrors.subscribe((/** @type {any} */ m) => (errs = m))();
						window.__tp.test.v1.flowPaused.subscribe((/** @type {any} */ p) => (paused = p))();
						/** @type {any} */ let g;
						window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
						const runs = Math.round(g?.getObjectByProperty('uuid', id)?.position.z ?? 0);
						return { runs, errs, paused, visible: document.visibilityState };
					}, uuid3)
					.catch((/** @type {any} */ e) => String(e))
			);
	h.check(badged, `a slow node is paused rather than left to eat the frame (${slowWhy}, ${Math.round((Date.now() - slowStarted) / 1000)} s)`);
	h.check(
		await A.page.evaluate(() => 1 + 1).then((v) => v === 2),
		'and the page is still responsive after it'
	);

	// ---- 5. safe mode boots paused -------------------------------------------------------
	// the slow-node page above is still alive and busy: close it so the boot below has the runner to itself, and give the
	// boot its own floor (CI red 3 times on main at this line on a slow runner boot, green on rerun)
	await A.ctx.close().catch(() => {});
	const S = await h.setupPage(browser, 'S', { hash: '#safe', atLeast: 180000 });
	const paused = await S.page.evaluate(() => {
		let v = { paused: false, reason: '' };
		window.__tp.test.v1.flowPaused.subscribe((p) => (v = p))();
		return v;
	});
	h.check(paused.paused === true, `#safe boots with the flow runtime paused (${paused.reason})`);

	await h.finish(browser);
});
