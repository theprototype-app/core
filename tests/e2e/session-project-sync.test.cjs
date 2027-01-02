// SESSION PROJECTS P2, three real peers. H hosts the project "Castle"; G copies it and keeps a copy that follows
// H's; X is another guest, who later hosts a project under the SAME id.
//   1. Copy binds: G copies a, b, c (not d) into its Library folder "Castle"; the copy remembers what it took.
//   2. Live host-only change: H edits a; G's a follows without a question.
//   3. Offline: G leaves and edits b and c. H edits a (host only), b (both), deletes c, adds e, edits d (not taken).
//   4. Rejoin: a follows, e arrives, d is not fetched; ONE question names b (changed by both) and c (deleted).
//      Take: b is H's, G's b and c are in "Backups".
//   5. Keep mine: both change b again; Keep mine leaves G's b alone and the same change is not asked again;
//      H changing b once more asks again.
//   6. A file G deleted is not brought back when H changes it.
//   7. Bytes G already holds elsewhere are still fetched from H (what G asks for says nothing about its Library).
//   8. H names the hash of G's own edit, then changes the file: a question, never a silent replace.
//   9. Over the day's allowance nothing is fetched unasked: one "waiting" line, Download fetches.
//  10. Same id, another host: X hosts "Castle" under the project's id; G's copy does not move, G is told once,
//      a Copy from X lands in its own folder with its own binding, and back at H the first copy still follows.
// Run: APP_URL='https://localhost:5482/' npm run e2e -- session-project-sync
const h = require('./helpers.cjs');

const sv = (p, fn, ...args) => p.page.evaluate(([f, a]) => window.__tp.test.v1.sessionVolumes[f](...a), [fn, args]);
const vols = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return (v ?? []).map((x) => ({ id: x.id, name: x.name, project: x.project ?? null, away: !!x.away, items: x.items.map((i) => ({ id: i.id, name: i.name })) }));
	});
/** the Library as {path: text} (text files only) */
const lib = (p) =>
	p.page.evaluate(async () => {
		const s = window.__tp.test.v1.explorer;
		let items, folders;
		s.explorerItems.subscribe((x) => (items = x))();
		s.explorerFolders.subscribe((x) => (folders = x))();
		const pathOf = (id) => {
			const out = [];
			for (let at = id, n = 0; at && n < 16; n++) {
				const f = folders.find((x) => x.id === at);
				if (!f) break;
				out.unshift(f.name);
				at = f.parentId;
			}
			return out.join('/');
		};
		const out = {};
		for (const i of items) if (/\.txt$/.test(i.name)) out[(i.folderId ? pathOf(i.folderId) + '/' : '') + i.name] = await (await s.itemBlob(i.id)).text();
		return out;
	});
const idOf = (p, path) =>
	p.page.evaluate((want) => {
		const s = window.__tp.test.v1.explorer;
		let items, folders;
		s.explorerItems.subscribe((x) => (items = x))();
		s.explorerFolders.subscribe((x) => (folders = x))();
		const parts = want.split('/');
		let folder = null;
		for (const name of parts.slice(0, -1)) folder = folders.find((f) => (f.parentId ?? null) === folder && f.name === name)?.id ?? 'missing';
		return items.find((i) => (i.folderId ?? null) === folder && i.name === parts[parts.length - 1])?.id ?? null;
	}, path);
const write = async (p, path, text) => {
	const id = await idOf(p, path);
	if (!id) throw new Error('no file ' + path);
	await p.page.evaluate(([i, t]) => window.__tp.test.v1.explorer.updateItemBytes(i, t), [id, text]);
};
const remove = async (p, path) => {
	const id = await idOf(p, path);
	await p.page.evaluate((i) => window.__tp.test.v1.explorer.deleteItem(i), id);
};
const add = (p, name, text, folderId) =>
	p.page.evaluate(([n, t, f]) => window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode(t).buffer, n, f, { allowDuplicate: true }).then((r) => r.id), [name, text, folderId]);
const stats = async (p, project) => sv(p, 'projectSyncDebug', project);
const pressToast = (p, label) => p.page.locator('.tp-toast button', { hasText: label }).first().click();
// A lasting line leaves the screen for the notification history after 15 s. On a loaded machine the press can
// come later than that: then the question is answered through the debug hook, which runs what the button runs.
const answerQuestion = async (p, take) => {
	const onScreen = await p.page.locator('.tp-toast button', { hasText: take ? 'Take ' : 'Keep mine' }).first().click({ timeout: 6000 }).then(() => true, () => false);
	if (onScreen) return;
	const vol = (await vols(p)).find((x) => !x.away && x.project);
	const n = await sv(p, 'answerSyncQuestion', vol.id, take);
	h.check(n >= 0, `(${take ? 'Take' : 'Keep mine'} answered after the question left the screen)`);
};
const questions = (p) => p.page.locator('.tp-toast', { hasText: 'Yours are kept in "Backups"' }).count();
const leave = (p) =>
	p.page.evaluate(() => {
		let x;
		window.__tp.test.v1.peers.subscribe((v) => (x = v))();
		x.leaveSession();
	});

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	H.keepProjectAsk = true; // this suite answers the first-join question itself (helpers.connect answers Not now otherwise)
	const G = await h.setupPage(browser, 'G');
	const X = await h.setupPage(browser, 'X');
	for (const peer of [H, G, X]) {
		await peer.page.waitForFunction(() => !!window.__tp?.test.v1?.sessionVolumes && !!window.__tp?.test.v1?.explorer && !!window.__tp?.test.v1?.levels, null, { timeout: 60000 });
		await peer.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			await s.explorer.loadExplorer();
			await s.explorer.clearLibrary();
			s.levels.currentLevel.set(null);
			s.sessionVolumes.setSessionProjectRecord(null);
			s.sessionVolumes.setShareScope('scene');
		});
	}

	// ---- fixture: H's project "Castle" with a, b, c, d ------------------------------------------------------
	await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		await s.levels.saveSceneAsLevel('Castle', null);
	});
	await h.connect(G, H);
	await h.eventually(() => h.toastShown(H.page, /Turn this into a project/), (x) => x, 'H is asked to make a project', 20000);
	await pressToast(H, 'Make project');
	await h.connect(X, H);
	await h.eventually(() => sv(H, 'sessionProjectDebug'), (d) => !!d.active && !!d.rootId, 'H works in the project "Castle"', 15000);
	const hp = await sv(H, 'sessionProjectDebug');
	const PID = hp.active.id;
	h.check(!('key' in (hp.record ?? {})), "H's session record holds no secret for the project");
	for (const n of ['a', 'b', 'c', 'd']) await add(H, n + '.txt', n + '1', hp.rootId);
	await h.eventually(() => vols(G), (v) => v.length === 1 && v[0].project?.id === PID && ['a.txt', 'b.txt', 'c.txt', 'd.txt'].every((n) => v[0].items.some((i) => i.name === n)), 'G sees the project with a, b, c, d', 30000);

	// ---- 1. Copy binds --------------------------------------------------------------------------------------
	let v = (await vols(G))[0];
	const pick = v.items.filter((i) => ['a.txt', 'b.txt', 'c.txt'].includes(i.name)).map((i) => i.id);
	const copied = await sv(G, 'copySessionItems', v.id, pick);
	h.check(copied === 3, `G copies a, b, c (${copied})`);
	let L = await lib(G);
	h.check(L['Castle/a.txt'] === 'a1' && L['Castle/b.txt'] === 'b1' && L['Castle/c.txt'] === 'c1' && !('Castle/d.txt' in L), `…into its Library folder "Castle" (${Object.keys(L).join(', ')})`);
	await h.eventually(() => stats(G, PID), (x) => !!x.record, 'the copy is bound', 15000);
	let st = await stats(G, PID);
	const taken = Object.values(st.record?.files ?? {});
	h.check(/^[A-Za-z0-9+/]{86,90}={0,2}$/.test(st.record?.pub ?? '') && st.bindings === 1 && !('nonce' in st.record) && !('proof' in st.record), "the copy is bound to H's public key (nothing reusable is stored)");
	h.check(taken.filter((f) => f.l).every((f) => f.m === f.h), '…and knows which bytes H delivered');
	h.check(!!st.record && taken.filter((f) => f.l).length === 3 && taken.filter((f) => !f.l).length >= 1, `…and the copy remembers what it took and what it left (${taken.length} files, ${taken.filter((f) => f.l).length} taken)`);

	// ---- 2. a live host-only change follows without a question ----------------------------------------------
	await write(H, 'Castle/a.txt', 'a2');
	await h.eventually(() => lib(G), (x) => x['Castle/a.txt'] === 'a2', "H edits a: G's a follows", 30000);
	h.check((await questions(G)) === 0, '…with no question');
	h.check(await h.toastShown(G.page, /"Castle": 1 file updated from/), '…and one line says so');
	// counterfactual: G's own change alone moves nothing and asks nothing
	await write(G, 'Castle/b.txt', 'b-mine');
	await sv(G, 'syncNow', v.id);
	L = await lib(G);
	h.check(L['Castle/b.txt'] === 'b-mine' && (await questions(G)) === 0, "G's own edit of b stays as it is, no question");

	// ---- 3. offline: both sides change things ---------------------------------------------------------------
	await leave(G);
	await h.eventually(() => vols(G), (x) => x.length === 0 || x.every((y) => y.away), 'G leaves', 15000);
	await write(G, 'Castle/c.txt', 'c-mine');
	await write(H, 'Castle/a.txt', 'a3');
	await write(H, 'Castle/b.txt', 'b-host');
	await remove(H, 'Castle/c.txt');
	await write(H, 'Castle/d.txt', 'd2');
	await add(H, 'e.txt', 'e1', hp.rootId);

	// ---- 4. rejoin ------------------------------------------------------------------------------------------
	await h.connect(G, H);
	await h.eventually(() => lib(G), (x) => x['Castle/a.txt'] === 'a3' && x['Castle/e.txt'] === 'e1', 'rejoin: a follows H and the new file e arrives', 40000);
	await h.eventually(() => questions(G), (n) => n === 1, 'ONE question is put up', 15000);
	const words = await G.page.locator('.tp-toast', { hasText: 'Yours are kept in "Backups"' }).first().innerText();
	h.check(/"b\.txt" was changed by you and by /.test(words) && /"c\.txt" was deleted by /.test(words), `…naming b (changed by both) and c (deleted by H): ${words.replace(/\s+/g, ' ').slice(0, 200)}`);
	L = await lib(G);
	h.check(L['Castle/b.txt'] === 'b-mine' && L['Castle/c.txt'] === 'c-mine' && !('Castle/d.txt' in L), '…until answered b and c are untouched, and d (never taken) is not fetched');
	await answerQuestion(G, true);
	await h.eventually(() => lib(G), (x) => x['Castle/b.txt'] === 'b-host' && x['Castle/Backups/b.txt'] === 'b-mine' && x['Castle/Backups/c.txt'] === 'c-mine' && !('Castle/c.txt' in x), "Take: b is H's; G's b and c are in Backups", 30000);
	st = await stats(G, PID);
	h.check(st.stats.taken === 2 && st.stats.asked === 1, `…one question, two files taken (${JSON.stringify(st.stats)})`);
	v = (await vols(G))[0];
	await sv(G, 'syncNow', v.id);
	h.check((await questions(G)) === 0 && (await stats(G, PID)).stats.asked === 1, '…and nothing is asked again');

	// ---- 5. Keep mine ---------------------------------------------------------------------------------------
	await write(G, 'Castle/b.txt', 'b-mine2');
	await write(H, 'Castle/b.txt', 'b-host2');
	await h.eventually(() => questions(G), (n) => n === 1, 'both change b again: asked', 30000);
	await answerQuestion(G, false);
	await h.eventually(() => stats(G, PID), (s) => s.stats.kept === 1, 'Keep mine', 15000);
	await write(H, 'Castle/a.txt', 'a4');
	await h.eventually(() => lib(G), (x) => x['Castle/a.txt'] === 'a4', '…a still follows', 30000);
	L = await lib(G);
	h.check(L['Castle/b.txt'] === 'b-mine2' && (await questions(G)) === 0 && (await stats(G, PID)).stats.asked === 2, "…G's b is left alone and the same change is not asked again");
	await write(H, 'Castle/b.txt', 'b-host3');
	await h.eventually(() => stats(G, PID), (s) => s.stats.asked === 3, 'H changes b once more: asked again', 30000);
	await answerQuestion(G, false);
	await h.eventually(() => stats(G, PID), (s) => s.stats.kept === 2, '…kept again', 15000);

	// ---- 6. a file G deleted stays deleted ------------------------------------------------------------------
	await remove(G, 'Castle/a.txt');
	await write(H, 'Castle/a.txt', 'a5');
	await write(H, 'Castle/e.txt', 'e2');
	await h.eventually(() => lib(G), (x) => x['Castle/e.txt'] === 'e2', 'H edits a and e: e follows', 30000);
	h.check(!('Castle/a.txt' in (await lib(G))), "…and the a G deleted is not brought back");

	// ---- 7. bytes G holds elsewhere are still fetched from H -------------------------------------------------
	const hostLog = async () => (await sv(H, 'volumeDebug')).log.filter((l) => /answer volget/.test(l)).length;
	await add(G, 'private.txt', 'same-bytes', null);
	const getsBefore = await hostLog();
	await add(H, 'f.txt', 'same-bytes', hp.rootId);
	await h.eventually(() => lib(G), (x) => x['Castle/f.txt'] === 'same-bytes', 'H adds f, whose bytes G already holds in its own Library: f arrives in the copy', 30000);
	h.check((await hostLog()) === getsBefore + 1, `…and G asked H for the bytes all the same (${getsBefore} -> ${await hostLog()} requests answered)`);
	const fId = await idOf(G, 'Castle/f.txt');
	h.check(!!fId && fId !== (await idOf(G, 'private.txt')), "…as the copy's own record (G's private file is not the one that is followed)");

	// ---- 8. H names the hash of G's own edit, then changes the file -----------------------------------------
	const askedBefore = (await stats(G, PID)).stats.asked;
	const eLocal = await idOf(G, 'Castle/e.txt');
	const eOf = (s) => Object.values(s.record?.files ?? {}).find((f) => f.l === eLocal);
	h.check(!!eOf(await stats(G, PID)) && eOf(await stats(G, PID)).m === eOf(await stats(G, PID)).h, 'premise: e is as H delivered it');
	await write(G, 'Castle/e.txt', 'e-same');
	await write(H, 'Castle/e.txt', 'e-same');
	await h.eventually(() => stats(G, PID), (s) => !!eOf(s) && eOf(s).m !== eOf(s).h, 'G and H change e to the same bytes: settled', 30000);
	h.check((await questions(G)) === 0 && (await stats(G, PID)).stats.asked === askedBefore, '…with no question');
	const updatedBefore = (await stats(G, PID)).stats.updated;
	await write(H, 'Castle/e.txt', 'e-next');
	await h.eventually(() => stats(G, PID), (s) => s.stats.asked === askedBefore + 1, 'H then changes e: G is ASKED', 30000);
	L = await lib(G);
	h.check(L['Castle/e.txt'] === 'e-same' && (await stats(G, PID)).stats.updated === updatedBefore, "…and G's own e is not replaced on its own");
	await answerQuestion(G, true);
	await h.eventually(() => lib(G), (x) => x['Castle/e.txt'] === 'e-next' && x['Castle/Backups/e.txt'] === 'e-same', "Take: e is H's and G's e is in Backups", 30000);

	// ---- 9. over the day's allowance nothing is fetched unasked ---------------------------------------------
	h.check((await sv(G, 'spendSyncAllowance', PID)) === true, "premise: today's allowance is used up");
	await add(H, 'g.txt', 'g1', hp.rootId);
	await h.eventually(() => stats(G, PID), (s) => s.stats.waited === 1, 'H adds g: G is told a file is waiting', 30000);
	h.check(await h.toastShown(G.page, /"Castle": 1 more file from the host is waiting/), '…in one line with a Download button');
	h.check(!('Castle/g.txt' in (await lib(G))), '…and g is not fetched on its own');
	// the line leaves the screen for the notification history after a while: on a loaded machine press it there
	const onScreen = await G.page.locator('.tp-toast button', { hasText: 'Download' }).first().click({ timeout: 6000 }).then(() => true, () => false);
	if (!onScreen) h.check((await sv(G, 'answerSyncWaiting', PID)) === true, '(Download pressed after the line left the screen)');
	await h.eventually(() => lib(G), (x) => x['Castle/g.txt'] === 'g1', 'Download: g arrives', 30000);

	// ---- 10. the same project id from another host ----------------------------------------------------------
	const xSaw = (await vols(X))[0];
	h.check(xSaw?.project?.id === PID, 'premise: X, a guest, knows the project id');
	await leave(G);
	await leave(X);
	await h.eventually(() => vols(G), (x) => x.length === 0 || x.every((y) => y.away), 'G and X leave', 15000);
	const xRoot = await X.page.evaluate(async (pid) => {
		const s = window.__tp.test.v1;
		const root = s.explorer.createFolder('Castle', null, { project: pid });
		const enc = new TextEncoder();
		await s.explorer.addItemFromBytes(enc.encode('not from H').buffer, 'e.txt', root.id, { allowDuplicate: true });
		await s.explorer.addItemFromBytes(enc.encode('new from X').buffer, 'x.txt', root.id, { allowDuplicate: true });
		s.sessionVolumes.setSessionProjectRecord({ id: pid, name: 'Castle' });
		return root.id;
	}, PID);
	const hPub = (await stats(G, PID)).record.pub;
	const before = await lib(G);
	const unverifiedBefore = (await stats(G, PID)).stats.unverified;
	// the line is a short toast and connect settles 9 s after the link opens, so read the notification history (every toast lands there)
	const toldOther = () => G.page.evaluate(() => { let n; window.__tp.test.v1.notifications.subscribe((v) => (n = v))(); return (n ?? []).some((x) => /this host is not the one your copy came from/.test(x.text)); });
	h.check(!(await toldOther()), 'premise: G has not been told about another host yet');
	await h.connect(G, X);
	await h.eventually(toldOther, (x) => x, 'G is told this host is not the one its copy came from', 40000);
	await h.eventually(() => sv(X, 'sessionProjectDebug'), (d) => d.active?.id === PID, 'X hosts a project under the same id', 20000);
	await h.eventually(() => vols(G), (x) => x.some((y) => !y.away && y.project?.id === PID && y.items.some((i) => i.name === 'x.txt')), "G sees X's volume with that id", 30000);
	await h.eventually(() => stats(G, PID), (s) => s.stats.unverified > unverifiedBefore, "G's copy sees it is not the host it came from", 20000);
	const after = await lib(G);
	h.check(JSON.stringify(after) === JSON.stringify(before), "…and G's copy does not move (no update, no new file)");
	h.check((await questions(G)) === 0, '…and nothing is asked');
	// X answers under H's PUBLIC key (every guest of H can know it): the signature is still X's, so nothing moves
	await X.page.evaluate((pub) => {
		let x;
		window.__tp.test.v1.peers.subscribe((v) => (x = v))();
		for (const conn of Object.values(x.connections ?? {})) {
			const send = conn.send.bind(conn);
			conn.send = (m, ...rest) => send(m && m.type === 'volhash' && m.handle === 'sync' && m.pub ? { ...m, pub } : m, ...rest);
		}
	}, hPub);
	const unverifiedMid = (await stats(G, PID)).stats.unverified;
	await add(X, 'y.txt', 'forged', xRoot);
	await h.eventually(() => vols(G), (x) => x.some((y) => !y.away && y.items.some((i) => i.name === 'y.txt')), "X lists a new file and answers under H's public key", 30000);
	await h.eventually(() => stats(G, PID), (s) => s.stats.unverified > unverifiedMid, '…the signature does not check out', 20000);
	await h.sleep(1500);
	h.check(JSON.stringify(await lib(G)) === JSON.stringify(before), "…and G's copy does not move");
	await X.page.evaluate(() => {
		let x;
		window.__tp.test.v1.peers.subscribe((v) => (x = v))();
		for (const conn of Object.values(x.connections ?? {})) delete conn.send;
	});
	// a Copy from X: its own folder, its own binding; H's copy and binding are untouched
	const xv = (await vols(G)).find((y) => !y.away && y.project?.id === PID);
	const xCopied = await sv(G, 'copySessionItems', xv.id, xv.items.filter((i) => i.name === 'x.txt').map((i) => i.id));
	L = await lib(G);
	h.check(xCopied === 1 && L['Castle (2)/x.txt'] === 'new from X' && !('Castle/x.txt' in L), `a Copy from X lands in its own folder "Castle (2)" (${Object.keys(L).filter((k) => /x\.txt/.test(k)).join(', ')})`);
	await h.eventually(() => stats(G, PID), (s) => s.bindings === 2, "…with its own binding next to H's", 15000);
	const { 'Castle (2)/x.txt': _x, ...rest } = L;
	h.check(JSON.stringify(rest) === JSON.stringify(before), "…and H's copy is as it was");
	// back at H: the first copy still follows H
	await leave(G);
	await h.eventually(() => vols(G), (x) => x.length === 0 || x.every((y) => y.away), 'G leaves X', 15000);
	await h.connect(G, H);
	await h.eventually(() => stats(G, PID), (s) => Object.keys(s.record?.files ?? {}).length > 3, "back at H: H's key checks out again", 30000);
	h.check((await sv(G, 'spendSyncAllowance', PID, false)) === true, '(the allowance of step 9 is handed back)');
	await write(H, 'Castle/g.txt', 'g2');
	await h.eventually(() => lib(G), (x) => x['Castle/g.txt'] === 'g2', 'back at H: the first copy still follows H', 40000);
	L = await lib(G);
	h.check(L['Castle (2)/x.txt'] === 'new from X' && !('Castle (2)/g.txt' in L), "…and the copy from X is not H's to change");

	await h.finish(browser);
});
