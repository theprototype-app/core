// Explorer says who shared a file, and asks before downloading file types that can run code.
//   1. B shares x.html; A holds it and its record keeps who the bytes came from.
//   2. A's Explorer names the sharer on the card and in the list row.
//   3. the item menu says "Shared here by <name>"; Download asks in the Explorer's own strip, keyboard on Cancel.
//   4. Cancel writes nothing; Download writes the file; the same item does not ask twice.
//   5. your own file never asks and names nobody (A's own, and B's own x.html).
//   6. the name written to disk is cleaned (separators, direction characters, trailing dots and spaces).
//   7. a row stored as text under another kind's name says "kept as text" and downloads with .txt added
//      (the record is made on A here: nothing on this base produces one over the wire).
//   8. an unshare keeps the sharer's name, and Download still asks.
//   9. a selection saved as one .zip asks one question.
//  10. AI: the `files` tool's list rows carry sharedBy for a file from another participant.
// Run: APP_URL='https://theprototype.app:6010/' npm run e2e -- share-download
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const QUESTION = ' shared this file. Files of this kind can run code when opened. Download it anyway?';

const recordsOf = (peer) =>
	peer.page.evaluate(() => {
		let v;
		window.__tp.test.v1.explorer.explorerItems.subscribe((x) => (v = x))();
		return v.map((i) => ({ id: i.id, name: i.name, hash: i.hash, kind: i.kind, folderId: i.folderId ?? null, share: i.share ?? null, owner: i.owner ?? null, sharedBy: i.sharedBy ?? null }));
	});

const addFile = (peer, text, name, opts) =>
	peer.page.evaluate(
		async ([text, name, opts]) => {
			const buf = new TextEncoder().encode(text).buffer;
			const item = await window.__tp.test.v1.explorer.addItemFromBytes(buf, name, null, opts ?? undefined);
			return { id: item.id, hash: item.hash, name: item.name };
		},
		[text, name, opts ?? null]
	);

const share = (peer, id) =>
	peer.page.evaluate((id) => {
		window.__tp.test.v1.sharedLibrary.shareItem(id);
		window.__tp.test.v1.sharedLibrary.publishMine(true);
	}, id);

const settle = async (peer) => {
	await peer.page.waitForFunction(() => !!window.__tp?.test.v1?.sharedLibrary && !!window.__tp?.test.v1?.explorer, null, { timeout: 30000 });
	await peer.page.evaluate(() => window.__tp.test.v1.explorer.loadExplorer());
	await peer.page.evaluate(() => window.__tp.test.v1.sharedLibrary.shareNewFiles.set('never'));
};

/** the inline strip, or null */
const stripOf = (peer) =>
	peer.page.evaluate(() => {
		const el = document.querySelector('#explorer-confirm');
		if (!el) return null;
		return {
			title: el.querySelector('.ex-confirm-title')?.textContent?.trim() ?? '',
			detail: el.querySelector('.ex-confirm-detail')?.textContent?.trim() ?? '',
			yes: document.querySelector('#explorer-confirm-yes')?.textContent?.trim() ?? '',
			focused: document.activeElement?.id ?? ''
		};
	});

const menuRows = (peer) =>
	peer.page.evaluate(() => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((el) => el.textContent?.trim()).filter(Boolean));

const closeMenu = async (peer) => {
	await peer.page.keyboard.press('Escape');
	await peer.page.waitForTimeout(250);
};

/** what the card (or list row) of an item says about where it came from */
const fromOf = (peer, id) =>
	peer.page.evaluate((id) => {
		const card = document.querySelector('[data-card-id="' + id + '"]');
		if (!card) return { card: false };
		return {
			card: true,
			from: card.querySelector('.explorer-from')?.textContent?.trim() ?? null,
			kept: card.querySelector('.explorer-kept-text')?.textContent?.trim() ?? null,
			text: card.textContent ?? ''
		};
	}, id);

const labelOf = (who) => who?.name || (who?.id ? 'peer ' + String(who.id).slice(0, 4) : '');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await settle(A);
	await settle(B);

	// every file a page hands to the browser: the name the APP asked for (the browser cleans names of
	// its own, so suggestedFilename alone would not show what the app wrote) and the browser's event
	const watch = async (peer) => {
		peer.downloads = [];
		peer.page.on('download', (d) => peer.downloads.push(d.suggestedFilename()));
		await peer.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__asked = [];
			const click = HTMLAnchorElement.prototype.click;
			HTMLAnchorElement.prototype.click = function () {
				if (this.hasAttribute('download')) w.__asked.push(this.download);
				return click.call(this);
			};
		});
	};
	const asked = (peer) => peer.page.evaluate(() => /** @type {any} */ (window).__asked.slice());
	await watch(A);
	await watch(B);

	const openExplorer = async (peer) => {
		await peer.page.locator('#explorer-slot').click();
		await peer.page.locator('#explorer-list').waitFor({ state: 'visible', timeout: 20000 });
		await peer.page.evaluate(() => window.__tp.test.v1.explorer.activeFolder.set(null));
		await peer.page.waitForTimeout(600);
	};
	const cardMenu = async (peer, id) => {
		await peer.page.locator('[data-card-id="' + id + '"]').first().click({ button: 'right' });
		await peer.page.waitForTimeout(300);
	};
	/** menu, then Download (the row is exactly "Download" for every file here) */
	const pressDownload = async (peer, id) => {
		await cardMenu(peer, id);
		await peer.page.locator('[role="menu"] [role="menuitem"]', { hasText: /^\s*Download\s*$/ }).first().click();
		await peer.page.waitForTimeout(400);
	};
	const quiet = async (peer, ms = 1500) => {
		const before = peer.downloads.length;
		const askedBefore = (await asked(peer)).length;
		await peer.page.waitForTimeout(ms);
		return peer.downloads.length === before && (await asked(peer)).length === askedBefore;
	};
	const untilDownloads = (peer, n) => h.eventually(async () => ({ got: peer.downloads.slice(), asked: await asked(peer) }), (s) => s.got.length >= n && s.asked.length >= n, `download ${n} reached the browser`, 20000);

	await h.connect(A, B);

	// ---- 1 ------------------------------------------------------------------------------------------
	const X = await addFile(B, '<!doctype html><script>document.title = "x"</script>', 'x.html');
	await share(B, X.id);
	await h.eventually(() => recordsOf(A), (rows) => rows.some((r) => r.hash === X.hash && r.share === 'peer'), 'A holds x.html as a file somebody else shared', 30000);
	const held = (await recordsOf(A)).find((r) => r.hash === X.hash);
	const bId = B.id;
	h.check(!!held?.sharedBy && !!held.sharedBy.id, `its record keeps who the bytes came from (${JSON.stringify(held?.sharedBy)})`);
	h.check(!bId || held?.sharedBy?.id === bId, `and that is B (${String(held?.sharedBy?.id).slice(0, 8)} / ${String(bId).slice(0, 8)})`);
	const label = labelOf(held?.sharedBy);
	h.check(label.length > 0, `the sharer has a name to show ("${label}")`);
	const wire = await A.page.evaluate(() => {
		let m;
		window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))();
		return JSON.stringify(m.items ?? []);
	});
	h.check(!wire.includes('sharedBy'), 'the shared index carries no sharedBy field (it stays on this device)');

	// ---- 2 ------------------------------------------------------------------------------------------
	const mine = await addFile(A, '<!doctype html><p>mine</p>', 'mine.html');
	await openExplorer(A);
	const cardSays = await fromOf(A, held.id);
	h.check(cardSays.card && cardSays.from === 'shared here by ' + label, `the card says who shared it (${JSON.stringify(cardSays.from)})`);
	await A.page.locator('#explorer-view-list').click();
	await A.page.waitForTimeout(500);
	const rowSays = await fromOf(A, held.id);
	h.check(rowSays.card && rowSays.from === 'shared here by ' + label, `the list row says it too (${JSON.stringify(rowSays.from)})`);
	const mineRow = await fromOf(A, mine.id);
	h.check(mineRow.card && mineRow.from === null, 'my own file names nobody in the list');
	await A.page.locator('#explorer-view-thumbnails').click();
	await A.page.waitForTimeout(500);
	const mineCard = await fromOf(A, mine.id);
	h.check(mineCard.card && mineCard.from === null, 'nor on its card');

	// ---- 3 ------------------------------------------------------------------------------------------
	await cardMenu(A, held.id);
	const rows = await menuRows(A);
	h.check(rows.includes('Shared here by ' + label), `the item menu says "Shared here by ${label}" (${JSON.stringify(rows.slice(0, 8))})`);
	await closeMenu(A);
	await pressDownload(A, held.id);
	const strip = await stripOf(A);
	h.check(!!strip && strip.detail === label + QUESTION, `Download asks first (${JSON.stringify(strip?.detail)})`);
	h.check(strip?.yes === 'Download', `the answer that goes ahead is "Download" (${strip?.yes})`);
	h.check(strip?.focused === 'explorer-confirm-no', `the keyboard starts on Cancel (${strip?.focused})`);
	h.check(await quiet(A, 300), 'nothing was handed to the browser while the question is open');

	// ---- 4 ------------------------------------------------------------------------------------------
	await A.page.locator('#explorer-confirm-no').click();
	h.check((await stripOf(A)) === null, 'Cancel closes the question');
	h.check((await quiet(A)) && A.downloads.length === 0, `Cancel writes nothing (${A.downloads.length} downloads, ${(await asked(A)).length} asked)`);
	await pressDownload(A, held.id);
	h.check((await stripOf(A))?.detail === label + QUESTION, 'after Cancel it asks again');
	await A.page.locator('#explorer-confirm-yes').click();
	await untilDownloads(A, 1);
	h.check(A.downloads[0] === 'x.html' && (await asked(A))[0] === 'x.html', `Download writes x.html (${A.downloads[0]} / ${(await asked(A))[0]})`);
	await pressDownload(A, held.id);
	h.check((await stripOf(A)) === null, 'the same file does not ask twice');
	await untilDownloads(A, 2);

	// ---- 5 ------------------------------------------------------------------------------------------
	await cardMenu(A, mine.id);
	const mineRows = await menuRows(A);
	h.check(mineRows.includes('Download') && !mineRows.some((r) => r.startsWith('Shared here by ')), `my own file's menu names nobody (${JSON.stringify(mineRows.slice(0, 8))})`);
	await closeMenu(A);
	await pressDownload(A, mine.id);
	h.check((await stripOf(A)) === null, 'my own .html does not ask');
	await untilDownloads(A, 3);
	h.check(A.downloads[2] === 'mine.html', `and it is written (${A.downloads[2]})`);
	await openExplorer(B);
	await pressDownload(B, X.id);
	h.check((await stripOf(B)) === null, 'B, who made x.html, is not asked');
	await untilDownloads(B, 1);
	h.check((await fromOf(B, X.id)).from === null, 'and B sees no "from" line on its own file');

	// ---- 6 ------------------------------------------------------------------------------------------
	const RAW = 'a/b\u202Ec.sh. ';
	const N = await addFile(B, '#!/bin/sh\necho hi\n', RAW);
	await share(B, N.id);
	await h.eventually(() => recordsOf(A), (r) => r.some((i) => i.hash === N.hash), 'A holds the file with the awkward name', 30000);
	const heldN = (await recordsOf(A)).find((i) => i.hash === N.hash);
	// (a trailing space is trimmed on the way; the separator, the direction character and the trailing dot arrive)
	h.check(heldN?.name === RAW.trim() && /\//.test(heldN.name) && heldN.name.includes('\u202E') && heldN.name.endsWith('.'), `premise: the awkward name arrived (${JSON.stringify(heldN?.name)})`);
	await A.page.waitForTimeout(600);
	await pressDownload(A, heldN.id);
	h.check((await stripOf(A))?.detail === label + QUESTION, 'a .sh from somebody else asks (decided on the cleaned name)');
	await A.page.locator('#explorer-confirm-yes').click();
	await untilDownloads(A, 4);
	h.check((await asked(A))[3] === 'a_bc.sh', `the app asks the browser for a cleaned name (${JSON.stringify((await asked(A))[3])})`);
	h.check(A.downloads[3] === 'a_bc.sh', `and that is the file written (${JSON.stringify(A.downloads[3])})`);

	// ---- 7 ------------------------------------------------------------------------------------------
	const K = await addFile(A, 'not really a picture', 'drawing.png', { kind: 'text', type: 'text/plain', sharedBy: { id: 'p-zed', name: 'Zed' } });
	await A.page.waitForTimeout(700);
	const keptCard = await fromOf(A, K.id);
	h.check(keptCard.card && /kept as text/.test(keptCard.text), `a text record under a picture's name says "kept as text" (${JSON.stringify(keptCard.text.trim().slice(0, 80))})`);
	h.check(/Zed/.test(keptCard.text), 'and names who it came from');
	await pressDownload(A, K.id);
	h.check((await stripOf(A)) === null, 'it does not ask: it is written as text');
	await untilDownloads(A, 5);
	h.check((await asked(A))[4] === 'drawing.png.txt' && A.downloads[4] === 'drawing.png.txt', `it downloads with .txt added (${(await asked(A))[4]} / ${A.downloads[4]})`);

	// ---- 8 ------------------------------------------------------------------------------------------
	const L = await addFile(B, 'console.log("late")\n', 'late.js');
	await share(B, L.id);
	await h.eventually(() => recordsOf(A), (r) => r.some((i) => i.hash === L.hash && i.share === 'peer'), 'A holds late.js', 30000);
	await B.page.evaluate((id) => {
		window.__tp.test.v1.sharedLibrary.unshareItem(id);
		window.__tp.test.v1.sharedLibrary.publishMine(true);
	}, L.id);
	await h.eventually(() => recordsOf(A), (r) => r.some((i) => i.hash === L.hash && i.share !== 'peer'), 'B unshares it: A keeps the bytes, no longer marked shared', 20000);
	const heldL = (await recordsOf(A)).find((i) => i.hash === L.hash);
	h.check(heldL?.owner === null && !!heldL?.sharedBy?.id, `the unshare cleared the owner and kept the stamp (${JSON.stringify({ share: heldL?.share, owner: heldL?.owner, sharedBy: heldL?.sharedBy })})`);
	await A.page.waitForTimeout(600);
	const lateLabel = labelOf(heldL?.sharedBy);
	h.check((await fromOf(A, heldL.id)).from === 'shared here by ' + lateLabel, `the card still says who shared it ("${lateLabel}")`);
	await pressDownload(A, heldL.id);
	h.check((await stripOf(A))?.detail === lateLabel + QUESTION, 'and Download still asks');
	await A.page.locator('#explorer-confirm-no').click();
	h.check((await quiet(A)) && A.downloads.length === 5, `Cancel writes nothing (${A.downloads.length})`);

	// ---- 8b -----------------------------------------------------------------------------------------
	// a shared row's owner is only a claim: one naming the reader (or anybody else) never changes the name shown
	const claimed = await A.page.evaluate(([hash, aId]) => {
		const store = window.__tp.test.v1.explorer.explorerItems;
		let before = null;
		store.update((v) => v.map((i) => (i.hash === hash ? ((before = i.owner ?? null), { ...i, owner: { id: aId, name: 'Claimed Name' } }) : i)));
		return before;
	}, [X.hash, A.id]);
	await A.page.waitForTimeout(400);
	const claimSays = await fromOf(A, held.id);
	h.check(claimSays.from === 'shared here by ' + label && !claimSays.text.includes('Claimed Name'), `a row claiming the reader as owner still shows the sender (${JSON.stringify(claimSays.from)})`);
	await cardMenu(A, held.id);
	const claimRows = await menuRows(A);
	h.check(claimRows.includes('Shared here by ' + label) && !claimRows.some((r) => r.includes('Claimed Name')), `and so does its menu (${JSON.stringify(claimRows.slice(0, 8))})`);
	await closeMenu(A);
	await A.page.evaluate(([hash, owner]) => {
		window.__tp.test.v1.explorer.explorerItems.update((v) => v.map((i) => (i.hash === hash ? { ...i, owner } : i)));
	}, [X.hash, claimed]);

	// ---- 9 ------------------------------------------------------------------------------------------
	await A.page.locator('[data-card-id="' + mine.id + '"]').first().click();
	await A.page.locator('[data-card-id="' + heldL.id + '"]').first().click({ modifiers: ['ControlOrMeta'] });
	await cardMenu(A, heldL.id);
	const batch = await menuRows(A);
	h.check(batch.includes('Download 2 files as .zip'), `two selected files offer one .zip (${JSON.stringify(batch.slice(0, 6))})`);
	await A.page.locator('[role="menu"] [role="menuitem"]', { hasText: 'Download 2 files as .zip' }).first().click();
	await A.page.waitForTimeout(400);
	const zipAsk = await stripOf(A);
	h.check(zipAsk?.detail === lateLabel + QUESTION && zipAsk?.title === 'Download 2 files?', `the .zip asks one question (${JSON.stringify(zipAsk)})`);
	await A.page.locator('#explorer-confirm-no').click();
	h.check((await quiet(A)) && A.downloads.length === 5, 'Cancel writes no .zip');
	await cardMenu(A, heldL.id);
	await A.page.locator('[role="menu"] [role="menuitem"]', { hasText: 'Download 2 files as .zip' }).first().click();
	await A.page.waitForTimeout(400);
	await A.page.locator('#explorer-confirm-yes').click();
	await h.eventually(async () => A.downloads.slice(), (d) => d.length >= 6, 'Download writes the .zip', 20000);
	h.check(/\.zip$/.test(A.downloads[5] ?? ''), `one .zip (${A.downloads[5]})`);
	h.check(A.downloads.length === 6, `and nothing else (${A.downloads.length} downloads in all)`);

	// ---- 10 -----------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'the AI is connected on A', 15000);
	relay.call('s1', 'files', { action: 'list' }, 'edit');
	const listed = await relay.answer('s1', 60000);
	const flat = [];
	const walk = (v) => {
		if (Array.isArray(v)) return v.forEach(walk);
		if (v && typeof v === 'object') {
			if (v.type === 'file' && typeof v.name === 'string') flat.push(v);
			Object.values(v).forEach(walk);
		} else if (typeof v === 'string' && /^\s*[[{]/.test(v)) {
			try {
				walk(JSON.parse(v));
			} catch {}
		}
	};
	walk(listed);
	const aiX = flat.find((r) => r.name === 'x.html');
	const aiMine = flat.find((r) => r.name === 'mine.html');
	const aiLate = flat.find((r) => r.name === 'late.js');
	h.check(listed?.type === 'result' && !!aiX && !!aiMine, `the AI lists the library (${flat.length} files${flat.length ? '' : ': ' + JSON.stringify(listed).slice(0, 300)})`);
	h.check(aiX?.sharedBy === label, `AI: x.html carries sharedBy "${label}" (${JSON.stringify(aiX?.sharedBy)})`);
	h.check(aiLate?.sharedBy === lateLabel, `AI: the unshared late.js still does (${JSON.stringify(aiLate?.sharedBy)})`);
	h.check(aiMine && !('sharedBy' in aiMine), 'AI: my own file has no sharedBy');

	await h.finish(browser);
});
