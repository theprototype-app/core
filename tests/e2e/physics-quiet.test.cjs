// A running simulation says "the scene changed" only while a body moves. It said so after every step, 60 times a second,
// also when everything lay still, and each one redraws the object list and every open window that reads the scene (in
// Tavern that was a third of the page's work in a headset).
//   1. A falling box signals; once it lies still the signals end, and the last one left every reader with its final pose.
//   2. Whatever moves a body is still told: another writer's move of a resting box, a platform a flow turns, the run's end.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const { page: P } = await h.setupPage(browser, 'A');
	await P.evaluate(async () => {
		const s = window.__tp.test.v1, read = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		const cmd = s.commandsHandler.sceneCommand;
		cmd('/create Box 0.5 0.5 0.5');
		cmd('/create Box 1 0.2 1');
		const [box, slab] = read(s.objectsGroup).children.slice(-2);
		box.name = 'Box'; box.position.set(0, 8, 0); box.userData.physics = { mode: 'dynamic' };
		slab.name = 'Slab'; slab.position.set(5, 1, 0); 
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 } });
		// what a reader has seen: how often it was told, and the box's pose at the last time
		const seen = (window.__seen = { n: 0, pose: null, frames: 0 });
		requestAnimationFrame(function f() { seen.frames++; requestAnimationFrame(f); });
		s.objectsGroup.subscribe((g) => { seen.n++; const b = g?.children.find((o) => o.name === 'Box'); seen.pose = b ? b.position.toArray() : null; });
		await s.physics.toggleSimulation();
	});
	const now = () => P.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); const b = g.children.find((o) => o.name === 'Box'); const slab = g.children.find((o) => o.name === 'Slab'); return { n: window.__seen.n, frames: window.__seen.frames, turn: slab?.rotation.y, pose: window.__seen.pose, box: b ? b.position.toArray() : null, steps: window.__tp.test.v1.physics.physicsPace().substeps }; });
	const during = async (ms) => { const a = await now(); await P.waitForTimeout(ms); const b = await now(); return Object.assign(new Number(b.n - a.n), { part: +((b.n - a.n) / Math.max(1, b.frames - a.frames)).toFixed(2), turned: b.turn - a.turn, steps: b.steps - a.steps }); };
	const act = (fn) => P.evaluate((src) => { const s = window.__tp.test.v1; let g; s.objectsGroup.subscribe((v) => (g = v))(); const of = (n) => g.children.find((o) => o.name === n); return (0, eval)('(' + src + ')')(s, of); }, fn.toString());

	console.log('1. a falling box, then rest');
	const fall = await during(350);
	h.check(fall > 1 && fall.part > 0.3, `while it falls the scene says so (${fall}, ${fall.part} a picture)`);
	await h.eventually(now, (x) => x.box && Math.abs(x.box[1] - 0.25) < 0.05, 'the box lies on the ground', 8000);
	await P.waitForTimeout(1500);
	const rest = await during(2000);
	h.check(rest <= 2 && rest.steps > 60, `at rest it is quiet while physics steps on (${rest} signals, ${rest.steps} steps)`);
	const last = await now();
	h.check(Math.max(...last.pose.map((v, i) => Math.abs(v - last.box[i]))) < 2e-4, `the last signal left the final pose (${JSON.stringify(last.pose.map((v) => +v.toFixed(5)))})`);

	console.log('2. whatever moves a body is told');
	await act((s, of) => { of('Box').position.x += 0.5; });
	await h.eventually(now, (x) => x.pose && Math.abs(x.pose[0] - 0.5) < 0.1, 'another writer moves the resting box: told, with the new place', 3000);
	await P.waitForTimeout(1500);
	const again = await during(1500);
	h.check(again <= 2, `and quiet again (${again} in 1.5 s)`);
	const before = (await now()).n;
	await act((s) => s.physics.stopSimulation());
	await P.waitForTimeout(300);
	h.check((await now()).n > before, 'the end of the run is told');
	await act((s, of) => s.flowGraphs.update((m) => ({ ...m, [of('Slab').uuid]: { nodes: [{ id: 'q-spin', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', axis: 'y', speed: 2 } }], edges: [] } })));
	await act((s) => s.physics.toggleSimulation());
	await P.waitForTimeout(1500);
	const spin = await during(600);
	h.check(spin.part > 0.3 && spin.turned !== 0, `a platform a flow turns signals all the time (${spin}, ${spin.part} a picture, turned ${spin.turned})`);
	await h.finish(browser);
});
