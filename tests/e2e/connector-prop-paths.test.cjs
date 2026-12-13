// Roadmap 107 part 2 I1 (lane 107b-props) — PROPERTY PATHS ON OBJECTS through a real connector tab (fake relay),
// with a second tab connected as a peer. TABLE-DRIVEN: one row per Inspector area field, and for every row
//   read (list_scene {describe}, A) → write (update_objects {set}, A) → the answer's `set` says the new value →
//   B's own describe reads the same value (it travelled as the hand edit's message) → history (one step) →
//   A and B both read the old value again.
// Areas: object, light, physics, decal, tags, layer, script. Then the refusals: out of range (never clamped), a
// read-only path, an unknown path, an area the object lacks, a path outside the fixed table, binding a Script node
// to a file (the person's own action), a reserved target this build does not have, and an object B is holding.
// Last: a move and a set in ONE call are ONE undo step.
// Run: APP_URL='https://localhost:7290/' npm run e2e -- connector-prop-paths
// (a worktree served from localhost also needs PEER_CONFIG pointing at a signalling server, see helpers.cjs; on the Mac
// lane slot two headless pages need Chromium's --disable-features=WebRtcHideLocalIpsWithMdns, which 107b-int-1's
// E2E_CHROMIUM_EXTRA_ARGS hook in helpers.cjs passes)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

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
		const id = 'p' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	const short = (x) => JSON.stringify(x).slice(0, 300);
	/** one path's value as a tab's OWN describe reads it (B reads its replicated copy) */
	const readOn = (peer, uuid, path) =>
		peer.page.evaluate(
			async ({ uuid, path }) => {
				const r = await window.__tp.test.v1.aiTools.executeAiTool('list_scene', { describe: uuid, paths: [path] });
				for (const a of r?.areas ?? []) for (const f of a.fields) if (f.path === path) return { v: f.value ?? null };
				return { missing: r?.error ?? 'no such path' };
			},
			{ uuid, path }
		);
	const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

	// ---- the objects -----------------------------------------------------------------------------------------
	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] },
			{ kind: 'light', light: 'spot', name: 'Spot', position: [2, 3, 0], castShadow: true }
		]
	});
	const box = made?.created?.[0]?.uuid;
	const spot = made?.created?.[1]?.uuid;
	h.check(!!box && !!spot, `a box and a spot light (${short(made)})`);
	const decalMade = await call('create_objects', { objects: [{ kind: 'decal', on: box, normal: [0, 1, 0], size: 0.5 }] });
	const decal = decalMade?.created?.[0]?.uuid;
	h.check(!!decal, `a decal on the box (${short(decalMade)})`);
	const flow = await call('create_flow_nodes', { graph: box, nodes: [{ type: 'script', data: { code: 'return 1;\n// two lines' } }] });
	const scriptId = flow?.created?.[0]?.id ?? flow?.nodes?.[0]?.id ?? flow?.ids?.[0];
	h.check(!!scriptId, `a Script node in the box's flow (${short(flow)})`);
	await h.eventually(() => readOn(B, decal, 'decal.opacity'), (r) => r.v === 1, 'B has the decal', 20000);
	// 107b-int-1: nothing below asserts on a frame (reads are describe answers, writes replicate as messages), and on a
	// Deck slot two pages drawing software GL starved every evaluate to 5-8 s (1610 s for the suite, 470 s on the Mac):
	// stop the drawing through the app's own overload-guard pause (sessions, sockets and stores keep running)
	for (const p of [A, B]) await p.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

	// ---- describe ------------------------------------------------------------------------------------------
	const d = await call('list_scene', { describe: box }, 'read');
	const areas = (d?.areas ?? []).map((a) => a.area);
	h.check(['object', 'physics', 'tags', 'layer', 'script'].every((a) => areas.includes(a)) && !areas.includes('light') && !areas.includes('decal'), `the box's areas: object, physics, tags, layer, script (${areas})`);
	const rows = (d?.areas ?? []).flatMap((a) => a.fields);
	const lockRx = rows.find((f) => f.path === 'physics.lock.rx');
	h.check(lockRx?.type === 'bool' && lockRx.value === false && typeof lockRx.label === 'string', `a field has path, label, type, value (${short(lockRx)})`);
	const mass = rows.find((f) => f.path === 'physics.mass');
	h.check(mass?.min === 0.1 && mass.max === 100 && mass.unit === 'kg', `a number has its range and unit (${short(mass)})`);
	const coll = rows.find((f) => f.path === 'physics.collider');
	h.check(Array.isArray(coll?.options) && coll.options.includes('cone'), `an enum lists its choices (${short(coll)})`);
	h.check(/set_geometry/.test(d?.elsewhere?.geometry ?? '') && /material/.test(d?.elsewhere?.material ?? ''), `the rows other tools own are named (${short(d?.elsewhere)})`);
	const ds = await call('list_scene', { describe: spot, paths: ['light'] }, 'read');
	const lightRows = ds?.areas?.[0]?.fields ?? [];
	h.check(ds?.areas?.length === 1 && lightRows.some((f) => f.path === 'light.angle' && f.unit === 'deg') && lightRows.some((f) => f.path === 'light.shadow.bias'), `paths narrows to the light area; the cone is in degrees (${short(lightRows.map((f) => f.path))})`);
	const byName = await call('list_scene', { describe: 'Crate', paths: ['object.name'] }, 'read');
	h.check(byName?.target === box, `describe takes an exact name too (${short(byName)})`);
	const sRows = (d?.areas ?? []).find((a) => a.area === 'script')?.fields ?? [];
	h.check(sRows.some((f) => f.path === 'script.' + scriptId + '.lines' && f.value === 2) && sRows.some((f) => f.path === 'script.' + scriptId + '.file' && f.value === null), `the Script node: its lines, no file (${short(sRows)})`);

	// ---- the table ------------------------------------------------------------------------------------------
	/** [target, path, value, what the answer / both tabs must read after (default: value)] */
	const TABLE = [
		[box, 'object.name', 'Big crate'],
		[box, 'object.visible', false],
		[box, 'object.castShadow', false],
		[box, 'object.receiveShadow', false],
		[box, 'object.renderOrder', 3],
		[box, 'object.frustumCulled', false],
		[box, 'object.clickThrough', true],
		[spot, 'light.color', '#ff0000'],
		[spot, 'light.intensity', 7.5],
		[spot, 'light.angle', 30],
		[spot, 'light.penumbra', 0.5],
		[spot, 'light.distance', 25],
		[spot, 'light.castShadow', false],
		[spot, 'light.shadow.mapSize', 2048],
		[spot, 'light.shadow.bias', 0.002],
		[spot, 'light.shadow.softness', 4],
		[box, 'physics.mode', 'dynamic'],
		[box, 'physics.mass', 12],
		[box, 'physics.restitution', 0.8],
		[box, 'physics.friction', 1.5],
		[box, 'physics.collider', 'sphere'],
		[box, 'physics.sensor', true],
		[box, 'physics.group', 'b'],
		[box, 'physics.collidesWith', ['default', 'b']],
		[box, 'physics.lock.rx', true],
		[box, 'physics.lock.py', true],
		[box, 'physics.ccd', 'on'],
		[box, 'physics.gravityScale', -0.5],
		[box, 'physics.linearDamping', 2],
		[decal, 'decal.opacity', 0.4],
		[decal, 'decal.roughness', 0.2],
		[decal, 'decal.angle', 40],
		[decal, 'decal.tint', '#00ff00'],
		[decal, 'decal.width', 1.2],
		[decal, 'decal.depth', 0.6],
		[box, 'tags', ['coin', 'pickup']],
		[box, 'tags.add', 'gem', ['gem']],
		[box, 'layer', 'Props']
	];
	for (const [uuid, path, value, after] of TABLE) {
		const readPath = path === 'tags.add' ? 'tags' : path;
		const want = after ?? value;
		const before = await readOn(A, uuid, readPath);
		h.check(!same(before.v, want), `${path}: the value starts elsewhere (${JSON.stringify(before.v)}), so the write is a real step`);
		const res = await call('update_objects', { updates: [{ uuid, set: { [path]: value } }] });
		const row = res?.updated?.[0];
		h.check(row?.ok === true && (path === 'tags.add' ? row.set?.[path] === 'done' : same(row.set?.[path], want)), `${path} = ${JSON.stringify(value)}: the answer says so (${short(row)})`);
		await h.eventually(() => readOn(A, uuid, readPath), (r) => same(r.v, want), `${path}: A holds it`, 5000);
		await h.eventually(() => readOn(B, uuid, readPath), (r) => same(r.v, want), `${path}: B (the peer) sees it`, 15000);
		const undo = await call('history', { action: 'undo' });
		h.check(undo?.undone?.[0]?.tool === 'update_objects', `${path}: history takes back that one call (${short(undo)})`);
		await h.eventually(() => readOn(A, uuid, readPath), (r) => same(r.v, before.v), `${path}: A is back to ${JSON.stringify(before.v)}`, 5000);
		await h.eventually(() => readOn(B, uuid, readPath), (r) => same(r.v, before.v), `${path}: B is back too`, 15000);
	}

	// tags.remove (on a list made first, then the one word taken off)
	await call('update_objects', { updates: [{ uuid: box, set: { tags: ['coin', 'gem'] } }] });
	const rm = (await call('update_objects', { updates: [{ uuid: box, set: { 'tags.remove': 'COIN' } }] }))?.updated?.[0];
	await h.eventually(() => readOn(B, box, 'tags'), (r) => same(r.v, ['gem']), `tags.remove takes one word off, any case, and B sees it (${short(rm)})`, 15000);

	// a nested set is its dotted paths; several areas in one call
	const nested = (await call('update_objects', { updates: [{ uuid: spot, set: { light: { intensity: 3, shadow: { softness: 2 } }, object: { name: 'Key light' } } }] }))?.updated?.[0];
	h.check(nested?.ok && nested.set?.['light.intensity'] === 3 && nested.set['light.shadow.softness'] === 2 && nested.set['object.name'] === 'Key light', `a nested set writes its paths (${short(nested)})`);

	// ---- refusals --------------------------------------------------------------------------------------------
	const lightBefore = await readOn(A, spot, 'light.angle');
	const bad = (await call('update_objects', {
		updates: [
			{
				uuid: spot,
				set: {
					'light.angle': 120,
					'light.kind': 'x',
					'object.type': 'Mesh',
					'light.wattage': 60,
					'decal.opacity': 0.5,
					'settings.theme': 'dark',
					'object.userData.pick': 'through',
					'light.penumbra': 0.25
				}
			}
		]
	}))?.updated?.[0];
	const errs = (bad?.errors ?? []).join(' | ');
	h.check(/light\.angle: 1\.2 to 90 deg/.test(errs), `out of range is refused with the range (${errs})`);
	h.check(/object\.type: read-only/.test(errs), 'a read-only field is refused');
	h.check(/light\.wattage: no such field; light takes .*light\.angle/.test(errs) && /light\.kind: no such field/.test(errs), 'an unknown field names what the area takes');
	h.check(/decal\.opacity: only a placed decal has these/.test(errs), 'an area the object lacks says why');
	h.check(/settings\.theme: no area "settings"/.test(errs) && /object\.userData\.pick: no such field/.test(errs), 'nothing outside the fixed table is reachable');
	h.check(bad?.set?.['light.penumbra'] === 0.25 && !('light.angle' in (bad?.set ?? {})), `the good path still applied, the bad one did not (${short(bad?.set)})`);
	h.check(same(await readOn(A, spot, 'light.angle'), lightBefore), 'the refused angle is unchanged (never clamped to 90)');
	const bind = (await call('update_objects', { updates: [{ uuid: box, set: { ['script.' + scriptId + '.file']: 'door.js' } }] }))?.updated?.[0];
	h.check(/shares that file with everyone/.test((bind?.errors ?? []).join(' ')), `binding a Script node to a Library file stays the person's action (${short(bind)})`);
	const reserved = (await call('update_objects', { updates: [{ uuid: 'scene', set: { 'physics.gravity': -5 } }] }))?.updated?.[0];
	h.check(reserved && reserved.ok === false && (reserved.errors ?? []).length === 1, `a reserved target says what it lacks (${short(reserved)})`);
	const viewerRead = await call('list_scene', { describe: box }, 'read');
	h.check(Array.isArray(viewerRead?.areas), 'describe answers under a read-only grant');

	// a held object: B selects the box (a lock), A's set is skipped and names who holds it
	await B.page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet([u], false), box);
	await h.eventually(
		async () => (await call('update_objects', { updates: [{ uuid: box, set: { 'object.renderOrder': 9 } }] }))?.updated?.[0],
		(r) => !!r?.skipped,
		'a set on an object B holds is skipped',
		15000
	);
	h.check((await readOn(B, box, 'object.renderOrder')).v === 0, 'and nothing changed on it');
	await B.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await A.page.waitForTimeout(1500);

	// ---- a move and a set in ONE call = ONE undo step ----------------------------------------------------------
	const pos0 = await A.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', u).position.toArray(); }, box);
	const both = (await call('update_objects', { updates: [{ uuid: box, position: [3, 0.5, 3], set: { 'physics.lock.rz': true, 'object.renderOrder': 5 } }] }))?.updated?.[0];
	h.check(both?.ok && both.set?.['physics.lock.rz'] === true, `a move with a set (${short(both)})`);
	await call('history', { action: 'undo' });
	const pos1 = await A.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', u).position.toArray(); }, box);
	h.check(same(pos0.map((n) => +n.toFixed(3)), pos1.map((n) => +n.toFixed(3))) && (await readOn(A, box, 'physics.lock.rz')).v === false && (await readOn(A, box, 'object.renderOrder')).v === 0, `one undo takes back the move and both paths (${pos0} -> ${pos1})`);

	await h.finish(browser);
});
