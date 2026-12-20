// ai-marks: THE AI DRAWS AMONG THE OBJECTS AND POINTS AT ONE, through a real connector tab (fake relay), with a second
// tab connected as a peer.
//   1. update_objects "note:new" {marks}: an arrow, a ring and a path ride the note to B (world points come back on
//      list_scene) and are drawn in B's 3D view; a wrong list is refused whole and draws nothing
//   2. marks on a note on an object move with the object
//   3. hidden with the pins (B's Pins switch), the Resolved filter and Interact; back when they are back
//   4. "note:<id>" {marks: []} takes the drawing away; history undo puts it back on B
//   5. show guide_marks kind "glow": outlines the object on A only (aiGlow), never sent to B; clear_guide_marks ends it
// Run: APP_URL='https://localhost:7395/' npm run e2e -- connector-note-marks
// (on the Mac two headless pages need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const marksOn = (peer, id) =>
	peer.page.evaluate((nid) => {
		let list;
		window.__tp.test.v1.annotationsHandler.annotations.subscribe((x) => (list = x))();
		const n = list.find((a) => a.id === nid);
		return n ? (n.marks ?? []).map((m) => m.kind) : null;
	}, id);
const drawn = (peer) => peer.page.evaluate(() => (window.__noteMarks ? window.__noteMarks() : null));
const glowOn = (peer) =>
	peer.page.evaluate(() => {
		let g;
		window.__tp.test.v1.aiGlow.subscribe((x) => (g = x))();
		return g;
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
	const row = (r) => r?.updated?.[0] ?? (typeof r?.error === 'string' ? { error: r.error } : r?.type === 'error' ? { error: r.error?.message ?? '' } : r?.code && r?.message ? { error: r.message } : r);

	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Table', position: [2, 0.5, 0] }] });
	const table = made?.created?.[0]?.uuid;
	h.check(!!table, `a box (${short(made)})`);

	// 1. a drawing on a note at a point
	const marks = [
		{ kind: 'arrow', points: [[0, 2, 0], [2, 1.2, 0]] },
		{ kind: 'ring', points: [[2, 0.05, 0]], r: 0.9 },
		{ kind: 'path', points: [[-2, 0.05, -2], [0, 0.05, -1], [1, 0.05, 1]], head: true }
	];
	const a1 = await call('update_objects', { updates: [{ uuid: 'note:new', position: [0, 2, 0], note: 'Walk this way to the table', marks }] });
	const noteId = row(a1)?.note?.id;
	h.check(!!noteId && row(a1)?.marks === 3 && /Everyone in the session/.test(row(a1)?.seen ?? ''), `a note with three marks, the answer says who sees it (${short(a1)})`);
	await h.eventually(() => marksOn(B, noteId), (k) => JSON.stringify(k) === '["arrow","ring","path"]', 'B: the note carries arrow, ring and path', 15000);
	await h.eventually(() => drawn(B), (d) => d?.notes === 1 && d.meshes >= 10, 'B: the drawing is in the 3D view (two passes per stroke)', 10000);
	const rd = await call('list_scene', { notes: noteId }, 'read');
	const rm = rd?.notes?.[0]?.marks;
	h.check(Array.isArray(rm) && JSON.stringify(rm[0].points) === '[[0,2,0],[2,1.2,0]]' && rm[1].r === 0.9 && rm[2].head === true, `list_scene reads the marks back in world points (${short(rm)})`);

	const bad = await call('update_objects', { updates: [{ uuid: 'note:new', position: [0, 1, 0], note: 'x', marks: [marks[0], { kind: 'ring', points: [[0, 0, 0]] }] }] });
	h.check(/nothing was drawn: marks\[1\]: r:/.test(row(bad)?.error ?? ''), `one wrong mark refuses the list (${short(bad)})`);
	const nine = await call('update_objects', { updates: [{ uuid: 'note:' + noteId, marks: Array(9).fill(marks[0]) }] });
	h.check(/at most 8/.test(row(nine)?.error ?? ''), `at most 8 marks on a note (${short(nine)})`);

	// 2. on an object: moves with it
	const a2 = await call('update_objects', { updates: [{ uuid: 'note:new', position: [2, 1.5, 0], on: table, note: 'Too low', marks: [{ kind: 'arrow', points: [[2, 2.5, 0], [2, 1.05, 0]] }] }] });
	const tableNote = row(a2)?.note?.id;
	h.check(!!tableNote, `a note with an arrow on the table (${short(a2)})`);
	await call('update_objects', { updates: [{ uuid: table, position: [4, 0.5, 0] }] });
	const moved = await call('list_scene', { notes: tableNote }, 'read');
	h.check(JSON.stringify(moved?.notes?.[0]?.marks?.[0]?.points) === '[[4,2.5,0],[4,1.05,0]]', `the arrow moved with the table (${short(moved?.notes?.[0]?.marks)})`);
	await h.eventually(() => drawn(B), (d) => d?.notes === 2, 'B: two drawings', 10000);

	// 3. hidden with the pins, the filter and Interact
	await B.page.evaluate(() => window.__tp.test.v1.annotationsHandler.showNotePins.set(false));
	await h.eventually(() => drawn(B), (d) => d?.notes === 0, 'B: Pins off hides every drawing', 5000);
	await B.page.evaluate(() => window.__tp.test.v1.annotationsHandler.showNotePins.set(true));
	await h.eventually(() => drawn(B), (d) => d?.notes === 2, 'B: Pins on brings them back', 5000);
	await call('update_objects', { updates: [{ uuid: 'note:' + tableNote, resolved: true }] });
	await B.page.evaluate(() => window.__tp.test.v1.annotationsHandler.noteStatusFilter.set('open'));
	await h.eventually(() => drawn(B), (d) => d?.notes === 1, 'B: the Open filter hides the resolved note\'s drawing', 10000);
	await B.page.evaluate(() => window.__tp.test.v1.annotationsHandler.noteStatusFilter.set('all'));
	await B.page.evaluate(() => window.__tp.test.v1.editorMode.set('interact'));
	await h.eventually(() => drawn(B), (d) => d?.notes === 0, 'B: no drawing in Interact (play\'s view)', 5000);
	await B.page.evaluate(() => window.__tp.test.v1.editorMode.set('edit'));
	await h.eventually(() => drawn(B), (d) => d?.notes === 2, 'B: back in Edit', 5000);

	// 4. take it away, undo puts it back
	const rm0 = await call('update_objects', { updates: [{ uuid: 'note:' + noteId, marks: [] }] });
	h.check(row(rm0)?.did === 'took the marks away', `marks [] takes the drawing away (${short(rm0)})`);
	await h.eventually(() => marksOn(B, noteId), (k) => Array.isArray(k) && k.length === 0, 'B: the note has no marks', 15000);
	const un = await call('history', { action: 'undo' });
	h.check(!/error/i.test(short(un).slice(0, 40)), `undo (${short(un)})`);
	await h.eventually(() => marksOn(B, noteId), (k) => JSON.stringify(k) === '["arrow","ring","path"]', 'B: undo brings the drawing back', 15000);

	// 5. the glow: on A only
	const g = await call('show', { action: 'guide_marks', guide_marks: { marks: [{ kind: 'glow', object: table }, { kind: 'label', object: table, text: 'this table' }] } });
	h.check(g?.shown === 2 && g.marks?.[0]?.where === 'outlined in the 3D view', `a glow and a label (${short(g)})`);
	h.check(JSON.stringify(await glowOn(A)) === JSON.stringify([table]), 'A: the table glows');
	await new Promise((r) => setTimeout(r, 1500));
	h.check(JSON.stringify(await glowOn(B)) === '[]', 'B: nothing glows (marks are never sent)');
	const gt = await call('show', { action: 'guide_marks', guide_marks: { marks: [{ kind: 'glow', at: [0, 0, 0] }] } });
	h.check(/a glow outlines an object/.test(JSON.stringify(gt)), `a glow needs an object (${short(gt)})`);
	const cl = await call('show', { action: 'clear_guide_marks' });
	h.check(cl?.cleared === true, `clear_guide_marks (${short(cl)})`);
	h.check(JSON.stringify(await glowOn(A)) === '[]', 'A: the glow is gone');

	await h.finish(browser);
});
