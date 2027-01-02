// A headset session that begins while the scene is still on its way (a guest pressing Enter VR in the first moments of a
// join), in the emulated Quest 3 (IWER). The session starts at once; what Play decides from the scene waits for it: is
// this a game (Interact), its spawn, its physics. Asked of half a scene each answered no and was never asked again.
// Controls: nothing on its way = at once; a mode the person picked meanwhile stays; leaving VR while waiting starts
// nothing. Second part: a world the APP stops holds a player in Interact too, says so in the headset, and Edit frees.
// "On its way" is the store the join fills (`loading`), so the order is sure without a second page.
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript() });
	const P = A.page;
	const state = () => P.evaluate(() => {
		const s = window.__tp.test.v1, read = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		return {
			mode: read(s.editorMode), sim: !!read(s.physics.simulating), hold: !!read(s.charController.worldHold),
			line: read(s.globalScene).getObjectByName('headset-message')?.userData.text ?? ''
		};
	});
	const coming = (on) => P.evaluate((on) => window.__tp.test.v1.loading.set(on ? ['part'] : []), on);
	// the game part of the scene: a spawn and physics that starts with Play
	const game = (on) => P.evaluate((on) => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: on ? { simOnPlay: true, spawn: { position: [3, 0, 2], yaw: 0 } } : { simOnPlay: false, spawn: null } }), on);
	const head = async () => (await iwer.controllerWorld(P)).head.pos;
	const atSpawn = async () => { const p = await head(); return Math.hypot(p[0] - 3, p[2] - 2) < 0.3; };
	const fresh = async () => {
		await iwer.exit(P);
		await P.evaluate(async () => { const s = window.__tp.test.v1; s.editorMode.set('edit'); if (s.physics.isInitiator()) await s.physics.toggleSimulation(); });
		await h.eventually(state, (x) => x.mode === 'edit' && !x.sim, 'premise: back on the page, Edit, no simulation', 10000);
	};
	await P.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));

	console.log('1. control: the scene is here');
	await game(true);
	await iwer.enter(P);
	await h.eventually(state, (x) => x.mode === 'interact' && x.sim, 'a game starts at once: Interact and its physics', 15000);
	h.check(await atSpawn(), `on its spawn (${JSON.stringify(await head())})`);
	await fresh();

	console.log('2. the scene is still coming');
	await game(false);
	await coming(true);
	await iwer.enter(P);
	await h.eventually(state, (x) => /still arriving/.test(x.line), 'the headset says that the scene is still arriving', 5000);
	await game(true);
	await P.waitForTimeout(800);
	let s = await state();
	h.check(s.mode === 'edit' && !s.sim && !(await atSpawn()), `half a scene starts nothing (${JSON.stringify(s)})`);
	await coming(false);
	await h.eventually(state, (x) => x.mode === 'interact' && x.sim, 'the scene is in: Interact and its physics, by themselves', 15000);
	await h.eventually(atSpawn, (x) => x === true, 'on the spawn that came with it', 5000);
	await fresh();

	console.log('3. the person decides, or leaves');
	await coming(true);
	await iwer.enter(P);
	await P.evaluate(() => window.__tp.test.v1.editorMode.set('interact'));
	await iwer.frames(P, 6);
	await P.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { spawn: { position: [-4, 0, -4], yaw: 0 } } }));
	const mine = await head();
	await coming(false);
	await P.waitForTimeout(800);
	const now = await head();
	h.check(Math.hypot(mine[0] - now[0], mine[2] - now[2]) < 0.05, 'Interact picked by hand while waiting: nobody is moved when the scene is in');
	await fresh();
	await coming(true);
	await iwer.enter(P);
	await iwer.exit(P);
	await coming(false);
	await P.waitForTimeout(1000);
	s = await state();
	h.check(s.mode === 'edit' && !s.sim, `VR left while waiting: nothing starts on the page (${JSON.stringify(s)})`);

	console.log('4. the app stops the world under a player in a headset');
	await game(true);
	await iwer.enter(P);
	await h.eventually(state, (x) => x.mode === 'interact' && x.sim, 'premise: playing, physics runs', 15000);
	const walk = async () => { const a = await head(); await iwer.stick(P, 'left', 0, -1); await P.waitForTimeout(700); await iwer.stick(P, 'left', 0, 0); await iwer.frames(P, 4); const b = await head(); return Math.hypot(a[0] - b[0], a[2] - b[2]); };
	h.check((await walk()) > 0.3, 'control: the stick walks');
	await P.evaluate(() => window.__tp.test.v1.physics.noteSlowStepsForTest(30, 50));
	await h.eventually(state, (x) => x.hold && !x.sim, 'physics too slow: the player is held', 5000);
	h.check((await walk()) < 0.02, 'held: the stick moves nobody (the walls are gone)');
	await h.eventually(state, (x) => /Physics stopped/.test(x.line) && /Switch to Edit/.test(x.line), 'the headset says why, and the way out', 12000);
	await P.evaluate(() => window.__tp.test.v1.editorMode.set('edit'));
	await h.eventually(state, (x) => !x.hold, 'Edit frees the player', 3000);
	await P.evaluate(() => window.__tp.test.v1.physics.noteSlowStepsForTest(30, 50));
	h.check(!(await state()).hold, 'in Edit a stop holds nobody');
	await h.finish(browser);
});
