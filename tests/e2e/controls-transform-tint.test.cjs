// Phase 151: the 1/2/3 shortcuts drive the toolbar transform tint (via the
// shared transformMode store), and pressing the active mode again steps to the
// all-in-one gizmo, then deselects + detaches it (103 H7 row 8 triple switch). Toolbar setter
// and keyboard stay in sync.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	await A.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		window.__box = g.children[g.children.length - 1];
		window.__tp.test.v1.objectActions.selectObject(window.__box.uuid);
	});
	await A.page.waitForTimeout(300);

	const read = () =>
		A.page.evaluate(() => {
			let tm; window.__tp.test.v1.transformMode.subscribe((v) => (tm = v))();
			let tc; window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			const cls = (t) => {
				// lucide <svg> icons: className is an SVGAnimatedString — read the attribute
				const el = document.querySelector(`p[title="${t}"] svg`);
				return el ? el.getAttribute('class') ?? '' : '';
			};
			return {
				mode: tm,
				gizmoMode: tc && tc.mode,
				attached: !!(tc && tc.object),
				moveOn: cls('Move (1)').includes('text-accent'),
				rotateOn: cls('Rotate (2)').includes('text-accent'),
				scaleOn: cls('Scale (3)').includes('text-accent')
			};
		});

	// start in Rotate so Move is NOT already the active tint
	await A.page.keyboard.press('2');
	await A.page.waitForTimeout(150);
	let s = await read();
	h.check(s.mode === 'rotate' && s.gizmoMode === 'rotate' && s.rotateOn && !s.moveOn, 'pressing 2 tints Rotate + sets the gizmo mode');

	// pressing 1 now tints Move (the keyboard path drives the tint — the 151 fix)
	await A.page.keyboard.press('1');
	await A.page.waitForTimeout(150);
	s = await read();
	h.check(s.mode === 'translate' && s.gizmoMode === 'translate' && s.moveOn && !s.rotateOn, 'pressing 1 tints Move via the keyboard');
	h.check(s.attached, 'the gizmo stays attached when only the mode changes');

	// pressing 1 AGAIN (active mode): 103 H7 row 8's TRIPLE SWITCH -- the tool's handles -> all in one (still attached,
	// Move still tinted) -> hidden. The test predated it and read the second press as the hide (red 5/1 on the base;
	// the test, sweep-2), so the hide is the THIRD press now
	await A.page.keyboard.press('1');
	await A.page.waitForTimeout(200);
	s = await read();
	h.check(s.attached && s.moveOn, 'pressing the active mode again shows all handles in one (row 8): still attached, Move still tinted');
	await A.page.keyboard.press('1');
	await A.page.waitForTimeout(200);
	s = await read();
	h.check(!s.attached && !s.moveOn, 'pressing it a third time detaches the gizmo + clears the tint (done)');

	// toolbar setter + shortcut share the mode
	await A.page.evaluate(() => {
		window.__tp.test.v1.objectActions.selectObject(window.__box.uuid);
		window.__tp.test.v1.objectActions.setTransformMode('scale');
	});
	await A.page.waitForTimeout(150);
	s = await read();
	h.check(s.mode === 'scale' && s.scaleOn, 'the toolbar setter tints Scale');
	await A.page.keyboard.press('2');
	await A.page.waitForTimeout(150);
	s = await read();
	h.check(s.mode === 'rotate' && s.rotateOn && !s.scaleOn, 'keyboard + toolbar share one mode (back to Rotate)');

	await h.finish(browser);
});
