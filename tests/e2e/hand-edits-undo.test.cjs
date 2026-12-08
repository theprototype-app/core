// Card 141.9903 hand-edits-no-undo-step — a person's own edits, with NO connector loaded: the environment (exposure,
// a sky edit), the scene physics (a three-write gravity scrub) and an object's NAME (the Inspector's name field) each
// leave ONE undo step, and ONE Ctrl+Z puts each back.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const read = (fn, arg) => page.evaluate(fn, arg);
	const depth = () => read(() => { let s = []; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.length; });
	const kinds = () => read(() => { let s = []; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.map((e) => e.kind ?? 'transform'); });
	const gravity = () => read(() => { let s; window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((v) => (s = v))(); return s.gravity; });
	const exposure = () => read(() => { let s; window.__tp.test.v1.environment.environment.subscribe((v) => (s = v))(); return s.exposure; });
	const undoKey = async () => {
		await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
		await page.keyboard.press('ControlOrMeta+z');
	};

	h.check(!(await read(() => !!window.__tp?.test?.v1?.connector?.connected)), 'no connector in this page');
	await read(() => window.__tp.test.v1.history.undoStack.set([]));

	console.log('\n=== 1. scene physics: a gravity scrub is one step ===');
	const g0 = await gravity();
	for (const g of [-5, -4, -3]) {
		await read((v) => window.__tp.test.v1.scenePhysics.setSceneGravity(v), g);
		await page.waitForTimeout(60);
	}
	await h.eventually(depth, (n) => n === 1, 'the scrub leaves ONE undo step', 5000);
	h.check((await kinds())[0] === 'scenephysics', `its kind is scenephysics (${await kinds()})`);
	await undoKey();
	await h.eventually(gravity, (g) => g === g0, `one Ctrl+Z puts gravity back to ${g0}`, 5000);

	console.log('\n=== 2. environment: an exposure change is one step ===');
	await read(() => window.__tp.test.v1.history.undoStack.set([]));
	const e0 = await exposure();
	await read((v) => { const e = window.__tp.test.v1.environment; let s; e.environment.subscribe((x) => (s = x))(); e.setEnvironment(s.preset ?? 'studio', v); }, e0 + 0.7);
	const e1 = await exposure();
	h.check(Math.abs(e1 - (e0 + 0.7)) < 1e-9, `the write changed exposure (${e0} -> ${e1})`);
	await h.eventually(depth, (n) => n === 1, 'the exposure change leaves ONE undo step', 5000);
	h.check((await kinds())[0] === 'environment', `its kind is environment (${await kinds()})`);
	await undoKey();
	await h.eventually(exposure, (x) => Math.abs(x - e0) < 1e-9, `one Ctrl+Z puts exposure back to ${e0}`, 5000);

	console.log('\n=== 3. name: the Inspector name field is one step ===');
	const uuid = await read(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, -4])?.uuid);
	h.check(!!uuid, 'a box to rename');
	await read((u) => window.__tp.test.v1.objectActions.selectObject(u, true), uuid);
	await read(() => window.__tp.test.v1.history.undoStack.set([]));
	const nameOf = () => read((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', u)?.name; }, uuid);
	const n0 = await nameOf();
	const field = page.locator('input#name');
	await field.waitFor({ state: 'visible', timeout: 10000 });
	await field.fill('Hand named');
	await field.press('Enter');
	await field.evaluate((el) => el.blur());
	await h.eventually(nameOf, (n) => n === 'Hand named', 'the field renamed it', 5000);
	await h.eventually(depth, (n) => n === 1, 'the rename leaves ONE undo step', 5000);
	await undoKey();
	await h.eventually(nameOf, (n) => n === n0, `one Ctrl+Z puts the name back to "${n0}"`, 5000);

	await h.finish(browser);
});
