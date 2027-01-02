// MENU STYLE: THE TABLET (vr/menuTablet.js, VRMenuTablet.svelte) and the selector "Menu style". Emulated Quest 3.
//   1. Round is the style until somebody picks another; the row is in VR Settings and in desktop Settings
//   2. picked while the menu is open: the tablet is there at once, no reload; it draws the one list (menuList.js)
//   3. every button is large enough and far enough from the next
//   4. the laser presses: a side button opens its page, an item does its job, Close closes; side to side, Back does not walk
//   5. the stick moves a cursor over the buttons and the trigger takes it
//   6. one hand alone: the tablet stands in front and that hand presses it
//   7. one panel at a time: opening Chat from the tablet closes Settings
//   8. a card that asks wins the press and the pointer, wherever the tablet stands or whatever the stick holds lit
//   9. from the tablet back to Round through its own Settings page
//  10. a tablet that cannot load: the round menu is there
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-menu-tablet-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	const HOME = { left: [-0.2, 1.25, -0.35], right: [0.2, 1.25, -0.35] };
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	await iwer.pose(page, 'left', HOME.left); await iwer.pose(page, 'right', HOME.right); await iwer.frames(page, 4);

	const read = (name) => g((n) => { let v; const s = window.__tp.test.v1; (s[n] ?? s.vrControls[n]).subscribe((x) => (v = x))(); return v; }, name);
	const ringNow = () => g(() => { let v; window.__tp.test.v1.vrRadialMenu.activeRing.subscribe((x) => (v = x))(); return v; });
	const row = () => g(() => { const r = window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle'); return r && { value: r.get(), options: r.options.map((o) => o.value), page: r.page, desktop: r.desktop !== false }; });
	const setStyle = (v) => g((v) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle').set(v), v); // the way a person sets it
	/** the menu as drawn: its style, its buttons with their size in the world (metres) */
	const menu = () => g(() => {
		const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const m = sc.getObjectByName('vr-quick-menu'); if (!m) return null;
		const tiles = [];
		m.traverse((o) => {
			if (!o.name?.startsWith('vrmenu-') || o.name === 'vrmenu-chat-badge') return;
			o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox, sc = o.getWorldScale(new T.Vector3());
			const c = o.localToWorld(b.getCenter(new T.Vector3()));
			tiles.push({ id: o.name.slice(7), w: (b.max.x - b.min.x) * sc.x, h: (b.max.y - b.min.y) * sc.y, at: c.toArray(), local: o.position.toArray() });
		});
		return { style: m.userData.menuStyle ?? 'round', ids: tiles.map((t) => t.id), tiles, scale: m.scale.x, at: m.getWorldPosition(new T.Vector3()).toArray() };
	});
	const list = (ring, sel = false) => g(({ ring, sel }) => { const p = window.__tp.test.v1.menuList.menuPage(ring, sel); return { out: p.out.id, items: p.items.map((i) => ({ id: i.id, page: i.page })) }; }, { ring, sel });
	/** point a controller at a button of the menu from 0.3 m in front of it; returns what its ray is on */
	const aimAt = async (hand, id) => {
		let on = null;
		for (let n = 0; n < 30 && on !== id; n++) {
			const ok = await g(({ hand, id }) => {
				const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
				const m = sc.getObjectByName('vr-quick-menu'), tile = m?.getObjectByName('vrmenu-' + id);
				if (!tile) return false;
				tile.geometry.computeBoundingBox();
				const at = tile.localToWorld(tile.geometry.boundingBox.getCenter(new T.Vector3()));
				const from = at.clone().addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(m.getWorldQuaternion(new T.Quaternion())), 0.3);
				const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, at, new T.Vector3(0, 1, 0)));
				const t = window.__iwer.device.controllers[hand];
				t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
				return true;
			}, { hand, id });
			if (!ok) { await page.waitForTimeout(150); continue; }
			await iwer.frames(page, 5);
			on = await rayOn(hand);
		}
		return on;
	};
	const rayOn = (hand) => g((hand) => { let r; const s = window.__tp.test.v1; s.globalRenderer.subscribe((v) => (r = v))(); const i = [0, 1].find((n) => r.xr.getController(n).userData.handedness === hand); return s.vrControls.raycastMenu(i); }, hand);
	const send = (hand, type) => g(({ hand, type }) => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		[0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === hand).dispatchEvent({ type });
	}, { hand, type });
	const press = async (hand) => { await send(hand, 'selectstart'); await page.waitForTimeout(100); await send(hand, 'select'); await send(hand, 'selectend'); await iwer.frames(page, 6); };
	const openMenu = async () => {
		if (await read('vrMenuOpen')) return;
		await iwer.button(page, 'right', 'b-button', true); await iwer.frames(page, 4);
		await iwer.button(page, 'right', 'b-button', false); await iwer.frames(page, 10);
	};
	const toPage = (ring) => g((ring) => { const s = window.__tp.test.v1; s.vrRadialMenu.resetRings(); if (ring !== 'root') s.vrRadialMenu.pushRing(ring); }, ring);
	const count = () => g(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((grp) => r(grp.children.length))()));

	// --- 1. Round until somebody picks ---
	const r0 = await row();
	h.check(r0?.value === 'round' && r0.options.join() === 'round,tablet', `the style is Round until somebody picks another; the selector offers what exists (${JSON.stringify(r0)})`);
	h.check(r0?.page === 'controls' && r0.desktop === true, 'the row is on the Controls page of VR Settings and in desktop Settings');
	await openMenu();
	await h.eventually(menu, (m) => !!m && m.style === 'round' && m.ids.length >= 9, 'premise: the menu button opens the round menu', 8000);

	// --- 2. picked while the menu is open ---
	await setStyle('tablet');
	await h.eventually(menu, (m) => !!m && m.style === 'tablet', 'Tablet picked while the menu is open: the tablet is there at once, no reload', 15000);
	h.check((await read('vrMenuOpen')) === true && (await ringNow()) === 'root', 'the menu stays open on its page');
	let m = await menu();
	const root = await list('root');
	const pages = root.items.filter((i) => i.page).map((i) => i.id);
	const acts = root.items.filter((i) => !i.page).map((i) => i.id);
	h.check(pages.length >= 4 && pages.every((id) => m.ids.includes(id)), `the side holds the first page's pages (${pages.join()})`);
	h.check(acts.every((id) => m.ids.includes(id)) && m.ids.includes('close'), `the rest of the first page is on it as buttons, and Close (${acts.join()})`);
	// the first page has few items of its own: under them stand the first of Add, one press nearer
	const addFirst = (await list('add')).items.filter((i) => !i.page).map((i) => i.id);
	const quick = m.ids.filter((id) => addFirst.includes(id));
	h.check(quick.length >= 3 && quick.length <= 6 && quick.join() === addFirst.slice(0, quick.length).join(), `the first page also shows the first items of Add, in their order (${quick.join()})`);
	const extra = m.ids.filter((id) => !root.items.some((i) => i.id === id) && !quick.includes(id) && !['close', 'obj:duplicate', 'tablet:more'].includes(id));
	h.check(extra.length === 0, `it shows no button that is not in the list (${extra.join() || 'none'})`);
	const q0 = await count();
	h.check((await aimAt('left', quick[0])) === quick[0], `premise: the ray is on a quick item (${quick[0]})`);
	await press('left');
	await h.eventually(count, (n) => n === q0 + 1, 'a press on a quick item does its job from the first page (one more object)', 6000);
	await openMenu(); await toPage('root'); await iwer.frames(page, 8);
	m = await menu();
	await toPage('add'); await iwer.frames(page, 10);
	m = await menu();
	const add = (await list('add')).items.map((i) => i.id);
	const shownAdd = m.ids.filter((id) => add.includes(id));
	h.check(shownAdd.length >= 6 && (shownAdd.length === add.length || m.ids.includes('tablet:more')), `a page shows its items, a long one in parts with More (${shownAdd.length} of ${add.length})`);
	if (m.ids.includes('tablet:more')) {
		h.check((await aimAt('left', 'tablet:more')) === 'tablet:more', 'premise: the ray is on More');
		await press('left');
		const m2 = await menu();
		const rest = m2.ids.filter((id) => add.includes(id));
		h.check(rest.length >= 1 && rest.every((id) => !shownAdd.includes(id)) && shownAdd.length + rest.length === add.length, `More shows the rest: every item of the page once (${shownAdd.length} + ${rest.length} of ${add.length})`);
	}

	// --- 3. sizes ---
	await toPage('add'); await iwer.frames(page, 10);
	m = await menu();
	const small = m.tiles.filter((t) => Math.min(t.w, t.h) < 0.022 - 1e-6);
	h.check(m.tiles.length >= 12 && small.length === 0, `every button is at least 22 mm (${m.tiles.length} buttons, smallest ${(Math.min(...m.tiles.map((t) => Math.min(t.w, t.h))) * 1000).toFixed(1)} mm)`);
	let gap = Infinity;
	for (const a of m.tiles) for (const b of m.tiles) if (a !== b) {
		const dx = Math.abs(a.local[0] - b.local[0]) - (a.w + b.w) / 2 / m.scale, dy = Math.abs(a.local[1] - b.local[1]) - (a.h + b.h) / 2 / m.scale;
		gap = Math.min(gap, Math.max(dx, dy));
	}
	h.check(gap >= 0.012 - 1e-4, `and at least 12 mm from the next (${(gap * 1000).toFixed(1)} mm)`);

	// a button in the shape its item asks for: the press area is the shape that is seen
	await g(() => window.__tp.test.v1.vrRadialMenu.registerVRMenuEntry({ id: 't:hex', group: 'scene', label: 'Hex', order: -1, shape: 'hexagon', action: () => (window.__hexPressed = (window.__hexPressed ?? 0) + 1) }));
	await toPage('scene'); await iwer.frames(page, 10);
	const hex = await g(() => {
		const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const m = sc.getObjectByName('vr-quick-menu'), tile = m.getObjectByName('vrmenu-t:hex'), other = m.getObjectByName('vrmenu-grid');
		tile.geometry.computeBoundingBox(); const b = tile.geometry.boundingBox;
		const hit = (x, y) => { const at = tile.localToWorld(new T.Vector3(x, y, 0)), n = new T.Vector3(0, 0, 1).applyQuaternion(m.getWorldQuaternion(new T.Quaternion())); return new T.Raycaster(at.clone().addScaledVector(n, 0.2), n.clone().negate()).intersectObject(tile).length > 0; };
		return { points: tile.geometry.attributes.position.count, others: other?.geometry.attributes.position.count, middle: hit(0, 0), corner: hit(b.max.x * 0.97, b.max.y * 0.97), edge: hit(b.max.x * 0.97, 0) };
	});
	h.check(hex.points === 6 && hex.others > 6 && hex.middle && hex.edge && !hex.corner, `an item that asks for a hexagon is drawn as one, and a ray at the cut-off corner misses it (${JSON.stringify(hex)})`);
	await g(() => window.__tp.test.v1.vrRadialMenu.unregisterVRMenuEntry('t:hex', 'scene'));

	// --- 4. the laser ---
	await toPage('root'); await iwer.frames(page, 8);
	h.check((await aimAt('left', 'nav:scene')) === 'nav:scene', 'premise: the ray is on a side button');
	await press('left');
	h.check((await ringNow()) === 'scene', `a press on a side button opens its page (${await ringNow()})`);
	h.check((await aimAt('left', 'nav:add')) === 'nav:add', 'premise: the ray is on another side button');
	await press('left');
	h.check((await ringNow()) === 'add' && (await menu()).ids.includes('close') && !(await menu()).ids.includes('back'), 'from one side page to another: the way out is Close, Back does not walk through the pages');
	const n0 = await count();
	h.check((await aimAt('left', 'box')) === 'box', 'premise: the ray is on an item');
	await press('left');
	await h.eventually(count, (n) => n === n0 + 1, 'a press on an item does its job (Add, Cube: one more object)', 6000);
	await openMenu(); await toPage('add'); await iwer.frames(page, 8);
	// a press that was down while the page changed takes nothing (the fresh-press rule of the ring holds for every style)
	await aimAt('left', 'box');
	await send('left', 'selectstart');
	await toPage('scene'); await iwer.frames(page, 8);
	const under = await rayOn('left');
	await send('left', 'select'); await send('left', 'selectend'); await iwer.frames(page, 6);
	h.check(!!under && (await ringNow()) === 'scene' && (await count()) === n0 + 1, `a press that was down while the page changed takes no button (the ray was on ${under})`);
	h.check((await aimAt('left', 'close')) === 'close', 'premise: the ray is on Close');
	await press('left');
	h.check((await read('vrMenuOpen')) === false, 'Close closes the tablet');

	// --- 5. the stick ---
	await openMenu(); await toPage('root'); await iwer.frames(page, 8);
	await iwer.pose(page, 'left', [-0.5, 0.9, 0.3], { pitch: 1.2 }); await iwer.frames(page, 6); // the laser away from the tablet
	h.check((await rayOn('left')) === null, 'premise: the laser is not on the tablet');
	const flick = async (x, y) => { await iwer.stick(page, 'left', x, y); await iwer.frames(page, 4); await iwer.stick(page, 'left', 0, 0); await page.waitForTimeout(260); await iwer.frames(page, 4); };
	await flick(0, 1);
	const lit1 = await read('vrHovered');
	const firstOfPage = acts.find((id) => !['undo', 'redo'].includes(id)); // undo and redo stand on top
	h.check(!!lit1 && lit1 === firstOfPage, `a flick of the stick lights the first button of the page (${lit1})`);
	await flick(-1, 0);
	const lit2 = await read('vrHovered');
	// the cube made above is selected, so Selected is the first page of the side
	const sidePages = { 'nav:object': 'object', ...Object.fromEntries(root.items.filter((i) => i.page).map((i) => [i.id, i.page])) };
	h.check(lit2 in sidePages && lit2 !== lit1, `a flick to the left goes to the side (${lit2})`);
	await press('left');
	h.check((await ringNow()) === sidePages[lit2], `and the trigger takes the button the stick holds (${await ringNow()})`);

	// --- 6. one hand alone ---
	await toPage('root');
	await g(() => (window.__iwer.device.controllers.right.connected = false));
	await page.waitForTimeout(2600); await iwer.frames(page, 10);
	m = await menu();
	h.check(!!m && m.style === 'tablet' && m.scale > 1.2, `one hand alone: the tablet stands in front, larger (scale ${m?.scale.toFixed(2)})`);
	h.check((await aimAt('left', 'nav:tools')) === 'nav:tools', 'premise: the hand that is there points at it');
	await press('left');
	h.check((await ringNow()) === 'tools', 'and presses it');
	await g(() => (window.__iwer.device.controllers.right.connected = true));
	await iwer.pose(page, 'left', HOME.left); await iwer.pose(page, 'right', HOME.right);
	await g(() => window.__tp.test.v1.vrMenuOpen.set(false)); await iwer.frames(page, 10);

	// --- 7. one panel at a time ---
	await g(() => window.__tp.test.v1.vrSettingsPanelOpen.set(true)); await iwer.frames(page, 6);
	await openMenu(); await toPage('root'); await iwer.frames(page, 8);
	h.check((await read('vrSettingsPanelOpen')) === true && (await aimAt('left', 'chat')) === 'chat', 'premise: Settings is open and the ray is on Chat');
	await press('left');
	h.check((await read('vrChatPanelOpen')) === true && (await read('vrSettingsPanelOpen')) === false, 'Chat opened from the tablet closes Settings: one panel at a time');
	await g(() => { const s = window.__tp.test.v1; s.vrChatPanelOpen.set(false); s.vrMenuOpen.set(false); }); await iwer.frames(page, 8);

	// --- 8. a card that asks wins ---
	const cardWait = () => g(() => window.__tp.test.v1.cardArm.shownDebug().waitLeft);
	const asks = async () => (await read('pendingApprovals')).length;
	/** the pointing hand's ray goes THROUGH a tablet button and on to the card's Deny */
	const through = (hand, id) => g(({ hand, id }) => {
		const s = window.__tp.test.v1, T = s.THREE; let sc, r; s.globalScene.subscribe((v) => (sc = v))(); s.globalRenderer.subscribe((v) => (r = v))();
		const tile = sc.getObjectByName('vr-quick-menu')?.getObjectByName('vrmenu-' + id), no = sc.getObjectByName('vr-approve-panel')?.getObjectByName('vrapprove-no');
		if (!tile || !no) return null;
		const a = tile.getWorldPosition(new T.Vector3()), b = no.getWorldPosition(new T.Vector3());
		const from = a.clone().addScaledVector(a.clone().sub(b).normalize(), 0.25);
		const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, b, new T.Vector3(0, 1, 0)));
		const t = window.__iwer.device.controllers[hand];
		t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
		return true;
	}, { hand, id });
	const both = (hand) => g((hand) => { let r; const s = window.__tp.test.v1; s.globalRenderer.subscribe((v) => (r = v))(); const i = [0, 1].find((n) => r.xr.getController(n).userData.handedness === hand); return { menu: s.vrControls.raycastMenu(i), card: s.vrControls.raycastApprove(i) }; }, hand);
	for (const menuHand of ['right', 'left']) {
		const point = menuHand === 'right' ? 'left' : 'right';
		await g((v) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuHand').set(v), menuHand);
		await iwer.pose(page, 'left', HOME.left); await iwer.pose(page, 'right', HOME.right); await iwer.frames(page, 6);
		await g(() => { const s = window.__tp.test.v1; s.vrMenuOpen.set(true); s.vrRadialMenu.resetRings(); s.pendingApprovals.set([{ peerId: 'peer-card-wins-01' }]); });
		await iwer.frames(page, 12);
		let hit = null;
		for (const id of ['nav:add', 'nav:scene', 'nav:tools', 'objects', 'chat', 'undo', 'redo']) {
			if (!(await through(point, id))) continue;
			await iwer.frames(page, 5);
			hit = await both(point);
			if (hit.menu && hit.card === 'approve:no') break;
		}
		h.check(!!hit && !!hit.menu && hit.card === 'approve:no', `premise (menu hand ${menuHand}): one ray is on a tablet button AND on the card's Deny (${JSON.stringify(hit)})`);
		for (let n = 0; n < 40 && (await cardWait()) > 0; n++) await page.waitForTimeout(100); // the card's own wait, no row
		await iwer.frames(page, 4);
		h.check((await read('vrHovered')) === 'approve:no', `the pointer lights the card, not the tablet button under it (${await read('vrHovered')})`);
		await press(point);
		h.check((await asks()) === 0 && (await ringNow()) === 'root' && (await read('vrMenuOpen')) === true, `the press answers the card and takes no tablet button (asks ${await asks()}, page ${await ringNow()})`);
		// the stick holds a tablet button lit, the ray is on the card only: the card is answered
		await g(() => window.__tp.test.v1.pendingApprovals.set([{ peerId: 'peer-card-wins-02' }])); await iwer.frames(page, 10);
		await g(({ point }) => {
			const s = window.__tp.test.v1, T = s.THREE; let sc; s.globalScene.subscribe((v) => (sc = v))();
			const panel = sc.getObjectByName('vr-approve-panel'), no = panel.getObjectByName('vrapprove-no');
			const at = no.getWorldPosition(new T.Vector3());
			const from = at.clone().addScaledVector(new T.Vector3(0, 0, 1).applyQuaternion(panel.getWorldQuaternion(new T.Quaternion())), 0.3);
			const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(from, at, new T.Vector3(0, 1, 0)));
			const t = window.__iwer.device.controllers[point]; t.position.set(from.x, from.y, from.z); t.quaternion.set(q.x, q.y, q.z, q.w);
		}, { point });
		await iwer.frames(page, 5);
		await iwer.stick(page, menuHand, 0, 1); await iwer.frames(page, 6);
		const held = await g(() => window.__tp.test.v1.vrControls.radialStickSelection());
		const onCard = await both(point);
		for (let n = 0; n < 40 && (await cardWait()) > 0; n++) await page.waitForTimeout(100); // the card's own wait, no row
		await press(point);
		await iwer.stick(page, menuHand, 0, 0); await iwer.frames(page, 4);
		h.check(onCard.card === 'approve:no' && (await asks()) === 0 && (await ringNow()) === 'root', `the stick on a tablet button, the ray on the card: the card is answered (stick held ${held}, asks ${await asks()}, page ${await ringNow()})`);
		await g(() => { const s = window.__tp.test.v1; s.pendingApprovals.set([]); s.vrMenuOpen.set(false); }); await iwer.frames(page, 8);
	}
	await g(() => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuHand').set('right'));
	await iwer.pose(page, 'left', HOME.left); await iwer.pose(page, 'right', HOME.right); await iwer.frames(page, 6);

	// --- 8b. a card appears while the stick holds a tablet button lit: the stick lets go once ---
	await g(() => { const s = window.__tp.test.v1; s.pendingApprovals.set([]); s.vrMenuOpen.set(true); s.vrRadialMenu.resetRings(); }); await iwer.frames(page, 10);
	await iwer.pose(page, 'left', [-0.5, 0.9, 0.3], { pitch: 1.2 }); await iwer.frames(page, 6); // the laser on nothing
	await flick(0, 1); await flick(-1, 0);
	const heldBefore = await g(() => window.__tp.test.v1.vrControls.radialStickSelection());
	h.check(!!heldBefore && (await rayOn('left')) === null, `premise: the stick holds a tablet button lit, the laser is on nothing (${heldBefore})`);
	await g(() => window.__tp.test.v1.pendingApprovals.set([{ peerId: 'peer-card-wins-03' }])); await iwer.frames(page, 8);
	const heldAfter = await g(() => window.__tp.test.v1.vrControls.radialStickSelection());
	const ringBefore = await ringNow();
	await press('left'); // a trigger that misses the card
	h.check(heldAfter === null && (await ringNow()) === ringBefore && (await asks()) === 1, `a card appears: the stick's button lets go, and a trigger that misses the card presses nothing (held ${heldAfter}, page ${await ringNow()})`);
	await flick(0, 1);
	h.check(!!(await g(() => window.__tp.test.v1.vrControls.radialStickSelection())), 'a new flick lights a button again');
	await g(() => { const s = window.__tp.test.v1; s.pendingApprovals.set([]); s.vrMenuOpen.set(false); }); await iwer.frames(page, 8);
	await iwer.pose(page, 'left', HOME.left); await iwer.frames(page, 4);

	// --- 8c. no page may vanish: something selected (the cube made above still is) and two pages from modules on the first page ---
	await g(() => {
		const s = window.__tp.test.v1, R = s.vrRadialMenu;
		for (const n of [1, 2]) {
			R.registerVRMenuEntry({ id: 'nav:mod' + n, label: 'Module ' + n, order: 2.1 + n / 10, ring: 'mod' + n });
			R.registerVRMenuEntry({ id: 'mod' + n + ':job', group: 'mod' + n, label: 'Job ' + n, action: () => {} });
		}
	});
	await openMenu(); await toPage('root'); await iwer.frames(page, 12);
	m = await menu();
	const rootNow = await list('root', true);
	const rootPages = rootNow.items.filter((i) => i.page).map((i) => i.id);
	const missing = ['nav:object', ...rootPages].filter((id) => !m.ids.includes(id));
	const sideX = Math.min(...m.tiles.map((t) => t.local[0]));
	const atSide = m.tiles.filter((t) => Math.abs(t.local[0] - sideX) < 0.01).map((t) => t.id);
	h.check(rootNow.out === 'nav:object' && rootPages.length >= 6 && missing.length === 0, `with a selection and two module pages every page is still on the tablet (${rootPages.length + 1} pages, missing: ${missing.join() || 'none'})`);
	h.check(atSide.includes('nav:settings') && atSide.includes('nav:object') && atSide.length === 5, `Settings and Selected are at the side (${atSide.join()})`);
	const overflow = ['nav:object', ...rootPages].find((id) => !atSide.includes(id));
	h.check(!!overflow && (await aimAt('left', overflow)) === overflow, `premise: a page that did not fit stands on the first page as a button (${overflow})`);
	await press('left');
	h.check((await ringNow()) === rootNow.items.find((i) => i.id === overflow).page && (await menu()).ids.includes('back'), `and it opens its page, with Back to the first page (${await ringNow()})`);
	await g(() => { const s = window.__tp.test.v1, R = s.vrRadialMenu; for (const n of [1, 2]) { R.unregisterVRMenuEntry('nav:mod' + n, 'root'); R.unregisterVRMenuEntry('mod' + n + ':job', 'mod' + n); } });

	// --- 8d. the smallest words on every page: at least 0.88 degrees at the hand distance (0.42 m), and inside their button ---
	await toPage('root'); await iwer.frames(page, 6);
	// a module's label of twenty letters stands on a page of the walk
	await g(() => window.__tp.test.v1.vrRadialMenu.registerVRMenuEntry({ id: 't:long', group: 'scene', label: 'Procedural buildings', order: -1, action: () => {} }));
	const seenPages = new Set(['root', 'object']); const queue = ['root', 'object']; const table = []; const drawn = [];
	while (queue.length) {
		const ring = queue.shift();
		await g(() => window.__tp.test.v1.vrMenuOpen.set(true)); await toPage(ring); await iwer.frames(page, 8);
		for (let n = 0; n < 40 && (await menu())?.style !== 'tablet'; n++) { await page.waitForTimeout(200); await iwer.frames(page, 2); }
		for (const item of (await list(ring)).items) if (item.page && !seenPages.has(item.page)) { seenPages.add(item.page); queue.push(item.page); }
		let guard = 0, first = null;
		for (;;) {
			await page.waitForTimeout(250); await iwer.frames(page, 4);
			const words = await g(() => {
				const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))();
				const menuG = sc.getObjectByName('vr-quick-menu'), out = [];
				menuG.traverse((o) => {
					if (!o.name?.startsWith('vrwords-') || !o.text) return;
					const id = o.name.slice(8).replace(/-value$/, ''), tile = menuG.getObjectByName('vrmenu-' + id), bb = o.textRenderInfo?.blockBounds;
					tile.geometry.computeBoundingBox(); const tb = tile.geometry.boundingBox;
					// the words' block against the button's plate, both in the menu's own metres
					const spill = bb ? Math.max(o.position.x + bb[2] - (tile.position.x + tb.max.x), tile.position.y + tb.min.y - (o.position.y + bb[1]), o.position.y + bb[3] - (tile.position.y + tb.max.y)) : null;
					out.push({ id: o.name.slice(8), text: o.text, size: o.fontSize, spill, lines: bb ? Math.max(1, Math.round((bb[3] - bb[1]) / (o.fontSize * 1.2))) : 0 });
				});
				return out;
			});
			const part = words.map((w) => w.id).sort().join();
			if (first === null) first = part;
			else if (part === first) break; // More came round to the first part
			drawn.push(...words);
			const least = words.reduce((a, w) => (w.size < a.size ? w : a), words[0]);
			const worst = words.reduce((a, w) => ((w.spill ?? -1) > (a.spill ?? -1) ? w : a), words[0]);
			table.push({ ring, n: words.length, cut: words.filter((w) => w.text.endsWith('…')).map((w) => w.text), deg: (Math.atan(least.size / 0.42) * 180) / Math.PI, word: least.text, spill: worst.spill, spilled: worst.text, unsynced: words.filter((w) => w.spill === null).length });
			if (!(await menu()).ids.includes('tablet:more') || guard++ > 6) break;
			await aimAt('left', 'tablet:more'); await press('left');
		}
	}
	for (const r of table) console.log(`TABLE | ${r.ring} | ${r.n} | ${r.deg.toFixed(2)} | ${r.word.replace(/\n/g, ' ')} |`);
	const tiny = table.filter((r) => r.deg < 0.88), spills = table.filter((r) => r.spill > 0.0015), blind = table.reduce((a, r) => a + r.unsynced, 0);
	h.check(table.length >= 8 && tiny.length === 0, `on every page the smallest words are at least 0.88 degrees (${table.length} pages and parts, smallest ${Math.min(...table.map((r) => r.deg)).toFixed(2)}; under: ${tiny.map((r) => r.ring + ' ' + r.word).join() || 'none'})`);
	h.check(blind === 0 && spills.length === 0, `and no words reach out of their button (${spills.map((r) => `${r.ring}: "${r.spilled}" by ${(r.spill * 1000).toFixed(1)} mm`).join('; ') || 'none'}; not measured: ${blind})`);
	// measured on the drawn text itself (its own bounds), not on the estimate that sized it
	const named = ['Architecture', 'Microphone', 'Mic', 'Procedural buildings'].map((want) => drawn.find((w) => w.text.replace(/\u00a0›$/, '') === want)).filter(Boolean);
	h.check(named.length >= 3 && named.some((w) => w.text === 'Procedural buildings') && named.every((w) => w.spill !== null && w.spill <= 0.0015), `the long words stay inside their button as drawn: ${named.map((w) => `${w.text.replace(/\u00a0›$/, '')} ${(w.spill * 1000).toFixed(1)} mm`).join(', ')} (over the edge if above 0)`);
	const topWords = drawn.filter((w) => ['Undo', 'Redo', 'Duplicate', 'Close'].includes(w.text));
	h.check(topWords.length >= 4 && topWords.every((w) => w.lines === 1), `the top row's words stand on one line (${[...new Set(topWords.filter((w) => w.lines !== 1).map((w) => w.text))].join() || 'all'})`);
	await g(() => window.__tp.test.v1.vrRadialMenu.unregisterVRMenuEntry('t:long', 'scene'));
	const cuts = table.flatMap((r) => r.cut);
	h.check(cuts.length === 0, `and no label of the app is cut short (${cuts.join(' | ') || 'none'})`);
	await toPage('root'); await g(() => window.__tp.test.v1.vrMenuOpen.set(false)); await iwer.frames(page, 6);

	// --- 9. back to Round from the tablet's own Settings page ---
	await openMenu(); await toPage('root'); await iwer.frames(page, 8);
	h.check((await aimAt('left', 'nav:settings')) === 'nav:settings', 'premise: Settings is on the side of the tablet');
	await press('left');
	const controls = (await menu()).ids.find((id) => /settings:controls$/.test(id));
	h.check(!!controls && (await aimAt('left', controls)) === controls, `premise: the Controls page is one press away (${controls})`);
	await press('left');
	let tries = 0;
	while (!(await menu()).ids.includes('set:menuStyle') && (await menu()).ids.includes('tablet:more') && tries++ < 4) { await aimAt('left', 'tablet:more'); await press('left'); }
	h.check((await aimAt('left', 'set:menuStyle')) === 'set:menuStyle', 'premise: Menu style is a button on that page');
	await press('left');
	await h.eventually(menu, (v) => !!v && v.style === 'round', 'pressed on the tablet: the round menu is back, at once', 8000);
	h.check((await row()).value === 'round' && (await page.evaluate(() => localStorage.getItem('vrMenuStyle'))) === 'round', 'and the choice is kept on this device');
	await iwer.exit(page);

	// --- 10. a tablet that cannot load ---
	const B = await h.setupPage(browser, 'B', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	await B.page.route(/VRMenuTablet/, (route) => route.abort('failed'));
	await iwer.enter(B.page);
	await B.page.evaluate(() => { const s = window.__tp.test.v1; s.vrSettingsSchema.vrSettingRow('menuStyle').set('tablet'); s.vrMenuOpen.set(true); });
	await iwer.pose(B.page, 'right', HOME.right); await iwer.frames(B.page, 12);
	const drawnB = () => B.page.evaluate(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); const m = sc.getObjectByName('vr-quick-menu'); return m ? { style: m.userData.menuStyle ?? 'round', n: m.children.length } : null; });
	await h.eventually(drawnB, (v) => !!v && v.style === 'round' && v.n > 10, 'a tablet that cannot load: the round menu is there', 15000);
	await iwer.exit(B.page);
	await h.finish(browser);
});
