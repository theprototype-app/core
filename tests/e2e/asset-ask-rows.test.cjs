// Answerable files follow the host's OWN sharing, three real peers.
//
// H hosts, G and K join. A row on the session's shared index says what somebody offers; it is not a
// decision of the host's. So:
//   1. a row G writes that names one of H's files H never shared does not make that file answerable
//      (a row with a record id, and a hash-keyed one), no bytes reach G;
//   2. nor its thumbnail (asked), and none is pushed;
//   3. under "Every scene on this device, and shared files" such a row does not list the file either;
//   4. what H shares by hand still travels, its picture is pushed on share, and an unshare takes it back;
//   5. a file G shares by hand still reaches K through H (H holds the bytes G sent).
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
		gfile: await addText(G, 'guest-own.txt', 'the guest shares this one itself')
	};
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

	const errs = [...(await h.pageErrors(H)), ...(await h.pageErrors(G)), ...(await h.pageErrors(K))];
	h.check(errs.length === 0, `no page errors (${JSON.stringify(errs)})`);
	await h.finish(browser);
});
