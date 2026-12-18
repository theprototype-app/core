// AA4: READ-ONLY CURVES IN VR on an EMULATED QUEST (IWER, iwer.cjs). Selected ▸ Curves pins one canvas panel in
// front of you with the selected object's clip: a lane per channel, its curve, its keys and the playhead.
//   O. the entry shows only for one selected object WITH keys; pressing it opens the panel on that object's clip
//   P. playing the clip moves the painted playhead; an edit to the clip (an undoable key) repaints the panel
//   R. the panel writes nothing: the clip is byte-identical after the panel ran
//   C. pressing the entry again closes it (the mesh hides); leaving VR hides it
// The headset feel (where it sits, how it reads at arm's length) is a device check, not this suite's.
// Run: APP_URL=https://localhost:5293/ node tests/e2e/vr-curves-iwer.test.cjs   (SHOTS_DIR=… for the panel image)
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');
const fs = require('fs');
const path = require('path');
const SHOTS = process.env.SHOTS_DIR || '';

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (/** @type {any} */ fn, /** @type {any} */ arg) => page.evaluate(fn, arg);
	const dbg = () => g(() => {
		const d = /** @type {any} */ (window).__vrCurvesDebug;
		return d ? { open: d.open(), visible: d.visible(), target: d.target(), paints: d.paints(), view: d.view() } : null;
	});

	console.log('\n=== O. enter VR, a keyed box and a plain one, Selected ▸ Curves ===');
	h.check(await iwer.installed(page), 'IWER owns navigator.xr before the app boots');
	const st0 = await iwer.enter(page);
	h.check(st0.presenting, `Play presents the IWER session (${JSON.stringify(st0)})`);
	await iwer.pose(page, 'head', [0, 1.6, 0]);
	const ids = await g(async () => {
		const s = window.__tp.test.v1;
		const make = async (/** @type {string} */ name) => {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 400));
			const group = await new Promise((r) => s.objectsGroup.subscribe(r)());
			const box = group.children[group.children.length - 1];
			box.name = name;
			return box;
		};
		const ball = await make('Bouncer');
		const plain = await make('Plain');
		const ap = s.animationPreview;
		const a = ap.addTrack(ball.uuid, 'pos.y', ball);
		ap.updateKey(ball.uuid, a, 0, { t: 0, v: 0, ease: [0.9, 0, 1, 1] });
		ap.updateKey(ball.uuid, a, 1, { t: 1, v: 2 });
		const r = ap.addTrack(ball.uuid, 'rot.y', ball);
		ap.updateKey(ball.uuid, r, 0, { t: 0, v: 0 });
		ap.updateKey(ball.uuid, r, 1, { t: 2, v: 3 });
		ap.updateAnim(ball.uuid, { duration: 2, loop: 'loop' });
		return { ball: ball.uuid, plain: plain.uuid, a };
	});
	await page.waitForFunction(() => !!(/** @type {any} */ (window).__vrCurvesDebug), null, { timeout: 15000 }).catch(() => {});
	const entry = (/** @type {string} */ uuid) =>
		g((u) => {
			const s = window.__tp.test.v1;
			s.objectActions.selectObject(u, false);
			const e = s.vrRadialMenu.findMenuEntry('obj:curves');
			return e ? { group: e.group, label: typeof e.label === 'function' ? e.label() : e.label, visible: e.visible ? e.visible() : true } : null;
		}, uuid);
	const onPlain = await entry(ids.plain);
	h.check(!!onPlain && onPlain.group === 'object' && onPlain.visible === false, `Selected ▸ Curves hides for an object without keys (${JSON.stringify(onPlain)})`);
	const onBall = await entry(ids.ball);
	h.check(!!onBall && onBall.label === 'Curves' && onBall.visible === true, `Selected ▸ Curves shows for the keyed object (${JSON.stringify(onBall)})`);
	const clipJson = () => g((u) => JSON.stringify(window.__tp.test.v1.animationPreview.activeClip(u)), ids.ball);
	const json0 = await clipJson();
	await g(() => window.__tp.test.v1.vrRadialMenu.findMenuEntry('obj:curves').action());
	await iwer.frames(page, 10);
	const d1 = await dbg();
	h.check(!!d1 && d1.open && d1.visible && d1.target === ids.ball, `the panel opens and shows in the headset on the selected object (${JSON.stringify(d1 && { open: d1.open, visible: d1.visible })})`);
	h.check(
		!!d1?.view && d1.view.title === 'Bouncer' && JSON.stringify(d1.view.lanes) === '["Position Y","Rotation Y"]' && JSON.stringify(d1.view.keys) === '[2,2]',
		`it paints a lane per channel with its keys (${JSON.stringify(d1?.view)})`
	);
	const inScene = await g(() => {
		const s = window.__tp.test.v1;
		let scene;
		s.globalScene.subscribe((x) => (scene = x))();
		const m = scene?.getObjectByName('vr-curves-panel');
		return !!m && m.visible;
	});
	h.check(inScene, 'the panel is one mesh at the scene root (local, not replicated)');
	if (SHOTS) {
		const url = await g(() => /** @type {any} */ (window).__vrCurvesDebug.image());
		if (url) fs.writeFileSync(path.join(SHOTS, 'vr-curves-panel.png'), Buffer.from(url.split(',')[1], 'base64'));
	}

	console.log('\n=== P. play moves the playhead, an edit repaints ===');
	await g((u) => window.__tp.test.v1.animationPreview.scrub(u, 0.2), ids.ball);
	await iwer.frames(page, 8);
	await page.waitForTimeout(250);
	await iwer.frames(page, 4);
	const x0 = (await dbg())?.view?.playheadX;
	await g((u) => window.__tp.test.v1.animationPreview.scrub(u, 1.4), ids.ball);
	await page.waitForTimeout(250);
	await iwer.frames(page, 6);
	const x1 = (await dbg())?.view?.playheadX;
	h.check(typeof x0 === 'number' && typeof x1 === 'number' && x1 > x0 + 100, `the playhead follows the clip time (${x0} -> ${x1})`);
	await g((u) => window.__tp.test.v1.animationPreview.play(u), ids.ball);
	await page.waitForTimeout(300);
	await iwer.frames(page, 6);
	const xa = (await dbg())?.view?.playheadX;
	await page.waitForTimeout(500);
	await iwer.frames(page, 6);
	const xb = (await dbg())?.view?.playheadX;
	h.check(typeof xa === 'number' && typeof xb === 'number' && xa !== xb, `while the clip plays the playhead moves (${xa} -> ${xb})`);
	await g((u) => window.__tp.test.v1.animationPreview.stop(u), ids.ball);
	await g(([u, a]) => window.__tp.test.v1.animationPreview.addKey(u, a, 1.5, 1), [ids.ball, ids.a]);
	await page.waitForTimeout(250);
	await iwer.frames(page, 6);
	const d2 = await dbg();
	h.check(JSON.stringify(d2?.view?.keys) === '[3,2]', `a new key repaints the panel (${JSON.stringify(d2?.view?.keys)})`);
	await g(() => window.__tp.test.v1.history.undo());
	await page.waitForTimeout(250);
	await iwer.frames(page, 6);
	h.check(JSON.stringify((await dbg())?.view?.keys) === '[2,2]', 'undo repaints it back');

	console.log('\n=== R. the panel writes nothing ===');
	await iwer.frames(page, 20);
	const json1 = await clipJson();
	h.check(json1 === json0, 'the clip is byte-identical after the panel ran');

	console.log('\n=== C. close ===');
	await g(() => window.__tp.test.v1.vrRadialMenu.findMenuEntry('obj:curves').action());
	await iwer.frames(page, 6);
	const d3 = await dbg();
	h.check(!!d3 && !d3.open && !d3.visible, `pressing Curves again closes the panel (${JSON.stringify(d3 && { open: d3.open, visible: d3.visible })})`);
	await g(() => window.__tp.test.v1.vrRadialMenu.findMenuEntry('obj:curves').action());
	await iwer.frames(page, 6);
	await iwer.exit(page);
	await page.waitForTimeout(800);
	const d4 = await dbg();
	h.check(!d4 || !d4.visible, `leaving VR hides it (${JSON.stringify(d4 && { open: d4.open, visible: d4.visible })})`);

	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
