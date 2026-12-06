// build-one-call row 15: the lamp of design 3 through the CLAUDE CONNECTOR (fake relay, the agent-rig pattern): the
// person's tab checks the call against the full schema (rig set's items, animate_parts' fields) and runs it as ONE
// undo step; what_can_you_do {tool: "create_objects"} carries the onError table, the limits and the lamp example.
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

	const lamp = await ex('create_objects', {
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
	});
	h.check(!lamp?.error && lamp?.groups?.lamp && lamp?.rig?.length === 1 && lamp?.clip?.clip === 'Nod', '15. the lamp through the connector: one call, groups + rig + clip: ' + short(lamp));
	const tree = await treeOf(A.page, ['base', 'arm', 'shade', 'head', 'lamp']);
	h.check(JSON.stringify(tree) === JSON.stringify(['arm<lamp c0', 'base<lamp c0', 'head<lamp c1', 'lamp<root c0', 'shade<head c0']), '15. the tab holds the lamp tree: ' + short(tree));
	const top = await A.page.evaluate(() => {
		/** @type {any[]} */ let s = [];
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return s.at(-1)?.label ?? null;
	});
	h.check(top === 'AI: build lamp', '15. ONE undo step "AI: build lamp": ' + top);
	const bad = await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'x' }], onError: 'undo' });
	h.check(/onError/.test(JSON.stringify(bad)) && !!bad?.error, '15. an onError word the schema does not know is refused: ' + short(bad));
	await h.finish(browser);
});
