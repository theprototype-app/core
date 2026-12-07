// 111 deform-core, two peers and a late joiner: what a lattice is on the WIRE as product code.
//   1  B draws A's lattice from the block alone
//   2  Apply reaches B as the object's own mesh edits, and ONE undo on A brings mesh and lattice back on both
//   3  a late joiner (C) is deformed on the first frame the object is drawn; it joins after an Apply and still
//      converges when A undoes it (the geometry travels with the undo, which a "bake where you are" could not do)
//   4  a group and an animated model carry their lattice to the late joiner
//   5  a block made with a newer version, as a newer peer would send it, is stored as it came on every peer
const { h, watchConsole, tool, primitive, frames, lat, lookFrom, installPage } = require('./lib/lattice.cjs');

const NEWER_BLOCK = { v: 2, n: [2, 2, 2], mode: 'nurbs', box: { min: [-0.5, -0.5, -0.5], size: [1, 1, 1] }, p: new Array(24).fill(0.25), knots: [0, 0, 1, 1] };

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const view = { context: { viewport: { width: 1280, height: 720 } } };
	const A = await h.setupPage(browser, 'A', view);
	const B = await h.setupPage(browser, 'B', view);
	const bad = [];
	watchConsole(A.page, bad);
	watchConsole(B.page, bad);
	await h.connect(B, A);
	const more = (page) =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			const lx = window.__lx;
			lx.block = (uuid) => JSON.parse(JSON.stringify(lx.obj(uuid)?.userData?.lattice ?? null));
			/** what the object IS on this peer: a hash of every mesh's positions and the drawn box */
			lx.shape = (uuid) => {
				const o = lx.obj(uuid);
				if (!o) return null;
				let hash = 0, floats = 0;
				o.traverse((m) => {
					if (!m.isMesh || m.userData?.isLatticeHelper) return;
					const a = m.geometry.attributes.position;
					for (let i = 0; i < a.count * 3; i++) hash = (Math.imul(hash, 31) + Math.round(a.array[i] * 1e3)) | 0;
					floats += a.count * 3;
				});
				const box = lx.drawnBox(uuid, !o.userData.lattice || !s.latticeRuntime.latticePoseOf(o));
				return { hash, floats, lattice: !!o.userData.lattice, top: Math.round(box.max[1] * 1e3) / 1e3, right: Math.round(box.max[0] * 1e3) / 1e3 };
			};
		});
	for (const P of [A.page, B.page]) {
		await installPage(P);
		await more(P);
	}
	const shape = (P, uuid) => P.page.evaluate((u) => window.__lx.shape(u), uuid);
	const sameShape = (a, b) => !!a && !!b && a.hash === b.hash && a.floats === b.floats && a.lattice === b.lattice && a.top === b.top && a.right === b.right;
	const onB = (uuid, test, label, ms = 20000) => h.eventually(() => shape(B, uuid), test, label, ms);
	const undoA = () => A.page.evaluate(() => window.__tp.test.v1.history.undo());

	// ------------------------------------------------------------------------------------------------------------
	console.log('== 1 the second peer draws it from the block');
	const ball = await primitive(A.page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await lookFrom(A.page, [4, 3.5, 7], [0, 1, 0]);
	await h.eventually(() => B.page.evaluate((u) => !!window.__lx.obj(u), ball), (v) => v, '1.0 premise: B has the ball', 30000);
	const plainA = await shape(A, ball);
	await lat(A.page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3], mode: 'bez' });
	await lat(A.page, 'latticeActions', 'presetLattice', ball, 'stretch', 0.6, 'y');
	await frames(A.page, 20);
	const bentA = await shape(A, ball);
	await onB(ball, (s) => sameShape(s, bentA), '1.1 B holds the block and draws the same shape (top ' + bentA.top + ' m)');
	h.check(JSON.stringify(await B.page.evaluate((u) => window.__lx.block(u), ball)) === JSON.stringify(await A.page.evaluate((u) => window.__lx.block(u), ball)), '1.2 the two blocks are equal byte for byte');
	h.check(bentA.top > plainA.top + 0.3 && bentA.hash === plainA.hash, `1.3 premise: the shape is taller (${plainA.top} -> ${bentA.top} m) and no geometry changed for it`);

	// ------------------------------------------------------------------------------------------------------------
	console.log('== 2 Apply and its one undo, on both peers');
	const stack0 = await A.page.evaluate(() => window.__lx.undoCount());
	// 111 deform-core-2 wire rows: record A's outgoing meshgeo for the ball (inside a batch or alone)
	await A.page.evaluate((u) => {
		window.__tp.test.v1.peers.subscribe((p) => {
			if (!p || p.__wireTap) return;
			const send = p.send.bind(p);
			p.__wireTap = true;
			window.__lx.meshgeoOut = [];
			p.send = (m, ...rest) => {
				for (const x of m?.type === 'batch' ? (m.items ?? []) : [m])
					if (x?.type === 'meshgeo' && x.uuid !== undefined)
						window.__lx.meshgeoOut.push({ uuid: x.uuid, keys: Object.keys(x), positions: x.positions?.byteLength ?? -1, normals: x.normals?.byteLength ?? -1 });
				return send(m, ...rest);
			};
		})();
		void u;
	}, ball);
	const applied = await lat(A.page, 'latticeActions', 'applyLattice', ball);
	const stack1 = await A.page.evaluate(() => window.__lx.undoCount());
	await frames(A.page, 20);
	const bakedA = await shape(A, ball);
	h.check(applied?.ok && stack1 === stack0 + 1 && !bakedA.lattice && bakedA.top === bentA.top && bakedA.hash !== plainA.hash, `2.1 A: the mesh holds the shape, no block, one undo step (top ${bakedA.top} m)`);
	await onB(ball, (s) => sameShape(s, bakedA), '2.2 B: the same baked mesh, no block (the geometry travelled as the object\'s own mesh edit)');

	// 111 deform-core-2: THE MESH COMMIT CARRIES THE NORMALS IT KEEPS (an optional `normals` field; absent = recompute)
	const sentA = await A.page.evaluate(() => window.__lx.meshgeoOut ?? []);
	const mine = sentA.filter((m) => m.uuid === ball);
	const one = mine.find((m) => m.normals > 0);
	h.check(!!one && one.normals === one.positions && one.keys.includes('normals'), `W.1 A's Apply sends its meshgeo WITH the normals field, one normal per vertex (${JSON.stringify(mine).slice(0, 220)})`);
	const normalsHash = (P, u) =>
		P.page.evaluate((u) => {
			let hash = 0, count = 0;
			window.__lx.obj(u).traverse((m) => {
				if (!m.isMesh || m.userData?.isLatticeHelper) return;
				const n = new Uint32Array(Float32Array.from(m.geometry.attributes.normal.array).buffer);
				for (let i = 0; i < n.length; i++) hash = (Math.imul(hash, 31) + n[i]) | 0;
				count += n.length;
			});
			return hash + ':' + count;
		}, u);
	const nA = await normalsHash(A, ball);
	await h.eventually(() => normalsHash(B, ball), (v) => v === nA, `W.2 B keeps exactly A's normals, bit for bit (${nA}): it did not recompute them`, 20000);
	// an older peer's message (no field) through B's own applier: the normals are recomputed from the positions, as before
	const recomputed = await B.page.evaluate(async (u) => {
		const fe = window.__tp.test.v1.faceEdit;
		const mesh = window.__lx.obj(u);
		const carried = Float32Array.from(mesh.geometry.attributes.normal.array);
		const kept = Float32Array.from(mesh.geometry.attributes.position.array);
		// every corner moved a little (a positions-only message for the SAME positions keeps the normals it has: 99 K5)
		const positions = kept.map((v, i) => (i % 3 === 1 ? v * 1.01 : v));
		fe.applyMeshGeo(u, positions.buffer.slice(0));
		const now = Float32Array.from(mesh.geometry.attributes.normal.array);
		// what a build without the field computes: three's per-triangle normals, welded smooth (the ball is marked smooth)
		const THREE = window.__tp.test.v1.THREE ?? null;
		let reference = null;
		if (THREE) {
			const g = new THREE.BufferGeometry();
			g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(positions), 3));
			g.computeVertexNormals();
			if (mesh.userData.shading === 'smooth') fe.smoothWeldedNormals(g);
			reference = Array.from(g.attributes.normal.array).every((v, i) => Math.abs(v - now[i]) < 1e-6);
		}
		let differs = 0;
		for (let i = 0; i < now.length; i++) if (Math.abs(now[i] - carried[i]) > 1e-4) differs++;
		// put the carried normals back, so the rows below see B as A left it
		fe.applyMeshGeo(u, kept.buffer.slice(0), null, null, null, null, null, undefined, undefined, carried.buffer.slice(0));
		const restored = Array.from(mesh.geometry.attributes.normal.array).every((v, i) => v === carried[i]);
		return { differs, of: now.length, reference, restored, shading: mesh.userData.shading ?? null };
	}, ball);
	h.check(recomputed.differs > 0 && recomputed.reference !== false && recomputed.restored, `W.3 a meshgeo WITHOUT the field is recomputed from the positions (${recomputed.differs} of ${recomputed.of} normal components differ from the carried ones; equals a fresh recompute: ${recomputed.reference}; shading ${recomputed.shading}; the carried ones back after: ${recomputed.restored})`);

	// a peer who joins NOW holds only the baked mesh
	const C = await h.setupPage(browser, 'C', view);
	watchConsole(C.page, bad);
	await installPage(C.page);
	await more(C.page);
	await C.page.evaluate(() => window.__lx.watchPlainDraws());
	await h.connect(C, A);
	await h.eventually(() => C.page.evaluate((u) => window.__lx.shape(u), ball), (s) => sameShape(s, bakedA), '2.3 a peer joining after the Apply holds the baked mesh', 60000);

	await undoA();
	await frames(A.page, 20);
	const undoneA = await shape(A, ball);
	h.check(undoneA.lattice && undoneA.top === bentA.top, `2.4 A: ONE undo brings the lattice back, bending the plain mesh (top ${undoneA.top} m)`);
	await onB(ball, (s) => sameShape(s, undoneA), '2.5 B: the plain mesh and the lattice are back');
	await h.eventually(() => C.page.evaluate((u) => window.__lx.shape(u), ball), (s) => sameShape(s, undoneA), '2.6 the peer who joined after the Apply converges too (it never held the plain mesh: the undo carried it)', 30000);
	h.check(JSON.stringify(await C.page.evaluate((u) => window.__lx.block(u), ball)) === JSON.stringify(await A.page.evaluate((u) => window.__lx.block(u), ball)), '2.7 with the same block');
	await frames(C.page, 30);
	const plainC = await C.page.evaluate(() => window.__lx.plainDraws);
	h.check(plainC === 0, `2.8 and it never drew the ball undeformed while it held a lattice (${plainC} plain draws since it opened)`);
	const errsC = h.pageErrors(C);
	h.check(errsC.length === 0, 'no page error on C' + (errsC.length ? ': ' + String(errsC[0]).slice(0, 300) : ''));
	await h.closePeer(C); // at most four pages at a time in one slot

	// ------------------------------------------------------------------------------------------------------------
	console.log('== 3 a group and an animated model reach a late joiner deformed');
	const ids = [];
	for (const [name, kind, x] of [['G box', 'Box', -4], ['G cone', 'Cone', -5.5]]) ids.push(await primitive(A.page, { primitive: kind, name, position: [x, 0.5, 0] }));
	await tool(A.page, 'group_objects', { memberUuids: ids, name: 'Pair' });
	const pair = await A.page.evaluate(() => window.__lx.byName('Pair'));
	await lat(A.page, 'latticeActions', 'addLattice', pair, { n: [4, 2, 2] });
	await lat(A.page, 'latticeActions', 'presetLattice', pair, 'bend', 0.8, 'x');
	const rig = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				const s = window.__tp.test.v1;
				const THREE = s.THREE;
				const { GLTFExporter } = s.GLTFExporterModule;
				const geo = new THREE.CylinderGeometry(0.25, 0.25, 2, 12, 8);
				geo.translate(0, 1, 0);
				const pos = geo.attributes.position;
				const si = [], sw = [];
				for (let i = 0; i < pos.count; i++) {
					const t = Math.min(1, Math.max(0, pos.getY(i) / 2));
					si.push(0, 1, 0, 0);
					sw.push(1 - t, t, 0, 0);
				}
				geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
				geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
				const b0 = new THREE.Bone(), b1 = new THREE.Bone();
				b0.name = 'Root';
				b1.name = 'Mid';
				b1.position.y = 1;
				b0.add(b1);
				const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x66aa66 }));
				const root = new THREE.Group();
				root.add(b0, mesh);
				root.updateMatrixWorld(true);
				mesh.bind(new THREE.Skeleton([b0, b1]));
				const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.9);
				const clip = new THREE.AnimationClip('Bend', 2, [new THREE.QuaternionKeyframeTrack('Mid.quaternion', [0, 1, 2], [...q0.toArray(), ...q1.toArray(), ...q0.toArray()])]);
				new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true, animations: [clip] });
			})
	);
	await A.page.evaluate(async (b) => {
		await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'worm.glb'), 'Worm rig', undefined, [4, 0, 0]);
	}, rig);
	await h.eventually(() => A.page.evaluate(() => window.__lx.byName('Worm rig')), (u) => !!u, '3.0 premise: the animated model is placed on A', 30000);
	const worm = await A.page.evaluate(() => window.__lx.byName('Worm rig'));
	await lat(A.page, 'latticeActions', 'addLattice', worm, { n: [2, 3, 2] });
	await lat(A.page, 'latticeActions', 'presetLattice', worm, 'taper', 0.6, 'y');
	await frames(A.page, 10);
	const blocksA = await A.page.evaluate(({ pair, worm }) => ({ pair: window.__lx.block(pair), worm: window.__lx.block(worm) }), { pair, worm });

	const D = await h.setupPage(browser, 'D', view);
	watchConsole(D.page, bad);
	await installPage(D.page);
	await more(D.page);
	await D.page.evaluate(() => window.__lx.watchPlainDraws());
	await h.connect(D, A);
	await h.eventually(
		() => D.page.evaluate(({ pair, worm }) => ({ pair: window.__lx.block(pair), worm: window.__lx.block(worm), stats: window.__tp.test.v1.latticeRuntime.latticeStats() }), { pair, worm }),
		(v) => JSON.stringify(v.pair) === JSON.stringify(blocksA.pair) && JSON.stringify(v.worm) === JSON.stringify(blocksA.worm) && v.stats.owners === 3 && v.stats.meshes === 4,
		'3.1 the late joiner holds the ball\'s, the group\'s and the animated model\'s block and bends all four meshes',
		90000
	);
	await frames(D.page, 30);
	const plainD = await D.page.evaluate(() => window.__lx.plainDraws);
	h.check(plainD === 0, `3.2 and no frame on the late joiner drew one of them undeformed (${plainD} plain draws since it opened)`);
	const errsD = h.pageErrors(D);
	h.check(errsD.length === 0, 'no page error on D' + (errsD.length ? ': ' + String(errsD[0]).slice(0, 300) : ''));
	await h.closePeer(D);

	// ------------------------------------------------------------------------------------------------------------
	console.log('== 4 a block made with a newer version, on the wire');
	const box = await primitive(A.page, { primitive: 'Box', name: 'From the future', position: [0, 0.5, 4] });
	await h.eventually(() => B.page.evaluate((u) => !!window.__lx.obj(u), box), (v) => v, '4.0 premise: B has the box', 30000);
	// A stands in for a newer build: its own writers would refuse, so it sends the message a newer build sends
	await A.page.evaluate(({ u, block }) => {
		const s = window.__tp.test.v1;
		window.__lx.obj(u).userData.lattice = JSON.parse(JSON.stringify(block));
		window.__lx.read(s.peers).send({ type: 'objectParameters', parameter: 'lattice', uuid: u, lattice: block });
	}, { u: box, block: NEWER_BLOCK });
	await h.eventually(() => B.page.evaluate((u) => window.__lx.block(u), box), (b) => JSON.stringify(b) === JSON.stringify(NEWER_BLOCK), '4.1 B stores the block as it came (unknown mode, unknown field)', 20000);
	await frames(B.page, 10);
	const stB = await lat(B.page, 'latticeRuntime', 'latticeStats');
	h.check(stB.newer === 1, `4.2 B knows it cannot draw it (${stB.newer} newer; the object stays plain)`);
	const toastB = await B.page.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((n) => n.textContent ?? '').filter((t) => /newer version/.test(t)).length);
	h.check(toastB >= 1, '4.3 and says so ("made with a newer version" notice on B)');
	// B edits something else on that object and re-saves: the block rides along
	const savedB = await B.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const payload = JSON.parse(JSON.stringify(await s.sessions.buildSessionPayload('newer-on-b')));
		const find = (o) => (o && typeof o === 'object' ? (o.lattice && o.lattice.mode === 'nurbs' ? o.lattice : Object.values(o).map(find).find(Boolean)) : null);
		return find(payload.objects) ?? null;
	});
	h.check(JSON.stringify(savedB) === JSON.stringify(NEWER_BLOCK), '4.4 a save made on B holds the block byte for byte');

	// ------------------------------------------------------------------------------------------------------------
	console.log('== 5 Apply waits while a peer on an older version is linked');
	// E dials as a build without the lattice does: the same caps without `lat` (what A holds for E is all A reads)
	const E = await h.setupPage(browser, 'E', { ...view, storage: { debugCapsOff: 'lat' } });
	await h.connect(E, A);
	await h.eventually(() => lat(A.page, 'latticeActions', 'latticeOlderPeers'), (ids) => Array.isArray(ids) && ids.length === 1 && ids[0] === E.id, '5.1 A counts one linked peer without the lattice', 30000);
	const before5 = await shape(A, ball);
	const s5 = await A.page.evaluate(() => window.__lx.undoCount());
	const held = await lat(A.page, 'latticeActions', 'applyLattice', ball, { quiet: true });
	const why5 = await lat(A.page, 'latticeActions', 'latticeRefusal', ball);
	h.check(held?.ok === false && /older version/.test(held.why ?? '') && (held.why ?? '').endsWith(' Apply when everyone is on this version, or keep it as a live deform.') && why5 === held.why, '5.2 Apply is refused with the reason and claude:9\'s sentence: "' + (held?.why ?? '') + '"');
	h.check(sameShape(await shape(A, ball), before5) && (await A.page.evaluate(() => window.__lx.undoCount())) === s5, '5.3 and nothing changed: the lattice still bends the ball, no undo step');
	await h.closePeer(E);
	await h.eventually(() => lat(A.page, 'latticeActions', 'latticeOlderPeers'), (ids) => Array.isArray(ids) && ids.length === 0, '5.4 once that peer has left, nobody is in the way', 60000);
	const now5 = await lat(A.page, 'latticeActions', 'applyLattice', ball, { quiet: true });
	h.check(now5?.ok === true, '5.5 and Apply goes through: ' + JSON.stringify(now5));

	h.check(bad.length === 0, 'no shader error in any console' + (bad.length ? ': ' + bad[0].slice(0, 300) : ''));
	for (const [P, n] of [[A, 'A'], [B, 'B']]) {
		const errs = h.pageErrors(P);
		h.check(errs.length === 0, `no page error on ${n}` + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	}
	await h.finish(browser);
});
