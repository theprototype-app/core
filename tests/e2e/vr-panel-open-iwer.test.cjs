// A VR PANEL OPENS OVER TWO PICTURES (vr/openSteps.js), emulated Quest 3. For the ring, Settings and Properties:
//   1. one picture hidden, then the whole panel; while hidden the laser finds nothing and the beam's groups leave it out
//   2. a press that began while it was hidden does nothing, let go over it later or at once; a fresh press works
//   3. closed while hidden: nothing stays; closed and opened at once: one whole panel
//   4. a stick press while it is hidden does nothing
//   5. VR left while it is hidden: it is closed
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-panel-open-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const PANELS = {
	ring: { open: 'vrMenuOpen', group: 'vr-quick-menu', part: 'vrmenu-nav:settings', state: 'ring' },
	settings: { open: 'vrSettingsPanelOpen', group: 'vr-settings-panel', part: 'vrsettings-vrset:page:display', state: 'page' },
	props: { open: 'vrPropsPanelOpen', group: 'vr-props-panel', part: 'vrprops-visible', state: 'visible' }
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await g(async () => {
		const s = window.__tp.test.v1;
		const get = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		const box = get(s.objectsGroup).children.at(-1);
		box.position.set(0, 0.5, -3);
		s.objectActions.selectObject(box.uuid);
		const schema = await import('/src/lib/vr/settingsSchema.js');
		const controls = s.vrControls;
		const slot = () => [0, 1].find((n) => get(s.globalRenderer).xr.getController(n).userData.handedness === 'left');
		window.T = {
			get, s, box, schema, slot,
			send: (...types) => types.forEach((type) => get(s.globalRenderer).xr.getController(slot()).dispatchEvent({ type })),
			state: (k) => (k === 'ring' ? get(s.vrRadialMenu.activeRing) : k === 'page' ? get(schema.vrSettingsPage) : box.visible),
			reset: () => { s.vrRadialMenu.resetRings(); schema.vrSettingsPage.set(schema.VR_PANEL_TABS[0].id); box.visible = true; },
			hit: () => controls.raycastMenu(slot()) ?? controls.raycastSettings(slot()) ?? controls.raycastProps(slot()),
			/** opens a panel; `during` runs in its first picture; gives what each picture after it drew: parts, or h + parts */
			watch: (p, during) => new Promise((done) => {
				const r = get(s.globalRenderer), scene = get(s.globalScene), old = r.render, seen = [];
				let n = 0;
				r.render = function (a, c) {
					if (a === scene && r.xr.isPresenting) {
						const group = scene.getObjectByName(p.group);
						let parts = 0;
						group?.traverse((o) => o.isMesh && o.name !== 'vr-panel-draw' && parts++);
						seen.push(!group ? '-' : (group.visible ? '' : 'h') + parts);
						if (++n === 1) window.T.first = during?.();
					}
					return old.call(this, a, c);
				};
				s[p.open].set(true);
				setTimeout(() => { r.render = old; done(seen); }, 500);
			})
		};
	});
	const enter = async () => {
		await iwer.enter(page);
		await g(() => window.T.s.vrMenuHand.set('right'));
		await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
		await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]);
		await iwer.frames(page, 8);
	};
	await enter();
	/** the left controller points at the middle of a part; gives what its ray is on */
	const aim = async (p) => {
		let on = null;
		for (let n = 0; n < 20 && !on; n++) {
			await g((p) => {
				const { s, get } = window.T, V = s.THREE, menu = get(s.globalScene).getObjectByName(p.group), part = menu?.getObjectByName(p.part);
				if (!part) return;
				part.geometry.computeBoundingBox();
				const at = part.localToWorld(part.geometry.boundingBox.getCenter(new V.Vector3()));
				const from = at.clone().addScaledVector(new V.Vector3(0, 0, 1).applyQuaternion(menu.getWorldQuaternion(new V.Quaternion())), 0.3);
				const q = new V.Quaternion().setFromRotationMatrix(new V.Matrix4().lookAt(from, at, new V.Vector3(0, 1, 0)));
				const t = window.__iwer.device.controllers.left;
				// the person may stand away from the headset's own origin: the same step for the controller
				const c = get(s.globalRenderer).xr.getController(window.T.slot());
				from.sub(c.getWorldPosition(new V.Vector3())).add(new V.Vector3(t.position.x, t.position.y, t.position.z));
				t.position.set(from.x, from.y, from.z);
				t.quaternion.set(q.x, q.y, q.z, q.w);
			}, p);
			await iwer.frames(page, 5);
			on = await g(() => window.T.hit());
		}
		return on;
	};
	const close = async (p) => { await g((p) => { window.T.s[p.open].set(false); window.T.reset(); }, p); await iwer.frames(page, 5); };
	const openIt = (p, during = 'null') => g(([p, during]) => window.T.watch(p, () => new Function('p', 'return ' + during)(p)), [p, during]);
	const state = (p) => g((p) => window.T.state(p.state), p);

	for (const [name, p] of Object.entries(PANELS)) {
		await g(() => window.T.reset());
		await openIt(p); // the first opening also loads code
		h.check(!!(await aim(p)), `${name}: premise: the ray is on ${p.part}`);
		const before = await state(p);
		await close(p);

		const seen = await openIt(p, 'window.T.hit() ?? "nothing"');
		const whole = seen.at(-1);
		h.check(seen[0].startsWith('h') && seen.slice(1).every((x) => x === whole) && +whole > 2 + +seen[0].slice(1), `${name}: one hidden picture, then whole in every one (${seen.slice(0, 5).join()})`);
		h.check((await g(() => window.T.first)) === 'nothing', `${name}: hidden, the laser finds nothing`);
		h.check(!!(await g(() => window.T.hit())), `${name}: shown, the laser finds it`);
		await close(p);

		await openIt(p, 'window.T.send("selectstart")');
		await g(() => window.T.send('select', 'selectend')); await iwer.frames(page, 4);
		h.check((await state(p)) === before && (await g(() => !!window.T.hit())), `${name}: a press that began while it was hidden, let go over it: nothing (${await state(p)})`);
		await g(() => window.T.send('selectstart', 'select', 'selectend')); await iwer.frames(page, 4);
		h.check((await state(p)) !== before, `${name}: a fresh press works (${before} -> ${await state(p)})`);
		await close(p);

		await openIt(p, 'window.T.send("selectstart", "select", "selectend")');
		h.check((await state(p)) === before && (await g((p) => window.T.get(window.T.s[p.open]), p)), `${name}: a whole press while it was hidden: nothing`);
		await close(p);

		await openIt(p, 'window.T.s[p.open].set(false)');
		h.check(!(await g((p) => !!window.T.get(window.T.s.globalScene).getObjectByName(p.group) || window.T.get(window.T.s[p.open]), p)), `${name}: closed while hidden: nothing stays`);
		const again = await openIt(p, '(window.T.s[p.open].set(false), window.T.s[p.open].set(true))');
		const groups = await g((p) => { let n = 0; window.T.get(window.T.s.globalScene).traverse((o) => o.name === p.group && n++); return n; }, p);
		h.check(again.at(-1) === whole && groups === 1, `${name}: closed and opened at once: one whole panel (${again.slice(0, 5).join()}, ${groups})`);
		h.check(!!(await g(() => window.T.hit())), `${name}: and the laser finds it`);
		await close(p);
	}

	// 4. the stick, pressed in the picture the ring is hidden in (a centred press takes the hub: Object, as a box is selected)
	const stick = (down) => iwer.button(page, 'left', 'thumbstick', down);
	await iwer.pose(page, 'left', [-0.6, 1.0, 0.5]); await iwer.frames(page, 4);
	await g(() => { const o = window.T.s.vrMenuOpen; window.__iwer.device.controllers.left.updateButtonValue('thumbstick', 1); o.set(true); });
	await iwer.frames(page, 30);
	h.check((await state(PANELS.ring)) === 'root', `the stick pressed while the ring is hidden takes nothing (${await state(PANELS.ring)})`);
	await stick(false); await iwer.frames(page, 4); await stick(true); await iwer.frames(page, 4); await stick(false);
	h.check((await state(PANELS.ring)) !== 'root', `pressed once it is shown it takes the hub (${await state(PANELS.ring)})`);
	await close(PANELS.ring);

	// 5. leaving VR before it was shown
	for (const [name, p] of Object.entries(PANELS)) {
		// no more pictures, or one could still show it before the session is over
		await g(async (p) => { const x = window.T.get(window.T.s.globalRenderer).xr.getSession(); x.requestAnimationFrame = () => 0; await new Promise((f) => setTimeout(f, 60)); window.T.s[p.open].set(true); await new Promise((f) => setTimeout(f, 60)); await x.end(); }, p);
		await page.waitForTimeout(300);
		h.check(!(await g((p) => !!window.T.get(window.T.s.globalScene).getObjectByName(p.group) || window.T.get(window.T.s[p.open]), p)), `${name}: VR left while it is hidden: closed, nothing stays`);
		await enter();
		h.check((await openIt(p)).at(-1) > 2, `${name}: and it opens whole in the next session`);
		await close(p);
	}
	await h.finish(browser);
});
