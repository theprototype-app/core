// PUTTING THE CONTROLLERS DOWN IN THE MIDDLE OF A GESTURE (vr/input.js: onInputSourcesChange), emulated Quest 3.
// A window held by the other hand's grip (111) is let go when the controllers become bare hands: it follows its hand again.
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-hand-swap-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await iwer.tap(page, 'right', 'b-button');
	/** the ring: where it is, how far from the menu hand, who holds it */
	const ring = () => g(() => {
		const s = window.__tp.test.v1, T = s.THREE, r = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const scene = r(s.globalScene), renderer = r(s.globalRenderer);
		const o = scene.getObjectByName('vr-quick-menu');
		if (!o) return null;
		const c = [0, 1].map((i) => renderer.xr.getController(i)).find((x) => x.userData.handedness === 'right');
		const at = o.getWorldPosition(new T.Vector3());
		return { open: r(s.vrMenuOpen), at: at.toArray().map((v) => +v.toFixed(3)), normal: new T.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new T.Quaternion())).toArray(), fromHand: +at.distanceTo(c.getWorldPosition(new T.Vector3())).toFixed(3), held: r(s.vrWindowPoses.vrWindowAdjust) };
	});
	await h.eventually(ring, (m) => !!m?.open, 'premise: B opened the ring on the right controller', 6000);

	// the left controller in front of the ring, looking at its middle; a held grip takes the window
	const m0 = await ring();
	await g(({ at, normal }) => {
		const T = window.__tp.test.v1.THREE, t = window.__iwer.device.controllers.left;
		const from = new T.Vector3(...at).addScaledVector(new T.Vector3(...normal), 0.3);
		const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, new T.Vector3(...at), new T.Vector3(0, 1, 0)));
		t.position.set(from.x, from.y, from.z);
		t.quaternion.set(q.x, q.y, q.z, q.w);
	}, m0);
	await iwer.frames(page, 4);
	await iwer.button(page, 'left', 'squeeze', true);
	await iwer.frames(page, 3);
	await page.waitForTimeout(800);
	await iwer.frames(page, 3);
	const held = await ring();
	h.check(held.held?.id === 'menu', `premise: the held grip took the ring (${JSON.stringify(held.held)})`);

	await g(() => (window.__iwer.device.primaryInputMode = 'hand'));
	await h.eventually(() => g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /left:hand/.test(v) && /right:hand/.test(v), 'premise: the controllers became bare hands', 8000);
	await iwer.frames(page, 4);
	const after = await ring();
	h.check(after.held === null, `the ring is let go when the controllers are put down (${JSON.stringify(after.held)})`);
	await g(() => window.__iwer.device.hands.right.position.set(-0.1, 1.45, -0.5));
	await iwer.frames(page, 6);
	const moved = await ring();
	h.check(moved.fromHand < 0.45 && Math.hypot(moved.at[0] - after.at[0], moved.at[1] - after.at[1], moved.at[2] - after.at[2]) > 0.1, `and follows its hand again (${moved.fromHand} m from the hand, was at ${after.at}, now ${moved.at})`);
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
