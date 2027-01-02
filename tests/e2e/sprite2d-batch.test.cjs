// sprites-one-draw — SPRITES SHARING ONE SHEET ARE ONE DRAW (src/lib/sprite2d/spriteBatch.js). The pass is
// local and render-only, so this suite checks what a person sees and what must stay untouched:
//   1 six sprites on one sheet (frames, a flip, a tint) draw as ONE batch, a seventh on its own sheet
//     draws as itself; the picture through a fixed camera is the SAME with batching off (the old path)
//     and on, pixel for pixel within a small tolerance
//   2 the draw count of that picture drops (one call for the six)
//   3 outside a render the members are ordinary visible meshes: a ray picks the sprite, never the batch
//   4 a SELECTED sprite leaves the batch (the outline + gizmo draw the mesh) and comes back on deselect
//   5 an edit (flipX) and its undo show the same picture batched and unbatched
//   6 a late-joining peer batches its copies too
// Run: APP_URL=https://theprototype.app:5419/ npm run e2e -- sprite2d-batch
const h = require('./helpers.cjs');

/** a 4x2 sheet of 16 px frames, each a distinct colour with a clear corner (alpha test + flips show) */
const SHEET_FN = `(async (cols) => {
	const c = document.createElement('canvas');
	c.width = 64; c.height = 32;
	const g = c.getContext('2d');
	for (let i = 0; i < 8; i++) {
		g.fillStyle = cols[i];
		const x = (i % 4) * 16, y = Math.floor(i / 4) * 16;
		g.fillRect(x + 4, y, 12, 16);
		g.fillRect(x, y + 8, 4, 8);
	}
	return await new Promise((r) => c.toBlob(r, 'image/png'));
})`;
const COLS_A = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff', '#ff8800'];
const COLS_B = ['#884400', '#004488', '#448800', '#880044', '#008844', '#440088', '#888888', '#444444'];

/** render the scene through a fixed ortho camera into a target; pixels + calls + batch stats. With `watch` (a
 * sprite's uuid) also `alone`: did that sprite draw itself in this very render (a member is hidden while it runs) */
const shot = (page, batched, watch = null) =>
	page.evaluate(async ({ batched, watch }) => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		const rt = s.sprite2d;
		rt.setSpriteBatching(batched);
		let r;
		let scene;
		s.globalRenderer.subscribe((v) => (r = v))();
		s.globalScene.subscribe((v) => (scene = v))();
		await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
		const W = 256;
		const H = 128;
		const target = new THREE.WebGLRenderTarget(W, H);
		const cam = new THREE.OrthographicCamera(-4, 4, 2, -2, 0.1, 15);
		cam.position.set(0, 0, 20);
		cam.updateMatrixWorld();
		// read from a mesh of our own: a hook on the sprite itself would take it out of the batch
		let alone = null;
		let witness = null;
		if (watch) {
			const sprite = scene.getObjectByProperty('uuid', watch);
			witness = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
			witness.frustumCulled = false;
			witness.onBeforeRender = () => (alone = sprite.visible);
			scene.add(witness);
		}
		const prev = r.getRenderTarget();
		const autoReset = r.info.autoReset;
		r.info.autoReset = false;
		r.info.reset();
		r.setRenderTarget(target);
		r.render(scene, cam);
		const calls = r.info.render.calls;
		r.info.autoReset = autoReset;
		r.setRenderTarget(prev);
		if (witness) {
			scene.remove(witness);
			witness.geometry.dispose();
			witness.material.dispose();
		}
		const px = new Uint8Array(W * H * 4);
		r.readRenderTargetPixels(target, 0, 0, W, H, px);
		target.dispose();
		const stats = rt.spriteBatchStats();
		return { px: Array.from(px), calls, stats, alone };
	}, { batched, watch });

/** pixels whose channels differ by more than 24 / those of `a` unlike its corner (the background) */
const compare = (a, b) => {
	let differ = 0;
	let drawn = 0;
	const bg = a.px.slice(0, 3);
	for (let i = 0; i < a.px.length; i += 4) {
		if (Math.abs(a.px[i] - bg[0]) > 24 || Math.abs(a.px[i + 1] - bg[1]) > 24 || Math.abs(a.px[i + 2] - bg[2]) > 24) drawn++;
		if (Math.abs(a.px[i] - b.px[i]) > 24 || Math.abs(a.px[i + 1] - b.px[i + 1]) > 24 || Math.abs(a.px[i + 2] - b.px[i + 2]) > 24) differ++;
	}
	return { differ, drawn };
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');

	// ---- 1 a crowd on one sheet + one on its own ------------------------------------------------------
	const ids = await A.page.evaluate(
		async ({ sheetFn, colsA, colsB }) => {
			const s = window.__tp.test.v1;
			let group;
			s.objectsGroup.subscribe((g) => (group = g))();
			const before = new Set(group.children.map((o) => o.uuid));
			for (let i = 0; i < 7; i++) s.commandsHandler.sceneCommand('/create Sprite');
			await new Promise((r) => setTimeout(r, 300));
			const made = group.children.filter((o) => !before.has(o.uuid) && o.userData?.sprite);
			const mk = eval(sheetFn);
			const crowd = made.slice(0, 6);
			const own = made[6];
			crowd.forEach((o, i) => o.position.set(-3 + i * 1.2, (i % 2) * 0.6 - 0.3, 10 + i * 0.01));
			own.position.set(0, 1.2, 10.5);
			await s.sprite2dActions.setSpriteImage(crowd.map((o) => o.uuid), await mk(colsA));
			await s.sprite2dActions.setSpriteImage([own.uuid], await mk(colsB));
			crowd.forEach((o, i) => s.sprite2dActions.setSpriteFor(o.uuid, { sheet: { cols: 4, rows: 2, count: 8 }, frame: i, flipX: i === 2 }));
			s.sprite2dActions.setSpriteFor(own.uuid, { sheet: { cols: 4, rows: 2, count: 8 }, frame: 3 });
			crowd[4].material.color.set('#80ff80'); // a tint (local; the batch reads it per instance)
			s.objectActions?.deselectObject?.();
			return { crowd: crowd.map((o) => o.uuid), own: own.uuid };
		},
		{ sheetFn: SHEET_FN, colsA: COLS_A, colsB: COLS_B }
	);
	await h.eventually(
		() =>
			A.page.evaluate((ids) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return [...ids.crowd, ids.own].every((u) => g.getObjectByProperty('uuid', u)?.geometry?.userData?.sprite2d);
			}, ids),
		(ok) => ok,
		'1.0 the seven sprites have their sheets and sized planes',
		10000
	);
	const off = await shot(A.page, false);
	const on = await shot(A.page, true);
	const cmp = compare(off, on);
	h.check(on.stats.batches === 1 && on.stats.members === 6, '1.1 the six sprites on one sheet draw as ONE batch; the seventh draws as itself (' + JSON.stringify(on.stats) + ')');
	// a sheet given without its count keeps the old count of 1, and then every sprite shows frame 0
	const hues = new Set();
	for (let i = 0; i < on.px.length; i += 4) if (Math.max(on.px[i], on.px[i + 1], on.px[i + 2]) - Math.min(on.px[i], on.px[i + 1], on.px[i + 2]) > 100) hues.add([0, 1, 2].map((k) => (on.px[i + k] > 100 ? 1 : 0)).join(''));
	h.check(hues.size >= 4, '1.2a (premise) the sprites show different frames (' + hues.size + ' colours)');
	h.check(cmp.drawn > 2000, '1.2 (premise) the sprites fill the picture (' + cmp.drawn + ' px drawn)');
	h.check(cmp.differ < 40, '1.3 the batched picture equals the old one: frames, the flip and the tint per sprite (' + cmp.differ + ' px differ)');

	// ---- 2 calls ------------------------------------------------------------------------------------------
	h.check(on.calls <= off.calls - 5, '2.1 the six draws became one (' + off.calls + ' -> ' + on.calls + ' calls)');

	// ---- 3 picking + members outside the render --------------------------------------------------------
	const pick = await A.page.evaluate((ids) => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		let g;
		let scene;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.globalScene.subscribe((x) => (scene = x))();
		const target = g.getObjectByProperty('uuid', ids.crowd[1]);
		const p = target.getWorldPosition(new THREE.Vector3());
		const ray = new THREE.Raycaster(new THREE.Vector3(p.x + 0.1, p.y, 30), new THREE.Vector3(0, 0, -1));
		const hits = ray.intersectObject(scene, true).filter((hit) => hit.object.visible);
		return {
			first: hits[0]?.object?.uuid === ids.crowd[1],
			batchHit: hits.some((hit) => hit.object.name === 'sprite-batch'),
			visible: ids.crowd.every((u) => g.getObjectByProperty('uuid', u).visible),
			holders: (scene.getObjectByName('sprite-batch-root')?.children ?? []).map((c) => c.visible)
		};
	}, ids);
	h.check(pick.first && !pick.batchHit, '3.1 a ray picks the sprite itself, never the batch (' + JSON.stringify(pick) + ')');
	h.check(pick.visible && pick.holders.every((v) => v === false), '3.2 between renders the members are visible meshes and the batch is hidden (' + JSON.stringify(pick) + ')');

	// ---- 4 selection ----------------------------------------------------------------------------------------
	// spriteBatchStats() keeps the heaviest render of the last 250 ms: read sooner after the select, it still says six
	const STATS_HOLD = 300;
	const before = await shot(A.page, true, ids.crowd[0]);
	h.check(before.alone === false, '4.0 (premise) not selected, the sprite is drawn by the batch (alone ' + before.alone + ')');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), ids.crowd[0]);
	await A.page.waitForTimeout(STATS_HOLD);
	const sel = await shot(A.page, true, ids.crowd[0]);
	h.check(sel.alone === true && sel.stats.members === 5 && sel.stats.fallback >= 2, '4.1 the selected sprite leaves the batch and draws itself (alone ' + sel.alone + ', ' + JSON.stringify(sel.stats) + ')');
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await A.page.waitForTimeout(STATS_HOLD);
	const desel = await shot(A.page, true, ids.crowd[0]);
	h.check(desel.alone === false && desel.stats.members === 6, '4.2 deselected, it joins again (alone ' + desel.alone + ', ' + JSON.stringify(desel.stats) + ')');

	// ---- 5 an edit + its undo -------------------------------------------------------------------------------
	await A.page.evaluate((u) => window.__tp.test.v1.sprite2dActions.setSpriteFor(u, { flipX: true, frame: 6 }), ids.crowd[3]);
	await A.page.waitForTimeout(200);
	const eOff = await shot(A.page, false);
	const eOn = await shot(A.page, true);
	const eCmp = compare(eOff, eOn);
	h.check(compare(on, eOn).differ > 20, '5.0 (premise) the edit changed the picture');
	h.check(eCmp.differ < 40, '5.1 after an edit (flip + frame) the batched picture equals the old one (' + eCmp.differ + ' px differ)');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await A.page.waitForTimeout(200);
	const uOn = await shot(A.page, true);
	h.check(compare(on, uOn).differ < 40, '5.2 undo brings the batched picture back (' + compare(on, uOn).differ + ' px differ)');

	// ---- 6 a peer (a late joiner gets the whole scene) ----------------------------------------------------
	await h.connect(B, A);
	await h.eventually(
		() =>
			B.page.evaluate((ids) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return ids.crowd.every((u) => g.getObjectByProperty('uuid', u)?.geometry?.userData?.sprite2d);
			}, ids),
		(ok) => ok,
		'6.0 the crowd reached the peer',
		15000
	);
	const peer = await shot(B.page, true);
	h.check(peer.stats.members >= 6, '6.1 the peer draws its copies batched too (' + JSON.stringify(peer.stats) + ')');

	await h.finish(browser);
});
