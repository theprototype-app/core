// A MODEL'S FACE (shape keys: a blink, a snarl) STAYS WITH IT, with a second person in the session:
//   1. a model file with two shapes: both people have them; the Inspector shows a Face slider, no Character section;
//   2. the AI holds a blink by path (update_objects set {"face.blink": 1}), both people see it; one undo step, and redo;
//   3. create_bones with an opened mouth: both shapes are still there, the same size and still held, for both people;
//   4. a late joiner, and a save opened in a fresh tab, have the shapes, held;
//   5. undo the bones: the plain model has both shapes again; redo: bones and shapes;
//   6. a face CLIP goes through the bones step and plays for both; a held shape stays under it;
//   7. a page reload brings it back from this device.
// Counterfactual: before this branch the bones step drops every shape and update_objects knows no face paths.
// Run: APP_URL='https://localhost:5612/' node tests/e2e/face-shapes.test.cjs
const h = require('./helpers.cjs');
const { snout, place, facts } = require('./faceFixtures.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const short = (v, n = 300) => JSON.stringify(v ?? null).slice(0, n);

const BONES = [{ name: 'head', head: [0, 0, 0], tail: [2, 0, 0] }, { name: 'jaw', parent: 'head', head: [1, -0.05, 0], tail: [2, -0.1, 0] }];
const MOUTH = { bone: 'jaw', corner: [1.2, 0, 0], lip: [2, 0, 0] };

const both = (f) => Math.abs((f?.shapes.blink?.max ?? 0) - 0.05) < 1e-3 && Math.abs((f?.shapes.snarl?.max ?? 0) - 0.08) < 1e-3;
const held = (f, w = 1) => both(f) && Math.abs(f.shapes.blink.w - w) < 1e-3 && Math.abs(f.shapes.blink.drawn - 0.05 * w) < 2e-3;
/** the smallest and largest weight of each shape over a while */
const range = (page, uuid, ms = 3500) =>
	page.evaluate(async ({ uuid, ms }) => {
		let mesh = null;
		window.__tp.test.v1.objectsGroup.subscribe((g) => g?.getObjectByProperty('uuid', uuid)?.traverse((o) => o.morphTargetInfluences?.length && (mesh = o)))();
		const lo = [1, 1], hi = [0, 0], t0 = performance.now();
		while (performance.now() - t0 < ms) { mesh?.morphTargetInfluences.forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); }); await new Promise(requestAnimationFrame); }
		return { lo, hi };
	}, { uuid, ms });

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } }), h.setupPage(browser, 'B')]);
	await h.connect(B, A);
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	const people = [[A.page, 'A'], [B.page, 'B']];
	await installProvider(A.page, [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }]);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const history = (what) => A.page.evaluate((w) => window.__tp.test.v1.history[w](), what);

	console.log('\n=== 1. a model file with a face ===');
	const uuid = await place(A.page, snout(false), 'Snout');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), both, '1. ' + who + ' has both shapes', 30000);
	await A.page.evaluate((u) => { const s = window.__tp.test.v1; s.objectActions.selectObject(u); s.inspectorClose.set(false); s.sidebars.toggleSidebar('right', true); s.showSidebar('properties', { focus: true }); }, uuid);
	await h.eventually(() => A.page.evaluate(() => [...document.querySelectorAll('#face-section option')].map((o) => o.value).join()), (v) => v === 'blink,snarl', '1. the Inspector offers both under Face', 20000);
	h.check((await A.page.locator('#character-section').count()) === 0, '1. and no Character section');

	console.log('\n=== 2. the AI holds a blink ===');
	const listed = await ex('list_scene', { describe: uuid });
	h.check(/face\.blink/.test(JSON.stringify(listed ?? '')), '2. list_scene {describe} lists face.blink');
	const set = await ex('update_objects', { updates: [{ uuid, set: { 'face.blink': 1 } }] });
	h.check(!/"errors"|"error"/.test(JSON.stringify(set)), '2. update_objects set face.blink: ' + short(set));
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f), '2. ' + who + ' sees the lid move', 15000);
	const wrong = await ex('update_objects', { updates: [{ uuid, set: { 'face.wink': 1 } }] });
	h.check(/face\.wink/.test(JSON.stringify(wrong)), '2. a shape it does not have is told: ' + short(wrong));
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f, 0), '2. ' + who + ': one undo opens the eye', 15000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => held(f), '2. ' + who + ': redo closes it', 15000);

	console.log('\n=== 3. bones and an opened mouth ===');
	const boned = await ex('create_bones', { object: uuid, bones: BONES, mouth: MOUTH });
	h.check(boned?.ok === true && boned.mouth === 'cut', '3. create_bones {mouth}: ' + short(boned));
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 2 && held(f), '3. ' + who + ' has bones, both shapes and the held blink', 30000);

	console.log('\n=== 4. a late joiner and a save ===');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => facts(C.page, uuid), (f) => f?.bones === 2 && held(f), '4. the late joiner has them, held', 60000);
	await C.ctx.close();
	const payload = await A.page.evaluate(() => JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('face', { thumbnail: false })));
	const L = await h.setupPage(browser, 'L');
	await L.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(JSON.parse(p)), payload);
	await h.eventually(() => facts(L.page, uuid), (f) => f?.bones === 2 && held(f), '4. the save opens with them, held', 30000);
	await L.ctx.close();

	console.log('\n=== 5. undo and redo of the bones ===');
	await history('undo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 0 && both(f), '5. ' + who + ': undo, the plain model has both shapes', 20000);
	await history('redo');
	for (const [p, who] of people) await h.eventually(() => facts(p, uuid), (f) => f?.bones === 2 && both(f), '5. ' + who + ': redo, bones and both shapes', 20000);

	console.log('\n=== 6. a face clip ===');
	const clip = await place(A.page, snout(true), 'Talker');
	h.check(await A.page.evaluate((u) => window.__tp.test.v1.animatedImports.localFace(u, 'here', { snarl: 1 }), clip), '6. premise: A shows a snarl on this screen only');
	const clipBones = await ex('create_bones', { object: clip, bones: BONES });
	h.check(clipBones?.ok === true, '6. a model with only a face clip may get bones: ' + short(clipBones));
	for (const [p, who] of people) await h.eventually(() => facts(p, clip), (f) => f?.bones === 2 && both(f) && f.clips.includes('Face'), '6. ' + who + ' has bones, shapes and the clip', 30000);
	for (const [p, who] of people) h.check((await facts(p, clip)).shapes.snarl.w === 0, '6. the snarl of one screen is not in the new model, for ' + who);
	await A.page.evaluate((u) => window.__tp.test.v1.animatedImports.setAnimationState(u, { clip: 'Face', playing: true, speed: 1 }), clip);
	await h.eventually(() => range(B.page, clip, 2500), (r) => r.hi[0] > 0.6 && r.hi[1] > 0.6 && r.lo[0] < 0.3, '6. it plays for B', 20000);
	const a = await range(A.page, clip);
	h.check(a.hi[0] > 0.6 && a.hi[1] > 0.6, '6. and for A: ' + short(a));
	await ex('update_objects', { updates: [{ uuid: clip, set: { 'face.snarl': 0.5 } }] });
	await h.eventually(() => range(B.page, clip, 2500), (r) => r.lo[1] >= 0.499 && r.hi[1] > 0.6 && r.hi[0] > 0.6, '6. a held snarl stays under the playing clip, for B', 20000);

	console.log('\n=== 7. a page reload ===');
	await A.page.evaluate(async () => { const m = window.__tp.test.v1.autosave; await m.saveNow(); for (let i = 0; i < 150 && (m.isSaving() || m.isDirty()); i++) await new Promise((r) => setTimeout(r, 200)); });
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, uuid), (f) => f?.bones === 2 && held(f), '7. it is back with bones, shapes and the held blink', 40000);

	await h.finish(browser);
});
