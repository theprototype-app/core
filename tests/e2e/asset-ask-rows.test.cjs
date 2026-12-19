// Answerable files follow the host's OWN sharing, three real peers.
//
// H hosts, G and K join. A row on the session's shared index says what somebody offers; it is not a
// decision of the host's. So:
//   1. a row G writes that names one of H's files H never shared does not make that file answerable
//      (a row with a record id, and a hash-keyed one), no bytes reach G;
//   2. nor its thumbnail (asked), and none is pushed;
//   3. under "Every scene on this device, and shared files" such a row does not list the file either;
//   3b. a scene entry G writes does not make a file of H's travel by name (only H's own scene file of that name);
//   3c. nor does a row of G's that files H's bytes under a scene's name, with an entry for that name;
//   4. what H shares by hand still travels, its picture is pushed on share, and an unshare takes it back;
//   5. a file G shares by hand still reaches K through H (H holds the bytes G sent);
//   6. G editing its row to name one of H's files does not copy those bytes into G's record on H;
//   7. a file H deleted for everyone, then took back by importing it again (and later folded off the visible
//      shelf), is not put back and marked shared by a row G sends for it;
//   8. H's own shared file, deleted for everyone and restored by G, comes back as H's own share.
//
// Run: APP_URL='https://localhost:5990/' npm run e2e -- asset-ask-rows
const h = require('./helpers.cjs');

const debug = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.volumeDebug());
const holds = (p, hash) => p.page.evaluate((x) => !!window.__tp.test.v1.explorer.itemByHash(x), hash);
const ask = (p, host, hash, extra = {}) =>
	p.page.evaluate(
		([id, x, more]) => {
			let peers;
			window.__tp.test.v1.peers.subscribe((v) => (peers = v))();
			peers.connections[id].send({ type: 'getasset', hash: x, ...more });
		},
		[host.id, hash, extra]
	);
const refusals = async (p, hash) => (await debug(p)).log.filter((l) => l.startsWith('refused getasset ' + hash.slice(0, 12))).length;
const thumbOf = (p, hash) =>
	p.page.evaluate((x) => {
		let t;
		window.__tp.test.v1.assetShare.sharedThumbs.subscribe((v) => (t = v))();
		return !!t[x];
	}, hash);
const setScope = (p, scope) => p.page.evaluate((s) => window.__tp.test.v1.sessionVolumes.setShareScope(s), scope);
/** the host's index has a live row naming this hash (whoever wrote it) */
const rowAt = (p, hash) =>
	p.page.evaluate((x) => {
		let m;
		window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))();
		return (m.items ?? []).some((r) => r.hash === x);
	}, hash);
/** G writes a row naming `hash` into its index, as a modified client could; `legacy` leaves the id out */
const writeRow = (p, hash, name, legacy = false, owner = null) =>
	p.page.evaluate(
		([x, n, old, own]) => {
			const pm = window.__tp.test.v1.projectManifest;
			let m;
			pm.projectManifest.subscribe((v) => (m = v))();
			const row = { hash: x, name: n, kind: 'file', folderId: null, at: Date.now(), ...(old ? {} : { id: crypto.randomUUID() }), ...(own ? { owner: own } : {}) };
			return pm.publishSharedIndex(m.folders ?? [], [...(m.items ?? []), row], m.removed, m.deleted);
		},
		[hash, name, legacy, owner]
	);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const H = await h.setupPage(browser, 'H');
	const G = await h.setupPage(browser, 'G');
	const K = await h.setupPage(browser, 'K');
	for (const peer of [H, G, K]) {
		await peer.page.waitForFunction(() => !!window.__tp?.test.v1?.sessionVolumes && !!window.__tp?.test.v1?.explorer && !!window.__tp?.test.v1?.levels, null, { timeout: 60000 });
		await peer.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			await s.explorer.loadExplorer();
			await s.explorer.clearLibrary();
			s.levels.currentLevel.set(null);
		});
	}
	const png = async (p, shade) =>
		p.page.evaluate(async (fill) => {
			const s = window.__tp?.test.v1;
			const c = document.createElement('canvas');
			c.width = c.height = 32;
			const g = c.getContext('2d');
			g.fillStyle = fill;
			g.fillRect(0, 0, 32, 32);
			const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
			const item = await s.explorer.addItemFromBytes(await blob.arrayBuffer(), fill.replace('#', 'p') + '.png', null);
			return { hash: item.hash, id: item.id, thumb: !!item.thumbnail };
		}, shade);
	const addText = (p, name, text) =>
		p.page.evaluate(
			async ([n, t]) => (await window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode(t).buffer, n, null)).hash,
			[name, text]
		);
	const f = {
		priv: await addText(H, 'private.txt', 'a file the host never shared'),
		legacy: await addText(H, 'old-row.txt', 'named by a hash-keyed row'),
		proj: await addText(H, 'project-only.txt', 'listed only if the host shares it'),
		byHand: await addText(H, 'byhand.txt', 'shared by hand'),
		photo: await png(H, '#336699'),
		shot: await png(H, '#993366'),
		gfile: await addText(G, 'guest-own.txt', 'the guest shares this one itself'),
		sceneNamed: await addText(H, 'named-as-scene.txt', 'named by a scene entry G invents'),
		edited: await addText(H, 'edited-into.txt', 'a row edit names these bytes'),
		minted: await addText(H, 'minted.txt', 'a row names these bytes as a scene file'),
		gEdit: await addText(G, 'guest-edits.txt', 'the guest shares this, then edits its row')
	};
	// two versions of one scene (the older one is not a current version of anything), then the scene H stands in
	const saved = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const saveAs = async (name) => {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 1300));
			s.objectActions.deselectObject();
			return (await s.levels.saveSceneAsLevel(name, null)).hash;
		};
		return { hallOld: await saveAs('Hall'), hall: await saveAs('Hall'), castle: await saveAs('Castle') };
	});
	h.check(!!saved.hallOld && saved.hallOld !== saved.hall, 'premise: H saved two versions of Hall');
	h.check(f.photo.thumb && f.shot.thumb, 'premise: H rendered thumbnails for its pictures');

	await h.connect(G, H);
	await h.connect(K, H);
	await h.eventually(() => debug(H), (d) => d.sentTo.includes(G.id) && d.sentTo.includes(K.id), "premise: G and K are H's guests", 30000);
	await setScope(H, 'scene');
	await H.page.waitForTimeout(800);

	// ---- 1. a guest's row is not the host's decision --------------------------------------------------
	await writeRow(G, f.priv, 'mine-now.txt', false, { id: H.id, name: 'H' });
	await h.eventually(() => rowAt(H, f.priv), (x) => x === true, "premise: G's row naming H's private file reached H's index", 20000);
	const n1 = await refusals(H, f.priv);
	await ask(G, H, f.priv);
	await h.eventually(() => refusals(H, f.priv), (n) => n > n1, "a row G wrote does not make H's private file answerable", 15000);
	await G.page.waitForTimeout(2000);
	h.check(!(await holds(G, f.priv)), '…and no bytes of it reached G');
	h.check(!(await holds(K, f.priv)), '…nor K');
	await writeRow(G, f.legacy, 'old-row.txt', true);
	await h.eventually(() => rowAt(H, f.legacy), (x) => x === true, "premise: G's hash-keyed row reached H's index", 20000);
	const n2 = await refusals(H, f.legacy);
	await ask(G, H, f.legacy);
	await h.eventually(() => refusals(H, f.legacy), (n) => n > n2, 'a hash-keyed row G wrote does not either', 15000);
	await G.page.waitForTimeout(2000);
	h.check(!(await holds(G, f.legacy)), '…and no bytes of it reached G');

	// ---- 2. nor its picture ----------------------------------------------------------------------------
	await writeRow(G, f.photo.hash, 'pic.png');
	await h.eventually(() => rowAt(H, f.photo.hash), (x) => x === true, "premise: G's row naming H's picture reached H's index", 20000);
	const n3 = await refusals(H, f.photo.hash);
	await ask(G, H, f.photo.hash, { thumb: true });
	await h.eventually(() => refusals(H, f.photo.hash), (n) => n > n3, "a row G wrote does not make H's thumbnail answerable", 15000);
	await G.page.waitForTimeout(1500);
	h.check(!(await thumbOf(G, f.photo.hash)), '…and no thumbnail of it reached G');
	h.check(!(await holds(G, f.photo.hash)), '…nor its bytes');

	// ---- 3. nor a listing under the project scope ------------------------------------------------------
	await writeRow(G, f.proj, 'project-only.txt');
	await h.eventually(() => rowAt(H, f.proj), (x) => x === true, "premise: G's row naming H's project-only file reached H's index", 20000);
	await setScope(H, 'project');
	await H.page.waitForTimeout(1200);
	const listed = await H.page.evaluate((x) => window.__tp.test.v1.sessionVolumes.currentProjection().items.some((i) => i.hash === x), f.proj);
	h.check(!listed, "'Every scene on this device, and shared files': a row G wrote does not list H's file");
	const n4 = await refusals(H, f.proj);
	await ask(G, H, f.proj);
	await h.eventually(() => refusals(H, f.proj), (n) => n > n4, '…and it is refused when asked', 15000);
	await G.page.waitForTimeout(1500);
	h.check(!(await holds(G, f.proj)), '…and no bytes of it reached G');
	await setScope(H, 'scene');
	await H.page.waitForTimeout(800);

	// ---- 3b. nor a scene history G writes ------------------------------------------------------------
	// a manifest whose scene entries end on H's private file and on H's older version of Hall: only the current
	// version of one of H's own scene files travels by name
	await G.page.evaluate(([host, a, b]) => {
		const s = window.__tp?.test.v1;
		let m, peers;
		s.projectManifest.projectManifest.subscribe((v) => (m = v))();
		s.peers.subscribe((v) => (peers = v))();
		const scenes = { ...(m.scenes ?? {}), Invented: { history: [a], pinned: [] }, Elsewhere: { history: [b], pinned: [] } };
		peers.connections[host].send({ type: 'manifest', manifest: { ...m, scenes, changedAt: Date.now() + 1000 } });
	}, [H.id, f.sceneNamed, saved.hallOld]);
	await h.eventually(
		() => H.page.evaluate(() => { let m; window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))(); return Object.keys(m.scenes ?? {}); }),
		(k) => k.includes('Invented'),
		"premise: G's scene entries reached H's index",
		20000
	);
	for (const [hash, what] of [[f.sceneNamed, "H's private file"], [saved.hallOld, "H's older version of Hall"]]) {
		const n = await refusals(H, hash);
		await ask(G, H, hash);
		await h.eventually(() => refusals(H, hash), (x) => x > n, `a scene entry G wrote does not make ${what} travel`, 15000);
		await G.page.waitForTimeout(1500);
		h.check(!(await holds(G, hash)), `…and no bytes of ${what} reached G`);
	}
	await ask(G, H, saved.hall);
	await h.eventually(() => holds(G, saved.hall), (x) => x === true, "Hall's current version still travels by name", 20000);

	// ---- 3c. nor a row that files H's bytes under a scene's name ----------------------------------------
	const mintId = await G.page.evaluate(([host, x]) => {
		const s = window.__tp.test.v1;
		let m, peers;
		s.projectManifest.projectManifest.subscribe((v) => (m = v))();
		s.peers.subscribe((v) => (peers = v))();
		const id = crypto.randomUUID();
		const row = { id, hash: x, name: 'Minted.tpscene', kind: 'scene', folderId: null, at: Date.now() + 1000 };
		peers.connections[host].send({ type: 'manifest', manifest: { ...m, items: [...(m.items ?? []), row], changedAt: Date.now() + 1000 } });
		return id;
	}, [H.id, f.minted]);
	await h.eventually(() => rowAt(H, f.minted), (x) => x === true, "premise: G's scene-named row reached H's index", 20000);
	await H.page.waitForTimeout(2500);
	await G.page.evaluate(([host, x]) => {
		const s = window.__tp.test.v1;
		let m, peers;
		s.projectManifest.projectManifest.subscribe((v) => (m = v))();
		s.peers.subscribe((v) => (peers = v))();
		const scenes = { ...(m.scenes ?? {}), Minted: { history: [x], pinned: [] } };
		peers.connections[host].send({ type: 'manifest', manifest: { ...m, scenes, changedAt: Date.now() + 2000 } });
	}, [H.id, f.minted]);
	await h.eventually(
		() => H.page.evaluate(() => { let m; window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))(); return Object.keys(m.scenes ?? {}); }),
		(k) => k.includes('Minted'),
		"premise: G's entry for that name reached H's index",
		20000
	);
	const nMint = await refusals(H, f.minted);
	await ask(G, H, f.minted);
	await h.eventually(() => refusals(H, f.minted), (x) => x > nMint, "a row filing H's bytes as a scene does not make them travel by name", 15000);
	await G.page.waitForTimeout(1500);
	h.check(!(await holds(G, f.minted)), '…and no bytes of them reached G');
	await setScope(H, 'project');
	await H.page.waitForTimeout(1200);
	const mintListed = await H.page.evaluate((x) => window.__tp.test.v1.sessionVolumes.currentProjection().items.some((i) => i.hash === x), f.minted);
	h.check(!mintListed, "'Every scene on this device, and shared files': nor listed as one of H's scenes");
	await setScope(H, 'scene');
	await H.page.waitForTimeout(800);
	void mintId;

	// ---- 4. what the host shares by hand still travels ---------------------------------------------------
	const byHandId = await H.page.evaluate((x) => {
		const s = window.__tp?.test.v1;
		const item = s.explorer.itemByHash(x);
		s.sharedLibrary.shareItem(item.id);
		return item.id;
	}, f.byHand);
	await h.eventually(() => holds(G, f.byHand), (x) => x === true, 'a file H shares by hand travels', 30000);
	await H.page.evaluate((id) => window.__tp.test.v1.sharedLibrary.shareItem(id), f.shot.id);
	await H.page.evaluate(() => window.__tp.test.v1.sharedLibrary.publishMine(true));
	await h.eventually(() => thumbOf(K, f.shot.hash).then((t) => t || holds(K, f.shot.hash)), (x) => x === true, "H's picture shared by hand reaches K (pushed on share)", 30000);
	await H.page.evaluate((id) => window.__tp.test.v1.sharedLibrary.unshareItem(id), byHandId);
	await H.page.waitForTimeout(1500);
	const n5 = await refusals(H, f.byHand);
	await ask(K, H, f.byHand);
	await h.eventually(() => refusals(H, f.byHand), (n) => n > n5, 'an unshare takes it back', 15000);

	// ---- 5. a guest's own shared file still reaches another guest through the host -----------------------
	await G.page.evaluate((x) => {
		const s = window.__tp?.test.v1;
		s.sharedLibrary.shareItem(s.explorer.itemByHash(x).id);
		s.sharedLibrary.publishMine(true);
	}, f.gfile);
	await h.eventually(() => holds(H, f.gfile), (x) => x === true, "H receives G's shared file", 30000);
	await ask(K, H, f.gfile);
	await h.eventually(() => holds(K, f.gfile), (x) => x === true, "K gets G's shared file from H (H holds the bytes G sent)", 30000);

	// ---- 6. an edit of a guest's row does not copy a file of the host's into the guest's record -----------------
	const gEditId = await G.page.evaluate((x) => {
		const s = window.__tp?.test.v1;
		const id = s.explorer.itemByHash(x).id;
		s.sharedLibrary.shareItem(id);
		s.sharedLibrary.publishMine(true);
		return id;
	}, f.gEdit);
	await h.eventually(() => holds(H, f.gEdit), (x) => x === true, "premise: H receives G's file before its row is edited", 30000);
	// straight to H, as a modified client would send it (G's own index keeps its row, so nothing re-publishes it back)
	await G.page.evaluate(([host, id, x]) => {
		const s = window.__tp.test.v1;
		let m, peers;
		s.projectManifest.projectManifest.subscribe((v) => (m = v))();
		s.peers.subscribe((v) => (peers = v))();
		const items = (m.items ?? []).map((r) => (r.id === id ? { ...r, hash: x, at: Date.now() + 1000 } : r));
		peers.connections[host].send({ type: 'manifest', manifest: { ...m, items, changedAt: Date.now() + 1000 } });
	}, [H.id, gEditId, f.edited]);
	await h.eventually(
		() => H.page.evaluate((id) => { let m; window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))(); return (m.items ?? []).find((r) => r.id === id)?.hash; }, gEditId),
		(x) => x === f.edited,
		"premise: G's edited row reached H's index",
		20000
	);
	await H.page.waitForTimeout(2500);
	const recHash = await H.page.evaluate((id) => window.__tp.test.v1.explorer.itemById?.(id)?.hash ?? null, gEditId);
	h.check(recHash !== f.edited, `G's record on H was not filled with H's own bytes (${String(recHash).slice(0, 12)})`);
	const n6 = await refusals(H, f.edited);
	await ask(K, H, f.edited);
	await h.eventually(() => refusals(H, f.edited), (n) => n > n6, "an edited row does not make H's own file answerable through G's record", 15000);
	await K.page.waitForTimeout(1500);
	h.check(!(await holds(K, f.edited)), '…and no bytes of it reached K');

	// ---- 7. a deletion for everyone is over once the file comes back another way ---------------------------------
	const cameBack = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const bytes = new TextEncoder().encode('deleted for everyone, then kept local').buffer;
		const item = await s.explorer.addItemFromBytes(bytes.slice(0), 'came-back.txt', null);
		s.sharedLibrary.shareItem(item.id);
		s.sharedLibrary.publishMine(true);
		return { id: item.id, hash: item.hash };
	});
	await h.eventually(() => holds(G, cameBack.hash), (x) => x === true, 'premise: G holds the file H shared', 30000);
	const state = await H.page.evaluate(async (id) => {
		const s = window.__tp?.test.v1;
		s.sharedLibrary.deleteItemsToBin([id]); // for everyone: it was shared
		await new Promise((r) => setTimeout(r, 1500));
		const bytes = new TextEncoder().encode('deleted for everyone, then kept local').buffer;
		const back = await s.explorer.addItemFromBytes(bytes, 'came-back.txt', null); // imported again: H's own now
		await new Promise((r) => setTimeout(r, 400));
		// later off the visible shelf without a deletion of its own, the way a scene's older version is folded away
		s.explorer.setItemHidden(back.id, true);
		await new Promise((r) => setTimeout(r, 800));
		const rec = s.explorer.allItems().find((i) => i.id === id);
		return { sameRecord: back.id === id, share: rec?.share ?? null };
	}, cameBack.id);
	h.check(state.sameRecord && state.share !== 'mine' && state.share !== 'peer', `premise: the import took the binned record back as H's own (${JSON.stringify(state)})`);
	// G restores its copy from its bin: a restore for everyone, which puts the file back on the peers that lost it
	await h.eventually(
		() => G.page.evaluate((id) => window.__tp.test.v1.sharedLibrary.restoreDeletedItem(id), cameBack.id),
		(x) => x === true,
		'premise: G restores the file from its bin',
		20000
	);
	await h.eventually(() => rowAt(H, cameBack.hash), (x) => x === true, "premise: G's restored row reached H's index", 20000);
	await H.page.waitForTimeout(2500);
	const cameBackAfter = await H.page.evaluate((id) => {
		const s = window.__tp.test.v1;
		const rec = s.explorer.allItems().find((i) => i.id === id);
		let visible;
		s.explorer.explorerItems.subscribe((v) => (visible = v.some((i) => i.id === id)))();
		return { share: rec?.share ?? null, visible };
	}, cameBack.id);
	h.check(cameBackAfter.share !== 'peer' && !cameBackAfter.visible, `a restore elsewhere does not put back a file H took back as its own (${JSON.stringify(cameBackAfter)})`);

	// ---- 8. H's own file, deleted for everyone and restored elsewhere, is H's share again -------------------------
	const oursBack = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const item = await s.explorer.addItemFromBytes(new TextEncoder().encode('shared by H, restored by G').buffer, 'ours-back.txt', null);
		s.sharedLibrary.shareItem(item.id);
		s.sharedLibrary.publishMine(true);
		return { id: item.id, hash: item.hash };
	});
	await h.eventually(() => holds(G, oursBack.hash), (x) => x === true, "premise: G holds H's shared file", 30000);
	await G.page.evaluate((x) => {
		const s = window.__tp.test.v1;
		s.sharedLibrary.deleteItemsToBin([s.explorer.itemByHash(x).id]);
	}, oursBack.hash);
	await h.eventually(
		() => H.page.evaluate((id) => { let v; window.__tp.test.v1.explorer.explorerItems.subscribe((x) => (v = x.some((i) => i.id === id)))(); return v; }, oursBack.id),
		(x) => x === false,
		"premise: G's deletion for everyone took H's copy off the visible shelf",
		20000
	);
	await h.eventually(
		() => G.page.evaluate((id) => window.__tp.test.v1.sharedLibrary.restoreDeletedItem(id), oursBack.id),
		(x) => x === true,
		'premise: G restores it',
		20000
	);
	await h.eventually(
		() => H.page.evaluate((id) => window.__tp.test.v1.explorer.itemById(id)?.share ?? null, oursBack.id),
		(x) => x === 'mine',
		"H's own file comes back as H's share (it was H's before the deletion)",
		20000
	);

	const errs = [...(await h.pageErrors(H)), ...(await h.pageErrors(G)), ...(await h.pageErrors(K))];
	h.check(errs.length === 0, `no page errors (${JSON.stringify(errs)})`);
	await h.finish(browser);
});
