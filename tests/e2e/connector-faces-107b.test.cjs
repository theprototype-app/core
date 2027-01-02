// Roadmap 107 part 2 M1 (lane 107b-faces) — MATERIALS AND FACES through a real connector tab (fake relay), with a
// second tab connected as a peer. Nothing here asserts on a frame, so both pages stop drawing once B has the scene
// (the 206b94a5 pattern: the app's own overload-guard pause; sessions, sockets and stores keep running).
//   1. faces of a slot: a new slot from the top faces, then the bottom faces INTO that slot (no third slot); B has the
//      same groups; get_material lists each slot's faces and edit_mesh's preview filters by slot; one undo step.
//   2. copy a whole material (set_material {from}): every slot, B draws the copy, the source is untouched, undo.
//   3. tile size in metres (set_uv {tileSize}): a 4 m x 2 m front with 0.5 m tiles = tiling 8 x 4; B's texture repeat.
//   4. (OLD_APP_URL set: an older release tree, e.g. v1.84.0) a peer on that release draws a copied material, a
//      metre-sized tiling and faces moved into a slot: every write is a message it already applies.
//   5. a scene SAVED BY 1.84 looks the same after loading here: the committed fixture fixtures/faces-184.tpscene
//      (slots, a textured slot tiled 3 x 3, faces per slot) loads with the numbers recorded beside it. With
//      OLD_APP_URL and FACES_RECORD=1 the old tree builds and saves it again and the files are rewritten.
// Run: APP_URL='https://localhost:7360/' npm run e2e -- connector-faces-107b
// (on the Mac two headless pages need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns)
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OLD_URL = process.env.OLD_APP_URL;
const FIXTURE = path.join(__dirname, 'fixtures', 'faces-184.tpscene');
const EXPECTED = path.join(__dirname, 'fixtures', 'faces-184.expected.json');

/** an object's material slots as a page holds them: colour, texture repeat, triangles per slot */
const matsOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		const list = Array.isArray(o.material) ? o.material : [o.material];
		const tris = list.map(() => 0);
		const groups = o.geometry?.groups ?? [];
		if (list.length > 1) for (const gr of groups) tris[gr.materialIndex || 0] = (tris[gr.materialIndex || 0] ?? 0) + gr.count / 3;
		return {
			n: list.length,
			colors: list.map((m) => '#' + (m.color?.getHexString?.() ?? '')),
			repeat: list.map((m) => (m.map ? [Math.round(m.map.repeat.x * 1000) / 1000, Math.round(m.map.repeat.y * 1000) / 1000] : null)),
			mapped: list.map((m) => !!m.map?.image),
			tris
		};
	}, uuid);
/** a page's own get_material answer, cut to what a person sees */
const lookOn = (peer, uuid) =>
	peer.page.evaluate(async (uuid) => {
		const r = await window.__tp.test.v1.aiTools.executeAiTool('get_material', { object: uuid });
		return (r?.slots ?? []).map((s) => ({ color: s.color, roughness: s.roughness, metalness: s.metalness, tiling: s.maps?.albedo?.tiling ?? null, triangles: s.triangles ?? null }));
	}, uuid);
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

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
	// 4. the older peer joins now, before anything is made, so every write below reaches it as it reaches B
	const O = OLD_URL ? await h.setupPage(browser, 'O', { url: OLD_URL }) : null;
	if (O) await h.connect(O, A); // no O: section 4 says SECTION NOT RUN (compat) below

	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit') => {
		const id = 'f' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	// the tab answers the fine names (the connector's Worker turns set_look {action, <action>: {...}} into these)
	const FINE = { material: 'set_material', get_material: 'get_material', list_materials: 'list_materials', uv: 'set_uv', unwrap: 'uv_unwrap' };
	const look = (action, body) => call(FINE[action], body, action === 'get_material' || action === 'list_materials' ? 'read' : 'edit');
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const row = (r) => r?.updated?.[0] ?? r;

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Chair', position: [-2, 0.5, 0], color: '#884422' },
			{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0], color: '#808080' },
			{ kind: 'primitive', primitive: 'Box', name: 'Wall', position: [3, 1, 0], params: [4, 2, 2] }
		]
	});
	const [chair, crate, wall] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!chair && !!crate && !!wall, `three boxes (${short(made)})`);
	await h.eventually(() => matsOn(B, wall), (m) => m?.n === 1, 'B has the boxes', 20000);
	for (const p of [A, B, ...(O ? [O] : [])]) await pause(p);

	// ---- 1. faces of a slot ------------------------------------------------------------------------------------
	console.log('\n=== 1. faces of a slot ===');
	const seat = row(await look('material', { objects: [chair], faces: { normal: 'top' }, color: '#2244aa', slotName: 'Seat' }));
	h.check(seat?.ok && seat.slot === 1, `the top faces get their own slot 1 (${short(seat)})`);
	await h.eventually(() => matsOn(B, chair), (m) => m?.n === 2 && m.tris[1] === 2 && m.colors[1] === '#2244aa', '1. B has the new slot on the top', 10000);
	const moved = row(await look('material', { objects: [chair], faces: { normal: 'bottom' }, slot: 'Seat' }));
	h.check(moved?.ok && moved.moved?.triangles === 2 && /now drawn with slot 1/.test(moved.note ?? ''), `the bottom faces move INTO the Seat slot (${short(moved)})`);
	h.check((await matsOn(A, chair))?.n === 2, 'no third slot was made');
	await h.eventually(() => matsOn(B, chair), (m) => m?.n === 2 && m.tris[1] === 4 && m.tris[0] === 8, '1. B draws top and bottom with the Seat slot', 10000);
	const read = await look('get_material', { object: chair });
	const slotFaces = (read?.slots ?? []).map((s) => s.faces?.length);
	h.check(slotFaces[0] === 4 && slotFaces[1] === 2, `get_material lists each slot's faces (${short(slotFaces)})`);
	const prev = await call('edit_mesh', { object: chair, select: { slot: 'Seat' }, ops: [] });
	const picked = prev?.selected?.faces?.items ?? [];
	h.check(picked.length === 2 && picked.every((f) => f.slot === 1) && JSON.stringify(picked.map((f) => f.index).sort()) === JSON.stringify([...(read?.slots?.[1]?.faces ?? [])].sort()), `edit_mesh's preview filters by slot, the same faces (${short(picked)})`);
	const word = row(await look('material', { objects: [crate], faces: { normal: 'sideways' } }));
	h.check(/top \/ up \(\+y\).*front \(\+z\).*right \(\+x/.test(JSON.stringify(word)), `an unknown direction word lists the words and their axes (${short(word)})`);
	await call('history', { action: 'undo' });
	await h.eventually(() => matsOn(B, chair), (m) => m?.tris[1] === 2, '1. history takes back the move only, on B too', 10000);
	await look('material', { objects: [chair], faces: { normal: 'bottom' }, slot: 1 });
	await h.eventually(() => matsOn(B, chair), (m) => m?.tris[1] === 4, '1. moved again', 10000);

	// ---- 2. copy a whole material ------------------------------------------------------------------------------
	console.log('\n=== 2. copy a whole material ===');
	await look('material', { objects: [chair], slot: 0, roughness: 0.25, metalness: 0.6 });
	const copy = row(await look('material', { objects: [crate], from: chair }));
	h.check(copy?.ok && copy.copied?.from === chair && copy.copied.slots.length === 2 && /came with it/.test(copy.note ?? ''), `the crate wears the chair's look, slot by slot (${short(copy)})`);
	const chairLook = await lookOn(A, chair);
	await h.eventually(() => lookOn(B, crate), (l) => l.length === 2 && l[0].color === chairLook[0].color && l[1].color === chairLook[1].color && l[0].roughness === chairLook[0].roughness && l[0].metalness === chairLook[0].metalness, '2. B draws the copy', 10000);
	h.check(JSON.stringify(await lookOn(B, chair)) === JSON.stringify(chairLook), 'the source is untouched on B');
	const onto = row(await look('material', { objects: [crate], faces: { normal: 'front' }, slot: 1 }));
	h.check(onto?.ok && onto.moved?.triangles === 2, `faces onto a copied slot (${short(onto)})`);
	await call('history', { action: 'undo' });
	await call('history', { action: 'undo' });
	await h.eventually(() => matsOn(B, crate), (m) => m?.n === 1 && m.colors[0] === '#808080', '2. two undo steps: the crate is back to its own grey on B', 10000);
	const refused = await look('material', { objects: [crate], from: chair, color: 'red' });
	h.check(/whole look/.test(JSON.stringify(refused)), `from takes nothing else (${short(refused)})`);

	// ---- 3. tile size in metres --------------------------------------------------------------------------------
	console.log('\n=== 3. tile size in metres ===');
	const tex = row(await look('material', { objects: [wall], pattern: { name: 'checker', size: 64 } }));
	h.check(tex?.ok, `the wall gets a texture (${short(tex)})`);
	await h.eventually(() => matsOn(B, wall), (m) => m?.mapped?.[0] === true, '3. B has the wall texture', 20000);
	const front = row(await look('uv', { objects: [wall], faces: { normal: 'front' }, tileSize: 0.5 }));
	h.check(JSON.stringify(front?.tiling) === '[8,4]', `0.5 m tiles on a 4 x 2 m front = tiling 8 x 4 (${short(front)})`);
	const metres = row(await look('uv', { objects: [wall], tileSize: 1 }));
	const t = metres?.tiling;
	h.check(Array.isArray(t) && metres?.tileSize?.[0] === 1 && Math.abs(metres.slots?.[0]?.tileMetres?.[0] - 1) < 0.05, `the slot: tiling worked out, tileMetres reads 1 m back (${short(metres)})`);
	await h.eventually(() => matsOn(B, wall), (m) => JSON.stringify(m?.repeat?.[0]) === JSON.stringify(t), '3. B has the same repeat', 10000);
	const listed = await look('list_materials', { objects: [wall] });
	h.check(JSON.stringify(listed?.objects?.[0]?.slots?.[0]?.tiling) === JSON.stringify(t), `list_materials gives the tiling (${short(listed?.objects?.[0]?.slots)})`);

	// ---- 4. an older peer ----------------------------------------------------------------------------------------
	if (!O) h.sectionNotRun('4 an older peer', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	else {
		console.log('\n=== 4. a peer on an older release ===');
		await h.eventually(() => matsOn(O, chair), (m) => m?.n === 2 && m.tris[1] === 4, '4. the old peer drew sections 1-2: the chair with its Seat slot top and bottom', 20000);
		await h.eventually(() => matsOn(O, wall), (m) => JSON.stringify(m?.repeat?.[0]) === JSON.stringify(t), '4. ... and section 3\'s metre-sized tiling', 20000);
		const again = row(await look('material', { objects: [crate], from: chair }));
		h.check(again?.ok, `copy again with the old peer in the session (${short(again)})`);
		await h.eventually(() => matsOn(O, crate), (m) => m?.n === 2 && m.colors[0] === '#884422' && m.colors[1] === '#2244aa', '4. the old peer draws the copied material (both slots)', 10000);
		await look('material', { objects: [crate], faces: { normal: 'back' }, slot: 1 });
		await h.eventually(() => matsOn(O, crate), (m) => m?.tris[1] === 2, '4. ... and faces moved into a slot that exists', 10000);
		await look('material', { objects: [crate], faces: { slot: 1 }, slot: 0 });
		await h.eventually(() => matsOn(O, crate), (m) => m?.tris[1] === 0 || (m?.n === 2 && m.tris[0] === 12), '4. ... and every face back on slot 0 (the fixed all-slot-0 move)', 10000);
		const tiled = row(await look('uv', { objects: [wall], tileSize: 0.25 }));
		await h.eventually(() => matsOn(O, wall), (m) => JSON.stringify(m?.repeat?.[0]) === JSON.stringify(tiled?.tiling), '4. ... and a metre-sized tiling', 10000);
		await O.page.context().close();
	}

	// ---- 5. a scene saved by 1.84 ----------------------------------------------------------------------------
	console.log('\n=== 5. a scene saved by 1.84 loads the same ===');
	if (OLD_URL && process.env.FACES_RECORD === '1') {
		const S = await h.setupPage(browser, 'S', { url: OLD_URL });
		const out = await S.page.evaluate(async () => {
			const t = window.__tp.test.v1;
			const run = (name, args) => t.aiTools.executeAiTool(name, args);
			const made = await run('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Saved', position: [0, 0.5, 0], color: '#556677' }] });
			const uuid = made.created[0].uuid;
			await run('set_material', { objects: [uuid], pattern: { name: 'checker', size: 64 } });
			await run('set_uv', { objects: [uuid], tiling: 3 });
			await run('set_material', { objects: [uuid], faces: { normal: 'up' }, color: '#aa3322', roughness: 0.2 });
			await new Promise((r) => setTimeout(r, 500));
			const s = t.sessions;
			const bytes = await s.exportSessionZip(s.buildSessionPayload('faces-184'), { assets: true, packs: false, flow: true });
			const buf = new Uint8Array(bytes instanceof Blob ? await bytes.arrayBuffer() : bytes);
			let bin = '';
			for (const b of buf) bin += String.fromCharCode(b);
			const r = await run('get_material', { object: uuid });
			return { b64: btoa(bin), uuid, slots: r.slots.map((x) => ({ color: x.color, roughness: x.roughness, metalness: x.metalness, tiling: x.maps?.albedo?.tiling ?? null, triangles: x.triangles ?? null })) };
		});
		fs.writeFileSync(FIXTURE, Buffer.from(out.b64, 'base64'));
		fs.writeFileSync(EXPECTED, JSON.stringify({ $comment: 'get_material on v1.84.0 right before it saved fixtures/faces-184.tpscene (107b-faces, FACES_RECORD=1)', uuid: out.uuid, slots: out.slots }, null, '\t') + '\n');
		console.log('recorded ' + FIXTURE + ' (' + fs.statSync(FIXTURE).size + ' bytes)');
		await S.page.context().close();
	}
	const expected = JSON.parse(fs.readFileSync(EXPECTED, 'utf8'));
	const N = await h.setupPage(browser, 'N');
	const b64 = fs.readFileSync(FIXTURE).toString('base64');
	await N.page.evaluate(async (b64) => {
		const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
		const s = window.__tp.test.v1.sessions;
		await s.applySession(await s.readSessionZip(bytes.buffer), { backup: false, quiet: true });
	}, b64);
	await h.eventually(() => lookOn(N, expected.uuid), (l) => l.length === expected.slots.length && l.every((x, i) => x.tiling !== null || expected.slots[i].tiling === null), '5. the saved object is here with its textures', 20000);
	const loaded = await lookOn(N, expected.uuid);
	h.check(JSON.stringify(loaded) === JSON.stringify(expected.slots), `5. every slot reads as 1.84 saved it: colour, numbers, tiling, triangles (${short(loaded)} vs ${short(expected.slots)})`);
	const m = await matsOn(N, expected.uuid);
	h.check(m?.mapped?.every((x, i) => x === (expected.slots[i].tiling !== null)), `5. the textures drew from the file (${short(m)})`);

	await h.finish(browser);
});
