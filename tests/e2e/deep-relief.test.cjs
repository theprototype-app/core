// DEEP RELIEF (Inspector > Material > Maps > Height): a height picture drawn as real depth.
//   1. a scene without it loads none of it; a ready surface compiles, moves with the view and shades itself
//   2. a peer who was there and one who joins later draw it; the switches and undo reach both
//   3. a height map made from a normal map; the Relief Depth node flattens it and leaves the saved depth alone
//   4. the AI's params.relief; the Inspector rows
//   APP_URL=https://theprototype.app:7208/ e2e-slot --dev $PWD 7208 -- node tests/e2e/deep-relief.test.cjs
const h = require('./helpers.cjs');

const state = (page, name = 'relief-wall') =>
	page.evaluate((n) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const m = (g.getObjectByName(n) ?? g.getObjectByProperty('uuid', n))?.material; // a name set here never travels
		const on = [...(s.reliefRuntime ? [s.reliefRuntime.reliefDebug()] : [])][0] ?? null;
		return { relief: m?.userData?.relief ?? null, depth: m?.bumpScale, height: !!m?.bumpMap?.image, picture: !!m?.map?.image, defines: 'TP_RELIEF' in (m?.defines ?? {}), marked: on?.marked ?? 0, driven: on?.driven ?? 0 };
	}, name);

/** a fresh picture of the wall from an angle, 96 by 96, as luminance */
const look = (page, from, name = 'relief-wall') =>
	page.evaluate(([eye, n]) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const r = read(s.globalRenderer), scene = read(s.globalScene), T = s.THREE;
		const o = read(s.objectsGroup).getObjectByName(n);
		const at = o.getWorldPosition(new T.Vector3()).add(new T.Vector3(0, 0, 0.05));
		const cam = new T.PerspectiveCamera(30, 1, 0.05, 50);
		cam.position.copy(at).add(new T.Vector3(...eye));
		cam.lookAt(at);
		cam.updateMatrixWorld(true);
		const N = 96, t = new T.WebGLRenderTarget(N, N), old = r.getRenderTarget();
		r.setRenderTarget(t);
		r.render(scene, cam);
		const px = new Uint8Array(N * N * 4);
		r.readRenderTargetPixels(t, 0, 0, N, N, px);
		r.setRenderTarget(old);
		t.dispose();
		return Array.from({ length: N * N }, (_, i) => (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3);
	}, [from, name]);
const apart = (a, b) => a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const SIDE = [1.6, 0.5, 1.2];

const makeWall = (page, name, x) =>
	page.evaluate(([n, at]) => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		let o;
		s.selectedObject.subscribe((v) => (o = v))();
		o.name = n;
		o.scale.set(2, 2, 0.1);
		o.position.set(at, 1, 0);
		o.updateMatrixWorld(true);
		s.commandsHandler.sceneCommand('/create directionallight');
		s.selectedObjects?.set?.([]);
		return o.uuid;
	}, [name, x]);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A'), h.setupPage(browser, 'B')]);
	/** @type {string[]} */
	const shaderErrors = [];
	for (const p of [A.page, B.page]) p.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 600)));

	// ---- 1
	const uuid = await makeWall(A.page, 'relief-wall', 0);
	const plain = await state(A.page);
	h.check(!plain.relief && !plain.defines && plain.marked === 0, '1. a new object has no relief');
	const put = await A.page.evaluate((id) => window.__tp.test.v1.reliefActions.putSurface([id], 'blocks', { seed: 3 }), uuid);
	h.check(put.done.length === 1 && put.skipped.length === 0, `1. a ready surface is put on (${JSON.stringify(put)})`);
	h.check(put.done[0]?.repeat.every((n) => n > 0.7 && n < 0.9), `1. sized in metres: a 2 m wall shows most of one 2.4 m repeat (${put.done[0]?.repeat})`);
	await h.eventually(() => state(A.page), (s) => s.height && s.picture && s.defines, '1. its pictures land and the shader takes it', 15000);
	const deep = await look(A.page, SIDE);
	const level = (l) => A.page.evaluate((x) => window.__tp.test.v1.reliefRuntime.forceReliefLevel(x), l);
	await level('off');
	const flat = await look(A.page, SIDE);
	h.check(apart(deep, flat) > 1.5, `1. real depth is not the flat picture (${apart(deep, flat).toFixed(1)} levels apart)`);
	await level('low');
	const light = await look(A.page, SIDE);
	h.check(apart(light, flat) > 1.5, `1. the phone level has depth too (${apart(light, flat).toFixed(1)})`);
	await level(null);
	const again = await look(A.page, SIDE);
	h.check(apart(again, deep) < 0.5, `1. the same view draws the same (${apart(again, deep).toFixed(2)})`);
	await A.page.evaluate((id) => window.__tp.test.v1.materialMaps.setRelief(id, { shadow: false }), uuid);
	await A.page.waitForTimeout(300);
	const lit = await look(A.page, SIDE);
	h.check(mean(lit) >= mean(deep) - 0.05, `1. without its own shade it is not darker (${mean(deep).toFixed(1)} to ${mean(lit).toFixed(1)})`);

	// ---- 2
	await h.connect(A, B);
	await h.eventually(() => state(B.page), (s) => s.relief && s.height && s.defines, '2. a late joiner draws the relief', 30000);
	const late = await state(B.page);
	h.check(late.relief.shadow === false && Math.abs(late.depth - 0.05) < 1e-6, `2. with its switches and depth (${JSON.stringify(late.relief)}, ${late.depth} m)`);
	await A.page.evaluate((id) => window.__tp.test.v1.materialMaps.setRelief(id, { cut: true }), uuid);
	await h.eventually(() => state(B.page), (s) => s.relief?.cut === true, '2. a switch reaches the peer', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => state(B.page), (s) => s.relief?.cut === false, '2. undo reaches the peer', 10000);
	await A.page.evaluate((id) => window.__tp.test.v1.materialMaps.setRelief(id, null), uuid);
	await h.eventually(() => Promise.all([state(A.page), state(B.page)]), ([a, b]) => !a.relief && !b.relief && !a.defines && !b.defines, '2. off is off on both, and the shader lets go', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => state(B.page), (s) => !!s.relief && s.defines, '2. and undo brings it back', 10000);

	// ---- 3
	const before = await look(A.page, SIDE);
	const flatNow = await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', id);
		const until = performance.now() + 1200;
		while (performance.now() < until) {
			s.reliefRuntime.noteDepth(o, 0);
			await new Promise((r) => requestAnimationFrame(r));
		}
		return { driven: s.reliefRuntime.reliefDebug().driven, depth: o.material.bumpScale };
	}, uuid);
	h.check(flatNow.driven > 0 && Math.abs(flatNow.depth - 0.05) < 1e-6, `3. a driven depth never touches the saved one (${JSON.stringify(flatNow)})`);
	await h.eventually(() => state(A.page), (s) => s.driven === 0, '3. and lets go when its node stops', 8000);
	h.check(apart(await look(A.page, SIDE), before) < 0.5, '3. the wall is as deep as before');

	const other = await makeWall(A.page, 'relief-two', 5);
	const made = await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		const c = document.createElement('canvas');
		c.width = c.height = 128;
		const x = c.getContext('2d');
		x.fillStyle = 'rgb(128,128,255)';
		x.fillRect(0, 0, 128, 128);
		for (const [at, r] of [[32, 60], [92, 196]]) {
			x.fillStyle = `rgb(${r},128,225)`;
			x.fillRect(at, 0, 6, 128);
		}
		const file = await new Promise((r) => c.toBlob(r, 'image/png'));
		await s.materialMaps.setObjectsMapSlot([id], 'normalMap', file);
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		for (let i = 0; i < 100 && !g.getObjectByProperty('uuid', id).material.normalMap; i++) await new Promise((r) => setTimeout(r, 50));
		return s.reliefActions.heightFrom([id], 'normal');
	}, other);
	h.check(made.done[0]?.depth > 0.002 && made.done[0]?.depth <= 0.12, `3. height from a normal map, with a depth of its own (${JSON.stringify(made)})`);
	await h.eventually(() => state(B.page, other), (s) => s.relief && s.height, '3. and the peer has it', 15000);

	// ---- 4
	const ai = await A.page.evaluate((id) => window.__tp.test.v1.aiTools.executeAiTool('set_material', { objects: [id], roughness: 0.4, params: { relief: { surface: 'hextiles', seed: 2 } } }), other);
	h.check(ai?.relief?.length === 1 && !ai.error, `4. the AI puts a surface on (${JSON.stringify(ai)?.slice(0, 200)})`);
	const bad = await A.page.evaluate((id) => window.__tp.test.v1.aiTools.executeAiTool('set_material', { objects: [id], params: { relief: { surface: 'lava' } } }), other);
	h.check(/one of cobbles/.test(bad?.error ?? ''), `4. a wrong name is answered with the right ones (${bad?.error?.slice(0, 80)})`);

	// ---- 5: a person's hands: the Inspector rows under Height
	const third = await makeWall(A.page, 'relief-three', -5);
	await A.page.evaluate((id) => {
		window.__tp.test.v1.inspectorClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(id);
	}, third);
	await A.page.waitForSelector('#relief-surface', { timeout: 30000, state: 'attached' });
	h.check((await A.page.locator('#relief-on').count()) === 0, '5. no switches before there is a height map');
	await A.page.locator('#relief-surface').scrollIntoViewIfNeeded();
	await A.page.locator('#relief-surface').click();
	await A.page.getByRole('option', { name: 'Brick wall' }).click();
	await h.eventually(() => state(A.page, 'relief-three'), (s) => s.relief?.shadow === true && s.defines && s.picture, '5. picking a surface puts it on', 20000);
	await A.page.waitForSelector('#relief-cut', { timeout: 10000, state: 'attached' });
	await A.page.locator('#relief-cut').scrollIntoViewIfNeeded();
	await A.page.locator('#relief-cut').click();
	await h.eventually(() => state(A.page, 'relief-three'), (s) => s.relief?.cut === true, '5. Cut the edges', 8000);
	if (process.env.SHOTS) {
		require('node:fs').mkdirSync(process.env.SHOTS, { recursive: true });
		await A.page.screenshot({ path: process.env.SHOTS + '/inspector.png' });
	}
	await A.page.locator('#relief-on').click();
	await h.eventually(() => state(A.page, 'relief-three'), (s) => s.relief === null && !s.defines && s.height, '5. the switch takes it off and keeps the height map', 8000);
	h.check((await A.page.locator('#relief-cut').count()) === 0, '5. and its own switches go');

	// ---- 6: rain on relief. Straight down on cobbles: how much each point changes when puddles come, low spots against stone tops
	const floor = await makeWall(A.page, 'relief-floor', 6);
	const rain = await A.page.evaluate(async (id) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		await s.reliefActions.putSurface([id], 'cobbles', { seed: 3 });
		const r = read(s.globalRenderer), scene = read(s.globalScene), T = s.THREE;
		const o = read(s.objectsGroup).getObjectByProperty('uuid', id);
		o.rotation.set(-Math.PI / 2, 0, 0);
		o.position.set(6, 0.5, 6);
		o.updateMatrixWorld(true);
		const cam = new T.OrthographicCamera(-0.9, 0.9, 0.9, -0.9, 0.1, 20);
		cam.position.set(6, 5, 6);
		cam.up.set(0, 0, -1);
		cam.lookAt(6, 0, 6);
		cam.updateMatrixWorld(true);
		const N = 128;
		const shot = () => {
			const t = new T.WebGLRenderTarget(N, N), old = r.getRenderTarget(), px = new Uint8Array(N * N * 4);
			r.setRenderTarget(t);
			r.render(scene, cam);
			r.render(scene, cam);
			r.readRenderTargetPixels(t, 0, 0, N, N, px);
			r.setRenderTarget(old);
			t.dispose();
			return Array.from({ length: N * N }, (_, i) => (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3);
		};
		const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
		await wait(2000); // its pictures land
		const own = o.material;
		o.material = new T.MeshBasicMaterial({ map: own.bumpMap, toneMapped: false });
		const height = shot();
		o.material = own;
		// the same wet film in both pictures, only the standing water differs
		await s.wetActions.setSceneRain({ level: 0.8, puddles: 0, fall: false, shelter: false }, 0);
		await wait(2500);
		const film = shot();
		await s.wetActions.setSceneRain({ puddles: 0.5 }, 0);
		await wait(1000);
		const pools = shot();
		await s.wetActions.setSceneRain(null, 0);
		const order = height.map((h, i) => [h, i]).sort((p, q) => p[0] - q[0]);
		const part = Math.floor(order.length / 5);
		const change = (list) => list.reduce((sum, [, i]) => sum + Math.abs(pools[i] - film[i]) / Math.max(film[i], 4), 0) / list.length;
		return { low: change(order.slice(0, part)), top: change(order.slice(-part)), heights: [order[0][0], order[order.length - 1][0]], pool: s.wetRuntime.wetDebug().pool };
	}, floor);
	console.log('rain on relief', JSON.stringify(rain));
	h.check(rain.low > 0.1 && rain.low > rain.top * 4, `6. puddles fill the gaps between the stones first (change ${rain.low.toFixed(3)} low, ${rain.top.toFixed(3)} on the tops)`);
	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await h.finish(browser);
});
