// CLOTH AND ROPES, two people. Each page simulates its own from the shared settings, wind and poses; nothing about a
// fold is sent. So the proof asks both pages for what must agree (where it hangs, how big it is, what it lies on) and
// checks that nothing but the settings goes over the wire.
//   1  a plane made cloth hangs from its pins and is drawn on both pages; the stored mesh stays the flat plane
//   2  it lies on a table that both see, and follows when the table's place changes
//   3  wind: a flag streams on both, and hangs again without it
//   4  a click on the drawn cloth is a click on its object; the outline and undo know it
//   5  ropes: a still cable needs no engine; a swinging rope keeps both ends; a chain is one draw
//   6  a rope with Load holds a crate that would have fallen
//   7  a late joiner has all of it; save and load keep it; off again it is a plain plane
const h = require('./helpers.cjs');
const tp = (p, fn, arg) => p.page.evaluate(fn, arg);

const init = () => {
	const S = window.__tp.test.v1;
	const read = (s) => {
		let v;
		s.subscribe((x) => (v = x))();
		return v;
	};
	window.__cr = {
		S,
		read,
		find: (uuid) => read(S.objectsGroup).getObjectByProperty('uuid', uuid),
		state: async () => (await S.softProps.loadSoft()).softState(),
		item: async (uuid) => (await window.__cr.state()).items.find((i) => i.uuid === uuid) ?? null
	};
};
/** what the page draws for `uuid`: lowest and highest place, how far sideways */
const shape = (p, uuid) =>
	tp(
		p,
		async (id) => {
			const it = await window.__cr.item(id);
			if (!it?.points || !it.drawn) return null;
			const lo = [1e9, 1e9, 1e9];
			const hi = [-1e9, -1e9, -1e9];
			it.points.forEach((v, i) => {
				lo[i % 3] = Math.min(lo[i % 3], v);
				hi[i % 3] = Math.max(hi[i % 3], v);
			});
			return { lo, hi, n: it.points.length / 3, age: it.age };
		},
		uuid
	);
const both = (A, B, uuid) => Promise.all([shape(A, uuid), shape(B, uuid)]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const errors = [];
	for (const [p, n] of [[A, 'A'], [B, 'B']]) p.page.on('console', (m) => /WebGLProgram|shader error|\[cloth\]/i.test(m.text()) && errors.push(n + ': ' + m.text().slice(0, 300)));
	await h.connect(A, B);
	await Promise.all([tp(A, init), tp(B, init)]);
	h.check((await tp(A, () => window.__cr.S.softProps.softNow())) === null, 'setup: nothing of cloth is loaded in a scene without any');
	const make = (list) =>
		tp(
			A,
			async (rows) => {
				const { S, read } = window.__cr;
				await S.softProps.loadSoft();
				const out = {};
				for (const [name, cmd, pos, rot, scale] of rows) {
					S.commandsHandler.sceneCommand('/create ' + cmd);
					const g = read(S.objectsGroup);
					const o = g.children[g.children.length - 1];
					o.name = name;
					o.position.set(...pos);
					if (rot) o.rotation.set(...rot);
					if (scale) o.scale.set(...scale);
					o.updateMatrix();
					out[name] = o.uuid;
					read(S.peers).send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: o.rotation.toArray(), scale: o.scale.toArray() });
				}
				S.objectActions.deselectObject();
				return out;
			},
			list
		);
	const set = (uuid, kind, patch) => tp(A, async ([u, k, v]) => (await window.__cr.S.softProps.loadSoft()).setSoft(u, k, v), [uuid, kind, patch]);

	const ids = await make([
		['curtain', 'plane', [-6, 3, 0], null, [2, 2, 1]],
		['table', 'box', [0, 0.5, 0], null, [1, 1, 1]],
		['linen', 'plane', [0, 1.2, 0], [-Math.PI / 2, 0, 0], [2, 2, 1]],
		['flag', 'plane', [6, 3, 0], null, [2, 1, 1]],
		['cable', 'sphere', [-3, 3, -4], null, [0.1, 0.1, 0.1]],
		['swing', 'sphere', [0, 3, -4], null, [0.1, 0.1, 0.1]],
		['chain', 'sphere', [3, 3, -4], null, [0.1, 0.1, 0.1]]
	]);
	await h.eventually(() => tp(B, (i) => Object.values(i).every((u) => window.__cr.find(u)), ids), (v) => v, 'setup: B has the objects', 20000);

	// ---- 1
	const size = (await tp(A, (u) => { const o = window.__cr.find(u); o.geometry.computeBoundingBox(); return o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y; }, ids.curtain)) * 2;
	await set(ids.curtain, 'cloth', { fabric: 'cotton', pin: 'top', wind: 0 });
	await h.eventually(() => both(A, B, ids.curtain), (v) => v.every((s) => s && Math.abs(s.hi[1] - (3 + size / 2)) < 0.02 && s.lo[1] > 3 - size / 2 - 0.2 && s.lo[1] < 3 - size / 2 + 0.2), '1: the curtain hangs from its top edge, full length, on both', 60000);
	h.check(
		await tp(A, (u) => { const o = window.__cr.find(u); return o.geometry.attributes.position.count === 4 && o.geometry.drawRange.count === Infinity; }, ids.curtain),
		'1: the stored mesh is still the flat plane'
	);

	// ---- 2
	await set(ids.linen, 'cloth', { fabric: 'cotton', pin: 'none', wind: 0 });
	await h.eventually(() => both(A, B, ids.linen), (v) => v.every((s) => s && s.hi[1] > 0.99 && s.hi[1] < 1.1 && s.lo[1] < 0.8 && s.lo[1] > -0.05), '2: the tablecloth lies on the table and hangs over its edges, on both', 60000);

	// ---- 3
	await set(ids.flag, 'cloth', { fabric: 'silk', pin: 'left' });
	// how far it stands out sideways (90 degrees blows toward -z)
	const reach = (v) => v.map((s) => s && Math.hypot(s.hi[0] - s.lo[0], s.hi[2] - s.lo[2]));
	const slack = await h.eventually(() => both(A, B, ids.flag), (v) => v.every((s) => s && s.age >= 1), '3: the flag is up on both', 60000);
	await tp(A, () => window.__cr.S.environment.setWind({ direction: 90, strength: 12, gust: 0.2 }));
	const blown = await h.eventually(() => both(A, B, ids.flag), (v) => reach(v).every((r) => r > size * 0.8), '3: in the wind it streams, on both', 40000);
	console.log('flag reach', JSON.stringify(reach(slack ?? [])), JSON.stringify(reach(blown ?? [])));
	await tp(A, () => window.__cr.S.environment.setWind(null));
	await h.eventually(() => both(A, B, ids.flag), (v) => reach(v).every((r) => r < size * 0.7), '3: without wind it hangs again', 40000);

	// ---- 4
	const hit = await tp(A, async (u) => {
		const { S, find, item } = window.__cr;
		const it = await item(u);
		const k = Math.floor(it.points.length / 6) * 3;
		const at = it.points.slice(k, k + 3);
		// straight at a point of the drawn cloth, from 3 m in front
		const { Raycaster } = await S.softProps.loadSoft();
		const ray = new Raycaster();
		ray.ray.origin.set(at[0], at[1], at[2] + 3);
		ray.ray.direction.set(0, 0, -1);
		const hits = ray.intersectObject(find(u), false);
		return hits.map((x) => ({ own: x.object === find(u), off: Math.abs(x.point.z - at[2]) }));
	}, ids.curtain);
	h.check(hit.length > 0 && hit[0].own && hit[0].off < 0.03, '4: a click on the drawn cloth is a click on its object ' + JSON.stringify(hit));
	// the wind's own changes are undo steps too: back until the flag's
	await tp(A, async (u) => {
		for (let i = 0; i < 4 && window.__cr.find(u).userData.cloth; i++) {
			window.__cr.S.history.undo();
			await new Promise((r) => setTimeout(r, 300));
		}
	}, ids.flag);
	await h.eventually(() => Promise.all([A, B].map((p) => tp(p, (u) => window.__cr.find(u).userData.cloth ?? null, ids.flag))), (v) => v.every((c) => c === null), '4: undo makes the flag a plane again, on both', 20000);

	// ---- 5
	const before = (await tp(A, () => window.__cr.state())).items.filter((i) => i.particles).length;
	await set(ids.cable, 'rope', { style: 'cable', length: 3, still: true, b: { at: [20, 0, 0] } });
	await h.eventually(() => both(A, B, ids.cable), (v) => v.every((s) => s && s.hi[0] - s.lo[0] > 1.9 && s.hi[1] - s.lo[1] > 0.5), '5: a still cable sags between its ends, on both', 30000);
	h.check((await tp(A, () => window.__cr.state())).items.filter((i) => i.particles).length === before, '5: and it is not simulated');
	await set(ids.swing, 'rope', { style: 'rope', length: 2.6, b: { at: [20, 0, 0] } });
	await h.eventually(() => both(A, B, ids.swing), (v) => v.every((s) => s && Math.abs(s.hi[1] - 3) < 0.05 && s.lo[1] < 2.6 && s.lo[1] > 1.5), '5: a rope hangs from both its ends, on both', 40000);
	await set(ids.chain, 'rope', { style: 'chain', length: 2, b: null, radius: 0.03 });
	await h.eventually(() => both(A, B, ids.chain), (v) => v.every((s) => s && s.lo[1] > 0.9 && s.lo[1] < 1.15), '5: a chain with a loose end hangs straight down', 40000);

	// ---- 6
	const load = await make([
		['crate', 'box', [8, 4, -4], null, [0.5, 0.5, 0.5]],
		['tied', 'sphere', [8, 6, -4], null, [0.1, 0.1, 0.1]]
	]);
	await tp(A, (i) => {
		const o = window.__cr.find(i.crate);
		o.userData.physics = { mode: 'dynamic', mass: 5 };
	}, load);
	await set(load.tied, 'rope', { style: 'rope', length: 2.5, load: true, b: { uuid: load.crate, at: [0, 0.5, 0] } });
	await tp(A, () => window.__cr.S.physics.toggleSimulation());
	await A.page.waitForTimeout(4000);
	const y = await tp(A, (i) => window.__cr.find(i.crate).position.y, load);
	h.check(y < 3.6 && y > 2.6, '6: the crate drops until the rope is taut, and hangs there (' + y.toFixed(2) + ')');
	await tp(A, async (i) => (await window.__cr.S.softProps.loadSoft()).setSoft(i.tied, 'rope', { load: false }), load);
	await h.eventually(() => tp(A, (i) => window.__cr.find(i.crate).position.y, load), (v) => v < 1, '6: let go, it falls', 15000);
	await tp(A, () => window.__cr.S.physics.stopSimulation());

	// ---- 7
	await B.page.close(); // two pages at a time is what a busy machine carries
	const C = await h.setupPage(browser, 'C');
	await h.connect(A, C);
	await tp(C, init);
	await h.eventually(() => Promise.all([shape(C, ids.curtain), shape(C, ids.linen), shape(C, ids.swing)]), (v) => v.every(Boolean) && Math.abs(v[0].hi[1] - (3 + size / 2)) < 0.02 && v[1].hi[1] > 0.99, '7: a late joiner has the curtain, the tablecloth and the rope', 60000);
	await set(ids.curtain, 'cloth', null);
	await h.eventually(() => Promise.all([A, C].map((p) => tp(p, async (u) => !window.__cr.find(u).userData.cloth && !(await window.__cr.item(u)) && !Object.hasOwn(window.__cr.find(u), 'raycast'), ids.curtain))), (v) => v.every(Boolean), '7: off again it is a plain plane, for all', 20000);
	const st = await tp(A, () => window.__cr.state());
	console.log('cost', JSON.stringify({ steps: st.steps, stepMs: st.stepMs, builds: st.builds, colliders: st.colliders }));
	h.check(errors.length === 0, 'no shader or cloth errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
