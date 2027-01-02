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

	// ---- "Files added to a scene:" Whole session (default) vs Only people in that scene -------------------
	// G stands elsewhere, G2 in the host's scene. A pushed scene file is asked for BY HASH from each.
	/** open Settings > Connection on a page; returns the row's state, or null when it is not there */
	const filesRow = async (p) => {
		await p.page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.settingsOpen.set(false);
			s.settingsSection.set('connection');
			s.settingsOpen.set(true);
		});
		await p.page.waitForSelector('#scene-files', { timeout: 15000 }).catch(() => {});
		return p.page.evaluate(() => {
			const row = document.querySelector('#row-scene-files');
			const seg = document.querySelector('#scene-files');
			if (!row || !seg) return null;
			const opts = [...seg.querySelectorAll('[role=radio]')];
			const box = seg.getBoundingClientRect();
			return {
				label: (row.textContent ?? '').includes('Files added to a scene:'),
				options: opts.map((b) => b.textContent?.trim()),
				checked: opts.find((b) => b.getAttribute('aria-checked') === 'true')?.getAttribute('data-value') ?? null,
				disabled: seg.getAttribute('aria-disabled') === 'true',
				inView: box.width > 0 && box.right <= window.innerWidth + 1
			};
		});
	};
	const closeSettings = (p) => p.page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const manifestHas = (p, hash) =>
		p.page.evaluate((hash) => {
			let m;
			window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))();
			return (m.items ?? []).some((r) => r.hash === hash);
		}, hash);
	const hostLog = async () => (await debug(H)).log;
	/** a peer asks the host for a file by hash; resolves 'answered' (the host's send to it ends done) or 'refused' */
	const outDone = (p, name) =>
		H.page.evaluate(
			({ peer, name }) => {
				let t;
				window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
				return t.filter((x) => x.dir === 'out' && x.peer === peer && x.name === name && x.state === 'done').length;
			},
			{ peer: p.id, name }
		);
	const askByHash = async (p, hash, name) => {
		const refusals = async () => (await hostLog()).filter((l) => l.startsWith('refused getasset ' + hash.slice(0, 12) + ' from ' + p.id)).length;
		const before = await refusals();
		const doneBefore = await outDone(p, name);
		await raw(p, H.id, { type: 'getasset', hash });
		const until = Date.now() + 30000;
		while (Date.now() < until) {
			if ((await refusals()) > before) return 'refused';
			if ((await outDone(p, name)) > doneBefore) return 'answered';
			await H.page.waitForTimeout(250);
		}
		return 'no answer';
	};
	const sceneFile = (name, seed) =>
		H.page.evaluate(
			async ({ name, seed }) => {
				const b = crypto.getRandomValues(new Uint8Array(48 * 1024));
				b[0] = seed;
				const it = await window.__tp.test.v1.explorer.addItemFromBytes(b.buffer, name, null, { imported: true });
				return it.hash;
			},
			{ name, seed }
		);
	const sceneA = await sceneFile('scene-a.bin', 11);
	const sceneB = await sceneFile('scene-b.bin', 12);
	const byHand = await sceneFile('by-hand.bin', 13);
	// the open scene uses both pushed files (a texture, a sound): that is why they are pushed
	await H.page.evaluate(({ a, b }) => {
		const s = window.__tp.test.v1;
		s.sceneAssets.registerSceneAssetSource(() => [
			{ hash: a, name: 'scene-a.bin', kind: 'audio' },
			{ hash: b, name: 'scene-b.bin', kind: 'audio' }
		]);
		s.sceneAssets.refreshSceneAssets();
	}, { a: sceneA, b: sceneB });

	// the row, desktop: the host's is live, the default is Whole session; a guest sees it greyed
	const hRow = await filesRow(H);
	h.check(!!hRow && hRow.label && JSON.stringify(hRow.options) === '["Whole session","Only people in that scene"]', `the host's Settings show "Files added to a scene:" Whole session / Only people in that scene (${JSON.stringify(hRow)})`);
	h.check(hRow?.checked === 'session' && !hRow.disabled, `...Whole session by default, the host may change it (${JSON.stringify(hRow)})`);
	const gRow = await filesRow(G2);
	h.check(gRow?.checked === 'session' && gRow.disabled, `a guest reads the host's value and cannot change it (${JSON.stringify(gRow)})`);
	await closeSettings(G2);

	// Whole session: a pushed file is listed, and a guest in another scene gets it by hash
	await push(sceneA);
	await h.eventually(() => manifestHas(G, sceneA), (v) => v === true, 'Whole session: a pushed scene file is listed for the whole session (G elsewhere sees its row)', 20000);
	const askA1 = await askByHash(G, sceneA, 'scene-a.bin');
	h.check(askA1 === 'answered', `Whole session: a guest in another scene asking by hash is answered (${askA1})`);

	// a send already running to a guest in another scene stops at the switch (Whole session answered it)
	const sceneBig = await H.page.evaluate(async () => {
		const b = crypto.getRandomValues(new Uint8Array(64 * 1024));
		const big = new Uint8Array(24 * 1024 * 1024);
		for (let o = 0; o < big.length; o += b.length) big.set(b, o);
		big[0] = 21;
		const it = await window.__tp.test.v1.explorer.addItemFromBytes(big.buffer, 'scene-big.bin', null, { imported: true });
		return it.hash;
	});
	await push(sceneBig);
	await h.eventually(() => inRows(G2, 'scene-big.bin'), (r) => r.at(-1)?.state === 'done', 'premise: the big scene file reached the guest in the scene', 90000);
	h.check(await manifestHas(G, sceneBig), 'premise: Whole session lists the big pushed file for the whole session');
	h.check(await holdBuffer(H, G.id, true), 'premise: the guest elsewhere reads slowly');
	await raw(G, H.id, { type: 'getasset', hash: sceneBig });
	await h.eventually(
		() => H.page.evaluate((peer) => {
			let t;
			window.__tp.test.v1.transferLedger.transfers.subscribe((v) => (t = v))();
			return t.some((x) => x.dir === 'out' && x.peer === peer && x.name === 'scene-big.bin' && x.state === 'active');
		}, G.id),
		(a) => a === true,
		'premise: a send of the pushed file to the guest elsewhere is running',
		30000
	);

	// the host switches in its own Settings; the guests follow
	const tSwitch = Date.now();
	await H.page.click('#scene-files-scene');
	await h.eventually(() => lastRow(H, 'out', G.id, 'scene-big.bin'), (r) => r?.state === 'failed', 'the switch stops the running send to the guest elsewhere', 15000);
	const switchStopMs = Date.now() - tSwitch;
	h.check(switchStopMs < 10000, `...at once, while it still reads slowly (${switchStopMs} ms)`);
	await h.eventually(() => inRows(G, 'scene-big.bin'), (r) => r.at(-1)?.error === 'Stopped by the sender', 'that guest drops the partial file and reads "Stopped by the sender"', 15000);
	await holdBuffer(H, G.id, false);
	await h.eventually(() => filesRow(G2), (r) => r?.checked === 'scene', 'the guest follows the host: Only people in that scene', 15000);
	await closeSettings(G2);
	h.check((await filesRow(H))?.checked === 'scene', 'the host row reads Only people in that scene');
	await closeSettings(H);
	// the row the earlier push added is taken back
	await h.eventually(() => manifestHas(G, sceneA), (v) => v === false, 'switching takes back the library row a scene push added', 20000);
	const askA2 = await askByHash(G, sceneA, 'scene-a.bin');
	h.check(askA2 === 'refused', `Only people in that scene: the same ask from another scene is refused (${askA2})`);

	// a new push: no row at all, refused elsewhere, answered in the scene. The guest in the scene has
	// "Files you add: always share" on: a file it gets BY PUSH is not its to list (its sweep runs on arrival)
	await G2.page.evaluate(() => window.__tp.test.v1.sharedLibrary.shareNewFiles.set('always'));
	await push(sceneB);
	await h.eventually(() => inRows(G2, 'scene-b.bin'), (r) => r.at(-1)?.state === 'done', 'the push still reaches the guest in the scene', 30000);
	h.check(!(await manifestHas(H, sceneB)) && !(await manifestHas(G, sceneB)), 'a push adds no library row (nobody elsewhere learns its hash)');
	const askB1 = await askByHash(G, sceneB, 'scene-b.bin');
	h.check(askB1 === 'refused', `a guest in another scene asking for it by hash is refused (${askB1})`);
	const askB2 = await askByHash(G2, sceneB, 'scene-b.bin');
	h.check(askB2 === 'answered', `a guest in the scene asking by hash is answered (${askB2})`);
	h.check((await inRows(G, 'scene-b.bin')).every((r) => r.state !== 'done'), '...and the guest elsewhere holds none of it');

	await G2.page.waitForTimeout(1500);
	const g2Rec = await G2.page.evaluate((hash) => {
		let items;
		window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (items = v))();
		const r = items.find((i) => i.hash === hash);
		return r ? { share: r.share ?? null, from: !!r.sharedBy } : null;
	}, sceneB);
	h.check(g2Rec?.from === true && g2Rec.share === null, `a guest's "always share" leaves a file it got by push undecided (${JSON.stringify(g2Rec)})`);
	h.check(!(await manifestHas(H, sceneB)) && !(await manifestHas(G, sceneB)), '...so no library row names it to the session');
	await G2.page.evaluate(() => window.__tp.test.v1.sharedLibrary.shareNewFiles.set('never'));

	// "Files you add: Ask" (the default): the strip asks about the guest's OWN new file, never about one it got
	// by push, whose Share would list it session-wide (and whose "remember" would turn on always share)
	const sceneC = await sceneFile('scene-c.bin', 14);
	await H.page.evaluate(({ a, b, c }) => {
		const s = window.__tp.test.v1;
		s.sceneAssets.registerSceneAssetSource(() => [
			{ hash: a, name: 'scene-a.bin', kind: 'audio' },
			{ hash: b, name: 'scene-b.bin', kind: 'audio' },
			{ hash: c, name: 'scene-c.bin', kind: 'audio' }
		]);
		s.sceneAssets.refreshSceneAssets();
	}, { a: sceneA, b: sceneB, c: sceneC });
	await G2.page.evaluate(() => window.__tp.test.v1.sharedLibrary.shareNewFiles.set('ask'));
	await push(sceneC);
	await h.eventually(() => inRows(G2, 'scene-c.bin'), (r) => r.at(-1)?.state === 'done', 'premise: the push reaches the guest in the scene', 30000);
	const ownC = await G2.page.evaluate(async () => {
		const b = crypto.getRandomValues(new Uint8Array(4096));
		return (await window.__tp.test.v1.explorer.addItemFromBytes(b.buffer, 'guest-own.bin', null, { imported: true })).hash;
	});
	const askRead = () =>
		G2.page.evaluate(() => {
			let v;
			window.__tp.test.v1.sharedLibrary.pendingShareAsk.subscribe((x) => (v = x))();
			return (v?.items ?? []).map((r) => r.hash);
		});
	await h.eventually(askRead, (r) => r.includes(ownC), 'premise: the strip asks about the guest\'s own new file', 15000);
	const asked = await askRead();
	h.check(!asked.includes(sceneC), `the "Files you add" strip does not ask about a file the guest got by push (${asked.length} asked)`);
	await G2.page.evaluate(() => window.__tp.test.v1.sharedLibrary.resolveShareAsk('share'));
	await G2.page.waitForTimeout(1500);
	h.check(!(await manifestHas(H, sceneC)) && !(await manifestHas(G, sceneC)), '...so answering Share lists no row naming it to the session');
	await G2.page.evaluate(() => window.__tp.test.v1.sharedLibrary.shareNewFiles.set('never'));

	// a GUEST's "Files added to a scene:" over the wire is ignored by the host and by the other guest
	for (const to of [H.id, G.id]) await raw(G2, to, { type: 'scenefiles', scope: 'session', at: Date.now() + 1000 });
	await H.page.waitForTimeout(1500);
	const scopeOf = async (p) => {
		const r = await filesRow(p);
		await closeSettings(p);
		return r?.checked ?? null;
	};
	const [hScope, gScope] = [await scopeOf(H), await scopeOf(G)];
	h.check(hScope === 'scene' && gScope === 'scene', `a guest's scenefiles message changes nothing (host ${hScope}, guest ${gScope})`);

	// a file shared by hand stays session-wide
	await H.page.evaluate(async (hash) => {
		const s = window.__tp.test.v1;
		let items;
		s.explorer.explorerItems.subscribe((v) => (items = v))();
		s.sharedLibrary.shareItem(items.find((i) => i.hash === hash).id);
	}, byHand);
	const askH = await askByHash(G, byHand, 'by-hand.bin');
	h.check(askH === 'answered', `a file shared by hand is answered to a guest in another scene either way (${askH})`);

	// phone: the same row, in view, on the guest's narrow screen
	await G2.page.setViewportSize({ width: 390, height: 844 });
	await G2.page.waitForTimeout(800);
	const phone = await filesRow(G2);
	h.check(!!phone?.label && phone.checked === 'scene' && phone.inView && phone.options.length === 2, `phone: the row shows both choices in view (${JSON.stringify(phone)})`);
	await closeSettings(G2);

	// back to Whole session: the default behaviour again for the next push
	await H.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.settingsOpen.set(false);
		s.settingsSection.set('connection');
		s.settingsOpen.set(true);
	});
	await H.page.waitForSelector('#scene-files-session', { timeout: 15000 });
	await H.page.click('#scene-files-session');
	await h.eventually(() => filesRow(G2), (r) => r?.checked === 'session', 'back to Whole session: the guest follows', 15000);
	await closeSettings(G2);
	await closeSettings(H);

	const errs = [...(await h.pageErrors(H)), ...(await h.pageErrors(G)), ...(await h.pageErrors(G2))];
	h.check(errs.length === 0, `no page errors (${JSON.stringify(errs)})`);
	await h.finish(browser);
});
