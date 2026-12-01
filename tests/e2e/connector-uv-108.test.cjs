// Roadmap 108 V1 (lane 108-uv) — UV EDITING BY TOOL through a real connector tab (fake relay), a second tab B and,
// with OLD_APP_URL, a peer on an older BUILT release (v1.84.0). Nothing here asserts on a 3D frame, so every page stops
// drawing once it has the scene (the 206b94a5 pattern); the UV picture is a 2D canvas of its own and needs no frame.
//   1. reads: set_look uv_islands on a box (one island, folded over itself) and on a box-unwrapped slab (six islands,
//      no overlap), in counts and bounds only; a look-only connection may read and may not edit.
//   2. a turned island (transform_uv islands [k] degrees 90): turned on A, the same coordinates on B and on the 1.84
//      peer (the meshgeo message it already applies), its bounds read back turned on B; ONE undo step takes it back
//      everywhere; turned again for section 5.
//   3. a mesh too large to sync: refused with the reason, and nothing changed (same geometry object, same numbers,
//      no undo step, nothing sent).
//   4. the picture (screenshot view uv): square at the asked size whatever the window, the test grid and the texture,
//      the island count; a magenta sheet laid over the whole tab is nowhere in it (it is not a picture of the tab);
//      refusals for no object / no texture coordinates.
//   5. after a reload of A (autosave restored), the island is still turned.
// Run: APP_URL='https://localhost:7435/' OLD_APP_URL='https://localhost:7436/' \
//      E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns node tests/e2e/connector-uv-108.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OLD_URL = process.env.OLD_APP_URL;

/** an object's texture coordinates per triangle corner (index-aware), rounded, as a string to compare across peers */
const uvsOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		const geo = o?.geometry;
		const uv = geo?.attributes?.uv;
		if (!uv) return null;
		const idx = geo.index;
		const n = idx ? idx.count : uv.count;
		const out = [];
		for (let i = 0; i < n; i++) {
			const j = idx ? idx.getX(i) : i;
			out.push(Math.round(uv.getX(j) * 1e4) / 1e4 || 0, Math.round(uv.getY(j) * 1e4) / 1e4 || 0);
		}
		return out.join(',');
	}, uuid);
/** a page's own uv_islands answer */
const islandsOn = (peer, uuid) => peer.page.evaluate((uuid) => window.__tp.test.v1.aiTools.executeAiTool('uv_islands', { object: uuid }), uuid);
const undoDepth = (peer) =>
	peer.page.evaluate(() => {
		let s;
		window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))();
		return s.length;
	});
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));
/** pixels of a PNG (data URL) by colour class, decoded in a page: magenta, the grid's two cell colours, total */
const pixelsOf = (peer, dataUrl) =>
	peer.page.evaluate(async (src) => {
		const img = new Image();
		await new Promise((r, e) => ((img.onload = r), (img.onerror = e), (img.src = src)));
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = c.getContext('2d');
		ctx.drawImage(img, 0, 0);
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let magenta = 0, dark = 0, light = 0;
		const near = (i, r, g, b) => Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14;
		for (let i = 0; i < d.length; i += 4) {
			if (d[i] > 230 && d[i + 1] < 40 && d[i + 2] > 230) magenta++;
			if (near(i, 0x3d, 0x46, 0x53)) dark++;
			if (near(i, 0xd7, 0xdd, 0xe6)) light++;
		}
		return { w: c.width, h: c.height, magenta, dark, light, total: d.length / 4 };
	}, dataUrl);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-button').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const O = OLD_URL ? await h.setupPage(browser, 'O', { url: OLD_URL }) : null;
	if (O) await h.connect(O, A);
	else console.log('(OLD_APP_URL is not set: the older peer rows in section 2 are skipped)');

	let seq = 0;
	const raw = async (tool, args = {}, scope = 'edit') => {
		const id = 'v' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, 60000);
	};
	const call = async (tool, args = {}, scope = 'edit') => {
		const a = await raw(tool, args, scope);
		return a?.result ?? a;
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Plain', position: [-2, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Slab', position: [1, 0.5, 0], params: [2, 1, 1] }
		]
	});
	const [plain, slab] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!plain && !!slab, `two boxes (${short(made)})`);
	const tex = (await call('set_material', { objects: [slab], pattern: { name: 'checker', size: 64 } }))?.updated?.[0];
	h.check(tex?.ok, `the slab gets a texture (${short(tex)})`);
	const unwrapped = (await call('uv_unwrap', { objects: [slab], method: 'box' }))?.updated?.[0];
	h.check(unwrapped?.ok, `the slab is box-unwrapped (${short(unwrapped)})`);
	const unwrappedUvs = await uvsOn(A, slab);
	await h.eventually(() => uvsOn(B, slab), (u) => u === unwrappedUvs, 'B has the unwrapped slab', 20000);
	if (O) await h.eventually(() => uvsOn(O, slab), (u) => u === unwrappedUvs, 'the 1.84 peer has the unwrapped slab', 20000);
	for (const p of [A, B, ...(O ? [O] : [])]) await pause(p);

	// ---- 1. reads ------------------------------------------------------------------------------------------
	console.log('\n=== 1. islands and overlap ===');
	const one = await call('uv_islands', { object: plain }, 'read');
	h.check(one?.islands === 1 && one.triangles === 12 && one.list?.[0]?.overlapsItself > 0.9, `a plain box: one island, its six sides on one square (${short(one)})`);
	const six = await call('uv_islands', { object: slab }, 'read');
	h.check(six?.islands === 6 && six.overlap?.share === 0 && six.list?.length === 6, `the unwrapped slab: six islands, no overlap (${short(six?.overlap)})`);
	h.check(!/\[\[/.test(JSON.stringify(six)), 'counts and bounds only: no list of coordinates in the answer');
	const refused = await raw('transform_uv', { object: slab, islands: [0], degrees: 90 }, 'read');
	h.check(/read-only access/.test(refused?.error?.message ?? ''), `a look-only connection cannot edit (${short(refused)})`);

	// ---- 2. a turned island ------------------------------------------------------------------------------
	console.log('\n=== 2. a turned island, in a second tab and on 1.84 ===');
	// the slab's 2 x 1 sides map to rectangles: a quarter turn swaps an island's width and height
	const k = six.list.findIndex((x) => Math.abs(x.bounds[2] - x.bounds[0] - (x.bounds[3] - x.bounds[1])) > 0.01);
	h.check(k >= 0, `premise: a rectangular island to turn (${short(six.list.map((x) => x.bounds))})`);
	const was = six.list[k].bounds;
	const depth0 = await undoDepth(A);
	const turned = await call('transform_uv', { object: slab, islands: [k], degrees: 90 });
	const w0 = was[2] - was[0], h0 = was[3] - was[1];
	const after = turned?.after ?? [];
	h.check(turned?.ok && turned.islands?.[0] === k && Math.abs(after[2] - after[0] - h0) < 1e-3 && Math.abs(after[3] - after[1] - w0) < 1e-3, `island ${k} turned a quarter: width and height swap (${short(turned)})`);
	h.check((await undoDepth(A)) === depth0 + 1, 'one undo step');
	const turnedUvs = await uvsOn(A, slab);
	h.check(turnedUvs !== unwrappedUvs, 'A: the coordinates changed');
	await h.eventually(() => uvsOn(B, slab), (u) => u === turnedUvs, '2. B has exactly the turned coordinates', 15000);
	const onB = await islandsOn(B, slab);
	h.check(JSON.stringify(onB?.list?.[k]?.bounds) === JSON.stringify(after), `2. B reads island ${k} turned (${short(onB?.list?.[k])})`);
	if (!O) console.log('SKIP 2 (1.84 peer): OLD_APP_URL is not set (a built v1.84.0, e.g. https://localhost:7436/)');
	else await h.eventually(() => uvsOn(O, slab), (u) => u === turnedUvs, '2. the built 1.84 peer applies the turn (the meshgeo message it knows)', 15000);
	await call('undo_last', {});
	await h.eventually(() => uvsOn(B, slab), (u) => u === unwrappedUvs, '2. undo_last takes it back on B', 15000);
	h.check((await uvsOn(A, slab)) === unwrappedUvs, '2. ... and on A');
	if (O) await h.eventually(() => uvsOn(O, slab), (u) => u === unwrappedUvs, '2. ... and on the 1.84 peer', 15000);
	const again = await call('transform_uv', { object: slab, islands: [k], degrees: 90 });
	h.check(again?.ok && (await uvsOn(A, slab)) === turnedUvs, 'turned again (the same coordinates as the first time)');
	await h.eventually(() => uvsOn(B, slab), (u) => u === turnedUvs, '2. B has it again', 15000);
	// a face pick: the front only, a flip
	const front = await call('transform_uv', { object: plain, faces: { normal: 'front' }, flip: 'u' });
	h.check(front?.ok && front.triangles === 2, `faces {normal: front}: two triangles flipped (${short(front)})`);
	const plainUvs = await uvsOn(A, plain);
	await h.eventually(() => uvsOn(B, plain), (u) => u === plainUvs, '2. B has the flipped front', 15000);
	if (O) await h.eventually(() => uvsOn(O, plain), (u) => u === plainUvs, '2. ... and the 1.84 peer', 15000);

	// ---- 3. a mesh too large to sync ---------------------------------------------------------------------
	console.log('\n=== 3. too large to sync ===');
	// made in A's own scene only (a 180,000-triangle object would be megabytes on the wire for nothing)
	const big = await A.page.evaluate(() => {
		const T = window.__tp.test.v1;
		let g;
		T.objectsGroup.subscribe((x) => (g = x))();
		const m = new T.THREE.Mesh(new T.THREE.PlaneGeometry(4, 4, 300, 300), new T.THREE.MeshStandardMaterial());
		m.name = 'Big';
		g.add(m);
		window.__uvBig = { geometry: m.geometry, first: Array.from(m.geometry.attributes.uv.array.slice(0, 40)) };
		return m.uuid;
	});
	const depth1 = await undoDepth(A);
	const tooBig = await raw('transform_uv', { object: big, degrees: 90 });
	h.check(/too large to move UVs on \(an edit could not sync\)/.test(tooBig?.error?.message ?? ''), `refused with the reason (${short(tooBig)})`);
	const same = await A.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const m = g.getObjectByProperty('uuid', uuid);
		return m.geometry === window.__uvBig.geometry && JSON.stringify(Array.from(m.geometry.attributes.uv.array.slice(0, 40))) === JSON.stringify(window.__uvBig.first);
	}, big);
	h.check(same, 'nothing changed: the same geometry, the same coordinates');
	h.check((await undoDepth(A)) === depth1, 'no undo step');
	const bigRead = await call('uv_islands', { object: big }, 'read');
	h.check(/too large/.test(bigRead?.cannotEdit ?? ''), `uv_islands says so first (cannotEdit: ${short(bigRead?.cannotEdit)})`);
	await A.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const m = g.getObjectByProperty('uuid', uuid);
		g.remove(m);
		m.geometry.dispose();
		delete window.__uvBig;
	}, big);

	// ---- 4. the picture ----------------------------------------------------------------------------------
	console.log('\n=== 4. the picture: the UV view of one object, never the tab ===');
	// a magenta sheet over the whole tab: a picture of the tab (or of the 3D canvas under it) would be full of it
	await A.page.evaluate(() => {
		const d = document.createElement('div');
		d.id = 'uv108-sheet';
		d.style.cssText = 'position:fixed;inset:0;background:#ff00ff;z-index:2147483647;pointer-events:none';
		document.body.appendChild(d);
	});
	const window0 = await A.page.evaluate(() => [innerWidth, innerHeight]);
	const grid = await call('screenshot', { view: 'uv', uuid: slab, size: 512, uv: { show: 'grid' } }, 'read');
	h.check(grid?.image?.mimeType === 'image/jpeg' && grid.uv?.islands === 6 && grid.uv.show === 'grid' && !grid.camera, `a picture (the connector sends JPEG) with what is in it, no camera (${short(grid?.uv)})`);
	const gp = grid?.image ? await pixelsOf(B, 'data:' + grid.image.mimeType + ';base64,' + grid.image.data) : null;
	h.check(gp?.w === 512 && gp.h === 512, `square at the asked size, not the window's ${window0.join(' x ')} (${short(gp)})`);
	h.check(gp?.magenta === 0, `none of the sheet over the tab is in it (${gp?.magenta} magenta pixels)`);
	h.check(gp && gp.dark > gp.total * 0.05 && gp.light > gp.total * 0.05, 'the test grid is drawn under the islands');
	const texture = await call('screenshot', { view: 'uv', uuid: slab, size: 256 }, 'read');
	const tp = texture?.image ? await pixelsOf(B, 'data:' + texture.image.mimeType + ';base64,' + texture.image.data) : null;
	h.check(texture?.uv?.show === 'texture' && tp?.w === 256 && tp.magenta === 0, `show texture (the default): the slot's image, square, no sheet (${short(texture?.uv)} ${short(tp)})`);
	const noTex = await call('screenshot', { view: 'uv', uuid: plain }, 'read');
	h.check(noTex?.uv?.show === 'grid' && /no texture/.test(noTex.uv.note ?? ''), `an untextured slot falls back to the grid and says so (${short(noTex?.uv)})`);
	const lightMade = await call('create_objects', { objects: [{ kind: 'light', light: 'point', name: 'Lamp', position: [0, 2, 0] }] });
	const lamp = lightMade?.created?.[0]?.uuid;
	const notMesh = await raw('screenshot', { view: 'uv', uuid: lamp }, 'read');
	h.check(/view uv: that object is not a mesh/.test(notMesh?.error?.message ?? ''), `a light has no UVs: refused (${short(notMesh)})`);
	const noObj = await raw('screenshot', { view: 'uv' }, 'read');
	h.check(/view uv: object/.test(noObj?.error?.message ?? ''), `no uuid: refused (${short(noObj)})`);
	await A.page.evaluate(() => document.getElementById('uv108-sheet')?.remove());

	// ---- 5. after a reload ---------------------------------------------------------------------------------
	console.log('\n=== 5. after a reload ===');
	await A.page.evaluate(async () => {
		await window.__tp.test.v1.autosave.saveNow();
	});
	await A.page.waitForTimeout(600);
	if (O) await O.page.context().close();
	await B.page.context().close();
	await h.freshReload(A);
	const answered = await h.answerRestore(A, 'restore', 20000);
	h.check(answered, 'A was offered its autosave and restored it');
	await h.eventually(() => uvsOn(A, slab), (u) => u === turnedUvs, '5. after the reload the island is still turned (the same coordinates)', 30000);

	await h.finish(browser);
});
