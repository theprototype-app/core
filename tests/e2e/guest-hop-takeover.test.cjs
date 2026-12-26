// THE HOST'S RUN STAYS THE HOST'S. A guest alone in another scene hears nothing from the host, so after a while it runs
// that scene's physics itself. Hopping back while that start is on its way used to let it finish in the HOST's scene: the
// guest stepped it, the host's run gave way, and the host read "runs the game now (this tab was in the background)".
// The race is made, not waited for: B's page (a slowed CPU, so the load is long) starts the hop back when the host's last
// beat has a set age, just before the 5 s after which the host counts as silent: that judgement then falls into the load.
//   A (host) runs a walled arena; B hops Hub -> Arena at several such moments; then B runs the Hub alone and
//   hops on to a walled scene nobody is in (it must have its walls there), and C joins while the host plays.
//   APP_URL=https://localhost:5802/ node tests/e2e/guest-hop-takeover.test.cjs
const h = require('./helpers.cjs');

/** who steps, and what this player's walls are made of (its own stepping world or its query world) */
const state = (/** @type {any} */ P) =>
	P.page.evaluate(() => {
		const p = /** @type {any} */ (window).__tp.test.v1.physics;
		const read = (/** @type {any} */ s) => { let v; s.subscribe((/** @type {any} */ x) => (v = x))(); return v; };
		return { steps: read(p.simulating) === true, watches: read(p.remoteSimulating) ?? null, solids: p.playerWorldRuntime({ ask: false })?.world.colliders.len() ?? 0 };
	});
const play = (/** @type {any} */ P) => P.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.isLocked.set(true));
const small = { context: { viewport: { width: 800, height: 520 } } };

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', small);
	await A.page.evaluate(() => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const make = (/** @type {string} */ c, /** @type {[number, number, number]} */ at) => {
			s.commandsHandler.sceneCommand(c);
			let g; s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			const o = g.children[g.children.length - 1];
			o.position.set(...at);
			o.userData.physics = { mode: 'static' };
			o.updateMatrixWorld(true);
		};
		for (const [c, at] of [['12 1.5 0.3', [0, 0.75, -6]], ['12 1.5 0.3', [0, 0.75, 6]], ['0.3 1.5 12', [-6, 0.75, 0]], ['0.3 1.5 12', [6, 0.75, 0]]]) make('/create Box ' + c, /** @type {any} */ (at));
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { grounded: true, spawn: { position: [0, 0.1, 4], yaw: 0 } } });
	});
	await A.page.waitForTimeout(500);
	const B = await h.setupPage(browser, 'B', small);
	await h.connect(B, A);
	/** @type {string[]} */
	const lost = [];
	A.page.on('console', (/** @type {any} */ m) => { if (/runs the game now/.test(m.text())) lost.push(m.text()); });
	await play(A);
	await h.eventually(() => state(A), (/** @type {any} */ s) => s.steps, 'premise: the host runs its arena', 30000);
	const arena = await B.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.levels.saveSceneAsLevel('Arena')); // first: the host is in the scene of this name from here on
	const yard = await B.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.levels.saveSceneAsLevel('Yard')); // the same walls, a scene of B's own
	const hub = await B.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.levels.newLevel('Hub'));
	h.check(!!arena?.hash && !!hub?.hash && !!yard?.hash, 'premise: three scenes to hop between');
	const go = (/** @type {any} */ to, /** @type {string} */ name) => B.page.evaluate(([hash, n]) => /** @type {any} */ (window).__tp.test.v1.levels.travelToLevel(hash, n), [to.hash, name]);
	await go(arena, 'Arena');
	await play(B);
	const cdp = await B.page.context().newCDPSession(B.page);

	B.page.on('console', (/** @type {any} */ m) => { if (/^\[physics\]/.test(m.text())) console.log('  B: ' + m.text().slice(0, 160)); });
	for (const [age, cpu] of [[4600, 4], [4900, 4], [5200, 4], [5500, 4], [4900, 6], [5400, 6], [5200, 1]]) {
		await h.eventually(() => state(B), (/** @type {any} */ s) => s.watches === A.id, `premise: B follows the host's run (hop at ${age} ms, CPU x${cpu})`, 15000);
		await go(hub, 'Hub');
		await play(B);
		lost.length = 0;
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
		const hop = await B.page.evaluate(([hash, ms]) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			return new Promise((done) => {
				const t = setInterval(async () => {
					const beat = s.physics.successionDebug().away.stepperBeatAt;
					if (Date.now() - beat < ms) return;
					clearInterval(t);
					const at = Date.now();
					const ok = await s.levels.travelToLevel(hash, 'Arena');
					done({ ok, beatAge: at - beat, tookMs: Date.now() - at });
				}, 20);
			});
		}, [arena.hash, age]);
		h.check(hop.ok === true, `B hopped back (${JSON.stringify(hop)})`);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		await play(B);
		// several beats of the host (1.5 s each) for a second run to show itself; the state is read after them, not polled for
		await B.page.waitForTimeout(5000);
		const [a, b] = [await state(A), await state(B)];
		h.check(a.steps && !lost.length, `the host still runs its own scene (${JSON.stringify(a)} ${lost.join(' | ')})`);
		h.check(!b.steps && b.watches === A.id && b.solids >= 5, `and B follows it, with its walls (${JSON.stringify(b)})`);
	}

	// alone in the Hub B runs it itself; the next hop ends that run, and the walled scene it lands in needs one of its own
	await go(hub, 'Hub');
	await play(B);
	await h.eventually(() => state(B), (/** @type {any} */ s) => s.steps, 'alone in the Hub, B runs it itself', 20000);
	await go(yard, 'Yard');
	await play(B);
	await h.eventually(() => state(B), (/** @type {any} */ s) => s.steps && s.solids >= 5, 'a second hop, to a walled scene nobody is in: B runs it and has its walls', 20000);

	const C = await h.setupPageQuiet(browser, 'C', [A, B], small);
	lost.length = 0;
	await h.leavePlay(A); // the join card is answered from the editor; the run goes on
	h.check((await state(A)).steps, 'premise: the run goes on after the host left Play');
	await h.connect(C, A);
	await play(A);
	await play(C);
	await h.eventually(() => state(C), (/** @type {any} */ s) => s.watches === A.id && s.solids >= 5, 'C, who joined while the host plays, follows the host and has the walls', 20000);
	h.check((await state(A)).steps && !lost.length, 'and the host still runs it');
	h.check([A, B, C].every((P) => h.pageErrors(P).length === 0), 'no page error');
	await h.finish(browser);
});
