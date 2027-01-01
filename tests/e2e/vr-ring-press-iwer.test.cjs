// THE RING IN VR: A SECTOR NEEDS A FRESH PRESS (vr/radial.js ringPressFresh, Scene's select handlers), emulated Quest 3.
// A trigger takes what its ray is on when the press is LET GO. A ring that changed its sectors while the trigger
// was down is not answered by that press. The rows send selectstart, select, selectend themselves.
//   1. the ring gains a person while the trigger is down over a sector: nothing; then a normal press works
//   2. a ring entry added by a module while the trigger is down: nothing; a fresh press runs it
//   3. opening a ring, then pressing inside it works; the press that opened it does not also answer inside it
//   4. hold to open (the menu button held, let go over a sector) is unchanged
//   5. the ring moves in front of the person under a held trigger: nothing; a fresh press works
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-ring-press-iwer.test.cjs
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

	const ring = () => g(() => { const s = window.__tp.test.v1, r = (st) => { let v; st.subscribe((x) => (v = x))(); return v; }; return { open: r(s.vrMenuOpen), ring: r(s.vrRadialMenu.activeRing), ids: s.vrRadialMenu.ringEntries(r(s.vrRadialMenu.activeRing)).map((e) => e.id) }; });
	const send = (type) => g((type) => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		[0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === 'left').dispatchEvent({ type });
	}, type);
	/** the left controller points at a sector; returns what its ray is on */
	const aimAt = async (id) => {
		let on = null;
		for (let n = 0; n < 30 && on !== id; n++) {
			const ok = await g((id) => {
				const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
				const menu = sc.getObjectByName('vr-quick-menu'), tile = menu?.getObjectByName('vrmenu-' + id);
				if (!tile) return false;
				tile.geometry.computeBoundingBox();
				const at = tile.localToWorld(tile.geometry.boundingBox.getCenter(new T.Vector3()));
				const from = at.clone().addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(menu.getWorldQuaternion(new T.Quaternion())), 0.3);
				const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, at, new T.Vector3(0, 1, 0)));
				const t = window.__iwer.device.controllers.left;
				t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
				return true;
			}, id);
			if (!ok) { await page.waitForTimeout(150); continue; }
			await iwer.frames(page, 5);
			on = await g(() => { let r; const s = window.__tp.test.v1; s.globalRenderer.subscribe((v) => (r = v))(); const i = [0, 1].find((n) => r.xr.getController(n).userData.handedness === 'left'); return s.vrControls.raycastMenu(i); });
		}
		return on;
	};
	const press = async () => { await send('selectstart'); await page.waitForTimeout(100); await send('select'); await send('selectend'); await iwer.frames(page, 4); };
	const people = (ids) => g((ids) => window.__tp.test.v1.userdata.set(ids.map((id) => [id, { name: id.slice(0, 6) }])), ids);
	const toRing = (name) => g((name) => { const s = window.__tp.test.v1; s.vrMenuOpen.set(true); s.vrRadialMenu.resetRings(); if (name !== 'root') s.vrRadialMenu.pushRing(name); }, name);

	// --- 1. someone joins while the trigger is down over a person's sector ---
	await people(['peer-anna-0001', 'peer-bert-0002']);
	await toRing('people'); await iwer.frames(page, 8);
	h.check((await aimAt('people:peer-anna-0001')) === 'people:peer-anna-0001', `premise: the ray is on a person's sector (${(await ring()).ids.join()})`);
	await send('selectstart');
	await people(['peer-anna-0001', 'peer-bert-0002', 'peer-cleo-0003']); await iwer.frames(page, 8);
	h.check((await ring()).ids.length === 3, 'premise: the ring gained a person while the trigger was down');
	h.check(!!(await aimAt('people:peer-bert-0002')), 'premise: the ray is on a sector when the press is let go');
	await send('select'); await send('selectend'); await iwer.frames(page, 4);
	h.check((await ring()).ring === 'people', `a press that was down while the ring changed takes no sector (ring ${(await ring()).ring})`);
	await aimAt('people:peer-bert-0002');
	await press();
	h.check((await ring()).ring === 'peer', `a normal press takes the sector (ring ${(await ring()).ring})`);

	// a let-go whose press start nobody saw takes nothing either
	await toRing('people'); await iwer.frames(page, 8);
	await aimAt('people:peer-anna-0001');
	await send('select'); await send('selectend'); await iwer.frames(page, 4);
	h.check((await ring()).ring === 'people', `a let-go with no known press start takes no sector (ring ${(await ring()).ring})`);

	// the ring takes a new place (in front of the person) with the same sectors, under a held trigger
	await toRing('people'); await iwer.frames(page, 8);
	await aimAt('people:peer-anna-0001');
	await send('selectstart');
	const before = await g(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); return sc.getObjectByName('vr-quick-menu').getWorldPosition(new s.THREE.Vector3()).toArray(); });
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace').set('front')); await iwer.frames(page, 10);
	const after = await g(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); return sc.getObjectByName('vr-quick-menu').getWorldPosition(new s.THREE.Vector3()).toArray(); });
	h.check(Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]) > 0.15, 'premise: the ring moved in front while the trigger was down');
	h.check((await ring()).ids.length === 3, 'premise: its sectors are the same');
	h.check(!!(await aimAt('people:peer-bert-0002')), 'premise: the ray is on a sector of the moved ring');
	await send('select'); await send('selectend'); await iwer.frames(page, 4);
	h.check((await ring()).ring === 'people', `a press that was down while the ring moved in front takes no sector (ring ${(await ring()).ring})`);
	await aimAt('people:peer-bert-0002');
	await press();
	h.check((await ring()).ring === 'peer', `a fresh press on the moved ring works (ring ${(await ring()).ring})`);
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuPlace').set('auto')); await iwer.frames(page, 6);

	// --- 2. a module's entry appears under a held trigger ---
	await toRing('people'); await iwer.frames(page, 8);
	await aimAt('people:peer-anna-0001');
	await send('selectstart');
	await g(() => { window.__ringRan = 0; window.__tp.test.v1.vrRadialMenu.registerVRMenuEntry({ id: 'testmod:grant', group: 'people', label: 'Grant', order: -5, action: () => window.__ringRan++ }); });
	await iwer.frames(page, 8);
	h.check((await aimAt('testmod:grant')) === 'testmod:grant', 'premise: the ray is on the new entry when the press is let go');
	await send('select'); await send('selectend'); await iwer.frames(page, 4);
	h.check((await g(() => window.__ringRan)) === 0, 'an entry that appeared under a held trigger is not run by that press');
	await aimAt('testmod:grant');
	await press();
	h.check((await g(() => window.__ringRan)) === 1, 'a fresh press runs it');
	await g(() => window.__tp.test.v1.vrRadialMenu.unregisterVRMenuEntry('testmod:grant', 'people'));

	// --- 3. opening a ring, then pressing inside it ---
	await toRing('root'); await iwer.frames(page, 8);
	h.check((await aimAt('nav:tools')) === 'nav:tools', 'premise: the ray is on Tools');
	await send('selectstart'); await page.waitForTimeout(100); await send('select');
	await iwer.frames(page, 6);
	h.check((await ring()).ring === 'tools', `a press opens the Tools ring (ring ${(await ring()).ring})`);
	h.check(!!(await aimAt('nav:people')), 'premise: the ray is on People inside it');
	await send('select'); await send('selectend'); await iwer.frames(page, 4); // the same press, still down, answers again
	h.check((await ring()).ring === 'tools', `the press that opened the ring does not also answer inside it (ring ${(await ring()).ring})`);
	await aimAt('nav:people');
	await press();
	h.check((await ring()).ring === 'people', `a press inside the opened ring works (ring ${(await ring()).ring})`);

	// --- 4. hold to open: the menu button held, let go over a sector ---
	await g(() => { const s = window.__tp.test.v1; s.vrMenuOpen.set(false); s.vrRadialMenu.resetRings(); s.vrSettingsSchema.vrSettingRow('menuHold').set(true); });
	await iwer.frames(page, 6);
	await iwer.button(page, 'right', 'b-button', true); await iwer.frames(page, 8);
	h.check((await ring()).open, 'hold to open: the ring is up while the menu button is held');
	await aimAt('nav:tools'); await iwer.frames(page, 6);
	await iwer.button(page, 'right', 'b-button', false); await iwer.frames(page, 8);
	h.check((await ring()).ring === 'tools', `hold to open: letting go over a sector takes it, as before (ring ${(await ring()).ring})`);
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuHold').set(false));

	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
