// AN AI AGENT'S PAGE KEEPS WHAT IT CHANGED WHILE THE LINK TO ITS HOST WAS AWAY. The agent's page answers no full-state
// ask, so its edits made during a short drop never reached the host and the host's older copies came back over them.
// After the heal each object must end, on BOTH pages, as the copy changed last; an object the host never held in this
// scene must not come back into it.
// A = the host (a person), B = an agent's page (agentApi, joins A), both behind net-drop's shim.
//   1  a hard drop: B moves one box, A moves another, both move a third (B last) and a fourth (A last);
//      after the heal both pages agree on every one, and nothing rolls back
//   2  a hard drop while A puts another (unnamed) scene on screen: what B changes meanwhile in the old scene
//      does not land in A's new one
// Run: APP_URL=... node tests/e2e/agent-drop-heal.test.cjs
const h = require('./helpers.cjs');
const { dropShim } = require('./dropShim.cjs');

const DROP_MS = Number(process.env.NETDROP_MS || 5000);

const inPage = (/** @type {any} */ p, /** @type {string} */ body, /** @type {any} */ arg) =>
	p.page.evaluate(
		(/** @type {[string, any]} */ [src, a]) => {
			const S = window.__tp.test.v1;
			/** @type {any} */ let pc;
			S.peers.subscribe((/** @type {any} */ v) => (pc = v))();
			/** @type {any} */ let g;
			S.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			return new Function('S', 'pc', 'g', 'arg', src)(S, pc, g, a);
		},
		[body, arg ?? null]
	);
const status = (/** @type {any} */ p) => p.page.evaluate(() => window.tpAgent.status());
const create = (/** @type {any} */ p, /** @type {string} */ shape) =>
	inPage(p, "S.commandsHandler.sceneCommand('/create ' + arg); return g.children[g.children.length - 1].uuid;", shape);
/** x of an object on a page, null when the page does not hold it */
const xOf = (/** @type {any} */ p, /** @type {string} */ uuid) =>
	inPage(p, "const o = g?.getObjectByProperty('uuid', arg); return o ? Math.round(o.position.x * 100) / 100 : null;", uuid);
/** a move as the gizmo's release (or an AI edit) sends it: applied here, then sent */
const move = (/** @type {any} */ p, /** @type {string} */ uuid, /** @type {number} */ x) =>
	inPage(
		p,
		"const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = arg[1]; o.updateMatrix(); pc.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });",
		[uuid, x]
	);
const openTo = (/** @type {any} */ p, /** @type {string} */ id) => inPage(p, 'return !!pc.connections[arg]?.open && pc.openedPeers.has(arg);', id);
const signalingUp = (/** @type {any} */ p) => inPage(p, 'return !!pc.peer && !pc.peer.disconnected && pc.peer.open !== false;');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A-host', { init: dropShim });
	const boxes = [];
	for (let i = 0; i < 4; i++) boxes.push(await create(A, 'box'));
	await inPage(A, 'S.objectActions.deselectObject();');
	const B = await h.setupPageQuiet(browser, 'B-agent', [A], { init: dropShim, storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	const cloud = await inPage(A, 'let r; S.cloudHooks.rolesInfo.subscribe((x) => (r = x))(); if (r) r.setRole(arg, "editor"); return !!r;', B.id);
	console.log('build: ' + (cloud ? 'CLOUD' : 'OSS'));
	await h.eventually(() => status(B), (st) => st?.joined === true && st.canEdit && st.host === A.id, 'premise: the agent joined the host as an editor', 30000);
	for (const u of boxes) await h.eventually(() => xOf(B, u), (v) => v !== null, 'premise: the agent holds box ' + u.slice(0, 6), 30000);
	await h.eventually(async () => (await openTo(A, B.id)) && (await openTo(B, A.id)), (v) => v, 'premise: the link is open both ways');
	await move(B, boxes[0], 1);
	await h.eventually(() => xOf(A, boxes[0]), (v) => v === 1, "premise: an agent's move replicates before any drop");

	const both = async (/** @type {string} */ uuid) => [await xOf(A, uuid), await xOf(B, uuid)];
	const settles = async (/** @type {string} */ uuid, /** @type {number} */ x, /** @type {string} */ label) => {
		await h.eventually(() => both(uuid), (v) => v[0] === x && v[1] === x, label, 20000);
		await A.page.waitForTimeout(2500);
		const later = await both(uuid);
		h.check(later[0] === x && later[1] === x, `${label}, and it stays (${JSON.stringify(later)})`);
	};
	const drop = async (/** @type {string} */ label) => {
		for (const p of [A, B]) await p.page.context().setOffline(true);
		for (const p of [A, B])
			await inPage(
				p,
				`window.__drop.holding = true; window.__drop.sigHolding = true; window.__drop.ice('disconnected');
				try { const ws = pc.peer._socket._socket; ws?.close(); ws?.onclose?.(new CloseEvent('close', { code: 1006, reason: 'net-drop' })); } catch {}`
			);
		let cut = false;
		for (const t = Date.now(); !cut && Date.now() - t < 3000; await A.page.waitForTimeout(150)) cut = !(await signalingUp(A)) && !(await signalingUp(B));
		h.check(cut, label + ' premise: the signaling link is down on both pages');
		await inPage(A, 'pc.connections[arg]?.peerConnection?.close();', B.id);
		await A.page.waitForTimeout(800);
	};
	const heal = async (/** @type {number} */ t0, /** @type {string} */ label) => {
		while (Date.now() - t0 < DROP_MS) await A.page.waitForTimeout(250);
		for (const p of [A, B]) await inPage(p, 'window.__drop.ice(null); window.__drop.release(); window.__drop.sigHolding = false;');
		for (const p of [A, B]) await p.page.context().setOffline(false);
		await h.eventually(async () => (await openTo(A, B.id)) && (await openTo(B, A.id)), (v) => v, label + ' the link is open both ways again', 60000);
	};

	console.log('\n=== 1. a hard drop: the agent and the host each change boxes both hold ===');
	let t0 = Date.now();
	await drop('1.0');
	await move(A, boxes[2], 4); // the host first...
	await move(B, boxes[3], -4); // ...the agent first
	await move(B, boxes[0], 7); // the agent's alone
	await move(A, boxes[1], -7); // the host's alone
	await A.page.waitForTimeout(1200);
	await move(B, boxes[2], 5); // ...the agent last
	await move(A, boxes[3], -5); // ...the host last
	h.check((await xOf(A, boxes[0])) === 1 && (await xOf(B, boxes[1])) !== -7, '1.0 premise: nothing crossed during the drop');
	await heal(t0, '1.1');
	await settles(boxes[0], 7, "1.2 the agent's move made during the drop stands on both pages");
	await settles(boxes[1], -7, "1.3 the host's move made during the drop stands on both pages");
	await settles(boxes[2], 5, '1.4 a box both moved ends as the agent moved it last, on both pages');
	await settles(boxes[3], -5, '1.5 a box both moved ends as the host moved it last, on both pages');

	console.log('\n=== 2. a hard drop while the host puts another scene on screen ===');
	await A.page.waitForTimeout(12000); // past the first heal's window
	t0 = Date.now();
	await drop('2.0');
	await inPage(A, "S.commandsHandler.sceneCommand('/clear all');");
	const fresh = await create(A, 'sphere');
	await inPage(A, 'S.objectActions.deselectObject();');
	await move(B, boxes[0], 9); // in the old scene, which the host no longer holds
	h.check((await xOf(A, boxes[0])) === null, '2.0 premise: the host holds none of the old boxes');
	await heal(t0, '2.1');
	await h.eventually(() => xOf(B, fresh), (v) => v !== null, "2.2 the host's new scene reaches the agent's page", 20000);
	await A.page.waitForTimeout(4000);
	const back = [];
	for (const u of boxes) if ((await xOf(A, u)) !== null) back.push(u.slice(0, 6));
	h.check(back.length === 0, `2.3 no box of the old scene lands in the host's new one (${JSON.stringify(back)})`);

	for (const p of [A, B]) {
		const errs = h.pageErrors(p);
		h.check(errs.length === 0, 'no page errors: ' + JSON.stringify(errs.slice(0, 3)));
	}
	await h.finish(browser);
});
