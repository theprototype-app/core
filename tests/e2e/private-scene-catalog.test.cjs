// What a peer that edits a scene privately still answers on the wire, while private, after leaving and after Share.
// Two pages. B saves a scene that uses a custom node, reloads, joins A, opens the scene privately.
// NODE-06: a custom node is a code node of the scene's graph (no mesh-wide definition list is left), so its
// code is scene content: the rows follow that code and its name on the wire.
// A then asks for every snapshot type by hand. A FAIL row here = content crossed.
// Run: APP_URL=... npm run e2e -- private-scene-catalog
const h = require('./helpers.cjs');

const SCENE = 'Keep41';
const DECOY = 'Keep41b';
const M_CODE = 'ZQCODE7731';
const M_NAME = 'ZQNAME7731';
const DEF = { id: 'zq-def', name: M_NAME, params: [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }], code: '/* ' + M_CODE + ' */ object.rotation.y = time * (data.speed ?? 1);\n' };
const GETS = ['getnodes', 'getobjects', 'getanim', 'getannotations', 'getchat', 'gethuds', 'gethudvalues', 'getjoints', 'getmodulestate', 'getproject', 'getscenebake', 'getscenepost', 'getseqs', 'getshadergraphs', 'gettpchats', 'gettriggers', 'getunderlays', 'getytext', 'getkitentities', 'getroomanchor', 'getmatpreset'];

const at = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.levels.currentLevel.subscribe((x) => (v = x))();
		return v;
	});
const rowFor = (p, peerId) =>
	p.page.evaluate((id) => {
		let m;
		window.__tp.test.v1.peerScenes.peerScenes.subscribe((x) => (m = x))();
		return m[id] ?? null;
	}, peerId);

/** Everything on this page that could possibly be carrying a scene NAME we never shared:
 *  the presence rows, the project document, the library and every toast ever shown. The
 *  assertion over it is a blunt `JSON.stringify(...).includes(name)` ON PURPOSE — a leak
 *  into a field this suite did not think to name is exactly the one worth catching. */
const surfaces = (p) =>
	p.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		let rows, doc, notes, items, hidden;
		s.peerScenes.peerScenes.subscribe((x) => (rows = x))();
		s.projectManifest.projectManifest.subscribe((x) => (doc = x))();
		s.notifications.subscribe((x) => (notes = x))();
		s.explorer.explorerItems.subscribe((x) => (items = x))();
		s.explorer.hiddenItems.subscribe((x) => (hidden = x))();
		return {
			rows,
			scenes: Object.keys(doc.scenes ?? {}),
			notes: notes.map((n) => n.text),
			items: [...items, ...hidden].map((i) => i.name)
		};
	});

/** What this peer's `manifest` messages would carry — the C4 send boundary itself. */
const outboundScenes = (p) =>
	p.page.evaluate(() => {
		const s = window.__tp.test.v1.projectManifest;
		let doc;
		s.projectManifest.subscribe((x) => (doc = x))();
		return Object.keys(s.outboundManifest(doc).scenes ?? {});
	});

const objectCount = (p) =>
	p.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => r((g?.children ?? []).length))()
			)
	);

const addBox = (p) =>
	p.page.evaluate(async () => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1200));
		window.__tp.test.v1.objectActions.deselectObject();
	});

const said = (p) =>
	p.page.evaluate(() => {
		let list;
		window.__tp.test.v1.notifications.subscribe((v) => (list = v))();
		return list.map((e) => e.text);
	});

const dialog = (p) =>
	p.page.evaluate(() => {
		let d;
		window.__tp.test.v1.confirmDialog.confirmDialog.subscribe((x) => (d = x))();
		return d
			? { title: d.title, message: d.message, choices: (d.choices ?? []).map((c) => c.value) }
			: null;
	});

const answer = (p, value) =>
	p.page.evaluate((v) => window.__tp.test.v1.confirmDialog.resolveConfirm(v), value);

/** Wait for a dialog whose TITLE matches — the two questions this suite raises share one
 *  store, and answering the wrong one with the other's value cancels an open. */
const waitDialog = async (p, re, timeout = 12000) => {
	const start = Date.now();
	while (Date.now() - start < timeout) {
		const d = await dialog(p);
		if (d && re.test(d.title)) return d;
		await p.page.waitForTimeout(300);
	}
	return null;
};

/** The unsaved-changes guard, answered only when it actually appeared: a scene untouched
 *  since it loaded is not dirty, and the guard correctly stays away. Matched by TITLE for
 *  the reason above. */
const answerGuardIfAny = async (p, value) => {
	// 507934d0 (56 C13): a GUEST opening its own Library scene is first asked, under the same 'Open "X"?'
	// title, whether to leave the session or stay (Explorer.svelte). Staying is the ordinary route these
	// checks are about (it asks share-or-private), so that question is answered 'stay' and the
	// unsaved-changes guard, when it comes behind it, gets `value`. Told apart by their choices.
	let answered = false;
	for (let i = 0; i < 2; i++) {
		await p.page.waitForTimeout(600);
		const d = await dialog(p);
		if (!d || !/^Open "/.test(d.title)) return answered;
		await answer(p, d.choices.includes('stay') ? 'stay' : value);
		answered = true;
		await p.page.waitForTimeout(500);
	}
	return answered;
};

const popoverOpen = (p) => p.page.evaluate(() => !!document.querySelector('#peers-popover'));
const openPopover = async (p) => {
	if (await popoverOpen(p)) return;
	await p.page.evaluate(() => document.querySelector('#peers-trigger')?.click());
	await p.page.waitForTimeout(700);
};
const closePopover = async (p) => {
	if (!(await popoverOpen(p))) return;
	await p.page.evaluate(() => document.querySelector('#peers-trigger')?.click());
	await p.page.waitForTimeout(300);
};

const ensureExplorer = async (p) => {
	if (!(await p.page.evaluate(() => !!document.querySelector('#explorer-list')))) {
		await p.page.locator('#explorer-slot').click();
		await p.page.waitForTimeout(800);
	}
	await p.page.evaluate(() => window.__tp.test.v1.explorer.activeFolder.set(null));
	await p.page.waitForTimeout(300);
};

/** Open a scene card the way a user does. Returns straight after the double-click — the
 *  dialogs it raises belong to the caller, which is what every section here is about. */
const dblclickScene = async (p, name) => {
	await p.page.locator('.explorer-card[title="' + name + '.tpscene"]').first().dblclick();
	await p.page.waitForTimeout(600);
};

const liveId = (p) => p.page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((x) => r(x?.peer?.id))()));
/** does anything this page would save (its graphs, by the save path) hold the word? */
const holds = (p, word) => p.page.evaluate((w) => JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('x').graphs ?? {}).includes(w), word);
/** record everything that ARRIVES on this page from `fromId` (whole payloads, as text) */
const tapIn = (p, fromId) =>
	p.page.evaluate((id) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
		const conn = pc.connections[id];
		window.__in = window.__in ?? [];
		if (!conn || conn.__tapped) return !!conn;
		conn.on('data', (d) => {
			let s;
			try { s = JSON.stringify(d); } catch { s = '[unserialisable]'; }
			window.__in.push({ type: d?.type ?? typeof d, text: (s ?? '').slice(0, 60000) });
		});
		conn.__tapped = true;
		return true;
	}, fromId);
/** record everything this page SENDS to `toId` */
const tapOut = (p, toId) =>
	p.page.evaluate((id) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
		const conn = pc.connections[id];
		window.__out = window.__out ?? [];
		if (!conn || conn.__spied) return !!conn;
		const orig = conn.send.bind(conn);
		conn.send = (payload) => {
			try { window.__out.push({ type: payload?.type ?? typeof payload, text: (JSON.stringify(payload) ?? '').slice(0, 60000) }); } catch {}
			return orig(payload);
		};
		conn.__spied = true;
		return true;
	}, toId);
const log = (p, key, from = 0) => p.page.evaluate(([k, f]) => (window[k] ?? []).slice(f), [key, from]);
const logLen = (p, key) => p.page.evaluate((k) => (window[k] ?? []).length, key);
const rawSend = (p, toId, msg) =>
	p.page.evaluate(([id, m]) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
		pc.connections[id].send(m);
	}, [toId, msg]);
const hits = (entries, words) => {
	const out = {};
	for (const e of entries) for (const w of words) if (e.text.includes(w)) (out[w] = out[w] ?? new Set()).add(e.type);
	return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v]]));
};
const types = (entries) => [...new Set(entries.map((e) => e.type))].sort();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	for (const p of [A, B]) await p.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePrivacy && !!window.__tp?.test.v1?.nodesHandler, { timeout: 30000 });

	// --- 0. fixture: B alone saves a scene with a custom node, then leaves nothing of it in memory
	await ensureExplorer(B);
	await addBox(B);
	await B.page.evaluate(async (def) => {
		const t = window.__tp.test.v1;
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		t.restoreGraphs({ scene: { nodes: [{ id: 'cn1', type: 'script', position: { x: 260, y: 200 }, data: { type: 'script', label: def.name, code: customModuleText(def), speed: 1 } }], edges: [] } });
	}, DEF);
	await B.page.waitForTimeout(800);
	const payload = await B.page.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('x'))));
	h.check(!('nodeDefs' in payload) && JSON.stringify(payload.graphs).includes(M_CODE) && JSON.stringify(payload.graphs).includes(M_NAME), 'premise: the scene file carries the custom node as a code node (its code and name), and no nodeDefs');
	await B.page.evaluate((n) => window.__tp.test.v1.levels.saveSceneAsLevel(n), SCENE);
	await h.eventually(() => at(B), (v) => v?.name === SCENE, 'premise: B saved the scene alone');
	await B.page.evaluate(() => window.__tp.test.v1.restoreGraphs({ scene: { nodes: [], edges: [] } }));
	await B.page.waitForTimeout(500);
	await B.page.evaluate((n) => window.__tp.test.v1.levels.saveSceneAsLevel(n), DECOY);
	await h.eventually(() => at(B), (v) => v?.name === DECOY, 'premise: a second scene without the node is the last thing B saved');
	await B.page.waitForTimeout(2500);
	await h.freshReload(B);
	await B.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePrivacy && !!window.__tp?.test.v1?.nodesHandler, { timeout: 30000 });
	await B.page.waitForTimeout(2500);
	if (await holds(B, M_CODE)) {
		console.log('note: the reload brought the node back (autosave); clearing the graph before the join');
		await B.page.evaluate(() => window.__tp.test.v1.restoreGraphs({ scene: { nodes: [], edges: [] } }));
	}
	h.check(!(await holds(B, M_CODE)), 'premise: after the reload B\'s graphs do not hold the node');

	await addBox(A);
	// the pill's Join… can sit under an open window after the reload: open the dial field from the DOM
	await B.page.evaluate(() => document.querySelector('#restore-session-dismiss')?.click()); // B starts from nothing, as in the report
	await B.page.waitForTimeout(800);
	await B.page.evaluate(() => document.querySelector('#connect-join')?.click());
	await B.page.waitForTimeout(800);
	await h.connect(B, A);
	await h.eventually(() => objectCount(B), (n) => n >= 1, 'premise: B joined A and received the world');
	A.id = await liveId(A);
	B.id = await liveId(B);
	h.check((await tapIn(A, B.id)) && (await tapOut(B, A.id)), 'premise: both wire taps are on');

	// --- 1. the taps can see a node's code cross (counterfactual for every "nothing crossed" row below)
	await B.page.evaluate(() => window.__tp.test.v1.nodesHandler.createFlowNode({ id: 'cf1', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: '/* CFMARK99 */' } }));
	await rawSend(A, B.id, { type: 'getnodes', sender: A.id });
	await h.eventually(async () => hits(await log(A, '__in'), ['CFMARK99']), (x) => (x.CFMARK99 ?? []).includes('nodes'), 'counterfactual: a code node B holds openly IS answered on getnodes, and the tap sees it');
	const outCf = await logLen(B, '__out');
	await B.page.evaluate(() => window.__tp.test.v1.nodesHandler.shareNodeLibrary());
	await h.eventually(async () => hits(await log(B, '__out', outCf), ['CFMARK99']), (x) => (x.CFMARK99 ?? []).includes('nodes'), 'counterfactual: a library share in the shared room IS delivered (the twin of R9c)');
	h.check(Object.keys(hits(await log(A, '__in'), [M_CODE, M_NAME, SCENE])).length === 0, 'premise: nothing of the saved scene has reached A before the open');

	// --- 2. B opens the scene privately
	await ensureExplorer(B);
	await dblclickScene(B, SCENE);
	await answerGuardIfAny(B, 'open');
	h.check(!!(await waitDialog(B, /^Share "/)), 'premise: B is asked share or private');
	const in0 = await logLen(A, '__in');
	const out0 = await logLen(B, '__out');
	await answer(B, 'private');
	await h.eventually(() => at(B), (v) => v?.name === SCENE && v?.private === true, 'premise: the open lands and is private', 20000);
	await h.eventually(() => holds(B, M_CODE), (v) => v === true, 'premise: the private scene put its custom node into B\'s graph');
	await B.page.waitForTimeout(4000);
	const WORDS = [M_CODE, M_NAME, SCENE];
	let inbound = await log(A, '__in', in0);
	let outbound = await log(B, '__out', out0);
	console.log('after the private open, B -> A types:', JSON.stringify(types(outbound)));
	const h1 = hits(outbound, WORDS);
	h.check(Object.keys(h1).length === 0, `R1 OPEN: opening privately sends nothing of the scene to A (sent: ${JSON.stringify(h1)})`);
	h.check(!(await holds(A, M_CODE)), 'R1b OPEN: A\'s graphs do not hold the private scene\'s node');

	// --- 3. A asks for the nodes by hand (the one request that carries a custom node's code now)
	const in1 = await logLen(A, '__in');
	await rawSend(A, B.id, { type: 'getnodes', sender: A.id });
	await B.page.waitForTimeout(3500);
	const h2 = hits(await log(A, '__in', in1), WORDS);
	h.check(Object.keys(h2).length === 0, `R2 ASK: getnodes to a private peer returns nothing of the private scene (got: ${JSON.stringify(h2)})`);
	h.check(!(await holds(A, M_CODE)), 'R2b ASK: A\'s graphs still do not hold it');

	// --- 4. sweep: every snapshot request, plain and with a count
	const in2 = await logLen(A, '__in');
	for (const type of GETS) {
		await rawSend(A, B.id, { type, sender: A.id });
		await rawSend(A, B.id, { type, sender: A.id, count: 0 });
		await A.page.waitForTimeout(150);
	}
	await B.page.waitForTimeout(5000);
	const swept = await log(A, '__in', in2);
	console.log('sweep reply types from the private peer:', JSON.stringify(types(swept)));
	const h3 = hits(swept, WORDS);
	h.check(Object.keys(h3).length === 0, `R3 SWEEP: no get* answer from a private peer carries the scene name, the node's name or its code (got: ${JSON.stringify(h3)})`);
	const all = hits(await log(A, '__in', in0), WORDS);
	h.check(Object.keys(all).length === 0, `R4 TOTAL: nothing of the private scene arrived at A at any point (got: ${JSON.stringify(all)})`);
	const leak = await surfaces(A);
	h.check(!JSON.stringify(leak).includes(SCENE), 'R5: the scene name is on none of A\'s surfaces');

	// --- 5. B keeps working privately: edits the node's code, adds an object, its AI writes a log line
	const out1 = await logLen(B, '__out');
	const in3 = await logLen(A, '__in');
	await B.page.evaluate(async (def) => {
		const t = window.__tp.test.v1;
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		// what the Node designer's Save does: the node's own text, an ordinary node edit
		t.nodesHandler.setNodeData('cn1', { code: customModuleText({ ...def, code: def.code + '/* ZQEDIT7731 */\n' }) });
		t.commandsHandler.sceneCommand('/create sphere');
	}, DEF);
	h.check(await holds(B, 'ZQEDIT7731'), 'premise: the edit is in B\'s node');
	await B.page.waitForTimeout(1500);
	await B.page.evaluate((me) => {
		window.__tp.test.v1.agentLog.publishAgentEntry({ id: me + ':zq1', peer: me, name: 'Claude', tool: 'create_objects', text: 'Added ZQAGENT7731 to the scene', uuids: [], at: Date.now(), ok: true, undoable: false });
	}, B.id);
	await B.page.waitForTimeout(3000);
	const WORDS2 = [...WORDS, 'ZQEDIT7731', 'ZQAGENT7731'];
	outbound = await log(B, '__out', out1);
	console.log('while editing privately, B -> A types:', JSON.stringify(types(outbound)));
	console.log('info lines sent while private:', JSON.stringify(outbound.filter((e) => e.type === 'info').map((e) => e.text.slice(0, 300))));
	const h5 = hits(outbound, ['ZQEDIT7731', M_CODE, M_NAME]);
	h.check(Object.keys(h5).length === 0, `R6 EDIT: saving the node's code while private sends nothing of it to A (sent: ${JSON.stringify(h5)})`);
	const h6 = hits(outbound, ['ZQAGENT7731']);
	h.check(Object.keys(h6).length === 0, `R7 AI LINE: an AI log line written while private is not sent to A (sent: ${JSON.stringify(h6)})`);
	h.check(!outbound.some((e) => ['create', 'object', 'nodes'].includes(e.type)), `R8 control: the object made privately is withheld (types ${JSON.stringify(types(outbound))})`);
	const h7 = hits(await log(A, '__in', in3), WORDS2);
	h.check(Object.keys(h7).length === 0, `R9: none of it arrived at A (got: ${JSON.stringify(h7)})`);
	h.check(!(await holds(A, M_CODE)) && !(await holds(A, 'ZQEDIT7731')), 'R9b: A\'s graphs do not hold the node at the end');

	// --- 5b. a library node joins the private scene (what a palette import or the AI's library id does):
	// the share of graphs and library that follows goes to nobody. Its twin is in section 1, in the shared room.
	const out5b = await logLen(B, '__out');
	const in5b = await logLen(A, '__in');
	await B.page.evaluate(() => window.__tp.test.v1.nodesHandler.shareNodeLibrary());
	await B.page.waitForTimeout(2500);
	const lib = await log(B, '__out', out5b);
	const h9c = hits(lib, [M_CODE, M_NAME, 'ZQEDIT7731']);
	h.check(Object.keys(h9c).length === 0 && !lib.some((e) => e.type === 'nodes'), `R9c LIBRARY: a library share while private sends no graphs (sent: ${JSON.stringify(h9c)}, types ${JSON.stringify(types(lib))})`);
	const h9d = hits(await log(A, '__in', in5b), [M_CODE, M_NAME, 'ZQEDIT7731']);
	h.check(Object.keys(h9d).length === 0, `R9d LIBRARY: and none arrive at A (got: ${JSON.stringify(h9d)})`);

	// --- 6. B leaves the private scene WITHOUT sharing it (the record is cleared by hand, as private-scene does)
	await B.page.evaluate(() => window.__tp.test.v1.levels.currentLevel.set(null));
	await h.eventually(() => at(B), (v) => v?.private !== true, 'premise: B is no longer private');
	await B.page.waitForTimeout(1500);
	const in4 = await logLen(A, '__in');
	await B.page.evaluate((me) => {
		const t = window.__tp.test.v1;
		t.agentLog.publishAgentEntry({ id: me + ':zq2', peer: me, name: 'Claude', tool: 'create_objects', text: 'Added ZQOPEN7731 to the scene', uuids: [], at: Date.now(), ok: true, undoable: false });
	}, B.id);
	await h.eventually(async () => hits(await log(A, '__in', in4), ['ZQOPEN7731']), (x) => (x.ZQOPEN7731 ?? []).includes('agentlog'), 'counterfactual: back in the session, an AI line made openly DOES go out');
	const in6 = await logLen(A, '__in');
	await B.page.evaluate((to) => {
		const t = window.__tp.test.v1;
		let p;
		t.peers.subscribe((x) => (p = x))();
		t.agentLog.sendAgentLogTo(p.connections[to]);
	}, A.id);
	await h.eventually(async () => hits(await log(A, '__in', in6), ['ZQOPEN7731']), (x) => (x.ZQOPEN7731 ?? []).includes('agentlog'), 'counterfactual: the late joiner\'s share of AI lines IS sent and carries the open line');
	const h9 = hits(await log(A, '__in', in6), ['ZQAGENT7731']);
	h.check(Object.keys(h9).length === 0, `R11 AFTER LEAVING: the late joiner's share leaves out the line written while private (got: ${JSON.stringify(h9)})`);
	// not a row: the record was cleared by hand above, so B's live graph (the node included) is ordinary session content from here on
	console.log('after leaving by hand, of the node at A: ' + JSON.stringify(hits(await log(A, '__in', in4), [M_CODE, 'ZQEDIT7731'])));

	// --- 7. B opens it privately again, then SHARES: now the node and the AI line do reach the session
	await ensureExplorer(B);
	await dblclickScene(B, SCENE);
	await answerGuardIfAny(B, 'open');
	h.check(!!(await waitDialog(B, /^Share "/)), 'premise: B is asked share or private again');
	// until the mark is on, B's graph (the node included, see above) is open session content: A asks for it and has it first
	const in6b = await logLen(A, '__in');
	await rawSend(A, B.id, { type: 'getnodes', sender: A.id });
	await h.eventually(async () => hits(await log(A, '__in', in6b), [M_CODE]), (x) => (x[M_CODE] ?? []).includes('nodes'), 'premise: A has the open graph before the scene is private', 15000);
	// R12 counts from the moment the scene is private, noted by B's own page as it happens
	await B.page.evaluate((name) => {
		window.__outPrivate = null;
		window.__tp.test.v1.levels.currentLevel.subscribe((v) => {
			if (window.__outPrivate === null && v?.name === name && v.private === true) window.__outPrivate = window.__out.length;
		});
	}, SCENE);
	await answer(B, 'private');
	await h.eventually(() => at(B), (v) => v?.name === SCENE && v?.private === true, 'premise: the second open lands and is private', 20000);
	const out7 = await B.page.evaluate(() => window.__outPrivate);
	h.check(typeof out7 === 'number', `premise: the moment it became private is noted (${out7})`);
	await B.page.waitForTimeout(1000); // what was on its way before the mark has landed
	const in7 = await logLen(A, '__in');
	await rawSend(A, B.id, { type: 'getnodes', sender: A.id });
	await B.page.waitForTimeout(3500);
	const h10 = { sent: hits(await log(B, '__out', out7), WORDS2), got: hits(await log(A, '__in', in7), WORDS2) };
	h.check(Object.keys(h10.sent).length === 0 && Object.keys(h10.got).length === 0, `R12 SECOND OPEN: still nothing of it from the moment it is private until the share (${JSON.stringify(h10)})`);
	// R14's own facts, printed so that a red explains itself: is the line in B's log, held, and under which scene
	const line14 = () => B.page.evaluate(async () => {
		const m = await import('/src/lib/privateHold.js');
		let l = [];
		window.__tp.test.v1.agentLog.agentLog.subscribe((v) => (l = v))();
		const mine = l.filter((e) => JSON.stringify(e).includes('ZQAGENT7731'));
		return { lines: l.length, inLog: mine.length, held: mine.map((e) => m.isAgentLineHeld(e.id)), privateNow: m.privateSceneNow() };
	});
	console.log('R14 before the share: ' + JSON.stringify(await line14()));
	const out8 = await logLen(B, '__out');
	const in8 = await logLen(A, '__in');
	const shared = await B.page.evaluate(() => window.__tp.test.v1.scenePrivacy.shareWithSession());
	h.check(shared === true, 'premise: Share with the session succeeds');
	// the node is room content now: Share publishes the scene (its name reaches A), the node's code follows on a
	// nodes request (R15) or when A travels there, not as a mesh-wide push like the old definition list
	await h.eventually(async () => hits(await log(A, '__in', in8), [SCENE]), (x) => (x[SCENE] ?? []).length > 0, 'R13 SHARE: the scene is published to the session once it is shared', 20000);
	console.log('after the share, at A: ' + JSON.stringify(hits(await log(A, '__in', in8), [SCENE, M_CODE])));
	await h.eventually(async () => hits(await log(A, '__in', in8), ['ZQAGENT7731']), (x) => (x.ZQAGENT7731 ?? []).includes('agentlog'), 'R14 SHARE: the AI line written while private follows the share', 15000);
	const sent14 = await log(B, '__out', out8);
	console.log(`R14 after the wait: ${JSON.stringify(await line14())}, agentlog sent ${JSON.stringify(sent14.filter((e) => e.type === 'agentlog').map((e) => e.text.includes('ZQAGENT7731')))}, types sent ${JSON.stringify(types(sent14))}`);
	const in9 = await logLen(A, '__in');
	await rawSend(A, B.id, { type: 'getnodes', sender: A.id });
	await h.eventually(async () => hits(await log(A, '__in', in9), [M_CODE]), (x) => (x[M_CODE] ?? []).includes('nodes'), 'R15 SHARE: a nodes request is answered with it from now on', 15000);
	await h.finish(browser);
});
