// 2.11.1: AN AI THAT JOINS A BIG SCENE. Over the device's recommended number of objects a person is asked ("Load all /
// Load the first N / Cancel", see ingest-gate). On an AI's own page nobody presses that card, so the AI waited at
// "0 of 3014" without end.
//   1  an AI joins a scene of 3014 objects: all of them come, and status says nothing loads any more
//   2  past the AI page's own ceiling (10000) nothing of the scene is loaded and status says so, with both numbers
//      (the announcement is sent alone, with one object and one group of it behind it)
//   3  what is made later still arrives, and a cleared scene takes the words away
const h = require('./helpers.cjs');

const N = 3014;
const status = (/** @type {any} */ p) => p.page.evaluate(() => /** @type {any} */ (window).tpAgent.status());
/** names of what stands in the scene */
const names = (/** @type {any} */ p) =>
	p.page.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		return g.children.map((/** @type {any} */ o) => o.name);
	});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!(/** @type {any} */ (window).tpAgent), null, { timeout: 30000 });

	console.log('\n=== 1. an AI joins a scene of ' + N + ' objects ===');
	await A.page.evaluate((n) => {
		for (let i = 0; i < n; i++) window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
	}, N);
	h.check((await names(A)).length === N, `premise: the host holds ${N} objects`);
	await h.connect(B, A);
	await h.eventually(() => status(B), (s) => s.joined === true, '1.1 the AI is in the session', 30000);
	await h.eventually(async () => (await names(B)).length, (n) => n === N, `1.2 all ${N} objects reach the AI's page`, 60000);
	await h.eventually(() => status(B), (s) => s.loading === false && !s.loadingLine, '1.3 status: nothing loads any more', 30000);
	h.check((await status(B)).sceneTooBig === undefined, '1.4 and no word of a scene that is too big');
	h.check((await B.page.locator('#ingest-gate-modal').count()) === 0, '1.5 no card stands on the AI\'s page');

	console.log('\n=== 2. past the ceiling ===');
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	await h.eventually(async () => (await names(B)).length, (n) => n === 0, 'premise: the scene is empty on both', 30000);
	const sent = await A.page.evaluate((to) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let pc;
		s.peers.subscribe((/** @type {any} */ v) => (pc = v))();
		const mesh = new s.THREE.Mesh(new s.THREE.BoxGeometry(1, 1, 1), new s.THREE.MeshStandardMaterial());
		mesh.name = 'Of the big scene';
		const child = mesh.clone();
		child.name = 'In its group';
		const group = s.THREE.MathUtils.generateUUID();
		const conn = pc.connections[to];
		conn.send({ type: 'loading', count: 12000, uuids: [mesh.uuid, group] });
		conn.send({ type: 'group', name: 'Its group', uuid: group, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
		conn.send({ type: 'object', element: mesh.toJSON() });
		conn.send({ type: 'object', element: child.toJSON(), groupuuid: group });
		return true;
	}, (await status(B)).peerId);
	h.check(sent, 'premise: the announcement of 12000 objects is sent');
	await h.eventually(() => status(B), (s) => /12000 objects.*up to 10000.*none of it was loaded/.test(s.sceneTooBig ?? ''), '2.1 status says it in words, with both numbers', 15000);
	await B.page.waitForTimeout(1500);
	const st = await status(B);
	h.check(st.loading === false && !st.objects, `2.2 and nothing loads (${JSON.stringify({ loading: st.loading, objects: st.objects, line: st.loadingLine })})`);
	await h.eventually(() => status(B), (s) => !s.loadingLine, '2.2b and no loading line stays up', 8000);
	h.check((await names(B)).length === 0, `2.3 nothing of it is in the scene, not half of it either (${JSON.stringify(await names(B))})`);

	console.log('\n=== 3. afterwards ===');
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere'));
	await h.eventually(async () => (await names(B)).length, (n) => n === 1, '3.1 an object made later arrives', 15000);
	h.check(!!(await status(B)).sceneTooBig, '3.2 the words stay while that scene is open');
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/clear all'));
	await h.eventually(() => status(B), (s) => s.sceneTooBig === undefined, '3.3 a cleared scene takes them away', 15000);

	await h.finish(browser);
});
