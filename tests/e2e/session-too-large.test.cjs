// 141.2: a scene too big to write out shows the too-large toast and the app keeps working.
//
// persistSession measured a save with JSON.stringify, and past V8's string limit (~512 MB) that call THROWS
// `RangeError: Invalid string length`. It escaped every save path as an uncaught rejection (the Sessions manager calls
// saveSession without awaiting it), so the user saw nothing at all. Building a real 512 MB scene in a test tab costs
// gigabytes, so the suite makes JSON.stringify throw the engine's own error for THIS ONE payload (the session named
// below) and leaves every other call alone. That is the exact exception V8 raises, at the exact call site.
const h = require('./helpers.cjs');

const HUGE = 'Huge141';
const SMALL = 'Small141';
const BACKUP = 'Backup before "' + SMALL + '"';
const STOPPED_B = '"' + SMALL + '" was not loaded. Nobody\'s scene changed.';

const sessionList = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.sessions.sessions.subscribe(r)()));
const objectNames = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r((g?.children ?? []).map((c) => c.name)))()));
const toastShown = (page, re) =>
	page.evaluate((src) => [...document.querySelectorAll('.tp-toast-text')].some((t) => new RegExp(src).test(t.textContent ?? '')), re.source);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 300));
	});
	h.check((await objectNames(A.page)).includes('Box'), '0.0 a scene to save (Box)');

	// 1 — the oversized save: the toast, no session written, nothing thrown out of the page
	await A.page.evaluate((name) => {
		const real = JSON.stringify;
		/** @type {any} */ (window).__realStringify = real;
		JSON.stringify = function (v, ...rest) {
			if (v && typeof v === 'object' && 'formatMinor' in v && Array.isArray(v.objects) && v.name === name)
				throw new RangeError('Invalid string length');
			return real.call(this, v, ...rest);
		};
		// fire-and-forget, the way SessionsManager.svelte calls it: an escaping throw is an UNHANDLED rejection
		void window.__tp.test.v1.sessions.saveSession(name);
	}, HUGE);
	await h.eventually(() => toastShown(A.page, /too large to save as a session/), (ok) => ok, '1.0 the too-large toast is shown');
	await A.page.waitForTimeout(500); // let a rejection, if any, reach the pageerror listener
	await A.page.evaluate(() => {
		JSON.stringify = /** @type {any} */ (window).__realStringify;
	});
	h.check((await sessionList(A.page)).every((s) => s.name !== HUGE), '1.1 no session was written for the oversized scene');
	const thrown = h.pageErrors(A).filter((e) => /Invalid string length/.test(e));
	h.check(thrown.length === 0, '1.2 nothing escaped the save (no uncaught RangeError): ' + JSON.stringify(thrown));
	h.check(!(await toastShown(A.page, new RegExp('Session saved: ' + HUGE))), '1.3 no "Session saved" for it');

	// 2 — the app keeps working: the scene is intact, editing works, the next save goes through
	h.check((await objectNames(A.page)).includes('Box'), '2.0 the scene is unchanged (Box still there)');
	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere 1');
		await new Promise((r) => setTimeout(r, 300));
	});
	const names = await objectNames(A.page);
	h.check(names.includes('Box') && names.includes('Sphere'), '2.1 editing still works (Sphere added)');
	const saved = await A.page.evaluate((name) => window.__tp.test.v1.sessions.saveSession(name).then((p) => p?.name ?? null), SMALL);
	h.check(saved === SMALL, '2.2 an ordinary save afterwards succeeds');
	const list = await sessionList(A.page);
	const row = list.find((s) => s.name === SMALL);
	h.check(!!row && row.count === 2, '2.3 it is in the Sessions list with both objects');
	await h.eventually(() => toastShown(A.page, new RegExp('Session saved: ' + SMALL)), (ok) => ok, '2.4 its "Session saved" toast');

	// 3 — sweep 3: A proposes a session to B, B accepts, A's own "Backup before" cannot be written. A is the one that
	// replicates the load, so NOBODY loads: A keeps its scene and gets a LASTING notice naming the session with a
	// Download scene button; B keeps its scene too. 141.186: B took its own backup before it answered, and when A
	// stops B is told in one notice and its accept state is cleared (sweep 1's "Known, left" 2).
	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create cone');
		await new Promise((r) => setTimeout(r, 300));
	});
	h.check((await objectNames(A.page)).includes('Cone'), '3.0 A has work past the saved session (Cone)');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => objectNames(B.page), (n) => n.includes('Cone') && n.includes('Box'), '3.1 B shares A\'s scene');
	await A.page.evaluate((name) => {
		const real = /** @type {any} */ (window).__realStringify;
		JSON.stringify = function (v, ...rest) {
			if (v && typeof v === 'object' && 'formatMinor' in v && Array.isArray(v.objects) && v.name === 'Backup before "' + name + '"')
				throw new RangeError('Invalid string length');
			return real.call(this, v, ...rest);
		};
	}, SMALL);
	await A.page.evaluate((id) => window.__tp.test.v1.sessions.requestLoadSession(id), row?.id);
	const ask = B.page.locator('.tp-toast', { hasText: /wants to load session/ }).getByRole('button', { name: 'Accept', exact: true });
	await ask.waitFor({ timeout: 15000 });
	await ask.click();
	const notice = A.page.locator('.tp-toast', { hasText: /was not replaced because its backup could not be saved/ });
	await notice.waitFor({ timeout: 20000 });
	const text = (await notice.locator('.tp-toast-text').first().textContent()) ?? '';
	h.check(text.includes('"' + SMALL + '" was not loaded for the room'), '3.2 the notice names the session that was not loaded: ' + text);
	h.check((await notice.getByRole('button', { name: 'Dismiss' }).count()) === 1, '3.3 the person can close it (✕)');
	h.check(!(await toastShown(A.page, /its backup could not be saved, so ".*" was not opened/)), '3.4 one message, not a timed toast beside it');
	await A.page.waitForTimeout(16000); // past a timed toast's 15 s
	h.check(await notice.isVisible(), '3.5 it is still there after 16 s (lasting, not a timed toast)');
	const namesA = await objectNames(A.page);
	h.check(namesA.includes('Cone') && namesA.includes('Box') && namesA.includes('Sphere'), '3.6 A kept its scene: ' + namesA.join(','));
	const namesB = await objectNames(B.page);
	h.check(namesB.includes('Cone') && namesB.includes('Box'), '3.7 B kept its scene too (the room did not move): ' + namesB.join(','));
	// 3.8 used to PRINT what B saw (a diag, no check: B heard nothing then). 141.186 gives B a notice, so it is a check.
	const backupsB = (await sessionList(B.page)).filter((s) => s.name === BACKUP);
	h.check(backupsB.length === 1 && backupsB[0].count === namesB.length, '3.8 B kept its own backup before it answered: ' + JSON.stringify(backupsB.map((s) => s.count)));
	const toldB = B.page.locator('.tp-toast', { hasText: STOPPED_B });
	await toldB.first().waitFor({ timeout: 15000 }).catch(() => {});
	h.check((await toldB.count()) === 1, '3.8a B is told in one notice: "' + SMALL + '" was not loaded. Nobody\'s scene changed.');
	h.check((await B.page.locator('.tp-toast', { hasText: /You accepted "/ }).count()) === 0, '3.8b B\'s accept state is cleared (the accepted card is gone)');
	h.check((await B.page.getByRole('button', { name: 'Restore backup', exact: true }).count()) === 0, '3.8c nothing to restore on B: its scene did not change');
	const [dl] = await Promise.all([A.page.waitForEvent('download', { timeout: 30000 }), notice.getByRole('button', { name: 'Download scene', exact: true }).click()]);
	h.check(/\.tpscene$/.test(dl.suggestedFilename()), '3.9 Download scene offers a .tpscene file: ' + dl.suggestedFilename());
	h.check(await notice.isVisible(), '3.10 the notice stays after the download');
	await A.page.evaluate(() => {
		JSON.stringify = /** @type {any} */ (window).__realStringify;
	});
	const thrownB = h.pageErrors(A).filter((e) => /Invalid string length/.test(e));
	h.check(thrownB.length === 0, '3.11 nothing escaped on A: ' + JSON.stringify(thrownB));

	// 4 — 141.186: the same proposal again, A's backup now writable. B (an accepting device) writes its OWN backup before
	// it answers, its card names that backup, the load applies, and B can restore its backup: in a room that is a
	// proposal again, so A (now the accepting device) keeps its own backup too, and both end on B's old scene.
	await toldB.getByRole('button', { name: 'Dismiss' }).first().click().catch(() => {});
	await A.page.evaluate((id) => window.__tp.test.v1.sessions.requestLoadSession(id), row?.id);
	const ask2 = B.page.locator('.tp-toast', { hasText: /wants to load session/ }).getByRole('button', { name: 'Accept', exact: true });
	await ask2.waitFor({ timeout: 15000 });
	await ask2.click();
	const cardB = B.page.locator('.tp-toast', { hasText: /You accepted "/ });
	await cardB.first().waitFor({ timeout: 20000 }).catch(() => {});
	const cardText = ((await cardB.first().locator('.tp-toast-text').first().textContent().catch(() => '')) ?? '').trim();
	h.check(cardText === 'You accepted "' + SMALL + '". Your scene is kept in Sessions as "' + BACKUP + '".', '4.1 B\'s notice names its backup: ' + cardText);
	const backupsB2 = (await sessionList(B.page)).filter((s) => s.name === BACKUP);
	h.check(backupsB2.length === 2 && backupsB2.every((s) => s.count === namesB.length), '4.2 B wrote its own backup of its scene (' + namesB.length + ' objects): ' + JSON.stringify(backupsB2.map((s) => s.count)));
	await h.eventually(() => objectNames(B.page), (n) => n.includes('Box') && n.includes('Sphere') && !n.includes('Cone'), '4.3 the load applied on B (' + SMALL + ': no Cone)');
	await h.eventually(() => objectNames(A.page), (n) => n.includes('Box') && n.includes('Sphere') && !n.includes('Cone'), '4.4 and on A');
	await cardB.getByRole('button', { name: 'Restore backup', exact: true }).click();
	const ask3 = A.page.locator('.tp-toast', { hasText: new RegExp('wants to load session "Backup before') }).getByRole('button', { name: 'Accept', exact: true });
	await ask3.waitFor({ timeout: 15000 });
	await ask3.click();
	const cardA = A.page.locator('.tp-toast', { hasText: /You accepted "Backup before / });
	await cardA.first().waitFor({ timeout: 20000 }).catch(() => {});
	h.check((await cardA.count()) === 1, '4.5 A, accepting the restore, keeps its own backup too and its notice names it');
	h.check((await sessionList(A.page)).some((s) => s.name === 'Backup before "' + BACKUP + '"'), '4.6 A\'s backup is in A\'s Sessions');
	await h.eventually(() => objectNames(B.page), (n) => n.includes('Cone') && n.includes('Box') && n.includes('Sphere'), '4.7 Restore backup brought B\'s scene back (Cone)');
	await h.eventually(() => objectNames(A.page), (n) => n.includes('Cone') && n.includes('Box') && n.includes('Sphere'), '4.8 and the room with it');
	const thrown4 = [...h.pageErrors(A), ...h.pageErrors(B)].filter((e) => /backup|Invalid string length|sessionanswer/i.test(e));
	h.check(thrown4.length === 0, '4.9 nothing escaped on A or B: ' + JSON.stringify(thrown4));

	await h.finish(browser);
});
