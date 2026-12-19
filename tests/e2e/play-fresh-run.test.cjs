// gaps-hud-play (G1): A FRESH RUN EACH PLAY. Plain Play set no game state, so in a scene with no Start
// button or round node a HUD screen shown "while playing" never showed, and pickups, the score and
// "reset each round" latches kept what the last Play left (a second Play opened at 5 / 5 with the gems gone).
//   1. create_hud (the AI tool) makes a "playing" screen with a long win line: the text box is sized
//      to its words (not the 160 px default).
//   2. Play: the game goes to playing, the screen shows; standing on the gem takes it (score 1) and a
//      click sets a "reset each round" Latch.
//   3. Leave Play: the game is back on the menu, and that made no undo step.
//   4. Play again: the gem is back, the score is 0, the latch reads off (a fresh run).
//   5. COUNTERFACTUAL: a scene with a "menu" screen drives its own game: Play leaves the state alone
//      and the taken gem stays taken.
//   APP_URL=https://localhost:6321/ node tests/e2e/play-fresh-run.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	const ids = await page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const cmd = s.commandsHandler.sceneCommand;
		cmd('/create Box 0.4 0.4 0.4');
		cmd('/create Box 0.4 0.4 0.4');
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const [gem, button] = g.children.slice(-2);
		gem.name = 'Gem';
		gem.position.set(0, 0.3, -4);
		button.name = 'Button';
		button.position.set(4, 0.5, 0);
		for (const o of [gem, button]) o.updateMatrixWorld(true);
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { spawn: { position: [0, 0.1, 3], yaw: 0 } } });
		s.flowGraphs.update((m) => ({
			...m,
			[gem.uuid]: { nodes: [{ id: 'fr-collect', type: 'kit-pickups-collect', position: { x: 0, y: 0 }, data: { label: 'Collect pickup', score: 1, respawn: 0, hide: true } }], edges: [] },
			[button.uuid]: {
				nodes: [
					{ id: 'fr-click', type: 'onclick', position: { x: 0, y: 0 }, data: { type: 'onclick', pulse: 0.3 } },
					{ id: 'fr-latch', type: 'latch', position: { x: 200, y: 0 }, data: { type: 'latch', initial: false, perRound: true } }
				],
				edges: [{ id: 'fr-e1', source: 'fr-click', target: 'fr-latch', targetHandle: 'set' }]
			}
		}));
		return { gem: gem.uuid, button: button.uuid };
	});

	const WIN = 'You found all 5 pearls! You win!';
	const made = await page.evaluate(
		(win) => window.__tp.test.v1.aiTools.executeAiTool('create_hud', { screens: [{ name: 'Run', showWhile: 'playing', elements: [{ kind: 'text', text: win, anchor: 'center', style: { size: 30 } }] }] }),
		WIN
	);
	const elId = made?.elements?.[0]?.id;
	const box = await page.evaluate((id) => {
		const d = window.__tp.test.v1.hudDocs.hudDocOf('scene');
		for (const s of d?.screens ?? []) for (const e of s.elements) if (e.id === id) return { w: e.w, h: e.h };
		return null;
	}, elId);
	h.check(!!box && box.w >= Math.ceil(WIN.length * 30 * 0.6), `1. create_hud sizes the win line to its words at size 30 (w ${box?.w}, h ${box?.h}; default 160)`);

	const view = () =>
		page.evaluate((u) => {
			const s = window.__tp.test.v1;
			let g;
			s.gameState.gameState.subscribe((v) => (g = v))();
			const d = s.kit.kitDebug().doc;
			const screen = s.hudDocs.visibleScreen('scene');
			return {
				state: g.state,
				screen: screen?.name ?? null,
				taken: !!d?.slices?.pickups?.taken?.[u.gem],
				score: d?.slices?.score?.total ?? 0,
				latch: s.flowRuntime.nodeValueOf('fr-latch'),
				fresh: s.flowRuntime.freshRunState()
			};
		}, ids);
	const stand = (x, z) =>
		page.evaluate(
			([px, pz]) => {
				const s = window.__tp.test.v1;
				let cam;
				s.playerCam.subscribe((c) => (cam = c))();
				cam.position.x = px;
				cam.position.z = pz;
				cam.updateMatrixWorld(true);
			},
			[x, z]
		);
	// the game-state steps on the undo stack (gameSync records each game change as kind 'game')
	const undoCount = () => page.evaluate(() => { const s = window.__tp.test.v1; let st; s.history.undoStack.subscribe((v) => (st = v))(); return st.filter((e) => e?.kind === 'game').length; });

	await page.waitForTimeout(1200);
	const undoBefore = await undoCount();
	const v0 = await view();
	h.check(v0.state === 'menu' && v0.fresh.wants === true, `before Play: menu, the scene wants a fresh run (${JSON.stringify(v0)})`);

	// 2. the first run
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	const v1 = await h.eventually(view, (v) => v.state === 'playing', 'game playing after Play', 8000).then(view);
	h.check(v1.state === 'playing' && v1.screen === 'Run', `2. plain Play: the game is playing and the "playing" screen shows (${v1.state}, ${v1.screen})`);
	await page.waitForTimeout(800);
	await stand(0, -4);
	await page.waitForTimeout(500);
	await h.eventually(view, (v) => v.taken, 'the gem is taken', 8000).catch(() => {});
	await page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), ids.button);
	await page.waitForTimeout(800);
	const v2 = await view();
	h.check(v2.taken && v2.score === 1, `... standing on the gem takes it, score 1 (${v2.taken}, ${v2.score})`);
	h.check(v2.latch === true, `... the click sets the latch (${JSON.stringify(v2.latch)})`);

	// 3. leave
	await h.leavePlay(A);
	await page.waitForTimeout(800);
	const v3 = await view();
	h.check(v3.state === 'menu', `3. leaving Play puts the game back on the menu (${v3.state})`);
	const undoAfter = await undoCount();
	h.check(undoAfter === undoBefore, `... and made no game undo step (${undoBefore} -> ${undoAfter})`);

	// 4. the second run is fresh
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(view, (v) => v.state === 'playing' && !v.taken, 'a fresh run', 8000).catch(() => {});
	await page.waitForTimeout(600);
	const v4 = await view();
	h.check(v4.state === 'playing' && !v4.taken && v4.score === 0, `4. Play again: the gem is back and the score is 0 (${v4.taken}, ${v4.score})`);
	h.check(v4.latch !== true, `... and the latch reads off (${JSON.stringify(v4.latch)})`);
	await stand(0, -4);
	await h.eventually(view, (v) => v.taken, 'the gem is taken again', 8000).catch(() => {});
	await h.leavePlay(A);
	await page.waitForTimeout(800);

	// 5. counterfactual: a menu screen = the scene drives its own game
	await page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_hud', { screens: [{ name: 'Title', showWhile: 'menu', active: false, elements: [{ kind: 'text', text: 'Press Start' }] }] }));
	await page.waitForTimeout(600);
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await page.waitForTimeout(2000);
	const v5 = await view();
	h.check(v5.fresh.wants === false && v5.state === 'menu' && v5.taken, `5. COUNTERFACTUAL: with a menu screen Play leaves the game alone (wants ${v5.fresh.wants}, ${v5.state}, gem still taken ${v5.taken})`);
	await h.leavePlay(A);
	await h.finish(browser);
});
