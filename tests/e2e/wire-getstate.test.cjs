// THE `getstate` FEATURE (wireProto.FEATURES): one ask for the current state of a scene.
//
// A link whose both ends announce `getstate` sends ONE request where the burst sent 14; the answer side puts each
// kind back through the whole dispatch chain, so it sends what the 14 separate requests would have got, in the same
// order. A peer without the feature keeps the 14 requests. Proven on real links:
//   1  both ends announce the feature (`modules`), and the burst toward such a peer is atscene + getobjects + getstate
//   2  the answer to one `getstate` is the answer to the 14 requests: same messages, same order
//   3  an asker standing in another scene gets the same (smaller) answer either way: no scene content
//   4  a page with the feature switched off (`debugFeaturesOff`): both ends send the 14 requests to each other
//
// Run: APP_URL=https://theprototype.app:7020/ node tests/e2e/wire-getstate.test.cjs
const h = require('./helpers.cjs');

const PULLS = ['gettriggers', 'getnodes', 'getannotations', 'getjoints', 'getanim', 'getscenepost', 'getscenebake', 'getroomanchor', 'getshadergraphs', 'gethuds', 'gethudvalues', 'getseqs', 'gettpchats', 'getunderlays'];

const inPage = (peer, body, arg) =>
	peer.page.evaluate(
		([src, a]) => {
			let pc = null;
			window.__tp.test.v1.peers.subscribe((v) => (pc = v))();
			return Object.getPrototypeOf(async function () {}).constructor('s', 'pc', 'arg', src)(window.__tp?.test.v1, pc, a);
		},
		[body, arg ?? null]
	);

/** record the type of everything this page sends to one peer from now on (pass-through) */
const spy = (peer, toId) =>
	inPage(
		peer,
		`const conn = pc.connections?.[arg];
		if (!conn) return false;
		window.__sent = [];
		if (!conn.__spied) {
			conn.__spied = true;
			const orig = conn.send.bind(conn);
			conn.send = (m, ...rest) => { try { window.__sent.push(String(m?.type)); } catch {} return orig(m, ...rest); };
		}
		return true;`,
		toId
	);
const sent = (peer) => peer.page.evaluate(() => window.__sent.slice());
const clear = (peer) => peer.page.evaluate(() => void (window.__sent = []));
const raw = (peer, toId, msgs) => inPage(peer, 'const c = pc.connections?.[arg.to]; if (!c?.open) return false; for (const m of arg.msgs) c.send(m); return true;', { to: toId, msgs });
const features = (peer, ofId) => inPage(peer, 'return s.wireProto.peerFeatures()[arg] ?? null', ofId);
const burst = (peer, toId) => inPage(peer, 'const c = pc.connections?.[arg]; if (!c?.open) return false; pc.requestFullState(c, { arriving: true }); return true;', toId);

/** what `answerer` sends `asker` for these raw messages, less what it sends anyway while idle (clock, presence) */
async function answerTo(asker, answerer, msgs, idle) {
	await clear(answerer);
	await raw(asker, answerer.id, msgs);
	await asker.page.waitForTimeout(3000);
	return (await sent(answerer)).filter((t) => !idle.has(t));
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1100));
		s.objectActions.deselectObject();
		await s.levels.saveSceneAsLevel('Arena');
	});
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// ---- 1. both ends announce it, and the burst is one ask ----------------------------------
	console.log('\n=== 1. the feature on a link ===');
	await h.eventually(() => features(A, B.id), (f) => Array.isArray(f) && f.includes('getstate'), "A holds B's features, getstate among them", 15000);
	await h.eventually(() => features(B, A.id), (f) => Array.isArray(f) && f.includes('getstate'), "B holds A's features, getstate among them", 15000);
	h.check((await spy(A, B.id)) && (await spy(B, A.id)), 'premise: both ends record what they send the other');
	// what each end sends the other with nobody asking (clock, presence): not part of any answer
	await A.page.waitForTimeout(4000);
	// (`camera` = a peer's view, `volidx` = the saved-scenes index: both go out on their own events, asked or not)
	const idle = new Set([...(await sent(A)), ...(await sent(B)), 'clockping', 'clockpong', 'camera', 'volidx']);
	console.log(`  idle traffic: ${[...idle].join(' ') || '(none)'}`);
	h.check(![...idle].some((t) => t.startsWith('get')), 'premise: no request is on the wire while nobody asks');

	await clear(B);
	h.check(await burst(B, A.id), 'B asks A for the full state');
	await B.page.waitForTimeout(500);
	const asked = (await sent(B)).filter((t) => !idle.has(t) || t === 'atscene');
	h.check(asked.join() === 'atscene,getobjects,getstate', `toward a peer with the feature the burst is atscene + getobjects + ONE getstate (${asked.join()})`);
	await B.page.waitForTimeout(3000);

	// ---- 2. the same answer as the 14 requests ------------------------------------------------
	console.log('\n=== 2. one ask, the same answer ===');
	const one = await answerTo(B, A, [{ type: 'getstate', ask: 'k1' }], idle);
	const many = await answerTo(B, A, PULLS.map((type) => (type === 'getnodes' ? { type, ask: 'k1' } : { type })), idle);
	console.log(`  getstate -> ${one.join(' ')}`);
	console.log(`  14 asks  -> ${many.join(' ')}`);
	h.check(one.length >= 3, `premise: the answer is not empty (${one.length} messages)`);
	h.check(one.join() === many.join(), 'A answers one getstate with the messages the 14 requests get, in the same order');
	h.check(!one.includes('triggers') || !one.includes('nodes') || one.indexOf('triggers') < one.indexOf('nodes'), 'the trigger history still leaves ahead of the nodes');

	// ---- 3. an asker in another scene ---------------------------------------------------------
	console.log('\n=== 3. an asker standing in another scene ===');
	const stamp = await inPage(B, 'return Date.now() + 60000');
	const elsewhere = { type: 'atscene', scene: 'Elsewhere', hash: 'e1e1e1e1', at: stamp };
	await raw(B, A.id, [elsewhere]);
	await h.eventually(
		() => inPage(A, 'let v; s.peerScenes.peerScenes.subscribe((x) => (v = x))(); return v?.[arg]?.scene ?? null', B.id),
		(x) => x === 'Elsewhere',
		'premise: A reads B as standing in another scene',
		10000
	);
	const oneAway = await answerTo(B, A, [{ type: 'getstate', ask: 'k2' }], idle);
	const manyAway = await answerTo(B, A, PULLS.map((type) => (type === 'getnodes' ? { type, ask: 'k2' } : { type })), idle);
	console.log(`  getstate -> ${oneAway.join(' ') || '(nothing)'}`);
	console.log(`  14 asks  -> ${manyAway.join(' ') || '(nothing)'}`);
	h.check(oneAway.join() === manyAway.join(), 'from another scene, one getstate is answered exactly like the 14 requests');
	h.check(oneAway.length < one.length, `the scene's content is withheld from it either way (${oneAway.length} messages against ${one.length})`);

	// ---- 4. a peer without the feature --------------------------------------------------------
	console.log('\n=== 4. a peer without the feature ===');
	const C = await h.setupPage(browser, 'C', { storage: { debugFeaturesOff: 'getstate' } });
	await h.connect(C, A);
	await h.eventually(() => features(A, C.id), (f) => Array.isArray(f) && !f.includes('getstate'), "A holds C's features, and getstate is not among them", 15000);
	h.check((await spy(A, C.id)) && (await spy(C, A.id)), 'premise: both ends record what they send the other');
	await clear(A);
	h.check(await burst(A, C.id), 'A asks C for the full state');
	await A.page.waitForTimeout(500);
	const toOld = (await sent(A)).filter((t) => t.startsWith('get'));
	h.check(toOld.join() === ['getobjects', ...PULLS].join(), `toward a peer without the feature A sends the 14 requests, as before (${toOld.length} asks, getstate: ${toOld.includes('getstate')})`);
	await clear(C);
	h.check(await burst(C, A.id), 'C asks A for the full state');
	await C.page.waitForTimeout(500);
	const fromOld = (await sent(C)).filter((t) => t.startsWith('get'));
	h.check(fromOld.join() === ['getobjects', ...PULLS].join(), `a page without the feature sends the 14 requests itself (${fromOld.length} asks)`);

	await h.finish(browser);
});
