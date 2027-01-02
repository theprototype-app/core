// A MODULE GIVES A PERSON'S MODEL A FACE (api.setShapes, api.holdFace), with a second person in the session:
//   1. who may: an official module, on the selected model, not a viewer's, not one somebody else holds; nothing changes otherwise;
//   2. a shape written into a model with a face and a clip: both people have it, the old shapes and the clip stay; one undo step, redo;
//   3. a plain model with a colour the person gave it: both people get the shape and the colour; undo gives the plain one back;
//   4. a face shown here only: A sees it, B does not, no row is written, it goes with the module;
//   5. a face that is kept: both see it, one undo step for a whole drag;
//   6. an undo of the shapes waits while somebody else holds the model;
//   7. a page reload brings the shapes back.
// Run: APP_URL='https://localhost:5612/' node tests/e2e/face-module-api.test.cjs
const h = require('./helpers.cjs');
const { snout, place, facts } = require('./faceFixtures.cjs');
const short = (v, n = 300) => JSON.stringify(v ?? null).slice(0, n);

/** a call of module `id` in the page: `fn` = setShapes | holdFace, its shapes given as [name, how far the upper side rises] */
const call = (page, id, uuid, what, more = {}) =>
	page.evaluate(async ({ id, uuid, what, more }) => {
		const s = window.__tp.test.v1;
		const mods = (window.__mods ??= {});
		if (!mods[id]) {
			const ends = [];
			mods[id] = { api: s.sdkModels.sdkModels({ moduleId: id, onDispose: (f) => ends.push(f) }), end: () => (ends.forEach((f) => f()), delete mods[id]) };
		}
		if (more.unload) return mods[id].end();
		const { api } = mods[id];
		try {
			if (what === 'holdFace') return await api.holdFace(uuid, more.weights, { keep: more.keep });
			let root = null;
			s.objectsGroup.subscribe((g) => (root = g.getObjectByProperty('uuid', uuid)))();
			let mesh = null;
			root.traverse((o) => o.isMesh && (mesh ??= o));
			const p = mesh.geometry.attributes.position;
			const shapes = more.shapes.map(([name, by]) => ({ name, position: Float32Array.from({ length: p.count * 3 }, (_, i) => (i % 3 === 1 && p.getY((i - 1) / 3) > 0.1 ? by : 0)) }));
			const t = performance.now();
			const r = await api.setShapes(uuid, [{ mesh: mesh.name, shapes }]);
			return { ...r, ms: Math.round(performance.now() - t) };
		} catch (error) {
			return { error: error.message };
		}
	}, { id, uuid, what, more });
const select = (page, uuid) => page.evaluate((u) => { const s = window.__tp.test.v1; let o = null; s.objectsGroup.subscribe((g) => (o = u ? g.getObjectByProperty('uuid', u) : null))(); s.selectedObject.set(o); s.selectedObjects.set(o ? [u] : []); }, uuid);
const official = (page, ids) => page.evaluate((x) => window.__tp.test.v1.userModules.officialModuleIds.set(x), ids);
const steps = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((l) => r(l.length))()));
const shape = (f, name, max, w = 0) => !!f && Math.abs((f.shapes[name]?.max ?? 0) - max) < 1e-3 && Math.abs(f.shapes[name].w - w) < 0.02;
const colour = (page, uuid) => page.evaluate((u) => { let c = ''; window.__tp.test.v1.objectsGroup.subscribe((g) => g.getObjectByProperty('uuid', u)?.traverse((o) => o.isMesh && (c = o.material.color.getHexString())))(); return c; }, uuid);
const pause = (page) => page.waitForTimeout(2100); // calls are two seconds apart

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } }), h.setupPage(browser, 'B')]);
	await h.connect(B, A);
	const people = [[A.page, 'A'], [B.page, 'B']];
	const history = (what) => A.page.evaluate((w) => window.__tp.test.v1.history[w](), what);
	const hold = (on, uuid) => A.page.evaluate(({ on, uuid }) => window.__tp.test.v1.lockedObjects.update((l) => (on ? [...l, ['somebody', uuid]] : l.filter((x) => x[0] !== 'somebody'))), { on, uuid });
	const add = (uuid, shapes, id = 'faces') => call(A.page, id, uuid, 'setShapes', { shapes });

	console.log('\n=== 1. who may ===');
	const uuid = await place(A.page, snout(true), 'Snout');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => !!f?.shapes.snarl && f.clips.includes('Face'), '1. premise: ' + who + ' has the model', 30000);
	await select(A.page, uuid);
	h.check(/official/.test((await add(uuid, [['wink', 0.1]])).error), '1. a module that is not official may not');
	await official(A.page, ['faces']);
	await select(A.page, null);
	h.check(/select/.test((await add(uuid, [['wink', 0.1]])).error), '1. nor on a model nobody selected');
	await select(A.page, uuid);
	await hold(true, uuid);
	h.check(/another person/.test((await add(uuid, [['wink', 0.1]])).error), '1. nor on one somebody else holds');
	h.check((await call(A.page, 'faces', uuid, 'holdFace', { weights: { blink: 1 }, keep: true })) === false, '1. nor keep a face on it');
	await hold(false, uuid);
	const role = (r) => A.page.evaluate((r) => window.__tp.test.v1.cloudHooks.rolesInfo.set(r && { myId: 'a', myRole: r, amAdmin: false, order: [], roleOf: () => 'editor' }), r);
	await role('viewer');
	h.check(/only view/.test((await add(uuid, [['wink', 0.1]])).error), '1. nor for somebody who may only look');
	await role(null);
	h.check(/further/.test((await add(uuid, [['wink', 50]])).error), '1. nor throw its points far away');
	h.check(!(await facts(A.page, uuid)).shapes.wink, '1. and the model is as it was');

	console.log('\n=== 2. a shape for a model with a face and a clip ===');
	await pause(A.page);
	const n = await steps(A.page);
	const got = await add(uuid, [['wink', 0.1]]);
	h.check(short(got.shapes) === short(['blink', 'snarl', 'wink']), '2. it is written: ' + short(got));
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => shape(f, 'wink', 0.1) && Math.abs(f.shapes.blink.max - 0.05) < 1e-3 && f.clips.includes('Face'), '2. ' + who + ' has it, the old shapes and the clip', 30000);
	h.check((await steps(A.page)) === n + 1, '2. one undo step');
	h.check(/two seconds/.test((await add(uuid, [['wink', 0.1]])).error), '2. the next one waits');
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => !!f?.shapes.blink && !f.shapes.wink, '2. ' + who + ': undo', 20000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => shape(f, 'wink', 0.1), '2. ' + who + ': redo', 20000);

	console.log('\n=== 3. a plain model in a colour of its own ===');
	const plain = await place(A.page, snout(false, false), 'Plain');
	await h.eventually(() => facts(B.page, plain), (f) => !!f, '3. premise: B has it', 30000);
	await A.page.evaluate((u) => window.__tp.test.v1.objectsGroup.subscribe((g) => g.getObjectByProperty('uuid', u).traverse((o) => o.isMesh && (o.material.color.set('#c02010'), (o.material.userData.tpEdited = true))))(), plain);
	await select(A.page, plain);
	await pause(A.page);
	const first = await add(plain, [['blink', 0.05]]);
	h.check(short(first.shapes) === short(['blink']), '3. it has its first shape: ' + short(first));
	for (const [p, who] of people) {
		await h.eventually(() => facts(p, plain), (f) => shape(f, 'blink', 0.05), '3. ' + who + ' has the shape', 30000);
		h.check((await colour(p, plain)) === 'c02010', '3. ' + who + ' has the colour (' + (await colour(p, plain)) + ')');
	}
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, plain), (f) => !!f && !f.shapes.blink, '3. ' + who + ': undo, the plain model', 20000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, plain), (f) => shape(f, 'blink', 0.05), '3. ' + who + ': redo', 20000);

	console.log('\n=== 4. a face shown here only ===');
	const show = (weights, keep = false) => call(A.page, 'faces', plain, 'holdFace', { weights, keep });
	h.check((await show({ nothing: 1 })) === false && (await show({ blink: NaN })) === false, '4. only names it has, only numbers');
	h.check((await show({ blink: 0.7 })) === true, '4. it is shown');
	await h.eventually(() => facts(A.page, plain), (f) => shape(f, 'blink', 0.05, 0.7) && !Object.keys(f.held).length, '4. A sees it, and no row holds it', 5000);
	await B.page.waitForTimeout(1500);
	h.check(shape(await facts(B.page, plain), 'blink', 0.05, 0), '4. B does not');
	const written = await A.page.evaluate(async (u) => {
		const s = window.__tp.test.v1;
		let root = null;
		s.objectsGroup.subscribe((g) => (root = g.getObjectByProperty('uuid', u)))();
		const b = await s.fileHandler.gltfBytesFor([root], { binary: true });
		const json = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 20, new DataView(b).getUint32(12, true))));
		return json.meshes.map((m) => m.weights ?? null);
	}, plain);
	h.check(written.length > 0 && written.every((w) => w && w.every((x) => x === 0)), '4. an export does not write it: ' + short(written));
	await h.eventually(() => facts(A.page, plain), (f) => shape(f, 'blink', 0.05, 0.7), '4. and it is still shown after that', 5000);
	await show({ blink: 0.2 });
	await h.eventually(() => facts(A.page, plain), (f) => shape(f, 'blink', 0.05, 0.2), '4. it can go back down', 5000);
	await call(A.page, 'faces', plain, '', { unload: true });
	await h.eventually(() => facts(A.page, plain), (f) => shape(f, 'blink', 0.05, 0), '4. it goes with the module', 5000);

	console.log('\n=== 5. a face that is kept ===');
	const before = await steps(A.page);
	for (const w of [0.1, 0.3, 0.5, 0.8, 1]) await show({ blink: w }, true);
	for (const [p, who] of people) await h.eventually(() => facts(p, plain), (f) => shape(f, 'blink', 0.05, 1) && f.held.blink === 1, '5. ' + who + ' sees it', 10000);
	await A.page.waitForTimeout(1300);
	h.check((await steps(A.page)) === before + 1, '5. one undo step for the drag');
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, plain), (f) => shape(f, 'blink', 0.05, 0), '5. ' + who + ': undo', 10000);

	console.log('\n=== 6. an undo while somebody else holds it ===');
	await hold(true, plain);
	await history('undo');
	await A.page.waitForTimeout(500);
	h.check(shape(await facts(A.page, plain), 'blink', 0.05), '6. the shapes stay');
	await hold(false, plain);

	console.log('\n=== 7. a page reload ===');
	await A.page.evaluate(async () => { const m = window.__tp.test.v1.autosave; await m.saveNow(); for (let i = 0; i < 150 && (m.isSaving() || m.isDirty()); i++) await new Promise((r) => setTimeout(r, 200)); });
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, uuid), (f) => shape(f, 'wink', 0.1) && f.clips.includes('Face'), '7. the wink is back, with the clip', 40000);
	await h.eventually(() => facts(A.page, plain), (f) => shape(f, 'blink', 0.05), '7. and the plain one\'s blink', 20000);
	h.check((await colour(A.page, plain)) === 'c02010', '7. in its colour');

	await h.finish(browser);
});
