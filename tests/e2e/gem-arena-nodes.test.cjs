// 78 — THE GEM ARENA, BUILT FROM NODES ONLY (the scene the agent testers failed on, 2026-10-28).
// Static walls, three gems, a gate that opens at 3 and a HUD score — no code, no behaviour, no
// On Enter wiring:
//   · each gem's own graph holds ONE Collect pickup node (F12 "Collect on touch", default on)
//   · the scene graph: Score -> HUD text "Gems: {v}/3"; Score >= 3 -> Not -> Visibility (the gate)
//   · Play on A starts the physics world for the all-static arena (F11) and A walks with the DEFAULT WALKER (1.97:
//     a new scene's play.walker; gravity and a capsule in the world A steps)
// 197-walker-hidden: a collected gem is HIDDEN and the world keeps its collider for the run; the walker stood at the
// far face of collected gem 1 (z -2.48) for the whole stall walk (1.96 int, the revert of the default walker). A
// hidden object is not there for the player: A walks on through gem 1's place and the opened (hidden) gate's line.
// Two peers: A walks over gem 1, B (fly Play) stands on gems 2 and 3. Both HUDs read "Gems: 3/3"
// and the gate is gone on both.
// mac-play-stop-walls (after B leaves Play): a 7 s main-thread stall while A walks keeps A inside the arena and A
// keeps its world (no handoff away from a player in Play); a forced slow-step stop during Play holds A in place
// (look still works) behind a Resume card that stays up in Play, and Resume frees A with the walls back.
// mac-walls-load-hold (Play entry on a loaded box): A's rapier is served 6 s late and A walks the moment Play opens;
// A holds still until its world exists, then walks over gem 1 and the gate stops it inside the arena.
//
//   APP_URL=https://theprototype.app:5802/ node tests/e2e/gem-arena-nodes.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 720 } } });
	await h.connect(B, A);

	const ids = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const cmd = s.commandsHandler.sceneCommand;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const make = (/** @type {string} */ c, /** @type {string} */ name, /** @type {number[]} */ at, /** @type {any} */ physics) => {
			cmd(c);
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.position.set(at[0], at[1], at[2]);
			if (physics) o.userData.physics = physics;
			else delete o.userData.physics;
			o.updateMatrixWorld(true);
			return o.uuid;
		};
		const wall = { mode: 'static' };
		const walls = [
			make('/create Box 12 1.5 0.3', 'Wall N', [0, 0.75, -6], wall),
			make('/create Box 12 1.5 0.3', 'Wall S', [0, 0.75, 6], wall),
			make('/create Box 0.3 1.5 12', 'Wall W', [-6, 0.75, 0], wall),
			make('/create Box 0.3 1.5 12', 'Wall E', [6, 0.75, 0], wall)
		];
		const gate = make('/create Box 2 2 0.3', 'Gate', [0, 1, -5.5], wall);
		const gems = [
			make('/create Box 0.4 0.4 0.4', 'Gem 1', [0, 0.3, -3]),
			make('/create Box 0.4 0.4 0.4', 'Gem 2', [4, 0.3, 0]),
			make('/create Box 0.4 0.4 0.4', 'Gem 3', [-4, 0.3, 0])
		];
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { grounded: true, spawn: { position: [0, 0.1, 1], yaw: 0 } } });
		s.objectsGroup.update((v) => v);
		{ let peer; s.peers.subscribe((v) => (peer = v))(); for (const o of [...walls, gate, ...gems].map((u) => g.getObjectByProperty('uuid', u))) peer?.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() }); } // the poses set above reach B (a direct set sends nothing)
		return { walls, gate, gems };
	});
	await A.page.waitForTimeout(1500);

	// the graphs + the HUD, applied identically on both pages (same ids)
	const build = (page) =>
		page.evaluate(({ gate, gems }) => {
			const s = window.__tp?.test.v1;
			s.hudDocs.setHudDocFor('scene', {
				screens: [{ id: 'main', name: 'Main', elements: [{ id: 'score', kind: 'text', label: '', anchor: 'top-right', x: 20, y: 20, w: 180, h: 26 }] }],
				active: 'main'
			});
			const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, ...data } });
			s.flowGraphs.update((m) => {
				const next = { ...m };
				// 197-walker-hidden: `hide: true` is what every NEW Collect node carries ("Hide when collected", 2.0-n3b); a node
				// without the key is a scene saved before it, which keeps the eye-height pin too (no play.walker)
				gems.forEach((uuid, i) => {
					next[uuid] = { nodes: [N('collect-' + i, 'kit-pickups-collect', { label: 'Collect pickup', score: 1, respawn: 0, hide: true })], edges: [] };
				});
				next.scene = {
					nodes: [
						N('score', 'kit-score-total', { label: 'Score' }, 0, 0),
						N('txt', 'hudtext', { element: 'score', format: 'Gems: {v}/3', decimals: 0 }, 260, 0),
						N('enough', 'compare', { op: 'gte', a: 0, b: 3 }, 260, 120),
						N('shut', 'gate', { op: 'not', a: false, b: false }, 460, 120),
						N('gateVis', 'visibility', { on: true, target: gate }, 660, 120)
					],
					edges: [
						{ id: 'e-txt', source: 'score', target: 'txt', targetHandle: 'value' },
						{ id: 'e-cmp', source: 'score', target: 'enough', targetHandle: 'a' },
						{ id: 'e-not', source: 'enough', target: 'shut', targetHandle: 'a' },
						{ id: 'e-vis', source: 'shut', target: 'gateVis', targetHandle: 'on' }
					]
				};
				return next;
			});
		}, ids);
	await build(A.page);
	await build(B.page);
	await A.page.waitForTimeout(1500);

	const state = (page) =>
		page.evaluate((gate) => {
			const s = window.__tp?.test.v1;
			const d = s.kit.kitDebug().doc;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const taken = d?.slices?.pickups?.taken ?? {};
			return {
				taken: Object.fromEntries(Object.entries(taken).map(([k, v]) => [k, v.by])),
				total: d?.slices?.score?.total ?? 0,
				hud: document.querySelector('[data-hud-id="score"] .hud-el')?.textContent?.trim() ?? null,
				gateVisible: g.getObjectByProperty('uuid', gate)?.visible ?? null,
				me: s.kit.kitDebug().me
			};
		}, ids.gate);
	const stand = (page, x, z) =>
		page.evaluate(
			([px, pz]) => {
				let cam;
				window.__tp.test.v1.playerCam.subscribe((c) => (cam = c))();
				cam.position.x = px;
				cam.position.z = pz;
				cam.updateMatrixWorld(true);
			},
			[x, z]
		);

	const s0 = await state(A.page);
	h.check(s0.total === 0 && s0.gateVisible === true, `premise: score 0, the gate stands (${JSON.stringify(s0)})`);
	h.check(s0.hud === 'Gems: 0/3', `premise: the HUD reads "Gems: 0/3" (${JSON.stringify(s0.hud)})`);

	const eye = (page) => page.evaluate(() => { let c; window.__tp.test.v1.playerCam.subscribe((x) => (c = x))(); const p = c.getWorldPosition(new c.position.constructor()); const d = c.getWorldDirection(new c.position.constructor()); return { x: p.x, z: p.z, yaw: Math.atan2(d.x, d.z) }; });
	const inside = (p) => Math.abs(p.x) < 5.85 && Math.abs(p.z) < 5.85;

	// A: Play starts the arena's world (all static) and A walks over gem 1.
	// mac-walls-load-hold: PLAY ENTRY ON A LOADED BOX. The world exists seconds after Play opens (its rapier and its
	// build; on the Deck under load, over 10 s), and the built-in walk walked straight out of the arena before it did
	// (measured with A's rapier served 15 s late: through the gate and the north wall to z -9.9, then the stall walk
	// below started outside). Here A's rapier is served 6 s late and A walks the moment Play opens.
	let rapierAskedAt = 0;
	await A.page.route(/rapier3d/, async (r) => {
		rapierAskedAt = rapierAskedAt || Date.now();
		await new Promise((f) => setTimeout(f, 6000));
		await r.continue().catch(() => {});
	});
	const playAt = Date.now();
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await A.page.keyboard.down('KeyW');
	// sim-on-play asks for rapier after its own imports (1-3 s at load 40 here); A is measured 2 s into the 6 s wait
	await h.eventually(async () => rapierAskedAt, (t) => t >= playAt, 'premise: A\'s world is being built (its rapier asked for after Play, served 6 s later)', 20000);
	await A.page.waitForTimeout(2000);
	const early = await eye(A.page);
	// held = not one step toward the gate past the spawn (z 1); the eye can still be where the editor left it (z 2.4)
	// until the spawn places it, which is not a walk
	h.check(early.z > 0.95 && Math.abs(early.x) < 0.05, `Play entry: A holds still while its world is built (W held ${((Date.now() - playAt) / 1000).toFixed(1)} s, rapier asked at ${((rapierAskedAt - playAt) / 1000).toFixed(1)} s; A at z ${early.z.toFixed(2)}, the spawn is z 1, the gate z -5.5)`);
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator()), (on) => on === true, 'Play on A runs the all-static arena\'s world (F11)', 30000); // a loaded box builds it late (the Deck: over 10 s); the claim is that it starts
	await h.eventually(() => state(A.page), (s) => !!s.taken[ids.gems[0]], 'A walks over gem 1 and takes it', 15000).catch(() => {});
	await A.page.keyboard.up('KeyW');
	await A.page.unroute(/rapier3d/);
	const a1 = await state(A.page);
	// mac-test-health-3: where the walk ended (a miss with A at the gate, z ~ -5, is a step over the gem: touch is
	// sampled at frame positions, card in the PR)
	if (!a1.taken[ids.gems[0]]) console.log('INFO A walked to ' + JSON.stringify(await A.page.evaluate(() => { let c; window.__tp.test.v1.playerCam.subscribe((v) => (c = v))(); return c?.getWorldPosition(new c.position.constructor()).toArray().map((n) => +n.toFixed(2)); })));
	h.check(a1.taken[ids.gems[0]] === a1.me, `gem 1 taken by A (${a1.taken[ids.gems[0]] ?? 'not taken'})`);
	const walker = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let ctrl, st, play;
		s.charController.charControl.subscribe((v) => (ctrl = v))();
		s.charController.walkerState.subscribe((v) => (st = v))();
		s.scenePhysics.scenePlay.subscribe((v) => (play = v))();
		return { walker: play?.walker ?? null, from: ctrl?.sourceNodeId ?? null, gravity: ctrl?.gravity ?? null, source: st?.source ?? null };
	});
	h.check(walker.walker === true && walker.from === 'default' && walker.gravity === true && walker.source === 'rapier', `premise: A walks with the default walker on the rapier tier (${JSON.stringify(walker)})`);
	const walked = await eye(A.page);
	h.check(inside(walked), `…and the gate stops it: A is inside the arena (${walked.x.toFixed(2)}, ${walked.z.toFixed(2)})`);
	await h.eventually(() => state(B.page), (s) => s.hud === 'Gems: 1/3', 'B\'s HUD reads "Gems: 1/3"', 8000);

	// B (fly Play) stands on gems 2 and 3
	await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await B.page.waitForTimeout(1200);
	await stand(B.page, 4, 0);
	await h.eventually(() => state(B.page), (s) => !!s.taken[ids.gems[1]], 'B stands on gem 2 and takes it', 10000);
	h.check((await state(B.page)).gateVisible === true, 'the gate still stands at 2');
	await stand(B.page, -4, 0);
	await h.eventually(() => state(B.page), (s) => !!s.taken[ids.gems[2]], 'B stands on gem 3 and takes it', 10000);

	for (const [name, page] of [['A', A.page], ['B', B.page]]) {
		await h.eventually(() => state(page), (s) => s.total === 3 && s.hud === 'Gems: 3/3' && s.gateVisible === false, `${name}: score 3, the HUD reads "Gems: 3/3", the gate is gone`, 10000);
	}
	const fa = await state(A.page);
	const fb = await state(B.page);
	console.log('  A', JSON.stringify(fa), '\n  B', JSON.stringify(fb));
	h.check(fa.taken[ids.gems[1]] === fb.me && fa.taken[ids.gems[2]] === fb.me, 'A agrees B took gems 2 and 3');

	await h.leavePlay(B);

	// mac-play-stop-walls: A 7 s MAIN-THREAD STALL MID-WALK KEEPS A INSIDE THE ARENA. The arena's walls exist only in
	// the world A steps; a stall pushed A's frame time over the 78 F25 handoff line, the world moved to B and A walked
	// on with none, through the north wall (measured on v1.88.0: z -11.6). A in Play keeps its world, and a stall is
	// not a slow frame (nor a slow step).
	const handoffs = (page) => page.evaluate(() => window.__tp.test.v1.physics.physicsPace().handoffs);
	const h0 = await handoffs(A.page);
	// 197-walker-hidden: gem 1 is collected (hidden for A) and A stands at it: A walks on, through its place
	const atGem = await eye(A.page);
	await A.page.keyboard.down('KeyW');
	await A.page.waitForTimeout(700);
	await A.page.keyboard.up('KeyW');
	await A.page.waitForTimeout(150);
	const pastGem = await eye(A.page);
	h.check(atGem.z - pastGem.z > 0.5, `the collected (hidden) gem 1 does not stop the walker: A walked on ${(atGem.z - pastGem.z).toFixed(2)} m from z ${atGem.z.toFixed(2)}`);
	const start = await eye(A.page);
	h.check(inside(start), `premise: A starts the stall walk inside the arena (${start.x.toFixed(2)}, ${start.z.toFixed(2)})`);
	await A.page.keyboard.down('KeyW');
	await A.page.waitForTimeout(350);
	await A.page.evaluate(() => { const t = performance.now(); while (performance.now() - t < 7000); });
	await A.page.waitForTimeout(8000); // the handoff fired 3.8 s after the stall on v1.88.0
	await A.page.keyboard.up('KeyW');
	const stalled = await eye(A.page);
	h.check(stalled.z > -6 && stalled.z < -4.5, `a 7 s stall mid-walk: A walked to the north wall and stays inside the arena (z ${stalled.z.toFixed(2)})`);
	h.check((await A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator())) && (await handoffs(A.page)) === h0, 'A, in Play, still steps its own world (no handoff away from a player whose walls it holds)');

	// A WORLD THE APP STOPS BY ITSELF HOLDS THE WALKER: a forced slow-step stop (the watchdog's own path) while A plays.
	// Movement is held, look still works, a card says why and stays up; Resume frees it and the walls are back.
	await A.page.keyboard.down('KeyS');
	await A.page.waitForTimeout(600);
	await A.page.keyboard.up('KeyS');
	await A.page.evaluate(() => window.__tp.test.v1.physics.noteSlowStepsForTest(30, 50));
	h.check(!(await A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator())), 'premise: a full slow-step streak stops the world during Play');
	const held0 = await eye(A.page);
	await A.page.keyboard.down('KeyW');
	await A.page.waitForTimeout(2500);
	await A.page.keyboard.up('KeyW');
	await A.page.evaluate(() => window.__tp.test.v1.touchControls.pushTouchLook(120, 0));
	await A.page.waitForTimeout(400);
	const held1 = await eye(A.page);
	h.check(Math.hypot(held1.x - held0.x, held1.z - held0.z) < 0.02, `the stopped world holds A: 2.5 s of W moves it ${Math.hypot(held1.x - held0.x, held1.z - held0.z).toFixed(3)} m (it would walk ${(2.5 * 6).toFixed(0)} m through the wall)`);
	h.check(Math.abs(held1.yaw - held0.yaw) > 0.01, `…and look still works while held (yaw ${held0.yaw.toFixed(3)} -> ${held1.yaw.toFixed(3)})`);
	// every toast lives in #editor-chrome, which Play hides: the Play half of the "Physics stopped" toast is this card
	// (mac-play-notices: the world-held card is now one notice of the Play notice surface — same card, new selector)
	const notice = A.page.locator('#play-notice[data-notice="world-held"]');
	h.check(await notice.isVisible(), `a card in Play says why A cannot move (${JSON.stringify(await notice.textContent().catch(() => null))})`);
	await A.page.waitForTimeout(16000); // longer than an action toast lives (15 s)
	h.check(await notice.isVisible(), '…and stays up while the hold lasts (never a silent state)');
	const resumeBtn = notice.locator('.pn-act', { hasText: 'Resume' });
	const canResume = await resumeBtn.isVisible();
	h.check(canResume, 'the card carries Resume');
	// desktop Play holds the pointer, so the card answers P (shortcuts stand down in Play); the button is for touch
	await A.page.keyboard.press('KeyP');
	if (!canResume) await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation()); // so the checks below still report
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator()), (on) => on === true, 'P (Resume) starts the world again', 10000);
	await h.eventually(() => notice.count(), (n) => n === 0, '…and the card goes with the hold', 5000);
	await A.page.keyboard.down('KeyW');
	await A.page.waitForTimeout(3000);
	await A.page.keyboard.up('KeyW');
	const freed = await eye(A.page);
	h.check(Math.hypot(freed.x - held1.x, freed.z - held1.z) > 0.3, `Resume frees the walker (it moved ${Math.hypot(freed.x - held1.x, freed.z - held1.z).toFixed(2)} m)`);
	h.check(inside(freed), `…and the walls stop it again: A is inside the arena (${freed.x.toFixed(2)}, ${freed.z.toFixed(2)})`);

	await h.leavePlay(A);
	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, 'no page error');
	await h.finish(browser);
});
