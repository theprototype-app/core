// SESSION PROJECTS P1, two real peers. H hosts, G joins.
//   1. Not now: the first join asks "<G> joined. Turn this into a project?"; Not now keeps today's sharing
//      (scope Current scene's files, "<H>'s session"), and the same room is not asked again.
//   2. Make project: a project folder "Castle" with copies of the scene's files; the Library root's records stay
//      put; scope This project. G's volume is called "Castle" and shows only the project's files: a Library-root
//      file and another project's file are not listed, not named, and raw asks for them are refused by H
//      (a same-hash Library record included); the project's own file is answered.
//   3. Landing: files added during the session (a guest-pushed file, a paste/drop, an AI import, a same-hash
//      file) land in the project, never the Library root; G sees them.
//   4. Rename live; a move out of the project takes the file out of G's view.
//   5. Counterfactual: Whole library shows the Library-root file to G (the check could see it).
//   6. Host goes away: G's "Castle" stays, greyed, "<H> is away", nothing opens from it.
//   7. Next time: Connect's Work in defaults to the remembered project.
// Run: APP_URL='https://localhost:5482/' npm run e2e -- session-project
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const GLB = path.join(__dirname, 'fixtures', 'campfire-named.glb');

const vols = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return (v ?? []).map((x) => ({ id: x.id, name: x.name, scope: x.scope, project: x.project ?? null, away: !!x.away, awayText: x.awayText ?? '', folders: x.folders, items: x.items.map((i) => ({ id: i.id, name: i.name })) }));
	});
const debug = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.volumeDebug());
const proj = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.sessionProjectDebug());
const items = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.explorer.explorerItems.subscribe((x) => (v = x))();
		return (v ?? []).map((i) => ({ id: i.id, name: i.name, hash: i.hash, folderId: i.folderId ?? null }));
	});
const ask = (from, host, hash) =>
	from.page.evaluate(
		([id, x]) => {
			let peers;
			window.__tp.test.v1.peers.subscribe((v) => (peers = v))();
			peers.connections[id].send({ type: 'getasset', hash: x });
		},
		[host.id, hash]
	);
const refusals = async (p, hash) => (await debug(p)).log.filter((l) => l.startsWith('refused getasset ' + hash.slice(0, 12))).length;
const setScope = (p, scope) => p.page.evaluate((s) => window.__tp.test.v1.sessionVolumes.setShareScope(s), scope);
const pressToast = (p, label) => p.page.locator('.tp-toast button', { hasText: label }).first().click();
const leave = (p) =>
	p.page.evaluate(() => {
		let x;
		window.__tp.test.v1.peers.subscribe((v) => (x = v))();
		x.leaveSession();
	});

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	H.keepProjectAsk = true; // this suite answers the first-join question itself
	const G = await h.setupPage(browser, 'G');
	for (const peer of [H, G]) {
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

	// ---- fixture: the scene "Castle", a Library-root file, another project with its own file ---------------
	const fx = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const enc = new TextEncoder();
		const diary = await s.explorer.addItemFromBytes(enc.encode('host diary, not for guests\n').buffer, 'diary.txt', null);
		// a Library-root file shared BY HAND: under today's scopes it reaches the whole session
		const hand = await s.explorer.addItemFromBytes(enc.encode('shared by hand\n').buffer, 'handshared.txt', null);
		s.sharedLibrary.shareItem(hand.id);
		const other = s.explorer.createFolder('Secret plans', null, { project: 'p-other-0000-1111' });
		const plan = await s.explorer.addItemFromBytes(enc.encode('the other project\n').buffer, 'plan.txt', other.id);
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		const saved = await s.levels.saveSceneAsLevel('Castle', null);
		// a second scene of this device, outside any project (its name must stay here under This project)
		const vault = await s.levels.newLevel('Vault', null);
		if (vault) s.projectManifest.publishSceneVersion('Vault', vault.hash);
		return { diary: diary.hash, diaryId: diary.id, hand: hand.hash, plan: plan.hash, scene: saved && saved.hash };
	});
	h.check(!!fx.diary && !!fx.plan && !!fx.scene, `premise: H holds diary.txt (Library root), plan.txt (another project) and the scene Castle`);

	// ---- 1. Not now ----------------------------------------------------------------------------------------
	await h.connect(G, H);
	await h.eventually(() => h.toastShown(H.page, /joined\. Turn this into a project so only its files are shared\?/), (x) => x, 'the first join asks H "<G> joined. Turn this into a project…?"', 20000);
	await pressToast(H, 'Not now');
	await h.eventually(() => vols(G), (v) => v.length === 1 && v[0].items.some((i) => i.name === 'Castle.tpscene'), "Not now: G gets today's volume", 30000);
	let v = (await vols(G))[0];
	h.check(v.scope === 'scene' && !v.project && /'s session$/.test(v.name), `…scope Current scene's files, named "<H>'s session" (${v.scope}, ${v.name})`);
	h.check(!(await proj(H)).active, '…and no project is working');
	await leave(G);
	await h.eventually(() => vols(G), (x) => x.length === 0, 'G leaves', 15000);
	await h.connect(G, H);
	await h.eventually(() => vols(G), (x) => x.length === 1, 'G joins again', 30000);
	await H.page.waitForTimeout(1500);
	h.check(!(await h.toastShown(H.page, /Turn this into a project/)) || (await H.page.locator('.tp-toast', { hasText: 'Turn this into a project' }).count()) === 0, 'the same room is not asked twice');

	// ---- 2. Make project (the question once more: the once-per-room memory is cleared for the test) --------
	await leave(G);
	await h.eventually(() => vols(G), (x) => x.length === 0, 'G leaves', 15000);
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setSessionProjectRecord(null));
	await h.connect(G, H);
	await h.eventually(() => h.toastShown(H.page, /Turn this into a project/), (x) => x, 'asked again after the memory is cleared', 20000);
	await pressToast(H, 'Make project');
	await h.eventually(() => proj(H), (d) => !!d.active && d.scope === 'thisProject' && d.hashes.includes(fx.scene), 'Make project: a project "Castle" holding the scene, scope This project', 15000);
	const pd = await proj(H);
	h.check(pd.active.name === 'Castle', `…named after the scene (${pd.active.name})`);
	const hItems = await items(H);
	h.check(hItems.find((i) => i.id === fx.diaryId)?.folderId === null, "…the Library root's records stay where they were");
	await h.eventually(() => vols(G), (x) => x.length === 1 && x[0].name === 'Castle' && x[0].scope === 'thisProject', 'G\'s volume is called "Castle" (the project name only)', 20000);
	v = (await vols(G))[0];
	const blob = JSON.stringify(v);
	h.check(v.items.some((i) => i.name === 'Castle.tpscene'), `…it lists the project's scene (${v.items.map((i) => i.name).join(', ')})`);
	h.check(!/diary|plan\.txt|Secret plans/.test(blob), '…a Library-root file and another project\'s file and name are not in it');
	h.check(v.project && v.project.name === 'Castle' && !/p-other/.test(blob), "…and it carries this project's id only");
	const named = () =>
		H.page.evaluate(() => {
			const m = window.__tp.test.v1.projectManifest;
			let doc;
			m.projectManifest.subscribe((x) => (doc = x))();
			return { own: Object.keys(doc.scenes ?? {}).sort(), out: Object.keys(m.outboundManifest(doc).scenes ?? {}).sort() };
		});
	const n2 = await named();
	h.check(n2.own.includes('Vault') && n2.own.includes('Castle'), `premise: H's own project document knows Castle and Vault (${n2.own.join(', ')})`);
	h.check(n2.out.includes('Castle') && !n2.out.includes('Vault'), `…what H sends the room names the project's scene, not the device's other scene (${n2.out.join(', ')})`);

	// raw asks: refused outside, answered inside
	for (const [hash, what] of [[fx.diary, 'the Library-root file'], [fx.plan, "the other project's file"], [fx.hand, 'a Library-root file shared by hand']]) {
		const before = await refusals(H, hash);
		await ask(G, H, hash);
		await h.eventually(() => refusals(H, hash), (n) => n > before, `H refuses a raw ask for ${what}`, 10000);
	}
	const indexRows = () =>
		G.page.evaluate(() => {
			let d;
			window.__tp.test.v1.projectManifest.projectManifest.subscribe((x) => (d = x))();
			return (d?.items ?? []).map((r) => r.name);
		});
	await h.eventually(indexRows, (n) => !n.includes('handshared.txt'), "…and the hand-shared file leaves the session's shared list on G", 15000);
	const okBefore = await refusals(H, fx.scene);
	await ask(G, H, fx.scene);
	await G.page.waitForTimeout(2500);
	h.check((await refusals(H, fx.scene)) === okBefore, "…and answers the project's own scene file");

	// ---- 3. landing ---------------------------------------------------------------------------------------
	const landed = await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const enc = new TextEncoder();
		const pushed = await s.explorer.addItemFromBytes(enc.encode('guest texture\n').buffer, 'guest.txt', null, { sharedBy: { peerId: 'g', name: 'G' } });
		const pasted = (await s.explorer.importFiles([new File([enc.encode('pasted words\n')], 'pasted.txt')], null, { duplicates: 'reuse' }))[0];
		const twin = await s.explorer.addItemFromBytes(enc.encode('host diary, not for guests\n').buffer, 'same.txt', null);
		return { pushed: pushed.folderId, pasted: pasted?.folderId ?? 'none', twin: twin.folderId, twinName: twin.name };
	});
	const root = (await proj(H)).rootId;
	h.check(landed.pushed === root && landed.pasted === root, `a guest-pushed file and a paste land in the project's root (${JSON.stringify(landed)})`);
	h.check(landed.twin === root && landed.twinName === 'same.txt', '…a file with the same bytes as a Library-root file is a new project record under its own name');
	h.check((await items(H)).filter((i) => i.folderId === null).every((i) => !/guest|pasted|same/.test(i.name)), '…and nothing new reaches the Library root');
	// an AI import (the connector's import_asset, the tool the agent package drives) lands in the project too
	const ai = await H.page.evaluate(async (data) => {
		const s = window.__tp.test.v1;
		const r = await s.aiTools.executeAiTool('import_asset', { data, name: 'Campfire', position: [3, 0, 0], source: 'e2e fixture', licence: 'CC0' });
		let list, folders;
		s.explorer.explorerItems.subscribe((x) => (list = x))();
		s.explorer.explorerFolders.subscribe((x) => (folders = x))();
		const rec = list.find((i) => /campfire/i.test(i.name));
		const chain = [];
		for (let at = rec?.folderId ?? null, n = 0; at && n < 64; n++) {
			chain.push(at);
			at = folders.find((f) => f.id === at)?.parentId ?? null;
		}
		return { ok: !!r?.uuid, err: r?.error ?? null, name: rec?.name ?? null, chain };
	}, fs.readFileSync(GLB).toString('base64'));
	h.check(ai.ok && ai.chain.includes(root), `an AI import_asset lands inside the project (${JSON.stringify(ai)})`);
	await h.eventually(() => vols(G), (x) => ['guest.txt', 'pasted.txt', 'same.txt'].every((n) => x[0]?.items.some((i) => i.name === n)) && x[0]?.items.some((i) => /campfire/i.test(i.name)), 'G sees the new files', 15000);
	h.check(!JSON.stringify(await vols(G)).includes('diary'), "…and still never the Library record's name");

	// ---- 4. rename live, move out ---------------------------------------------------------------------------
	await H.page.evaluate((id) => window.__tp.test.v1.explorer.renameFolder(id, 'Fortress'), root);
	await h.eventually(() => vols(G), (x) => x[0]?.name === 'Fortress', 'a rename of the project shows live on G', 15000);
	await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let list;
		s.explorer.explorerItems.subscribe((x) => (list = x))();
		const it = list.find((i) => i.name === 'pasted.txt');
		await s.explorer.moveItem(it.id, null);
	});
	await h.eventually(() => vols(G), (x) => !x[0]?.items.some((i) => i.name === 'pasted.txt'), 'a file moved out of the project leaves G\'s view', 15000);

	// ---- 5. counterfactual ----------------------------------------------------------------------------------
	await setScope(H, 'library');
	await h.eventually(() => vols(G), (x) => x[0]?.items.some((i) => i.name === 'diary.txt'), 'counterfactual: under Whole library G does see diary.txt', 15000);
	await h.eventually(indexRows, (n) => n.includes('handshared.txt'), '…and the hand-shared file is back on the shared list', 15000);
	const handBefore = await refusals(H, fx.hand);
	await ask(G, H, fx.hand);
	await G.page.waitForTimeout(2500);
	h.check((await refusals(H, fx.hand)) === handBefore, '…and a raw ask for it is answered (the refusal above is the scope, not the file)');
	h.check((await named()).out.includes('Vault'), '…and under Whole library the project document names the other scene too');
	await setScope(H, 'thisProject');
	await h.eventually(() => vols(G), (x) => !x[0]?.items.some((i) => i.name === 'diary.txt'), '…and back on This project it is gone again', 15000);

	// ---- 6. host away ---------------------------------------------------------------------------------------
	await leave(H);
	await h.eventually(() => vols(G), (x) => x.length === 1 && x[0].away && / is away$/.test(x[0].awayText), 'H leaves: G keeps "Fortress", greyed, "<H> is away"', 20000);
	const opened = await G.page.evaluate(async (vid) => {
		const s = window.__tp.test.v1.sessionVolumes;
		let list;
		s.sessionVolumes.subscribe((x) => (list = x))();
		const vol = list.find((x) => x.id === vid);
		return !!(await s.sessionVolumeBlob(vid, vol.items[0].id, { confirmed: true }));
	}, (await vols(G))[0].id);
	h.check(!opened && (await debug(G)).pullCount >= 0, 'nothing opens from an away volume');

	// ---- 7. next time ----------------------------------------------------------------------------------------
	const work = await H.page.evaluate(() => {
		const d = window.__tp.test.v1.sessionVolumes.sessionProjectDebug();
		return d.record;
	});
	h.check(!!work?.id && work.name === 'Castle' && !work.off, 'H remembers the project for next time');
	await h.finish(browser);
});
