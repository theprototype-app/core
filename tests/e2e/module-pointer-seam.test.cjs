// The pointer seam (core modulePointer.js; the vector tools ride it).
// 2.0 removed the module api members for it (registerPointerHandler, onClickMiss, onPlayMode,
// inGame: no module called them), so this drives the core registry through the test hooks.
//   1. in Interact a REAL mouse press-drag-release reaches down/move/up, the hit names the
//      box under the press, and a claimed drag does NOT orbit the camera; the counterfactual
//      (the same drag, handler not claiming) DOES orbit
//   2. in Play the press reaches the handler with mode 'play' (no carry, no tap)
//   5. api.camera() (still on the module api) is the camera the user looks through
//   6. the disposer removes the handler: the drag orbits again
const h = require('./helpers.cjs');

const camPos = (page) =>
	page.evaluate(() => {
		let c;
		window.__tp.test.v1.globalCamera.subscribe((v) => (c = v))();
		return c.position.toArray();
	});
const moved = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const seam = (page) => page.evaluate(() => ({ ...window.__ptr, api: undefined }));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;

	// a box at the origin to press on
	const boxUuid = await page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1100));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const box = g.children[g.children.length - 1];
		box.userData.physics = { mode: 'static' };
		box.position.set(0, 0.5, 0);
		s.objectActions.deselectObject();
		return box.uuid;
	});
	await page.evaluate(async () => {
		window.__ptr = { downs: [], moves: 0, ups: 0, claim: true };
		window.__ptrOff = window.__tp.test.v1.modulePointer.registerModulePointer(
			{
				down: (hit, ctx) => {
					window.__ptr.downs.push({ uuid: hit?.uuid ?? null, mode: ctx.mode, ray: !!ctx.ray?.ray });
					return window.__ptr.claim;
				},
				move: () => window.__ptr.moves++,
				up: () => window.__ptr.ups++
			},
			{ modes: ['interact', 'play'] }
		);
		await window.__tp.test.v1.moduleSDK.initModules([
			{
				id: 'ptrseam',
				name: 'Pointer seam test',
				version: '1.0.0',
				description: 'holds the api for the camera row',
				sdk: 2,
				register(api) {
					window.__ptr.api = api;
				}
			}
		]);
	});
	await page.waitForTimeout(400);
	let st = await seam(page);

	console.log('\n=== 1. Interact: a claimed press-drag-release ===');
	await page.evaluate(() => window.__tp.test.v1.objectActions.setEditorMode('interact'));
	await page.waitForTimeout(300);
	const onBox = await h.projectPoint(page, [0, 0.5, 0]);
	const at = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [onBox.x, onBox.y]);
	h.check(at === 'CANVAS', `premise: the box's pixel is the canvas (${at})`);
	const drag = async (x, y) => {
		const before = await camPos(page);
		await page.mouse.move(x, y);
		await page.mouse.down();
		for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 25, y + i * 6);
		await page.mouse.up();
		await page.waitForTimeout(400);
		return moved(before, await camPos(page));
	};
	const claimedOrbit = await drag(onBox.x, onBox.y);
	st = await seam(page);
	h.check(st.downs.length === 1 && st.downs[0].mode === 'interact' && st.downs[0].ray, `down reached the handler in Interact with a ray (${JSON.stringify(st.downs[0])})`);
	h.check(st.downs[0].uuid === boxUuid, `the hit names the box under the press (${st.downs[0].uuid === boxUuid})`);
	h.check(st.moves >= 6 && st.ups === 1, `the drag and the release came to it (moves ${st.moves}, ups ${st.ups})`);
	h.check(claimedOrbit < 0.01, `a CLAIMED drag does not orbit the camera (moved ${claimedOrbit.toFixed(3)})`);
	await page.evaluate(() => (window.__ptr.claim = false));
	const movesBefore = st.moves;
	const freeOrbit = await drag(onBox.x - 200, onBox.y - 100);
	st = await seam(page);
	h.check(freeOrbit > 0.2, `COUNTERFACTUAL: the same drag unclaimed orbits the camera (moved ${freeOrbit.toFixed(2)})`);
	h.check(st.moves === movesBefore && st.ups === 1, `...and an unclaimed gesture sends no move/up (moves ${movesBefore} -> ${st.moves}, ups ${st.ups})`);

	console.log('\n=== 5. camera() ===');
	h.check(await page.evaluate(() => { let c; window.__tp.test.v1.globalCamera.subscribe((v) => (c = v))(); return window.__ptr.api.camera() === c; }), 'api.camera() is the camera the user looks through');

	console.log('\n=== 2. Play: the press ===');
	await page.evaluate(() => (window.__ptr.claim = true));
	await page.locator('#play-button').click();
	await h.eventually(() => page.evaluate(() => new Promise((r) => window.__tp.test.v1.isLocked.subscribe((v) => r(v))())), (v) => v === true, 'premise: Play is entered', 6000);
	const downs0 = (await seam(page)).downs.length;
	await page.evaluate(() => {
		const c = document.querySelector('canvas');
		const r = c.getBoundingClientRect();
		const o = { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerType: 'mouse', pointerId: 7 };
		c.dispatchEvent(new PointerEvent('pointerdown', o));
		window.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: o.clientX + 20 }));
		window.dispatchEvent(new PointerEvent('pointerup', o));
	});
	await page.waitForTimeout(300);
	st = await seam(page);
	h.check(st.downs.length === downs0 + 1 && st.downs[st.downs.length - 1].mode === 'play', `a Play press reaches the handler with mode 'play' (${JSON.stringify(st.downs[st.downs.length - 1])})`);
	h.check(await page.evaluate(() => window.__tp.test.v1.playInteract.playInteractDebug?.().lastUp ?? 'module') === 'module', 'the claimed Play release is the module\'s (no tap, no carry)');
	await h.leavePlay(A);
	await h.eventually(() => page.evaluate(() => new Promise((r) => window.__tp.test.v1.isLocked.subscribe((v) => r(v))())), (v) => v === false, 'premise: Play is left', 6000);

	console.log('\n=== 6. the disposer takes the handler down ===');
	await page.evaluate(() => window.__ptrOff());
	await page.evaluate(() => window.__tp.test.v1.objectActions.setEditorMode('interact'));
	await page.waitForTimeout(300);
	const d0 = (await seam(page)).downs.length;
	const after = await drag(onBox.x, onBox.y);
	h.check((await seam(page)).downs.length === d0 && after > 0.2, `no handler hears the press and the drag orbits again (moved ${after.toFixed(2)})`);
	const seamDbg = await page.evaluate(() => window.__tp.test.v1.modulePointer?.modulePointerDebug?.() ?? null);
	if (seamDbg) h.check(seamDbg.handlers === 0, `the pointer registry is empty (${JSON.stringify(seamDbg)})`);
	await h.finish(browser);
});
