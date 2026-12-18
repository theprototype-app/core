// ROADMAP 56 C13 — what a session volume's messages may and may not do, from a client that does not
// use the app's buttons. Run: APP_URL='https://localhost:5437/' npm run e2e -- session-volume-limits
const h = require('./helpers.cjs');

const debug = (p) => p.page.evaluate(() => window.__tp.test.v1.sessionVolumes.volumeDebug());
const p_role = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return v?.[0]?.role ?? null;
	});
const rows = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return (v ?? []).map((x) => ({ name: x.name, host: x.host, folders: x.folders.length, hashes: x.items.map((i) => i.hash) }));
	});
const scenes = (p) =>
	p.page.evaluate(() => {
		let m;
		window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))();
		return Object.fromEntries(Object.entries(m.scenes).map(([k, e]) => [k, e.history.length]));
	});
/** a raw message from one page to another */
const raw = (from, to, msg) =>
	from.page.evaluate(
		({ to, msg }) => {
			let p;
			window.__tp.test.v1.peers.subscribe((x) => (p = x))();
			p.connections[to].send(msg);
		},
		{ to, msg }
	);

/** start pulling one listed file on a guest: resolves the byte count, or null when it did not arrive */
const pull = (p, name) =>
	p.page.evaluate(async (name) => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		const vol = v[0];
		const row = vol?.items.find((i) => i.name === name);
		if (!row) return 'no row';
		const blob = await window.__tp.test.v1.sessionVolumes.sessionVolumeBlob(vol.id, row.id, { confirmed: true });
		return blob ? blob.size : null;
	}, name);
/** the newest ledger row of one direction on a page, to or from one peer (any when `peer` is null) */
const lastRow = (p, dir, peer = null, name = null) =>
	p.page.evaluate(
		({ dir, peer, name }) => {
			let t;
			window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
			const r = t.filter((x) => x.dir === dir && (!peer || x.peer === peer) && (!name || x.name === name)).at(-1);
			return r ? { state: r.state, error: r.error ?? null, name: r.name } : null;
		},
		{ dir, peer, name }
	);
/** Make one guest a slow reader as the host sees it: while held, the host's send buffer to it reads full,
 * so a send waits before its next slice (what a phone on a weak link does). Loopback is otherwise so fast
 * that a 12 MB send ends before anything can narrow. */
const holdBuffer = (host, guestId, on) =>
	host.page.evaluate(
		({ guestId, on }) => {
			let p;
			window.__tp.test.v1.peers.subscribe((x) => (p = x))();
			const ch = p.connections[guestId]?.dataChannel;
			if (!ch) return false;
			if (!ch.__held) {
				const real = Object.getOwnPropertyDescriptor(RTCDataChannel.prototype, 'bufferedAmount').get;
				// only the file sender's pacing read (assetShare `pace`) sees a full buffer: peerjs reads the same
				// value before every message, and holding that would stall the whole link, not one send
				const fromPace = () => /\bat (async )?pace\b/.test(String(new Error().stack));
				Object.defineProperty(ch, 'bufferedAmount', { configurable: true, get: () => (ch.__held && fromPace() ? 64 * 1024 * 1024 : real.call(ch)) });
			}
			ch.__held = on;
			return true;
		},
		{ guestId, on }
	);
/** the names a guest's mounted volume lists */
const listedNames = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.sessionVolumes.sessionVolumes.subscribe((x) => (v = x))();
		return (v?.[0]?.items ?? []).map((i) => i.name);
	});
/** every transfer the host has running out, by guest */
const runningOut = (p) =>
	p.page.evaluate(() => {
		let t;
		window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
		return t.filter((x) => x.dir === 'out' && x.state === 'active').map((x) => x.peer);
	});

h.run(async () => {
	// three pages in the last section: the GPU backend (a third software-GL page boots too slowly)
	const browser = await h.launch({ args: h.GPU_ARGS });
	const H = await h.setupPage(browser, 'H');
	const G = await h.setupPage(browser, 'G');
	for (const p of [H, G]) await p.page.waitForFunction(() => !!window.__tp?.test.v1?.sessionVolumes && !!window.__tp?.test.v1?.levels, null, { timeout: 60000 });
	const fixture = await H.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		await s.explorer.loadExplorer();
		await s.explorer.clearLibrary();
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		const other = await s.levels.saveSceneAsLevel('Other', null);
		s.commandsHandler.sceneCommand('/create sphere');
		await new Promise((r) => setTimeout(r, 1300));
		s.objectActions.deselectObject();
		const open = await s.levels.saveSceneAsLevel('Open', null);
		const bytes = crypto.getRandomValues(new Uint8Array(65536));
		const big = new Uint8Array(12 * 1024 * 1024);
		for (let i = 0; i < big.length; i += 65536) big.set(bytes.subarray(0, Math.min(65536, big.length - i)), i);
		big[0] = Date.now() % 256;
		const file = await s.explorer.addItemFromBytes(big.buffer, 'big.bin', null, { imported: true });
		big[1] = 7;
		await s.explorer.addItemFromBytes(big.buffer, 'big2.bin', null, { imported: true });
		// the per-guest section's file: as big as a shared file may be, so its sends are still running
		// when one guest loses access
		const huge = new Uint8Array(24 * 1024 * 1024);
		for (let i = 0; i < huge.length; i += 65536) huge.set(bytes.subarray(0, Math.min(65536, huge.length - i)), i);
		huge[0] = (Date.now() + 1) % 256;
		huge[2] = 9;
		const third = await s.explorer.addItemFromBytes(huge.buffer, 'big3.bin', null, { imported: true });
		return { other: other.hash, open: open.hash, big: file.hash, big3: third.hash };
	});

	// ---- a tab that asks to join tells the other side nothing -----------------------------------
	await h.connect(G, H);
	await h.eventually(() => rows(G), (r) => r.length === 1, 'G joined and shows the session', 120000);
	h.check((await debug(G)).sentTo.length === 0, 'a joiner hands the host no listing of its own');
	h.check((await rows(H)).length === 0, 'the host mounts nothing from its guest');

	// ---- a listing names no content hash ----------------------------------------------------------
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setShareScope('library'));
	await h.eventually(() => rows(G), (r) => r[0].hashes.length >= 3, 'the wider scope reaches G', 30000);
	const listed = (await rows(G))[0].hashes;
	h.check(!listed.some((x) => [fixture.other, fixture.open, fixture.big].includes(x)), 'rows carry handles, not content hashes');

	// ---- a save request is about the open scene only ------------------------------------------------
	const before = await scenes(H);
	await raw(G, H.id, { type: 'volsave', id: 'x1', name: 'Other' });
	await G.page.waitForTimeout(4000);
	const after = await scenes(H);
	h.check(after.Other === before.Other, `the request cannot name another scene (${before.Other} -> ${after.Other})`);

	// ---- repeats add nothing --------------------------------------------------------------------
	for (let i = 0; i < 40; i++) await raw(G, H.id, { type: 'getasset', hash: fixture.big });
	await H.page.waitForTimeout(1500);
	const outs = await H.page.evaluate((hash) => {
		let t;
		window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
		return t.filter((x) => x.dir === 'out' && x.hash === hash).length;
	}, fixture.big);
	h.check(outs <= 1, `40 requests for one file make one send (${outs})`);
	await H.page.evaluate((hash) => {
		let p;
		window.__tp.test.v1.peers.subscribe((x) => (p = x))();
		return window.__tp.test.v1.assetShare.stopSendingTo(Object.keys(p.connections)[0], hash);
	}, fixture.big).catch(() => {});

	// ---- a hostile listing or announcement costs the receiver nothing -----------------------------
	const alive = async (label) => h.check((await G.page.evaluate(() => 1 + 1).catch(() => 0)) === 2, label);
	await raw(H, G.id, {
		type: 'volidx',
		rev: 99,
		scope: 'library',
		host: 'H',
		role: 'editor',
		folders: [{ id: 'a', parentId: 'a', name: 'a' }, { id: 'a', parentId: null, name: 'a' }, { id: 'b', parentId: 'c', name: 'b' }, { id: 'c', parentId: 'b', name: 'c' }],
		items: []
	});
	await h.eventually(() => rows(G), (r) => r[0].folders === 3, 'a folder list is one row per id', 15000);
	await G.page.evaluate(() => window.__tp.test.v1.explorerClose.set(false));
	await G.page.waitForTimeout(800);
	await alive('a looped folder list does not hang the Explorer');
	await raw(H, G.id, { type: 'assetstart', hash: 'x', size: 1, chunks: 4294967295 });
	await G.page.waitForTimeout(500);
	await alive('an impossible announcement is ignored');

	// ---- narrowing stops a send already running ----------------------------------------------------
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setShareScope('project'));
	await H.page.waitForTimeout(1000);
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setShareScope('library'));
	await h.eventually(() => rows(G), (r) => r[0].hashes.length >= 3, 'the listing comes back', 90000);
	h.check(await holdBuffer(H, G.id, true), 'premise: the guest reads slowly');
	const running = pull(G, 'big2.bin');
	await h.eventually(
		() => H.page.evaluate(() => {
			let t;
			window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
			return t.some((x) => x.dir === 'out' && x.state === 'active');
		}),
		(a) => a === true,
		'premise: a send is running',
		30000
	);
	const t0 = Date.now();
	await H.page.evaluate(() => window.__tp.test.v1.sessionVolumes.setShareScope('none'));
	const ended = await Promise.race([running, new Promise((r) => setTimeout(() => r('timeout'), 90000))]);
	const took = Date.now() - t0;
	h.check(ended === null, `narrowing to None ends the running send (${ended})`);
	// at once: not after the slow reader's buffer would have drained (the send's wait is up to 60 s)
	h.check(took < 10000, `...at once (${took} ms)`);
	await holdBuffer(H, G.id, false);
	// the guest is told why, and the file is not called gone (a wider scope later may send it)
	const gotRow = await lastRow(G, 'in');
	h.check(gotRow?.state === 'failed' && gotRow?.error === 'Stopped by the host', `the guest reads "Stopped by the host" (${JSON.stringify(gotRow)})`);
	const hostRow = await lastRow(H, 'out', G.id, 'big2.bin');
	h.check(hostRow?.state === 'failed', `the host send row ends too (${JSON.stringify(hostRow)})`);

	// a host whose roles plugin is expected but has not arrived treats a guest as view-only
	const role = () => p_role(G);
	await H.page.evaluate(() => {
		localStorage.setItem('cloudPluginUrl', 'https://localhost/none.js');
		window.__tp.test.v1.cloudHooks.rolesInfo.set(null);
	});
	await h.eventually(role, (r) => r === 'viewer', 'with the plugin expected and absent, the host reads a guest as a viewer', 10000);
	await H.page.evaluate(() => {
		localStorage.removeItem('cloudPluginUrl');
		window.__tp.test.v1.cloudHooks.rolesInfo.set(null);
	});
	await h.eventually(role, (r) => r === 'editor', '…with no plugin expected, as an editor again', 10000);

	// ---- one guest loses access: only that guest's send stops ----------------------------------------
	// Current scene's files go to a guest standing in the host's scene. G2 joins; both guests stand in
	// the host's scene, both pull the same big file, then G walks to another scene mid-send.
	const G2 = await h.setupPage(browser, 'G2');
	await G2.page.waitForFunction(() => !!window.__tp?.test.v1?.sessionVolumes, null, { timeout: 60000 });
	await h.connect(G2, H);
	await H.page.evaluate((hash) => {
		const s = window.__tp.test.v1;
		// the open scene references the file (as a sound device's sample would)
		s.sceneAssets.registerSceneAssetSource(() => [{ hash, name: 'big3.bin', kind: 'audio' }]);
		s.sceneAssets.refreshSceneAssets();
		s.sessionVolumes.setShareScope('scene');
	}, fixture.big3);
	const hostScene = await H.page.evaluate(() => {
		let c;
		window.__tp.test.v1.levels.currentLevel.subscribe((v) => (c = v))();
		return c?.name ?? '';
	});
	h.check(!!hostScene, `premise: the host stands in a named scene (${hostScene})`);
	const t = Date.now();
	for (const p of [G, G2]) await raw(p, H.id, { type: 'atscene', peerId: p.id, scene: hostScene, hash: '', at: t + 1e12 });
	for (const p of [G, G2]) await h.eventually(() => listedNames(p), (n) => n.includes('big3.bin'), 'premise: a guest in the host\'s scene lists its file', 60000);
	// both read slowly, so both sends are mid-file when G walks away
	h.check((await holdBuffer(H, G.id, true)) && (await holdBuffer(H, G2.id, true)), 'premise: both guests read slowly');
	const lose = pull(G, 'big3.bin');
	const keep = pull(G2, 'big3.bin');
	await h.eventually(() => runningOut(H), (a) => a.includes(G.id) && a.includes(G2.id), 'premise: sends to both guests are running', 30000);
	const t1 = Date.now();
	await raw(G, H.id, { type: 'atscene', peerId: G.id, scene: 'Somewhere else', hash: '', at: t + 2e12 });
	const lostAt = lose.then((v) => [v, Date.now() - t1]);
	// the guest who stays: its link drains again and its send goes on
	await H.page.waitForTimeout(1500);
	await holdBuffer(H, G2.id, false);
	const [[lost, lostMs], kept] = await Promise.all(
		[lostAt, keep].map((pr) => Promise.race([pr, new Promise((r) => setTimeout(() => r(['timeout', -1]), 120000))]))
	);
	h.check(lost === null, `the guest who left the scene loses its running send (${lost})`);
	h.check(lostMs >= 0 && lostMs < 10000, `...at once, while it still reads slowly (${lostMs} ms)`);
	const lostRow = await lastRow(G, 'in');
	h.check(lostRow?.error === 'Stopped by the host', `that guest reads "Stopped by the host" (${JSON.stringify(lostRow)})`);
	h.check(kept === 24 * 1024 * 1024, `the guest who still has access gets the whole file (${kept})`);
	const keptRow = await lastRow(H, 'out', G2.id, 'big3.bin');
	h.check(keptRow?.state === 'done', `the host send to that guest finished (${JSON.stringify(keptRow)})`);
	await holdBuffer(H, G.id, false);

	// ---- a pushed scene file goes only to guests in the host's scene, and stops when one leaves ---------
	// G stands elsewhere since the section above; G2 is in the host's scene and reads slowly.
	const push = (hash) => H.page.evaluate((hash) => window.__tp.test.v1.assetShare.sendAsset(hash), hash);
	const inRows = (p, name) =>
		p.page.evaluate((name) => {
			let t;
			window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
			return t.filter((x) => x.dir === 'in' && x.name === name).map((x) => ({ state: x.state, error: x.error ?? null }));
		}, name);
	// a push also lists the file as shared, which a guest would download by itself: only pushes here
	for (const p of [G, G2]) await p.page.evaluate(() => window.__tp.test.v1.sharedLibrary.autoDownload.set(false));
	// G already has a big.bin row from the repeats section: count only what comes from here on
	const gBefore = (await inRows(G, 'big.bin')).length;
	h.check(await holdBuffer(H, G2.id, true), 'premise: G2 reads slowly');
	const pushing = push(fixture.big);
	await h.eventually(() => runningOut(H), (a) => a.includes(G2.id), 'premise: a push to G2 is running', 30000);
	const t2 = Date.now();
	await raw(G2, H.id, { type: 'atscene', peerId: G2.id, scene: 'Somewhere else', hash: '', at: t + 3e12 });
	await h.eventually(() => lastRow(H, 'out', G2.id, 'big.bin'), (r) => r?.state === 'failed', 'the push to the guest who left the scene stops', 15000);
	const pushStopMs = Date.now() - t2;
	h.check(pushStopMs < 10000, `...at once, while it still reads slowly (${pushStopMs} ms)`);
	await h.eventually(() => inRows(G2, 'big.bin'), (r) => r.at(-1)?.error === 'Stopped by the sender', 'that guest drops the partial push and reads "Stopped by the sender"', 15000);
	await holdBuffer(H, G2.id, false);
	await Promise.race([pushing, new Promise((r) => setTimeout(r, 30000))]);
	h.check((await inRows(G, 'big.bin')).length === gBefore, 'a guest standing elsewhere gets no push at all');
	// back in the host's scene, a push arrives whole
	await raw(G2, H.id, { type: 'atscene', peerId: G2.id, scene: hostScene, hash: '', at: t + 4e12 });
	await H.page.waitForTimeout(1000);
	await push(fixture.big);
	await h.eventually(() => inRows(G2, 'big.bin'), (r) => r.at(-1)?.state === 'done', 'a guest in the host\'s scene gets the whole pushed file', 60000);
	h.check((await inRows(G, 'big.bin')).length === gBefore, '...and the guest elsewhere still nothing');

	const errs = [...(await h.pageErrors(H)), ...(await h.pageErrors(G)), ...(await h.pageErrors(G2))];
	h.check(errs.length === 0, `no page errors (${JSON.stringify(errs)})`);
	await h.finish(browser);
});
