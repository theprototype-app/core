// 141.9892 — TOGGLE ANIMATION ON A TAG / GROUP / NAME SELECTOR.
//   A Toggle Animation wired into a MANY-target Object Selector (102b-flows) must open and close
//   EVERY member, each between its OWN poses, while a plain one-object selector keeps the 78 F3
//   behaviour (hover-toggle-nodes covers that half on two peers).
//   §1 a tag selector: toggle opens all three tagged hinges (and not the untagged box), toggle
//      again closes all three; the set moves as ONE door, so opened / closed pulse once per move.
//   §2 a name selector (glob) over the same three: the same, on a second node.
//   §3 captured poses on a set are each member's OFFSET from pose 0, not one absolute place.
//
//   APP_URL=https://localhost:7814/ node tests/e2e/toggle-anim-selectors.test.cjs
const h = require('./helpers.cjs');

const QUARTER = Math.PI / 2;
const now = (page) => page.evaluate(() => (Date.now() % 86400000) / 1000);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 720 } }
	});

	const ids = await A.page.evaluate(() => {
		const S = window.__tp.test.v1;
		let g;
		const make = (name, x) => {
			S.commandsHandler.sceneCommand('/create box');
			S.objectsGroup.subscribe((v) => (g = v))();
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.position.set(x, 0.5, 0);
			o.rotation.set(0, 0.3 * x, 0);
			o.updateMatrixWorld(true);
			return o.uuid;
		};
		const out = {
			hinges: [make('Hinge 1', -3), make('Hinge 2', 0), make('Hinge 3', 3)],
			box: make('Plain box', 6)
		};
		S.objectActions.deselectObject();
		return out;
	});
	await A.page.evaluate(() => import('/src/lib/selectorPick.js').then((m) => m.loadSelectorCore()));
	await A.page.evaluate(() => import('/src/lib/objectTags.js'));
	await A.page.evaluate(
		(hinges) => import('/src/lib/objectTags.js').then((m) => m.addTag(hinges, 'Hinge')),
		ids.hinges
	);

	const poseOf = (uuids) =>
		A.page.evaluate((us) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return us.map((u) => {
				const o = g.getObjectByProperty('uuid', u);
				return o
					? { p: o.position.toArray().map((n) => +n.toFixed(3)), ry: +o.rotation.y.toFixed(3) }
					: null;
			});
		}, uuids);
	const all = ids.hinges.concat(ids.box);
	const before = await poseOf(all);
	const tags = await A.page.evaluate((us) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return us.map((u) => g.getObjectByProperty('uuid', u)?.userData?.tags ?? null);
	}, all);
	h.check(
		JSON.stringify(tags) === JSON.stringify([['Hinge'], ['Hinge'], ['Hinge'], null]),
		'premise: three hinges carry the tag, the box none ' + JSON.stringify(tags)
	);

	const build = (selData, poses) =>
		A.page.evaluate(
			({ selData, poses }) => {
				const S = window.__tp.test.v1;
				const N = (id, type, data, x = 0, y = 0) => ({
					id,
					type,
					position: { x, y },
					data: { label: id, type, ...data }
				});
				const nodes = [
					N('kToggle', 'keypress', { code: 'KeyO', edge: 'down', pulse: 0.3 }, 0, 0),
					N(
						'door',
						'toggleanim',
						{
							duration: 0.4,
							ease: 'smooth',
							interrupt: 'reverse',
							autoClose: 0,
							...(poses ? { poses } : {})
						},
						260,
						0
					),
					N('sel', 'objectselector', selData, 520, 0),
					N('cOpened', 'counter', { op: 'up', step: 1 }, 520, 160),
					N('cClosed', 'counter', { op: 'up', step: 1 }, 520, 260)
				];
				const E = (id, source, target, targetHandle, sourceHandle) => ({
					id,
					source,
					target,
					...(targetHandle ? { targetHandle } : {}),
					...(sourceHandle ? { sourceHandle } : {})
				});
				const edges = [
					E('e1', 'kToggle', 'door', 'trigger'),
					E('e2', 'door', 'sel'),
					E('e3', 'door', 'cOpened', 'pulse', 'opened'),
					E('e4', 'door', 'cClosed', 'pulse', 'closed')
				];
				S.flowGraphs.update((g) => ({ ...g, scene: { nodes, edges } }));
				S.flowNodes.set(nodes);
				S.flowEdges.set(edges);
			},
			{ selData, poses }
		);
	const clear = () =>
		A.page.evaluate(() => {
			const S = window.__tp.test.v1;
			S.flowGraphs.update((g) => ({ ...g, scene: { nodes: [], edges: [] } }));
			S.flowNodes.set([]);
			S.flowEdges.set([]);
		});
	const counts = () =>
		A.page.evaluate(() => {
			let t;
			window.__tp.test.v1.flowTriggers.subscribe((v) => (t = v))();
			return { opened: t.cOpened?.count ?? 0, closed: t.cClosed?.count ?? 0 };
		});
	const toggle = async () => {
		const t = await now(A.page);
		await A.page.evaluate(
			(t) => window.__tp.test.v1.flowRuntime.applyNodeTrigger('kToggle', t, true),
			t
		);
	};
	const near = (a, b) => Math.abs(a - b) < 0.02;

	/** one selector shape: toggle -> all open (and the box not), toggle -> all closed */
	const round = async (tag, selData) => {
		const c0 = await counts(); // the trigger log outlives a cleared graph: count from here
		const delta = async () => {
			const c = await counts();
			return { opened: c.opened - c0.opened, closed: c.closed - c0.closed };
		};
		await build(selData, null);
		await A.page.waitForTimeout(800);
		const rest = await poseOf(all);
		h.check(
			rest.every((r, i) => near(r.ry, before[i].ry)),
			`${tag}: at rest every object stands at its own pose ${JSON.stringify(rest)}`
		);
		await toggle();
		await h.eventually(
			() => poseOf(all),
			(r) => r.slice(0, 3).every((x, i) => near(x.ry, before[i].ry + QUARTER)),
			`${tag}: one toggle opens EVERY tagged hinge (each +90 deg from its own rotation)`,
			6000
		);
		const o = await poseOf(all);
		h.check(
			near(o[3].ry, before[3].ry),
			`${tag}: the untagged box does not move (${o[3].ry} vs ${before[3].ry})`
		);
		h.check(
			o.slice(0, 3).every((x, i) => JSON.stringify(x.p) === JSON.stringify(before[i].p)),
			`${tag}: each hinge keeps its own position ${JSON.stringify(o.map((x) => x.p))}`
		);
		await h.eventually(
			delta,
			(c) => c.opened === 1,
			`${tag}: "opened" pulses once for the set (it moves as one door)`,
			4000
		);
		await toggle();
		await h.eventually(
			() => poseOf(all),
			(r) => r.slice(0, 3).every((x, i) => near(x.ry, before[i].ry)),
			`${tag}: the next toggle closes EVERY tagged hinge`,
			6000
		);
		await h.eventually(
			delta,
			(c) => c.closed === 1,
			`${tag}: "closed" pulses once for the set`,
			4000
		);
		await clear();
		await A.page.waitForTimeout(600);
	};

	console.log('\n=== §1 tag selector ===');
	await round('tag', { pick: 'tag', match: 'hinge' });
	console.log('\n=== §2 name selector ===');
	await round('name', { pick: 'name', match: 'Hinge *' });

	console.log('\n=== §3 captured poses on a set are offsets from pose 0 ===');
	// poses captured on Hinge 2 (the card's Set): closed where it stands, open = lifted 1 m and turned 90 deg
	const b2 = before[1];
	const poses = [
		{ name: 'closed', p: b2.p, r: [0, b2.ry, 0], s: [1, 1, 1] },
		{ name: 'open', p: [b2.p[0], b2.p[1] + 1, b2.p[2]], r: [0, b2.ry + QUARTER, 0], s: [1, 1, 1] }
	];
	await build({ pick: 'tag', match: 'hinge' }, poses);
	await A.page.waitForTimeout(800);
	const rest3 = await poseOf(all);
	h.check(
		rest3
			.slice(0, 3)
			.every(
				(x, i) => JSON.stringify(x.p) === JSON.stringify(before[i].p) && near(x.ry, before[i].ry)
			),
		`§3: at rest no member jumps onto Hinge 2's captured pose ${JSON.stringify(rest3)}`
	);
	await toggle();
	await h.eventually(
		() => poseOf(all),
		(r) =>
			r
				.slice(0, 3)
				.every(
					(x, i) =>
						near(x.p[0], before[i].p[0]) &&
						near(x.p[1], before[i].p[1] + 1) &&
						near(x.ry, before[i].ry + QUARTER)
				),
		'§3: open moves each member by the captured offset (up 1 m, +90 deg) from its own place',
		6000
	);
	await toggle();
	await h.eventually(
		() => poseOf(all),
		(r) => r.slice(0, 3).every((x, i) => near(x.p[1], before[i].p[1]) && near(x.ry, before[i].ry)),
		'§3: close brings every member back to its own place',
		6000
	);
	await clear();

	h.check(h.pageErrors(A).length === 0, 'no page error');
	await h.finish(browser);
});
