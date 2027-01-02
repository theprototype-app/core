// MENUS BESIDE A BARE HAND (vr/handMenuPose.js), on an emulated Quest 3 with tracked hands: the ring, every panel, the stats card and
// the mode label stand upright and face the eyes, for both hands and for any roll of the wrist. On a CONTROLLER every pose is what the
// controller rule (menuPoseFromController and each panel's lift) gives, computed here.
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-hand-menu-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

/** name of the group, its open store (set to what), its lift */
const MENUS = [
	['vr-quick-menu', 'vrMenuOpen', 0], ['vr-objects-panel', 'vrObjectsPanelOpen', 0.16], ['vr-chat-panel', 'vrChatPanelOpen', 0.18],
	['vr-settings-panel', 'vrSettingsPanelOpen', 0.2], ['vr-props-panel', 'vrPropsPanelOpen', 0.2], ['vr-color-palette', 'vrPaletteOpen', 0.16], ['vr-snap-menu', 'vrSnapMenuOpen', 0.14]
];

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	const set = (name, v) => g(([name, v]) => window.__tp.test.v1[name].set(v), [name, v]);
	/** pose a hand or a controller: yaw, pitch, then the wrist's roll about the pointing axis */
	const pose = (kind, side, pos, yaw, pitch, roll) => g(({ kind, side, pos, yaw, pitch, roll }) => {
		const T = window.__tp.test.v1.THREE, t = window.__iwer.device[kind][side];
		const q = new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, roll, 'YXZ'));
		t.position.set(...pos);
		t.quaternion.set(q.x, q.y, q.z, q.w);
	}, { kind, side, pos, yaw, pitch, roll });
	/** one menu by name: where it is, its up, its front against the way to the eyes, the hand and the controller rule's pose */
	const read = (name, lift) => g(({ name, lift }) => {
		const s = window.__tp.test.v1, T = s.THREE;
		let scene, r, menuHand;
		s.globalScene.subscribe((v) => (scene = v))();
		s.globalRenderer.subscribe((v) => (r = v))();
		s.vrMenuHand.subscribe((v) => (menuHand = v))();
		const o = scene.getObjectByName(name);
		if (!o) return null;
		o.updateWorldMatrix(true, false);
		const eyes = new T.Vector3().setFromMatrixPosition(r.xr.getCamera().matrixWorld);
		const at = new T.Vector3().setFromMatrixPosition(o.matrixWorld), q = new T.Quaternion();
		o.matrixWorld.decompose(new T.Vector3(), q, new T.Vector3());
		const c = [0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === menuHand);
		const cp = c.getWorldPosition(new T.Vector3()), cq = c.getWorldQuaternion(new T.Quaternion());
		const rule = s.vrRadialMenu.menuPoseFromController(T, cp, cq);
		rule.position.add(new T.Vector3(0, lift, 0).applyQuaternion(cq));
		return {
			up: +new T.Vector3(0, 1, 0).applyQuaternion(q).y.toFixed(3),
			level: +Math.abs(new T.Vector3(1, 0, 0).applyQuaternion(q).y).toFixed(3),
			front: +new T.Vector3(0, 0, 1).applyQuaternion(q).dot(eyes.clone().sub(at).normalize()).toFixed(3),
			away: +at.distanceTo(cp).toFixed(3),
			side: +(at.x - cp.x).toFixed(3),
			offRule: +Math.max(at.distanceTo(rule.position), 2 * Math.acos(Math.min(1, Math.abs(q.dot(rule.quaternion))))).toFixed(5)
		};
	}, { name, lift });

	await iwer.enter(page);
	const menuHand = await g(() => { let v; window.__tp.test.v1.vrMenuHand.subscribe((x) => (v = x))(); return v; });
	const WRISTS = [[0, 0, 0], [0.3, 0.4, 1.2], [-0.2, -0.3, Math.PI], [0.1, 0.9, -1.6]];
	const at = { left: [-0.22, 1.25, -0.4], right: [0.22, 1.25, -0.4] };

	console.log('\n=== 1. controllers: the controller rule, as before ===');
	const open = async (store) => { await set(store, true); await iwer.frames(page, 20); await page.waitForTimeout(150); };
	for (const [name, store, lift] of MENUS) {
		await open(store);
		let worst = 0;
		for (const [yaw, pitch, roll] of WRISTS) {
			await pose('controllers', menuHand, at[menuHand], yaw, pitch, roll);
			await iwer.frames(page, 5);
			worst = Math.max(worst, (await read(name, lift))?.offRule ?? 9);
		}
		h.check(worst < 0.002, `1. ${name} on a controller: the same pose as the rule (off by ${worst})`);
		await set(store, false);
	}

	console.log('\n=== 2. bare hands: upright, facing the eyes, beside the hand ===');
	await g(() => (window.__iwer.device.primaryInputMode = 'hand'));
	await h.eventually(() => g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /left:hand/.test(v) && /right:hand/.test(v), 'premise: two tracked hands', 8000);
	// a window dragged with a controller before: its offset is not for a hand
	await g(() => window.__tp.test.v1.vrWindowPoses?.saveWindowPose('objects', { pos: [0.1, 0.2, 0.3], quat: [0.5, 0.5, 0.5, 0.5], scale: 1 }));
	for (const side of ['right', 'left']) {
		await set('vrMenuHand', side);
		for (const [name, store, lift] of MENUS) {
			await open(store);
			const bad = [];
			for (const [yaw, pitch, roll] of WRISTS) {
				await pose('hands', side, at[side], yaw, pitch, roll);
				await iwer.frames(page, 5);
				const m = await read(name, lift);
				const inward = side === 'right' ? m?.side < -0.1 : m?.side > 0.1;
				if (!m || m.up < 0.7 || m.level > 0.01 || m.front < 0.995 || !inward || m.away > 0.45) bad.push(JSON.stringify(m));
			}
			if (process.env.SHOT && name === 'vr-quick-menu') await page.screenshot({ path: process.env.SHOT.replace('.png', `-${side}.png`) });
			h.check(!bad.length, `2. ${name}, ${side} hand: upright and facing the eyes for every wrist (${bad.join(' ') || 'all ' + WRISTS.length})`);
			await set(store, false);
		}
	}
	const label = await read('vr-mode-label', 0);
	h.check(label && label.level < 0.01 && label.front > 0.99, `2. the mode label over a hand: upright, facing the eyes (${JSON.stringify(label)})`);

	console.log('\n=== 2b. a controller lying beside a bare hand: the hand stays a hand ===');
	// a headset can list a second source with the same hand name (a controller put down, still tracked). The slot holds the hand.
	for (const side of ['right', 'left']) {
		await set('vrMenuHand', side);
		await g((side) => {
			let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
			const session = r.xr.getSession(), proto = Object.getPrototypeOf(session), own = Object.getOwnPropertyDescriptor(proto, 'inputSources');
			const lying = { handedness: side, hand: null, targetRayMode: 'tracked-pointer', profiles: ['lying-controller'], gamepad: { axes: [0, 0, 0, 0], buttons: Array.from({ length: 7 }, () => ({ pressed: false, touched: false, value: 0 })) } };
			Object.defineProperty(session, 'inputSources', { configurable: true, get() { return [lying, ...own.get.call(this)]; } });
		}, side);
		const listed = await g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join());
		h.check(listed.startsWith(side + ':controller') && listed.includes(side + ':hand'), `premise: the list names a ${side} controller first and the ${side} hand after it (${listed})`);
		for (const [name, store, lift] of [MENUS[4], MENUS[0], MENUS[3]]) {
			await open(store);
			const bad = [];
			for (const [yaw, pitch, roll] of WRISTS) {
				await pose('hands', side, at[side], yaw, pitch, roll);
				await iwer.frames(page, 5);
				const m = await read(name, lift);
				if (!m || m.up < 0.7 || m.level > 0.01 || m.front < 0.995 || m.away > 0.45) bad.push(JSON.stringify(m));
			}
			h.check(!bad.length, `2b. ${name}, ${side} hand with a controller lying beside it: upright and facing the eyes (${bad.join(' ') || 'all ' + WRISTS.length})`);
			await set(store, false);
		}
		h.check((await g((side) => window.__tp.test.v1.vrHands.isTrackedHand(side), side)) === true, `2b. the ${side} hand counts as a bare hand`);
		await g(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))(); delete r.xr.getSession().inputSources; });
	}

	console.log('\n=== 2c. the hand is a controller for a moment (picked up by mistake, lying on a table), then a hand again ===');
	// every source of a hand is its own choice here: the emulator itself switches both hands together
	await g(() => {
		const d = window.__iwer.device, mix = (window.__mix = { left: 'hands', right: 'hands' });
		Object.defineProperty(d, 'activeInputs', { configurable: true, get: () => ['left', 'right'].map((s) => d[mix[s]][s]) });
	});
	for (const side of ['right', 'left']) {
		await set('vrMenuHand', side);
		await pose('controllers', side, [side === 'right' ? 0.5 : -0.5, 0.8, -0.5], 0.2, -0.3, 2.6);
		await pose('hands', side, at[side], 0, 0, 0);
		for (const [name, store] of [MENUS[4], MENUS[0], MENUS[3]]) {
			await open(store);
			// inside the page: the flash is timed in pictures, and every picture is looked at
			const m = await g(({ name, side }) => new Promise((done) => {
				const s = window.__tp.test.v1, T = s.THREE, r = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
				const o = r(s.globalScene).getObjectByName(name), q = new T.Quaternion(), p = new T.Vector3(), from = o.getWorldPosition(new T.Vector3());
				const t0 = performance.now(), out = { up: 1, moved: 0, controller: 0, late: null };
				window.__mix[side] = 'controllers';
				const look = () => {
					const t = performance.now() - t0, isHand = s.vrHands.isTrackedHand(side);
					out.up = Math.min(out.up, new T.Vector3(0, 1, 0).applyQuaternion(o.getWorldQuaternion(q)).y);
					out.moved = Math.max(out.moved, o.getWorldPosition(p).distanceTo(from));
					if (!isHand) out.controller++;
					if (t > 250) window.__mix[side] = 'hands';
					if (t > 600) return done(out);
					requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			}), { name, side });
			h.check(m.controller > 2, `premise: the ${side} hand was a controller for ${m.controller} pictures`);
			h.check(m.up > 0.7 && m.moved < 0.05, `2c. ${name}, ${side}: stays upright and where it was (up ${m.up.toFixed(2)}, moved ${m.moved.toFixed(3)} m)`);
			if (name === 'vr-props-panel') {
				await g((side) => (window.__mix[side] = 'controllers'), side);
				await page.waitForTimeout(900);
				await iwer.frames(page, 5);
				const real = await read(name, 0.2);
				h.check(real?.offRule < 0.002, `2c. ${name}, ${side}: a controller that stays takes the panel (off the controller's rule by ${real?.offRule})`);
				await g((side) => (window.__mix[side] = 'hands'), side);
				await iwer.frames(page, 5);
			}
			await set(store, false);
		}
	}
	await g(() => delete window.__iwer.device.activeInputs);

	console.log('\n=== 3. back to controllers ===');
	await g(() => (window.__iwer.device.primaryInputMode = 'controller'));
	await g(() => window.__tp.test.v1.vrWindowPoses?.resetWindowPoses());
	await h.eventually(() => g(() => window.__tp.test.v1.vrHands.handInputDebug().sources.join()), (v) => /left:controller/.test(v), 'premise: controllers again', 8000);
	await open('vrMenuOpen');
	await pose('controllers', 'left', at.left, 0.3, 0.4, 1.2);
	await iwer.frames(page, 6);
	const back = await read('vr-quick-menu', 0);
	h.check(back?.offRule < 0.002, `3. the ring is on the controller's rule again (${JSON.stringify(back)})`);
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
