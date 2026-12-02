// 92-correct row 1 — an autostart HUD Timer counts from Play (or the round), not while editing;
// a pause stops it; a late joiner reads the host's time.
//
// Red on v1.74.0: the timer counted from when the page first saw the node, so 6 s in the editor
// already read 114 of 120 (2.0-eval2 Q3; the round-timer eval task scored 0/10 on it).
//
// Run: APP_URL=https://localhost:5927/ npm run e2e -- hud-timer-play
const h = require('./helpers.cjs');

const HUD = () => {
	const s = /** @type {any} */ (window).__tp.test.v1;
	s.hudDocs.setHudDocFor('scene', {
		screens: [{ id: 'main', name: 'Main', elements: [{ id: 'clock', kind: 'timer', label: '', anchor: 'top-center', x: 0, y: 20, w: 120, h: 26 }] }],
		active: 'main'
	});
	s.flowNodes.set([
		{ id: 'timer', type: 'hudtimer', position: { x: 0, y: 0 }, data: { type: 'hudtimer', element: 'clock', duration: 120, format: '{v}', decimals: 1, autostart: true } }
	]);
	s.flowEdges.set([]);
};

/** the timer's number from the runtime store (the layer renders it; the store is what every peer derives) */
const clock = (/** @type {any} */ p) =>
	p.page.evaluate(() => {
		/** @type {any} */
		let v;
		/** @type {any} */ (window).__tp.test.v1.hudDocs.hudRuntime.subscribe((/** @type {any} */ x) => (v = x))();
		const n = Number(String(v?.clock?.text ?? '').replace(/[^0-9.]/g, ''));
		return Number.isFinite(n) && v?.clock ? n : null;
	});
/** the timer's number AND the page's own clock at that read (sweep-2: a loaded slot reads seconds late, so every
 * timing claim is measured against the page's elapsed time, never the test's sleep) @returns {Promise<{v: number|null, t: number}>} */
const read = (/** @type {any} */ p) =>
	p.page.evaluate(() => {
		/** @type {any} */
		let v;
		/** @type {any} */ (window).__tp.test.v1.hudDocs.hudRuntime.subscribe((/** @type {any} */ x) => (v = x))();
		const n = Number(String(v?.clock?.text ?? '').replace(/[^0-9.]/g, ''));
		return { v: Number.isFinite(n) && v?.clock ? n : null, t: Date.now() };
	});
/** the slack a reading may lag the page clock by: the store is written at ~10 Hz and the text is whole seconds */
const SLACK = 1.5;
const E = (/** @type {any} */ p, /** @type {Function} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const playing = (/** @type {any} */ p) =>
	E(p, () => {
		/** @type {any} */
		let v;
		/** @type {any} */ (window).__tp.test.v1.isLocked.subscribe((/** @type {any} */ x) => (v = x))();
		return v === true;
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.hudDocs), { timeout: 30000 });
	await E(A, HUD);

	// ---- 1. the editor: the timer waits, however long the scene sits there ----------------------
	await h.eventually(() => clock(A), (v) => v !== null, 'the timer element has a value', 10000);
	const ed0 = await clock(A);
	await sleep(6000);
	const ed1 = await clock(A);
	h.check(ed0 === 120 && ed1 === 120, `in the editor the timer shows its full time and waits (${ed0} then ${ed1} after 6 s; red on v1.74.0: ~114)`);

	// ---- 2. plain Play (no round): counts from the Play press ----------------------------------
	const press = await E(A, () => {
		const at = Date.now();
		/** @type {any} */ (window).__tp.test.v1.playMode.requestPlay({ flat: true });
		return at;
	});
	await h.eventually(() => playing(A), (v) => v === true, 'Play started', 15000);
	await sleep(400);
	const P0 = await read(A);
	await sleep(4000);
	const P1 = await read(A);
	const sincePress = (P0.t - press) / 1000;
	h.check(P0.v !== null && P0.v <= 120 && P0.v >= 120 - sincePress - SLACK, `the timer starts at 2:00 when Play starts (${P0.v}, ${sincePress.toFixed(1)} s of page time after the press)`);
	const span = (P1.t - P0.t) / 1000;
	// both bounds in page time (claude:9 S4 on #814: without the lower one a half-speed timer passed)
	h.check(P0.v !== null && P1.v !== null && P0.v - P1.v >= span - SLACK && P0.v - P1.v <= span + SLACK, `and counts down in Play at the page's clock, at least span - ${SLACK} s and at most span + ${SLACK} s (${P0.v} -> ${P1.v} over ${span.toFixed(1)} s of page time)`);

	// ---- 3. a round: counts from the round's start, a pause stops it ----------------------------
	const round = await E(A, () => {
		const at = Date.now();
		/** @type {any} */ (window).__tp.test.v1.gameState.setGameState('playing');
		return at;
	});
	await sleep(600);
	const R0 = await read(A);
	const r0 = R0.v;
	const sinceRound = (R0.t - round) / 1000;
	h.check(r0 !== null && r0 <= 120 && r0 >= 120 - sinceRound - SLACK, `a new round starts the clock at its full time (${r0}, ${sinceRound.toFixed(1)} s of page time after the round began)`);
	await sleep(3000);
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.gameState.setGameState('paused'));
	await sleep(500);
	const z0 = await clock(A);
	await sleep(4000);
	const z1 = await clock(A);
	h.check(z0 !== null && z0 === z1, `a pause stops it (${z0} -> ${z1} over 4 s paused)`);
	const resume = await E(A, () => {
		const at = Date.now();
		/** @type {any} */ (window).__tp.test.v1.gameState.setGameState('playing');
		return at;
	});
	// order, not milliseconds: after the resume it moves on from where it held, and never faster than the page's clock
	// (h.eventually returns its check, not the value: poll by hand)
	let Z2 = await read(A);
	for (const until = Date.now() + 20000; Date.now() < until && !(Z2.v !== null && z0 !== null && Z2.v < z0); ) {
		await sleep(250);
		Z2 = await read(A);
	}
	const z2 = Z2.v;
	const sinceResume = (Z2.t - resume) / 1000;
	h.check(z0 !== null && z2 !== null && z2 < z0 && z0 - z2 <= sinceResume + SLACK, `and resume carries on from where it held (${z0} -> ${z2}, ${sinceResume.toFixed(1)} s of page time after resume)`);
	// and keeps the page's pace after it (S4): a further span of page time, counted down at least span - SLACK
	await sleep(3000);
	const Z3 = await read(A);
	const after = (Z3.t - resume) / 1000;
	h.check(z0 !== null && Z3.v !== null && z0 - Z3.v >= after - SLACK && z0 - Z3.v <= after + SLACK, `after resume it counts at the page's clock: ${z0} -> ${Z3.v} over ${after.toFixed(1)} s of page time since resume (at least ${(after - SLACK).toFixed(1)}, at most ${(after + SLACK).toFixed(1)})`);

	// ---- 4. a late joiner reads the host's time --------------------------------------------------
	// the joiner dials; the host stays IN PLAY and approves through the same store the card calls
	// (a join card answerable in Play is 92-menus' GC8)
	const B = await h.setupPage(browser, 'B');
	await B.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.hudDocs), { timeout: 30000 });
	await E(B, (id) => /** @type {any} */ (window).__tp.test.v1.peerApproval.requestConnect(id), A.id);
	await h.eventually(
		() =>
			E(A, (id) => {
				/** @type {any} */
				let w;
				/** @type {any} */ (window).__tp.test.v1.pendingApprovals.subscribe((/** @type {any} */ x) => (w = x))();
				return (w ?? []).some((/** @type {any} */ c) => (c?.peerId ?? c?.[0]) === id);
			}, B.id),
		(v) => v === true,
		'the join card reaches the host',
		30000
	);
	await E(A, (id) => /** @type {any} */ (window).__tp.test.v1.peerApproval.approvePeer(id), B.id);
	h.check(await playing(A), 'the host is still in Play while the joiner arrives');
	await h.eventually(() => clock(B), (v) => v !== null, 'the joiner has the timer', 30000);
	// the two reads are seconds apart on a loaded slot: the host's reading is carried to the joiner's read time
	// by the page clock (one machine, Date.now on both tabs) before they are compared
	const gap = (/** @type {{v: number|null, t: number}} */ a, /** @type {{v: number|null, t: number}} */ b) =>
		a.v !== null && b.v !== null ? Math.abs(a.v - (b.t - a.t) / 1000 - b.v) : 99;
	await h.eventually(
		async () => gap(await read(A), await read(B)),
		(d) => d <= SLACK,
		'the late joiner reads the host clock (within 1.5 s, page time)',
		20000
	);
	const [LA, LB] = [await read(A), await read(B)];
	h.check(gap(LA, LB) <= SLACK && LB.v !== null && LB.v < 120, `late joiner ${LB.v} vs host ${LA.v} ${((LB.t - LA.t) / 1000).toFixed(1)} s earlier (page time)`);

	await h.finish(browser);
});
