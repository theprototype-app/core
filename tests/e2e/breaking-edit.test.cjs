// THINGS THAT BREAK, one person making them: every way in ends in the same settings, and Play breaks them.
//   1  Add, Breakable: a vase is a breakable body
//   2  the AI: update_objects sets breakable.*, nonsense is refused, create_flow_nodes makes a Break
//   3  the Inspector: another preset, one undo; off
//   4  a group is one thing that breaks; a part of it is not
//   5  save and open keep the settings
//   6  Play, with nothing that falls in the scene: a key breaks the wall; out of Play it is whole
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const errors = [];
	A.page.on('console', (m) => /WebGLProgram|shader error|\[breakable\]|\[cloth\]/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
	const tp = (fn, arg) => A.page.evaluate(fn, arg);
	await tp(() => {
		const S = window.__tp.test.v1;
		const read = (s) => {
			let v;
			s.subscribe((x) => (v = x))();
			return v;
		};
		window.__be = {
			S,
			read,
			named: (n) => read(S.objectsGroup).children.find((o) => o.name === n),
			lib: async () => (await S.softProps.loadSoft()).loadBreaking(),
			item: async (n) => (await window.__be.lib()).breakDebug(window.__be.named(n)?.uuid)
		};
	});
	const cfg = (n) => tp((k) => window.__be.named(k)?.userData.breakable ?? null, n);
	const item = (n) => tp((k) => window.__be.item(k), n);
	const ai = (name, args) => tp(([n, a]) => window.__be.S.aiTools.executeAiTool(n, a), [name, args]);

	// ---- 1
	await tp(() => window.__be.S.addObjects.spawnAtPoint('/create Breakable vase', { x: 5, y: 1, z: 0 }));
	await h.eventually(() => tp(() => { const o = window.__be.named('Vase'); return o && { b: o.userData.breakable, p: o.userData.physics?.mode }; }), (v) => v?.b?.pattern === 'stone' && v.p === 'dynamic', '1: Add makes a vase that falls and breaks', 20000);

	// ---- 2
	await ai('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [3, 2, 0.3], name: 'Wall', position: [0, 1, 0] }] });
	const wall = await tp(() => window.__be.named('Wall')?.uuid);
	const wrote = await ai('update_objects', { updates: [{ uuid: wall, set: { 'breakable.like': 'brick', 'breakable.pieces': 50, 'breakable.strength': 0.3, 'breakable.inside': '#ff8800' } }] });
	await h.eventually(() => cfg('Wall'), (c) => c?.pattern === 'brick' && c.pieces === 50 && c.strength === 0.3 && c.inside === '#ff8800' && c.hold === 'bottom', '2: the AI sets how it breaks ' + JSON.stringify(wrote).slice(0, 200));
	const bad = await ai('update_objects', { updates: [{ uuid: wall, set: { 'breakable.inside': 'url(x)' } }] });
	h.check(/breakable\.inside/.test(JSON.stringify(bad)) && (await cfg('Wall')).inside === '#ff8800', '2: nonsense is refused ' + JSON.stringify(bad).slice(0, 160));
	const flow = await ai('create_flow_nodes', { graph: 'scene', text: `n1 = keypress {code: "KeyK"}\nn2 = break {how: "place", radius: 0.6, target: "${wall}"}\nn1 -> n2.trigger` });
	const nodes = () => tp(() => window.__be.read(window.__be.S.flowNodes).filter((n) => n.type === 'break').map((n) => ({ how: n.data.how, target: n.data.target })));
	await h.eventually(nodes, (v) => v.length === 1 && v[0].how === 'place' && v[0].target === wall, '2: and makes a Break node ' + JSON.stringify(flow).slice(0, 200));

	// ---- 3
	await tp((u) => (window.__be.S.objectActions.selectObject(u), window.__be.S.inspectorClose.set(false)), wall);
	await A.page.locator('#break-as-glass').waitFor({ state: 'attached', timeout: 20000 });
	const press = (id) => A.page.locator('#' + id).evaluate((el) => el.click());
	const mode = () => tp((k) => window.__be.named(k)?.userData.physics?.mode, 'Wall');
	await tp((u) => window.__be.S.physics.setPhysicsFor(u, { mode: 'dynamic' }), wall);
	await A.page.locator('#break-static').waitFor({ state: 'attached', timeout: 10000 });
	await press('break-static');
	await h.eventually(mode, (m) => m === 'static', '3: a wall that could move is made to stand still', 10000);
	await press('break-as-glass');
	await h.eventually(() => cfg('Wall'), (c) => c?.pattern === 'glass' && c.hold === 'edges', '3: a preset', 10000);
	await tp(() => window.__be.S.history.undo());
	await h.eventually(() => cfg('Wall'), (c) => c?.pattern === 'brick' && c.pieces === 50, '3: one undo takes it back', 10000);
	await press('break-on');
	await h.eventually(() => cfg('Wall'), (c) => c === null, '3: off', 10000);
	await tp(() => window.__be.S.history.undo());
	await h.eventually(() => cfg('Wall'), (c) => c?.pattern === 'brick', '3: and back', 10000);
	await tp(() => (window.__be.S.inspectorClose.set(true), window.__be.S.objectActions.deselectObject()));

	// ---- 4
	await ai('create_objects', { objects: [{ kind: 'group', name: 'Tower', position: [-6, 0, 0] }, { kind: 'primitive', primitive: 'Box', name: 'Base', position: [-6, 1, 0] }, { kind: 'primitive', primitive: 'Box', name: 'Top', position: [-6, 1.9, 0] }] });
	const [tower, base, top] = await tp(() => ['Tower', 'Base', 'Top'].map((n) => window.__be.named(n)?.uuid));
	const parts = await ai('update_objects', { updates: [base, top].map((uuid) => ({ uuid, parentUuid: tower })) });
	await h.eventually(() => tp(() => window.__be.named('Tower')?.children.length), (n) => n === 2, '4: two boxes in a group', 10000);
	const got = await tp(async () => {
		const g = window.__be.named('Tower');
		const lib = await window.__be.lib();
		return { group: lib.setBreakable(g?.uuid, { pattern: 'stone', pieces: 20 })?.pattern ?? null, part: g?.children[0] ? lib.setBreakable(g.children[0].uuid, {}) : 'none' };
	});
	h.check(got.group === 'stone' && got.part === null, '4: a group breaks as one, its parts do not on their own ' + JSON.stringify([got, parts]).slice(0, 200));

	// ---- 5
	await tp(async () => {
		const { S } = window.__be;
		const zip = await S.sessions.exportSessionZip(S.sessions.buildSessionPayload('break', { thumbnail: false }), { assets: false, packs: false, flow: true });
		S.commandsHandler.sceneCommand('/clear all');
		await S.sessions.applySession(await S.sessions.importSessionZip(zip.buffer ?? zip), { backup: false, quiet: true });
	});
	await h.eventually(() => Promise.all(['Wall', 'Vase', 'Tower'].map(cfg)), (v) => v[0]?.pieces === 50 && v[1]?.pieces === 28 && v[2]?.pieces === 20, '5: opened again they break the same way', 20000);

	// ---- 6
	await tp(() => window.__be.S.commandsHandler.sceneCommand('/delete ' + window.__be.named('Vase').uuid));
	await tp(() => window.__be.S.playMode.requestPlay());
	await h.eventually(() => tp(() => window.__be.read(window.__be.S.isLocked) === true), (v) => v, '6: playing', 30000);
	await h.eventually(() => item('Wall'), (i) => i.ready && !i.drawn && i.hits === 0, '6: cut ahead, and whole at the start', 30000);
	await A.page.keyboard.press('k');
	await h.eventually(() => item('Wall'), (i) => i.drawn && i.gone.length > 0 && i.gone.length < i.pieces, '6: the key makes a hole', 30000);
	const seen = await tp(() => {
		const { read, S, named } = window.__be;
		let mesh = null;
		read(S.globalScene).traverse((o) => o.name === '__brokenVisual' && (mesh = o));
		return { there: !!mesh, own: named('Wall').layers.mask !== 0, raycast: Object.hasOwn(named('Wall'), 'raycast') };
	});
	h.check(seen.there && seen.own && seen.raycast, '6: drawn in pieces; between frames the wall is untouched ' + JSON.stringify(seen));
	await tp(() => window.__be.S.playMode.exitPlay?.());
	await h.eventually(() => item('Wall'), (i) => !i.drawn && i.hits === 0, '6: out of Play it is whole again', 40000);
	h.check(errors.length === 0, 'no shader or breaking errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
