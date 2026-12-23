// TORN CLOTH, two people and a late joiner. Folds are each page's own, so the proof asks for what must agree: the same
// rips in the same place, the same pieces, whole again for everyone when the run stops.
//   1  torn already: rags in the editor on both pages, the stored mesh stays the flat plane, undo mends it
//   2  the editor never tears a cloth by itself, however hard it blows
//   3  a run: the gale tears it, both pages have the same rips
//   4  a blade that passes through cuts it, a piece falls
//   5  On Tear drives a Tear Cloth: another cloth parts along its seam once, and a Counter says 1, on both
//   6  a late joiner in the run has the tears
//   7  Stop: whole again on all three, and nothing of it is in the settings
const h = require('./helpers.cjs');
const tp = (p, fn, arg) => p.page.evaluate(fn, arg);

const init = () => {
	const S = window.__tp.test.v1;
	const read = (s) => {
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	};
	window.__ct = {
		S,
		read,
		find: (uuid) => read(S.objectsGroup).getObjectByProperty('uuid', uuid),
		item: async (uuid) => {
			const it = (await S.softProps.loadSoft()).softState().items.find((i) => i.uuid === uuid);
			return it ? { ...it, points: null, low: it.points ? Math.min(...it.points.filter((_, i) => i % 3 === 1)) : null } : null;
		},
		rips: async (uuid) => (await S.softProps.loadSoft()).clothTearPayloads().find((m) => m.uuid === uuid)?.rips ?? []
	};
};
const item = (p, uuid) => tp(p, (u) => window.__ct.item(u), uuid);
const rips = (p, uuid) => tp(p, (u) => window.__ct.rips(u), uuid);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const errors = [];
	for (const [p, n] of [[A, 'A'], [B, 'B']]) p.page.on('console', (m) => /WebGLProgram|shader error|\[cloth\]|tear cloth failed/i.test(m.text()) && errors.push(n + ': ' + m.text().slice(0, 300)));
	await h.connect(A, B);
	await Promise.all([tp(A, init), tp(B, init)]);
	const all = (uuid, pages = [A, B]) => Promise.all(pages.map((p) => item(p, uuid)));
	const make = (rows) =>
		tp(
			A,
			(list) => {
				const { S, read } = window.__ct;
				const out = {};
				for (const [name, cmd, pos, scale, data] of list) {
					S.commandsHandler.sceneCommand('/create ' + cmd);
					const g = read(S.objectsGroup);
					const o = g.children[g.children.length - 1];
					o.name = name;
					o.position.set(...pos);
					if (scale) o.scale.set(...scale);
					if (data) Object.assign(o.userData, data);
					o.updateMatrix();
					out[name] = o.uuid;
					read(S.peers).send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
				}
				S.objectActions.deselectObject();
				return out;
			},
			rows
		);
	const set = (uuid, patch) => tp(A, async ([u, v]) => (await window.__ct.S.softProps.loadSoft()).setSoft(u, 'cloth', v), [uuid, patch]);

	const ids = await make([
		['rag', 'plane', [-6, 3, 0], [1.4, 2, 1]],
		['banner', 'plane', [0, 3, 0], [2, 1.4, 1]],
		['drape', 'plane', [4, 3, -3], [2, 2, 1]],
		['sheet', 'plane', [8, 3, -3], [2, 2, 1]],
		// held in place: a loose box would fall as soon as the run starts
		['blade', 'box', [2.2, 2.6, -3], [0.02, 0.02, 1.5], { physics: { mode: 'static' } }]
	]);
	await h.eventually(() => tp(B, (i) => Object.values(i).every((u) => window.__ct.find(u)), ids), (v) => v, 'setup: B has the objects', 20000);

	// ---- 1
	await set(ids.rag, { fabric: 'cotton', pin: 'top', wind: 0.2, tear: { worn: 0.6 } });
	await h.eventually(() => all(ids.rag), (v) => v.every((s) => s?.drawn && s.torn > 20 && s.torn === v[0].torn), '1: torn already hangs in rags, the same on both', 60000);
	h.check(await tp(A, (u) => { const o = window.__ct.find(u); return o.geometry.attributes.position.count === 4 && o.geometry.drawRange.count === Infinity; }, ids.rag), '1: the stored mesh is still the flat plane');
	await set(ids.rag, { tear: null });
	await h.eventually(() => all(ids.rag), (v) => v.every((s) => s?.drawn && s.torn === 0), '1: mended on both', 40000);
	await tp(A, () => window.__ct.S.history.undo());
	await h.eventually(() => all(ids.rag), (v) => v.every((s) => s?.drawn && s.torn > 20), '1: undo brings the rags back on both', 40000);

	// ---- 2
	await set(ids.banner, { fabric: 'silk', pin: 'left', tear: { on: true, strength: 0.15 } });
	await set(ids.drape, { fabric: 'cotton', pin: 'top', wind: 0, tear: { on: true, strength: 1, blades: [ids.blade] } });
	await set(ids.sheet, { fabric: 'cotton', pin: 'top', wind: 0, tear: { on: true, strength: 1, seam: 'across' } });
	await h.eventually(() => Promise.all([ids.banner, ids.drape, ids.sheet].map((u) => all(u))), (v) => v.flat().every((s) => s?.drawn), '2: all hang, on both', 60000);
	await tp(A, () => window.__ct.S.environment.setWind({ direction: 90, strength: 24, gust: 0.5 }));
	await A.page.waitForTimeout(3000);
	h.check((await all(ids.banner)).every((s) => s.rips === 0 && s.torn === 0), '2: in the editor a gale tears nothing');

	// ---- 3: the banner's On Tear counts, and tears the sheet along its seam
	await tp(
		A,
		(i) => {
			const { S } = window.__ct;
			S.flowGraphsCtl.createObjectGraph(i.banner);
			// createFlowNode / createFlowEdge apply here; the editor sends the same message beside them
			const send = (m) => window.__ct.read(S.peers).send({ ...m, graphId: i.banner });
			const node = (id, type, data, y) => {
				const made = { id, type, position: { x: y, y }, data: { label: type, type, ...data }, class: 'w-[150px]' };
				S.nodesHandler.createFlowNode(made, i.banner);
				send({ type: 'nodecreate', node: made });
			};
			const wire = (edge) => {
				S.nodesHandler.createFlowEdge(edge, i.banner);
				send({ type: 'edgecreate', edge });
			};
			node('t-on', 'ontear', { pulse: 0.3, when: 'first' }, 0);
			node('t-count', 'counter', { op: 'up', step: 1 }, 120);
			node('t-tear', 'tearcloth', { how: 'seam', target: i.sheet }, 240);
			wire({ id: 'e-1', source: 't-on', target: 't-count', targetHandle: 'pulse' });
			wire({ id: 'e-2', source: 't-on', target: 't-tear', targetHandle: 'trigger' });
		},
		ids
	);
	await tp(A, () => window.__ct.S.physics.toggleSimulation());
	await h.eventually(() => Promise.all([rips(A, ids.banner), rips(B, ids.banner)]), (v) => v[0].length > 0 && v[1].length > 0, '3: the gale tears the banner in the run, on both', 40000);
	await tp(A, () => window.__ct.S.environment.setWind({ direction: 90, strength: 1, gust: 0 }));
	await h.eventually(() => Promise.all([rips(A, ids.banner), rips(B, ids.banner)]), (v) => v[0].length > 0 && JSON.stringify(v[0]) === JSON.stringify(v[1]), '3: the same rips on both, number for number', 20000);
	await h.eventually(() => all(ids.banner), (v) => v.every((s) => s.rips > 0 && s.torn > 0 && s.pieces === v[0].pieces), '3: and the same pieces', 20000);

	// ---- 4
	h.check((await all(ids.drape)).every((s) => s.rips === 0), '4: whole before the blade');
	await tp(
		A,
		async (u) => {
			const { S, read, find } = window.__ct;
			const o = find(u);
			// by the clock: a slow page takes bigger steps, and the cut must have no gaps all the same
			const t0 = performance.now();
			for (let k = 0; k < 1; ) {
				k = Math.min(1, (performance.now() - t0) / 5000);
				o.position.x = 2.2 + k * 3.6;
				o.updateMatrix();
				read(S.peers).send({ type: 'move', uuid: u, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
				await new Promise((r) => setTimeout(r, 33));
			}
		},
		ids.blade
	);
	console.log('after the blade', JSON.stringify(await all(ids.drape)));
	await h.eventually(() => all(ids.drape), (v) => v.every((s) => s.rips > 0 && s.pieces === 2 && s.low < 1.5), '4: the blade cuts it in two and the lower half falls, on both', 30000);

	// ---- 5
	await h.eventually(() => all(ids.sheet), (v) => v.every((s) => s.rips === 1 && s.pieces === 2), '5: the banner\'s On Tear tore the sheet along its seam, once, on both', 20000);
	await h.eventually(() => Promise.all([A, B].map((p) => tp(p, () => window.__ct.read(window.__ct.S.flowValues)['t-count'] ?? 0))), (v) => v.every((c) => c === 1), '5: and it counted one first tear on both', 15000);

	// ---- 6
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A); // the newcomer dials: A is in the middle of a run
	await tp(C, init);
	await h.eventually(() => all(ids.sheet, [A, C]), (v) => v.every((s) => s?.pieces === 2), '6: a late joiner has the parted sheet', 60000);
	h.check(JSON.stringify(await rips(A, ids.banner)) === JSON.stringify(await rips(C, ids.banner)), '6: and the banner\'s rips');

	// ---- 7
	await tp(A, () => window.__ct.S.physics.stopSimulation());
	for (const [name, u] of [['banner', ids.banner], ['drape', ids.drape], ['sheet', ids.sheet]]) await h.eventually(() => all(u, [A, B, C]), (v) => v.every((s) => s?.drawn && s.rips === 0 && s.torn === 0 && s.pieces === 1), '7: stopped, the ' + name + ' is whole again for all three', 40000);
	h.check(await tp(A, (i) => [i.banner, i.drape, i.sheet].every((u) => !window.__ct.find(u).userData.cloth.tear.cuts.length), ids), '7: the settings know nothing of it');
	const st = await tp(A, async () => { const { stepMs, steps, builds } = (await window.__ct.S.softProps.loadSoft()).softState(); return { stepMs, steps, builds }; });
	console.log('cost', JSON.stringify(st));
	// how it looks is the drawn sheet's own: the object's material is as the person left it
	const look = await tp(A, async (u) => { const o = window.__ct.find(u); const s = (await window.__ct.S.softProps.loadSoft()).softSurfaceOf(u); return { other: s.material !== o.material, live: s.material.color === o.material.color, clean: !Object.hasOwn(o.material, 'onBeforeCompile'), key: s.material.customProgramCacheKey?.() }; }, ids.rag);
	h.check(look.other && look.live && look.clean && /\|cloth/.test(look.key), 'the weave is drawn without touching the material ' + JSON.stringify(look));
	h.check(errors.length === 0, 'no shader or cloth errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
