// THE HOST LEAVES WHILE A GUEST IS STILL JOINING. A guest takes the scene from its host alone and asks that host what a
// third person made before its own link to them worked (`getmissed`, guest-late-parts). When the host left in that gap
// nobody was asked any more: the move never showed and the new object never came. Now the guest asks one person who is
// still there (wire/handshake.js missedStandIn), and that page answers a guest its host told it about
// (sessionHandshake.sendMissed).
//   1. A host, B maker, C other, G guest. G's side of the links to B and C waits for a word. G joins and gets the scene;
//      B moves a box and makes a new object (they reach A and C, never G); A leaves the session; then G links to B and C.
//      G gets both from C, C's next edit lands there, and the three pages agree.
//   2. A host, B maker, G guest, and A's tab simply closes: only the maker is left, and it is asked about its own work.
//   3. As 2, then an ask of the guest WAITS in the maker's line (two asks at once: the second has its turn a little later)
//      and the maker's scene is private before that turn: nothing of it is sent, the guest does not get what was made there.
// Counterfactual (c9f94d334, the same rows): G keeps the box where it was and never gets the new object, in both parts.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- node tests/e2e/guest-gap-host-left.test.cjs
const h = require('./helpers.cjs');

/** G: what it says to anybody but window.__near over the signalling link waits until window.__link() */
const HOLD_LINK = () => {
	const send = WebSocket.prototype.send, held = [];
	let open = false;
	WebSocket.prototype.send = function (d) {
		let dst = null;
		try { dst = JSON.parse(d).dst; } catch { /* not a signalling line */ }
		!open && dst && dst !== window.__near ? held.push(() => send.call(this, d)) : send.call(this, d);
	};
	window.__link = () => { open = true; const n = held.length; held.splice(0).forEach((f) => { try { f(); } catch { /* the signalling link was renewed meanwhile: the app dials again */ } }); return n; };
};
/** run `body` (S the test api, pc the peer handler, g the objects, arg) in a page @param {any} p @param {string} body @param {any} [arg] */
const inPage = (p, body, arg) =>
	p.page.evaluate(([src, a]) => {
		const S = window.__tp.test.v1;
		let pc, g;
		S.peers.subscribe((v) => (pc = v))();
		S.objectsGroup.subscribe((v) => (g = v))();
		return new Function('S', 'pc', 'g', 'arg', src)(S, pc, g, a);
	}, [body, arg ?? null]);
const create = (p, shape) => inPage(p, "S.commandsHandler.sceneCommand('/create ' + arg); const id = g.children[g.children.length - 1].uuid; S.objectActions.deselectObject(); return id;", shape);
/** the x of an object on a page, null when the page does not hold it */
const xOf = (p, uuid) => inPage(p, "const o = g?.getObjectByProperty('uuid', arg); return o ? Math.round(o.position.x * 100) / 100 : null;", uuid);
/** a move as the gizmo's release sends it: applied here, then sent */
const move = (p, uuid, x) =>
	inPage(p, "const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = arg[1]; o.updateMatrix(); pc.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });", [uuid, x]);
const linked = (p, id) => inPage(p, 'return pc.openedPeers.has(arg) && !!pc.connections[arg]?.open;', id);

/** An ask waits in B's line, B's scene is private before its turn. @param {any} B the page asked @param {any} G the guest @param {string} tag */
async function waitedAsk(B, G, tag) {
	// B: counts what it sends G from the moment it is private; on the second ask of the pair it marks its scene private
	// (as asset-ask-scope does) a little later, well before that ask's turn, and makes an object there
	await inPage(B, `const c = pc.connections[arg[0]], send = c.send.bind(c);
		window.__out = []; window.__saw = 0; window.__made = null;
		c.send = (m, ...r) => { if (window.__private) window.__out.push([String(m?.type), m?.missed === true]); return send(m, ...r); };
		c.on('data', (d) => {
			if (d?.type !== 'getmissed' || (d.from !== 'nobody-' + arg[1] && d.from !== arg[1])) return;
			if (++window.__saw !== 2) return;
			setTimeout(() => {
				S.levels.currentLevel.update((l) => ({ ...l, private: true }));
				window.__private = true;
				S.commandsHandler.sceneCommand('/create box');
				window.__made = g.children[g.children.length - 1].uuid;
				S.objectActions.deselectObject();
			}, 60);
		});`, [G.id, B.id]);
	await inPage(G, "const c = pc.connections[arg]; c.send({ type: 'getmissed', from: 'nobody-' + arg }); c.send({ type: 'getmissed', from: arg });", B.id);
	await B.page.waitForTimeout(2500);
	const b = await inPage(B, 'let l; S.levels.currentLevel.subscribe((v) => (l = v))(); return { saw: window.__saw, made: window.__made, private: l?.private === true, out: window.__out, n: g.children.length };');
	h.check(b.saw === 2 && b.private && !!b.made && b.n === 3, `${tag}premise: both asks came, then the page asked went private and made an object there (${JSON.stringify({ ...b, out: undefined })})`);
	h.check(!b.out.some((m) => m[1] || m[0] === 'delete'), `${tag}the ask that waited is not answered from the private scene (${JSON.stringify(b.out)})`);
	h.check((await xOf(G, b.made)) === null && (await inPage(G, 'return g.children.length;')) === 2, `${tag}and the guest holds nothing of it`);
}

/** @param {any} browser @param {string} tag @param {boolean} other with a fourth page @param {(A: any) => Promise<void>} leave @param {(B: any, G: any, tag: string) => Promise<void>} [then] */
async function part(browser, tag, other, leave, then) {
	const A = await h.setupPage(browser, 'host' + tag);
	const B = await h.setupPage(browser, 'maker' + tag);
	const C = other ? await h.setupPage(browser, 'other' + tag) : null;
	const G = await h.setupPage(browser, 'guest' + tag, { init: HOLD_LINK });
	await h.connect(B, A, 1500);
	if (C) await h.connect(C, A, 1500);
	const box = await create(A, 'box');
	const stay = [B, ...(C ? [C] : [])];
	await h.eventually(async () => Promise.all(stay.map((p) => xOf(p, box))), (v) => v.every((x) => x !== null), `${tag}premise: the others hold the host's box`, 15000);
	if (C) await h.eventually(async () => [await linked(B, C.id), await linked(C, B.id)], (v) => v[0] && v[1], `${tag}premise: maker and other are linked`, 20000);
	await G.page.evaluate((id) => (window.__near = id), A.id);
	await h.connect(G, A, 1500);
	await h.eventually(() => xOf(G, box), (v) => v !== null, `${tag}premise: the guest got the box from the host`, 15000);
	const was = await xOf(G, box);

	// the gap: the maker works, the guest is not linked to it
	await move(B, box, 3);
	const made = await create(B, 'sphere');
	await h.eventually(async () => [await xOf(A, box), await xOf(A, made), ...(C ? [await xOf(C, box), await xOf(C, made)] : [])], (v) => v[0] === 3 && v[1] !== null && (!C || (v[2] === 3 && v[3] !== null)), `${tag}premise: the move and the new object reached the pages that are linked`, 15000);
	await G.page.waitForTimeout(1000);
	h.check((await xOf(G, box)) === was && (await xOf(G, made)) === null, `${tag}premise: the guest, not linked to the maker, has neither`);

	await leave(A);
	await h.eventually(() => inPage(G, 'return !pc.connections[arg]?.open;', A.id), (v) => v === true, `${tag}premise: the guest's link to the host is gone`, 60000);
	await G.page.evaluate(() => window.__link());
	await h.eventually(() => linked(G, B.id), (v) => v === true, `${tag}premise: the guest and the maker link`, 30000);

	await h.eventually(() => xOf(G, box), (v) => v === 3, `${tag}the guest gets the maker's move though the host has left`, 30000);
	await h.eventually(() => xOf(G, made), (v) => v !== null, `${tag}and the object the maker made`, 30000);
	const next = C ?? B;
	await move(next, box, 5);
	await h.eventually(() => xOf(G, box), (v) => v === 5, `${tag}the next edit of the page that answered still lands`, 15000);
	// the later asks (4 s, 20 s) change nothing
	await G.page.waitForTimeout(6000);
	const end = await Promise.all([G, ...stay].map(async (p) => [await xOf(p, box), await xOf(p, made), await inPage(p, 'return g.children.length;')]));
	h.check(end.every((v) => JSON.stringify(v) === JSON.stringify(end[0])) && end[0][0] === 5 && end[0][2] === 2, `${tag}and the pages that stayed agree, nothing doubled (${JSON.stringify(end)})`);
	if (then) await then(B, G, tag);
	for (const p of [G, ...stay]) await p.page.close().catch(() => {});
}

h.run(async () => {
	const browser = await h.launch();
	await part(browser, '1 ', true, (A) => inPage(A, 'pc.leaveSession();'));
	await part(browser, '2 ', false, (A) => A.page.close());
	await part(browser, '3 ', false, (A) => A.page.close(), waitedAsk);
	await h.finish(browser);
});
