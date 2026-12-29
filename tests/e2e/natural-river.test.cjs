// A river with the natural look, one page: the AI's `water` tool (kind river) makes it, the look's part loads
// only then, its layers move on the clock, the Inspector's record change rebuilds it, and Delete leaves nothing.
//
//   APP_URL=https://localhost:6850/ node tests/e2e/natural-river.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
/** what is drawn: the visual group beside the content */
const read = (/** @type {any} */ p) =>
	E(p, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const water = g.parent.children.filter((/** @type {any} */ c) => c.name === 'Flow water (visual)');
		const kids = water[0]?.children ?? [];
		const cloud = kids.find((/** @type {any} */ c) => c.name === 'Flow spray (visual)');
		return {
			groups: water.length,
			layers: kids.filter((/** @type {any} */ c) => c.isMesh && c !== cloud).map((/** @type {any} */ c) => c.name.split(' ')[1]),
			spray: cloud ? cloud.geometry.getAttribute('position').count / 4 : 0,
			seen: cloud ? [...cloud.geometry.getAttribute('color').array].filter((v, i) => i % 16 === 3 && v > 0.01).length : 0,
			offset: kids.find((/** @type {any} */ c) => c.name === 'Flow foam (visual)')?.material.map.offset.y ?? null,
			inContent: !!g.getObjectByName('Flow water (visual)')
		};
	});
const tool = (/** @type {any} */ p, /** @type {any} */ args) => E(p, async (/** @type {any} */ a) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool('water', a), args);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.aiTools), { timeout: 30000 });
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	h.check((await read(A)).groups === 0, '0. an empty scene has no water');

	const r = await tool(A, { kind: 'river', path: [[-40, 30, -40], [-5, 29, -40], [-3, 4, -40], [40, 3, -30]], width: 12, speed: 3 });
	const made = r?.created?.[0];
	h.check(!!made && made.falls.length === 1 && made.falls[0].drop > 20, '1. the AI makes a river with one fall ' + JSON.stringify(r).slice(0, 200));
	await h.eventually(() => read(A), (s) => s.groups === 1 && s.layers.join() === 'body,sheet,foam,banks,froth,falls,veil,boil,wet,stones' && s.spray > 5 && s.seen > 3, '2. water, foam, strands and spray are drawn', 15000);
	const a = await read(A);
	h.check(!a.inContent, '2. they are not part of the content (never saved)');
	await h.eventually(() => read(A), (s) => s.offset !== a.offset, '3. it moves', 5000);

	await tool(A, { uuid: made.uuid, spray: 0 });
	await h.eventually(() => read(A), (s) => s.groups === 1 && s.spray === 0, '4. spray 0: the cloud is gone, still one river', 5000);
	await E(A, (/** @type {string} */ id) => /** @type {any} */ (window).__tp.test.v1.objectActions.deleteObjectsByUuid([id]), made.uuid);
	await h.eventually(() => read(A), (s) => s.groups === 0, '5. deleted: nothing is left', 5000);
	await h.finish(browser);
});
