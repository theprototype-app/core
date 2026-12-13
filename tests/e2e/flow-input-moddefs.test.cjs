// Roadmap #13 H2 + H3.
//   H2  a `run` given as text in provides.nodes: the hello module seeds a code-editable custom node
//       (mod-hello-bobble) that drives objects like any custom node; reseeding
//       never clobbers a user-edited def.
//   H3  Key Press node: a real keydown pulses the node (replicated trigger) and
//       its pulse drives a wired consumer; holding keeps the output high.
const h = require('./helpers.cjs');

h.run(async () => {
	// GPU_ARGS IS LOAD-BEARING for H3, and this suite went without it for a long time.
	// The held-key output is kept high by a re-stamp that fires once per flow tick when
	// `time - last > pulse * 0.66` (0.264s for this node). MEASURED on a software-rendered
	// page: 6 rAF frames/s, so the re-stamp lands every 0.43-0.51s against a 0.4s pulse
	// window — the read is a COIN FLIP, and it came up both ways on two different trees
	// with byte-identical numbers. With the GPU args: 61 frames/s, a 0.267s gap, and 15 of
	// 15 samples read 1. An assertion about a rate must run at a real frame rate or it is
	// measuring the host scheduler.
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');

	// --- H2: module def seeded -------------------------------------------------
	const def = await A.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.customNodeDefs.subscribe((d) => r(d.find((x) => x.id === 'mod-hello-bobble') ?? null))())
	);
	h.check(!!def && /position\.y/.test(def.code), 'H2: the hello module put its Bobble entry in the palette list');

	// NODE-06: the entry is a palette TEMPLATE. Placing it writes a code node that owns its node({...})
	// text (what Nodes.svelte's addCustomNode does), here in an OBJECT graph with the implicit owner (H1+H2)
	const uuid = await A.page.evaluate(async (def) => {
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const box = g.children[g.children.length - 1];
		window.__tp.test.v1.flowGraphsCtl.createObjectGraph(box.uuid);
		window.__tp.test.v1.nodesHandler.createFlowNode(
			{ id: 'bob-1', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', label: def.name, code: customModuleText(def), height: 1, speed: 3 } },
			box.uuid
		);
		return box.uuid;
	}, def);
	await h.eventually(
		() => A.page.evaluate((id) => window.__tp.test.v1.flowRuntime.isAnimatedTarget(id), uuid),
		(v) => v === true,
		'H2+H1: a node made from the module\'s entry animates its graph owner implicitly',
		20000
	);
	const y = (id) => A.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.getObjectByProperty('uuid', id)?.position.y))()), id);
	await h.eventually(async () => { const y1 = await y(uuid); await A.page.waitForTimeout(300); return (await y(uuid)) !== y1; }, (v) => v === true, 'H2: the placed node bobs the object (its code runs with the controls in data)', 20000);
	// the node owns its text: the scene needs no module for it, and the palette entry is not in the save
	const saved = await A.page.evaluate(() => {
		const p = window.__tp.test.v1.sessions.buildSessionPayload();
		return { nodeDefs: 'nodeDefs' in p, modules: JSON.stringify(p.modules ?? null) };
	});
	h.check(saved.nodeDefs === false, 'H2: the save carries no nodeDefs key');
	h.check(!saved.modules.includes('hello'), 'H2: the placed node does not make the scene need the hello module (' + saved.modules + ')');

	// --- H3: Key Press node -----------------------------------------------------
	await A.page.evaluate(() => {
		const nh = window.__tp.test.v1.nodesHandler;
		nh.createFlowNode({ id: 'key-r', type: 'keypress', position: { x: 0, y: 0 }, data: { type: 'keypress', code: 'KeyR', pulse: 0.4 } }, 'scene');
	});
	await A.page.waitForTimeout(300);
	// focus the canvas area (not a text field) and press R
	await A.page.mouse.click(400, 400);
	await A.page.keyboard.down('r');
	await h.eventually(
		() =>
			A.page.evaluate(
				() => new Promise((r) => window.__tp.test.v1.flowValues.subscribe((v) => r(v['key-r']))())
			),
		(v) => v === 1,
		'H3: pressing R pulses the Key Press node (output 1)'
	);
	// held: stays 1 well past a single pulse window
	await A.page.waitForTimeout(900);
	const stillHeld = await A.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.flowValues.subscribe((v) => r(v['key-r']))())
	);
	h.check(stillHeld === 1, 'H3: holding the key keeps the output high (re-pulse)');
	await A.page.keyboard.up('r');
	await h.eventually(
		() =>
			A.page.evaluate(
				() => new Promise((r) => window.__tp.test.v1.flowValues.subscribe((v) => r(v['key-r']))())
			),
		(v) => v === 0,
		'H3: releasing the key drops the output after the pulse expires'
	);

	// --- Flow Input: changing the type resets the fallback to a typed default --
	await A.page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const box = g.children[g.children.length - 1];
		window.__tp.test.v1.nodesHandler.createFlowNode(
			{ id: 'fi-typed', type: 'flowinput', position: { x: 300, y: 200 }, data: { type: 'flowinput', label: 'Flow Input', name: 'val', vtype: 'number', fallback: 7 } },
			box.uuid
		);
		window.__tp.test.v1.flowGraphClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(box.uuid);
	});
	await A.page.waitForTimeout(600);
	await A.page.locator('[data-id="fi-typed"] select').selectOption('color');
	await A.page.waitForTimeout(300);
	const typed = await A.page.evaluate(
		() => new Promise((r) =>
			window.__tp.test.v1.flowGraphs.subscribe((g) => {
				for (const graph of Object.values(g)) {
					const n = graph.nodes.find((x) => x.id === 'fi-typed');
					if (n) return r({ vtype: n.data.vtype, fallback: n.data.fallback });
				}
				r(null);
			})()
		)
	);
	h.check(typed?.vtype === 'color' && typed?.fallback === '#ffffff', 'Flow Input type change resets the fallback to a typed default');

	await h.finish(browser);
});
