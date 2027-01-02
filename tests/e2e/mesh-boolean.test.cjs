// B10 (36-mesh-ops): CSG booleans from the object menu, end to end.
//
//   MENU     — "Boolean" appears for exactly TWO meshes (never for one), its four
//              entries run union / subtract / intersect / subtract-keep-cutter.
//   RESULT   — the first-clicked object takes the result: the derived volume, CLOSED
//              (0 open welded edges — the T-junction repair), the cutter removed.
//   UNDO     — ONE Ctrl+Z restores the shape AND the cutter (one history batch).
//   PEERS    — B holds A's result byte for byte (a meshgeo snapshot, never a re-run
//              of the CSG), loses the cutter, and gets both back on A's undo.
//   REFUSALS — a disjoint intersect leaves both objects untouched.
// Volumes are DERIVED from the box arithmetic in-test.
const h = require('./helpers.cjs');

const info = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const object = g.getObjectByProperty('uuid', uuid);
		if (!object?.geometry) return null;
		object.updateMatrixWorld(true);
		const tris = s.faceEdit.readTriangles(object.geometry);
		let volume = 0;
		for (const t of tris) {
			const w = t.map((v) => v.clone().applyMatrix4(object.matrixWorld));
			volume += w[0].dot(w[1].clone().cross(w[2])) / 6;
		}
		const pos = object.geometry.attributes.position.array;
		let sum = 0;
		for (let i = 0; i < pos.length; i++) sum += pos[i] * ((i % 89) + 1);
		return {
			tris: tris.length,
			volume,
			open: s.meshBoolean.openEdgeCount(tris),
			checksum: Math.round(sum * 1e3) / 1e3
		};
	}, uuid);

const exists = (page, uuid) =>
	page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return !!g.getObjectByProperty('uuid', uuid);
	}, uuid);

/** two unit boxes, the second at (dx, 0, 0) — moved through the replicated path */
const twoBoxes = (page, dx) =>
	page.evaluate((dx) => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const [a, b] = g.children.slice(-2);
		a.position.set(0, 0, 0);
		b.position.set(dx, 0, 0);
		let peer;
		s.peers.subscribe((v) => (peer = v))();
		for (const o of [a, b])
			peer?.send({ type: 'move', uuid: o.uuid, pos: o.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
		return [a.uuid, b.uuid];
	}, dx);

/** run a Boolean menu entry the way the context menu does */
const runMenu = (page, a, b, label) =>
	page.evaluate(
		async ({ a, b, label }) => {
			const items = window.__tp.test.v1.objectMenu.buildObjectMenuItems(a, { selection: [a, b] });
			const boolean = window.__tp.test.v1.objectMenu.findMenuItem(items, 'Boolean');
			if (!boolean) return { found: false };
			const entry = boolean.children.find((c) => c.label === label);
			const result = await entry.action();
			return { found: true, result, labels: boolean.children.map((c) => c.label) };
		},
		{ a, b, label }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	// ------------------------------------------------------------ MENU gating
	let [a, b] = await twoBoxes(A.page, 0.5);
	const gating = await A.page.evaluate(
		({ a, b }) => {
			const m = window.__tp.test.v1.objectMenu;
			const one = !!m.findMenuItem(m.buildObjectMenuItems(a, { selection: [a] }), 'Boolean');
			const two = m.findMenuItem(m.buildObjectMenuItems(a, { selection: [a, b] }), 'Boolean');
			return { one, labels: two?.children.map((c) => c.label) ?? [] };
		},
		{ a, b }
	);
	h.check(gating.one === false, 'no Boolean entry for a single object');
	h.check(
		gating.labels.join('|') === 'Union|Subtract|Intersect|Subtract, keep the cutter',
		`two meshes get Boolean ▸ ${gating.labels.join(' / ')}`
	);
	await h.eventually(() => exists(B.page, b), (v) => v === true, 'B has both boxes (premise)', 20000);

	// ---------------------------------------------------- SUBTRACT + replication
	const before = await info(A.page, a);
	h.check(Math.abs(before.volume - 1) < 1e-6 && before.open === 0, 'premise: a closed unit box');
	const sub = await runMenu(A.page, a, b, 'Subtract');
	h.check(sub.found && sub.result === true, 'Subtract runs from the menu');
	let after = await info(A.page, a);
	// the boxes overlap in a 0.5 x 1 x 1 slab
	h.check(Math.abs(after.volume - 0.5) < 1e-4, `the first box lost the overlap: volume ${after.volume.toFixed(4)} = 1 - 0.5`);
	h.check(after.open === 0, 'the result is CLOSED — 0 open welded edges (T-junctions repaired)');
	h.check(!(await exists(A.page, b)), 'the cutter is removed');
	await h.eventually(() => info(B.page, a), (v) => v && v.checksum === after.checksum, `B holds A's result byte for byte (${after.checksum})`, 20000);
	await h.eventually(() => exists(B.page, b), (v) => v === false, 'B lost the cutter too', 20000);

	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const undone = await info(A.page, a);
	h.check(Math.abs(undone.volume - 1) < 1e-6 && undone.tris === 12, 'ONE undo restores the box...');
	h.check(await exists(A.page, b), '...AND brings the cutter back in the same step');
	await h.eventually(() => info(B.page, a), (v) => v && v.tris === 12, "B's box is whole again", 20000);
	await h.eventually(() => exists(B.page, b), (v) => v === true, 'B has the cutter back', 20000);

	// ------------------------------------------------------- UNION / INTERSECT
	const uni = await runMenu(A.page, a, b, 'Union');
	after = await info(A.page, a);
	h.check(uni.result === true && Math.abs(after.volume - 1.5) < 1e-4 && after.open === 0, `Union: volume ${after.volume.toFixed(4)} = 1 + 1 - 0.5, closed`);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const inter = await runMenu(A.page, a, b, 'Intersect');
	after = await info(A.page, a);
	h.check(inter.result === true && Math.abs(after.volume - 0.5) < 1e-4 && after.open === 0, `Intersect: volume ${after.volume.toFixed(4)} = the slab, closed`);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());

	// ------------------------------------------------------------ KEEP CUTTER
	const keep = await runMenu(A.page, a, b, 'Subtract, keep the cutter');
	after = await info(A.page, a);
	h.check(keep.result === true && Math.abs(after.volume - 0.5) < 1e-4, 'Subtract, keep the cutter: the same cut...');
	h.check(await exists(A.page, b), '...and the cutter stays');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check((await info(A.page, a)).tris === 12, 'undo restores it');

	// ------------------------------------------- CHAINED CUTS (fw-mesh-kernel K14)
	// each cut runs on the previous result and the cutters overlap each other's cuts: before the K14 guards (CDT
	// clipping, a bbox-relative weld, slivers removed) the cracks accumulated (2921 open edges by step 7 in the unit row)
	const chain = await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const target = g.children[g.children.length - 1];
		target.position.set(0, 0, 0);
		let peer;
		s.peers.subscribe((v) => (peer = v))();
		const cutters = [];
		const places = [
			[0.9, 0.9, 0, 0.5, 0, 0.3],
			[0.7, 0.9, 0.4, 0, 0.6, 0.2],
			[-0.9, 0.8, 0.2, 0.3, 0.3, 0],
			[-0.6, 0.9, -0.3, 0.7, 0, 0.5],
			[0, -0.9, 0.9, 0.2, 0.9, 0.1],
			[0.3, -0.7, 0.7, 0.4, 0.2, 0.8]
		];
		for (const [x, y, z, rx, ry, rz] of places) {
			s.commandsHandler.sceneCommand('/create Box 0.8 0.8 0.8');
			const c = g.children[g.children.length - 1];
			c.position.set(x, y, z);
			c.rotation.set(rx, ry, rz);
			peer?.send({ type: 'move', uuid: c.uuid, pos: c.position.toArray(), rot: [rx, ry, rz], scale: [1, 1, 1] });
			cutters.push(c.uuid);
		}
		peer?.send({ type: 'move', uuid: target.uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
		return { target: target.uuid, cutters };
	});
	await h.eventually(
		async () => (await Promise.all(chain.cutters.map((c) => exists(B.page, c)))).every(Boolean),
		(v) => v === true,
		"B has all six cutters (premise)",
		20000
	);
	const steps = [await info(A.page, chain.target)];
	let chainRan = true;
	for (const c of chain.cutters) {
		const r = await runMenu(A.page, chain.target, c, 'Subtract');
		chainRan = chainRan && r.result === true;
		steps.push(await info(A.page, chain.target));
	}
	const volumes = steps.map((x) => x.volume.toFixed(3)).join(' > ');
	h.check(chainRan, `six chained Subtracts all ran (${steps.map((x) => x.tris).join(', ')} triangles)`);
	h.check(steps.every((x) => x.open === 0), `CLOSED after every cut (open edges ${steps.map((x) => x.open).join(', ')})`);
	h.check(steps.every((x, i) => i === 0 || x.volume < steps[i - 1].volume - 1e-4), `each cut removed material: ${volumes}`);
	const last = steps[steps.length - 1];
	await h.eventually(() => info(B.page, chain.target), (v) => v && v.checksum === last.checksum, `B holds the chained result byte for byte (${last.checksum})`, 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const back = await info(A.page, chain.target);
	h.check(back.checksum === steps[steps.length - 2].checksum && back.open === 0, 'ONE undo steps back exactly one cut, still closed');

	// ------------------------------------- CUTTER MATERIAL (wave decision Q9)
	// the cut faces wear the cutter's material: a red cutter leaves a red wall on a grey box, as a second slot
	const slots = (page, uuid) =>
		page.evaluate((uuid) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			if (!o?.geometry) return null;
			const list = Array.isArray(o.material) ? o.material : [o.material];
			const pos = o.geometry.attributes.position;
			const count = o.geometry.index ? o.geometry.index.count : pos.count;
			// per slot: how many triangles, and do they ALL lie on the plane x = 0 (the cut wall)
			const per = list.map(() => ({ tris: 0, onWall: true }));
			let covered = 0;
			const many = Array.isArray(o.material);
			for (let gr of o.geometry.groups) {
				// a one-material mesh draws everything with that material, whatever groups its primitive ships
				if (!many) gr = { ...gr, materialIndex: 0 };
				covered += gr.count;
				for (let i = gr.start; i < gr.start + gr.count; i++) {
					const j = o.geometry.index ? o.geometry.index.getX(i) : i;
					if (Math.abs(pos.getX(j)) > 1e-6) per[gr.materialIndex].onWall = false;
				}
				per[gr.materialIndex].tris += gr.count / 3;
			}
			return { colors: list.map((m) => '#' + m.color.getHexString()), groups: o.geometry.groups.length, covered: covered === count, per };
		}, uuid);
	const paint = (page, uuid, hex) => page.evaluate(({ uuid, hex }) => window.__tp.test.v1.materialsHandler.setObjectColor(uuid, hex), { uuid, hex });
	[a, b] = await twoBoxes(A.page, 0.5);
	await paint(A.page, a, '#808080');
	await paint(A.page, b, '#ff0000');
	await h.eventually(() => slots(B.page, b), (v) => v?.colors[0] === '#ff0000', 'B sees the red cutter (premise)', 20000);
	const cut = await runMenu(A.page, a, b, 'Subtract');
	const worn = await slots(A.page, a);
	h.check(cut.result === true && worn.colors.join(',') === '#808080,#ff0000', `Subtract with a red cutter: the box wears two slots (${worn.colors.join(', ')})`);
	h.check(worn.groups === 2 && worn.covered, `one group per slot, every triangle in a group (${worn.groups} groups)`);
	h.check(worn.per[1].tris > 0 && worn.per[1].onWall && !worn.per[0].onWall, `the red slot holds exactly the cut wall (${worn.per[1].tris} triangles at x = 0), the grey slot the rest`);
	const wornInfo = await info(A.page, a);
	h.check(wornInfo.open === 0 && Math.abs(wornInfo.volume - 0.5) < 1e-4, 'the two-slot result is the same closed cut');
	await h.eventually(() => slots(B.page, a), (v) => JSON.stringify(v) === JSON.stringify(worn), "B's box wears the same slots, groups and wall", 20000);
	await h.eventually(() => info(B.page, a), (v) => v && v.checksum === wornInfo.checksum, 'B holds the two-slot result byte for byte', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const unworn = await slots(A.page, a);
	h.check(unworn.colors.join(',') === '#808080' && (await info(A.page, a)).tris === 12 && (await exists(A.page, b)), 'ONE undo: one grey material, the whole box and the cutter back');
	await h.eventually(() => slots(B.page, a), (v) => v?.colors.join(',') === '#808080', "B's box is one grey material again", 20000);
	await h.eventually(() => exists(B.page, b), (v) => v === true, 'B has the red cutter back', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	const redone = await slots(A.page, a);
	h.check(JSON.stringify(redone) === JSON.stringify(worn), 'redo gives the two-slot result again');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	// the same look on both: no slot is added
	await paint(A.page, b, '#808080');
	const same = await runMenu(A.page, a, b, 'Subtract');
	const plain = await slots(A.page, a);
	h.check(same.result === true && plain.colors.join(',') === '#808080' && plain.groups === 0, 'a cutter with the same look adds no slot (one material, no groups)');

	// --------------------------------------------------------------- REFUSALS
	[a, b] = await twoBoxes(A.page, 5);
	const pre = await info(A.page, a);
	const disjoint = await runMenu(A.page, a, b, 'Intersect');
	h.check(disjoint.result === false, 'a disjoint Intersect is refused (nothing would be left)');
	h.check((await info(A.page, a)).checksum === pre.checksum && (await exists(A.page, b)), '...and both objects are untouched');

	await h.finish(browser);
});
