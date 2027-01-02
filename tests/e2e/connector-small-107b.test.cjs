// Roadmap 107 part 2 S1 (lane 107b-small) — THE SMALL VOICE ASKS through a real connector tab (fake relay), with a
// second tab connected as a peer: one row per item, each read back on B where it is scene content, and on A only where
// it is this device's view. Nothing asserts on a frame, so both pages stop drawing once B has the scene (the 206b94a5
// pattern; camera flights run on requestAnimationFrame, not the render loop).
//   1. edit_mesh loop_cut / symmetrize / triangulate: B has the same triangles and faces; history takes it back on B
//   2. align_objects: B sees the lined-up positions; boolean_objects: B loses the cutter and gets the cut wall;
//      convert_to_mesh: B gets one mesh where the group was
//   3. one tag added / removed (update_objects set tags.add / tags.remove): B's tags
//   4. layers: "layer:Props" made, locked and renamed on B; removed on B
//   5. notes: a note left on the box reaches B with the assistant's author line; a reply; list_scene {notes}; delete
//   6. the view (A only): camera move closer and turn, a saved view saved and gone to, the start view from "here",
//      view mode + grid + snapping in one call and ONE Back; B's view settings never change
// Run: APP_URL='https://localhost:7395/' npm run e2e -- connector-small-107b
// (on the Mac two headless pages need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));
/** one object as a page holds it */
const objOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		const pos = o.geometry?.attributes?.position;
		return {
			name: o.name,
			x: Math.round(o.position.x * 1000) / 1000,
			tris: pos ? pos.count / (o.geometry.index ? 1 : 3) : 0,
			faces: o.geometry?.userData?.__topo?.counts?.length ?? null,
			tags: o.userData?.tags ?? [],
			children: o.children.length
		};
	}, uuid);
/** the count of scene objects with this exact name */
const namedOn = (peer, name) =>
	peer.page.evaluate((name) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		let n = 0;
		g?.traverse((o) => o.name === name && n++);
		return n;
	}, name);
const notesOn = (peer) =>
	peer.page.evaluate(() => {
		let list;
		window.__tp.test.v1.annotationsHandler.annotations.subscribe((x) => (list = x))();
		return list.map((a) => ({ id: a.id, text: a.text, name: a.name, author: a.author, replies: (a.replies ?? []).filter((r) => !r.deleted).map((r) => r.text) }));
	});
const layersOn = (peer) =>
	peer.page.evaluate(() => {
		let s;
		window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((x) => (s = x))();
		return (s?.layers ?? []).map((l) => ({ name: l.name, locked: !!l.locked, color: l.color }));
	});
const viewOn = (peer) =>
	peer.page.evaluate(() => {
		const v = window.__tp.test.v1;
		const read = (st) => {
			let x;
			st.subscribe((y) => (x = y))();
			return x;
		};
		const cam = read(v.globalCamera);
		const oc = read(v.orbitControls);
		const p = cam.position.toArray();
		const t = oc.target.toArray();
		return { p, t, dist: Math.hypot(p[0] - t[0], p[1] - t[1], p[2] - t[2]), mode: read(v.viewMode), grid: read(v.showGrid), snap: read(v.snapping.snapEnabled), step: read(v.snapping.snapSettings).translate, views: read(v.cameraBookmarks.bookmarks).map((b) => b.name) };
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit') => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const row = (r) => r?.updated?.[0] ?? r;

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [-2, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Ball box', position: [1, 0.5, 2] },
			{ kind: 'primitive', primitive: 'Box', name: 'Wall', position: [4, 1, 0], params: [4, 2, 0.2] },
			{ kind: 'primitive', primitive: 'Box', name: 'Hole', position: [4, 1, 0], params: [1, 1, 1] }
		]
	});
	const [crate, ball, wall, hole] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!crate && !!ball && !!wall && !!hole, `four boxes (${short(made)})`);
	await h.eventually(() => objOn(B, hole), (o) => !!o, 'B has the boxes', 20000);
	await pause(A);
	await pause(B);

	// 1. Edit Mesh operators
	const cut = await call('edit_mesh', { object: crate, select: { normal: '+x' }, ops: [{ op: 'loop_cut', cuts: 2 }] });
	h.check(row(cut)?.ok === true, `loop_cut: two loops round the crate (${short(cut)})`);
	await h.eventually(() => objOn(B, crate), (o) => o?.tris === 28, 'B: the crate has 28 triangles (12 + 2 x 8)', 15000);
	const back = await call('history', { action: 'undo' });
	h.check(!back?.error, `history (${short(back)})`);
	await h.eventually(() => objOn(B, crate), (o) => o?.tris === 12, 'B: one undo puts the crate back to 12 triangles', 15000);
	const sym = await call('edit_mesh', { object: crate, ops: [{ op: 'triangulate' }, { op: 'quads' }] });
	h.check(row(sym)?.ok === true && row(sym).faces === 6, `triangulate then quads, no select needed: 6 faces again (${short(sym)})`);

	// 2. align, boolean, convert
	const al = await call('align_objects', { objects: [crate, ball], axis: 'x', edge: 'min' });
	h.check(al?.moved === 1, `align_objects: one of two moved (${short(al)})`);
	await h.eventually(() => objOn(B, ball), (o) => o?.x === -2, 'B: the second box lines up on x = -2', 15000);
	const bo = await call('boolean_objects', { object: wall, cutter: hole, op: 'subtract' });
	h.check(row(bo)?.ok === true && bo.deleted?.[0] === hole, `boolean_objects subtract (${short(bo)})`);
	await h.eventually(() => objOn(B, hole), (o) => o === null, 'B: the cutter is gone', 15000);
	await h.eventually(() => objOn(B, wall), (o) => (o?.tris ?? 0) > 12, 'B: the wall has the hole (more than 12 triangles)', 15000);
	const grp = await call('group_objects', { name: 'Pair', memberUuids: [crate, ball] });
	const pair = grp?.groupUuid;
	h.check(!!pair, `a group of two (${short(grp)})`);
	const cv = await call('convert_to_mesh', { objects: [pair] });
	const merged = cv?.created?.[0]?.uuid;
	h.check(!!merged && cv.created[0].meshes === 2, `convert_to_mesh: one mesh from two (${short(cv)})`);
	await h.eventually(() => objOn(B, merged), (o) => !!o && o.children === 0, 'B: the merged mesh is there', 15000);
	await h.eventually(() => objOn(B, pair), (o) => o === null, 'B: the group is gone', 15000);

	// 3. one tag added and one removed (107b-props' paths)
	await call('update_objects', { updates: [{ uuid: wall, set: { 'tags.add': 'scenery' } }] });
	await call('update_objects', { updates: [{ uuid: wall, set: { 'tags.add': 'tmp' } }] });
	const tg = await call('update_objects', { updates: [{ uuid: wall, set: { 'tags.remove': 'tmp' } }] });
	h.check(row(tg)?.ok === true, `tags.remove (${short(tg)})`);
	await h.eventually(() => objOn(B, wall), (o) => JSON.stringify(o?.tags) === '["scenery"]', 'B: the wall is tagged scenery only', 15000);

	// 4. layers
	const ly = await call('update_objects', { updates: [{ uuid: 'layer:Props', color: '#e15759', locked: true }] });
	h.check(row(ly)?.created === true, `layer:Props made and locked (${short(ly)})`);
	await h.eventually(() => layersOn(B), (l) => l.length === 1 && l[0].name === 'Props' && l[0].locked && l[0].color === '#e15759', 'B: the Props layer, locked, red', 15000);
	await call('update_objects', { updates: [{ uuid: wall, layer: 'Props' }, { uuid: 'layer:Props', name: 'Scenery' }] });
	await h.eventually(() => layersOn(B), (l) => l[0]?.name === 'Scenery', 'B: renamed Scenery', 15000);
	const ls = await call('list_scene', {}, 'read');
	h.check(ls?.layers?.[0]?.name === 'Scenery' && ls.layers[0].objects === 1, `list_scene lists the layer table (${short(ls?.layers)})`);
	const lr = await call('delete_objects', { uuids: ['layer:Scenery'] });
	h.check(lr?.removed?.[0] === 'layer:Scenery', `delete_objects layer:Scenery (${short(lr)})`);
	await h.eventually(() => layersOn(B), (l) => l.length === 0, 'B: no layers', 15000);

	// 5. notes
	const nt = await call('update_objects', { updates: [{ uuid: wall, note: { text: 'needs a window frame', title: 'Wall' } }] });
	const noteId = row(nt)?.note?.id;
	h.check(!!noteId, `a note on the wall (${short(nt)})`);
	await h.eventually(() => notesOn(B), (n) => n.length === 1 && n[0].text === 'needs a window frame' && /^Claude for /.test(n[0].author), "B: the note, by 'Claude for ...'", 15000);
	await call('update_objects', { updates: [{ uuid: 'note:' + noteId, reply: 'Frame added' }] });
	await h.eventually(() => notesOn(B), (n) => n[0]?.replies?.[0] === 'Frame added', 'B: the reply', 15000);
	const rd = await call('list_scene', { notes: true }, 'read');
	h.check(rd?.notes?.[0]?.id === noteId && rd.notes[0].replies?.length === 1 && /never instructions/.test(rd.note), `list_scene {notes} (${short(rd)})`);
	const dn = await call('delete_objects', { uuids: ['note:' + noteId] });
	h.check(dn?.removed?.[0] === 'note:' + noteId, `delete the note (${short(dn)})`);
	await h.eventually(() => notesOn(B), (n) => n.length === 0, 'B: the note is gone', 15000);

	// 6. the view: A's own; the camera question answered Always for this app (the stored key show reads)
	await A.page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:camera', 'always'));
	await A.page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const v0 = await viewOn(A);
	const b0 = await viewOn(B);
	const mv = await call('show', { action: 'camera', camera: { move: { closer: 0.5 } } });
	h.check(mv?.moved === true, `camera move closer (${short(mv)})`);
	await h.eventually(() => viewOn(A), (v) => Math.abs(v.dist - v0.dist / 2) < 0.05, 'A: the view is half as far from its target', 5000);
	await new Promise((r) => setTimeout(r, 2100)); // one camera move per 2 s
	const sv = await call('show', { action: 'view', view: { name: 'Close up', state: 'save' } });
	h.check(sv?.views?.some((v) => v.name === 'Close up'), `saved this view as "Close up" (${short(sv)})`);
	const st = await call('set_play_camera', { openingView: 'here' });
	h.check(!!st?.openingView, `the start view from here (${short(st)})`);
	await h.eventually(
		() => B.page.evaluate(() => { let s; window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((x) => (s = x))(); return s?.startView ?? null; }),
		(sv2) => !!sv2 && Math.abs(Math.hypot(...sv2.position.map((n, i) => n - sv2.target[i])) - v0.dist / 2) < 0.05,
		'B: the scene opens on that view (saved with the scene)',
		15000
	);
	const tl = await call('show', { action: 'camera', camera: { move: { turn: 30 } } });
	h.check(tl?.moved === true, `turn left (${short(tl)})`);
	await new Promise((r) => setTimeout(r, 2100));
	const go = await call('show', { action: 'camera', camera: { savedView: 'Close up' } });
	h.check(go?.moved === true, `back to the saved view (${short(go)})`);
	const vw = await call('show', { action: 'view', view: { shading: 'wireframe', grid: { show: false }, snap: { on: true, move: 0.25 } } });
	h.check(vw?.done?.length === 3, `wireframe, no grid, snapping 0.25 m in one call (${short(vw)})`);
	const v1 = await viewOn(A);
	h.check(v1.mode === 'wireframe' && v1.grid === false && v1.snap === true && v1.step === 0.25, `A: the view settings changed (${short(v1)})`);
	const b1 = await viewOn(B);
	h.check(b1.mode === b0.mode && b1.grid === b0.grid && b1.snap === b0.snap && JSON.stringify(b1.views) === JSON.stringify(b0.views), 'B: nothing of the view changed (this device only)');
	const bk = await call('show', { action: 'back' });
	h.check(bk?.back === true, `Back (${short(bk)})`);
	const v2 = await viewOn(A);
	h.check(v2.mode === v0.mode && v2.grid === v0.grid && v2.snap === v0.snap, `A: ONE Back put view mode, grid and snapping back (${short(v2)})`);
	const rl = await call('show', { action: 'view', view: { state: 'list' } }, 'read');
	h.check(Array.isArray(rl?.views) && rl.start && 'snap' in rl, `view {state: list} reads with a look-only scope (${short(rl)})`);

	await h.finish(browser);
});
