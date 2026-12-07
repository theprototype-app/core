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
		window.__stores.sequences.sequences.subscribe((v) => (all = v))();
		return Object.values(all ?? {})
			.map((s) => ({
				name: s.name,
				tracks: s.tracks.length,
				items: s.tracks.flatMap((t) => t.items.map((i) => i.text ?? i.name ?? ''))
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
	});

h.run(async () => {
	if (!fs.existsSync(CHUNKS)) return h.fixtureMissing('the built app (npm run build)');
	const seqFile = chunkWith('seqdelete', 'tickSequences');
	const fieldFile = chunkWith('The clipboard is empty', 'This field cannot take a paste');
	const lookFile = chunkWith('KHR_animation_pointer', 'KHR_node_visibility');
	const storeFile = chunkWith('application/x-tpprof', 'Imported ');
	console.log('chunks:', JSON.stringify({ seqFile, fieldFile, lookFile, storeFile }));
	h.check(!!(seqFile && fieldFile && lookFile && storeFile), 'P0 premise: the four lazy files are found in the build');
	// first-use-chunk: the vite group 'first-use' puts the field clipboard, the Profiler store and the look writer in ONE file
	h.check(fieldFile === lookFile && fieldFile === storeFile, 'P0 premise: the first-use group is one file');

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
	h.check(fieldBlock.refused === 0, `F0 premise: A booted and connected without asking for the first-use file (${fieldBlock.refused} refused)`);

	// ---- S: the sequence-run chunk -------------------------------------------------------------------------------
	console.log('\n=== S. the sequence-run chunk blocked, then unblocked ===');
	h.check(seqBlock.refused > 0, `S0 premise: A booted with the sequence file refused (${seqBlock.refused} requests)`);
	const seen = [];
	pa.on('request', (r) => /\/_app\/immutable\//.test(r.url()) && seen.push(r.url().split('/').pop()));
	globalThis.__seen = seen;
	const seqReqs = [];
	pa.on('requestfinished', (r) => r.url().endsWith('/' + seqFile) && seqReqs.push('ok'));

	// B (loaded) makes a sequence and edits it, in order; they reach A while it cannot apply them
	const bId = await pb.evaluate(() => {
		const S = window.__stores.sequences;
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
		const S = window.__stores.sequences;
		const id = S.createSequence('From A');
		const tr = S.addTrack(id, 'caption');
		const item = S.addItem(id, tr, { t: 1, dur: 2, text: 'a-one' });
		S.updateItem(id, item?.id ?? item, { text: 'a-two' });
		return id;
	});
	await h.eventually(() => Promise.resolve(seqBlock.refused), (n) => n > 0, 'S1 the door asked for the file (and was refused)', 15000);
	console.log('chunks requested since the block:', JSON.stringify(seen));
	const mid = await seqState(pa);
	h.check(!mid.some((s) => s.name === 'B two'), `S1 while blocked B's edits wait (A holds ${JSON.stringify(mid.map((s) => s.name))})`);
	h.check((await seqState(pb)).some((s) => s.name === 'B two'), 'S1 premise: B holds its own edits');
	h.check((await seqState(pb)).every((s) => s.name !== 'From A'), 'S1 ...and A\'s edit has not been sent (it waits too)');
	await pa.waitForTimeout(6000); // past the first retry: still blocked, still waiting, nothing sent or applied
	const refusedLate = seqBlock.refused;
	h.check(refusedLate >= 2, `S2 the door asks again on its timer while blocked (${refusedLate} refused requests)`);
	h.check((await seqState(pb)).every((s) => s.name !== 'From A'), 'S2 still nothing sent from A');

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
	h.check(seqReqs.length >= 1 && seqBlock.served >= 1, `S6 the file loaded once unblocked (${seqBlock.served} served)`);

	// undo still works on A: the waiting local edits became undo steps
	const depth = () => pa.evaluate(() => new Promise((r) => window.__stores.history.undoStack.subscribe((s) => r(s.length))()));
	const d0 = await depth();
	h.check(d0 > 0, `S7 A has undo steps from its waiting edits (${d0})`);
	await pa.evaluate(() => window.__stores.history.undo());
	await pa.waitForTimeout(800);
	const afterUndo = await seqState(pa);
	const changed = JSON.stringify(afterUndo) !== JSON.stringify(A1);
	h.check(changed, `S7 undo changes A's timeline (${JSON.stringify(afterUndo.find((s) => s.name === 'From A') ?? null)})`);
	await pa.evaluate(() => window.__stores.history.redo?.());
	await pa.waitForTimeout(500);
	h.check(aId && bId && true, 'S8 (ids used)');

	// ---- F: the field clipboard chunk ----------------------------------------------------------------------------
	console.log('\n=== F. the field clipboard chunk ===');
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
	await h.eventually(() => Promise.resolve(fieldBlock.refused - f0), (n) => n > 0, 'F1 the right-click asked for the first-use file (refused)', 10000);
	await pa.waitForTimeout(1000);
	h.check((await pa.locator('[role="menuitem"]').count()) === 0, 'F1 no field menu while the file is missing');
	h.check((await staleCard(pa)) > 0, 'F1 the page says it could not load (the Reload card)');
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
	h.check(fieldBlock.refused > p0, `P1 the recording asked for the store file (${fieldBlock.refused - p0} refused)`);
	h.check(stopRes.startsWith('threw'), `P1 the stop says the save did not happen (${stopRes})`);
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
	h.check(fieldBlock.refused > g0, `G1 the export asked for the look writer (${fieldBlock.refused - g0} refused)`);
	h.check(blockedFile !== null && blockedFile.includes('"asset"'), 'G1 the export still downloaded (the scene is not lost)');
	h.check(!!blockedFile && !blockedFile.includes('KHR_animation_pointer'), 'G1 ...without look animation');
	h.check(await h.toastShown(pa, 'look animation (material, light, field of view) could not be added'), 'G1 one note says what the file lacks');
	// ---- unblock the one first-use file; every row repeats ----
	fieldBlock.on = false;
	console.log('\n=== unblocked: F2 / P3 / G2 ===');
	await rclick();
	await h.eventually(() => pa.locator('[role="menuitem"]').count(), (n) => n > 0, 'F2 unblocked, the same right-click opens the field menu', 10000);
	await pa.keyboard.press('Escape');
	await h.eventually(names, (l) => l.includes(recName), 'P3 the take that was kept is saved and listed', 30000);
	const okFile = await exportNow();
	h.check(!!okFile && okFile.includes('KHR_animation_pointer'), 'G2 the export carries the look animation');
	h.check(fieldBlock.served >= 1, `G2 unblocked, the first-use file was fetched (${fieldBlock.served})`);

	await h.finish(browser);
});
