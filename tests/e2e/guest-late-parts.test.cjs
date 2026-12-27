// A GUEST GETS WHAT A THIRD PERSON MADE WHILE IT WAS JOINING. A guest takes the scene from its host alone; its links to
// the others open later. What one of them sent in between reached the host and never the guest: a model whose meshes
// leave after its root (an agent's build on a slow page) stayed an empty object there. Now the guest asks its host for it
// once that link works (`getmissed`, sessionHandshake.sendMissed).
//   A host, B maker, G guest. B's glTF exports wait for a word, and so does G's side of the link to B, so the order is
//   sure: the root reaches A, G joins and gets it empty, the meshes and one whole new object reach A, then G and B link.
// Counterfactual: without the ask G keeps 0 meshes and never gets the second object.
// The same gap for what G ALREADY holds: B moves one object, colours one and removes one, and makes a model of more parts
// than a guest takes as its host's edits in two minutes (600). G gets each from the host (replaced in place, the big one
// announced), and the host's next edit still lands. Counterfactual (a3a7d0123): the move and the colour never show,
// the big model is not sent (over 400 parts).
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
const move = (p, uuid, x) =>
	inPage(p, "const o = g.getObjectByProperty('uuid', arg[0]); o.position.x = arg[1]; o.updateMatrix(); pc.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });", [uuid, x]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'maker', { init: HOLD_EXPORTS });
	const G = await h.setupPage(browser, 'guest', { init: HOLD_LINK });
	await h.connect(B, A, 1500);
	const box = await create(A, 'box');
	const ball = await create(A, 'sphere');
	const cone = await create(A, 'cone');
	await h.eventually(() => state(B, cone), (v) => v !== null, 'premise: the maker holds the host\'s three objects', 15000);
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

	const n = await G.page.evaluate(() => window.__link());
	h.check(n > 0, `premise: the guest's link to the maker was waiting (${n} lines)`);
	await h.eventually(() => look(G.page, model), (v) => v === '1 object, 2 meshes', 'the guest has the meshes once they are linked', 15000);
	await h.eventually(() => look(G.page, second), (v) => v === '1 object, 1 meshes', 'and the model made while it joined', 15000);
	await h.eventually(() => state(G, box), (v) => /^3 /.test(v ?? ''), 'the object moved while it joined is where the maker put it', 15000);
	await h.eventually(() => state(G, ball), (v) => / ff00aa$/.test(v ?? ''), 'the object coloured while it joined has the colour', 15000);
	await h.eventually(() => state(G, cone), (v) => v === null, 'the object removed while it joined is gone', 15000);
	await h.eventually(() => look(G.page, big), (v) => v === '1 object, 700 meshes', 'a model of 700 parts made while it joined is whole', 60000);
	await move(A, box, 5);
	await h.eventually(() => state(G, box), (v) => /^5 /.test(v ?? ''), 'and the host\'s next edit still lands (the big answer did not use up its limit)', 15000);
	const third = await addModel(B.page, 'Third', 1);
	await h.eventually(() => look(G.page, third), (v) => v === '1 object, 1 meshes', 'what comes after that arrives by itself', 15000);
	await G.page.waitForTimeout(5000);
	h.check((await look(G.page, model)) === '1 object, 2 meshes' && (await look(A.page, model)) === '1 object, 2 meshes', 'nothing is doubled after the later asks');
	const end = [await state(G, box), await state(A, box), await state(B, box), await look(G.page, big)];
	h.check(end[0] === end[1] && end[1] === end[2] && /^5 /.test(end[0] ?? '') && end[3] === '1 object, 700 meshes', `and the three pages agree after them (${JSON.stringify(end)})`);
	await h.finish(browser);
});
