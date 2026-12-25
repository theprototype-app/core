// @ts-nocheck
// NET-05: THE LATE-JOIN LISTS KEEP THEIR DOCUMENTS AND THEIR ORDER.
//
// What a peer says when a link opens is one synchronous run of direct sends (peerHandler `sendHandshake`): the
// scene singletons it pushes, the requests it makes (`requestFullState`), then the game, kit and behaviour
// documents. A consented objects reply repeats the world's look (`pushWorldState`). Both are built from one
// list of rows; this suite pins what goes out and in which order on a JOIN (both ends), on the objects REPLY,
// and on a HEAL (both ends), read from the direct-send ring (`wireSend.stats().recent`: types only).
//
// The expected orders were captured on the commit BEFORE the lists were merged (hand-kept lines), so a row
// that moves, drops or doubles goes red here (the joining end was changed on purpose since: see `join`). LATE_JOIN_CAPTURE=1 prints the slices instead of judging them.
const h = require('./helpers.cjs');

const CAPTURE = process.env.LATE_JOIN_CAPTURE === '1';
const stats = (p) => p.page.evaluate(() => window.__tp.test.v1.wireSend.stats());
/** the direct sends since `n0` (a `stats().direct` read earlier), oldest first */
const since = async (p, n0) => {
	const s = await stats(p);
	const n = s.direct - n0;
	return n > s.recent.length ? null : s.recent.slice(s.recent.length - n);
};
/** the handshake's run inside `types`: from its `hosts` line to its last line, `getproject` */
const handshakeOf = (types) => {
	const end = types.lastIndexOf('getproject');
	const start = types.lastIndexOf('hosts', end);
	return start < 0 || end < 0 ? [] : types.slice(start, end + 1);
};
/** the first run that opens with `first` AFTER the handshake, `n` long */
const runAfterHandshake = (types, first, n) => {
	const from = types.indexOf(first, types.lastIndexOf('getproject') + 1);
	return from < 0 ? [] : types.slice(from, from + n);
};
const same = (got, want, label) => {
	if (CAPTURE) return console.log(`CAPTURE ${label}: ${JSON.stringify(got)}`);
	h.check(JSON.stringify(got) === JSON.stringify(want), label, `got ${JSON.stringify(got)}`);
};

// One handshake, as captured before the merge. HEAD: who is here. SINGLETONS: the scene documents (the host has a
// look, so its `scenepost` is in; tempo and routing ride here and nowhere else). Then the presets, the object ask,
// the state ask, the game and kit documents, the two per-peer asks.
const HEAD = ['hosts', 'userdata', 'modules', 'getchat'];
const SINGLETONS = ['environment', 'music', 'scenephysics', 'transport', 'patch'];
const PRESETS = ['handmodel', 'envpresets', 'matpresets'];
const TAIL = ['game', 'kit', 'getmodulestate', 'getproject'];
// toward a link without the `getstate` feature the state ask is the requests one by one (wire/registry.js STATE_PULLS)
const PULLS = ['gettriggers', 'getnodes', 'getannotations', 'getjoints', 'getanim', 'getscenepost', 'getscenebake', 'getroomanchor', 'getshadergraphs', 'gethuds', 'gethudvalues', 'getseqs', 'gettpchats', 'getunderlays'];
const shake = (asks) => [...HEAD, ...SINGLETONS, 'scenepost', ...PRESETS, 'atscene', 'getobjects', ...asks, ...TAIL];
// the end that JOINS a session states no scene document of its own: the host's world is the one that counts (its own
// goes with the objects the person shares, or not at all)
const join = (asks) => [...HEAD, ...PRESETS, 'atscene', 'getobjects', ...asks, 'getmodulestate', 'getproject'];
const JOINER = join(['getstate']);
const HOST = shake(['getstate']);
const HEAL_ASKS = shake(['getstate']);
const OLD = shake(PULLS);
// the objects answer: the same documents minus tempo and routing, the game and kit straight after
const REPLY = ['environment', 'music', 'scenephysics', 'scenepost', 'game', 'kit'];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 500));
		s.scenePost.addPostEffect('huesaturation');
	});
	const B = await h.setupPage(browser, 'B');
	const a0 = (await stats(A)).direct;
	const b0 = (await stats(B)).direct;
	h.check(Array.isArray((await stats(A)).recent), 'premise: the direct-send ring is readable');
	await h.connect(B, A);
	await h.eventually(async () => (await since(A, a0))?.includes('getproject') && (await since(B, b0))?.includes('getproject'), (v) => v, 'premise: both ends sent a handshake');
	await new Promise((r) => setTimeout(r, 3000));

	const joinA = await since(A, a0);
	const joinB = await since(B, b0);
	if (CAPTURE) console.log(`CAPTURE raw A: ${JSON.stringify(joinA)}\nCAPTURE raw B: ${JSON.stringify(joinB)}`);
	same(handshakeOf(joinB), JOINER, 'JOIN, the joiner: its presets and its asks, in order, and no scene document');
	same(handshakeOf(joinA), HOST, 'JOIN, the host: the same rows, with its look');
	same(runAfterHandshake(joinA, 'environment', REPLY.length), REPLY, 'REPLY: the objects answer repeats the look, minus tempo and routing');

	// HEAL: the lower id closes its end and redials in the reconnect window (net-relink's way)
	const [L, Z] = A.id < B.id ? [A, B] : [B, A];
	const openTo = (p, id) =>
		p.page.evaluate((pid) => {
			let pc;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return !!pc.connections[pid]?.open && pc.openedPeers.has(pid);
		}, id);
	const l0 = (await stats(L)).direct;
	const z0 = (await stats(Z)).direct;
	await L.page.evaluate((id) => {
		let pc;
		window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
		pc.connections[id].close();
	}, Z.id);
	await h.eventually(async () => (await since(L, l0))?.includes('getproject') && (await since(Z, z0))?.includes('getproject'), (v) => v, 'premise: both ends sent a handshake again', 40000);
	await h.eventually(async () => (await openTo(L, Z.id)) && (await openTo(Z, L.id)), (v) => v, 'premise: the link is open both ways again', 30000);
	await new Promise((r) => setTimeout(r, 3000));
	const healL = await since(L, l0);
	const healZ = await since(Z, z0);
	if (CAPTURE) console.log(`CAPTURE raw L: ${JSON.stringify(healL)}\nCAPTURE raw Z: ${JSON.stringify(healZ)}`);
	if (!CAPTURE) h.check(!!healL?.includes('relink') || !!healZ?.includes('relink'), 'premise: it was a heal (a relink went out)');
	same(handshakeOf(healL ?? []), HEAL_ASKS, 'HEAL, the end that redials: the same rows in the same order');
	same(handshakeOf(healZ ?? []), HEAL_ASKS, 'HEAL, the other end: the same rows in the same order');

	// A LINK WITHOUT THE FEATURE: the state ask goes out as the requests one by one, in the list's order
	const a1 = (await stats(A)).direct;
	const C = await h.setupPage(browser, 'C', { storage: { debugFeaturesOff: 'getstate' } });
	const c0 = (await stats(C)).direct;
	await h.connect(C, A);
	await h.eventually(async () => (await since(A, a1))?.includes('getproject') && (await since(C, c0))?.includes('getproject'), (v) => v, 'premise: the third page and the host sent a handshake');
	await new Promise((r) => setTimeout(r, 3000));
	const oldC = await since(C, c0);
	const oldA = await since(A, a1);
	if (CAPTURE) console.log(`CAPTURE raw C: ${JSON.stringify(oldC)}\nCAPTURE raw A2: ${JSON.stringify(oldA)}`);
	// C's FIRST handshake is the one to the host (it meets B after)
	const firstEnd = (oldC ?? []).indexOf('getproject');
	const firstC = firstEnd < 0 ? [] : oldC.slice(oldC.lastIndexOf('hosts', firstEnd), firstEnd + 1);
	same(firstC, join(PULLS), 'NO FEATURE, the joiner: the requests one by one, in the list order');
	same(handshakeOf(oldA ?? []), OLD, 'NO FEATURE, the host: the requests one by one, in the list order');

	await h.finish(browser);
});
