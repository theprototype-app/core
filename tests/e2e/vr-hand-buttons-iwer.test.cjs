// A BARE HAND'S BUTTONS (vr/bindings.js: actionPressed), emulated Quest 3 with tracked hands. The headset gives a hand a pinch
// (button 0) and numbers its thumb gestures from 4 up, where a controller has A / X and B / Y.
//   1  a pinch still presses: Next on the tour card, Render on an AI panel (both read 'select' through the bindings)
//   2  the six thumb gestures on each hand open no menu, switch no mode, open no microphone
//   3  B on a controller still opens the ring
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-hand-buttons-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const SPEC = { v: 1, title: 'Pixling', toolId: 'pixling', controls: [{ type: 'button', id: 'render', label: 'Render', variant: 'primary' }, { type: 'status', id: 'status', text: 'Ready' }] };

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), storage: { toursUnderTest: 'true' }, context: { viewport: { width: 1280, height: 720 } } });
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => Promise.resolve(window.tpAgent.status()).then((s) => s.joined)), (j) => j === true, 'premise: the agent page joined', 20000);
	const opened = await B.page.evaluate((spec) => window.tpAgent.exec('panels', { action: 'open', spec }), SPEC);
	h.check(opened?.ok === true, `premise: the agent opened a panel (${JSON.stringify(opened).slice(0, 100)})`);

	await iwer.enter(page);
	await iwer.pose(page, 'head', [0, 1.6, 0]);
	await g(() => (window.__iwer.device.primaryInputMode = 'hand'));
	await h.eventually(() => g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /left:hand/.test(v) && /right:hand/.test(v), 'premise: two tracked hands', 8000);
	const listed = await g(() => [...window.__iwer.sessions.at(-1).session.inputSources].map((s) => s.gamepad.buttons.length).join());
	h.check(listed === '10,10', `premise: each hand reports ten buttons (${listed})`);

	const from = [0.15, 1.3, -0.1];
	/** the app's ray of the right hand */
	const ray = () => g(() => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		const T = window.__tp.test.v1.THREE, c = [0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === 'right');
		c.updateMatrixWorld(true);
		return { o: new T.Vector3().setFromMatrixPosition(c.matrixWorld).toArray(), d: new T.Vector3(0, 0, -1).applyMatrix4(new T.Matrix4().extractRotation(c.matrixWorld)).toArray() };
	});
	const handPose = (yaw, pitch) => g(({ from, yaw, pitch }) => {
		const t = window.__iwer.device.hands.right, T = window.__tp.test.v1.THREE;
		const q = new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, 0, 'YXZ'));
		t.position.set(...from); t.quaternion.set(q.x, q.y, q.z, q.w);
	}, { from, yaw, pitch });
	/** aim the right hand's ray at a world point: pose, read the ray the app derived, correct */
	const aim = async (target) => {
		let yaw = 0, pitch = 0;
		for (let k = 0; k < 5; k++) {
			await handPose(yaw, pitch);
			await iwer.frames(page, 3);
			const r = await ray();
			const want = target.map((v, i) => v - r.o[i]);
			yaw += Math.atan2(-want[0], -want[2]) - Math.atan2(-r.d[0], -r.d[2]);
			pitch += Math.atan2(want[1], Math.hypot(want[0], want[2])) - Math.atan2(r.d[1], Math.hypot(r.d[0], r.d[2]));
		}
		await handPose(yaw, pitch);
		await iwer.frames(page, 4);
	};
	const pinch = async () => {
		await g(() => window.__iwer.device.hands.right.updatePinchValue(1));
		await iwer.frames(page, 4);
		await g(() => window.__iwer.device.hands.right.updatePinchValue(0));
		await iwer.frames(page, 4);
	};

	console.log('\n=== 1. a pinch presses ===');
	const tour = () => g(() => { const d = window.__tp.test.v1.tourVR.tourVRDebug(); return { visible: d.visible, hover: d.hover, next: d.points.next, skip: d.points.skip, step: window.__tp.test.v1.tours.toursDebug().active?.step.id ?? null }; });
	await h.eventually(tour, (t) => t.visible && !!t.next, 'premise: the first VR entry shows the welcome card', 10000);
	const t0 = await tour();
	await aim(t0.next);
	h.check((await tour()).hover.includes('next'), `premise: the hand's ray is on Next (${JSON.stringify((await tour()).hover)})`);
	await pinch();
	const t1 = await tour();
	h.check(!!t1.step && t1.step !== t0.step, `1. a pinch on the tour card's Next goes to the next step (${t0.step} -> ${t1.step})`);
	await aim((await tour()).skip);
	await pinch();
	await h.eventually(tour, (t) => !t.visible, '1. a pinch on Skip ends the tour', 5000);

	const board = () => g(() => { const d = window.__tp.test.v1.agentPanelsVR.agentPanelsVRDebug(); return { visible: d.visible, hits: d.hits, hover: d.hover, presses: d.presses, at: d.point('c:render') }; });
	await h.eventually(board, (b) => b.visible && b.hits.includes('c:render'), 'premise: the AI panel stands in VR', 20000);
	const b0 = await board();
	await aim(b0.at);
	h.check((await board()).hover.includes('c:render'), `premise: the hand's ray is on Render (${JSON.stringify((await board()).hover)})`);
	await B.page.evaluate(() => window.tpAgent.nextMessage(300));
	await pinch();
	const press = await B.page.evaluate(() => window.tpAgent.nextMessage(8000).then((m) => (m ? JSON.parse(JSON.stringify(m)) : null)));
	h.check(press?.kind === 'panel' && press.event === 'press' && press.control === 'render', `1. a pinch on the AI panel's Render reaches the agent (${JSON.stringify(press && { k: press.kind, e: press.event, c: press.control })})`);

	console.log('\n=== 2. thumb gestures are not A, X, B or Y ===');
	await handPose(0, 1.2);
	const feel = () => g(() => {
		const s = window.__tp.test.v1, r = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		return JSON.stringify({ ring: r(s.vrMenuOpen), mode: r(s.editorMode), talk: r(s.voiceChat.pttActive) });
	});
	for (const hand of ['left', 'right']) {
		const moved = [];
		for (const id of ['menu', 'swipe-left', 'swipe-right', 'swipe-forward', 'swipe-backward', 'tap']) {
			const before = await feel();
			await g(({ hand, id }) => window.__iwer.device.hands[hand].updateGestureButton(id, 1), { hand, id });
			await iwer.frames(page, 4);
			const held = await feel();
			await g(({ hand, id }) => window.__iwer.device.hands[hand].updateGestureButton(id, 0), { hand, id });
			await iwer.frames(page, 4);
			if (held !== before || (await feel()) !== before) moved.push(`${id}: ${before} -> ${held}`);
			await g(() => { window.__tp.test.v1.vrMenuOpen.set(false); window.__tp.test.v1.editorMode.set('edit'); });
		}
		h.check(!moved.length, `2. ${hand} hand, six thumb gestures: no menu, no mode switch, no microphone (${moved.join(' | ') || 'nothing moved'})`);
	}

	console.log('\n=== 3. controllers ===');
	await g(() => (window.__iwer.device.primaryInputMode = 'controller'));
	await h.eventually(() => g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /right:controller/.test(v), 'premise: controllers again', 8000);
	await iwer.tap(page, 'right', 'b-button');
	h.check(JSON.parse(await feel()).ring === true, '3. B on the controller opens the ring');
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
