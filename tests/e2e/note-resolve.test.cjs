// review-mode (a + b): a note thread is Open or Resolved. Resolve / Reopen on the note card rides the note's ordinary
// `annotation` set (no new message), is ONE undo step that replicates, and reaches a person who joins later. The
// Open / Resolved / All switch is THIS device's: it filters the Notes drawer, the pins in the scene and the card's
// ‹ › walk, and another person's view is untouched. (b) A saved scene opened with nobody connected: its notes are
// read, answered and resolved there, and all of it is kept by the save.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const pa = A.page;

	const note = (/** @type {any} */ page, /** @type {string} */ id) =>
		page.evaluate((nid) => {
			let v;
			window.__tp.test.v1.annotationsHandler.annotations.subscribe((x) => (v = x))();
			const n = v.find((a) => a.id === nid);
			return n ? { text: n.text, resolved: n.resolved ?? null, replies: (n.replies ?? []).filter((r) => !r.deleted).map((r) => r.text) } : null;
		}, id);
	const topLabel = (/** @type {any} */ page) =>
		page.evaluate(() => {
			let st;
			window.__tp.test.v1.history.undoStack.subscribe((x) => (st = x))();
			const e = st[st.length - 1];
			return e ? e.kind + ':' + e.label : '';
		});
	const pinIds = (/** @type {any} */ page) =>
		page.evaluate(() => {
			let v;
			window.__tp.test.v1.annotationsHandler.noteMarkers.subscribe((x) => (v = x))();
			return (v ?? []).map((m) => m.id).sort();
		});
	/** three notes on a new box: returns their ids in pin order @param {any} page */
	const threeNotes = (page) =>
		page.evaluate(async () => {
			const t = window.__tp.test.v1;
			t.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 800));
			let g;
			t.objectsGroup.subscribe((x) => (g = x))();
			const box = g.children[g.children.length - 1];
			const ah = t.annotationsHandler;
			const ids = [];
			for (const [i, text] of ['Door too narrow?', 'Window height', 'Roof colour'].entries()) {
				ah.addAnnotation(box.uuid, [i, 1.5, 0]);
				let cur;
				ah.activeAnnotation.subscribe((a) => (cur = a))();
				ah.setAnnotation({ ...cur.draft, text });
				ah.activeAnnotation.set(null);
				ids.push(cur.draft.id);
			}
			return ids;
		});

	const [n1, n2, n3] = await threeNotes(pa);
	await h.eventually(() => note(B.page, n3), (n) => n?.text === 'Roof colour', 'premise: B holds the three notes');
	h.check((await note(pa, n1)).resolved === null, '0.1 a new note is Open (no resolved field)');

	// ---- 1. Resolve on the card: B sees it, one undo step that replicates --------------------
	await pa.evaluate((id) => window.__tp.test.v1.annotationsHandler.openAnnotation(id, 'view'), n1);
	await h.eventually(() => pa.locator('#note-resolve').isVisible(), (v) => v, '1.1 the note card has Resolve');
	await pa.locator('#note-resolve').click();
	await h.eventually(() => note(B.page, n1), (n) => !!n?.resolved?.by, '1.2 the resolve reaches B, with who resolved it');
	h.check(await pa.locator('#note-resolved-line').isVisible(), '1.3 the card says Resolved by');
	h.check((await pa.locator('#note-resolve').innerText()).includes('Reopen'), '1.4 and offers Reopen');
	h.check((await topLabel(pa)) === 'annotation:Resolve note', `1.5 resolving is ONE undo step (${await topLabel(pa)})`);
	await pa.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => note(B.page, n1), (n) => n && n.resolved === null, '1.6 undo reopens it on B too');
	await pa.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => note(B.page, n1), (n) => !!n?.resolved, '1.7 redo resolves it again on B');

	// ---- 2. B answers the resolved thread and reopens it: replies and status both survive ------
	await B.page.evaluate((id) => window.__tp.test.v1.annotationsHandler.addReply(id, 'Not done: still 0.8 m'), n1);
	await B.page.evaluate((id) => window.__tp.test.v1.annotationsHandler.setNoteResolved(id, false), n1);
	await h.eventually(() => note(pa, n1), (n) => n && n.resolved === null && n.replies.includes('Not done: still 0.8 m'), '2.1 A sees the reply and the thread Open again');
	await pa.evaluate((id) => window.__tp.test.v1.annotationsHandler.setNoteResolved(id, true), n1);
	await h.eventually(() => note(B.page, n1), (n) => !!n?.resolved, '2.2 premise: n1 resolved again');

	// ---- 3. the Open / Resolved / All switch: drawer, pins and the card walk, this device only ---
	await pa.evaluate(() => window.__tp.test.v1.annotationsHandler.activeAnnotation.set(null));
	await pa.evaluate(() => window.__tp.test.v1.notesDrawerOpen.set(true));
	await h.eventually(() => pa.locator('#notes-filter').isVisible(), (v) => v, '3.1 the Notes drawer has the Open / Resolved / All switch');
	h.check((await pa.locator('#notes-drawer .notes-row').count()) === 3, '3.2 All (the default) lists the three notes');
	await pa.locator('#notes-filter button', { hasText: 'Open' }).click();
	await h.eventually(() => pa.locator('#notes-drawer .notes-row').count(), (c) => c === 2, '3.3 Open lists the two open notes');
	await h.eventually(() => pinIds(pa), (ids) => ids.length === 2 && !ids.includes(n1), '3.4 and the scene pins only those two');
	h.check((await pinIds(B.page)).length === 3, '3.5 B still sees all three (the switch is this device\'s)');
	await pa.evaluate((id) => window.__tp.test.v1.annotationsHandler.openAnnotation(id, 'view'), n2);
	await h.eventually(() => pa.locator('#note-next').isVisible(), (v) => v, 'premise: the card walk shows');
	h.check((await pa.locator('.note-pos').innerText()).trim() === '1/2', `3.6 the card's walk counts the open notes only (${await pa.locator('.note-pos').innerText()})`);
	await pa.locator('#note-next').click();
	await h.eventually(() => pa.evaluate(() => { let a; window.__tp.test.v1.annotationsHandler.activeAnnotation.subscribe((x) => (a = x))(); return a?.id; }), (id) => id === n3, '3.7 Next skips the resolved note');
	await pa.evaluate(() => window.__tp.test.v1.annotationsHandler.activeAnnotation.set(null));
	await pa.locator('#notes-filter button', { hasText: 'Resolved' }).click();
	await h.eventually(() => pa.locator('#notes-drawer .notes-row').count(), (c) => c === 1, '3.8 Resolved lists the one resolved note');
	await pa.locator('#notes-filter button', { hasText: 'All' }).click();
	await pa.evaluate(() => window.__tp.test.v1.notesDrawerOpen.set(false));

	// ---- 3b. Add note here: the viewport menu on empty space pins a note at that spot, on no object --
	const vp = await pa.evaluate(() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return { x: Math.round(r.left + r.width * 0.3), y: Math.round(r.top + r.height * 0.6) }; });
	await pa.evaluate((p) => window.__tp.test.v1.viewportMenu.set({ x: p.x, y: p.y, point: [4, 0, -3] }), vp);
	await pa.locator('[role="menuitem"]', { hasText: 'Add note here' }).first().click();
	await h.eventually(() => pa.locator('.note-card textarea').isVisible(), (v) => v, '3b.1 Add note here opens a new note card');
	await pa.locator('.note-card textarea').fill('A tree here');
	await pa.locator('.note-card textarea').press('Enter');
	const placed = (/** @type {any} */ page) =>
		page.evaluate(() => {
			const ah = window.__tp.test.v1.annotationsHandler;
			let v;
			ah.annotations.subscribe((x) => (v = x))();
			const n = v.find((a) => a.text === 'A tree here');
			const at = n && ah.annotationWorldPosition(n);
			return n ? { on: n.objectUuid, at: at ? at.toArray().map((x) => Math.round(x * 100) / 100) : null } : null;
		});
	await h.eventually(() => placed(B.page), (n) => n?.on === 'scene' && JSON.stringify(n.at) === '[4,0,-3]', '3b.2 B has the note at [4, 0, -3] on no object');
	await pa.evaluate(() => window.__tp.test.v1.annotationsHandler.activeAnnotation.set(null));
	// the orphan sweep twice, past its grace window: a note on no object must not be taken for an orphan
	await pa.evaluate(() => window.__tp.test.v1.annotationsHandler.sweepAnnotations());
	await pa.waitForTimeout(3300);
	await pa.evaluate(() => window.__tp.test.v1.annotationsHandler.sweepAnnotations());
	h.check(JSON.stringify((await placed(pa))?.at) === '[4,0,-3]', '3b.3 and it stays (the sweep does not take it for an orphan)');

	// ---- 4. a person who joins later gets the status ---------------------------------------------
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => note(C.page, n1), (n) => !!n?.resolved && n.replies.includes('Not done: still 0.8 m'), '4.1 a late joiner gets the resolved thread with its replies');
	h.check((await note(C.page, n2))?.resolved === null, '4.2 and the open ones Open');

	// ---- 5. (b) a saved scene with nobody connected: read, answer, resolve, kept ---------------
	const D = await h.setupPage(browser, 'D');
	const pd = D.page;
	const [d1] = await threeNotes(pd);
	const saveOpen = async (/** @type {string} */ name) => {
		const saved = await pd.evaluate(async (n) => !!(await window.__tp.test.v1.levels.saveSceneAsLevel(n, null)), name);
		h.check(saved, 'premise: the scene is saved as ' + name);
		await h.freshReload(D);
		// since #1164 autosave writes a new object within 2 s, so D's reload finds a snapshot and asks "Restore previous
		// session?" (a true modal). Unanswered, it took the reply field's focus and the Enter meant for the reply pressed
		// Restore. A person opening a saved scene declines the old session first; the check below is unchanged.
		await h.answerRestore(D, 'dismiss');
		await pd.evaluate((n) => window.__tp.test.v1.levels.travelToLevel(window.__tp.test.v1.projectManifest.latestSceneHash(n), n), name);
		await pd.waitForTimeout(3000);
	};
	await saveOpen('review-solo');
	h.check((await pd.evaluate(() => Object.keys(window.__tp.test.v1.peers ? (() => { let p; window.__tp.test.v1.peers.subscribe((x) => (p = x))(); return p?.connections ?? {}; })() : {}).length)) === 0, 'premise: D is in no live session');
	await h.eventually(() => note(pd, d1), (n) => n?.text === 'Door too narrow?', '5.1 the saved scene\'s notes are there to read');
	await pd.evaluate((id) => window.__tp.test.v1.annotationsHandler.openAnnotation(id, 'view'), d1);
	await h.eventually(() => pd.locator('#note-reply-input').isVisible(), (v) => v, '5.2 the card can be answered with nobody connected');
	await pd.locator('#note-reply-input').fill('Widened to 1.2 m');
	await pd.keyboard.press('Enter');
	await pd.locator('#note-resolve').click();
	await h.eventually(() => note(pd, d1), (n) => !!n?.resolved && n.replies.includes('Widened to 1.2 m'), '5.3 answered and resolved');
	await saveOpen('review-solo');
	await h.eventually(() => note(pd, d1), (n) => !!n?.resolved && n.replies.includes('Widened to 1.2 m'), '5.4 the save keeps the answer and the resolved status');

	await h.finish(browser);
});
