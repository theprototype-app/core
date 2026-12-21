// B5 regression: one peer dropping must not release the locks of the peers that
// stayed.
//
// checkLocks() runs on every connection close and decided liveness from peerjs's
// RAW connection map — `peer.peer.connections[id]`, an ARRAY — with
// `length <= 1` meaning "gone". A perfectly healthy peer holds exactly ONE
// DataConnection, so that test matched every live peer: any disconnect anywhere
// released every remote lock in the session. Seen in the wild in the N=5 stress
// run, where a joiner's connect churn made a survivor log
// "Peer <host> is not connected anymore. Releasing..." about the still-connected
// host, three times in a row.
//
// `connections[id].open` (what PeerConnection maintains, and what
// lockControl.startLockSweep already used) is the real signal.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const C = await h.setupPage(browser, 'C');

	await h.connect(B, A);
	await h.connect(C, A);

	const store = (p, name) =>
		p.page.evaluate((n) => new Promise((r) => window.__tp.test.v1[n].subscribe((v) => r(v))()), name);
	const locksOn = (p) => store(p, 'lockedObjects');
	const rosterOn = (p) => store(p, 'userdata');

	// B creates a box: creating selects it, so B holds the lock and A sees it.
	// (A creating it would leave the lock with A, and B's select would then take
	// the read-only locked-view branch and broadcast nothing.)
	const uuid = await B.page.evaluate(() => {
		const w = window;
		w.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		let g;
		w.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return g.children[g.children.length - 1].uuid;
	});

	await h.eventually(
		() => locksOn(A),
		(l) => l.some((x) => x[0] === B.id && x[1] === uuid),
		"A sees B's lock on the box"
	);

	// A healthy peer's raw conn array is length 1 — exactly what the old test
	// called "not connected anymore".
	const shape = await A.page.evaluate((bid) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((p) => (pc = p))();
		return { raw: pc.peer.connections[bid]?.length ?? 0, open: !!pc.connections[bid]?.open };
	}, B.id);
	console.log('  A -> B: raw conn entries ' + shape.raw + ', outgoing open ' + shape.open);
	h.check(shape.open, 'A holds an OPEN outgoing connection to B');
	h.check(shape.raw <= 1, 'a live peer really does have <= 1 raw conn entry (the old liveness test)');

	// C drops FOR REAL: its tab crashes, so nothing is announced (an announced leave
	// would be the graceful path), then A's conn is closed deterministically (a
	// hard remote destroy waits on an unbounded ICE timeout headless). A's
	// reconnect window redials a dead registration and exhausts before teardown.
	// C's TAB DIES (renderer crash: no pagehide goodbye, nothing left to rebuild). It used to be
	// `pc.peer.destroy()`, but since 27-F (2a63b9f0) a closed Peer is rebuilt on the SAME id: C was
	// back on A's link ~6 s later and A rightly kept it in the roster (measured on the Mac, v1.88.1).
	const cdp = await C.page.context().newCDPSession(C.page);
	void cdp.send('Page.crash').catch(() => {}); // never answers: the page dies under it
	await A.page.waitForTimeout(1000);
	await A.page.evaluate((cid) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((p) => (pc = p))();
		pc?.connections?.[cid]?.close();
	}, C.id);

	await h.eventually(
		() => rosterOn(A),
		(u) => !u.some((x) => x[0] === C.id),
		'A drops C from the roster',
		25000
	);
	await A.page.waitForTimeout(1500); // let the 500ms reaper inside checkLocks run too

	const locks = await locksOn(A);
	h.check(
		locks.some((x) => x[0] === B.id && x[1] === uuid),
		"B's lock SURVIVES an unrelated peer dropping"
	);
	h.check(
		!locks.some((x) => x[0] === C.id),
		"the dropped peer's own locks are released"
	);
	const roster = await rosterOn(A);
	h.check(roster.some((x) => x[0] === B.id), "B stays in A's roster after C drops");
	const stillOpen = await A.page.evaluate((bid) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((p) => (pc = p))();
		return !!pc.connections[bid]?.open && pc.openedPeers.has(bid);
	}, B.id);
	h.check(stillOpen, 'A -> B connection is untouched by the drop');

	// and B, who witnessed its own conn to C close, keeps A
	await h.eventually(
		() => rosterOn(B),
		(u) => u.some((x) => x[0] === A.id),
		'B still sees A after C drops'
	);

	// ---- SR2 (2.0.2): the grab indicator, host-independent (throw-peer's carry needs a local GPU slot)
	console.log('\n=== SR2. the grab indicator follows a peer\'s held stream ===');
	const grabAvatars = (p) =>
		p.page.evaluate(() => {
			let scene;
			window.__tp.test.v1.globalScene.subscribe((s) => (scene = s))();
			const g = scene?.getObjectByName('grab-indicators');
			return { group: !!g, avatars: (g?.children ?? []).filter((c) => c.name === 'grab-avatar').map((c) => c.userData.grabAvatar) };
		});
	/** B streams `move` of the box for `ms` at 20 Hz, `held` as asked (what a carry sends) */
	const stream = (held, ms) =>
		B.page.evaluate(
			({ u, held, ms }) =>
				new Promise((resolve) => {
					let pc;
					window.__tp.test.v1.peers.subscribe((p) => (pc = p))();
					let x = 0;
					const t = setInterval(() => {
						x += 0.02;
						pc.send({ type: 'move', uuid: u, pos: [x, 0.5, 0], rot: [0, 0, 0], scale: [1, 1, 1], ...(held ? { held: true } : {}) }, { fast: true });
					}, 50);
					setTimeout(() => (clearInterval(t), resolve(true)), ms);
				}),
			{ u: uuid, held, ms }
		);
	// B still holds the lock: A's lock box already shows B there, so no second avatar
	const whileLocked = stream(true, 1500);
	await A.page.waitForTimeout(700);
	const lockedView = await grabAvatars(A);
	h.check(lockedView.group && lockedView.avatars.length === 0, `SR2.1 no grab avatar where A's lock box already shows B (${JSON.stringify(lockedView)})`);
	await whileLocked;
	await B.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await h.eventually(() => locksOn(A), (l) => !l.some((x) => x[1] === uuid), "SR2.2 (premise) B let go of the box's lock");
	const carrying = stream(true, 1500);
	let shown; // h.eventually returns no value: keep the read that passed (the held stream can end before a second read)
	await h.eventually(() => grabAvatars(A), (v) => v.avatars.length === 1 && (shown = v), 'SR2.3 A shows ONE grab avatar while B streams the box held');
	h.check(shown?.avatars[0] === B.id, `SR2.4 ...and it is B's (${JSON.stringify(shown?.avatars)})`);
	h.check((await grabAvatars(B)).avatars.length === 0, 'SR2.5 B draws none over its own carry');
	await carrying;
	await stream(false, 200); // the release pose: not held
	await h.eventually(() => grabAvatars(A), (v) => v.avatars.length === 0, "SR2.6 B's un-held pose ends the indicator on A");
	await stream(true, 500);
	await h.eventually(() => grabAvatars(A), (v) => v.avatars.length === 1, 'SR2.7 (premise) shown again for a new held stream');
	const t0 = Date.now();
	await h.eventually(() => grabAvatars(A), (v) => v.avatars.length === 0, 'SR2.8 a held stream that just stops ends the indicator by itself');
	h.check(Date.now() - t0 < 3000, `SR2.9 ...within the hold timeout plus a frame or two (${Date.now() - t0} ms)`);

	await h.finish(browser);
});
