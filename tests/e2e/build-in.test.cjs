// BUILD IN (src/lib/buildIn.js): the loading hologram on demand, from a flow node.
//   1. on a group: halfway the lower pieces are drawn, the upper ones are not and blocks stand there; the
//      objects themselves (visible, layers, the saved JSON, undo) are untouched all along; at the end every
//      piece is drawn again, no block is left and the output fired once
//   2. the Preview button on the card builds with no trigger
//   3. leaving Play halfway puts everything back at once
//   4. a Timeline playhead (what a rendered video poses frame by frame) builds through On Sequence Event, and
//      the same moment is the same frame
//   5. a second person who joins in the MIDDLE of a build sees the same pieces standing, and the same end
//
//   APP_URL=https://localhost:<port>/ node tests/e2e/build-in.test.cjs
const h = require('./helpers.cjs');

/** pieces drawn since the last look, the build's own numbers and the scene's state @param {any} page */
const look = (page) =>
	page.evaluate(async () => {
		const S = window.__tp.test.v1;
		let g;
		S.objectsGroup.subscribe((v) => (g = v))();
		const pieces = [0, 1, 2, 3].map((i) => g.getObjectByName('Piece' + i));
		// "drawn" is the renderer's own word: it calls onBeforeRender on exactly what it draws
		const drawn = [0, 0, 0, 0];
		pieces.forEach((p, i) => (p.onBeforeRender = () => drawn[i]++));
		let frames = 0;
		await new Promise((done) => {
			const step = () => (++frames > 3 ? done(null) : requestAnimationFrame(step));
			requestAnimationFrame(step);
		});
		pieces.forEach((p) => delete p.onBeforeRender);
		const s = S.buildIn.buildInStats();
		return {
			drawn: drawn.map((n) => n > 0),
			blocks: s.blocks,
			calls: s.drawCalls,
			build: s.builds[0] ?? null,
			untouched: pieces.every((p) => p.visible && p.layers.mask === 1)
		};
	});

/** the whole scene as a save would write it, and the undo depth @param {any} page */
const saved = (page) =>
	page.evaluate(() => {
		const S = window.__tp.test.v1;
		let g, u;
		S.objectsGroup.subscribe((v) => (g = v))();
		S.history.undoStack.subscribe((v) => (u = v.length))();
		const { object } = g.toJSON();
		return JSON.stringify([object, u]);
	});

const press = (page) => page.evaluate(() => window.__tp.test.v1.flowRuntime.applyNodeTrigger('go', (Date.now() % 86400000) / 1000, true));
const setNode = (page, patch) => page.evaluate((p) => window.__tp.test.v1.nodesHandler.setNodeData('build', p), patch);
const finished = (page) =>
	page.evaluate(() => {
		let t;
		window.__tp.test.v1.flowTriggers.subscribe((v) => (t = v))();
		return t.count?.count ?? 0;
	});
const ALL = JSON.stringify([true, true, true, true]);
const idle = (r) => !r.build && r.blocks === 0 && JSON.stringify(r.drawn) === ALL;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;

	await page.evaluate(() => {
		const S = window.__tp.test.v1;
		let g;
		S.commandsHandler.sceneCommand('/clear all');
		S.objectsGroup.subscribe((v) => (g = v))();
		const made = [0, 1, 2, 3].map((i) => {
			const had = new Set(g.children.map((c) => c.uuid));
			S.commandsHandler.sceneCommand('/create box');
			const o = g.children.find((c) => !had.has(c.uuid));
			o.name = 'Piece' + i;
			o.position.set(0, 0.5 + i, 0);
			o.updateMatrixWorld(true);
			return o.uuid;
		});
		S.objectActions.applySelectionSet(made);
		const group = S.objectActions.groupSelection();
		S.objectActions.deselectObject();
		const N = (id, type, data, x) => ({ id, type, position: { x, y: 0 }, data: { label: id, type, ...data } });
		const E = (source, target, handle) => ({ id: `e-${source}-${target}.${handle}`, source, target, targetHandle: handle });
		const nodes = [
			N('go', 'keypress', { code: 'KeyO', edge: 'down', pulse: 0.3 }, 0),
			N('cue', 'onseqevent', { sequence: '', event: 'reveal' }, 0),
			N('build', 'buildin', { what: 'object', seconds: 16, order: 'ground up', target: group }, 260),
			N('count', 'counter', { op: 'up', step: 1 }, 520)
		];
		nodes[1].position.y = 200;
		const edges = [E('go', 'build', 'trigger'), E('cue', 'build', 'trigger'), E('build', 'count', 'pulse')];
		S.flowGraphs.update((all) => ({ ...all, scene: { nodes, edges } }));
		S.flowNodes.set(nodes);
		S.flowEdges.set(edges);
	});
	await page.waitForTimeout(1500); // the node loads its lazy half; the pieces settle

	console.log('\n=== 1. a group, halfway and at the end ===');
	const rest = await look(page);
	h.check(idle(rest), 'premise: at rest all four pieces are drawn and nothing builds ' + JSON.stringify(rest));
	const before = await saved(page);
	await press(page);
	/** @type {any} */ let mid;
	await h.eventually(async () => (mid = await look(page)), (r) => r.build?.waiting === 2 && r.drawn.filter(Boolean).length === 2, 'halfway two pieces stand and two do not', 25000);
	h.check(mid.drawn[0] && !mid.drawn[3], 'the lowest stands first, the highest waits ' + JSON.stringify(mid.drawn));
	h.check(mid.blocks === mid.build?.waiting && mid.calls === 1, `the waiting ones are blocks, in one draw call (${mid.blocks}, ${mid.calls})`);
	h.check(mid.untouched, 'between frames every piece is visible on its own layer');
	h.check((await saved(page)) === before, 'a save in the middle writes the same scene, and undo has no new step');
	await h.eventually(() => look(page), idle, 'at the end all four are drawn and no block is left', 30000);
	h.check((await saved(page)) === before, 'the scene is exactly as before');
	await h.eventually(() => finished(page), (n) => n === 1, 'the output fired once', 4000);

	console.log('\n=== 2. Preview ===');
	await page.locator('p[title="Node editor (N)"]').click();
	await page.locator('.build-in-preview').waitFor({ state: 'attached', timeout: 20000 });
	await page.locator('.build-in-preview').dispatchEvent('click');
	await h.eventually(() => look(page), (r) => r.blocks > 0, 'Preview builds with no trigger', 6000);
	await h.eventually(() => look(page), idle, 'and ends by itself', 30000);
	h.check((await finished(page)) === 1, 'Preview fires nothing');
	await page.locator('p[title="Node editor (N)"]').click(); // closed again: Play and the joiner need the view

	console.log('\n=== 3. Stop halfway ===');
	await setNode(page, { seconds: 60 });
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
	await h.eventually(() => h.t(page).get('isLocked'), (v) => v === true, 'premise: in Play', 15000);
	await press(page);
	await h.eventually(() => look(page), (r) => r.build?.waiting === 4 && r.blocks === 4, 'it builds in Play', 8000);
	h.check(await h.leavePlay(A), 'premise: Play was left');
	await h.eventually(() => look(page), idle, 'leaving Play puts everything back', 5000);

	console.log('\n=== 4. a Timeline playhead ===');
	await setNode(page, { seconds: 16 });
	const seq = await page.evaluate(() => {
		const sq = window.__tp.test.v1.sequences;
		const id = sq.createSequence('Reveal', { duration: 20 });
		sq.addItem(id, sq.addTrack(id, 'event'), { t: 1, name: 'reveal' });
		return id;
	});
	const at = async (t) => {
		await page.evaluate(({ seq, t }) => window.__tp.test.v1.sequencePlayer.scrubSequence(seq, t), { seq, t });
		await page.waitForTimeout(400);
		const r = await look(page);
		return JSON.stringify([r.drawn, r.blocks, r.build?.elapsed ?? null]);
	};
	h.check(JSON.parse(await at(0.5))[1] === 0, 'before the event nothing builds');
	const first = await at(10);
	h.check(JSON.parse(first)[2] === 9 && JSON.parse(first)[1] === 2, 'nine seconds past it the build is halfway ' + first);
	h.check((await at(6)) !== first, 'another moment is another frame');
	h.check((await at(10)) === first, 'the same moment is the same frame');
	await page.evaluate(() => window.__tp.test.v1.sequencePlayer.releaseScrub());
	await h.eventually(() => look(page), idle, 'letting go of the playhead puts everything back', 5000);

	console.log('\n=== 5. a second person, joining in the middle ===');
	await setNode(page, { seconds: 120 });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 720 } } });
	await press(page);
	await h.connect(B, A);
	await h.eventually(
		() => B.page.evaluate(() => {
			let g, n;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			window.__tp.test.v1.flowNodes.subscribe((v) => (n = v))();
			return !!g.getObjectByName('Piece3') && n.some((x) => x.id === 'build');
		}),
		(v) => v === true,
		'premise: B holds the pieces and the graph',
		30000
	);
	await h.eventually(() => look(B.page), (r) => !!r.build && r.blocks > 0, 'B is in the middle of the same build', 15000);
	const [a, b] = await Promise.all([look(page), look(B.page)]);
	h.check(!!a.build && !!b.build && Math.abs(a.build.elapsed - b.build.elapsed) < 1.5, `at the same moment (${a.build?.elapsed} s and ${b.build?.elapsed} s)`);
	h.check(!!a.build && a.build.elapsed > 5, `premise: B arrived well after the start (${a.build?.elapsed} s)`);
	// a shorter build: both see it run and end (the two pages draw in turns, so the picture is polled)
	await setNode(page, { seconds: 20 });
	await h.eventually(() => B.page.evaluate(() => window.__tp.test.v1.buildIn.buildInStats().builds.length), (n) => n === 0, 'premise: the long build is over for B', 60000);
	await press(page);
	await h.eventually(() => look(B.page), (r) => r.build?.waiting === 2 && r.drawn[0] && !r.drawn[3], 'B sees the lower half standing, the upper half as blocks', 30000);
	await h.eventually(() => look(B.page), idle, 'B ends with every piece drawn', 40000);
	await h.eventually(() => look(page), idle, 'and so does A', 10000);

	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, 'no page error');
	await h.finish(browser);
});
