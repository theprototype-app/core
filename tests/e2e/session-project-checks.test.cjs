// SESSION PROJECTS P1: sharing placement checks, three real peers. H hosts and works in the project "Castle";
// G (editor) stands in H's scene, K (editor) in another scene.
//   1. A shared-library document from G that names H's private folder (parent: a project folder), H's
//      Library-root file (by record id, into the project) and another Library-root file by its bytes (a legacy
//      row) changes nothing on H: the folder and both files stay where they were, unmarked; nothing of them
//      reaches G's or K's volume; a raw ask for a file inside the private folder is refused.
//   1b. A row with a FRESH id and the bytes of a private file of H's (hashes can be read off a scene) does not
//      bind it (id, name, mark kept); a later row with that id naming other bytes does not rewrite it; a
//      deletion naming only its bytes, or a private file's record id, removes nothing.
//   2. G points the scene's music at a Library file of H's (by its hash): the file is NOT copied into the
//      project; H is asked "The scene now uses ... Copy into "Castle"?". Counterfactual: Copy into project
//      copies it (the sweep could see it).
//   2b. The question is frozen: while "song2.txt" is asked about, the scene moves on to song3; Copy into project
//      copies nothing song2's question did not name; song3 gets its own question (counterfactual: it copies).
//   1c. A file H kept from sharing ("Do not share") and binned stays in the bin, unshared, under a deletion row
//      naming only its bytes followed by a live row naming the same bytes.
//   2c. Pushes follow the same scope: a file copied into the project reaches G (the Library file it was copied
//      from stays unmarked); a scene load whose music names a Library file outside the project pushes it to nobody.
//   3. "Files added to a scene: Only people in that scene": a file G dropped into the scene (it lands in the
//      project) is refused to K in another scene and not listed in K's volume; G in the scene gets it.
// Run: APP_URL='https://localhost:5482/' npm run e2e -- session-project-checks
const h = require('./helpers.cjs');

const vols = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return (v ?? []).map((x) => ({ id: x.id, name: x.name, scope: x.scope, folders: x.folders.map((f) => f.name), items: x.items.map((i) => i.name) }));
	});
const debug = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.volumeDebug());
const proj = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.sessionProjectDebug());
const records = (p) =>
	p.page.evaluate(() => {
		const s = window.__tp.test.v1.explorer;
		let items, folders;
		s.explorerItems.subscribe((x) => (items = x))();
		s.explorerFolders.subscribe((x) => (folders = x))();
		return {
			items: items.map((i) => ({ id: i.id, name: i.name, hash: i.hash, folderId: i.folderId ?? null, share: i.share ?? null })),
			folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId ?? null, share: f.share ?? null }))
		};
	});
const raw = (from, to, msg) =>
	from.page.evaluate(
		({ to, msg }) => {
			let p;
			window.__tp.test.v1.peers.subscribe((x) => (p = x))();
			p.connections[to].send(msg);
		},
		{ to: to.id, msg }
	);
const refusals = async (host, hash, from) =>
	(await debug(host)).log.filter((l) => l.startsWith('refused getasset ' + hash.slice(0, 12) + ' from ' + from.id)).length;
/** 'refused' when H says no within a few seconds, else 'answered' */
const askByHash = async (p, H, hash) => {
	const before = await refusals(H, hash, p);
	await raw(p, H, { type: 'getasset', hash });
	const until = Date.now() + 4000;
	while (Date.now() < until) {
		if ((await refusals(H, hash, p)) > before) return 'refused';
		await H.page.waitForTimeout(200);
	}
	return 'answered';
};
const pressToast = (p, label) => p.page.locator('.tp-toast button', { hasText: label }).first().click({ timeout: 5000 });

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	H.keepProjectAsk = true; // this suite answers the first-join question itself
	const G = await h.setupPage(browser, 'G');
	const K = await h.setupPage(browser, 'K');
	for (const peer of [H, G, K]) {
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

	// ---- fixture: the scene "Castle"; a private folder with a file; two Library-root files ------------------
	const fx = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const enc = new TextEncoder();
		const priv = s.explorer.createFolder('Private notes', null);
		const notes = await s.explorer.addItemFromBytes(enc.encode('private notes inside a private folder\n').buffer, 'notes.txt', priv.id);
		const diary = await s.explorer.addItemFromBytes(enc.encode('host diary, not for guests\n').buffer, 'diary.txt', null);
		const ledger = await s.explorer.addItemFromBytes(enc.encode('host ledger, not for guests\n').buffer, 'ledger.txt', null);
		const tune = await s.explorer.addItemFromBytes(enc.encode('host tune bytes, not for guests\n').buffer, 'tune.txt', null);
		const secret = await s.explorer.addItemFromBytes(enc.encode('host secret, read off a scene\n').buffer, 'secret.txt', null);
		const keep = await s.explorer.addItemFromBytes(enc.encode('host keepsake, read off a scene\n').buffer, 'keep.txt', null);
		const song2 = await s.explorer.addItemFromBytes(enc.encode('host second song\n').buffer, 'song2.txt', null);
		const song3 = await s.explorer.addItemFromBytes(enc.encode('host third song\n').buffer, 'song3.txt', null);
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		const saved = await s.levels.saveSceneAsLevel('Castle', null);
		return { priv: priv.id, notes: notes.hash, notesId: notes.id, diary: diary.hash, diaryId: diary.id, ledger: ledger.hash, ledgerId: ledger.id, tune: tune.hash, secret: secret.hash, secretId: secret.id, keep: keep.hash, keepId: keep.id, song2: song2.hash, song3: song3.hash, scene: saved && saved.hash };
	});
	h.check(!!fx.priv && !!fx.diary && !!fx.ledger && !!fx.tune && !!fx.scene, 'premise: H holds a private folder, three Library-root files and the scene Castle');

	await h.connect(G, H);
	await h.eventually(() => h.toastShown(H.page, /Turn this into a project/), (x) => x, 'premise: the first join asks H to make a project', 20000);
	await pressToast(H, 'Make project');
	await h.eventually(() => proj(H), (d) => !!d.active && d.scope === 'thisProject', 'premise: H works in the project "Castle" (This project)', 15000);
	const rootId = (await proj(H)).rootId;
	const tex = await H.page.evaluate((root) => window.__tp.test.v1.explorer.createFolder('Textures', root).id, rootId);
	await h.connect(K, H);
	for (const p of [G, K]) await h.eventually(() => vols(p), (x) => x.length === 1 && x[0].folders.includes('Textures'), `premise: ${p === G ? 'G' : 'K'} sees the project volume with its Textures folder`, 30000);
	const hostScene = await H.page.evaluate(() => {
		let c;
		window.__tp.test.v1.levels.currentLevel.subscribe((v) => (c = v))();
		return c?.name ?? '';
	});
	const t = Date.now();
	await raw(G, H, { type: 'atscene', peerId: G.id, scene: hostScene, hash: '', at: t + 1e12 });
	await raw(K, H, { type: 'atscene', peerId: K.id, scene: 'Somewhere else', hash: '', at: t + 1e12 });

	// ---- 1. a shared-library document cannot move H's private records into the project ----------------------
	const before = await records(H);
	await G.page.evaluate(
		({ fx, tex, gid }) => {
			const s = window.__tp.test.v1;
			let doc;
			s.projectManifest.projectManifest.subscribe((x) => (doc = x))();
			const owner = { id: gid, name: 'G' };
			const at = Date.now() + 1e12;
			const manifest = {
				...doc,
				changedAt: at,
				folders: [...(doc.folders ?? []), { id: fx.priv, name: 'Private notes', parentId: tex, owner, at }],
				items: [
					...(doc.items ?? []),
					{ id: fx.diaryId, hash: fx.diary, name: 'diary.txt', kind: 'text', folderId: tex, owner, at },
					{ hash: fx.ledger, name: 'ledger.txt', kind: 'text', folderId: tex, owner, at }
				]
			};
			let p;
			s.peers.subscribe((x) => (p = x))();
			for (const c of Object.values(p.connections)) c.send({ type: 'manifest', manifest });
		},
		{ fx, tex, gid: G.id }
	);
	await h.eventually(
		() => H.page.evaluate(() => {
			let d;
			window.__tp.test.v1.projectManifest.projectManifest.subscribe((x) => (d = x))();
			return (d.folders ?? []).some((f) => f.name === 'Private notes') && (d.items ?? []).some((r) => r.name === 'ledger.txt');
		}),
		(x) => x,
		"premise: G's document reached H",
		15000
	);
	await H.page.waitForTimeout(2500);
	const after = await records(H);
	const fOf = (r, id) => r.folders.find((f) => f.id === id);
	const iOf = (r, id) => r.items.find((i) => i.id === id);
	h.check(fOf(after, fx.priv)?.parentId === null && fOf(after, fx.priv)?.share === fOf(before, fx.priv)?.share, `H's private folder stays at the Library root, unmarked (${JSON.stringify(fOf(after, fx.priv))})`);
	h.check(iOf(after, fx.diaryId)?.folderId === null && iOf(after, fx.diaryId)?.share === null, `…the file named by record id stays at the root, unmarked (${JSON.stringify(iOf(after, fx.diaryId))})`);
	const ledgerNow = iOf(after, fx.ledgerId);
	h.check(ledgerNow?.folderId === null && ledgerNow?.share === null, `…and the file named by its bytes stays at the root, unmarked (${JSON.stringify(ledgerNow)})`);
	h.check(!(await proj(H)).hashes.some((x) => [fx.notes, fx.diary, fx.ledger].includes(x)), '…the project holds none of them');
	await G.page.waitForTimeout(1500);
	for (const p of [G, K]) {
		const text = JSON.stringify(await vols(p));
		h.check(!/Private notes|notes\.txt|diary\.txt|ledger\.txt/.test(text), `…and nothing of them reaches ${p === G ? 'G' : 'K'}'s volume`);
	}
	h.check((await askByHash(G, H, fx.notes)) === 'refused', '…a raw ask for the file inside the private folder is refused');

	// ---- 1b. a row with a FRESH id and the bytes of a private file of H's binds, rewrites and deletes nothing ----
	const sendDoc = (extra) =>
		G.page.evaluate(
			({ extra, gid }) => {
				const s = window.__tp.test.v1;
				let doc;
				s.projectManifest.projectManifest.subscribe((x) => (doc = x))();
				const owner = { id: gid, name: 'G' };
				const at = Date.now() + 2e12 + (extra.bump ?? 0);
				const manifest = {
					...doc,
					changedAt: at,
					items: [...(doc.items ?? []).filter((r) => !(extra.drop ?? []).includes(r.id)), ...(extra.items ?? []).map((r) => ({ ...r, owner, at }))],
					deleted: [...(doc.deleted ?? []), ...(extra.deleted ?? []).map((r) => ({ ...r, at, by: owner }))]
				};
				let p;
				s.peers.subscribe((x) => (p = x))();
				for (const c of Object.values(p.connections)) c.send({ type: 'manifest', manifest });
			},
			{ extra, gid: G.id }
		);
	const fresh = 'f0000000-0000-4000-8000-' + String(Date.now()).slice(-12).padStart(12, '0');
	await sendDoc({ items: [{ id: fresh, hash: fx.secret, name: 'renamed.txt', kind: 'text', folderId: null }] });
	await H.page.waitForTimeout(3000);
	let r1 = await records(H);
	const secretNow = iOf(r1, fx.secretId);
	h.check(!!secretNow && secretNow.name === 'secret.txt' && secretNow.share === null && secretNow.hash === fx.secret, `H's private file keeps its id, name and mark under a fresh-id row with its bytes (${JSON.stringify(secretNow)})`);
	// the same fresh id now names other bytes H holds: only the row's own record may follow
	await sendDoc({ drop: [fresh], bump: 1, items: [{ id: fresh, hash: fx.diary, name: 'renamed.txt', kind: 'text', folderId: null }] });
	await H.page.waitForTimeout(3000);
	r1 = await records(H);
	h.check(iOf(r1, fx.secretId)?.hash === fx.secret, `…a later row with that id does not rewrite its bytes (${JSON.stringify(iOf(r1, fx.secretId))})`);
	// deletions: one by bytes only (no id), one by the record id of another private file
	await sendDoc({ bump: 2, deleted: [{ hash: fx.keep, name: 'keep.txt', kind: 'text' }, { id: fx.ledgerId, hash: fx.ledger, name: 'ledger.txt', kind: 'text' }] });
	await H.page.waitForTimeout(3000);
	r1 = await records(H);
	h.check(!!iOf(r1, fx.keepId), `…a deletion naming only its bytes leaves another private file in place (${JSON.stringify(iOf(r1, fx.keepId))})`);
	h.check(!!r1.items.find((i) => i.hash === fx.ledger), '…and a deletion naming a private file by record id leaves it in place');
	h.check(!(await proj(H)).hashes.some((x) => [fx.secret, fx.keep].includes(x)), '…the project holds none of them');
	for (const p of [G, K]) h.check(!/secret\.txt|keep\.txt|renamed\.txt/.test(JSON.stringify(await vols(p))), `…and nothing of them reaches ${p === G ? 'G' : 'K'}'s volume`);
	h.check((await askByHash(G, H, fx.secret)) === 'refused', '…a raw ask for the private bytes is refused');

	// ---- 1c. a file H keeps from sharing and has binned stays in the bin, whatever rows name its bytes ------
	const kept = await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const it = await s.explorer.addItemFromBytes(new TextEncoder().encode('host kept file, binned\n').buffer, 'kept.txt', null);
		s.sharedLibrary.unshareItem(it.id);
		s.sharedLibrary.deleteItemsToBin([it.id]);
		return { id: it.id, hash: it.hash };
	});
	const binned = (id) =>
		H.page.evaluate((id) => {
			let v;
			window.__tp.test.v1.explorer.hiddenItems.subscribe((x) => (v = x))();
			const r = v.find((i) => i.id === id);
			return r ? { share: r.share ?? null, folderId: r.folderId ?? null } : null;
		}, id);
	h.check(!!(await binned(kept.id)), 'premise: H kept kept.txt from sharing and binned it');
	// a deletion naming only its bytes (H holds nothing visible for it), then a live row naming the same bytes
	await sendDoc({ bump: 3, deleted: [{ hash: kept.hash, name: 'kept.txt', kind: 'text' }] });
	await H.page.waitForTimeout(2500);
	await sendDoc({ bump: 4, items: [{ hash: kept.hash, name: 'kept.txt', kind: 'text', folderId: tex }] });
	await H.page.waitForTimeout(3000);
	const keptNow = await binned(kept.id);
	h.check(!!keptNow && keptNow.share === 'no', `a deletion then a live row naming a binned "Do not share" file's bytes leave it in the bin, unshared (${JSON.stringify(keptNow)})`);
	h.check(!(await records(H)).items.some((i) => i.id === kept.id), '…it is not back on the Library shelf');
	h.check(!(await proj(H)).hashes.includes(kept.hash), '…the project does not hold it');
	h.check((await askByHash(G, H, kept.hash)) === 'refused', '…and a raw ask for it is refused');

	// ---- 2. a guest-set music hash does not copy a Library file into the project ---------------------------
	await raw(G, H, { type: 'music', hash: fx.tune, name: 'tune.txt', volume: 0.8, playing: false, startedAt: 0, changedAt: Date.now() + 2e12 });
	await h.eventually(
		() => H.page.evaluate(() => window.__tp.test.v1.sceneAssets.sceneAssetList().map((e) => e.hash)),
		(list) => list.includes(fx.tune),
		"premise: H's scene now uses the Library file (G set the music)",
		15000
	);
	await h.eventually(() => h.toastShown(H.page, /The scene now uses "tune\.txt" from your Library\. Copy into "Castle"/), (x) => x, 'H is asked: The scene now uses "tune.txt" ... Copy into "Castle"?', 15000);
	h.check(!(await proj(H)).hashes.includes(fx.tune), '…and the file is not copied into the project on its own');
	h.check(!JSON.stringify(await vols(G)).includes('tune.txt'), '…nor listed for G');
	h.check((await askByHash(G, H, fx.tune)) === 'refused', '…and a raw ask for it is refused');
	// (a build that copies on its own shows no question: the press is skipped and the rows above are red)
	await pressToast(H, 'Copy into project').catch(() => {});
	await h.eventually(() => proj(H), (d) => d.hashes.includes(fx.tune), 'counterfactual: Copy into project copies it (the sweep sees the file)', 15000);

	// ---- 2b. the question is frozen: a press copies only the files it named -------------------------------
	const music = (hash, name) => raw(G, H, { type: 'music', hash, name, volume: 0.8, playing: false, startedAt: 0, changedAt: Date.now() + 2e12 });
	await music(fx.song2, 'song2.txt');
	await h.eventually(() => h.toastShown(H.page, /The scene now uses "song2\.txt" from your Library/), (x) => x, 'premise: H is asked about "song2.txt"', 40000);
	// while it is open the scene moves on to another Library file
	await music(fx.song3, 'song3.txt');
	await h.eventually(
		() => H.page.evaluate(() => window.__tp.test.v1.sceneAssets.sceneAssetList().map((e) => e.hash)),
		(list) => list.includes(fx.song3),
		'premise: the scene now uses song3.txt',
		15000
	);
	await pressToast(H, 'Copy into project');
	await H.page.waitForTimeout(3000);
	h.check(!(await proj(H)).hashes.includes(fx.song3), '"Copy into project" on the song2 question does not copy song3, which it never named');
	await h.eventually(() => h.toastShown(H.page, /The scene now uses "song3\.txt" from your Library/), (x) => x, '…song3 gets a question of its own', 40000);
	// (a build that copied it with the first press shows no second question: the rows go on)
	await pressToast(H, 'Copy into project').catch(() => {});
	await h.eventually(() => proj(H), (d) => d.hashes.includes(fx.song3), '…and pressing that one copies it (counterfactual)', 15000);

	// ---- 2c. a scene-load push goes where an ask would be answered, nowhere else ----------------------------
	const holds = async (p, hash) => (await records(p)).items.some((i) => i.hash === hash);
	await h.eventually(() => holds(G, fx.tune), (x) => x, 'a file copied into the project reaches G in the scene (pushed after the copy)', 20000);
	const libTune = (await records(H)).items.find((i) => i.hash === fx.tune && i.folderId === null);
	h.check(!!libTune && libTune.share === null, `…the Library file the project copy came from stays unmarked after the push (${JSON.stringify(libTune)})`);
	// a scene load whose music names a Library file outside the project (song2: its question copied nothing)
	await H.page.evaluate((hash) => window.__tp.test.v1.sceneMusic.musicRestore({ hash, name: 'song2.txt', volume: 0.8, playing: false }, true), fx.song2);
	await G.page.waitForTimeout(4000);
	h.check(!(await holds(G, fx.song2)), "the load's music push does not send G a Library file outside the project");
	h.check(!(await holds(K, fx.song2)), '…nor K');
	h.check(!(await proj(H)).hashes.includes(fx.song2), '…and the project still lacks it');

	// ---- 3. "Only people in that scene" holds under This project --------------------------------------------
	await H.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.settingsOpen.set(false);
		s.settingsSection.set('connection');
		s.settingsOpen.set(true);
	});
	await H.page.waitForSelector('#scene-files-scene', { timeout: 15000 });
	await H.page.click('#scene-files-scene');
	await H.page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const drop = await H.page.evaluate(async (gid) => {
		const s = window.__tp.test.v1;
		const it = await s.explorer.addItemFromBytes(new TextEncoder().encode('dropped into scene A by G\n').buffer, 'drop.txt', null, { sharedBy: { peerId: gid, name: 'G' } });
		return { hash: it.hash, folderId: it.folderId };
	}, G.id);
	h.check(drop.folderId === rootId, `premise: G's drop lands in the project (${drop.folderId})`);
	await h.eventually(() => vols(G), (x) => x[0]?.items.includes('drop.txt'), 'G, in the scene, lists the drop', 15000);
	await K.page.waitForTimeout(1500);
	h.check(!(await vols(K))[0]?.items.includes('drop.txt'), `K, in another scene, does not list it (${JSON.stringify((await vols(K))[0]?.items)})`);
	h.check((await askByHash(K, H, drop.hash)) === 'refused', '…and a raw ask from K is refused');
	h.check((await askByHash(G, H, drop.hash)) === 'answered', '…while the same ask from G in the scene is answered (counterfactual)');

	await h.finish(browser);
});
