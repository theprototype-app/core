// Joint edits respect the object lock. Two peers: H owns object A, E holds object B, and a joint ties
// them. H selecting A must not edit or delete that joint (the Inspector row is read-only, the menu's
// Detach keeps it and says so); once E lets B go, the row works again. The connected AI already refused.
const h = require('./helpers.cjs');

const joints = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.joints.sceneJoints.subscribe((j) => r(j))()));
const toasts = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.toastStore.subscribe((t) => r(t.map((x) => (typeof x === 'string' ? x : x.text))))()));

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H', { context: { viewport: { width: 1600, height: 1000 } } });
	const E = await h.setupPageQuiet(browser, 'E', [H]);
	await h.connect(E, H);

	const ids = await H.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const out = [];
		for (let i = 0; i < 2; i++) {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 400));
			s.objectActions.deselectObject();
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			out.push(g.children[g.children.length - 1].uuid);
		}
		s.joints.createJoint('fixed', out[0], out[1]);
		return out;
	});
	const [A, B] = ids;
	await h.eventually(() => joints(E.page), (j) => j.length === 1, 'E has the joint');

	await E.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), B);
	await h.eventually(() => H.page.evaluate((u) => window.__tp.test.v1.lockHeld.holderNow(u), B), (v) => v === E.id, 'H sees E holding B');
	await H.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), A);
	await h.eventually(() => H.page.evaluate(() => !!document.querySelector('#physics-joints .physics-joint[data-held] .physics-joint-delete')), (v) => v, 'the joint row on A is marked held');
	await H.page.evaluate(() => document.querySelector('#physics-joints .physics-joint-delete').click());
	h.check((await joints(H.page)).length === 1, 'pressing delete on a held row removes nothing');

	const n = await H.page.evaluate((u) => window.__tp.test.v1.joints.detachJoints([u]), A);
	h.check(n === 0 && (await joints(H.page)).length === 1, `Detach keeps the joint (${n} removed)`);
	h.check((await toasts(H.page)).some((t) => /someone else is editing/.test(t)), 'and says why');
	h.check((await joints(E.page)).length === 1, 'E still has it');

	await E.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await h.eventually(() => H.page.evaluate((u) => window.__tp.test.v1.lockHeld.holderNow(u), B), (v) => !v, 'E let B go');
	await h.eventually(() => H.page.evaluate(() => !!document.querySelector('#physics-joints .physics-joint[data-held]')), (v) => !v, 'the row is editable again');
	await H.page.evaluate(() => document.querySelector('#physics-joints .physics-joint-delete').click());
	await h.eventually(() => joints(E.page), (j) => j.length === 0, 'delete now removes it for both');

	await h.finish(browser);
});
