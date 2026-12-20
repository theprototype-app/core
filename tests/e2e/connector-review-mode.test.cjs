// review-mode (c): THE AI READS, PLACES, RESOLVES AND WALKS THE NOTES through a real connector tab (fake relay), with a
// second tab connected as a peer. Scene content is read back on B; the walk is A's own screen.
//   1. a note at a POINT on no object (update_objects "note:new" {position}) reaches B at that spot; one on an object (on)
//   2. resolve with a reply in one row: B has the reply and resolved by "Claude for ..."; list_scene {notes: "open" |
//      "resolved"} filters, and rows say resolved; reopen
//   3. the guided walk: show camera {note: "next"} opens each note's card in pin order inside the person's Open filter
//      (the resolved one is skipped), the answer carries the note, list_scene says which note the person is at
//      (viewing), and Back closes the card
// Run: APP_URL='https://localhost:7395/' npm run e2e -- connector-review-mode
// (on the Mac two headless pages need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const notesOn = (peer) =>
	peer.page.evaluate(() => {
		const ah = window.__tp.test.v1.annotationsHandler;
		let list;
		ah.annotations.subscribe((x) => (list = x))();
		return list.map((a) => {
			const at = ah.annotationWorldPosition(a);
			return { id: a.id, text: a.text, on: a.objectUuid, author: a.author, resolved: a.resolved ?? null, at: at ? at.toArray().map((v) => Math.round(v * 100) / 100) : null, replies: (a.replies ?? []).filter((r) => !r.deleted).map((r) => r.text) };
		});
	});
const cardOn = (peer) =>
	peer.page.evaluate(() => {
		let a;
		window.__tp.test.v1.annotationsHandler.activeAnnotation.subscribe((x) => (a = x))();
		return a?.id ?? null;
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit') => {
		const id = 'r' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	// 2.3.2 (#1192): an update that changed nothing answers as an error ({type: 'error', error: {message}}); read its words
	const row = (r) => r?.updated?.[0] ?? (typeof r?.error === 'string' ? { error: r.error } : r?.type === 'error' ? { error: r.error?.message ?? '' } : r?.code && r?.message ? { error: r.message } : r);

	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Door', position: [-2, 1, 0] }] });
	const door = made?.created?.[0]?.uuid;
	h.check(!!door, `a box (${short(made)})`);

	// 1. notes at a point
	const free = await call('update_objects', { updates: [{ uuid: 'note:new', position: [3, 0.5, 3], note: { text: 'A bench here?', title: 'Bench' } }] });
	const freeId = row(free)?.note?.id;
	h.check(!!freeId && row(free).uuid === 'note:' + freeId, `a note at a point on no object (${short(free)})`);
	await h.eventually(() => notesOn(B), (n) => n.some((x) => x.id === freeId && x.on === 'scene' && JSON.stringify(x.at) === '[3,0.5,3]' && /^Claude for /.test(x.author)), 'B: the note sits at [3, 0.5, 3] on the scene, by "Claude for ..."', 15000);
	const onDoor = await call('update_objects', { updates: [{ uuid: 'note:new', position: [-2, 2.2, 0], on: door, note: 'Door too narrow' }] });
	const doorId = row(onDoor)?.note?.id;
	await h.eventually(() => notesOn(B), (n) => n.some((x) => x.id === doorId && x.on === door && JSON.stringify(x.at) === '[-2,2.2,0]'), 'B: the note on the door, at the point given', 15000);
	const third = await call('update_objects', { updates: [{ uuid: 'note:new', position: [0, 3, 0], note: 'Roof colour' }] });
	const roofId = row(third)?.note?.id;
	const bad = await call('update_objects', { updates: [{ uuid: 'note:new', position: [1, 2], note: 'x' }] });
	h.check(/position: the point/.test(row(bad)?.error ?? ''), `a point that is not [x, y, z] is refused (${short(bad)})`);
	const far = await call('update_objects', { updates: [{ uuid: 'note:new', position: [500000, 0, 0], note: 'too far' }] });
	h.check(/within 100000 m/.test(row(far)?.error ?? ''), `a point beyond 100 km is refused (${short(far)})`);

	// 2. resolve, filter, reopen
	const rs = await call('update_objects', { updates: [{ uuid: 'note:' + doorId, reply: 'Widened to 1.2 m', resolved: true }] });
	h.check(row(rs)?.did === 'replied and resolved', `reply and resolve in one row (${short(rs)})`);
	await h.eventually(() => notesOn(B), (n) => { const d = n.find((x) => x.id === doorId); return !!d && /^Claude for /.test(d.resolved?.by ?? '') && d.replies[0] === 'Widened to 1.2 m'; }, 'B: resolved by "Claude for ..." with the reply', 15000);
	const op = await call('list_scene', { notes: 'open' }, 'read');
	h.check(op?.count === 2 && op.of === 3 && !op.notes.some((x) => x.id === doorId), `list_scene {notes: "open"} (${short(op)})`);
	const rv = await call('list_scene', { notes: 'resolved' }, 'read');
	h.check(rv?.count === 1 && rv.notes[0].id === doorId && /^Claude for /.test(rv.notes[0].resolved?.by ?? ''), `list_scene {notes: "resolved"} says who (${short(rv)})`);
	const all = await call('list_scene', { notes: true }, 'read');
	h.check(all?.notes?.find((x) => x.id === freeId)?.on === 'scene' && JSON.stringify(all.notes.find((x) => x.id === freeId).position) === '[3,0.5,3]', `a point note reads on: "scene" and its position (${short(all?.notes?.[0])})`);
	const typo = await call('update_objects', { updates: [{ uuid: 'note:' + doorId, resolved: 'yes' }] });
	h.check(/resolved: true/.test(row(typo)?.error ?? ''), `resolved takes true or false only (${short(typo)})`);

	// 3. the guided walk, inside the person's Open filter
	await A.page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:camera', 'always'));
	await A.page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	await A.page.evaluate(() => window.__tp.test.v1.annotationsHandler.noteStatusFilter.set('open'));
	const s1 = await call('show', { action: 'camera', camera: { note: 'next' } });
	h.check(s1?.moved === true && s1.note?.id === freeId && s1.note.text === 'A bench here?', `next: the first open note, with its text (${short(s1)})`);
	await h.eventually(() => cardOn(A), (id) => id === freeId, 'A: its card is open', 5000);
	h.check((await cardOn(B)) === null, 'B: no card opened (the walk is A\'s screen)');
	await new Promise((r) => setTimeout(r, 2100)); // one camera move per 2 s
	const s2 = await call('show', { action: 'camera', camera: { note: 'next' } });
	h.check(s2?.note?.id === roofId, `next skips the resolved door note (${short(s2?.note)})`);
	await h.eventually(() => cardOn(A), (id) => id === roofId, 'A: the roof note\'s card is open', 5000);
	// a card open for writing (edit mode) blocks the walk, so nothing unsaved is lost
	await A.page.evaluate((id) => window.__tp.test.v1.annotationsHandler.activeAnnotation.set({ id, mode: 'edit' }), roofId);
	await new Promise((r) => setTimeout(r, 2100));
	const s3 = await call('show', { action: 'camera', camera: { note: 'next' } });
	h.check(s3?.moved !== true && /open for writing/.test(JSON.stringify(s3)), `the walk refuses while a note card is in edit mode (${short(s3)})`);
	h.check((await cardOn(A)) === roofId, 'the edit card is still open');
	await A.page.evaluate((id) => window.__tp.test.v1.annotationsHandler.activeAnnotation.set({ id, mode: 'view' }), roofId);
	const vw = await call('list_scene', { notes: 'open' }, 'read');
	h.check(vw?.viewing === roofId, `list_scene says which note the person is at (${short(vw?.viewing)})`);
	await A.page.locator('#note-resolve').click(); // the person resolves it on the card
	await h.eventually(() => notesOn(B), (n) => !!n.find((x) => x.id === roofId)?.resolved, 'B: the person\'s Resolve on the card', 15000);
	const bk = await call('show', { action: 'back' });
	h.check(bk?.back === true, `Back (${short(bk)})`);
	await h.eventually(() => cardOn(A), (id) => id === freeId, 'A: Back puts the card that was open before back', 5000);
	await A.page.evaluate(() => window.__tp.test.v1.annotationsHandler.noteStatusFilter.set('all'));

	// reopen
	const ro = await call('update_objects', { updates: [{ uuid: 'note:' + doorId, resolved: false }] });
	h.check(row(ro)?.did === 'reopened', `reopen (${short(ro)})`);
	await h.eventually(() => notesOn(B), (n) => n.find((x) => x.id === doorId)?.resolved === null, 'B: the door note is open again', 15000);

	await h.finish(browser);
});
