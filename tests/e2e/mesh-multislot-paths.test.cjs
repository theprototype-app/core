// multislot-mesh-sync (card multi-slot-mesh-message-too-big, re-check 18 Dec) - A MULTI-SLOT MESH REACHES EVERY PEER ON
// EVERY PATH, NOT ONLY A LATE JOIN.
//
// mesh-multislot-size proves the host -> late joiner hand-off (and delete + undo). A mesh with a material array also
// travels whole when it is ADDED while people are connected (an import root: OBJ / FBX keep a material array), by a
// GUEST, and after edits (a slot recolour, a vertex edit), and a later joiner must get the edited result. Four 4-slot
// meshes under import roots: ~3k, ~7.5k, ~14.6k vertices (toJSON path, under the 15k-vertex cap) and ~20k (glTF path
// with its slot layout beside it). Rows:
//   1. A (host) adds them with B connected: B holds each as ONE mesh with the same counts, slots, groups, colours;
//   2. B (guest) adds its own: A holds them the same way;
//   3. A recolours slot 2 of each (set_material): B sees the new colour on that slot only;
//   4. A moves the top vertices of each (edit_mesh): B holds the moved geometry;
//   5. B does the same on its own meshes: A holds the moved geometry;
//   6. C joins late: it holds all eight, edits and colours included;
//   7. nobody reported a frame that could not be encoded or was refused (wireErrors).
// Counterfactual (18 Dec, origin/main 2653fd297 with FlatPacker off = PeerJS's recursive packer): rows 1 to 4 are red for
// the 3k, 7.5k and 14.6k meshes (the other peer never holds them), the 20k one (glTF) passes: the card's symptom.
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev . <port> -- node tests/e2e/mesh-multislot-paths.test.cjs
const h = require('./helpers.cjs');
const tool = (peer, name, args) =>
	peer.page.evaluate(([n, a]) => window.__tp.test.v1.aiTools.executeAiTool(n, a), [name, args]);
const make = (peer, sizes, tag, x0) =>
	peer.page.evaluate(
		async ([sizes, tag, x0]) => {
			const s = window.__tp.test.v1;
			const THREE = await s.THREE;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const out = {};
			sizes.forEach(([key, w, hh], i) => {
				const geometry = new THREE.BufferGeometry().copy(new THREE.SphereGeometry(1, w, hh));
				const n = geometry.index.count;
				const cuts = [0, 3 * Math.floor(n / 12), 3 * Math.floor(n / 6), 3 * Math.floor(n / 4.5), n];
				geometry.clearGroups();
				[2, 0, 3, 1].forEach((slot, k) => geometry.addGroup(cuts[k], cuts[k + 1] - cuts[k], slot));
				const mesh = new THREE.Mesh(
					geometry,
					[0xff2020, 0x20ff20, 0x2020ff, 0xffd020].map(
						(c) => new THREE.MeshStandardMaterial({ color: c })
					)
				);
				mesh.name = tag + ' ' + key;
				const root = new THREE.Group();
				root.name = tag + ' import ' + key;
				root.position.set(x0 + i * 2.5, 1, 0);
				root.add(mesh);
				g.add(root);
				s.commandsHandler.sendObjects(null, root);
				out[key] = mesh.uuid;
			});
			s.commandsHandler.pokeScene?.();
			return out;
		},
		[sizes, tag, x0]
	);
const read = (peer, u) =>
	peer.page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		if (!o) return { found: false };
		const p = o.geometry?.attributes?.position;
		let sum = 0;
		if (p) for (let i = 1; i < p.array.length; i += 3) sum += p.array[i];
		return {
			found: true,
			type: o.type,
			kids: o.children.length,
			v: p?.count ?? 0,
			i: o.geometry?.index?.count ?? 0,
			slots: Array.isArray(o.material) ? o.material.length : 1,
			groups: o.geometry?.groups?.length ?? 0,
			ysum: Math.round(sum),
			colors: (Array.isArray(o.material) ? o.material : [o.material]).map((m) =>
				m?.color?.getHex?.()
			)
		};
	}, u);
const errs = (peer) =>
	peer.page.evaluate(() =>
		JSON.stringify(
			(window.__tp.test.v1.wireErrors.wireErrors() ?? [])
				.filter((e) => /send|encode|pack|frame|refus/i.test(e.type))
				.slice(-12)
		)
	);
const SIZES = [
	['s3k', 60, 48],
	['s7k', 100, 74],
	['s14k', 140, 103],
	['s20k', 160, 124]
];
const same = async (from, to, u, tag) => {
	const w = await read(from, u);
	let r = { found: false };
	const t0 = Date.now();
	while (Date.now() - t0 < 30000) {
		r = await read(to, u);
		if (
			r.found &&
			r.v === w.v &&
			r.ysum === w.ysum &&
			JSON.stringify(r.colors) === JSON.stringify(w.colors)
		)
			break;
		await to.page.waitForTimeout(1000);
	}
	h.check(
		r.found &&
			r.type === w.type &&
			r.kids === w.kids &&
			r.v === w.v &&
			r.i === w.i &&
			r.slots === w.slots &&
			r.groups === w.groups &&
			r.ysum === w.ysum &&
			JSON.stringify(r.colors) === JSON.stringify(w.colors),
		`${tag}: ${JSON.stringify(r)} vs ${JSON.stringify(w)}`
	);
};
h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	console.log('=== 1. live add on the host, B connected ===');
	const live = await make(A, SIZES, 'Live', -4);
	for (const [k] of SIZES) await same(A, B, live[k], '1. live ' + k);
	console.log('=== 2. guest adds ===');
	const guest = await make(B, SIZES, 'Guest', -4);
	await B.page.waitForTimeout(1000);
	for (const [k] of SIZES) await same(B, A, guest[k], '2. guest ' + k);
	console.log('=== 3. host recolours slot 2 of each live mesh ===');
	for (const [k] of SIZES)
		h.check(
			!(await tool(A, 'set_material', { objects: [live[k]], slot: 2, color: '#808080' }))?.error,
			`3. set_material on ${k} answered without an error`
		);
	for (const [k] of SIZES) await same(A, B, live[k], '3. recolour ' + k);
	console.log('=== 4. host moves the top vertices of each live mesh (edit_mesh) ===');
	for (const [k] of SIZES) {
		const r = await tool(A, 'edit_mesh', {
			uuid: live[k],
			ops: [
				{
					op: 'move',
					select: { mode: 'vertices', box: { min: [-2, 0.5, -2], max: [2, 2, 2] } },
					offset: [0, 0.3, 0]
				}
			]
		});
		h.check(
			!!r?.updated?.[0]?.ok,
			`4. edit_mesh moved the top of A's ${k} (${JSON.stringify(r).slice(0, 160)})`
		);
	}
	for (const [k] of SIZES) await same(A, B, live[k], '4. edit ' + k);
	console.log('=== 5. guest edits a guest mesh ===');
	for (const [k] of SIZES) {
		const r = await tool(B, 'edit_mesh', {
			uuid: guest[k],
			ops: [
				{
					op: 'move',
					select: { mode: 'vertices', box: { min: [-2, 0.5, -2], max: [2, 2, 2] } },
					offset: [0, 0.3, 0]
				}
			]
		});
		h.check(
			!!r?.updated?.[0]?.ok,
			`5. edit_mesh moved the top of B's ${k} (${JSON.stringify(r).slice(0, 160)})`
		);
	}
	for (const [k] of SIZES) await same(B, A, guest[k], '5. guest edit ' + k);
	console.log('=== 6. late joiner C after all of it ===');
	const C = await h.setupPageQuiet(browser, 'C', [A, B]);
	await h.connect(C, A);
	for (const [k] of SIZES) await same(A, C, live[k], '6. C live ' + k);
	for (const [k] of SIZES) await same(A, C, guest[k], '6. C guest ' + k);
	for (const [name, peer] of [
		['A', A],
		['B', B],
		['C', C]
	]) {
		const e = await errs(peer);
		h.check(e === '[]', `7. ${name} reported no send / frame error (${e.slice(0, 300)})`);
	}
	await h.finish(browser);
});
