// THINGS THAT BREAK, two people and a late joiner. How the pieces fly is each page's own; which pieces are out is not.
//   1  breakable is a setting: it reaches the other page, undo takes it back, and in the editor nothing breaks
//   2  a run: a ball thrown at a brick wall takes bricks out, the same ones on both pages, and flies on through the hole
//   3  On Break counts once on both, and drives a Break: a hole at a place of the pane
//   4  a vase that falls breaks when it lands, all of it, and is not in the way any more
//   5  a late joiner in the run has the same holes
//   6  Break with mend makes a thing whole during the run
//   7  Stop: whole for all three, the stored meshes and settings never changed
const h = require('./helpers.cjs');
const tp = (p, fn, arg) => p.page.evaluate(fn, arg);

const init = () => {
	const S = window.__tp.test.v1;
	const read = (s) => {
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	};
	window.__br = {
		S,
		read,
		find: (uuid) => read(S.objectsGroup).getObjectByProperty('uuid', uuid),
		lib: async () => (await S.softProps.loadSoft()).loadBreaking(),
		item: async (uuid) => (await window.__br.lib()).breakDebug(uuid)
	};
};
const item = (p, uuid) => tp(p, (u) => window.__br.item(u), uuid);
const set = (p, uuid, patch) => tp(p, async ([u, v]) => (await window.__br.lib()).setBreakable(u, v), [uuid, patch]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const errors = [];
	for (const [p, n] of [[A, 'A'], [B, 'B']]) p.page.on('console', (m) => /WebGLProgram|shader error|\[breakable\]|null pointer|unreachable|recursive use/i.test(m.text()) && errors.push(n + ': ' + m.text().slice(0, 300)));
	await h.connect(A, B);
	await Promise.all([tp(A, init), tp(B, init)]);
	const both = (uuid, pages = [A, B]) => Promise.all(pages.map((p) => item(p, uuid)));
	const same = (v) => v.every((s) => JSON.stringify(s.gone) === JSON.stringify(v[0].gone));

	const ids = await tp(
		A,
		(list) => {
			const { S, read } = window.__br;
			const out = {};
			for (const [name, cmd, pos, scale, data] of list) {
				S.commandsHandler.sceneCommand('/create ' + cmd);
				const g = read(S.objectsGroup);
				const o = g.children[g.children.length - 1];
				o.name = name;
				o.position.set(...pos);
				o.scale.set(...scale);
				Object.assign(o.userData, data);
				o.updateMatrix();
				out[name] = o.uuid;
				read(S.peers).send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
			}
			S.objectActions.deselectObject();
			return out;
		},
		[
			['wall', 'box', [0, 1, 0], [3, 2, 0.3], { physics: { mode: 'static' } }],
			['pane', 'box', [6, 1, 0], [2, 2, 0.03], { physics: { mode: 'static' } }],
			['vase', 'sphere', [-5, 5, 0], [0.4, 0.4, 0.4], { physics: { mode: 'dynamic', mass: 1 } }],
			['ball', 'sphere', [0, 1.2, 4], [0.35, 0.35, 0.35], { physics: { mode: 'dynamic', mass: 8 } }]
		]
	);
	await h.eventually(() => tp(B, (i) => Object.values(i).every((u) => window.__br.find(u)), ids), (v) => v, 'setup: B has the objects', 20000);

	// ---- 1
	await set(A, ids.wall, { pattern: 'brick', pieces: 60 });
	const has = (p, u) => tp(p, (x) => window.__br.find(x)?.userData.breakable ?? null, u);
	await h.eventually(() => has(B, ids.wall), (v) => v?.pattern === 'brick' && v.pieces === 60, '1: the setting is on the other page', 15000);
	await tp(A, () => window.__br.S.history.undo());
	await h.eventually(() => Promise.all([has(A, ids.wall), has(B, ids.wall)]), (v) => v.every((x) => x === null), '1: undo takes it back on both', 15000);
	await tp(A, () => window.__br.S.history.redo());
	await set(A, ids.pane, { pattern: 'glass', pieces: 50 });
	await set(A, ids.vase, { pattern: 'stone', pieces: 20, strength: 0.1, hold: 'none' });
	await h.eventually(() => both(ids.vase), (v) => v.every((s) => s.things === 3), '1: three things can break, on both', 20000);
	h.check((await tp(A, async (u) => (await window.__br.lib()).askBreak(u, 'all', null, 1), ids.wall)) === false && (await item(A, ids.wall)).hits === 0, '1: nothing breaks in the editor');

	// ---- the graph: the wall's On Break counts, and breaks a hole into the pane
	await tp(
		A,
		(i) => {
			const { S, read } = window.__br;
			S.flowGraphsCtl.createObjectGraph(i.wall);
			const send = (m) => read(S.peers).send({ ...m, graphId: i.wall });
			const node = (id, type, data, y) => {
				const made = { id, type, position: { x: y, y }, data: { label: type, type, ...data }, class: 'w-[150px]' };
				S.nodesHandler.createFlowNode(made, i.wall);
				send({ type: 'nodecreate', node: made });
			};
			const wire = (edge) => {
				S.nodesHandler.createFlowEdge(edge, i.wall);
				send({ type: 'edgecreate', edge });
			};
			node('b-on', 'onbreak', { pulse: 0.3, when: 'first' }, 0);
			node('b-count', 'counter', { op: 'up', step: 1 }, 120);
			node('b-break', 'break', { how: 'place', radius: 0.35, target: i.pane, at: [6, 1.3, 0] }, 240);
			wire({ id: 'e-1', source: 'b-on', target: 'b-count', targetHandle: 'pulse' });
			wire({ id: 'e-2', source: 'b-on', target: 'b-break', targetHandle: 'trigger' });
		},
		ids
	);
	await A.page.waitForTimeout(800);

	// ---- 2
	await tp(A, () => window.__br.S.physics.toggleSimulation());
	await h.eventually(() => both(ids.wall), (v) => v.every((s) => s.ready && s.pieces > 40), '2: the wall is cut ahead, on both', 40000);
	await h.eventually(() => tp(A, (u) => window.__br.S.physics.setBodyVelocity(u, [0, 2, -16]), ids.ball), (v) => v, '2: thrown', 5000);
	await h.eventually(() => both(ids.wall), (v) => v.every((s) => s.gone.length > 0 && s.drawn) && same(v), '2: bricks are out, the same ones on both', 20000);
	const wall = await item(A, ids.wall);
	h.check(wall.gone.length < wall.pieces, '2: and some of it stands (' + wall.gone.length + ' of ' + wall.pieces + ' out, ' + wall.hits + ' hits ' + JSON.stringify(wall.last) + ')');
	await h.eventually(() => tp(A, (u) => window.__br.find(u).position.z, ids.ball), (z) => z < -1, '2: the ball flew on through the hole', 10000);

	// ---- 3
	await h.eventually(() => Promise.all([A, B].map((p) => tp(p, () => window.__br.read(window.__br.S.flowValues)['b-count'] ?? 0))), (v) => v.every((c) => c === 1), '3: On Break counted once on both', 15000);
	await h.eventually(() => both(ids.pane), (v) => v.every((s) => s.gone.length > 0 && s.gone.length < s.pieces) && same(v), '3: Break made the same hole in both panes', 25000);

	// ---- 4
	await h.eventually(() => both(ids.vase), (v) => v.every((s) => s.pieces > 5 && s.gone.length === s.pieces), '4: the vase broke when it landed, all of it, on both', 25000);
	h.check(await tp(A, (u) => window.__br.S.physics.physicsDebug?.()?.bodies?.find?.((b) => b.uuid === u)?.colliders !== 1, ids.vase), '4: nothing of it is in the way');

	// ---- 5
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await tp(C, init);
	for (const name of ['wall', 'pane', 'vase']) await h.eventually(() => both(ids[name], [A, C]), (v) => v.every((s) => s.gone?.length) && same(v), '5: the late joiner has the ' + name + ' as it is', 60000);

	// ---- 6
	h.check(await tp(A, async (u) => (await window.__br.lib()).askBreak(u, 'mend', null, 1), ids.wall), '6: mended');
	await h.eventually(() => both(ids.wall, [A, B, C]), (v) => v.every((s) => !s.gone.length && !s.drawn), '6: the wall is whole for all three', 15000);
	await tp(A, async (u) => (await window.__br.lib()).askBreak(u, 'all', null, 1), ids.wall);
	await h.eventually(() => both(ids.wall, [A, B, C]), (v) => v.every((s) => s.gone.length === s.pieces), '6: and breaks again, all of it', 15000);

	// ---- 8: who missed something, or was asked too often, has it right again by itself
	const hear = (p, m) => tp(p, async ([u, m]) => (await window.__br.lib()).applyBreakHit({ uuid: u, ...m }), [ids.wall, m]);
	const agree = (v) => v.every((s) => s.gone.length === v[0].gone.length && s.hits === v[0].hits) && same(v);
	const doA = (how, x, r) => tp(A, async ([u, how, x, r]) => (await window.__br.lib()).askBreak(u, how, how === 'place' ? [x, 1, 0] : null, r), [ids.wall, how, x, r]);
	await doA('mend', 0, 1);
	await doA('place', -1, 0.3);
	await doA('place', 1, 0.3);
	await h.eventually(() => both(ids.wall, [A, B, C]), (v) => v[0].hits === 2 && agree(v), '8: two holes, for all three', 15000);
	// (made whole a moment ago: a page takes only so many of those in a row)
	await B.page.waitForTimeout(8500);
	await hear(B, { n: 1, hits: [] });
	h.check((await item(B, ids.wall)).hits === 1, '8: B lost the second one');
	await h.eventually(() => both(ids.wall, [A, B, C]), (v) => v[0].hits === 2 && agree(v), '8: and has it again', 20000);
	await B.page.waitForTimeout(8500);
	for (let k = 0; k < 7; k++) {
		await doA('mend', 0, 1);
		await doA('place', k % 2 ? 1 : -1, 0.3);
	}
	await h.eventually(() => both(ids.wall, [A, B, C]), (v) => v[0].hits === 1 && agree(v), '8: mended and broken seven times in a moment: the same hole for all', 25000);

	// ---- 7
	const cost = await item(A, ids.wall);
	console.log('cost', JSON.stringify({ stepMs: cost.stepMs, chunks: cost.chunks }));
	await tp(A, () => window.__br.S.physics.stopSimulation());
	for (const name of ['wall', 'pane', 'vase']) await h.eventually(() => both(ids[name], [A, B, C]), (v) => v.every((s) => s.hits === 0 && !s.drawn && s.chunks === 0), '7: stopped, the ' + name + ' is whole for all three', 30000);
	h.check(
		(await Promise.all([A, B, C].map((p) => tp(p, (i) => [i.wall, i.pane].every((u) => { const o = window.__br.find(u); return o.geometry.attributes.position.count === 24 && o.layers.mask !== 0 && !Object.hasOwn(o, 'raycast'); }), ids)))).every(Boolean),
		'7: the stored meshes are as they were'
	);
	h.check(errors.length === 0, 'no shader, physics or breaking errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
