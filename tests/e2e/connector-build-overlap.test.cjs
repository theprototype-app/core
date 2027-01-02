// build-history-tags: TWO BUILDS OVERLAPPING IN ONE TAB, and the person's own edit made while they run. One build of
// each pair fails at its clip (after its objects, groups and rig are in) and is taken back: by the TAG its history
// entries carry, so exactly its own work goes. The other build stays whole, the person's box is never undone, and the
// person's Undo list still walks back and forward cleanly.
//   1  in the tab (the in-app path, no call queue): the failing build opened the batch, the good one folded into it
//   2  in the tab: the good build opened the batch, the failing one folded into it
//   3  through the connector, two apps (Claude g_1 fails, Claude Code g_2 builds)
//   4  through the connector, one app twice (the good build first, the failing one second)
// Counterfactual: on lane/build-one-call 23e16b59d the rollback goes by history position, so it takes the other
// build's entries and the person's box with it (rounds 1 and 2), or the person's box (rounds 3 and 4).
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot -- node tests/e2e/connector-build-overlap.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const PARTS = ['base', 'arm', 'shade', 'head', 'lamp'];
const namesOf = (p) => PARTS.map((n) => p + n);
const rowsOf = (p) => [p + 'arm<' + p + 'lamp c0', p + 'base<' + p + 'lamp c0', p + 'head<' + p + 'lamp c1', p + 'lamp<root c0', p + 'shade<' + p + 'head c0'];
/** the lamp of build-one-call under a name prefix, at x; `bad` = its clip names a part that is not there, so the build
 * fails at its LAST step, after the rig's settle wait (the window the other build and the person's edit land in) */
const lamp = (p, x, bad = false) => ({
	objects: [
		{ kind: 'primitive', primitive: 'Cylinder', name: p + 'base', params: [0.2, 0.2, 0.05], position: [x, 0.025, 0] },
		{ kind: 'primitive', primitive: 'Box', name: p + 'arm', params: [0.05, 0.6, 0.05], position: [x, 0.35, 0] },
		{ kind: 'primitive', primitive: 'Cone', name: p + 'shade', params: [0.15, 0.2], position: [x, 0.7, 0] }
	],
	groups: [
		{ name: p + 'head', members: [p + 'shade'], pivot: [x, 0.65, 0] },
		{ name: p + 'lamp', members: [p + 'base', p + 'arm', p + 'head'] }
	],
	rig: [{ object: p + 'head', kind: 'limit', x: [-40, 40] }],
	clip: { object: p + 'lamp', clip: p + 'Nod', tracks: [{ part: bad ? 'no-such-part' : p + 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [30, 0, 0] }] }], loop: true }
});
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
const hasUuid = (page, uuid) =>
	page.evaluate((uuid) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return !!uuid && !!g?.getObjectByProperty('uuid', uuid);
	}, uuid);
const undoSize = (page) =>
	page.evaluate(() => {
		/** @type {any[]} */ let s = [];
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return s.length;
	});
/** the person at the tab: as soon as the failing build's base is in the scene (the build is inside its rig wait), they
 * add a box of their own from the Add menu's path. Also samples whether both builds had work in the scene at once. */
const startPerson = (page, failBase, goodBase, x) =>
	page.evaluate(
		({ failBase, goodBase, x }) => {
			const t = window.__tp.test.v1;
			/** @type {any} */ let g;
			t.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			const w = (window.__person = { stop: false, box: null, both: false, sawFail: false });
			const tick = () => {
				const f = !!g.getObjectByName(failBase);
				const o = !!g.getObjectByName(goodBase);
				if (f && o) w.both = true;
				if (f && !w.sawFail) {
					w.sawFail = true;
					w.box = t.addObjects.spawnAtPoint('/create Box 0.3 0.3 0.3', [x, 0.15, 2])?.uuid ?? null;
				}
				if (!w.stop) setTimeout(tick, 1);
			};
			setTimeout(tick, 0);
		},
		{ failBase, goodBase, x }
	);
const stopPerson = (page) =>
	page.evaluate(() => {
		window.__person.stop = true;
		return { box: window.__person.box, both: window.__person.both, sawFail: window.__person.sawFail };
	});

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [
			{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] },
			{ id: 'g_2', client: 'Claude Code', app: 'Claude Code', scopes: ['session:read', 'session:edit'] }
		]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const send = (args, grant) => {
		const id = 'o' + ++seq;
		relay.call(id, 'create_objects', args, 'edit', grant);
		return relay.answer(id, 120000).then((a) => (a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' }));
	};
	// warm the lazy chunks (rig, clip) so both builds of a pair start inside one turn of the loop
	const warm = await page.evaluate((a) => window.__tp.test.v1.aiTools.executeAiTool('create_objects', a), lamp('w', -6));
	h.check(!warm?.error, 'premise: a lamp builds in this tab: ' + short(warm));

	/**
	 * one pair: run both builds, the person adds a box meanwhile; then the five checks
	 * @param {string} n the row @param {string} what @param {string} bad the failing build's prefix @param {string} good
	 * @param {(badArgs: any, goodArgs: any) => Promise<{failed: any, built: any}>} run @param {boolean} mustOverlap
	 */
	const pair = async (n, what, bad, good, run, mustOverlap) => {
		console.log('\n=== ' + n + '. ' + what + ' ===');
		const size0 = await undoSize(page);
		const x = Number(n) * 3;
		await startPerson(page, bad + 'base', good + 'base', x);
		const { failed, built } = await run(lamp(bad, x, true), lamp(good, x + 1));
		const person = await stopPerson(page);
		const overlap = person.both ? 'both builds had work in the scene at once' : 'the calls ran one after the other';
		if (mustOverlap) h.check(person.both, n + '. premise: ' + overlap);
		else if (run.failsFirst) console.log('     ' + n + '. ' + overlap + ' (one call queue per tab)');
		h.check(person.sawFail && !!person.box, n + '. premise: the person added a box while the failing build was in the scene: ' + short(person));
		// in the tab the answer is the tool's own; through the connector a failure is an error frame whose message ends with the note
		const whole = failed?.rolledBack === true || /Nothing of this build was kept/.test(String(failed?.error?.message ?? ''));
		h.check(!!failed?.error && whole && failed?.kept === undefined && !/could not be taken back/.test(JSON.stringify(failed)), n + '. the failing build says it was taken back whole: ' + short(failed));
		h.check(JSON.stringify(await treeOf(page, namesOf(bad))) === '[]', n + '. nothing of the failing build is left: ' + short(await treeOf(page, namesOf(bad))));
		h.check(!built?.error && built?.clip?.clip === good + 'Nod' && JSON.stringify(await treeOf(page, namesOf(good))) === JSON.stringify(rowsOf(good)), n + '. the other build is whole (tree, constraint, clip): ' + short(await treeOf(page, namesOf(good))) + ' ' + short(built?.error ?? built?.clip));
		h.check(await hasUuid(page, person.box), n + '. the person\'s own box is still there (their edit was not undone)');
		// the person's Undo list: back to before the pair, then forward again
		const steps = (await undoSize(page)) - size0;
		for (let i = 0; i < steps; i++) await page.evaluate(() => window.__tp.test.v1.history.undo());
		const back = [...(await treeOf(page, [...namesOf(bad), ...namesOf(good)])), ...((await hasUuid(page, person.box)) ? ['box'] : [])];
		h.check(steps >= 1 && JSON.stringify(back) === '[]', n + '. ' + steps + ' Undo step(s) take the good build and the box back: ' + short(back));
		for (let i = 0; i < steps; i++) await page.evaluate(() => window.__tp.test.v1.history.redo());
		const again = await treeOf(page, [...namesOf(bad), ...namesOf(good)]);
		h.check(JSON.stringify(again) === JSON.stringify(rowsOf(good)) && (await hasUuid(page, person.box)), n + '. Redo brings the good build and the box back, and nothing of the failed one: ' + short(again));
	};

	const inTab = (first, second) =>
		page.evaluate(({ first, second }) => Promise.all([window.__tp.test.v1.aiTools.executeAiTool('create_objects', first), window.__tp.test.v1.aiTools.executeAiTool('create_objects', second)]), { first, second });
	await pair('1', 'in the tab: the failing build opened the batch, the good one folded into it', 'f1', 'g1', async (badArgs, goodArgs) => {
		const [failed, built] = await inTab(badArgs, goodArgs);
		return { failed, built };
	}, true);
	await pair('2', 'in the tab: the good build opened the batch, the failing one folded into it', 'f2', 'g2', async (badArgs, goodArgs) => {
		const [built, failed] = await inTab(goodArgs, badArgs);
		return { failed, built };
	}, true);
	const twoApps = async (badArgs, goodArgs) => {
		const [failed, built] = await Promise.all([send(badArgs, 'g_1'), send(goodArgs, 'g_2')]);
		return { failed, built };
	};
	twoApps.failsFirst = true;
	await pair('3', 'the connector, two apps: Claude\'s build fails, Claude Code\'s build stays', 'f3', 'g3', twoApps, false);
	await pair('4', 'the connector, one app twice: its second build fails, its first stays', 'f4', 'g4', async (badArgs, goodArgs) => {
		const [built, failed] = await Promise.all([send(goodArgs, 'g_1'), send(badArgs, 'g_1')]);
		return { failed, built };
	}, false);
	await h.finish(browser);
});
