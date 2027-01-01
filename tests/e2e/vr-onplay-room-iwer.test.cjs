// A headset player and the rest of the room agree on who plays: the page in the headset says about itself what the others
// say about it. Three peers: A runs the physics and plays on a screen, B is in Interact in the emulated Quest 3 (IWER),
// C sits in the editor.
//   1. A behaviour's `this.players()` is the same list on every page, B in it; where_are_users on B says B plays.
//   2. A closes its page: a player must run the game on, and B is the only one left. Exactly one page steps the world, and
//      B and C both name B (before, C waited for B while B thought nobody played: the world stood still).
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { init: iwer.initScript() });
	const C = await h.setupPage(browser, 'C');
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0, restitution: 1 } });
		s.commandsHandler.sceneCommand('/create Box 0.5 0.5 0.5');
		s.nodesHandler.createFlowNode({ id: 'who', type: 'behaviour', position: { x: 0, y: 0 }, data: { name: 'who', code: 'export default behaviour({ state: { n: 0 } });' } });
	});
	await h.connect(B, A);
	await h.connect(C, A);
	const ids = {};
	for (const P of [A, B, C]) ids[P.name ?? [A, B, C].indexOf(P)] = P.id2 = await P.page.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p.peer.id; });
	const say = (id) => (id === A.id2 ? 'A' : id === B.id2 ? 'B' : id === C.id2 ? 'C' : String(id));
	const look = async (P) => {
		const r = await P.page.evaluate(() => {
			const s = window.__tp.test.v1, read = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
			const inst = s.behaviours.runtime.instances.get('who');
			const y = read(s.objectsGroup)?.children[0]?.position.y;
			return { players: inst?.ctx?.players?.() ?? null, steps: read(s.physics.simulating) === true, remote: read(s.physics.remoteSimulating) ?? null, pick: s.physics.successionDebug()?.last?.pick ?? null, y, open: [...(read(s.peers).openedPeers ?? [])].length };
		});
		return { ...r, players: r.players?.map(say).sort().join('') ?? 'no behaviour', remote: say(r.remote), pick: say(r.pick) };
	};
	const room = async (...who) => Object.fromEntries(await Promise.all(who.map(async (P) => [say(P.id2), await look(P)])));
	await h.eventually(() => room(A, B, C), (r) => Object.values(r).every((x) => x.open === 2 && x.players === ''), 'premise: three pages linked, the behaviour on each, nobody plays', 20000);

	console.log('1. who plays, asked on each page');
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await A.page.evaluate(async () => { const s = window.__tp.test.v1; let on; s.physics.simulating.subscribe((v) => (on = v))(); if (!on) await s.physics.toggleSimulation(); });
	await iwer.enter(B.page);
	await B.page.evaluate(() => window.__tp.test.v1.editorMode.set('interact'));
	await h.eventually(() => room(A, B, C), (r) => Object.values(r).every((x) => x.players === 'AB'), 'this.players() is A and B on all three pages', 10000);
	await h.eventually(() => room(A, B, C), (r) => r.A.steps && !r.B.steps && r.B.remote === 'A' && r.C.remote === 'A', 'premise: A runs the physics, B and C know it', 15000);
	const where = await B.page.evaluate(async () => (await (await import('/src/lib/connector/whereAreUsers.js')).whereAreUsers()).users.map((u) => ({ you: !!u.you, mode: u.mode })));
	h.check(where.filter((u) => u.mode === 'playing').length === 2 && where.some((u) => u.you && u.mode === 'playing'), `where_are_users on B: two people play, B itself is one (${JSON.stringify(where)})`);

	console.log('2. the page that runs the physics leaves');
	await A.page.close({ runBeforeUnload: true });
	const after = await h.eventually(() => room(B, C), (r) => r.B.steps && !r.C.steps && r.C.remote === 'B' && r.B.pick === 'B' && r.C.pick === 'B', 'exactly one page runs it on, B, and both name B', 45000);
	void after;
	await B.page.waitForTimeout(1500);
	const r = await room(B, C);
	h.check([r.B.steps, r.C.steps].filter(Boolean).length === 1, `still one page a moment later (${JSON.stringify(r)})`);
	h.check(r.B.players === 'B' && r.C.players === 'B', `this.players() is B on both (${r.B.players} / ${r.C.players})`);
	await h.finish(browser);
});
