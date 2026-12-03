// Phase 32: script nodes run + live-edit + error badges; custom defs replicate + late-join.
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

	await A.page.evaluate(async () => {
		const { saveNodeDef, defDefaults, findNodeDef } = await import('/src/lib/customNodes.js');
		saveNodeDef({
			id: 'def-wobble',
			name: 'Wobble',
			params: [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }],
			code: 'object.rotation.y = base.rot[1] + time * (data.speed ?? 1);'
		});
		const node = {
			id: 'cn1',
			type: 'customnode',
			position: { x: 0, y: 150 },
			data: { type: 'customnode', ...defDefaults(findNodeDef('def-wobble')), speed: 2 },
			class: 'w-[150px]'
		};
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
	await A.page.waitForTimeout(3000);

	const bDef = await B.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.customNodeDefs.subscribe((d) => r(d.find((x) => x.id === 'def-wobble')))())
	);
	h.check(!!bDef, 'custom def replicated to B');
	const br1 = await objState(B.page, uuid);
	await B.page.waitForTimeout(400);
	const br2 = await objState(B.page, uuid);
	h.check(br1 && br1.ry !== br2.ry, 'custom node executes on B');

	await A.page.evaluate(async () => {
		const { saveNodeDef } = await import('/src/lib/customNodes.js');
		saveNodeDef({
			id: 'def-wobble',
			name: 'Wobble2',
			params: [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }],
			code: 'object.rotation.y = base.rot[1];'
		});
	});
	await A.page.waitForTimeout(2000);
	const bDef2 = await B.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.customNodeDefs.subscribe((d) => r(d.find((x) => x.id === 'def-wobble'))))
	);
	h.check(bDef2?.name === 'Wobble2', 'def edit replicated to B');

	const C = await h.setupPageQuiet(browser, 'C', [A, B]);
	await h.connect(C, A);
	// the defs arrive on the HANDSHAKE (C asks `getnodedefs`, A answers once its connection back
	// to C is open) — read once right after connect it raced that answer on a loaded box. Wait
	// for it, bounded: a joiner that never gets them still reads red.
	await h.eventually(
		() => C.page.evaluate(() => { let d; window.__tp.test.v1.customNodeDefs.subscribe((x) => (d = x))(); return !!d.find((x) => x.id === 'def-wobble'); }),
		(v) => v === true,
		'late joiner received custom defs',
		30000
	);

	await h.finish(browser);
});
