// A GUEST GETS WHAT A THIRD PERSON MADE WHILE IT WAS JOINING. A guest takes the scene from its host alone; its links to
// the others open later. What one of them sent in between reached the host and never the guest: a model whose meshes
// leave after its root (an agent's build on a slow page) stayed an empty object there. Now the guest asks its host for it
// once that link works (`getmissed`, sessionHandshake.sendMissed).
//   A host, B maker, G guest. B's glTF exports wait for a word, and so does G's side of the link to B, so the order is
//   sure: the root reaches A, G joins and gets it empty, the meshes and one whole new object reach A, then G and B link.
// Counterfactual: without the ask G keeps 0 meshes and never gets the second object.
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
const addModel = (page, name, n) =>
	page.evaluate(([name, n]) => {
		const s = window.__tp.test.v1, T = s.THREE;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const root = new T.Group();
		root.name = name;
		for (let i = 0; i < n; i++) {
			const m = new T.Mesh(new T.BoxGeometry(0.4, 0.4, 0.4).toNonIndexed(), new T.MeshStandardMaterial({ color: '#a0622c' }));
			m.position.x = i;
			root.add(m);
		}
		g.add(root);
		s.commandsHandler.sendObjects(null, root);
		return root.uuid;
	}, [name, n]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'maker', { init: HOLD_EXPORTS });
	const G = await h.setupPage(browser, 'guest', { init: HOLD_LINK });
	await h.connect(B, A, 1500);
	const model = await addModel(B.page, 'Model', 2);
	await h.eventually(() => look(A.page, model), (v) => v === '1 object, 0 meshes', 'premise: the host has the model, still empty', 15000);
	await G.page.evaluate((id) => (window.__near = id), A.id);
	await h.connect(G, A, 1500);
	await h.eventually(() => look(G.page, model), (v) => v === '1 object, 0 meshes', 'premise: the guest got it from the host, empty', 15000);

	const second = await addModel(B.page, 'Second', 1);
	await B.page.evaluate(() => window.__exports());
	await h.eventually(() => look(A.page, model), (v) => v === '1 object, 2 meshes', 'premise: the meshes reached the host', 20000);
	await h.eventually(() => look(A.page, second), (v) => v === '1 object, 1 meshes', 'premise: and a second model', 20000);
	await G.page.waitForTimeout(1000);
	h.check((await look(G.page, model)) === '1 object, 0 meshes' && (await look(G.page, second)) === '0 object, 0 meshes', 'premise: the guest, not linked to the maker, has neither');

	const n = await G.page.evaluate(() => window.__link());
	h.check(n > 0, `premise: the guest's link to the maker was waiting (${n} lines)`);
	await h.eventually(() => look(G.page, model), (v) => v === '1 object, 2 meshes', 'the guest has the meshes once they are linked', 15000);
	await h.eventually(() => look(G.page, second), (v) => v === '1 object, 1 meshes', 'and the model made while it joined', 15000);
	const third = await addModel(B.page, 'Third', 1);
	await h.eventually(() => look(G.page, third), (v) => v === '1 object, 1 meshes', 'what comes after that arrives by itself', 15000);
	await G.page.waitForTimeout(5000);
	h.check((await look(G.page, model)) === '1 object, 2 meshes' && (await look(A.page, model)) === '1 object, 2 meshes', 'nothing is doubled after the later asks');
	await h.finish(browser);
});
