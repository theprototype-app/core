// SCENE WIND, two people. One wind for the scene (environment.wind) that sway, jiggle, particles and scattered plants
// follow; a Wind Zone (fan) and Set Wind from logic on top. Nothing about a gust is ever sent, so the proof asks BOTH
// pages for the air at the same shared moment, the second one having joined after the wind was set.
//   1  nodes and emitters placed now follow; ones from an old scene keep their own numbers
//   2  a late joiner has the same wind, the same air at the same moment, and the shaders compile
//   3  Configure Scene, Wind: a chip and a slider reach the other person; Undo takes it back
//   4  a fan adds air in front of it and nowhere else; switched off it adds none
//   5  Set Wind is over the scene's wind while on; the authored wind is untouched
//   6  save and load keep it; a scene with no wind saves nothing about it
const h = require('./helpers.cjs');

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const tp = (p, fn, arg) => p.page.evaluate(fn, arg);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	/** @type {string[]} */
	const shaderErrors = [];
	const watch = (p, name) => p.page.on('console', (m) => /WebGLProgram|Shader Error|shader error/i.test(m.text()) && shaderErrors.push(name + ': ' + m.text().slice(0, 300)));
	watch(A, 'A');

	const ids = await tp(A, () => {
		const S = window.__tp.test.v1;
		const made = {};
		for (const name of ['old', 'fresh', 'jelly', 'fan']) {
			S.commandsHandler.sceneCommand('/create box');
			let g;
			S.objectsGroup.subscribe((x) => (g = x))();
			const o = g.children[g.children.length - 1];
			o.name = name;
			made[name] = o.uuid;
		}
		S.objectActions.deselectObject();
		return made;
	});
	await A.page.waitForTimeout(1500);
	await tp(A, (made) => {
		const S = window.__tp.test.v1;
		let g;
		S.objectsGroup.subscribe((x) => (g = x))();
		const put = (name, pos, scale) => {
			const o = g.getObjectByProperty('uuid', made[name]);
			o.position.set(...pos);
			o.scale.set(...scale);
			o.userData.physics = { mode: 'static' };
			o.updateMatrix();
		};
		put('old', [-3, 0.8, 0], [0.2, 1.6, 0.2]);
		put('fresh', [-1, 0.8, 0], [0.2, 1.6, 0.2]);
		put('jelly', [1, 0.5, 0], [1, 1, 1]);
		put('fan', [30, 1, 0], [1, 1, 0.2]);
		const { findNodeSpec, freshData } = S.nodeCatalog;
		const node = (id, type, owner, data) => {
			S.nodesHandler.createFlowNode({ id, type, position: { x: 0, y: 0 }, data: { type, label: type, ...data, target: owner } });
		};
		// what a saved node holds (no marker) and what the editor places now
		node('wsOld', 'windsway', made.old, { strength: 0.2, gust: 0, direction: 0 });
		node('wsNew', 'windsway', made.fresh, { ...freshData(findNodeSpec('windsway')), strength: 0.2 });
		const sel = (id, uuid) => S.nodesHandler.createFlowNode({ id, type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid } });
		const wire = (source, target) => S.nodesHandler.createFlowEdge({ id: 'e-' + source + '-' + target, source, target });
		node('jig', 'jiggle', made.jelly, { ...freshData(findNodeSpec('jiggle')), gravity: 0 });
		sel('selJ', made.jelly);
		wire('jig', 'selJ');
		S.particleActions.addParticlesPreset(made.jelly, 'smoke');
		S.particleActions.addParticlesPreset(made.old, 'sparkles');
	}, ids);

	const sway = (p) => tp(p, () => window.__tp.test.v1.swayNodes.swayNodesDebug());
	const entry = (dbg, id) => Object.entries(dbg).find(([k]) => k.startsWith(id + '|'))?.[1];
	const setWind = (p, w) => tp(p, (v) => window.__tp.test.v1.environment.setWind(v), w);
	const envWind = (p) => tp(p, () => { let e; window.__tp.test.v1.environment.environment.subscribe((v) => (e = v))(); return e.wind ?? null; });
	const airAt = (p, x, y, z, t) => tp(p, (a) => window.__tp.test.v1.windField.windAt(...a), [x, y, z, t]);

	// ---- 1
	await h.eventually(() => sway(A), (d) => !!entry(d, 'wsOld') && !!entry(d, 'wsNew'), '1 premise: both sways run', 20000);
	const still = await sway(A);
	h.check(near(entry(still, 'wsOld').strength, 0.2) && entry(still, 'wsNew').strength > 0, '1: with no scene wind each sway moves by its own numbers ' + JSON.stringify(still));
	await setWind(A, { direction: 90, strength: 15, gust: 0 });
	await h.eventually(() => sway(A), (d) => near(entry(d, 'wsNew')?.strength, 0.6, 1e-3), '1: a sway placed now moves three times as far in three times the reference wind', 10000);
	h.check(near(entry(await sway(A), 'wsOld').strength, 0.2), '1: a sway from an old scene keeps its own numbers');
	await h.eventually(() => tp(A, () => window.__tp.test.v1.sim.jiggleDebug()), (d) => d[0]?.offset[2] < -0.05 && Math.abs(d[0].offset[0]) < 0.05, '1: the jiggle leans downwind (-z)', 10000);
	const blow = (p, uuid) => tp(p, (u) => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((v) => (scene = v))();
		let out = null;
		scene.traverse((o) => {
			if (/^particles-/.test(o.name) && o.name.includes(u)) out = o.material.uniforms.uBlow.value.toArray();
		});
		return out;
	}, uuid);
	await h.eventually(() => blow(A, ids.jelly), (v) => v && near(v[2], -9, 0.1), '1: new smoke is carried (0.6 of 15 m/s)', 15000);
	h.check((await blow(A, ids.old)).every((v) => v === 0), '1: sparkles are not');

	// ---- 2
	await setWind(A, { direction: 30, strength: 8, gust: 0.8 });
	const B = await h.setupPage(browser, 'B');
	watch(B, 'B');
	await h.connect(B, A);
	await h.eventually(() => envWind(B), (w) => w?.strength === 8 && w.direction === 30 && w.gust === 0.8, '2: someone who joins later has the wind', 30000);
	const [a, b] = await Promise.all([A, B].map((p) => airAt(p, 4, 1, -7, 41234.5)));
	h.check(a.every((v, i) => near(v, b[i])) && Math.hypot(...a) > 3, '2: both feel the same air at the same moment ' + JSON.stringify([a, b]));
	await h.eventually(() => sway(B), (d) => entry(d, 'wsNew')?.strength > 0.1, '2: the plant sways on the joiner too', 30000);

	// ---- 3
	await tp(A, () => window.__tp.test.v1.openSceneSection('Wind'));
	await A.page.locator('#scene-wind-storm').click({ timeout: 20000 });
	await h.eventually(() => envWind(B), (w) => w?.strength === 24 && w.direction === 30, '3: the Storm chip reaches the other person and keeps the heading', 15000);
	await A.page.waitForTimeout(700); // the hand edit seals
	await tp(A, () => window.__tp.test.v1.history.undo());
	await h.eventually(() => Promise.all([A, B].map(envWind)), (w) => w.every((x) => x?.strength === 8 && x.gust === 0.8), '3: Undo puts the wind back for both', 15000);

	// ---- 4
	await setWind(A, null);
	await tp(A, (made) => {
		const S = window.__tp.test.v1;
		const node = { id: 'zone', type: 'windzone', position: { x: 0, y: 0 }, data: { type: 'windzone', label: 'Wind Zone', ...S.nodeCatalog.freshData(S.nodeCatalog.findNodeSpec('windzone')), target: made.fan } };
		S.nodesHandler.createFlowNode(node);
		let peer;
		S.peers.subscribe((v) => (peer = v))();
		peer.send({ type: 'nodecreate', node: S.nodesHandler.serializeNode(node) });
	}, ids);
	const front = (p) => airAt(p, 30, 1, 2, 100);
	await h.eventually(() => Promise.all([A, B].map(front)), (v) => v.every((x) => x[2] > 3), '4: air in front of the fan, for both', 20000);
	h.check((await airAt(A, 30, 1, -2, 100)).every((v) => v === 0) && (await airAt(A, 0, 1, 0, 100)).every((v) => v === 0), '4: none behind it or far away');
	await tp(A, () => window.__tp.test.v1.nodesHandler.setNodeData('zone', { enabled: false }));
	await h.eventually(() => Promise.all([A, B].map(front)), (v) => v.every((x) => x[2] === 0), '4: switched off it blows no more, for both', 20000);

	// ---- 5
	await setWind(A, { direction: 0, strength: 3, gust: 0 });
	await tp(A, () => {
		const S = window.__tp.test.v1;
		const node = { id: 'drive', type: 'setwind', position: { x: 0, y: 200 }, data: { type: 'setwind', label: 'Set Wind', strength: 20, direction: 0, gust: 0, enabled: true } };
		S.nodesHandler.createFlowNode(node);
		let peer;
		S.peers.subscribe((v) => (peer = v))();
		peer.send({ type: 'nodecreate', node: S.nodesHandler.serializeNode(node) });
	});
	const far = (p) => airAt(p, -40, 1, 0, 100);
	await h.eventually(() => Promise.all([A, B].map(far)), (v) => v.every((x) => near(x[0], 20)), '5: Set Wind is the wind of the scene for both while on', 20000);
	h.check((await envWind(A)).strength === 3, '5: the authored wind is untouched');
	await tp(A, () => window.__tp.test.v1.nodesHandler.setNodeData('drive', { enabled: false }));
	await h.eventually(() => Promise.all([A, B].map(far)), (v) => v.every((x) => near(x[0], 3)), '5: off gives the scene its own wind back', 20000);

	// ---- 6
	const saved = await tp(A, () => JSON.parse(JSON.stringify(window.__tp.test.v1.environment.environmentSnapshot())));
	h.check(saved?.wind?.strength === 3, '6: the save carries the wind');
	await setWind(A, null);
	const none = await tp(A, () => window.__tp.test.v1.environment.environmentSnapshot());
	h.check(!none || !('wind' in none), '6: a scene with no wind saves nothing about it');
	await tp(A, (s) => window.__tp.test.v1.environment.environmentRestore(s, true), saved);
	await h.eventually(() => Promise.all([A, B].map(envWind)), (w) => w.every((x) => x?.strength === 3), '6: loading brings it back for both', 15000);

	// ---- 2 again: a scattered plant, and every shader in it
	await tp(A, () => window.__tp.test.v1.commandsHandler.sceneCommand('/create terrain'));
	await A.page.waitForTimeout(1500);
	await tp(A, () => {
		const S = window.__tp.test.v1;
		let g;
		S.objectsGroup.subscribe((x) => (g = x))();
		const t = g.children.find((o) => o.userData.terrain);
		S.terrainPaint.addScatterSet(t.uuid, { source: { kind: 'primitive', type: 'Cone' }, gen: { count: 60, scaleMin: 0.8, scaleMax: 1.2, rot: true }, wind: 1 });
	});
	await h.eventually(() => Promise.all([A, B].map((p) => tp(p, () => window.__tp.test.v1.scatterWind.scatterWindDebug()))), (v) => v.every((d) => d.length > 0 && d[0].lean > 0), '2: scattered plants lean in it on both pages', 30000);
	await A.page.waitForTimeout(1500);
	h.check(shaderErrors.length === 0, '2: every wind shader compiles ' + JSON.stringify(shaderErrors.slice(0, 2)));

	await h.finish(browser);
});
