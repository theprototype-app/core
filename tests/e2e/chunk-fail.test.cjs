// chunk-fail-e2e -- A LAZY FILE THAT WILL NOT LOAD, ON THE BUILT APP (core #919 sequence door, #924 first-use group).
// A built app only: a dev server serves modules, not chunks (the file names below come from the build's own files).
//
// S  the sequence-run chunk (sequenceSync + sequencePlayer) is blocked (context.route abort) while A makes timeline
//    edits and B's edits arrive; then it is unblocked. The door asks again on its own timer (5 s), the waiting calls
//    land IN ORDER: nothing lost, nothing doubled, the two pages hold the same sequences, A's undo still works.
// F/P/G share ONE file (the vite group 'first-use'), blocked from before A boots: A boots and connects without asking for
//    it (first-use-chunk: it no longer rides with files a boot or a debug row loads), then each first use is refused.
// F  the field clipboard chunk blocked: a right-click on a field says it could not load (the stale-code card) and
//    changes nothing; unblocked, the same right-click opens the field menu.
// P  the Profiler store chunk blocked: a recording is started and stopped, the state leaves "recording", the take is
//    kept; unblocked, it is saved and listed.
// G  the glTF look writer chunk blocked: an export with look animation still downloads, with one note; unblocked, the
//    next export carries the look animation (KHR_animation_pointer) and no note.
// M  the menu windows chunk (Sessions / Templates / Character / Generate, editor-boot-room) blocked: the first open says
//    it could not load, the store goes back to closed, the scene is untouched; unblocked, the same open shows the window.
// N  the Node editor's canvas chunk (FlowCanvas: Nodes + @xyflow, nodes-panel-lazy) blocked: the first open keeps the
//    panel's place and says it could not load, the scene's flows are untouched; closed and opened again unblocked, the
//    graph draws.
// W  the glTF writer: an idle editor fetches it by itself; its file is then blocked, a real model is dropped in,
//    and the autosave is still written with it. /play never runs that idle fetch (Q4).
//
// Run (after `npm run build`):
//   LANE_DEV_CMD='node scripts/serve-build.cjs --port $PORT' e2e-slot --local --dev <tree> <port> -- \
//     bash -c 'APP_URL=https://localhost:<port>/ node tests/e2e/chunk-fail.test.cjs'
// Counterfactual: a build without core #919's door fix (12ef585e8) turns S red; without #924 (afb834465) F, P, G; without
// first-use-chunk's split of the 'first-use' group, F0 is red (the bake debug rows fetch the file at boot).
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '../..');
const CHUNKS = path.join(ROOT, 'build/_app/immutable/chunks');

/** the SMALLEST built chunk holding every one of `needles` (the boot chunk holds many by name; the lazy file is small) */
function chunkWith(...needles) {
	if (!fs.existsSync(CHUNKS)) return null;
	const found = fs
		.readdirSync(CHUNKS)
		.filter((f) => f.endsWith('.js'))
		.map((f) => ({ f, text: fs.readFileSync(path.join(CHUNKS, f), 'utf8') }))
		.filter((c) => needles.every((n) => c.text.includes(n)))
		.sort((a, b) => a.text.length - b.text.length)[0];
	return found ? found.f : null;
}

/** a switchable block of one chunk file on a PAGE (a page route runs before the context's and before setupPage's own); counts what it refused */
async function blocker(page, file) {
	const b = { on: true, refused: 0, served: 0 };
	await page.route(`**/_app/immutable/**/${file}`, (route) => {
		if (b.on) {
			b.refused++;
			return route.abort('failed');
		}
		b.served++;
		return route.fallback();
	});
	return b;
}

const fetchedAtBoot = (page, file) =>
	page.evaluate((f) => performance.getEntriesByType('resource').some((e) => e.name.endsWith('/' + f)), file);

const staleCard = (page) => page.getByText('A new version is ready').count();

const seqState = (page) =>
	page.evaluate(() => {
		let all;
		window.__tp.test.v1.sequences.sequences.subscribe((v) => (all = v))();
		return Object.values(all ?? {})
			.map((s) => ({
				name: s.name,
				tracks: s.tracks.length,
				items: s.tracks.flatMap((t) => t.items.map((i) => i.text ?? i.name ?? ''))
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	});

h.run(async () => {
	// IS THIS A BUILT APP? (the same test ao-on-demand / menu-on-demand make.) battery.json runs this suite in both
	// passes (desk built-also). A dev server serves modules, not chunks: no chunk file is ever asked for, so a block on
	// one refuses nothing and every "blocked" row was red there (32 FAIL). Those rows belong to the built pass and say
	// so (SECTION NOT RUN ... runs in built; red in the built pass itself). The rows that need no block still run on
	// the dev server: the unblocked half of each section (S3-S5, S7, F2, P3, G2, M3, N3) and the "nothing changed" rows.
	const html = await new Promise((resolve) => {
		const mod = h.URL.startsWith('https:') ? require('https') : require('http');
		mod.get(h.URL, { rejectUnauthorized: false }, (res) => {
			let body = '';
			res.on('data', (c) => (body += c));
			res.on('end', () => resolve(body));
		}).on('error', () => resolve(''));
	});
	const built = /_app\/immutable\//.test(html) && !/@vite\/client/.test(html);
	const NOT_BUILT = 'a dev server serves modules, not chunks: a blocked chunk file is never asked for (npm run build, then scripts/serve-build.cjs)';
	/** a row that needs a chunk file to be refused (or counted): checked on a built app, not made on a dev server */
	const builtCheck = (ok, label) => (built ? h.check(ok, label) : undefined);
	const builtEventually = (...a) => (built ? h.eventually(...a) : Promise.resolve());
	/** one line per section on a dev server, naming the rows it does not make there */
	const blockedRows = (what) => {
		if (!built) h.sectionNotRun(what, 'built', NOT_BUILT);
	};
	if (built && !fs.existsSync(CHUNKS)) return h.fixtureMissing('the built app (npm run build)');
	blockedRows('P0, F0 the lazy files found in the build, not asked for at boot');
	const seqFile = chunkWith('seqdelete', 'tickSequences');
	const fieldFile = chunkWith('The clipboard is empty', 'This field cannot take a paste');
	const lookFile = chunkWith('KHR_animation_pointer', 'KHR_node_visibility');
	const storeFile = chunkWith('application/x-tpprof', 'Imported ');
	console.log('chunks:', JSON.stringify({ seqFile, fieldFile, lookFile, storeFile }));
	builtCheck(!!(seqFile && fieldFile && lookFile && storeFile), 'P0 premise: the four lazy files are found in the build');
	// first-use-chunk: the vite group 'first-use' puts the field clipboard, the Profiler store and the look writer in ONE file
	builtCheck(fieldFile === lookFile && fieldFile === storeFile, 'P0 premise: the first-use group is one file');

	const browser = await h.launch({ args: h.GPU_ARGS });
	const COLD = { debugFirstUse: 'cold', debugLazyPanels: 'cold', debugPanelPrefetch: 'off', debugSeqCold: 'cold' };
	const A = await h.setupPage(browser, 'A', {
		storage: COLD,
		context: { viewport: { width: 1440, height: 900 }, acceptDownloads: true }
	});
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 800 } } });
	const pa = A.page;
	const pb = B.page;
	// flowRuntime primes the player chunk right after boot, so the blocks stand BEFORE A loads: A boots with both files
	// unreachable (a deploy that removed them), which is the real failure
	const seqBlock = await blocker(pa, seqFile);
	// the first-use file is blocked from before boot too: a boot (or a debug row) that asked for it would be counted here
	const fieldBlock = await blocker(pa, fieldFile);
	await h.freshReload(A);
	await h.answerRestore?.(A, 'dismiss').catch(() => {});
	await h.connect(A, B);
	await pa.waitForTimeout(1500);
	builtCheck(fieldBlock.refused === 0, `F0 premise: A booted and connected without asking for the first-use file (${fieldBlock.refused} refused)`);

	// ---- S: the sequence-run chunk -------------------------------------------------------------------------------
	console.log('\n=== S. the sequence-run chunk blocked, then unblocked ===');
	blockedRows('S0-S2, S6 the sequence-run file refused: edits wait, the door asks again, the file loads once unblocked');
	builtCheck(seqBlock.refused > 0, `S0 premise: A booted with the sequence file refused (${seqBlock.refused} requests)`);
	const seen = [];
	pa.on('request', (r) => /\/_app\/immutable\//.test(r.url()) && seen.push(r.url().split('/').pop()));
	globalThis.__seen = seen;
	const seqReqs = [];
	pa.on('requestfinished', (r) => r.url().endsWith('/' + seqFile) && seqReqs.push('ok'));

	// B (loaded) makes a sequence and edits it, in order; they reach A while it cannot apply them
	const bId = await pb.evaluate(() => {
		const S = window.__tp.test.v1.sequences;
		const id = S.createSequence('From B');
		S.updateSequence(id, { name: 'B one' });
		S.updateSequence(id, { name: 'B two' });
		const tr = S.addTrack(id, 'caption');
		S.addItem(id, tr, { t: 0, dur: 1, text: 'b-line' });
		return id;
	});
	await pa.waitForTimeout(1500);
	// A makes its own timeline edits while the file is missing
	const aId = await pa.evaluate(() => {
		const S = window.__tp.test.v1.sequences;
		const id = S.createSequence('From A');
		const tr = S.addTrack(id, 'caption');
		const item = S.addItem(id, tr, { t: 1, dur: 2, text: 'a-one' });
		S.updateItem(id, item?.id ?? item, { text: 'a-two' });
		return id;
	});
	await builtEventually(() => Promise.resolve(seqBlock.refused), (n) => n > 0, 'S1 the door asked for the file (and was refused)', 15000);
	console.log('chunks requested since the block:', JSON.stringify(seen));
	const mid = await seqState(pa);
	builtCheck(!mid.some((s) => s.name === 'B two'), `S1 while blocked B's edits wait (A holds ${JSON.stringify(mid.map((s) => s.name))})`);
	h.check((await seqState(pb)).some((s) => s.name === 'B two'), 'S1 premise: B holds its own edits');
	builtCheck((await seqState(pb)).every((s) => s.name !== 'From A'), 'S1 ...and A\'s edit has not been sent (it waits too)');
	await pa.waitForTimeout(6000); // past the first retry: still blocked, still waiting, nothing sent or applied
	const refusedLate = seqBlock.refused;
	builtCheck(refusedLate >= 2, `S2 the door asks again on its timer while blocked (${refusedLate} refused requests)`);
	builtCheck((await seqState(pb)).every((s) => s.name !== 'From A'), 'S2 still nothing sent from A');

	seqBlock.on = false;
	await h.eventually(() => seqState(pa), (v) => v.some((s) => s.name === 'B two'), 'S3 after unblock the retry lands and B\'s edits apply on A', 45000);
	await h.eventually(() => seqState(pb), (v) => v.some((s) => s.name === 'From A'), 'S3 ...and A\'s waiting edits reach B', 20000);
	await pa.waitForTimeout(1500);
	const A1 = await seqState(pa);
	const B1 = await seqState(pb);
	console.log('A', JSON.stringify(A1), '\nB', JSON.stringify(B1));
	h.check(JSON.stringify(A1) === JSON.stringify(B1), 'S4 both pages hold the same sequences (nothing lost, nothing doubled)');
	h.check(A1.length === 2, `S4 exactly two sequences on A (${A1.length})`);
	const sa = A1.find((s) => s.name === 'From A');
	const sb = A1.find((s) => s.name === 'B two');
	h.check(!!sb && sb.tracks === 1 && sb.items.length === 1 && sb.items[0] === 'b-line', `S5 B's sequence on A is whole, last edit won, one track, one item (${JSON.stringify(sb)})`);
	h.check(!!sa && sa.tracks === 1 && sa.items.length === 1 && sa.items[0] === 'a-two', `S5 A's own sequence kept its order of edits: last text a-two, one item (${JSON.stringify(sa)})`);
	builtCheck(seqReqs.length >= 1 && seqBlock.served >= 1, `S6 the file loaded once unblocked (${seqBlock.served} served)`);

	// undo still works on A: the waiting local edits became undo steps
	const depth = () => pa.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((s) => r(s.length))()));
	const d0 = await depth();
	h.check(d0 > 0, `S7 A has undo steps from its waiting edits (${d0})`);
	await pa.evaluate(() => window.__tp.test.v1.history.undo());
	await pa.waitForTimeout(800);
	const afterUndo = await seqState(pa);
	const changed = JSON.stringify(afterUndo) !== JSON.stringify(A1);
	h.check(changed, `S7 undo changes A's timeline (${JSON.stringify(afterUndo.find((s) => s.name === 'From A') ?? null)})`);
	await pa.evaluate(() => window.__tp.test.v1.history.redo?.());
	await pa.waitForTimeout(500);
	h.check(aId && bId && true, 'S8 (ids used)');

	// ---- F: the field clipboard chunk ----------------------------------------------------------------------------
	console.log('\n=== F. the field clipboard chunk ===');
	blockedRows('F1, P1, G1 the first-use file refused (field menu, Profiler store, look writer), and G2 its fetch once unblocked');
	const box = await pa.evaluate(async () => {
		const w = window.__tp.test.v1;
		w.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 400));
		let g = null;
		w.objectsGroup.subscribe((v) => (g = v))();
		const b = g.children[g.children.length - 1];
		b.position.set(1.25, 0, -3);
		localStorage.setItem('inspector:sec:Transform', 'open');
		w.objectActions.selectObject(b.uuid, true);
		return b.uuid;
	});
	await pa.waitForTimeout(600);
	const label = pa.locator('.pr', { has: pa.locator('#inspector-position') }).locator('.pr-label');
	const rclick = async () => {
		await label.scrollIntoViewIfNeeded();
		const bb = await label.boundingBox();
		await pa.mouse.click(bb.x + Math.min(bb.width / 2, 20), bb.y + bb.height / 2, { button: 'right' });
		await pa.waitForTimeout(400);
	};
	const posOf = () =>
		pa.evaluate((id) => {
			let g = null;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return g.getObjectByProperty('uuid', id).position.toArray().map((n) => Math.round(n * 1000) / 1000);
		}, box);
	const before = await posOf();
	const f0 = fieldBlock.refused;
	await rclick();
	await builtEventually(() => Promise.resolve(fieldBlock.refused - f0), (n) => n > 0, 'F1 the right-click asked for the first-use file (refused)', 10000);
	await pa.waitForTimeout(1000);
	builtCheck((await pa.locator('[role="menuitem"]').count()) === 0, 'F1 no field menu while the file is missing');
	builtCheck((await staleCard(pa)) > 0, 'F1 the page says it could not load (the Reload card)');
	h.check(JSON.stringify(await posOf()) === JSON.stringify(before), 'F1 nothing changed in the scene');
	await pa.keyboard.press('Escape');

	// ---- P: the Profiler store -----------------------------------------------------------------------------------
	console.log('\n=== P. the Profiler store chunk ===');
	const recName = 'chunk-fail take';
	const p0 = fieldBlock.refused;
	await pa.evaluate((n) => window.__tp.test.v1.perf.startRecording({ mode: 'light', name: n }), recName);
	await pa.waitForTimeout(1200);
	const stopRes = await pa.evaluate(() => window.__tp.test.v1.perf.stopRecording().then(() => 'ok', (e) => 'threw: ' + String(e?.message ?? e).slice(0, 80)));
	console.log('stop while blocked:', stopRes);
	builtCheck(fieldBlock.refused > p0, `P1 the recording asked for the store file (${fieldBlock.refused - p0} refused)`);
	builtCheck(stopRes.startsWith('threw'), `P1 the stop says the save did not happen (${stopRes})`);
	const rec = await pa.evaluate(() => {
		let v;
		window.__tp.test.v1.perf.perfState?.subscribe?.((x) => (v = x))();
		return v ? { recording: !!v.recording } : null;
	});
	h.check(rec ? rec.recording === false : true, `P2 the state left "recording" (${JSON.stringify(rec)})`);
	const names = () => pa.evaluate(async () => (await window.__tp.test.v1.perf.listRecordings()).map((r) => r.name));

	// ---- G: the glTF look writer ---------------------------------------------------------------------------------
	console.log('\n=== G. the glTF look writer chunk ===');
		const lookBox = await pa.evaluate(async () => {
		const w = window.__tp.test.v1;
		w.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 400));
		let g = null;
		w.objectsGroup.subscribe((v) => (g = v))();
		const b = g.children[g.children.length - 1];
		const ap = w.animationPreview;
		const channels = { opacity: [{ t: 0, v: 1 }, { t: 2, v: 0.25 }] };
		for (const [channel, keys] of Object.entries(channels)) {
			ap.addTrack(b.uuid, channel, b);
			ap.updateAnim(b.uuid, { duration: 2 });
			const track = ap.getAnim(b.uuid).tracks.find((t) => t.channel === channel);
			keys.forEach((k, i) => (i < track.keys.length ? ap.updateKey(b.uuid, track.id, i, k) : ap.addKey(b.uuid, track.id, k.t, k.v)));
		}
		return b.uuid;
	});
	const exportNow = async () => {
		const dl = pa.waitForEvent('download', { timeout: 20000 }).catch(() => null);
		await pa.evaluate((id) => {
			let g = null;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			window.__tp.test.v1.fileHandler.exportObjectsAsGltf([g.getObjectByProperty('uuid', id)], 'chunk-fail.gltf');
		}, lookBox);
		const d = await dl;
		if (!d) return null;
		const p = await d.path();
		return p ? fs.readFileSync(p, 'utf8') : null;
	};
	const g0 = fieldBlock.refused;
	const blockedFile = await exportNow();
	builtCheck(fieldBlock.refused > g0, `G1 the export asked for the look writer (${fieldBlock.refused - g0} refused)`);
	h.check(blockedFile !== null && blockedFile.includes('"asset"'), 'G1 the export still downloaded (the scene is not lost)');
	builtCheck(!!blockedFile && !blockedFile.includes('KHR_animation_pointer'), 'G1 ...without look animation');
	builtCheck(await h.toastShown(pa, 'look animation (material, light, field of view) could not be added'), 'G1 one note says what the file lacks');
	// ---- unblock the one first-use file; every row repeats ----
	fieldBlock.on = false;
	console.log('\n=== unblocked: F2 / P3 / G2 ===');
	await rclick();
	await h.eventually(() => pa.locator('[role="menuitem"]').count(), (n) => n > 0, 'F2 unblocked, the same right-click opens the field menu', 10000);
	await pa.keyboard.press('Escape');
	await h.eventually(names, (l) => l.includes(recName), 'P3 the take that was kept is saved and listed', 30000);
	const okFile = await exportNow();
	h.check(!!okFile && okFile.includes('KHR_animation_pointer'), 'G2 the export carries the look animation');
	builtCheck(fieldBlock.served >= 1, `G2 unblocked, the first-use file was fetched (${fieldBlock.served})`);


	// ---- M: the menu windows (editor-boot-room) -------------------------------------------------------------------
	// Sessions / Templates / Customize Character / Generate load as ONE lazy file on the first open of any of them
	// (Menu.svelte's MenuModals). A booted with debugLazyPanels=cold, so nothing preloaded it: the press below is the
	// real first open. Blocked, the window says it could not load (the stale-code card), the store goes back to closed
	// (no window waits on code that never came) and nothing in the scene changes; unblocked, the same press opens it.
	console.log('\n=== M. the menu windows chunk ===');
	blockedRows('M0-M2 the menu windows file refused on the first open, and M3 its fetch once unblocked');
	const menuFile = chunkWith('session-save-confirm');
	builtCheck(!!menuFile && !(await fetchedAtBoot(pa, menuFile)), `M0 premise: the menu windows file (${menuFile}) is not fetched at boot`);
	const menuBlock = await blocker(pa, menuFile);
	const sessionsOpenNow = () =>
		pa.evaluate(() => {
			let v;
			window.__tp.test.v1.sessionsOpen.subscribe((x) => (v = x))();
			return v;
		});
	const cardsBefore = await staleCard(pa);
	// the card is once per page and sticky (an earlier section may have raised it): count the failed retries too,
	// the path that raises it (chunkReload.js retryImport -> noteStaleCode)
	const failedRetries = () => pa.evaluate(() => window.__tp.test.v1.chunkReload?.chunkReloadDebug?.failed ?? -1);
	const failedBefore = await failedRetries();
	const sceneBefore = await posOf();
	await pa.evaluate(() => window.__tp.test.v1.sessionsOpen.set(true));
	await builtEventually(() => menuBlock.refused, (n) => n > 0, 'M1 premise: the first open asked for the file and was refused', 10000);
	await builtEventually(() => staleCard(pa), (n) => n > 0, `M1 the open says it could not load (the stale-code card; ${cardsBefore} before)`, 10000);
	await builtEventually(failedRetries, (n) => failedBefore >= 0 && n > failedBefore, `M1 ...THIS open failed through the retry seam that raises the card (failed retries from ${failedBefore})`, 10000);
	await builtEventually(sessionsOpenNow, (v) => v === false, 'M2 the Sessions store went back to closed (the next press asks again)', 10000);
	builtCheck(!(await pa.locator('#session-save').isVisible().catch(() => false)), 'M2 no half-drawn Sessions window');
	h.check(JSON.stringify(await posOf()) === JSON.stringify(sceneBefore), 'M2 nothing changed in the scene');
	menuBlock.on = false;
	await pa.evaluate(() => window.__tp.test.v1.sessionsOpen.set(true));
	await h.eventually(() => pa.locator('#session-save').isVisible().catch(() => false), (v) => v === true, 'M3 unblocked, the same press opens the Sessions window', 15000);
	builtCheck(menuBlock.served >= 1, `M3 the file loaded once unblocked (${menuBlock.served} served)`);
	h.check((await sessionsOpenNow()) === true, 'M3 the Sessions store is open');
	await pa.evaluate(() => window.__tp.test.v1.sessionsOpen.set(false));

	// ---- N: the Node editor's canvas (nodes-panel-lazy) -------------------------------------------------------------
	// The panel's host (dock place, window chrome) is in the boot; its canvas (Nodes.svelte + @xyflow + d3) is one lazy
	// file loaded on the first show. A booted cold (debugLazyPanels=cold, debugPanelPrefetch=off: no preload, no idle
	// prefetch), so the open below is the real first one. Blocked, the panel says it could not load (and the stale-code
	// card / retry seam as in M) and the flows in the scene are what they were; closed and opened again unblocked, the
	// graph draws.
	console.log('\n=== N. the Node editor canvas chunk ===');
	blockedRows('N0-N2 the Node editor canvas file refused on the first open, and N3 its fetch once unblocked');
	const canvasFile = chunkWith('flow-debugger-open', 'flow-reset-view');
	builtCheck(!!canvasFile && !(await fetchedAtBoot(pa, canvasFile)), `N0 premise: the Node editor canvas file (${canvasFile}) is not fetched at boot`);
	const canvasBlock = await blocker(pa, canvasFile);
	const flowsNow = () =>
		pa.evaluate(() => {
			let g;
			window.__tp.test.v1.flowGraphs.subscribe((v) => (g = v))();
			return JSON.stringify(g);
		});
	const flowsBefore = await flowsNow();
	const failedBeforeN = await failedRetries();
	await pa.evaluate(() => window.__tp.test.v1.flowGraphClose.set(false));
	await builtEventually(() => canvasBlock.refused, (n) => n > 0, 'N1 premise: the first open asked for the canvas file and was refused', 10000);
	await builtEventually(
		() => pa.locator('[data-flow-canvas-wait]').first().textContent().catch(() => ''),
		(t) => /could not load/.test(t),
		'N1 the open panel says the Node editor could not load (its place is kept, nothing half-drawn)',
		15000
	);
	await builtEventually(failedRetries, (n) => failedBeforeN >= 0 && n > failedBeforeN, `N1 ...through the retry seam that raises the stale-code card (failed retries from ${failedBeforeN})`, 10000);
	builtCheck((await staleCard(pa)) > 0, 'N1 the stale-code card is up');
	builtCheck(!(await pa.locator('.svelte-flow').first().isVisible().catch(() => false)), 'N2 no graph canvas drawn');
	h.check((await flowsNow()) === flowsBefore, 'N2 the flows in the scene are unchanged');
	canvasBlock.on = false;
	await pa.evaluate(() => window.__tp.test.v1.flowGraphClose.set(true));
	await pa.evaluate(() => window.__tp.test.v1.flowGraphClose.set(false));
	await h.eventually(() => pa.locator('#flow-debugger-open').first().isVisible().catch(() => false), (v) => v === true, 'N3 unblocked, closing and opening again draws the Node editor', 15000);
	builtCheck(canvasBlock.served >= 1, `N3 the canvas file loaded once unblocked (${canvasBlock.served} served)`);
	h.check((await pa.locator('[data-flow-canvas-wait]').count()) === 0, 'N3 the loading line is gone');
	h.check((await flowsNow()) === flowsBefore, 'N3 the flows are still unchanged');
	await pa.evaluate(() => window.__tp.test.v1.flowGraphClose.set(true));

	// ---- W: the glTF writer is there before its file is lost (diet-2110-2) ---------------------------------------------
	// a page WITHOUT the debug hooks: they import three's exporter themselves, and every build passed with them
	if (!built) blockedRows('W0-W2 the glTF writer, fetched when idle, outlives its file');
	else {
		console.log('\n=== W. the glTF writer blocked after the quiet moment: autosave is written ===');
		const writerFile = chunkWith('THREE.GLTFExporter');
		h.check(!!writerFile, `W0 premise: the glTF writer is its own file in the build (${writerFile})`);
		const ctxW = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block', viewport: { width: 1280, height: 720 } });
		await ctxW.addInitScript(() => {
			for (const k of ['hasSeenDisclaimer', 'hasSeenWelcome']) localStorage.setItem(k, 'true');
		});
		const pw = await ctxW.newPage();
		let got = 0;
		pw.on('requestfinished', (req) => void (req.url().endsWith('/' + writerFile) && got++));
		await pw.goto(h.URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
		await pw.waitForFunction(() => performance.getEntriesByName('lazy-panel:prefetch:done').length > 0, null, { timeout: 90000 }).catch(() => {});
		h.check(got > 0, `W1 the idle editor fetched the glTF writer by itself (${got})`);
		h.check(!(await pw.evaluate(() => !!(/** @type {any} */ (window).__tp?.test))), 'W1 premise: no debug hooks on this page');
		const wBlock = await blocker(pw, writerFile);
		await pw.evaluate((b64) => {
			const dt = new DataTransfer();
			dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'door.glb'));
			const at = { clientX: innerWidth / 2, clientY: innerHeight / 2 };
			document.querySelector('canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, ...at }));
		}, fs.readFileSync(path.join(__dirname, 'fixtures/test-door.glb')).toString('base64'));
		// the saved copy itself: a new object is written about 2 s after it lands
		const copy = () =>
			pw.evaluate(async () => {
				const db = await new Promise((r, x) => Object.assign(indexedDB.open('theprototype', 1), { onsuccess: (e) => r(e.target.result), onerror: x }));
				const s = db.objectStoreNames.contains('snapshots') ? await new Promise((r) => (db.transaction('snapshots').objectStore('snapshots').get('latest').onsuccess = (e) => r(e.target.result))) : null;
				db.close();
				return { objects: s?.objects ?? 0, scene: !!s?.scene };
			});
		let saved = await copy();
		for (let t = 0; t < 40 && !saved.scene; t++) {
			await pw.waitForTimeout(500);
			saved = await copy();
		}
		h.check(saved.scene && saved.objects === 1, `W2 with its file lost, a real model dropped in is in the autosave (${JSON.stringify(saved)}, refused ${wBlock.refused})`);
		await ctxW.close();
	}

	// ---- Q: the same file on /play (play-reload-card) ----------------------------------------------------------------
	// Play hides every toast, so a stale-code notice used to be seen only by a screen reader. The page boots with the
	// sequence-run file refused (flowRuntime primes it at boot: the real deploy-removed-it failure); PlayNotices must
	// draw the one sticky "A new version is ready - Reload" card, and it must not stack up on a second failure.
	console.log('\n=== Q. the sequence-run chunk blocked on /play: the Reload card is drawn there ===');
	if (!built) {
		blockedRows('Q0-Q3 /play with the sequence-run file refused draws the Reload card');
		return h.finish(browser);
	}
	const SCENE = path.resolve(ROOT, '../scenes/games/untangle/scene.tpscene');
	if (!fs.existsSync(SCENE)) return h.fixtureMissing('the untangle scene (../scenes/games/untangle/scene.tpscene)');
	const ctxQ = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
	await ctxQ.addInitScript(() => {
		for (const k of ['debugStores', 'hasSeenDisclaimer', 'hasSeenWelcome']) localStorage.setItem(k, 'true');
	});
	await ctxQ.route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: fs.readFileSync(SCENE) }));
	const pq = await ctxQ.newPage();
	const qBlock = await blocker(pq, seqFile);
	await pq.goto(h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/untangle.tpscene'), { waitUntil: 'domcontentloaded', timeout: 120000 });
	await pq.waitForFunction(() => /** @type {any} */ (window).tpPlay?.timings.loadedMs != null, null, { timeout: 120000 });
	const qCard = pq.locator('.pn-act', { hasText: 'Reload' });
	await h.eventually(() => qCard.count(), (n) => n === 1, 'Q1 /play draws the "A new version is ready" card with a Reload button', 15000);
	h.check(qBlock.refused > 0, `Q0 premise: the sequence file was refused on /play (${qBlock.refused})`);
	h.check((await pq.locator('.pn-text', { hasText: 'A new version is ready' }).count()) === 1, 'Q2 exactly one card says so (one per session)');
	h.check((await qCard.count()) === 1 && (await qCard.isVisible()), 'Q3 the Reload button is visible');
	await pq.waitForTimeout(12000); // past the editor's idle callback and its 10 s timeout
	h.check((await pq.evaluate(() => performance.getEntriesByType('mark').filter((m) => m.name.startsWith('lazy-panel:prefetch')).length)) === 0, 'Q4 a play page never runs the idle prefetch (dock editors, glTF writer)');
	await ctxQ.close();
	await h.finish(browser);
});
