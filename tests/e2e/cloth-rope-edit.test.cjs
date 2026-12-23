// CLOTH AND ROPES, one person making them: every way in ends in the same settings.
//   1  the Add search makes a flag, a chain
//   2  the Inspector turns a plane into cloth, changes its fabric, takes it off; a rope's length and Holds weight
//   3  nodes: Hold Cloth lets a curtain fall and hangs it again; Rope Length winds a crate up; Read Rope
//   4  the AI: create_objects makes them, update_objects sets cloth.* / rope.*, a bad value says what is allowed
//   5  save and open keep the settings, and the stored mesh is the flat one
//   6  cloth that costs more than the device can do stands still, says so, and the page stays usable
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const errors = [];
	A.page.on('console', (m) => /WebGLProgram|shader error|\[cloth\]/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
	const tp = (fn, arg) => A.page.evaluate(fn, arg);
	await tp(() => {
		const S = window.__tp.test.v1;
		const read = (s) => {
			let v;
			s.subscribe((x) => (v = x))();
			return v;
		};
		window.__ce = {
			S,
			read,
			all: () => read(S.objectsGroup).children,
			named: (n) => read(S.objectsGroup).children.find((o) => o.name === n),
			low: async (uuid) => {
				const it = (await S.softProps.loadSoft()).softState().items.find((i) => i.uuid === uuid);
				if (!it?.points) return null;
				let lo = 1e9;
				for (let i = 1; i < it.points.length; i += 3) lo = Math.min(lo, it.points[i]);
				return lo;
			}
		};
	});

	// ---- 1
	await tp(() => window.__ce.S.enableShiftAdd.set(true)); // the quick add is a choice in Settings
	for (const [say, name, kind] of [['flag', 'Flag', 'cloth'], ['chain', 'Chain', 'rope']]) {
		await A.page.keyboard.press('Shift+KeyA');
		await A.page.locator('#add-search-input').waitFor({ state: 'visible', timeout: 15000 });
		await A.page.keyboard.type(say);
		await A.page.keyboard.press('Enter');
		await h.eventually(() => tp(([n, k]) => !!window.__ce.named(n)?.userData[k], [name, kind]), (v) => v, '1: Add makes a ' + say, 15000);
	}

	// ---- 2
	const plane = await tp(() => {
		const { S, all } = window.__ce;
		S.commandsHandler.sceneCommand('/create Plane 2 2');
		const o = all().at(-1);
		o.name = 'Sheet';
		o.position.set(0, 3, 0);
		S.objectActions.selectObject?.(o.uuid);
		S.inspectorClose.set(false);
		return o.uuid;
	});
	const toggle = A.page.locator('#cloth-on');
	if (!(await toggle.isVisible().catch(() => false))) await A.page.getByRole('button', { name: /^Cloth/ }).first().click({ timeout: 20000 });
	await toggle.waitFor({ state: 'attached', timeout: 20000 });
	await toggle.evaluate((el) => el.click());
	const cloth = () => tp((u) => window.__ce.all().find((o) => o.uuid === u)?.userData.cloth ?? null, plane);
	await h.eventually(cloth, (v) => v?.fabric === 'cotton', '2: the switch makes the plane cloth');
	await A.page.locator('#cloth-fabric').getByText('Silk', { exact: true }).click({ timeout: 15000 });
	await h.eventually(cloth, (v) => v?.fabric === 'silk', '2: a fabric is picked');
	await toggle.evaluate((el) => el.click());
	await h.eventually(cloth, (v) => v === null, '2: and off again');
	await tp(() => window.__ce.S.inspectorClose.set(true));

	// ---- 3
	const ids = await tp(async () => {
		const { S, all } = window.__ce;
		const make = (cmd, name, pos) => {
			S.commandsHandler.sceneCommand('/create ' + cmd);
			const o = all().at(-1);
			o.name = name;
			o.position.set(...pos);
			o.updateMatrix();
			return o.uuid;
		};
		const soft = await S.softProps.loadSoft();
		const curtain = make('Cloth curtain', 'Drop', [4, 5, 0]);
		const crate = make('Box', 'Load', [-4, 3, 0]);
		const rope = make('Rope rope', 'Winch', [-4, 6, 0]);
		await S.physicsActions?.setPhysics?.(crate, { mode: 'dynamic', mass: 2 });
		all().find((o) => o.uuid === crate).userData.physics = { mode: 'dynamic', mass: 2 };
		await soft.setSoft(rope, 'rope', { length: 3, load: true, b: { uuid: crate, at: [0, 0.5, 0] } });
		S.objectActions.deselectObject();
		return { curtain, crate, rope };
	});
	const graph = (held, length) =>
		tp(
			([u, hold, len]) => {
				const { S, read } = window.__ce;
				for (const [uuid, type, data] of [[u.curtain, 'holdcloth', { held: hold, wind: 1 }], [u.rope, 'ropelength', { length: len, enabled: true }]]) {
					const id = 'n-' + type;
					const full = { type, label: type, ...data, target: uuid };
					if (read(S.flowNodes).some((n) => n.id === id)) S.nodesHandler.setNodeData(id, data);
					else S.nodesHandler.createFlowNode({ id, type, position: { x: 0, y: 0 }, data: full });
				}
			},
			[ids, held, length]
		);
	const low = () => tp((u) => window.__ce.low(u), ids.curtain);
	await h.eventually(low, (v) => v !== null && Math.abs(v - 3.9) < 0.35, '3: the curtain hangs', 30000);
	await graph(false, 3);
	await h.eventually(low, (v) => v !== null && v < 3, '3: Hold Cloth off: it falls', 20000);
	await graph(true, 3);
	await h.eventually(low, (v) => v !== null && Math.abs(v - 3.9) < 0.35, '3: on again: it hangs where it did', 20000);
	const high = () => tp((u) => window.__ce.all().find((o) => o.uuid === u).position.y, ids.crate);
	await tp(() => window.__ce.S.physics.toggleSimulation());
	await h.eventually(high, (v) => Math.abs(v - 2.5) < 0.12, '3: the crate hangs on three metres', 20000);
	await graph(true, 1.5);
	await h.eventually(high, (v) => Math.abs(v - 4) < 0.15, '3: Rope Length winds it up', 20000);
	await tp(() => window.__ce.S.physics.stopSimulation());

	// ---- 4
	const ai = (name, args) => tp(([n, a]) => window.__ce.S.aiTools.executeAiTool(n, a), [name, args]);
	const made = await ai('create_objects', { objects: [{ kind: 'primitive', primitive: 'Curtain', name: 'AI curtain', position: [8, 3, 0] }, { kind: 'primitive', primitive: 'Chain', name: 'AI chain', position: [8, 3, 3] }] });
	const facts = () => tp(() => ({ cloth: window.__ce.named('AI curtain')?.userData.cloth ?? null, rope: window.__ce.named('AI chain')?.userData.rope ?? null }));
	const first = await facts();
	h.check(!!first.cloth && first.rope?.style === 'chain', '4: the AI makes a curtain and a chain ' + JSON.stringify(made).slice(0, 160));
	const to = await tp(() => ['AI curtain', 'AI chain'].map((n) => window.__ce.named(n).uuid));
	const wrote = await ai('update_objects', { updates: [{ uuid: to[0], set: { 'cloth.fabric': 'leather', 'cloth.pin': 'left' } }, { uuid: to[1], set: { 'rope.length': 4.5 } }] });
	await h.eventually(facts, (v) => v.cloth?.fabric === 'leather' && v.cloth.pin === 'left' && v.rope?.length === 4.5, '4: and changes them by path ' + JSON.stringify(wrote).slice(0, 200));
	const bad = await ai('update_objects', { updates: [{ uuid: to[0], set: { 'cloth.fabric': 'steel' } }] });
	h.check(/silk/.test(JSON.stringify(bad)) && (await facts()).cloth.fabric === 'leather', '4: a fabric it has not got: told which there are ' + JSON.stringify(bad).slice(0, 200));

	// ---- 5
	const saved = await tp(() => {
		const p = JSON.parse(JSON.stringify(window.__ce.S.sessions.buildSessionPayload('cloth', { thumbnail: false })));
		const text = JSON.stringify(p);
		return { leather: text.includes('"leather"'), visual: text.includes('__softVisual') };
	});
	h.check(saved.leather && !saved.visual, '5: a save holds the settings, not the drawn folds ' + JSON.stringify(saved));
	await tp(async () => {
		const { S } = window.__ce;
		const zip = await S.sessions.exportSessionZip(S.sessions.buildSessionPayload('cloth', { thumbnail: false }), { assets: false, packs: false, flow: true });
		S.commandsHandler.sceneCommand('/clear all');
		await S.sessions.applySession(await S.sessions.importSessionZip(zip.buffer ?? zip), { backup: false, quiet: true });
	});
	await h.eventually(facts, (v) => v.cloth?.fabric === 'leather' && v.rope?.length === 4.5, '5: opened again it is the same cloth and chain', 20000);
	await h.eventually(() => tp(async () => (await window.__ce.S.softProps.loadSoft()).softState().items.filter((i) => i.drawn).length), (v) => v >= 4, '5: and they are drawn', 30000);

	// ---- 6: 28 small sheets in ONE place, folds touching: few particles, but each meets all the others
	const pair = await tp(() => {
		const { S, all } = window.__ce;
		S.commandsHandler.sceneCommand('/clear all');
		S.environment.setWind({ direction: 90, strength: 6, gust: 0.2 });
		return Array.from({ length: 28 }, () => {
			S.commandsHandler.sceneCommand('/create Plane 0.5 0.5');
			const o = all().at(-1);
			o.position.set(0, 3, 0);
			o.userData.cloth = { detail: 1, self: true, pin: 'top' };
			return o.uuid;
		});
	});
	const state = () => tp(async (ids) => {
		const L = await window.__ce.S.softProps.loadSoft();
		const notes = window.__ce.read(L.softNotes);
		const it = L.softState().items.filter((i) => ids.includes(i.uuid));
		return { on: it.filter((i) => i.run).length, drawn: it.filter((i) => i.drawn).length, said: ids.filter((id) => notes[id] === 'budget').length, sum: it.reduce((n, i) => n + i.particles, 0) };
	}, pair);
	await h.eventually(state, (v) => v.sum > 1500 && v.sum <= 2400 && v.on < 28 && v.said > 0 && v.drawn === 28, '6: inside the particle budget but too dear: some stand still, say so and are still drawn', 60000);
	const slowest = await tp(() => new Promise((done) => {
		let worst = 0, was = performance.now(), n = 0;
		const f = (t) => { worst = Math.max(worst, t - was); was = t; ++n < 60 ? requestAnimationFrame(f) : done(Math.round(worst)); };
		requestAnimationFrame((t) => ((was = t), requestAnimationFrame(f)));
	}));
	h.check(slowest < 1000, `6: and the page goes on drawing (slowest of 60 frames ${slowest} ms)`);

	// ---- 7: rain wets a moving cloth and deep relief shows on it (both mark the material; the cloth wears a copy of it)
	await tp(async () => {
		const { S, all } = window.__ce;
		S.commandsHandler.sceneCommand('/clear all');
		S.commandsHandler.sceneCommand('/create Plane 2 2');
		const o = all().at(-1);
		o.position.set(0, 3, 0);
		o.material.side = 2; // seen from both sides, as the curtain is: light comes through it
		await S.reliefActions.putSurface([o.uuid], 'cobbles', { seed: 3 });
		o.userData.cloth = { detail: 2, pin: 'top' };
		S.objectsGroup.update((g) => g);
		await S.wetActions.setSceneRain({ level: 1 }, 0);
	});
	const worn = () => tp(async () => {
		const { S, read } = window.__ce;
		let m = null;
		let top = read(S.objectsGroup);
		while (top.parent) top = top.parent;
		top.traverse((o) => { if (o.name === '__softVisual' && o.visible) m = o.material; });
		const seen = [];
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(r));
			seen.push('TP_WET' in (m?.defines ?? {}) && 'TP_RELIEF' in (m?.defines ?? {}));
		}
		return { copy: !!m && Object.hasOwn(m, 'onBeforeCompile'), kept: seen.every(Boolean), version: m?.version };
	});
	const wornAt = await h.eventually(worn, (v) => v.copy && v.kept, '7: a moving cloth in the rain is wet and shows its relief, frame after frame', 40000);
	await A.page.waitForTimeout(3000);
	const wornLater = await worn();
	h.check(wornLater.kept, '7: and stays so');
	console.log('  versions', JSON.stringify([wornAt, wornLater]));
	h.check(errors.length === 0, 'no shader or cloth errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
