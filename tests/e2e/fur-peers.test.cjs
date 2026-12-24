// THE SAME COAT ON TWO SCREENS (fur/furGrow.js): only the record travels, each screen grows its own hairs in a worker. They have to
// come out the same, hair for hair, or two people talk about different animals.
//   1. a fox with a coat by body part: a joiner grows the very same one
//   2. the joiner changes lengths and the comb: both screens change to the same new coat, and undo brings the first one back
//   3. a coat painted on the mesh (`_fur`), its way and its length: the other one grows the same
//   4. a screen whose worker fails grows the same coat on the page
//   APP_URL=https://localhost:5483/ e2e-slot --local --dev $PWD 5483 -- node tests/e2e/fur-peers.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const { foxParts, foxBones } = require('./lib/foxFixture.cjs');
const BASE = h.URL.replace(/\/+$/, '');

setTimeout(() => {
	console.error('SCRIPT FAILED: fur-peers passed its 6 min cap');
	process.exit(2);
}, 360000).unref();

/** every hair of an object's coats as one number, how many there are, and the record @param {any} page @param {string} id */
const coat = (page, id) =>
	page.evaluate((id) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const root = read(s.objectsGroup).getObjectByProperty('uuid', id);
		const own = []; // in the order of the tree: parts of a model have other ids on every screen
		root?.traverse((o) => own.push(o.uuid));
		const list = read(s.globalScene).children.filter((o) => o.name === 'fur-coat' && own.includes(o.userData.coatOf)).sort((a, b) => own.indexOf(a.userData.coatOf) - own.indexOf(b.userData.coatOf));
		let [sum, hairs] = [2166136261, 0];
		for (const c of list) {
			hairs += c.geometry.attributes.aRoot.count;
			for (const name of ['aRoot', 'aOut', 'aLay', 'aTuft', 'aRand', 'fuIndex', 'fuWeight']) {
				const a = c.geometry.attributes[name]?.array;
				if (a) for (const b of new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) sum = Math.imul(sum ^ b, 16777619);
			}
		}
		return { sum: sum >>> 0, hairs, coats: list.length, fur: root?.userData?.fur ?? null };
	}, id);
/** the numbers of every hair @param {any} page @param {string} id @returns {Promise<Record<string, any>[]>} */
const hairs = (page, id) =>
	page.evaluate((id) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const own = []; // in the order of the tree: parts of a model have other ids on every screen
		read(s.objectsGroup).getObjectByProperty('uuid', id).traverse((o) => own.push(o.uuid));
		return read(s.globalScene).children.filter((o) => o.name === 'fur-coat' && own.includes(o.userData.coatOf)).sort((a, b) => own.indexOf(a.userData.coatOf) - own.indexOf(b.userData.coatOf)).map((c) =>
			Object.fromEntries(['aRoot', 'aOut', 'aLay', 'aTuft', 'aRand', 'fuIndex', 'fuWeight'].flatMap((name) => {
				const a = c.geometry.attributes[name]?.array;
				if (!a) return [];
				let text = '';
				const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
				for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
				return [[name, [a.constructor.name, btoa(text)]]];
			}))
		);
	}, id);
/** the biggest difference between two coats, of each kind of number (a place in the mesh's own units, the others in packed steps) */
const apart = (a, b) => {
	const out = {};
	a.forEach((c, k) => {
		for (const [name, [kind, text]] of Object.entries(c)) {
			const [x, y] = [text, b[k]?.[name]?.[1] ?? ''].map((t) => { const d = Buffer.from(t, 'base64'); return new globalThis[kind](d.buffer.slice(d.byteOffset, d.byteOffset + d.length)); });
			let most = x.length === y.length ? (out[name] ?? 0) : Infinity;
			for (let i = 0; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - y[i]));
			out[name] = most;
		}
	});
	return out;
};
const setFur = (page, id, patch) => page.evaluate(([i, p]) => window.__tp.test.v1.furActions.setObjectFur(i, p), [id, patch]);
const say = (c) => `${c.coats} coats, ${c.hairs} hairs, ${c.sum}`;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const [A, B] = await Promise.all([h.setupPage(browser, 'A'), h.setupPage(browser, 'B')]);
	/** @type {Record<string, string[]>} */
	const said = { A: [], B: [] };
	for (const [k, p] of [['A', A], ['B', B]]) p.page.on('console', (m) => /fur (grows on the page|could not)|shader error/i.test(m.text()) && said[k].push(m.text().slice(0, 300)));
	const level = (p) => p.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('mid')); // each screen draws what it can: here the same
	/** both screens stand at the same coat, another one than `not` */
	const same = async (id, not, label) => {
		let both = [];
		// the parts of an animal grow one after another: it is done when nothing has changed for two seconds
		let [last, since] = ['', 0];
		await h.eventually(async () => {
			both = await Promise.all([coat(A.page, id), coat(B.page, id)]);
			if (last !== (last = both.map(say).join())) since = Date.now();
			return both;
		}, ([a, b]) => a.hairs > 500 && a.sum === b.sum && a.hairs === b.hairs && a.sum !== not && Date.now() - since > 2000, label, 45000);
		console.log('   ', both.map(say).join(' | '));
		if (both[0].sum !== both[1].sum) console.log('    apart:', JSON.stringify(apart(await hairs(A.page, id), await hairs(B.page, id))));
		return both[0];
	};

	// ---- 1
	const agent = await startBridge([BASE + '/#' + A.id], () => {}); // it only makes the animal, and leaves
	await h.approveButton(A.page).click({ timeout: 120000 });
	let st;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(agent.client, 'status'));
		if (!(st.joined && !st.loading)) await h.sleep(1000);
	}
	const parts = [];
	for (const p of foxParts()) parts.push(json(await call(agent.client, 'create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color })).created?.[0]?.uuid);
	const fox = json(await call(agent.client, 'group_objects', { name: 'Fox', memberUuids: parts })).groupUuid;
	const rig = json(await call(agent.client, 'create_bones', { object: fox, space: 'world', ...foxBones() }));
	h.check(!!fox && !rig.error, '1. premise: a fox with bones');
	if (!fox) return h.finish(browser);
	await agent.client.close();
	await setFur(A.page, fox, { preset: 'fox', rule: 'animal' });
	await level(A);
	await h.eventually(() => coat(A.page, fox), (c) => c.hairs > 500, '1. it has a coat', 40000);
	await h.connect(B, A);
	await h.eventually(() => coat(B.page, fox), (c) => c.fur?.rule === 'animal', '1. the joiner has its record', 40000);
	await level(B);
	const first = await same(fox, 0, '1. the joiner grows the very same coat');

	// ---- 2
	await setFur(B.page, fox, { areas: { tail: 0.4, back: 1.6 } });
	const second = await same(fox, first.sum, '2. the joiner changes two parts of the body: the same new coat on both');
	h.check(second.fur?.areas?.tail === 0.4 && second.fur?.areas?.back === 1.6, '2. with those lengths');
	await B.page.evaluate(() => window.__tp.test.v1.history.undo());
	const back = await same(fox, second.sum, '2. undo: both change back together');
	h.check(back.sum === first.sum, '2. to the coat it had');
	const ball = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		o.position.set(3, 1, 0);
		s.objectActions.deselectObject(); // held by one person, the other could not change it
		return o.uuid;
	});
	await h.eventually(() => B.page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g.getObjectByProperty('uuid', id); }, ball), (x) => x, '2. premise: a ball on both', 20000);
	await setFur(A.page, ball, { length: 0.1, comb: 'back' });
	const combed = await same(ball, 0, '2. a ball with fur');
	await setFur(B.page, ball, { comb: 'down' });
	await same(ball, combed.sum, '2. the joiner combs it down: the same on both');

	// ---- 3
	const painted = await B.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const { THREE } = s;
		const g = new THREE.BufferGeometry().copy(new THREE.CylinderGeometry(0.3, 0.3, 2, 24, 12));
		const at = g.attributes.position;
		// combed round it, longer towards the top
		g.setAttribute('_fur', new THREE.BufferAttribute(Float32Array.from({ length: at.count * 4 }, (_, i) => [-at.getZ(i >> 2), 0.2, at.getX(i >> 2), 0.5 + at.getY(i >> 2) / 2][i % 4]), 4));
		const body = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#8a5a30' }));
		const group = new THREE.Group();
		group.name = 'combed';
		group.add(body);
		group.userData.fur = { length: 0.1 };
		s.objectsGroup.update((x) => (x.add(group), x));
		const entry = await s.prefabs.savePrefab(group.uuid, 'combed');
		s.objectsGroup.update((x) => (x.remove(group), x));
		return (await s.prefabs.instantiatePrefab(entry, new THREE.Vector3(-3, 1, 0)))?.uuid ?? null;
	});
	const id = painted ?? (await B.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.find((o) => o.name.startsWith('combed'))?.uuid; }));
	h.check(!!id, '3. premise: a mesh with a painted coat');
	await same(id, 0, '3. painted ways and lengths: the same coat on both');

	// ---- 4
	h.check(!said.A.length && !said.B.length, '4. so far every coat came from a worker: ' + JSON.stringify(said));
	await B.page.evaluate(() => {
		window.Worker = class {
			constructor() {
				throw new Error('no worker today');
			}
		};
	});
	await h.sleep(17000); // the ones it has are let go after 15 s
	const now = await coat(A.page, fox);
	await setFur(A.page, fox, { areas: { neck: 1.7 } });
	await same(fox, now.sum, '4. a screen whose worker fails has the same coat');
	h.check(said.B.some((t) => /grows on the page/.test(t)) && !said.A.length, '4. and says that the page grew it: ' + JSON.stringify(said));
	await h.finish(browser);
});
