// ONE DRAW PER VR PANEL (vr/panelDraw.js), in the emulated Quest 3. For the keyboard, the Settings panel and the ring:
//   1. all parts are drawn by one mesh, none by itself, and the panel costs one draw
//   2. the same picture as the parts drawn one by one, in the same frame and pose (front view: no pixel off by more than 3)
//   3. seen from the side no icon is lost (drawn one by one, a plate behind could paint over them)
//   4. a pressed key, another page, another ring are in the picture at once; while nothing changes nothing is rebuilt
//   5. the laser still finds the parts; a closed panel leaves nothing behind
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const P = A.page;
	const shaderErrors = [];
	P.on('console', (m) => /Shader Error|GL_INVALID|program not valid/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 200)));
	await iwer.enter(P);
	await iwer.pose(P, 'left', [-0.22, 1.25, -0.4]);
	await iwer.pose(P, 'right', [0.22, 1.25, -0.4]);
	/** parts drawn one by one against the one mesh: differing pixels, draws of each, and how bright the brightest icon spot is */
	const look = (name, from = [0, 0, 0.36]) => P.evaluate(({ name, from }) => {
		const s = window.__tp.test.v1, T = s.THREE, get = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		const scene = get(s.globalScene), r = get(s.globalRenderer), g = scene.getObjectByName(name), mesh = g?.children.find((o) => o.name === 'vr-panel-draw');
		if (!mesh) return null;
		const parts = [];
		g.traverse((o) => o.userData.panelDrawn && parts.push(o));
		let alone = 0;
		g.traverseVisible((o) => o.isMesh && o !== mesh && alone++);
		g.updateWorldMatrix(true, true);
		const at = new T.Vector3(), q = new T.Quaternion();
		g.matrixWorld.decompose(at, q, new T.Vector3());
		const cam = new T.PerspectiveCamera(52, 1, 0.01, 50);
		cam.position.set(...from).applyQuaternion(q).add(at);
		cam.up.set(0, 1, 0).applyQuaternion(q);
		cam.lookAt(at);
		cam.updateMatrixWorld(true);
		const N = 900, rt = new T.WebGLRenderTarget(N, N, { colorSpace: T.SRGBColorSpace });
		rt.isXRRenderTarget = true; // tone and colour as for the headset's own picture
		const xr = r.xr.enabled, was = r.getRenderTarget();
		r.xr.enabled = false;
		const draw = (one) => {
			for (const o of parts) o.visible = !one;
			mesh.visible = one;
			r.setRenderTarget(rt);
			r.clear();
			r.render(scene, cam);
			const d = new Uint8Array(N * N * 4);
			r.readRenderTargetPixels(rt, 0, 0, N, N, d);
			return { d, calls: r.info.render.calls };
		};
		const old = draw(false), now = draw(true);
		for (const o of parts) o.visible = mesh.visible = false;
		r.render(scene, cam);
		const bare = r.info.render.calls;
		mesh.visible = true;
		r.setRenderTarget(was);
		r.xr.enabled = xr;
		rt.dispose();
		let off = 0;
		const colours = new Set();
		for (let i = 0; i < old.d.length; i += 4) {
			if (Math.max(Math.abs(old.d[i] - now.d[i]), Math.abs(old.d[i + 1] - now.d[i + 1]), Math.abs(old.d[i + 2] - now.d[i + 2])) > 3) off++;
			if (i % 400 === 0) colours.add((now.d[i] << 16) | (now.d[i + 1] << 8) | now.d[i + 2]);
		}
		// every icon: the brightest spot in the middle of it
		const dim = [];
		for (const o of parts) {
			if (!o.material?.map) continue;
			const c = o.getWorldPosition(new T.Vector3()).project(cam), cx = Math.round(((c.x + 1) / 2) * N), cy = Math.round(((c.y + 1) / 2) * N);
			let best = 0;
			for (let y = cy - 12; y <= cy + 12; y++) for (let x = cx - 12; x <= cx + 12; x++) if (x >= 0 && y >= 0 && x < N && y < N) best = Math.max(best, now.d[(y * N + x) * 4]);
			if (cx > 12 && cy > 12 && cx < N - 12 && cy < N - 12 && best < 185) dim.push(best);
		}
		return { parts: parts.length, alone, off, colours: colours.size, oldDraws: old.calls - bare, draws: now.calls - bare, dim, icons: parts.filter((o) => o.material?.map).length, builds: mesh.userData.work.builds + mesh.userData.work.patches, err: r.getContext().getError() };
	}, { name, from });
	const settle = async () => { await iwer.frames(P, 10); await P.waitForTimeout(500); await iwer.frames(P, 4); };
	const g = (fn, arg) => P.evaluate(fn, arg);

	const PANELS = [
		{ name: 'vr-keyboard', least: 90, open: () => g(async () => (await import('/src/lib/vr/vrKeyboard.js')).openVRKeyboard({ title: 'Name', initial: 'Old lamp', onEnter() {} })), close: () => g(async () => (await import('/src/lib/vr/vrKeyboard.js')).vrKeyboardTarget.set(null)) },
		{ name: 'vr-settings-panel', least: 50, open: () => g(() => window.__tp.test.v1.vrSettingsPanelOpen.set(true)), close: () => g(() => window.__tp.test.v1.vrSettingsPanelOpen.set(false)), change: () => g(async () => (await import('/src/lib/vr/settingsSchema.js')).vrSettingsPage.set('display')) },
		{ name: 'vr-quick-menu', least: 20, open: () => g(() => window.__tp.test.v1.vrMenuOpen.set(true)), close: () => g(() => window.__tp.test.v1.vrMenuOpen.set(false)), change: () => g(() => window.__tp.test.v1.vrRadialMenu.pushRing('tools')) }
	];
	for (const panel of PANELS) {
		console.log('\n=== ' + panel.name + ' ===');
		await panel.open();
		await settle();
		const one = await look(panel.name);
		h.check(one && one.parts >= panel.least && one.alone === 0, `1. one mesh draws all ${one?.parts} parts (${one?.alone} draw themselves)`);
		h.check(one?.draws === 1, `1. it costs one draw (${one?.draws}; part by part ${one?.oldDraws})`);
		h.check(one?.colours > 20 && !one.err && one.off === 0, `2. the same picture from the front (${one?.off} pixels differ, ${one?.colours} colours)`);
		if (one?.icons)
			for (const from of [[0.24, 0.1, 0.26], [0.02, -0.27, 0.24]]) {
				const side = await look(panel.name, from);
				h.check(side.dim.length === 0, `3. from ${from}: every icon is bright (${JSON.stringify(side.dim)} are not)`);
			}
		const still = (await look(panel.name)).builds;
		await iwer.frames(P, 30);
		const later = await look(panel.name);
		h.check(later.builds === still, `4. nothing changes, nothing is rebuilt (${later.builds - still} in 30 pictures)`);
		if (panel.change) {
			await panel.change();
			await settle();
			const next = await look(panel.name);
			h.check(next.off === 0 && next.alone === 0 && next.builds > still, `4. after a change: the same picture again (${next.off} pixels differ, ${next.parts} parts)`);
		}
		// the laser: a ray straight onto one named part
		const hit = await g((name) => {
			const s = window.__tp.test.v1, T = s.THREE;
			let scene;
			s.globalScene.subscribe((v) => (scene = v))();
			const group = scene.getObjectByName(name);
			group.updateWorldMatrix(true, true);
			const part = group.children.find((o) => /^(vrkey-g|vrsettings-vrset:close|vrmenu-)/.test(o.name) && !o.material.map);
			const spot = new T.Vector3().fromBufferAttribute(part.geometry.attributes.position, 0).lerp(new T.Vector3().fromBufferAttribute(part.geometry.attributes.position, part.geometry.attributes.position.count - 1), 0.5).applyMatrix4(part.matrixWorld);
			const front = new T.Vector3(0, 0, 1).transformDirection(group.matrixWorld);
			const ray = new T.Raycaster(spot.clone().addScaledVector(front, 0.3), front.clone().negate());
			const hits = ray.intersectObject(group, true);
			return { part: part.name, found: hits.some((x) => x.object === part), mesh: hits.some((x) => x.object.name === 'vr-panel-draw') };
		}, panel.name);
		h.check(hit.found && !hit.mesh, `5. a ray still finds ${hit.part}, never the one mesh`);
		if (panel.name === 'vr-keyboard') {
			const was = await look(panel.name);
			await g(async () => (await import('/src/lib/vr/vrKeyboard.js')).pressVRKey('shift'));
			await settle();
			const lit = await g(() => {
				const s = window.__tp.test.v1;
				let scene;
				s.globalScene.subscribe((v) => (scene = v))();
				const m = scene.getObjectByName('vr-panel-draw').geometry.attributes.color, want = new s.THREE.Color('#2f81f7');
				let n = 0;
				for (let i = 0; i < m.count; i++) if (Math.abs(m.getX(i) - want.r) + Math.abs(m.getY(i) - want.g) + Math.abs(m.getZ(i) - want.b) < 0.01) n++;
				return n;
			});
			h.check(lit >= 4 && (await look(panel.name)).builds > was.builds && (await look(panel.name)).off === 0, `4. Shift lights up and the letters change with it (${lit} corners)`);
		}
		await panel.close();
		await iwer.frames(P, 5);
		h.check(await g(() => { let v; window.__tp.test.v1.globalScene.subscribe((x) => (v = x))(); return !v.getObjectByName('vr-panel-draw'); }), '5. closed: nothing is left in the scene');
	}
	h.check(shaderErrors.length === 0, `no shader or GL error (${shaderErrors[0] ?? ''})`);
	await h.finish(browser);
});
