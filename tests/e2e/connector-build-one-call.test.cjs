// build-one-call row 15: the lamp of design 3 through the CLAUDE CONNECTOR (fake relay, the agent-rig pattern): the
// person's tab checks the call against the full schema (rig set's items, animate_parts' fields) and runs it as ONE
// undo step; what_can_you_do {tool: "create_objects"} carries the onError table, the limits and the lamp example.
// Also rows 6 / 7 on the person's side: an in-tab build is ONE step "AI: build lamp" (Undo / Redo whole) and the batch
// window around the clip write is measured (aiTools.buildWindow).
// Counterfactual: on origin/main f7ea18d85 the call makes three loose objects (no group, no constraint, no clip).
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/connector-build-one-call.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const short = (v) => JSON.stringify(v ?? null).slice(0, 360);
const treeOf = (page, names) =>
	page.evaluate((names) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		/** @type {string[]} */
		const out = [];
		g?.traverse((/** @type {any} */ o) => {
			if (o !== g && names.includes(o.name)) out.push(o.name + '<' + (o.parent === g ? 'root' : o.parent.name) + ' c' + (o.userData.constraints?.length ?? 0));
		});
		return out.sort();
	}, names);

const NAMES = ['base', 'arm', 'shade', 'head', 'lamp'];
const LAMP_ROWS = ['arm<lamp c0', 'base<lamp c0', 'head<lamp c1', 'lamp<root c0', 'shade<head c0'];
const LAMP = {
	objects: [
		{ kind: 'primitive', primitive: 'Cylinder', name: 'base', params: [0.2, 0.2, 0.05], position: [0, 0.025, 0] },
		{ kind: 'primitive', primitive: 'Box', name: 'arm', params: [0.05, 0.6, 0.05], position: [0, 0.35, 0] },
		{ kind: 'primitive', primitive: 'Cone', name: 'shade', params: [0.15, 0.2], position: [0, 0.7, 0] }
	],
	groups: [
		{ name: 'head', members: ['shade'], pivot: [0, 0.65, 0] },
		{ name: 'lamp', members: ['base', 'arm', 'head'] }
	],
	rig: [{ object: 'head', kind: 'limit', x: [-40, 40] }],
	clip: { object: 'lamp', clip: 'Nod', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [30, 0, 0] }] }], loop: true }
};
/** the person's Undo list @param {any} page */
const undoTop = (page) =>
	page.evaluate(() => {
		/** @type {any[]} */ let s = [];
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return { size: s.length, label: s.at(-1)?.label ?? null, kind: s.at(-1)?.kind ?? null };
	});

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};

	const help = await ex('what_can_you_do', { tool: 'create_objects' }, 'read');
	const text = String(help?.help ?? '');
	h.check(/A WHOLE BUILD IN ONE CALL/.test(text) && /onError/.test(text) && /rollback/.test(text) && /stop = /.test(text) && /skip = /.test(text), '15. what_can_you_do {tool: "create_objects"} carries the onError table');
	h.check(/200 objects, 50 groups nested 8 deep, 32 constraints/.test(text) && /A desk lamp that nods/.test(text) && !/recipe/i.test(text.slice(text.indexOf('A WHOLE BUILD'))), '15. ... the limits and the lamp example (never the word recipe)');
	h.check(['groups', 'rig', 'clip', 'onError'].every((k) => help?.fields?.properties?.[k]), '15. ... and the fine fields: ' + short(Object.keys(help?.fields?.properties ?? {})));

	const undo0 = await undoTop(A.page);
	const lamp = await ex('create_objects', LAMP);
	const undo1 = await undoTop(A.page);
	h.check(!lamp?.error && lamp?.groups?.lamp && lamp?.rig?.length === 1 && lamp?.clip?.clip === 'Nod', '15. the lamp through the connector: one call, groups + rig + clip: ' + short(lamp));
	const tree = await treeOf(A.page, NAMES);
	h.check(JSON.stringify(tree) === JSON.stringify(LAMP_ROWS), '15. the tab holds the lamp tree: ' + short(tree));
	h.check(undo1.size === undo0.size + 1, '15. through the connector the build folds into the connector call\'s ONE undo step (' + undo1.label + ')');

	// row 7 (the person's side) and the open-batch window: the in-app tab path, where no batch is open around the call
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check(JSON.stringify(await treeOf(A.page, NAMES)) === '[]', '7. one Undo takes the whole connector build back');
	const lamp2 = await A.page.evaluate((a) => window.__tp.test.v1.aiTools.executeAiTool('create_objects', a), LAMP);
	const undo2 = await undoTop(A.page);
	const win = await A.page.evaluate(() => window.__tp.test.v1.aiTools.buildWindow());
	console.log('     open-batch window (in-tab build): ' + JSON.stringify(win));
	h.check(!lamp2?.error && undo2.size === undo0.size + 1 && undo2.label === 'AI: build lamp' && undo2.kind === 'aibatch', '7. in the tab the build is ONE step "AI: build lamp" on the person\'s Undo list: ' + short(undo2));
	h.check(win?.ownBatch === true && win.batchMs >= win.wireMs && win.batchMs - win.wireMs >= win.clipMs - 1, '6. the build opened its own batch: open ' + win?.batchMs + ' ms, objects + groups + rig in one wire envelope ' + win?.wireMs + ' ms, clip write ' + win?.clipMs + ' ms');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check(JSON.stringify(await treeOf(A.page, NAMES)) === '[]' && (await undoTop(A.page)).size === undo0.size, '7. one Ctrl+Z (Undo) takes the whole build back');
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	h.check(JSON.stringify(await treeOf(A.page, NAMES)) === JSON.stringify(LAMP_ROWS), '7. one Redo brings the whole build back: ' + short(await treeOf(A.page, NAMES)));
	const bad = await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'x' }], onError: 'undo' });
	h.check(/onError/.test(JSON.stringify(bad)) && !!bad?.error, '15. an onError word the schema does not know is refused: ' + short(bad));
	await h.finish(browser);
});
