// THE JOIN CARD IN VR: A YES NEEDS A FRESH PRESS (vr/cardArm.js, Scene's select handlers), emulated Quest 3.
// A headset sends `selectstart` when the trigger goes down and `select` + `selectend` when it is let go; the
// emulator sends `select` at the press. So the rows send the three events themselves, in the headset's order,
// on the controller that points at Approve.
//   1. a press held since before the card came up, let go over Approve: nothing
//   2. a press begun during the card's wait, let go after it: nothing
//   3. a press begun after the wait: approves; a let-go whose press start nobody saw: nothing
//   4. the other hand holding its trigger does not block a fresh press
//   5. two requests one after the other: one press never answers both
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-join-yes-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]);
	await iwer.frames(page, 4);

	const ask = (ids) => g((ids) => window.__tp.test.v1.pendingApprovals.set(ids.map((peerId) => ({ peerId }))), ids);
	const pending = () => g(() => { let v; window.__tp.test.v1.pendingApprovals.subscribe((x) => (v = x))(); return v.map((a) => a.peerId); });
	/** one of the three events of a press, on the controller of that hand */
	const send = (hand, type) => g(({ hand, type }) => {
		const s = window.__tp.test.v1; let r; s.globalRenderer.subscribe((v) => (r = v))();
		const c = [0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === hand);
		c.dispatchEvent({ type, data: r.xr.getSession() && [...r.xr.getSession().inputSources].find((x) => x.handedness === hand) });
	}, { hand, type });
	/** the left controller points at Approve (the card rides the right hand); true when its ray is on it */
	const aimAtYes = async () => {
		// the card is a lazy component and takes its place a frame after it mounts: aim again until the ray is on Approve
		let on = null;
		for (let n = 0; n < 30 && on !== 'approve:yes'; n++) {
			const ok = await g(() => {
				const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
				const panel = sc.getObjectByName('vr-approve-panel'), yes = panel?.getObjectByName('vrapprove-yes');
				if (!yes) return false;
				const at = yes.getWorldPosition(new T.Vector3());
				const from = at.clone().addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(panel.getWorldQuaternion(new T.Quaternion())), 0.3);
				const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, at, new T.Vector3(0, 1, 0)));
				const t = window.__iwer.device.controllers.left;
				t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
				return true;
			});
			if (!ok) { await page.waitForTimeout(150); continue; }
			await iwer.frames(page, 5);
			on = await g(() => { let r; const s = window.__tp.test.v1; s.globalRenderer.subscribe((v) => (r = v))(); const i = [0, 1].find((n) => r.xr.getController(n).userData.handedness === 'left'); return s.vrControls.raycastApprove(i); });
		}
		return on;
	};
	const shown = () => g(() => window.__tp.test.v1.cardArm.shownDebug());
	const waitOver = () => h.eventually(shown, (d) => d.key !== null && d.waitLeft <= 0, 'premise: the card has been up for its wait', 6000);
	const clear = async () => { await ask([]); await iwer.frames(page, 6); await h.eventually(shown, (d) => d.key === null, 'premise: the card is gone', 6000); };

	// the aim: the card once, the left controller on Approve, the card away again (it comes back to the same place)
	await ask(['peer-aim-0000']);
	h.check((await aimAtYes()) === 'approve:yes', 'premise: the left controller points at Approve');
	await clear();

	// --- 1. held since before the card came up ---
	await send('left', 'selectstart');
	await ask(['peer-held-0001']);
	await waitOver();
	await page.waitForTimeout(500); await iwer.frames(page, 4);
	h.check((await aimAtYes()) === 'approve:yes', 'premise: the held press is let go over Approve');
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).join() === 'peer-held-0001', `a press held since before the card came up approves nothing (${await pending()})`);
	await clear();

	// --- 2. begun during the wait, let go after it ---
	await ask(['peer-wait-0002']);
	const during = await g(async () => {
		const s = window.__tp.test.v1; let r; s.globalRenderer.subscribe((v) => (r = v))();
		for (let n = 0; n < 400; n++) {
			const d = s.cardArm.shownDebug();
			if (d.key !== null) {
				if (d.waitLeft <= 50) return { began: false, waitLeft: d.waitLeft };
				[0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === 'left').dispatchEvent({ type: 'selectstart' });
				return { began: true, waitLeft: Math.round(d.waitLeft) };
			}
			await new Promise((res) => setTimeout(res, 10));
		}
		return { began: false, waitLeft: null };
	});
	h.check(during.began, `premise: the press began during the wait (${JSON.stringify(during)})`);
	await waitOver();
	await page.waitForTimeout(400); await iwer.frames(page, 4);
	h.check((await aimAtYes()) === 'approve:yes', 'premise: that press is let go over Approve');
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).join() === 'peer-wait-0002', `a press begun during the wait approves nothing (${await pending()})`);

	// --- 3. begun after the wait: approves (the same card, a fresh press) ---
	await send('left', 'selectstart'); await page.waitForTimeout(120);
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).length === 0, `a press begun after the wait approves (${await pending()})`);
	await clear();

	// --- 3b. a press whose start nobody saw (it went down before the VR controls had loaded) ---
	await ask(['peer-nostart-0003']);
	await waitOver();
	h.check((await aimAtYes()) === 'approve:yes', 'premise: the left controller points at Approve, no press begun');
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).join() === 'peer-nostart-0003', `a let-go with no known press start approves nothing (${await pending()})`);
	await send('left', 'selectstart'); await page.waitForTimeout(120);
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).length === 0, `the next whole press approves (${await pending()})`);
	await clear();

	// --- 4. the other hand holds its trigger all along ---
	await send('right', 'selectstart');
	await ask(['peer-other-0004']);
	await waitOver();
	h.check((await aimAtYes()) === 'approve:yes', 'premise: the left controller points at Approve again');
	await send('left', 'selectstart'); await page.waitForTimeout(120);
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).length === 0, `the other hand holding its trigger does not block a fresh press (${await pending()})`);
	await send('right', 'selectend');
	await clear();

	// --- 5. two requests: one press never answers both ---
	await ask(['peer-two-0005', 'peer-two-0006']);
	await waitOver();
	h.check((await aimAtYes()) === 'approve:yes', 'premise: the left controller points at Approve for the first of two');
	await send('left', 'selectstart'); await page.waitForTimeout(120);
	await send('left', 'select');
	h.check((await pending()).join() === 'peer-two-0006', `the press answers the first request (${await pending()})`);
	await h.eventually(shown, (d) => d.key === 'join:peer-two-0006' && d.waitLeft <= 0, 'premise: the second request has been on the card for its wait', 6000);
	await aimAtYes();
	await send('left', 'select'); await send('left', 'selectend'); // the same press, still down, answers again
	h.check((await pending()).join() === 'peer-two-0006', `the same press does not answer the second (${await pending()})`);
	await send('left', 'selectstart'); await page.waitForTimeout(120);
	await send('left', 'select'); await send('left', 'selectend');
	h.check((await pending()).length === 0, `a fresh press answers the second (${await pending()})`);

	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
