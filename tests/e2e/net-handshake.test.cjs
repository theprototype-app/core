// B5: a joiner pulls the scene ONCE, not once per peer.
//
// The handshake's full-state requests (getobjects/getnodes/getannotations/
// getjoints/getnodedefs) used to ride EVERY conn open: the `hosts` mesh-fill
// dials defaulted to getobjects=true, so the Nth joiner downloaded N-1 copies
// of the same scene (the stress harness measured exactly 3x at N=4), and the
// adopted-inbound handshake asked the NEWCOMER for its objects right back —
// which could even pop a bogus share-or-stash prompt. Full state now flows only
// along join/approve relationships: joiner <-> host, each direction once.
// getmodulestate stays on every handshake — it's the one PER-PEER payload in
// the family (each peer answers with its own module/campreview state).
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const C = await h.setupPage(browser, 'C');

	// count get* requests arriving at each peer, by sender — hooked from the
	// start so the join dance is fully covered
	for (const p of [A, B, C]) {
		await p.page.evaluate(() => {
			const w = window;
			let pc;
			w.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			w.__rx = {};
			// 80a-int: counted where peerjs emits, not by attaching a listener to each conn as it shows
			// up — a 150 ms poll for new conns missed the handshake's first get* (they leave on open)
			let proto = Object.getPrototypeOf(pc.peer);
			while (proto && !Object.prototype.hasOwnProperty.call(proto, 'emit')) proto = Object.getPrototypeOf(proto);
			const emit = proto.emit;
			proto.emit = function (ev, d, ...rest) {
				if (ev === 'data' && this && this.type === 'data' && d && String(d.type ?? '').startsWith('get')) {
					const from = d.sender ?? this.peer;
					(w.__rx[from] = w.__rx[from] || []).push(d.type);
				}
				return emit.call(this, ev, d, ...rest);
			};
		});
	}

	const countOn = (p) =>
		p.page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return g?.children?.length ?? 0;
		});

	// host A owns a scene — polled, not a fixed second (54 X11): the count C must reach is A's
	const before = await countOn(A);
	await A.page.evaluate(() => {
		for (let i = 0; i < 5; i++) window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
	});
	await h.eventually(() => countOn(A), (c) => c >= before + 5, 'premise: A holds its five boxes', 20000);

	await h.connect(B, A);
	await h.connect(C, A); // C meshes with B via the hosts flow

	// 54 X11: C's copy arrives in a stream of messages, which on a loaded box (three pages on software
	// GL) took longer than the old fixed 15 s — red 2 of 3 with C part-way (last 1 / 3 / 4) while every
	// request count below was right. Measured from the real event (A has C's getobjects), compared with
	// A's count as it is NOW on every poll, bounded generously; a red prints how far C got and when.
	const asked = await A.page
		.waitForFunction((id) => (window.__rx?.[id] || []).includes('getobjects'), C.id, { timeout: 60000 })
		.then(() => true)
		.catch(() => false);
	h.check(asked, 'premise: C asked A for the scene');
	const t0 = Date.now();
	/** @type {string[]} */
	const trail = [];
	let match = false;
	while (Date.now() - t0 < 90000) {
		const [a, c] = [await countOn(A), await countOn(C)];
		if (trail[trail.length - 1]?.split(' ')[1] !== `${c}/${a}`) trail.push(`${Math.round((Date.now() - t0) / 1000)}s ${c}/${a}`);
		if (c === a) {
			match = true;
			break;
		}
		await new Promise((r) => setTimeout(r, 400));
	}
	h.check(match, `C received the scene (count matches A; C/A over time: ${trail.join(', ')})`);
	await h.eventually(
		() =>
			C.page.evaluate(() => {
				let pc;
				window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
				return pc.openedPeers.size;
			}),
		(n) => n === 2,
		'C holds open conns to both A and B',
		60000
	);

	// 107b-int-2 (card net-handshake-fixed-wait): C can hold both conns while the mesh edge's getmodulestate
	// is still in flight (deployed builds: red 2 of 4 on the 1.87.0 preview). Wait for it on B before the snapshot;
	// the check below still fails if it never comes.
	await B.page
		.waitForFunction((id) => (window.__rx?.[id] || []).includes('getmodulestate'), C.id, { timeout: 30000 })
		.catch(() => {});
	const rx = {};
	for (const p of [A, B, C]) rx[p.id] = await p.page.evaluate(() => window.__rx);

	const objReqs = (at, from) => (rx[at.id][from.id] || []).filter((t) => t === 'getobjects').length;
	// full state flows along the join/approve edges, once per direction
	h.check(objReqs(A, B) === 1, 'B asked A for objects exactly once (got ' + objReqs(A, B) + ')');
	h.check(objReqs(B, A) === 1, 'A asked B for objects exactly once — the merge direction (got ' + objReqs(B, A) + ')');
	h.check(objReqs(A, C) === 1, 'C asked A for objects exactly once (got ' + objReqs(A, C) + ')');
	// ...and NOT along the mesh-fill edge
	h.check(objReqs(B, C) === 0, 'C did not re-request the scene from B (got ' + objReqs(B, C) + ')');
	h.check(objReqs(C, B) === 0, 'B did not request the scene from joiner C (got ' + objReqs(C, B) + ')');

	// the per-peer request still rides every handshake, including the mesh edge
	const modReqs = (at, from) => (rx[at.id][from.id] || []).filter((t) => t === 'getmodulestate').length;
	h.check(modReqs(B, C) >= 1, 'the mesh edge still exchanges getmodulestate (per-peer payload)');

	// and nobody got the share-or-stash prompt out of the mesh fill
	const bInfo = await B.page.evaluate(() => {
		let t;
		window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
		return (t || []).map((x) => (x && x.id) || '');
	});
	h.check(!bInfo.includes('share-or-stash'), 'no bogus share-or-stash prompt on an existing peer');

	await h.finish(browser);
});
