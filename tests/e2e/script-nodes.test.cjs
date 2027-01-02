// Phase 32: script nodes run + live-edit + error badges; a custom node (a code node with controls) runs, is edited, late-joins.
const h = require('./helpers.cjs');

const objState = (page, uuid) =>
	page.evaluate(
		(uuid) =>
			new Promise((resolve) => {
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', uuid);
					resolve(o ? { x: o.position.x, y: o.position.y, ry: o.rotation.y } : null);
				})();
			}),
		uuid
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	const uuid = await A.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		return new Promise((resolve) =>
			window.__tp.test.v1.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1].uuid))()
		);
	});
	await A.page.evaluate((uuid) => {
		const nodes = [
			{
				id: 'sc1',
				type: 'script',
				position: { x: 0, y: 0 },
				data: { type: 'script', code: 'object.position.x = base.pos[0] + Math.sin(time * 3);' },
				class: 'w-[150px]'
			},
			{
				id: 'sel1',
				type: 'objectselector',
				position: { x: 300, y: 0 },
				data: { type: 'objectselector', selected: uuid },
				class: 'w-[150px]'
			}
		];
		const edge = { id: 'e1', source: 'sc1', target: 'sel1' };
		window.__tp.test.v1.flowNodes.set(nodes);
		window.__tp.test.v1.flowEdges.set([edge]);
		return new Promise((resolve) => {
			window.__tp.test.v1.peers.subscribe((peer) => {
				nodes.forEach((node) => peer.send({ type: 'nodecreate', node }));
				peer.send({ type: 'edgecreate', edge });
				resolve();
			})();
		});
	}, uuid);
	// 69 T1: scripts run in the sandbox engine, which loads with the first scene that carries code —
	// a cold dev server takes ~2.5 s to hand it over, so wait for the first motion instead of a fixed sleep
	for (const peer of [A, B]) {
		for (let i = 0, x0 = (await objState(peer.page, uuid))?.x; i < 60; i++) {
			await peer.page.waitForTimeout(250);
			if ((await objState(peer.page, uuid))?.x !== x0) break;
		}
	}
	await A.page.waitForTimeout(500);

	const a1 = await objState(A.page, uuid);
	await A.page.waitForTimeout(300);
	const a2 = await objState(A.page, uuid);
	h.check(a1 && a1.x !== a2.x, 'script animates on A');
	const b1 = await objState(B.page, uuid);
	await B.page.waitForTimeout(300);
	const b2 = await objState(B.page, uuid);
	h.check(b1 && b1.x !== b2.x, 'script animates on B');

	await A.page.evaluate(async () => {
		const { setNodeData } = await import('/src/lib/nodesHandler.js');
		setNodeData('sc1', { code: 'object.position.y = base.pos[1] + 1.5;' });
	});
	await A.page.waitForTimeout(2500);
	const bAfterEdit = await objState(B.page, uuid);
	h.check(bAfterEdit && Math.abs(bAfterEdit.y - 1.5) < 0.01, 'edited code runs on B');

	await A.page.evaluate(async () => {
		const { setNodeData } = await import('/src/lib/nodesHandler.js');
		setNodeData('sc1', { code: 'object.position.y = definitelyNotDefined;' });
	});
	await A.page.waitForTimeout(600);
	const err = await A.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((m) => r(m['sc1']))())
	);
	h.check(!!err, 'script error reported');
	await A.page.evaluate(async () => {
		const { setNodeData } = await import('/src/lib/nodesHandler.js');
		setNodeData('sc1', { code: 'object.position.y = base.pos[1];' });
	});
	await A.page.waitForTimeout(600);
	const errAfter = await A.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((m) => r(m['sc1']))())
	);
	h.check(!errAfter, 'script error cleared after fix');

	// 96 union-2 (Q2): a v2 Script written for a NEWER app (an api member this build does not have) shows the update
	// notice on every peer, not "not a function"; it is said once and stays (the script stops until its code changes)
	const NEWER = 'This script needs a newer version of the app. Update to run it.';
	const badgeOf = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((m) => r(m['sc1'] ?? null))()));
	const yBefore = (await objState(A.page, uuid))?.y;
	await A.page.evaluate(async () => {
		const { setNodeData } = await import('/src/lib/nodesHandler.js');
		setNodeData('sc1', { inputs: [], code: 'api.flyToTheMoon(object, [0, 9, 0]);\nobject.position.y = base.pos[1] + 2;' });
	});
	await h.eventually(() => badgeOf(A.page), (b) => b === NEWER, 'Q2: a call to a made-up api member shows the update notice on A', 10000);
	await h.eventually(() => badgeOf(B.page), (b) => b === NEWER, 'Q2: ...and on B', 15000);
	await A.page.waitForTimeout(1500);
	h.check((await badgeOf(A.page)) === NEWER && Math.abs((await objState(A.page, uuid))?.y - yBefore) < 0.01, 'Q2: it stays the notice and the script does not run on (no "not a function", no later frame)');
	await A.page.evaluate(async () => {
		const { setNodeData } = await import('/src/lib/nodesHandler.js');
		setNodeData('sc1', { inputs: undefined, code: 'object.position.y = base.pos[1];' });
	});
	await h.eventually(() => badgeOf(A.page), (b) => b === null, 'Q2: a changed script runs again, the notice goes', 10000);

	// the editor's scope follows the selection, and /create selects the box (21-E): show the scene graph
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await A.page.locator('p[title="Node editor (N)"]').click().catch(async (e) => {
		if (process.env.CW_SHOTS) await A.page.screenshot({ path: process.env.CW_SHOTS + '/zz-script-nodes-fail.png' });
		throw e;
	});
	await A.page.waitForTimeout(800);
	await A.page.getByRole('button', { name: 'Edit code' }).first().click().catch(async (e) => {
		if (process.env.CW_SHOTS) await A.page.screenshot({ path: process.env.CW_SHOTS + '/zz-script-nodes-edit.png' });
		throw e;
	});
	// 36-code: "Edit code" opens the node's tab in the code workspace (ScriptPanel retired)
	await A.page.locator('#code-ws-dock .cm-editor, #code-ws-window .cm-editor').first().waitFor({ timeout: 45000 }).catch(() => {});
	h.check((await A.page.locator('.cm-editor').count()) > 0, 'CodeMirror editor panel mounts');
	await A.page.locator('#code-ws-close:visible, [data-dock-tab-close="code"]:visible').first().click();
	await A.page.locator('p[title="Node editor (N)"]').click();

	// NODE-06: a custom node is a code node that holds its own node({...}) text (its `controls` are
	// the card's sliders); there is no shared definition list.
	const flow = (page) =>
		page.evaluate(() => {
			let nodes, edges;
			window.__tp.test.v1.flowNodes.subscribe((n) => (nodes = n))();
			window.__tp.test.v1.flowEdges.subscribe((e) => (edges = e))();
			const cn = nodes.find((n) => n.id === 'cn1');
			return { type: cn?.type, code: cn?.data?.code ?? '', speed: cn?.data?.speed, edges: edges.map((e) => e.id).sort() };
		});
	const spins = async (page) => {
		const r1 = await objState(page, uuid);
		await page.waitForTimeout(500);
		const r2 = await objState(page, uuid);
		return !!r1 && r1.ry !== r2.ry;
	};
	await A.page.evaluate(async () => {
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		const code = customModuleText({
			name: 'Wobble',
			params: [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }, { key: 'mode', kind: 'select', options: ['a', 'b'] }],
			code: 'object.rotation.y = base.rot[1] + time * (data.speed ?? 1);\n'
		});
		const node = { id: 'cn1', type: 'script', position: { x: 0, y: 150 }, data: { type: 'script', label: 'Wobble', code, speed: 2 }, class: 'w-[150px]' };
		const edge = { id: 'e2', source: 'cn1', target: 'sel1' };
		window.__tp.test.v1.flowNodes.update((n) => [...n, node]);
		window.__tp.test.v1.flowEdges.update((e) => [...e, edge]);
		await new Promise((resolve) => {
			window.__tp.test.v1.peers.subscribe((peer) => {
				peer.send({ type: 'nodecreate', node });
				peer.send({ type: 'edgecreate', edge });
				resolve();
			})();
		});
	});
	await h.eventually(() => flow(B.page), (f) => f.type === 'script' && f.code.includes('controls:'), 'custom node reached B as a code node with its controls', 20000);
	await h.eventually(() => spins(A.page), (v) => v === true, 'custom node executes on A (the module reads its controls from data)', 20000);
	await h.eventually(() => spins(B.page), (v) => v === true, 'custom node executes on B', 20000);
	const defsNow = await B.page.evaluate(() => { let d; window.__tp.test.v1.customNodeDefs.subscribe((x) => (d = x))(); return d.map((x) => x.id).filter((id) => !id.startsWith('mod-')); });
	h.check(defsNow.length === 0, 'no definition travelled: B holds only what its own modules ship (' + defsNow.join(', ') + ')');

	// the card: one control per entry, a slider drag changes the motion on both peers
	// the Node editor may be closed by now (the code workspace took its place above): open it when no card shows
	if ((await A.page.locator('.svelte-flow__node').count()) === 0) {
		await A.page.locator('p[title="Node editor (N)"]').click();
		await A.page.locator('.svelte-flow__node').first().waitFor({ timeout: 20000 }).catch(() => {});
	}
	const card = A.page.locator('.svelte-flow__node[data-id="cn1"]');
	console.log('   cards on A: ' + (await A.page.locator('.svelte-flow__node').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')).join(', '))));
	await card.locator('.script-control[data-control="speed"] input[type="range"]').waitFor({ timeout: 20000 }).catch(() => {});
	h.check((await card.locator('.script-control[data-control="speed"] input[type="range"]').count()) === 1, 'the card shows the range control as a slider');
	h.check((await card.locator('.script-control[data-control="mode"] select').count()) === 1, 'the card shows the select control');
	const slide = (v) =>
		card.locator('.script-control[data-control="speed"] input[type="range"]').evaluate((el, v) => {
			el.value = String(v);
			el.dispatchEvent(new Event('input', { bubbles: true }));
		}, v);
	await slide(0);
	await h.eventually(() => flow(B.page), (f) => f.speed === 0, 'slider at 0 reached B\'s node', 15000);
	await h.eventually(() => spins(B.page), (v) => v === false, 'at speed 0 the object stops turning on B', 15000);
	h.check((await spins(A.page)) === false, '...and on A');
	await slide(3);
	await h.eventually(() => spins(B.page), (v) => v === true, 'at speed 3 it turns again on B', 15000);

	// Edit controls: the designer edits THIS node; a new control shows on the card and reaches B
	await card.locator('button.script-designer').click();
	await A.page.getByText('Edit custom node').first().waitFor({ timeout: 20000 }).catch(() => {});
	await h.eventually(() => A.page.locator('input[aria-label="Parameter key"]').count(), (n) => n === 2, 'the designer opens with the node\'s two controls', 20000);
	await A.page.getByRole('button', { name: '+ add' }).click();
	await A.page.locator('button.designer-save').click();
	await h.eventually(() => flow(B.page), (f) => f.code.includes('param3'), 'the added control reached B in the node\'s code', 15000);
	h.check((await card.locator('.script-control[data-control="param3"]').count()) === 1, 'the card shows the added control');
	await h.eventually(() => spins(B.page), (v) => v === true, 'the node still runs after the designer\'s save', 15000);

	// a wire into a control shows its value; a save that makes the control a select removes the wire everywhere
	await A.page.evaluate(async () => {
		const edge = { id: 'e3', source: 'sc1', target: 'cn1', targetHandle: 'speed' };
		window.__tp.test.v1.flowEdges.update((e) => [...e, edge]);
		await new Promise((resolve) => {
			window.__tp.test.v1.peers.subscribe((peer) => {
				peer.send({ type: 'edgecreate', edge });
				resolve();
			})();
		});
	});
	await h.eventually(() => card.locator('.script-control[data-control="speed"] .wired-value').count(), (n) => n === 1, 'a wired control shows the wire\'s value, not a slider', 15000);
	await h.eventually(() => flow(B.page), (f) => f.edges.includes('e3'), 'premise: the wire is on B', 15000);
	await card.locator('button.script-designer').click();
	await h.eventually(() => A.page.locator('input[aria-label="Parameter key"]').count(), (n) => n === 3, 'the designer opens with three controls', 20000);
	await A.page.locator('select[aria-label="Parameter type"]').first().selectOption('select');
	await A.page.locator('button.designer-save').click();
	await h.eventually(() => flow(A.page), (f) => !f.edges.includes('e3'), 'the wire into the control that is a select now is gone on A', 15000);
	await h.eventually(() => flow(B.page), (f) => !f.edges.includes('e3') && f.edges.includes('e2'), '...and on B, the other wires stay', 15000);

	const C = await h.setupPageQuiet(browser, 'C', [A, B]);
	await h.connect(C, A);
	const fA = await flow(A.page);
	await h.eventually(() => flow(C.page), (f) => f.type === 'script' && f.code === fA.code, 'late joiner holds the custom node with the same code', 30000);

	await h.finish(browser);
});
