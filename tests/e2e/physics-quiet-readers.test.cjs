// Everybody who reads "the scene changed" still gets what it needs while a simulation runs and nothing moves
// (physics-quiet: the signal is sent only for a body that moved). Two peers, A steps the world, B is a guest of the run.
//   1. A box falls and comes to rest: B has the same last pose.
//   2. The object list during the run: a new object, a new name, a removed object.
//   3. A scene panel opened and pressed during the run makes its objects, one undo takes them away.
//   4. A body at rest wakes up: pushed off its shelf it falls, readers and B are told.
//   5. Autosave during the run: saved once things lie still, then nothing is left to save (before, a level at rest was
//      "changed" again at once, for ever; so was one with a tumbled body, whose rotation a save hands back as -q); a reload brings the box back where it came to rest.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const act = (P, fn, arg) => P.page.evaluate(([src, arg]) => {
		const s = window.__tp.test.v1, get = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		return (0, eval)('(' + src + ')')(s, get, (n) => get(s.objectsGroup).children.find((o) => o.name === n), arg);
	}, [fn.toString(), arg]);
	const at = (P, name) => act(P, (s, get, of, n) => of(n)?.position.toArray() ?? null, name);
	const near = (a, b, d = 0.02) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) < d);

	await act(A, (s, get) => {
		const make = (size, name, pos, physics) => {
			s.commandsHandler.sceneCommand('/create Box ' + size);
			const o = get(s.objectsGroup).children.at(-1);
			o.name = name; o.position.set(...pos); o.userData.physics = physics;
			get(s.peers).send({ type: 'name', uuid: o.uuid, name });
			get(s.peers).send({ type: 'move', uuid: o.uuid, pos, rot: [0, 0, 0], scale: [1, 1, 1] });
			return o;
		};
		make('0.5 0.5 0.5', 'Box', [0, 9, 0], { mode: 'dynamic' });
		make('2 0.2 2', 'Shelf', [4, 3, 0], { mode: 'static' });
		make('0.5 0.5 0.5', 'Sleeper', [4, 3.36, 0], { mode: 'dynamic' });
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 } });
	});
	const box = await act(A, (s, get, of) => of('Box').uuid);
	const boxB = () => act(B, (s, get, of, u) => get(s.objectsGroup).getObjectByProperty('uuid', u)?.position.toArray() ?? null, box);
	await h.eventually(boxB, (p) => near(p, [0, 9, 0]), 'premise: B has the box', 15000);

	console.log('1. the guest follows a fall');
	await act(A, (s) => s.physics.toggleSimulation());
	await h.eventually(() => at(A, 'Box'), (p) => p && Math.abs(p[1] - 0.25) < 0.02, 'it lies on the ground', 15000);
	await A.page.waitForTimeout(1200);
	const rest = await at(A, 'Box');
	await h.eventually(boxB, (p) => near(p, rest), 'the guest has the same pose', 5000);
	h.check(await act(B, (s, get) => !!get(s.physics.remoteSimulating) && !get(s.physics.simulating)), 'control: B is a guest of the run');

	console.log('2. the object list during the run');
	const rows = () => A.page.evaluate(() => [...document.querySelectorAll('[role="treeitem"]')].map((r) => r.innerText.replace(/\s+/g, ' ')).join(' | '));
	await h.eventually(rows, (t) => /Sleeper/.test(t), 'premise: the list is open', 10000);
	await act(A, (s, get) => { s.commandsHandler.sceneCommand('/create Sphere 0.3'); const o = get(s.objectsGroup).children.at(-1); o.name = 'Newcomer'; o.position.set(-5, 2, 0); o.userData.physics = { mode: 'static' }; s.pokeScene(); window.__new = o.uuid; });
	await h.eventually(rows, (t) => /Newcomer/.test(t), 'a new object is listed', 5000);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deleteObjectsByUuid([window.__new]));
	await h.eventually(rows, (t) => !/Newcomer/.test(t) && /Sleeper/.test(t), 'a removed one is gone', 5000);

	console.log('3. a scene panel during the run');
	const parts = () => act(A, (s, get) => get(s.objectsGroup).children.length);
	const before = await parts();
	await A.page.evaluate(() => window.__tp.test.v1.scenePanels.scenePanelsListOpen.set(true));
	await A.page.locator('[data-tree-example]').click();
	const win = A.page.locator('[data-scene-panel]').first();
	await h.eventually(() => win.isVisible().catch(() => false), (v) => v === true, 'the Tree tool opens', 15000);
	await win.getByRole('button', { name: 'Scatter', exact: true }).click();
	await h.eventually(parts, (n) => n >= before + 40, 'its press makes the trees', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(parts, (n) => n === before, 'one undo takes them away', 20000);

	console.log('4. a body at rest wakes up');
	h.check(Math.abs((await at(A, 'Sleeper'))[1] - 3.35) < 0.03, 'premise: the sleeper rests on its shelf');
	await A.page.evaluate(() => { window.__last = null; const s = window.__tp.test.v1; s.objectsGroup.subscribe((g) => (window.__last = g.children.find((o) => o.name === 'Sleeper')?.position.y ?? null)); });
	await act(A, (s, get, of) => s.physics.setBodyVelocity(of('Sleeper').uuid, [4, 1, 0]));
	await h.eventually(() => at(A, 'Sleeper'), (p) => p && Math.abs(p[1] - 0.25) < 0.02, 'pushed off its shelf, it falls to the ground', 10000);
	await A.page.waitForTimeout(1200);
	const y = await A.page.evaluate(() => window.__last);
	h.check(Math.abs(y - (await at(A, 'Sleeper'))[1]) < 2e-4, `readers were told, down to the last pose (${y})`);
	const sleeper = await act(A, (s, get, of) => of('Sleeper').uuid);
	await h.eventually(() => act(B, (s, get, of, u) => get(s.objectsGroup).getObjectByProperty('uuid', u)?.position.y, sleeper), (v) => Math.abs(v - 0.25) < 0.03, 'and so was the guest', 5000);

	console.log('5. autosave during the run');
	const save = () => act(A, (s, get) => ({ writes: get(s.autosave.autosaveStatus).writes, dirty: s.autosave.isDirty(), running: get(s.physics.simulating) }));
	const w0 = (await save()).writes; // the wait is 1.5 s here, not 30 (every save sets it anew)
	await act(A, (s, get, of) => { const st = s.autosave.autosaveStatus; st.subscribe((v) => v.debounceMs > 1500 && queueMicrotask(() => st.update((x) => ({ ...x, debounceMs: 1500 })))); of('Box').position.x += 1; });
	await h.eventually(save, (x) => x.running && x.writes > w0 && !x.dirty, 'the run goes on, things lie still: the scene is saved', 15000);
	await A.page.waitForTimeout(1500);
	h.check(!(await save()).dirty, 'and nothing is left to save while nothing moves');
	const last = await at(A, 'Box');
	await A.page.reload();
	await A.page.waitForFunction(() => !!window.__tp?.test?.v1?.autosave && !!window.__tp.test.v1.objectsGroup, null, { timeout: 60000 });
	await A.page.waitForTimeout(1500);
	await A.page.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
	await h.eventually(() => at(A, 'Box'), (p) => near(p, last, 0.005), `a reload brings the box back where it lay (${JSON.stringify(last.map((v) => +v.toFixed(3)))})`, 15000);
	await h.finish(browser);
});
