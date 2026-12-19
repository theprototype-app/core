// gaps-kits (template-scene gaps G4) in the app, two peers:
//   1  Add menu search (Shift+A) "beaker" + Enter makes a LabGlass mesh; each Props /create (the rows the Add menu
//      lists) makes its kit mesh: Room, Mannequin, LabGlass, Cyclorama, NeonTube; all arrive on peer B
//   2  the neon tube has a child glow light (userData.neonLight) in the tube's colour, the SAME uuid on B;
//      set_geometry {colour: 'cyan'} re-tints the tube and its light on both peers
//   3  agent tools: search_assets {query: 'beaker'} lists kit:Beaker first; place_asset {asset: 'kit:Room'} makes a
//      Room mesh that reaches B
//   4  create_text {neon: 'cyan'}: solid text + a child point light #22e5ff, both on B
//   5  set_material pattern 'cobbles' (bundled CC0 atlas, no network beyond the app): an albedo map, colour white
//   6  create_particles rain: stretched drops; overrides {density: 20, area: [10, 10]} -> 2000 drops
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/prop-kits.test.cjs (APP_URL set to the dev server)
const h = require('./helpers.cjs');

const tool = (peer, name, args) => peer.page.evaluate(({ name, args }) => window.__tp.test.v1.aiTools.executeAiTool(name, args), { name, args });
const short = (v, n = 220) => JSON.stringify(v ?? null).slice(0, n);

/** a summary of one object on a peer @param {any} peer @param {string} uuid */
const rec = (peer, uuid) =>
	peer.page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const m = Array.isArray(o.material) ? o.material[0] : o.material;
		const light = o.children.find((c) => c.isLight);
		return {
			name: o.name,
			gtype: o.userData?.geometryParams?.gtype ?? null,
			params: o.userData?.geometryParams?.params ?? null,
			verts: o.geometry?.attributes?.position?.count ?? 0,
			color: m?.color ? '#' + m.color.getHexString() : null,
			emissive: m?.emissive ? '#' + m.emissive.getHexString() : null,
			map: !!m?.map,
			light: light ? { uuid: light.uuid, color: '#' + light.color.getHexString(), neon: !!light.userData?.neonLight } : null,
			particles: o.userData?.particles ? { render: o.userData.particles.render, count: o.userData.particles.count, preset: o.userData.particles.preset } : null,
			text: o.userData?.textPath ? { mode: o.userData.textPath.mode, color: o.userData.textPath.color } : null
		};
	}, uuid);

/** uuids of objects of a geometry type @param {any} peer @param {string} gtype */
const ofType = (peer, gtype) =>
	peer.page.evaluate((t) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const out = [];
		g?.traverse((o) => {
			if (o.userData?.geometryParams?.gtype === t) out.push(o.uuid);
		});
		return out;
	}, gtype);

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: prop-kits passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'peer');
	await h.connect(B, A);

	console.log('\n=== 1. Add menu: the Props kits ===');
	await A.page.evaluate(() => window.__tp.test.v1.enableShiftAdd.set(true));
	await A.page.mouse.click(700, 400);
	await A.page.keyboard.press('Shift+KeyA');
	const addBox = A.page.locator('#add-search-input');
	await addBox.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
	h.check(await addBox.isVisible(), '1. the Add search box opens');
	await A.page.keyboard.type('beaker');
	const row = A.page.locator('.add-row').filter({ hasText: 'Beaker' }).first();
	h.check(await row.isVisible().catch(() => false), '1. "Beaker" is listed in the Add menu search');
	h.check(/Props/.test((await row.textContent().catch(() => '')) ?? ''), '1. ... in the Props group');
	await A.page.keyboard.press('Enter');
	await h.eventually(() => ofType(A, 'LabGlass'), (l) => l.length === 1, '1. Add > Beaker made a LabGlass mesh', 15000);

	const ADD = {
		Room: '/create Room 5 4 2.8 1',
		Mannequin: '/create Mannequin 1.75 1',
		Cyclorama: '/create Cyclorama 8 6 4 1.5',
		NeonTube: '/create NeonTube 0 1.5'
	};
	for (const [gtype, cmd] of Object.entries(ADD)) {
		await A.page.evaluate((c) => window.__tp.test.v1.commandsHandler.sceneCommand(c), cmd);
		await h.eventually(() => ofType(A, gtype), (l) => l.length >= 1, '1. ' + cmd + ' made a ' + gtype + ' mesh', 15000);
	}
	const made = {};
	for (const gtype of ['LabGlass', ...Object.keys(ADD)]) made[gtype] = (await ofType(A, gtype))[0];
	for (const [gtype, uuid] of Object.entries(made)) {
		const a = await rec(A, uuid);
		h.check((a?.verts ?? 0) > 24, '1. ' + gtype + ' has its built geometry: ' + short(a?.verts));
		await h.eventually(() => rec(B, uuid), (b) => b?.gtype === gtype && b.verts === a.verts, '1. ' + gtype + ' arrives on B, same geometry', 20000);
	}
	const hat = await rec(A, made.Mannequin);
	h.check(hat?.params?.hat && hat.params.hat !== 'none', '1. "Character with hat" has a hat: ' + short(hat?.params));

	console.log('\n=== 2. neon tube: glow light in step on both peers ===');
	const tubeA = await rec(A, made.NeonTube);
	h.check(tubeA?.light?.neon === true && tubeA.light.color === tubeA.emissive, '2. the tube has a neon light in its own colour: ' + short(tubeA));
	await h.eventually(() => rec(B, made.NeonTube), (b) => b?.light?.uuid === tubeA.light.uuid, '2. B holds the same glow light (same uuid)', 20000);
	const recolour = await tool(A, 'set_geometry', { updates: [{ uuid: made.NeonTube, params: { colour: 'cyan' } }] });
	h.check(!recolour?.error, '2. set_geometry colour cyan: ' + short(recolour));
	for (const [label, peer] of [['A', A], ['B', B]])
		await h.eventually(() => rec(peer, made.NeonTube), (r) => r?.emissive === '#22e5ff' && r.light?.color === '#22e5ff', '2. ' + label + ': tube and light are cyan', 20000);

	console.log('\n=== 3. agent: search_assets + place_asset kits ===');
	const found = await tool(A, 'search_assets', { query: 'beaker' });
	h.check(found?.results?.[0]?.id === 'kit:Beaker', '3. search_assets beaker -> kit:Beaker first: ' + short(found?.results?.slice(0, 2)));
	const placed = await tool(A, 'place_asset', { asset: 'kit:Room', position: [12, 0, 0] });
	const room = placed?.created?.[0]?.uuid;
	h.check(!!room, '3. place_asset kit:Room: ' + short(placed));
	if (room) {
		h.check((await rec(A, room))?.gtype === 'Room', '3. the placed kit is a Room mesh');
		await h.eventually(() => rec(B, room), (b) => b?.gtype === 'Room', '3. the placed Room arrives on B', 20000);
	}
	const bad = await tool(A, 'place_asset', { asset: 'kit:Spaceship' });
	h.check(/no kit/.test(bad?.error ?? ''), '3. an unknown kit is refused with the kit list: ' + short(bad));

	console.log('\n=== 4. neon text ===');
	const sign = await tool(A, 'create_text', { text: 'OPEN', neon: 'cyan', position: [0, 2, -4] });
	const signId = sign?.created?.uuid;
	h.check(!!signId && sign.created.mode === 'solid' && !!sign.light, '4. create_text neon: solid text + a light: ' + short(sign));
	if (signId) {
		const t = await rec(A, signId);
		h.check(t?.light?.uuid === sign.light && t.light.color === '#22e5ff', '4. the light is a child of the text, #22e5ff: ' + short(t?.light));
		await h.eventually(() => rec(B, signId), (b) => b?.text?.mode === 'extruded' && b.light?.color === '#22e5ff', '4. B has the neon text and its light', 20000);
	}

	console.log('\n=== 5. offline photo texture ===');
	const floor = await tool(A, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Street', position: [0, 0, 6], scale: [4, 0.1, 4] }] });
	const floorId = floor?.created?.[0]?.uuid;
	h.check(!!floorId, '5. premise: a floor box: ' + short(floor));
	if (floorId) {
		const mat = await tool(A, 'set_material', { objects: [floorId], pattern: 'cobbles' });
		h.check(!mat?.error, '5. set_material pattern cobbles: ' + short(mat));
		await h.eventually(() => rec(A, floorId), (r) => r?.map === true && r.color === '#ffffff', '5. A: an albedo map, base colour white', 20000);
		await h.eventually(() => rec(B, floorId), (r) => r?.map === true, '5. B: the photo map arrives', 30000);
		const unknown = await tool(A, 'set_material', { objects: [floorId], pattern: 'glitter' });
		h.check(/cobbles, plaster, thatch/.test(short(unknown, 2000)), '5. an unknown pattern lists the photo names: ' + short(unknown));
	}

	console.log('\n=== 6. rain streaks ===');
	const rain = await tool(A, 'create_particles', { preset: 'rain', position: [0, 0, 0] });
	const rainId = rain?.created?.[0]?.uuid;
	h.check(!!rainId, '6. create_particles rain: ' + short(rain));
	if (rainId) {
		await h.eventually(() => rec(A, rainId), (r) => r?.particles?.render === 'stretch', '6. rain draws stretched drops', 15000);
		const dense = await tool(A, 'create_particles', { object: rainId, overrides: { density: 20, area: [10, 10] } });
		h.check(!dense?.error, '6. density override: ' + short(dense));
		await h.eventually(() => rec(A, rainId), (r) => r?.particles?.count === 2000, '6. density 20 over 10 x 10 m = 2000 drops', 15000);
		await h.eventually(() => rec(B, rainId), (r) => r?.particles?.count === 2000 && r.particles.render === 'stretch', '6. B has the same rain', 20000);
		const over = await tool(A, 'create_particles', { object: rainId, overrides: { count: 5000 } });
		h.check(/1-4000/.test(over?.error ?? ''), '6. a count over 4000 is refused: ' + short(over));
	}

	await h.finish(browser);
});
