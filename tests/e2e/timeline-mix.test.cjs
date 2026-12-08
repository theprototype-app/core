// 77 cut-b — THE MIX CONTROLS from the UI (the maths are unit rows in mixCore; the agent fields
// are agent-video-desk-77 sections 5-6). One page:
//   1. a Sound item's inspector: "Volume here" keys the curve at the playhead (count + Clear volume),
//      "Fade in" writes the sound's fade (`trans`)
//   2. the track menu: "Mark as dialogue" on one track, "Duck under dialogue ▸ Deep (10%)" on another
//   3. the Recording dialog on a timeline offers "Captions file (.vtt)" and keeps the choice
// Counterfactual: on #860's head (11f46061f) there is no #timeline-item-vol (step 1 fails first).
// Run: e2e-slot --dev <lane> <port> -- env APP_URL=https://localhost:<port>/ node tests/e2e/timeline-mix.test.cjs
const h = require('./helpers.cjs');

const seqOf = (page, id) => page.evaluate((sid) => window.__tp.test.v1.sequences.sequenceOf(sid), id);
async function until(fn, pred, ms = 15000) {
	const end = Date.now() + ms;
	let v = await fn();
	while (!pred(v) && Date.now() < end) {
		await new Promise((r) => setTimeout(r, 200));
		v = await fn();
	}
	return v;
}
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

h.run(async () => {
	const browser = await h.launch({});
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const pa = A.page;

	// ---------- setup: a sequence with a dialogue track and a music track ----------
	await pa.evaluate(() => window.__tp.test.v1.timelineClose.set(false));
	await pa.locator('.tl-root').first().waitFor({ state: 'visible', timeout: 20000 });
	await pa.locator('.tl-root button:has-text("New sequence")').click();
	const ids = await pa.evaluate(() => {
		const S = window.__tp.test.v1.sequences;
		let sid;
		S.activeSequence.subscribe((v) => (sid = v))();
		S.updateSequence(sid, { duration: 8 });
		const talk = S.addTrack(sid, 'audio', 'Talk');
		const music = S.addTrack(sid, 'audio', 'Music');
		const line = S.addItem(sid, talk, { t: 1, dur: 4, name: 'line' });
		S.addItem(sid, music, { t: 0, dur: 8, name: 'bed' });
		return { sid, talk, music, line };
	});
	let doc = await seqOf(pa, ids.sid);
	const lineItem = doc.tracks.find((t) => t.id === ids.talk)?.items[0];
	h.check(!!lineItem, `two sound tracks with an item each (${doc.tracks.map((t) => t.kind + ':' + t.items.length).join(', ')})`);

	// ---------- 1. the sound's inspector ----------
	await pa.evaluate(([id]) => window.__tp.test.v1.sequencePlayer.scrubSequence(id, 2), [ids.sid]);
	await pa.locator(`.tl-item[data-item-id="${lineItem.id}"]`).click({ position: { x: 30, y: 8 } });
	const vol = pa.locator('#timeline-item-vol');
	await vol.waitFor({ state: 'visible', timeout: 15000 });
	await vol.click();
	await pa.waitForTimeout(150);
	await vol.fill('0.4');
	await vol.press('Enter');
	doc = await until(() => seqOf(pa, ids.sid), (d) => (d.tracks.find((t) => t.id === ids.talk)?.items[0]?.vol ?? []).length === 1);
	let it = doc.tracks.find((t) => t.id === ids.talk).items[0];
	h.check(it.vol?.length === 1 && near(it.vol[0].t, 1) && near(it.vol[0].v, 0.4), `"Volume here" keyed 0.4 at the playhead, in item seconds (${JSON.stringify(it.vol)})`);
	h.check(/1 volume key/.test((await pa.locator('#timeline-item-vol-keys').textContent().catch(() => '')) || ''), 'the inspector counts the key');
	const fade = pa.locator('#timeline-item-fadein');
	await fade.click();
	await pa.waitForTimeout(150);
	await fade.fill('0.5');
	await fade.press('Enter');
	doc = await until(() => seqOf(pa, ids.sid), (d) => !!d.tracks.find((t) => t.id === ids.talk)?.items[0]?.trans);
	it = doc.tracks.find((t) => t.id === ids.talk).items[0];
	h.check(it.trans?.kind === 'fade' && near(it.trans.dur, 0.5), `"Fade in" wrote the sound's fade (${JSON.stringify(it.trans)})`);
	await pa.locator('#timeline-item-vol-clear').click();
	doc = await until(() => seqOf(pa, ids.sid), (d) => !(d.tracks.find((t) => t.id === ids.talk)?.items[0]?.vol ?? []).length);
	it = doc.tracks.find((t) => t.id === ids.talk).items[0];
	h.check(!(it.vol ?? []).length, 'Clear volume takes the keys away');

	// ---------- 2. the track menu ----------
	await pa.locator(`[data-track-menu="${ids.talk}"]`).click();
	await pa.getByRole('menuitem', { name: 'Mark as dialogue' }).click();
	doc = await until(() => seqOf(pa, ids.sid), (d) => !!d.tracks.find((t) => t.id === ids.talk)?.voice);
	h.check(!!doc.tracks.find((t) => t.id === ids.talk)?.voice, 'the track menu marks Talk as dialogue');
	await pa.locator(`[data-track-menu="${ids.music}"]`).click();
	await pa.getByRole('menuitem', { name: /Duck under dialogue/ }).click();
	await pa.getByRole('menuitem', { name: 'Deep (10%)', exact: true }).click();
	doc = await until(() => seqOf(pa, ids.sid), (d) => d.tracks.find((t) => t.id === ids.music)?.duck === 0.1);
	h.check(doc.tracks.find((t) => t.id === ids.music)?.duck === 0.1, `Duck under dialogue ▸ Deep sets Music's duck to 0.1 (${doc.tracks.find((t) => t.id === ids.music)?.duck})`);

	// ---------- 3. the Recording dialog's captions file ----------
	await pa.evaluate(() => {
		const R = window.__tp.test.v1.recordingStores;
		R.setRecordingPrefs({ mode: 'timeline', captionsFile: false });
		R.recordingOpen.set(true);
	});
	await pa.waitForSelector('#recording-dialog', { timeout: 20000 });
	const cap = pa.locator('#recording-captions-file');
	await cap.waitFor({ state: 'visible', timeout: 15000 });
	await cap.click();
	const prefs = await pa.evaluate(() => {
		let p;
		window.__tp.test.v1.recordingStores.recordingPrefs.subscribe((v) => (p = v))();
		return p;
	});
	h.check(prefs.captionsFile === true, `the Recording dialog's "Captions file (.vtt)" box keeps the choice (${prefs.captionsFile})`);
	h.check(!h.pageErrors(A).length, `no page errors (${h.pageErrors(A).slice(0, 2).join(' | ') || 'none'})`);
	await h.finish(browser);
});
