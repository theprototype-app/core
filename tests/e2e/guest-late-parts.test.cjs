// A GUEST GETS WHAT A THIRD PERSON MADE WHILE IT WAS JOINING. A guest takes the scene from its host alone; its links to
// the others open later. What one of them sent in between reached the host and never the guest: a model whose meshes
// leave after its root (an agent's build on a slow page) stayed an empty object there. Now the guest asks its host for it
// once that link works (`getmissed`, sessionHandshake.sendMissed).
//   A host, B maker, G guest. B's glTF exports wait for a word, and so does G's side of the link to B, so the order is
//   sure: the root reaches A, G joins and gets it empty, the meshes and one whole new object reach A, then G and B link.
// Counterfactual: without the ask G keeps 0 meshes and never gets the second object.
// The same gap for what G ALREADY holds: B moves one object, colours one and removes one, and makes a model of more parts
// than the first version sent (400). G gets each from the host (replaced in place), and the host's next edit still lands. Counterfactual (a3a7d0123): the move and the colour never show,
// the big model is not sent (over 400 parts).
// PUT INTO A GROUP in the gap: the guest has it in that group too (counterfactual: it stays at the top level).
// THE GUEST TAKES HOLD of an object before the answer lands (its lock is held back here, so the host cannot know): the
// answer is dropped there WITHOUT the guest's older copy going back to the host (counterfactual: the host loses the
// maker's move), and the guest asks again when it lets go. A replace that is NOT such an answer is refused aloud as ever.
// TAKEN OUT of a group in the gap: at the top level on the guest too.
// TWO PEOPLE ASKED ABOUT AT ONCE (last part, own pages): the host answers one ask each 250 ms, the second waits its turn
// and is answered too (counterfactual: an early ask dropped leaves the second maker's object missing).
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- node tests/e2e/guest-late-parts.test.cjs
const h = require('./helpers.cjs');

/** B: an export answers only when window.__exports() was called */
const HOLD_EXPORTS = () => {
	const read = FileReader.prototype.readAsDataURL, held = [];
	let open = false;
	FileReader.prototype.readAsDataURL = function (b) { open ? read.call(this, b) : held.push(() => read.call(this, b)); };
	window.__exports = () => { open = true; held.splice(0).forEach((f) => f()); };
};
/** G: what it says to window.__far over the signalling link waits until window.__link() */
const HOLD_LINK = () => {
	const send = WebSocket.prototype.send, held = [];
	let open = false;
	WebSocket.prototype.send = function (d) {
		let dst = null;
		try { dst = JSON.parse(d).dst; } catch { /* not a signalling line */ }
		!open && dst && dst !== window.__near ? held.push(() => send.call(this, d)) : send.call(this, d);
	};
	window.__link = () => { open = true; const n = held.length; held.splice(0).forEach((f) => f()); return n; };
};

/** @param {any} page @param {string} uuid */
const look = (page, uuid) =>
	page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const all = [];
		g.traverse((o) => o.uuid === uuid && all.push(o));
		let meshes = 0;
		all[0]?.traverse((o) => o.isMesh && meshes++);
		return `${all.length} object, ${meshes} meshes`;
	}, uuid);
/** a model of `n` meshes the way an import is added; its id @param {any} page @param {string} name @param {number} n */
const addModel = (page, name, n, plain = false) =>
	page.evaluate(([name, n, plain]) => {
		const s = window.__tp.test.v1, T = s.THREE;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const root = new T.Group();
		root.name = name;
		for (let i = 0; i < n; i++) {
			// plain: a box as the app makes it, which travels as its recipe (no export to wait for)
			const m = new T.Mesh(plain ? new T.BoxGeometry(0.4, 0.4, 0.4) : new T.BoxGeometry(0.4, 0.4, 0.4).toNonIndexed(), new T.MeshStandardMaterial({ color: '#a0622c' }));
			m.position.x = i % 40;
			m.position.z = Math.floor(i / 40);
			root.add(m);
		}
		g.add(root);
		s.commandsHandler.sendObjects(null, root);
		return root.uuid;
	}, [name, n, plain]);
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
/** "x colour" of an object on a page, null when the page does not hold it */
const state = (p, uuid) => inPage(p, "const o = g?.getObjectByProperty('uuid', arg); return o ? Math.round(o.position.x * 100) / 100 + ' ' + o.material?.color?.getHexString() : null;", uuid);
/** a move as the gizmo's release sends it: applied here, then sent */
/** the id of the object's parent, 'top' at the top level */
const under = (p, uuid) => inPage(p, "const o = g?.getObjectByProperty('uuid', arg); return o ? (o.parent === g ? 'top' : o.parent.uuid) : null;", uuid);
const move = (p, uuid, x) =>
	inPage(p, "const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = arg[1]; o.updateMatrix(); pc.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });", [uuid, x]);

/** Two makers, a guest linked to neither, and its asks about both in one tick @param {any} browser */
async function twoAtOnce(browser) {
	const A = await h.setupPage(browser, 'host two');
	const B = await h.setupPage(browser, 'maker one');
	const C = await h.setupPage(browser, 'maker two');
	const G = await h.setupPage(browser, 'guest two', { init: HOLD_LINK });
	await h.connect(B, A, 1500);
	await h.connect(C, A, 1500);
	const box = await create(A, 'box');
	await h.eventually(async () => [await state(B, box), await state(C, box)], (v) => v.every((x) => x !== null), 'two at once, premise: both makers hold the host\'s box', 15000);
	await G.page.evaluate((id) => (window.__near = id), A.id);
	await h.connect(G, A, 1500);
	await h.eventually(() => state(G, box), (v) => v !== null, 'two at once, premise: the guest got the box from the host', 15000);
	const one = await create(B, 'sphere');
	const two = await create(C, 'cone');
	await h.eventually(async () => [await state(A, one), await state(A, two)], (v) => v.every((x) => x !== null), 'two at once, premise: both new objects reached the host', 15000);
	await G.page.waitForTimeout(1000);
	h.check((await state(G, one)) === null && (await state(G, two)) === null, 'two at once, premise: the guest has neither');
	// A: when each answer leaves
	await inPage(A, 'const c = pc.connections[arg], send = c.send.bind(c); window.__left = []; c.send = (m, ...r) => { if (m?.missed === true) window.__left.push(performance.now()); return send(m, ...r); };', G.id);
	await inPage(G, "const c = pc.connections[arg[0]]; c.send({ type: 'getmissed', from: arg[1] }); c.send({ type: 'getmissed', from: arg[2] });", [A.id, B.id, C.id]);
	await h.eventually(async () => [await state(G, one), await state(G, two)], (v) => v.every((x) => x !== null), 'two at once: the guest gets what both of them made', 15000);
	const left = await A.page.evaluate(() => window.__left);
	h.check(left.length === 2 && left[1] - left[0] >= 200, `two at once: the second ask waited its turn (${left.length} answers, ${Math.round(left[1] - left[0])} ms apart)`);
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'maker', { init: HOLD_EXPORTS });
	const G = await h.setupPage(browser, 'guest', { init: HOLD_LINK });
	await h.connect(B, A, 1500);
	const box = await create(A, 'box');
	const ball = await create(A, 'sphere');
	const cone = await create(A, 'cone');
	const hold = await create(A, 'box');
	const kid = await create(A, 'box');
	const hold2 = await create(A, 'box');
	const kid2 = await create(A, 'box');
	const grp = await inPage(A, "S.commandsHandler.sceneCommand('/group Shelf'); const id = g.children[g.children.length - 1].uuid; S.objectActions.deselectObject(); return id;");
	await inPage(A, "S.objectActions.moveObjectToGroup(arg[0], arg[1]);", [kid2, grp]);
	await h.eventually(async () => [await state(B, cone), await under(B, grp), await under(B, kid2)], (v) => v[0] !== null && v[1] === 'top' && v[2] === grp, 'premise: the maker holds the host\'s objects', 15000);
	const model = await addModel(B.page, 'Model', 2);
	await h.eventually(() => look(A.page, model), (v) => v === '1 object, 0 meshes', 'premise: the host has the model, still empty', 15000);
	await G.page.evaluate((id) => (window.__near = id), A.id);
	await h.connect(G, A, 1500);
	await h.eventually(() => look(G.page, model), (v) => v === '1 object, 0 meshes', 'premise: the guest got it from the host, empty', 15000);

	const before = [await state(G, box), await state(G, ball), await state(G, cone)];
	h.check(before.every((v) => v !== null), `premise: the guest holds the three objects (${JSON.stringify(before)})`);
	await move(B, box, 3);
	await inPage(B, "S.materialsHandler.setObjectColor(arg, '#ff00aa');", ball);
	await inPage(B, "S.commandsHandler.sceneCommand('/clear ' + arg);", cone);
	await move(B, hold, 7);
	await inPage(B, "S.objectActions.moveObjectToGroup(arg[0], arg[1]); S.objectActions.moveObjectToGroup(arg[2], 'root');", [kid, grp, kid2]);
	await h.eventually(async () => [await state(A, hold), await under(A, kid), await under(A, kid2)], (v) => /^7 /.test(v[0] ?? '') && v[1] === grp && v[2] === 'top', 'premise: a second move and the grouping reached the host', 15000);
	const big = await addModel(B.page, 'Big', 700, true);
	await h.eventually(async () => [await state(A, box), await state(A, ball), await state(A, cone), await look(A.page, big)], (v) => /^3 /.test(v[0]) && / ff00aa$/.test(v[1]) && v[2] === null && v[3] === '1 object, 700 meshes', 'premise: the move, the colour, the removal and the big model reached the host', 60000);
	const second = await addModel(B.page, 'Second', 1);
	await B.page.evaluate(() => window.__exports());
	await h.eventually(() => look(A.page, model), (v) => v === '1 object, 2 meshes', 'premise: the meshes reached the host', 20000);
	await h.eventually(() => look(A.page, second), (v) => v === '1 object, 1 meshes', 'premise: and a second model', 20000);
	await G.page.waitForTimeout(1000);
	h.check((await look(G.page, model)) === '1 object, 0 meshes' && (await look(G.page, second)) === '0 object, 0 meshes', 'premise: the guest, not linked to the maker, has neither');
	const gap = [await state(G, box), await state(G, ball), await state(G, cone), await look(G.page, big)];
	h.check(gap[0] === before[0] && gap[1] === before[1] && gap[2] === before[2] && gap[3] === '0 object, 0 meshes', `premise: nor the move, the colour, the removal or the big model (${JSON.stringify(gap)})`);

	h.check((await under(G, kid)) === 'top' && (await under(G, kid2)) === grp && /^0 /.test((await state(G, hold)) ?? ''), 'premise: nor the two groupings or the second move');
	// the guest takes hold of one of them, and the host does not hear of it yet
	await inPage(G, "const send = pc.send.bind(pc), held = []; let open = false; pc.send = (d, o) => (!open && (d?.type === 'lock' || d?.type === 'unlock') ? held.push([d, o]) : send(d, o)); window.__locks = () => { open = true; held.splice(0).forEach(([d, o]) => send(d, o)); return held.length; }; S.objectActions.selectObject(arg[0]); S.objectActions.selectObject(arg[1], false, true);", [hold, hold2]);
	const n = await G.page.evaluate(() => window.__link());
	h.check(n > 0, `premise: the guest's link to the maker was waiting (${n} lines)`);
	await h.eventually(() => look(G.page, model), (v) => v === '1 object, 2 meshes', 'the guest has the meshes once they are linked', 15000);
	await h.eventually(() => look(G.page, second), (v) => v === '1 object, 1 meshes', 'and the model made while it joined', 15000);
	await h.eventually(() => state(G, box), (v) => /^3 /.test(v ?? ''), 'the object moved while it joined is where the maker put it', 15000);
	await h.eventually(() => state(G, ball), (v) => / ff00aa$/.test(v ?? ''), 'the object coloured while it joined has the colour', 15000);
	await h.eventually(() => state(G, cone), (v) => v === null, 'the object removed while it joined is gone', 15000);
	await h.eventually(() => look(G.page, big), (v) => v === '1 object, 700 meshes', 'a model of 700 parts made while it joined is whole', 60000);
	await h.eventually(() => under(G, kid), (v) => v === grp, 'the object put into a group while it joined is in that group', 15000);
	await h.eventually(() => under(G, kid2), (v) => v === 'top', 'the object taken out of a group while it joined is at the top level', 15000);
	// past the second ask (4 s): the answer about the held object was dropped at the guest, and nothing went back
	await G.page.waitForTimeout(6000);
	const mid = [await state(G, hold), await state(A, hold), await state(B, hold)];
	h.check(/^0 /.test(mid[0] ?? '') && /^7 /.test(mid[1] ?? '') && /^7 /.test(mid[2] ?? ''), `held by the guest when the answer came: its copy stays, and the host and the maker keep the move (${JSON.stringify(mid)})`);
	// a replace that is no answer to the guest's ask (the host's own, unmarked): refused aloud, the holder's copy goes back
	await inPage(A, "const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = 9; o.updateMatrix(); S.commandsHandler.healObjectTo(pc.connections[arg[1]], arg[0]);", [hold2, G.id]);
	await h.eventually(() => state(A, hold2), (v) => /^0 /.test(v ?? ''), 'a replace that is not an answer is still refused aloud: the host gets the holder\'s copy back', 15000);
	await inPage(G, "window.__locks(); S.objectActions.deselectObject();");
	await h.eventually(() => state(G, hold), (v) => /^7 /.test(v ?? ''), 'and once the guest lets go it gets the move', 15000);
	await move(A, box, 5);
	await h.eventually(() => state(G, box), (v) => /^5 /.test(v ?? ''), 'and the host\'s next edit still lands', 15000);
	const third = await addModel(B.page, 'Third', 1);
	await h.eventually(() => look(G.page, third), (v) => v === '1 object, 1 meshes', 'what comes after that arrives by itself', 15000);
	await G.page.waitForTimeout(5000);
	h.check((await look(G.page, model)) === '1 object, 2 meshes' && (await look(A.page, model)) === '1 object, 2 meshes', 'nothing is doubled after the later asks');
	const end = [await state(G, box), await state(A, box), await state(B, box), await look(G.page, big), await state(A, hold), await under(A, kid)];
	h.check(end[0] === end[1] && end[1] === end[2] && /^5 /.test(end[0] ?? '') && end[3] === '1 object, 700 meshes' && /^7 /.test(end[4] ?? '') && end[5] === grp, `and the three pages agree after them (${JSON.stringify(end)})`);
	for (const p of [A, B, G]) await p.page.close().catch(() => {});
	await twoAtOnce(browser);
	await h.finish(browser);
});
