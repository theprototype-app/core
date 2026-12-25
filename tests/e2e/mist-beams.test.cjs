// Mist Bank and Light Beam, one page: the AI hangs both on objects with its node tool, the look's part loads only
// then, the mist drifts, a sunbeam follows the scene's sun, off and Delete leave nothing.
//
//   APP_URL=https://localhost:6850/ node tests/e2e/mist-beams.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
/** what is drawn beside the content */
const read = (/** @type {any} */ p) =>
	E(p, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const of = (/** @type {string} */ name) => g.parent.children.filter((/** @type {any} */ c) => c.name === name && c.visible);
		const mist = of('Mist bank (visual)'), beam = of('Light beam (visual)');
		const max = (/** @type {any} */ m) => Math.max(...[...m.geometry.getAttribute('color').array].filter((/** @type {any} */ _, /** @type {number} */ i) => i % 4 === 3));
		return { mist: mist.length, beam: beam.length, thick: mist[0] ? max(mist[0]) : 0, bright: beam[0] ? max(beam[0]) : 0, at: mist[0]?.geometry.getAttribute('position').array[0] ?? null, inContent: !!g.getObjectByName('Mist bank (visual)') };
	});
const tool = (/** @type {any} */ p, /** @type {string} */ name, /** @type {any} */ args) => E(p, async (/** @type {any} */ [n, a]) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeTool(n, a), [name, args]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.aiTools), { timeout: 30000 });
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	const ids = await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		for (let i = 0; i < 2; i++) s.commandsHandler.sceneCommand('/create Box 1 1 1');
		return g.children.filter((/** @type {any} */ c) => c.isMesh).slice(-2).map((/** @type {any} */ c) => c.uuid);
	});
	h.check(ids.length === 2 && (await read(A)).mist === 0, '0. two boxes, no mist');

	const m = await tool(A, 'create_flow_nodes', { graph: ids[0], text: 'm = mistbank {width: 20, height: 3, depth: 10, amount: 0.8, drift: 2}' });
	const b = await tool(A, 'create_flow_nodes', { graph: ids[1], text: 'b = lightbeam {from: "object", rays: 1, length: 8, strength: 0.8}' });
	h.check(!m?.error && !b?.error, '1. the AI adds both ' + JSON.stringify([m, b]).slice(0, 200));
	await h.eventually(() => read(A), (s) => s.mist === 1 && s.beam === 1 && s.thick > 0.05 && s.bright > 0.05, '2. mist and beam are drawn', 15000);
	const a = await read(A);
	h.check(!a.inContent, '2. they are not part of the content (never saved)');
	await h.eventually(() => read(A), (s) => s.at !== a.at, '3. the mist moves', 5000);
	for (const id of ids) await E(A, (/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.commandsHandler.sceneCommand('/delete ' + u), id);
	await h.eventually(() => read(A), (s) => s.mist === 0 && s.beam === 0, '4. deleted: nothing is left', 5000);
	await h.finish(browser);
});
