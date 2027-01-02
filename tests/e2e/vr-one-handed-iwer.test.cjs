// ONE HAND OR CONTROLLER ONLY: THE HAND PANELS STAND IN FRONT (vr/menuPlaceCore.js, vrRadialMenu handMenuPose), emulated Quest 3.
// A panel on a hand needs the other hand to point at it. With one controller tracked for two seconds a panel opens
// standing in front of the person, upright, and stays; that controller points at it and its trigger presses it.
//   1. two-handed: the panels ride the menu hand as before
//   2. a tracking loss under two seconds moves nothing
//   3. LEFT only and RIGHT only: each of the seven (join request, chat, keyboard, AI panel, snap menu, edit menu,
//      colour palette) stands in front, stays while the hand moves, and is pressed by the one controller
//   4. the join request: a press held when the card comes up answers nothing; a card that just moved in front waits
//   5. a panel open on the hand moves once; the second hand back moves nothing; the next opening is on the hand
//   6. the setting: Menus automatic / on the hand / in front of me; One-handed naming the absent hand; Left-handed after a moved menu hand
//   7. the place in front is carried with the play space (teleport, snap turn); walked away from it or with the
//      back turned for three seconds, it comes in front once more and a join card waits again
//   8. the second hand comes back: the hand that was pointing keeps pointing until the panel closes
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-one-handed-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

/** [label, group name, how it opens, the control to press, has the press worked] */
const PANELS = [
	['join request', 'vr-approve-panel', (s) => s.pendingApprovals.set([{ peerId: 'peer-one-hand-01' }]), 'vrapprove-no', (s, r) => r(s.pendingApprovals).length === 0],
	['chat', 'vr-chat-panel', (s) => s.vrChatPanelOpen.set(true), 'vrchat-close', (s, r) => r(s.vrChatPanelOpen) === false],
	['keyboard', 'vr-keyboard', (s) => s.vrKeyboard.openVRKeyboard({ title: 'Type', onCommit: () => {} }), 'vrkey-', (s, r) => (r(s.vrKeyboard.vrKeyboardTarget)?.buffer ?? '').length === 1],
	['AI panel', 'vr-ai-panel', (s) => s.vrAiPanelOpen.set(true), 'vrai-close', (s, r) => r(s.vrAiPanelOpen) === false],
	['snap menu', 'vr-snap-menu', (s) => s.vrSnapMenuOpen.set(true), 'vrsnap-snap:close', (s, r) => r(s.vrSnapMenuOpen) === false],
	['edit menu', 'vr-edit-menu', (s) => s.vrEditMenuOpen.set(true), 'vredit-edit:close', (s, r) => r(s.vrEditMenuOpen) === false],
	['colour palette', 'vr-color-palette', (s) => s.vrPaletteOpen.set(true), 'vrpalette-close', (s, r) => r(s.vrPaletteOpen) === false]
];

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	const HOME = { left: [-0.2, 1.25, -0.35], right: [0.2, 1.25, -0.35] };
	await iwer.pose(page, 'left', HOME.left);
	await iwer.pose(page, 'right', HOME.right);
	await iwer.frames(page, 4);
	// the palette colours a selection: one box, behind the person, selected while the palette is tried
	await g(() => {
		const s = window.__tp.test.v1, T = s.THREE; let grp; s.objectsGroup.subscribe((v) => (grp = v))();
		const m = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.3), new T.MeshStandardMaterial());
		m.position.set(0, 0.15, 3); m.name = 'one-hand-box'; grp.add(m); s.objectsGroup.update((v) => v);
	});
	const select = (on) => g((on) => { const s = window.__tp.test.v1; let grp; s.objectsGroup.subscribe((v) => (grp = v))(); s.selectedObject.set(on ? grp.getObjectByName('one-hand-box') : null); }, on);

	const open = (i) => g(`(${PANELS[i][2]})(window.__tp.test.v1)`);
	const worked = (i) => g(`(${PANELS[i][4]})(window.__tp.test.v1, (st) => { let v; st.subscribe((x) => (v = x))(); return v; })`);
	const closeAll = async () => {
		await g(() => {
			const s = window.__tp.test.v1;
			s.pendingApprovals.set([]);
			for (const k of ['vrChatPanelOpen', 'vrAiPanelOpen', 'vrSnapMenuOpen', 'vrEditMenuOpen', 'vrPaletteOpen', 'vrMenuOpen']) s[k].set(false);
			s.vrKeyboard.vrKeyboardTarget.set(null);
		});
		await iwer.frames(page, 6); // more frames than one opening lasts: the next panel is a new opening
	};
	/** where a panel is: its place, against the eyes and against a hand */
	const where = (name, hand = 'right') => g(({ name, hand }) => {
		const s = window.__tp.test.v1, T = s.THREE, r = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const o = r(s.globalScene).getObjectByName(name), renderer = r(s.globalRenderer);
		if (!o) return null;
		const at = o.getWorldPosition(new T.Vector3()), q = o.getWorldQuaternion(new T.Quaternion());
		const eyes = new T.Vector3().setFromMatrixPosition(renderer.xr.getCamera().matrixWorld);
		const c = [0, 1].map((i) => renderer.xr.getController(i)).find((x) => x.userData.handedness === hand);
		const toEyes = eyes.clone().sub(at);
		return {
			at: at.toArray().map((v) => +v.toFixed(3)),
			flat: +Math.hypot(toEyes.x, toEyes.z).toFixed(3),
			under: +(eyes.y - at.y).toFixed(3),
			upright: +new T.Vector3(0, 1, 0).applyQuaternion(q).y.toFixed(3),
			facing: +new T.Vector3(0, 0, 1).applyQuaternion(q).dot(toEyes.setY(0).normalize()).toFixed(3),
			fromHand: c ? +at.distanceTo(c.getWorldPosition(new T.Vector3())).toFixed(3) : null,
			ahead: +new T.Vector3(0, 0, -1).applyQuaternion(renderer.xr.getCamera().getWorldQuaternion(new T.Quaternion())).setY(0).normalize().dot(toEyes.clone().negate()).toFixed(3),
			scale: +o.scale.x.toFixed(2)
		};
	}, { name, hand });
	const far = (a, b) => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1], a.at[2] - b.at[2]);
	/** point one controller at a control of a panel from 0.35 m in front of it; returns the control's name */
	const aim = (hand, name, control) => g(({ hand, name, control }) => {
		const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const panel = sc.getObjectByName(name); let target = null;
		panel?.traverse((o) => { if (!target && o.isMesh && (control.endsWith('-') ? /^vrkey-[a-z]$/.test(o.name) : o.name === control)) target = o; });
		if (!target) return null;
		const at = target.getWorldPosition(new T.Vector3());
		const from = at.clone().addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(panel.getWorldQuaternion(new T.Quaternion())), 0.35);
		const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, at, new T.Vector3(0, 1, 0)));
		const t = window.__iwer.device.controllers[hand];
		t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
		return target.name;
	}, { hand, name, control });
	const debug = () => g(() => window.__tp.test.v1.menuPlace?.menuPlaceDebug() ?? { lone: null, cand: null, front: false, placed: false });
	const hasRule = await g(() => !!window.__tp.test.v1.menuPlace);
	h.check(hasRule, 'premise: the place rule is loaded');
	const connect = (hand, on) => g(({ hand, on }) => (window.__iwer.device.controllers[hand].connected = on), { hand, on });
	const alone = async (hand) => {
		const other = hand === 'left' ? 'right' : 'left';
		await connect(hand, true); await connect(other, false);
		await iwer.pose(page, hand, HOME[hand]);
		if (!hasRule) return void (await page.waitForTimeout(2600));
		await h.eventually(debug, (d) => d.lone === hand, `premise: the ${hand} controller alone for two seconds is the lone hand`, 9000);
	};
	const both = async () => {
		await connect('left', true); await connect('right', true);
		await iwer.pose(page, 'left', HOME.left); await iwer.pose(page, 'right', HOME.right);
		if (!hasRule) return void (await iwer.frames(page, 6));
		await h.eventually(debug, (d) => d.lone === null && d.cand === null, 'premise: both controllers are tracked again', 9000);
		await iwer.frames(page, 4);
	};

	// --- 1. two-handed: on the menu hand, following it ---
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	for (const i of [1, 4]) {
		await open(i); await iwer.frames(page, 8);
		const a = await where(PANELS[i][1]);
		await iwer.pose(page, 'right', [0.35, 1.4, -0.45]); await iwer.frames(page, 6);
		const b = await where(PANELS[i][1]);
		h.check(!!a && a.fromHand < 0.5 && a.scale === 1 && far(a, b) > 0.1 && b.fromHand < 0.5, `two-handed: the ${PANELS[i][0]} rides the menu hand and follows it (${a?.fromHand} m from it, moved ${b && far(a, b).toFixed(2)} m with it)`);
		await iwer.pose(page, 'right', HOME.right);
		await closeAll();
	}

	// --- 2. a loss of tracking under two seconds moves nothing ---
	await open(1); await iwer.frames(page, 8);
	const kept0 = await where('vr-chat-panel');
	await connect('left', false);
	await page.waitForTimeout(900); await iwer.frames(page, 4);
	const kept1 = await where('vr-chat-panel');
	await connect('left', true);
	await iwer.frames(page, 6);
	const d2 = await debug();
	h.check(far(kept0, kept1) < 0.01 && kept1.scale === 1 && d2.lone === null, `a controller lost for under two seconds moves nothing (${far(kept0, kept1).toFixed(3)} m, lone ${d2.lone})`);
	await closeAll();
	await both();

	// --- 3. one controller only: the seven stand in front, stay, and are pressed ---
	for (const hand of ['left', 'right']) {
		await alone(hand);
		h.check((await g(() => window.__tp.test.v1.vrBindings.pointerHand())) === hand, `${hand} only: that controller is the one that points`);
		for (let i = 0; i < PANELS.length; i++) {
			const [label, name, , control] = PANELS[i];
			await iwer.pose(page, hand, HOME[hand]);
			if (label === 'colour palette') await select(true);
			await open(i);
			// a panel is a lazy component: wait until it is in the scene and placed
			for (let n = 0; n < 40 && !(await where(name, hand)); n++) await page.waitForTimeout(150);
			await iwer.frames(page, 10);
			const a = await where(name, hand);
			h.check(!!a && Math.abs(a.flat - 0.65) < 0.12 && a.upright > 0.999 && a.facing > 0.99 && a.under > -0.1 && a.under < 0.6 && a.scale > 1.2,
				`${hand} only: the ${label} stands in front, upright, turned to the eyes (${JSON.stringify(a)})`);
			await iwer.pose(page, hand, [hand === 'left' ? -0.4 : 0.4, 1.0, -0.2]); await iwer.frames(page, 6);
			const b = await where(name, hand);
			h.check(!!a && !!b && far(a, b) < 0.005, `${hand} only: the ${label} stays while the hand moves (${a && b ? far(a, b).toFixed(3) : 'no panel'} m)`);
			if (label === 'join request') await page.waitForTimeout(900); // its own wait before a yes counts; Deny has none, but keep the card honest
			const target = await aim(hand, name, control);
			await iwer.frames(page, 5);
			await iwer.tap(page, hand, 'trigger');
			await h.eventually(() => worked(i), (v) => v === true, `${hand} only: the ${label} is pressed by the one controller (${target})`, 5000);
			await select(false);
			await closeAll();
		}
		await both();
	}

	// --- 4. the join request: a card that moves in front waits again (the press rule itself: vr-join-yes-iwer) ---
	await both();
	// a card on the hand, long enough to count; the other controller goes; the card moves in front: it waits again
	await open(0); await iwer.frames(page, 8);
	await page.waitForTimeout(1000);
	const onHand = await where('vr-approve-panel');
	await connect('left', false);
	await h.eventually(debug, (d) => d.lone === 'right' && d.front && d.placed, 'premise: the card on the hand moved in front when the other controller went', 9000);
	const early = await g(() => { const s = window.__tp.test.v1; s.vrControls.executeVRMenuAction('approve:yes'); let v; s.pendingApprovals.subscribe((x) => (v = x))(); return v.length; });
	const inFront = await where('vr-approve-panel');
	h.check(early === 1, 'join request: a yes right after the card moved in front does not count');
	h.check(far(onHand, inFront) > 0.1 && inFront.scale > 1.2, `a panel open on the hand moves in front once (${far(onHand, inFront).toFixed(2)} m)`);
	await page.waitForTimeout(900);
	const late = await g(() => { const s = window.__tp.test.v1; s.vrControls.executeVRMenuAction('approve:yes'); let v; s.pendingApprovals.subscribe((x) => (v = x))(); return v.length; });
	h.check(late === 0, 'join request: after its wait the same yes counts (the control)');
	await closeAll();

	// --- 5. the second hand back moves nothing; the next opening is on the hand ---
	await open(1); await iwer.frames(page, 10);
	const f0 = await where('vr-chat-panel');
	await both();
	const f1 = await where('vr-chat-panel');
	h.check(f0.scale > 1.2 && far(f0, f1) < 0.005 && f1.scale === f0.scale, `the second hand back: the panel in front does not jump (${far(f0, f1).toFixed(3)} m)`);
	await closeAll();
	await open(1); await iwer.frames(page, 10);
	const f2 = await where('vr-chat-panel');
	h.check(f2.fromHand < 0.5 && f2.scale === 1, `the next opening is on the hand again (${f2.fromHand} m from it)`);
	await closeAll();

	// --- 6. the setting ---
	const row = await g(() => { const r = window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace'); return { label: r.label, options: r.options.map((o) => o.label), value: r.get() }; });
	h.check(row.label === 'Menus' && row.options.join() === 'Automatic,On the hand,In front of me' && row.value === 'auto', `VR settings: Menus, automatic by default (${JSON.stringify(row)})`);
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace').set('front'));
	await open(1); await iwer.frames(page, 10);
	const s1 = await where('vr-chat-panel');
	h.check(s1.scale > 1.2 && Math.abs(s1.flat - 0.65) < 0.12, `In front of me: in front with both controllers (${s1.flat} m)`);
	await closeAll();
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace').set('hand'));
	await alone('right');
	await open(1); await iwer.frames(page, 10);
	const s2 = await where('vr-chat-panel');
	h.check(s2.fromHand < 0.5 && s2.scale === 1, `On the hand: on the hand even with one controller (${s2.fromHand} m from it)`);
	await closeAll();
	h.check((await g(() => localStorage.getItem('vrMenuPlace'))) === 'hand', 'the choice is kept');
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace').set('auto'));

	// --- 6b. two settings that met one hand badly (found by the settings sweep) ---
	const setRow = (id, v) => g(({ id, v }) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow(id).set(v), { id, v });
	const getRow = (id) => g((id) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow(id).get(), id);
	await both();
	await setRow('oneHanded', 'right'); // the setting names the right hand, but only the LEFT one is there
	await alone('left');
	await open(1); await iwer.frames(page, 10);
	h.check((await g(() => window.__tp.test.v1.vrBindings.pointerHand())) === 'left', 'One-handed set to Right, only the left controller there: the left one points');
	const t6 = await aim('left', 'vr-chat-panel', 'vrchat-close');
	await iwer.frames(page, 5);
	await iwer.tap(page, 'left', 'trigger');
	await h.eventually(() => worked(1), (v) => v === true, `and it presses the chat's control (${t6})`, 5000);
	await closeAll();
	await setRow('oneHanded', 'off');
	await both();
	await setRow('menuHand', 'left');
	await setRow('leftHanded', true);
	h.check((await getRow('leftHanded')) === true && (await getRow('menuHand')) === 'left', `menu hand Left, then Left-handed on: the switch reads on and the menu stays left (${await getRow('leftHanded')}, ${await getRow('menuHand')})`);
	await setRow('leftHanded', false);
	h.check((await getRow('leftHanded')) === false && (await getRow('menuHand')) === 'right', 'Left-handed off: back to the shipped hands');

	// --- 8. the second hand comes back: the pointing hand does not switch under the panel ---
	await g(() => window.__tp.test.v1.vrMenuHand.set('left')); // two-handed the RIGHT hand would point
	await alone('left');
	await open(1); await iwer.frames(page, 10);
	await connect('right', true); await iwer.pose(page, 'right', HOME.right);
	await h.eventually(debug, (d) => d.lone === null && d.cand === null, 'premise: the right controller is back', 9000);
	h.check((await g(() => window.__tp.test.v1.vrBindings.pointerHand())) === 'left', 'the second hand back: the left hand still points at the panel in front');
	await aim('left', 'vr-chat-panel', 'vrchat-close'); await iwer.frames(page, 5);
	const lit = await g(() => { let v; window.__tp.test.v1.vrControls.vrHovered.subscribe((x) => (v = x))(); return v; });
	h.check(!!lit, `and its ray lights the control (${lit})`);
	await iwer.tap(page, 'left', 'trigger');
	await h.eventually(() => worked(1), (v) => v === true, 'and it still presses', 5000);
	await closeAll();
	h.check((await g(() => window.__tp.test.v1.vrBindings.pointerHand())) === 'right', 'once the panel is closed the other hand points again');
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));

	// (last: the play space is moved here, so the emulator's own coordinates no longer match the world's)
	// --- 7. carried with the play space; left behind, it comes in front once more ---
	const HEAD = [0, 1.6, 0];
	/** move or turn the play space the way a teleport / snap turn does: a new offset reference space */
	const offset = (x, z, yaw = 0) => g(({ x, z, yaw }) => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		const space = r.xr.getReferenceSpace();
		r.xr.setReferenceSpace(space.getOffsetReferenceSpace(new XRRigidTransform({ x, y: 0, z }, { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })));
	}, { x, z, yaw });
	await alone('right');
	await open(1); await iwer.frames(page, 10);
	// the head turned half aside first: a panel that is carried keeps that place beside the view; one that was
	// only put in front again would sit in the middle of it
	await iwer.pose(page, 'head', HEAD, { yaw: 0.5 }); await iwer.frames(page, 6);
	const c0 = await where('vr-chat-panel');
	h.check(c0.ahead < 0.95, `premise: the panel stands aside of the view (${c0.ahead})`);
	await offset(0, 3); await iwer.frames(page, 6); // the person lands 3 m away
	const c1 = await where('vr-chat-panel');
	h.check(far(c0, c1) > 2.5 && Math.abs(c1.flat - c0.flat) < 0.02 && Math.abs(c1.ahead - c0.ahead) < 0.02 && c1.facing > 0.99,
		`teleport: the panel comes along and stands as before around the person (moved ${far(c0, c1).toFixed(2)} m in the world, ${c1.flat} m ahead, was ${c0.flat})`);
	await offset(0, 0, Math.PI / 4); await iwer.frames(page, 6);
	const c2 = await where('vr-chat-panel');
	h.check(far(c1, c2) > 0.2 && Math.abs(c2.flat - c0.flat) < 0.02 && Math.abs(c2.ahead - c0.ahead) < 0.02 && c2.facing > 0.99,
		`snap turn 45: the panel turns with the person (moved ${far(c1, c2).toFixed(2)} m in the world, ${c2.flat} m ahead, facing ${c2.facing})`);
	await closeAll();
	await iwer.pose(page, 'head', HEAD); await iwer.frames(page, 4);
	// a real walk of 2 m, the join card: it takes its place in front again and waits again
	await open(0); await iwer.frames(page, 10);
	await h.eventually(() => g(() => window.__tp.test.v1.cardArm.shownDebug()), (d) => d.key !== null && d.waitLeft <= 0, 'premise: the join card has been up for its wait', 6000);
	const w0 = await where('vr-approve-panel');
	await iwer.pose(page, 'head', [2, 1.6, 0]); await iwer.pose(page, 'right', [2.2, 1.25, -0.35]); await iwer.frames(page, 8);
	const w1 = await where('vr-approve-panel');
	const wait1 = await g(() => window.__tp.test.v1.cardArm.shownDebug().waitLeft);
	h.check(far(w0, w1) > 1.5 && Math.abs(w1.flat - 0.65) < 0.12 && w1.ahead > 0.6, `a real walk of 2 m: the card comes in front once more (${w1.flat} m ahead, moved ${far(w0, w1).toFixed(2)} m)`);
	h.check(wait1 > 0, `and its Approve waits again (${Math.round(wait1)} ms left)`);
	// the back turned on it: nothing for under three seconds, then in front again
	await iwer.pose(page, 'head', [2, 1.6, 0], { yaw: Math.PI }); await iwer.frames(page, 6);
	await page.waitForTimeout(1200); await iwer.frames(page, 4);
	const b0 = await where('vr-approve-panel');
	h.check(far(w1, b0) < 0.01, `the back turned for under three seconds moves nothing (${far(w1, b0).toFixed(3)} m)`);
	await h.eventually(() => where('vr-approve-panel'), (p) => far(w1, p) > 1 && p.ahead > 0.6, 'the back turned for three seconds: the card comes in front once more', 8000);
	await closeAll();
	await iwer.pose(page, 'head', HEAD); await iwer.frames(page, 4);
	await both();

	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
