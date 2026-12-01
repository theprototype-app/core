// Phase 171: the object list marks hidden objects with a persistent eye-slash
// icon (the eye toggle only shows on hover), so hidden rows read at a glance.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	await A.page.locator('p[title="Object list (O)"]').click();
	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		window.__box = g.children[g.children.length - 1].uuid;
	});
	await A.page.waitForTimeout(400);

	const markers = () => A.page.locator('#object-list .hidden-marker').count();
	const before = await markers();

	await A.page.evaluate(() => window.__tp.test.v1.objectActions.toggleObjectVisibility(window.__box));
	await A.page.waitForTimeout(300);
	const afterHide = await markers();

	await A.page.evaluate(() => window.__tp.test.v1.objectActions.toggleObjectVisibility(window.__box));
	await A.page.waitForTimeout(300);
	const afterShow = await markers();

	h.check(before === 0, 'no hidden markers when everything is visible');
	h.check(afterHide >= 1, 'hiding an object shows a persistent hidden marker in its row');
	h.check(afterShow === 0, 'showing it again clears the marker');

	// ---- mac-ui-leads-1: the marker follows `visible` by EVERY path, not only the facade call ----
	// The row reads one signal (sceneStore.visibilityRevision) that every path bumps. Each path gets
	// its own row here, checked on THIS box's row (rows carry id=uuid) and polled, not slept.
	const uuid = await A.page.evaluate(() => window.__box);
	const rowMarked = (P) => P.page.locator(`[id="${uuid}"] .hidden-marker`).count().then((n) => n > 0);
	const waitMarked = async (P, want, ms = 5000) => {
		const end = Date.now() + ms;
		let got = await rowMarked(P);
		while (got !== want && Date.now() < end) {
			await P.page.waitForTimeout(100);
			got = await rowMarked(P);
		}
		return got === want;
	};
	const isVisible = (P) =>
		P.page.evaluate((id) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return g.getObjectByProperty('uuid', id)?.visible;
		}, uuid);

	// 1. the row's OWN eye button (the user's path: hover the row, click Hide / Show)
	const row = A.page.locator(`[id="${uuid}"]`).first();
	await row.hover();
	await row.locator('button.obj-act[title="Hide"]').click();
	h.check((await isVisible(A)) === false && (await waitMarked(A, true)), 'own eye: clicking the row\'s Hide marks the row hidden');
	// the row's one eye button, whatever its title says (a stale "Hide" would make a missing title flip a
	// 30 s click timeout instead of a FAIL row; the title is checked on its own)
	const eye = row.locator('button.obj-act').first();
	await row.hover();
	h.check((await eye.getAttribute('title')) === 'Show', 'own eye: the hidden row\'s eye button offers Show');
	await eye.click();
	h.check((await isVisible(A)) === true && (await waitMarked(A, false)), 'own eye: clicking Show clears the marker');

	// 2. UNDO / REDO of a hide (the history replay sets `visible` directly, no poke)
	await A.page.evaluate((id) => window.__tp.test.v1.objectActions.toggleObjectVisibility(id), uuid);
	h.check(await waitMarked(A, true), 'undo premise: hidden and marked');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check((await isVisible(A)) === true && (await waitMarked(A, false)), 'undo: undoing the hide clears the marker');
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	h.check((await isVisible(A)) === false && (await waitMarked(A, true)), 'redo: redoing the hide brings the marker back');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check((await isVisible(A)) === true && (await waitMarked(A, false)), 'undo again: visible and unmarked');

	// 3. a FLOW node: Visibility(on=false) -> Object Selector(box). The effect rewrites `visible` every frame.
	await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		s.objectActions.deselectObject();
		s.setActiveGraph(s.SCENE_GRAPH);
		await new Promise((r) => setTimeout(r, 300));
		s.flowNodes.set([
			{ id: 'vis', type: 'visibility', position: { x: 0, y: 0 }, data: { type: 'visibility', on: false }, class: 'w-[150px]' },
			{ id: 'selBox', type: 'objectselector', position: { x: 220, y: 0 }, data: { type: 'objectselector', selected: id }, class: 'w-[150px]' }
		]);
		s.flowEdges.set([{ id: 'e-vis-selBox', source: 'vis', target: 'selBox' }]);
	}, uuid);
	h.check((await waitMarked(A, true)) && (await isVisible(A)) === false, 'flow: a Visibility node hiding the box marks its row');
	await A.page.evaluate(() => window.__tp.test.v1.nodesHandler.updateFlowNodeData('vis', { on: true }));
	h.check((await waitMarked(A, false)) && (await isVisible(A)) === true, 'flow: the node showing it again clears the marker');
	await A.page.evaluate(() => window.__tp.test.v1.nodesHandler.updateFlowNodeData('vis', { on: false }));
	h.check(await waitMarked(A, true), 'flow: hidden by the node again, marked again');
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.flowEdges.set([]);
		s.flowNodes.set([]);
	});
	h.check((await waitMarked(A, false)) && (await isVisible(A)) === true, 'flow: removing the node hands the box back visible, marker cleared');

	// 4. a PEER: B hides the box (objectParameters 'visible'); A's row follows with no local action
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(
		() =>
			B.page.evaluate((id) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return !!g?.getObjectByProperty('uuid', id);
			}, uuid),
		(v) => v === true,
		'peer premise: the box reached B',
		20000
	);
	await B.page.evaluate((id) => window.__tp.test.v1.objectActions.toggleObjectVisibility(id), uuid);
	h.check((await waitMarked(A, true, 10000)) && (await isVisible(A)) === false, 'peer: B hiding the box marks A\'s row');
	await B.page.evaluate((id) => window.__tp.test.v1.objectActions.toggleObjectVisibility(id), uuid);
	h.check((await waitMarked(A, false, 10000)) && (await isVisible(A)) === true, 'peer: B showing it clears A\'s marker');

	await h.finish(browser);
});
