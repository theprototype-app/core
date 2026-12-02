// 81 X4: EDITING A REFERENCE IMAGE from the Reference images window. Calibrate scale by two points
// (two viewport clicks on the picture + the real length), the gizmo on a proxy (Move / Rotate /
// Scale through Scene's real gizmo hooks: no object selected, no `move` sent), the numeric fields,
// Lay flat / Stand up, Lock, Flip, Crop and Grayscale — and a shared row carrying the new fields
// to a peer, read-only there. Follow-up (section 8): the calibrate markers, Esc on a calibration and
// on a gizmo drag, the undo answer (outside undo: no step, Undo leaves it) and the row's Reset.
const h = require('./helpers.cjs');

const store = (name) => `(() => { let v; window.__tp.test.v1.${name}.subscribe((x) => (v = x))(); return v; })()`;
const RED = [230, 20, 20];

const aim = (page, pos, target) =>
	page.evaluate(
		({ pos, target }) => {
			const s = window.__tp?.test.v1;
			const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const cam = get(s.editorCam);
			const oc = get(s.orbitControls);
			oc.target.set(...target);
			cam.position.set(...pos);
			cam.lookAt(...target);
			oc.update();
			cam.updateMatrixWorld(true);
		},
		{ pos, target }
	);

/** add a solid-red 64 x 32 reference image on the ground, through the window's own add path */
const addImage = (page) =>
	page.evaluate(async (rgb) => {
		const s = window.__tp.test.v1;
		const c = document.createElement('canvas');
		c.width = 64;
		c.height = 32;
		const ctx = c.getContext('2d');
		ctx.fillStyle = `rgb(${rgb.join(',')})`;
		ctx.fillRect(0, 0, 64, 32);
		const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
		const pose = s.underlayPose.underlayPoseFromView('ground');
		await s.underlays.addUnderlay(new File([blob], 'plan.png', { type: 'image/png' }), pose);
		s.underlays.underlayWindowOpen.set(true);
	}, RED);

const row = (page) => page.evaluate(() => window.__tp.test.v1.underlays.underlaysDebug().mine[0]);
const gz = (page) => page.evaluate(() => window.__tp.test.v1.underlayGizmo.underlayGizmoDebug());
/** the layer's one plane as drawn */
const plane = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		// the image planes are named underlay:<id> (the layer also holds the calibrate markers)
		const m = get(s.globalScene)?.getObjectByName('reference-underlays')?.children.find((c) => c.name.startsWith('underlay:'));
		if (!m) return null;
		const t = m.material.map;
		return { scale: m.scale.toArray(), position: m.position.toArray(), offset: t.offset.toArray(), repeat: t.repeat.toArray(), gray: m.userData.gray === true, visible: m.visible };
	});
/** the centre pixel of a fresh editor render */
const centrePixel = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const renderer = get(s.globalRenderer);
		renderer.render(get(s.globalScene), get(s.globalCamera));
		const src = renderer.domElement;
		const c = document.createElement('canvas');
		c.width = src.width;
		c.height = src.height;
		const ctx = c.getContext('2d');
		ctx.drawImage(src, 0, 0);
		return [...ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data.slice(0, 3)];
	});
const reddish = (p) => p[0] > 150 && p[0] > p[1] + 80 && p[0] > p[2] + 80;
const close = (a, b, eps = 1e-3) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);
/** drive the shared gizmo the way a pointer drag does: dragging-changed, a moved proxy, change, release */
const gizmoDrag = (page, edit) =>
	page.evaluate((edit) => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const tc = get(s.TControls);
		const p = tc.object;
		if (!p?.userData?.isUnderlayProxy) return false;
		tc.axis = edit.axis ?? 'XYZ';
		tc.dragging = true;
		tc.dispatchEvent({ type: 'dragging-changed', value: true });
		if (edit.move) p.position.add(new s.THREE.Vector3(...edit.move));
		if (edit.turnY) p.rotateY(edit.turnY);
		if (edit.scale) p.scale.multiplyScalar(edit.scale);
		p.updateMatrixWorld(true);
		tc.dispatchEvent({ type: 'change' });
		tc.dispatchEvent({ type: 'objectChange' });
		tc.dragging = false;
		tc.dispatchEvent({ type: 'dragging-changed', value: false });
		tc.dispatchEvent({ type: 'change' });
		tc.axis = null;
		return true;
	}, edit);
const W = '#underlay-window';

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const P = A.page;
	await aim(P, [0, 12, 6], [0, 0, 0]);
	await addImage(P);
	await h.eventually(() => row(P), (u) => !!u, 'a reference image of mine on the ground');
	await P.locator(W).waitFor({ state: 'visible', timeout: 30000 }); // boot-diet-191: the window loads on its first open
	const u0 = await row(P);
	h.check(['locked', 'flipX', 'flipY', 'crop', 'gray'].every((k) => !(k in u0)), `a fresh row carries none of the new fields (${Object.keys(u0).join(',')})`);

	// ---- 1. calibrate scale by two points --------------------------------------------------------
	const box = await P.evaluate(() => {
		let el;
		window.__tp.test.v1.globalRenderer.subscribe((r) => (el = r.domElement))();
		const b = el.getBoundingClientRect();
		return { x: b.x, y: b.y, width: b.width, height: b.height };
	});
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height / 2;
	await P.locator(`${W} [data-ul="calibrate"]`).click();
	h.check((await P.locator(`${W} [data-ul="cal-status"]`).innerText()).includes('point 1 of 2'), 'Calibrate asks for the first point');
	await P.mouse.click(cx - 120, cy);
	await P.waitForTimeout(250);
	await P.mouse.click(cx + 120, cy);
	await h.eventually(() => gz(P), (d) => d.calibrate?.points.length === 2, 'two clicks on the picture give two points');
	const cal = (await gz(P)).calibrate;
	const measured = Math.hypot(...[0, 1, 2].map((i) => cal.points[1][i] - cal.points[0][i]));
	h.check(cal.points.every((p) => Math.abs(p[1] - u0.position[1]) < 1e-3), `...both on the picture's plane (y ${cal.points.map((p) => p[1].toFixed(4))})`);
	h.check(measured > 0.5, `...some distance apart (${measured.toFixed(3)} m)`);
	h.check((await P.evaluate(store('selectedObjects'))).length === 0, 'the calibrate clicks select nothing');
	await P.locator(`${W} [data-ul="cal-length"]`).fill(String(measured * 2));
	await P.locator(`${W} [data-ul="cal-apply"]`).click();
	await P.waitForTimeout(300);
	const u1 = await row(P);
	h.check(Math.abs(u1.width / u0.width - 2) < 1e-3, `the picture is scaled by real / measured (width ${u0.width.toFixed(3)} -> ${u1.width.toFixed(3)})`);
	const A0 = cal.points[0];
	const expect = [0, 1, 2].map((i) => A0[i] + (u0.position[i] - A0[i]) * 2);
	h.check(close(u1.position, expect, 1e-3), `...about the first point (centre ${u1.position.map((v) => v.toFixed(3))})`);
	h.check(!(await gz(P)).calibrate, 'Apply ends the calibration');

	// ---- 2. the gizmo: Move / Rotate / Scale through Scene's own hooks ------------------------------
	await P.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await P.waitForTimeout(400);
	const boxUuid = await P.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const b = g.children[g.children.length - 1];
		window.__tp.test.v1.objectActions.applySelectionSet([b.uuid]);
		return b.uuid;
	});
	const sent = [];
	await P.exposeFunction('__ulSent', (t) => sent.push(t));
	await P.evaluate(() => {
		let peer;
		window.__tp.test.v1.peers.subscribe((p) => (peer = p))();
		const orig = peer.send.bind(peer);
		peer.send = (m, o) => {
			window.__ulSent(m?.type);
			return orig(m, o);
		};
	});
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	let g = await gz(P);
	h.check(g.attached && g.target === u1.id && g.mode === 'translate', `Move puts the gizmo on the picture (${JSON.stringify({ a: g.attached, m: g.mode })})`);
	h.check((await P.evaluate(store('selectedObjects'))).length === 0, '...and puts the object selection down (one gizmo)');
	h.check((await P.locator(`${W} [data-ul="gizmo-translate"]`).getAttribute('aria-pressed')) === 'true', '...its button reads pressed');
	const boxBefore = await P.evaluate((id) => {
		let gr;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (gr = x))();
		return gr.getObjectByProperty('uuid', id).position.toArray();
	}, boxUuid);
	h.check(await gizmoDrag(P, { move: [2, 0, -1] }), 'a gizmo drag runs on the proxy');
	let u = await row(P);
	h.check(close(u.position, [u1.position[0] + 2, u1.position[1], u1.position[2] - 1], 1e-3), `the picture follows the drag (${u.position.map((v) => v.toFixed(3))})`);
	const boxAfter = await P.evaluate((id) => {
		let gr;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (gr = x))();
		return gr.getObjectByProperty('uuid', id).position.toArray();
	}, boxUuid);
	h.check(close(boxBefore, boxAfter), 'the box it took the gizmo from did not move');
	h.check(!sent.includes('move'), `no object move was sent (${[...new Set(sent)].join(',') || 'nothing'})`);
	await P.locator(`${W} [data-ul="gizmo-rotate"]`).click();
	g = await gz(P);
	h.check(g.attached && g.mode === 'rotate', 'Rotate switches the same gizmo to rotate');
	const qBefore = u.quaternion;
	await gizmoDrag(P, { turnY: Math.PI / 2, axis: 'Y' });
	u = await row(P);
	h.check(!close(u.quaternion, qBefore), 'a rotate drag turns the picture');
	await P.locator(`${W} [data-ul="gizmo-scale"]`).click();
	const wBefore = u.width;
	await gizmoDrag(P, { scale: 1.5, axis: 'X' });
	u = await row(P);
	h.check(Math.abs(u.width / wBefore - 1.5) < 1e-3, `a scale drag on X scales the width (${wBefore.toFixed(3)} -> ${u.width.toFixed(3)})`);
	g = await gz(P);
	h.check(close(g.proxy.scale, [1, 1, 1]), '...and the proxy is back at scale 1 for the next drag');
	const pl = await plane(P);
	h.check(Math.abs(pl.scale[1] / pl.scale[0] - 0.5) < 1e-3, `...keeping the picture's proportions (${pl.scale.slice(0, 2).map((v) => v.toFixed(3))})`);
	await P.locator(`${W} [data-ul="gizmo-scale"]`).click();
	h.check(!(await gz(P)).attached, 'pressing the armed tool again puts the gizmo away');
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	await P.evaluate((id) => window.__tp.test.v1.objectActions.applySelectionSet([id]), boxUuid);
	await P.waitForTimeout(100);
	g = await gz(P);
	const onBox = await P.evaluate((id) => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((x) => (tc = x))();
		return tc.object?.uuid === id;
	}, boxUuid);
	h.check(!g.target && onBox, 'selecting an object takes the gizmo back to the object');
	await P.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));

	// ---- 3. numeric fields --------------------------------------------------------------------------
	await P.locator(`${W} [data-ul="pose"] summary`).click();
	await P.locator(`${W} [data-ul="pos-x"]`).fill('3.5');
	await P.locator(`${W} [data-ul="pos-x"]`).press('Enter');
	await P.locator(`${W} [data-ul="pos-z"]`).fill('-2');
	await P.locator(`${W} [data-ul="pos-z"]`).press('Enter');
	await P.waitForTimeout(200);
	u = await row(P);
	h.check(Math.abs(u.position[0] - 3.5) < 1e-6 && Math.abs(u.position[2] + 2) < 1e-6, `Position X / Z typed in (${u.position})`);
	await P.locator(`${W} [data-ul="rot-x"]`).fill('0');
	await P.locator(`${W} [data-ul="rot-x"]`).press('Enter');
	await P.locator(`${W} [data-ul="rot-y"]`).fill('30');
	await P.locator(`${W} [data-ul="rot-y"]`).press('Enter');
	await P.locator(`${W} [data-ul="rot-z"]`).fill('0');
	await P.locator(`${W} [data-ul="rot-z"]`).press('Enter');
	await P.waitForTimeout(200);
	const deg = await P.evaluate((q) => window.__tp.test.v1.underlayEdit.rotationDegrees(q), (await row(P)).quaternion);
	h.check(close(deg, [0, 30, 0], 0.05), `Rotation typed in degrees (${deg})`);
	await P.locator(`${W} [data-ul="width-num"]`).fill('7');
	await P.locator(`${W} [data-ul="width-num"]`).press('Enter');
	await P.waitForTimeout(200);
	h.check(Math.abs((await row(P)).width - 7) < 1e-6, 'Width typed in metres');

	// ---- 4. lay flat / stand up ----------------------------------------------------------------------
	const normal = (q) => P.evaluate((q) => new window.__tp.test.v1.THREE.Vector3(0, 0, 1).applyQuaternion(new window.__tp.test.v1.THREE.Quaternion().fromArray(q)).toArray(), q);
	await P.locator(`${W} [data-ul="lay-flat"]`).click();
	await P.waitForTimeout(150);
	u = await row(P);
	let n = await normal(u.quaternion);
	h.check(u.mode === 'ground' && Math.abs(n[1] - 1) < 1e-3, `Lay flat: face up (normal ${n.map((v) => v.toFixed(3))})`);
	const heading = await P.evaluate((q) => window.__tp.test.v1.underlayEdit.headingOfPlane(q), u.quaternion);
	h.check(Math.abs(heading - Math.PI / 6) < 1e-3, `...keeping the heading it had (${heading.toFixed(4)})`);
	await P.locator(`${W} [data-ul="stand-up"]`).click();
	await P.waitForTimeout(150);
	u = await row(P);
	n = await normal(u.quaternion);
	h.check(u.mode === 'view' && Math.abs(n[1]) < 1e-3, `Stand up: upright (normal ${n.map((v) => v.toFixed(3))})`);
	h.check(Math.abs((await P.evaluate((q) => window.__tp.test.v1.underlayEdit.headingOfPlane(q), u.quaternion)) - Math.PI / 6) < 1e-3, '...facing the same way');
	await P.locator(`${W} [data-ul="lay-flat"]`).click();
	await P.waitForTimeout(150);

	// ---- 5. lock --------------------------------------------------------------------------------------
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	h.check((await gz(P)).attached, '(the gizmo is on before locking)');
	await P.locator(`${W} [data-ul="lock"]`).click();
	await P.waitForTimeout(200);
	u = await row(P);
	h.check(u.locked === true, 'Lock sets the row locked');
	h.check(!(await gz(P)).attached, '...takes the gizmo off');
	h.check((await P.locator(`${W} [data-ul="gizmo-translate"]`).count()) === 0 && (await P.locator(`${W} [data-ul="locked-note"]`).isVisible()), '...and the pose controls give way to the note');
	h.check((await P.evaluate((id) => window.__tp.test.v1.underlayGizmo.startUnderlayGizmo(id, 'translate'), u.id)) === false, '...the gizmo refuses a locked row');
	h.check((await P.evaluate((id) => window.__tp.test.v1.underlayGizmo.startUnderlayCalibrate(id), u.id)) === false, '...and so does calibrate');
	h.check((await P.locator(`${W} [data-ul="flip-x"]`).count()) === 1, '...while flip, crop and grayscale stay');
	await P.locator(`${W} [data-ul="lock"]`).click();
	await P.waitForTimeout(150);
	h.check(!('locked' in (await row(P))), 'Unlock: the field is gone again (absent = unlocked)');

	// ---- 6. flip, crop, grayscale ------------------------------------------------------------------
	await P.locator(`${W} [data-ul="flip-x"]`).click();
	await P.waitForTimeout(200);
	let d = await plane(P);
	h.check((await row(P)).flipX === true && close(d.offset, [1, 0]) && close(d.repeat, [-1, 1]), `Flip H mirrors the texture (${JSON.stringify({ o: d.offset, r: d.repeat })})`);
	await P.locator(`${W} [data-ul="flip-x"]`).click();
	await P.locator(`${W} [data-ul="flip-y"]`).click();
	await P.waitForTimeout(200);
	d = await plane(P);
	h.check(!('flipX' in (await row(P))) && close(d.offset, [0, 1]) && close(d.repeat, [1, -1]), `Flip V mirrors it top to bottom (${JSON.stringify({ o: d.offset, r: d.repeat })})`);
	await P.locator(`${W} [data-ul="flip-y"]`).click();
	const before = await row(P);
	await P.locator(`${W} [data-ul="crop"] summary`).click();
	await P.locator(`${W} [data-ul="crop-left"]`).fill('50');
	await P.locator(`${W} [data-ul="crop-left"]`).press('Enter');
	await P.waitForTimeout(250);
	u = await row(P);
	d = await plane(P);
	h.check(close(u.crop, [0.5, 0, 0, 0]) && Math.abs(u.width - before.width / 2) < 1e-3, `Crop left 50 %: half the width shows (${u.width.toFixed(3)} of ${before.width.toFixed(3)})`);
	h.check(close(d.offset, [0.5, 0]) && close(d.repeat, [0.5, 1]), `...the texture window is the right half (${JSON.stringify({ o: d.offset, r: d.repeat })})`);
	const shift = Math.hypot(...[0, 1, 2].map((i) => u.position[i] - before.position[i]));
	h.check(Math.abs(shift - before.width / 4) < 1e-3, `...and the picture stays where it lay (the centre moved ${shift.toFixed(3)} m = a quarter width)`);
	h.check(Math.abs(d.scale[1] / d.scale[0] - 1) < 1e-3, `...the plane keeps the window's proportions (32 x 32 px: ${d.scale.slice(0, 2).map((v) => v.toFixed(3))})`);
	await P.locator(`${W} [data-ul="crop-left"]`).fill('0');
	await P.locator(`${W} [data-ul="crop-left"]`).press('Enter');
	await P.waitForTimeout(250);
	u = await row(P);
	h.check(!('crop' in u) && Math.abs(u.width - before.width) < 1e-3 && close(u.position, before.position, 1e-3), 'Crop back to 0: the field is gone and the picture is as it was');
	// grayscale, on a frame: aim at the picture's centre and read the pixel either side of the switch
	await P.locator(`${W} [data-ul="pose"] summary`).click(); // fold it away: the window stays small
	await aim(P, [u.position[0], 10, u.position[2] + 0.01], u.position);
	await P.locator(`${W} [data-ul="opacity"] input[type="range"]`).fill('1');
	await P.waitForTimeout(300);
	const red = await centrePixel(P);
	h.check(reddish(red), `the picture renders red at the centre (${red})`);
	await P.locator(`${W} [data-ul="gray"]`).check();
	await P.waitForTimeout(300);
	const grey = await centrePixel(P);
	h.check((await row(P)).gray === true && (await plane(P)).gray, 'Grayscale sets the row and the plane');
	h.check(!reddish(grey) && Math.max(...grey) - Math.min(...grey) < 12, `...and the same pixel renders grey (${grey})`);

	// ---- 8. (follow-up) calibrate markers, Esc, the undo answer, Reset ------------------------------
	const markers = () =>
		P.evaluate(() => {
			const s = window.__tp.test.v1;
			const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const g = get(s.globalScene)?.getObjectByName('underlay-calibrate');
			return g ? { visible: g.visible, ...g.userData } : null;
		});
	const captures = () => P.evaluate(() => { let v; window.__tp.test.v1.captureStack.captureStack.subscribe((x) => (v = x))(); return v.map((c) => c.id); });
	const pose3 = (r) => ({ position: r.position, quaternion: r.quaternion, width: r.width });
	const samePose = (a, b) => close(a.position, b.position, 1e-6) && close(a.quaternion, b.quaternion, 1e-6) && Math.abs(a.width - b.width) < 1e-6;
	// 8a. the two picked points show as markers, with the measured line and its length
	let r8 = await row(P);
	await P.locator(`${W} [data-ul="calibrate"]`).click();
	h.check((await captures()).includes('ref-calibrate'), 'calibrating is on the capture stack (the banner says so, Esc is its)');
	let mk = await markers();
	h.check(!!mk && mk.visible === false && mk.points.length === 0, `no markers before the first click (${JSON.stringify(mk)})`);
	await P.mouse.click(cx - 100, cy);
	await h.eventually(markers, (m) => m?.visible && m.points.length === 1 && !m.line && !m.label, 'the first point shows as a marker (no line yet)');
	await P.waitForTimeout(250);
	await P.mouse.click(cx + 100, cy);
	await h.eventually(markers, (m) => m?.visible && m.points.length === 2 && m.line && m.label, 'the second point: two markers, the line between them and its length label');
	mk = await markers();
	const c8 = (await gz(P)).calibrate;
	const len8 = Math.hypot(...[0, 1, 2].map((i) => c8.points[1][i] - c8.points[0][i]));
	h.check(close(mk.points.flat(), c8.points.flat(), 1e-9) && Math.abs(mk.length - len8) < 1e-9, `...drawn at the picked points, labelled with their distance (${mk.length?.toFixed(3)} m)`);
	h.check((await P.locator(`${W} [data-ul="cal-status"]`).innerText()).includes(String(Math.round(len8 * 1000) / 1000)), '...the same length the window reads');
	// 8b. Esc cancels a calibration: nothing changed
	await P.keyboard.press('Escape');
	await h.eventually(() => gz(P), (d) => !d.calibrate, 'Esc cancels the calibration');
	h.check(samePose(await row(P), pose3(r8)), '...and the picture is as it was');
	mk = await markers();
	h.check(mk.visible === false && !(await captures()).includes('ref-calibrate'), '...the markers go and the capture is off the stack');
	await P.locator(`${W} [data-ul="calibrate"]`).click();
	await P.mouse.click(cx - 100, cy);
	await P.waitForTimeout(250);
	await P.mouse.click(cx + 100, cy);
	await h.eventually(() => gz(P), (d) => d.calibrate?.points.length === 2, '(a second calibration, two points)');
	await P.locator(`${W} [data-ul="cal-length"]`).fill('123');
	await P.locator(`${W} [data-ul="cal-length"]`).press('Escape');
	await h.eventually(() => gz(P), (d) => !d.calibrate, 'Esc in the length field cancels it too');
	h.check(samePose(await row(P), pose3(r8)), '...with the length typed but not applied: nothing changed');

	// 8c. Esc cancels a gizmo drag: a REAL pointer drag on the gizmo, Esc with the button still down
	await aim(P, [r8.position[0] + 6, 8, r8.position[2] + 6], r8.position);
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	await h.eventually(() => gz(P), (d) => d.attached && d.mode === 'translate', '(the gizmo on the picture, Move)');
	await P.waitForTimeout(200);
	const at = await P.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const tc = get(s.TControls);
		const cam = get(s.globalCamera);
		const el = get(s.globalRenderer).domElement.getBoundingClientRect();
		const v = new s.THREE.Vector3().setFromMatrixPosition(tc.object.matrixWorld).project(cam);
		return [el.x + ((v.x + 1) / 2) * el.width, el.y + ((1 - v.y) / 2) * el.height];
	});
	const tcAxis = () => P.evaluate(() => { let v; window.__tp.test.v1.TControls.subscribe((x) => (v = x))(); return { axis: v.axis, dragging: v.dragging }; });
	// find a handle: the centre first, then a few steps out along the screen
	let grab = null;
	for (const [dx, dy] of [[0, 0], [2, 2], [-3, 3], [6, 0], [0, -6], [12, 0], [-12, 0], [0, 12], [0, -12], [20, 0], [-20, 0], [0, 20], [0, -20], [30, 8], [-30, 8], [40, 0], [-40, 0], [0, 40], [0, -40]]) {
		await P.mouse.move(at[0] + dx, at[1] + dy, { steps: 2 });
		await P.waitForTimeout(60);
		if ((await tcAxis()).axis) {
			grab = [at[0] + dx, at[1] + dy];
			break;
		}
	}
	h.check(!!grab, `the pointer finds a gizmo handle (${grab ? 'axis ' + (await tcAxis()).axis : 'none'})`);
	if (grab) {
		const before = pose3(await row(P));
		await P.mouse.down();
		await P.mouse.move(grab[0] + 60, grab[1] + 40, { steps: 6 });
		await P.waitForTimeout(150);
		const mid = await row(P);
		h.check((await tcAxis()).dragging && !close(mid.position, before.position, 1e-3), `a real drag moves the picture (${mid.position.map((v) => v.toFixed(2))})`);
		await P.keyboard.press('Escape');
		await P.waitForTimeout(100);
		h.check(!(await tcAxis()).dragging, 'Esc ends the drag with the button still down');
		h.check(samePose(await row(P), before), `...and the picture is back where the drag began (${(await row(P)).position.map((v) => v.toFixed(3))})`);
		await P.mouse.move(grab[0] + 140, grab[1] + 90, { steps: 6 });
		await P.mouse.up();
		await P.waitForTimeout(200);
		const g8 = await gz(P);
		h.check(samePose(await row(P), before), '...moving on and letting go changes nothing more');
		h.check(g8.attached && g8.target === r8.id && !g8.dragStart, '...the gizmo stays on the picture, ready for the next drag');
		h.check(close(g8.proxy.position, before.position, 1e-4) && close(g8.proxy.scale, [1, 1, 1]), `...its proxy re-seated on the picture at scale 1 (${g8.proxy.position.map((v) => v.toFixed(3))})`);
	}
	// a scale drag too: Esc puts the WIDTH back (drag driven on the proxy, Esc a real key)
	await P.locator(`${W} [data-ul="gizmo-scale"]`).click();
	const wBefore8 = (await row(P)).width;
	await P.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const tc = get(s.TControls);
		tc.axis = 'X';
		tc.dragging = true; // the setter sends dragging-changed
		tc.object.scale.multiplyScalar(1.7);
		tc.object.updateMatrixWorld(true);
		tc.dispatchEvent({ type: 'change' }); // Scene follows the proxy on `change`
		tc.dispatchEvent({ type: 'objectChange' });
	});
	h.check(Math.abs((await row(P)).width / wBefore8 - 1.7) < 1e-3, '(a scale drag in progress widens the picture)');
	await P.keyboard.press('Escape');
	await P.waitForTimeout(100);
	h.check(Math.abs((await row(P)).width - wBefore8) < 1e-9 && !(await tcAxis()).dragging, `Esc during a scale drag puts the width back (${(await row(P)).width.toFixed(3)})`);
	await P.locator(`${W} [data-ul="gizmo-scale"]`).click(); // put it away

	// 8d. the undo answer: a reference image is OUTSIDE undo — a gizmo move, a flip, a crop and a
	// calibration record nothing, and Undo leaves the picture alone
	const undoLen = () => P.evaluate(() => { let v; window.__tp.test.v1.history.undoStack.subscribe((x) => (v = x))(); return v.length; });
	const n0 = await undoLen();
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	await gizmoDrag(P, { move: [0.5, 0, 0.25] });
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	const nMove = await undoLen();
	await P.locator(`${W} [data-ul="flip-y"]`).click();
	const nFlip = await undoLen();
	await P.locator(`${W} [data-ul="crop-top"]`).fill('10'); // (the crop fold is open since section 6)
	await P.locator(`${W} [data-ul="crop-top"]`).press('Enter');
	await P.waitForTimeout(150);
	const nCrop = await undoLen();
	await aim(P, [r8.position[0], 10, r8.position[2] + 0.01], r8.position);
	await P.locator(`${W} [data-ul="calibrate"]`).click();
	await P.mouse.click(cx - 60, cy);
	await P.waitForTimeout(250);
	await P.mouse.click(cx + 60, cy);
	await h.eventually(() => gz(P), (d) => d.calibrate?.points.length === 2, '(a calibration, two points)');
	await P.locator(`${W} [data-ul="cal-length"]`).fill('3');
	await P.locator(`${W} [data-ul="cal-apply"]`).click();
	await P.waitForTimeout(200);
	const nCal = await undoLen();
	h.check(nMove === n0 && nFlip === n0 && nCrop === n0 && nCal === n0, `gizmo move, flip, crop and calibrate add NO undo step (stack ${n0} -> ${nMove}/${nFlip}/${nCrop}/${nCal})`);
	const edited = await row(P);
	h.check(edited.flipY === true && !!edited.crop && !samePose(edited, pose3(r8)), '(the picture is changed four ways)');
	await P.evaluate(() => window.__tp.test.v1.history.undo());
	await P.waitForTimeout(200);
	const afterUndo = await row(P);
	h.check(samePose(afterUndo, pose3(edited)) && afterUndo.flipY === true && close(afterUndo.crop, edited.crop), 'Undo does not touch the reference image');
	await P.evaluate(() => window.__tp.test.v1.history.redo());
	// 8e. ...so the row's Reset is the way back: to how it was when the window opened
	const reset = P.locator(`${W} [data-ul="reset"]`);
	h.check(await reset.isEnabled(), 'Reset is on once the picture has changed');
	await reset.click();
	await P.waitForTimeout(200);
	const back = await row(P);
	h.check(samePose(back, pose3(u0)) && back.mode === u0.mode && Math.abs(back.opacity - u0.opacity) < 1e-9, `Reset puts place and size back to how it was added (width ${back.width.toFixed(3)} = ${u0.width.toFixed(3)})`);
	h.check(['flipX', 'flipY', 'crop', 'gray'].every((k) => !(k in back)), `...and flip, crop and grayscale (fields absent again: ${Object.keys(back).join(',')})`);
	h.check(!(await reset.isEnabled()), '...after which Reset has nothing to do');
	// what section 7 starts from: grayscale on
	await P.locator(`${W} [data-ul="gray"]`).check();
	await P.waitForTimeout(150);

	// ---- 7. shared: the fields travel, read-only on the peer ----------------------------------------
	await P.locator(`${W} [data-ul="flip-x"]`).click();
	await P.locator(`${W} [data-ul="crop-left"]`).fill('25');
	await P.locator(`${W} [data-ul="crop-left"]`).press('Enter');
	await P.waitForTimeout(200);
	const B = await h.setupPageQuiet(browser, 'B', [A], { context: { viewport: { width: 1280, height: 800 } } });
	const Q = B.page;
	await h.connect(B, A);
	await P.locator(`${W} [data-ul="share"]`).check();
	const theirs = () => Q.evaluate(() => Object.values(window.__tp.test.v1.underlays.underlaysDebug().theirs).flat());
	await h.eventually(theirs, (l) => l.length === 1 && l[0].flipX === true && l[0].gray === true && close(l[0].crop ?? [], [0.25, 0, 0, 0]), 'B gets the shared row with flip, crop and grayscale', 15000);
	await h.eventually(() => plane(Q), (pl) => !!pl && pl.gray && pl.repeat[0] < 0, '...and draws it that way');
	await Q.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(true));
	await Q.locator('#underlay-window').waitFor({ state: 'visible', timeout: 30000 }); // boot-diet-191: the window loads on its first open
	await Q.waitForTimeout(400);
	h.check((await Q.locator(`${W} [data-ul="gizmo-translate"]`).count()) === 0 && (await Q.locator(`${W} [data-ul="lock"]`).count()) === 0 && (await Q.locator(`${W} [data-ul="flip-x"]`).count()) === 0, "B's window offers none of the edits (read-only)");
	h.check((await Q.evaluate((id) => window.__tp.test.v1.underlayGizmo.startUnderlayGizmo(id, 'translate'), u.id)) === false, "...and B cannot put a gizmo on A's row");
	await P.locator(`${W} [data-ul="gizmo-translate"]`).click();
	const bBefore = (await theirs())[0].position;
	await gizmoDrag(P, { move: [1, 0, 0] });
	await h.eventually(theirs, (l) => l.length === 1 && Math.abs(l[0].position[0] - bBefore[0] - 1) < 1e-3, "A's gizmo move reaches B as the row");
	await P.locator(`${W} [data-ul="lock"]`).click();
	await h.eventually(theirs, (l) => l.length === 1 && l[0].locked === true, '...and so does the lock');

	await h.finish(browser);
});
