// 111 deform-core: A PEER ON AN OLDER BUILD (the release before the lattice: v1.89). Needs OLD_APP_URL = that build,
// served beside this one (a lane proof with two builds: not a battery suite, see battery.json "exclude").
//
//   file     the older build OPENS a scene with lattices (a built shape with forms, a group, an imported model, an
//            animated model) and SAVES it again: every `userData.lattice` comes back byte for byte in this build,
//            and bends its object on the first frame
//   session  the older build JOINS a session with lattices: it holds the blocks it joined with and saves them;
//            what it does not hear (it has no applier for the lattice messages) is measured and printed as INFO
//   apply    Apply made here WAITS while the older build is linked (it would take the baked mesh and keep the block:
//            a scene saved there would be bent twice in a newer build), and goes through once it has left
const { h, watchConsole, tool, primitive, frames, lat, lookFrom, installPage } = require('./lib/lattice.cjs');

const OLD_URL = process.env.OLD_APP_URL;

/** helpers for a page of the OLDER build: no lattice modules there, only the stores */
const installOld = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		window.__ox = {
			read,
			blocks() {
				/** @type {Record<string, any>} */
				const out = {};
				read(s.objectsGroup).traverse((o) => {
					if (o.userData?.lattice) out[o.name] = JSON.parse(JSON.stringify(o.userData.lattice));
				});
				return out;
			},
			hash(name) {
				const o = read(s.objectsGroup).getObjectByName(name);
				if (!o) return null;
				let hash = 0, floats = 0;
				o.traverse((m) => {
					if (!m.isMesh) return;
					const a = m.geometry.attributes.position;
					for (let i = 0; i < a.count * 3; i++) hash = (Math.imul(hash, 31) + Math.round(a.array[i] * 1e3)) | 0;
					floats += a.count * 3;
				});
				return { hash, floats, lattice: !!o.userData.lattice };
			},
			names: () => read(s.objectsGroup).children.map((c) => c.name)
		};
	});

h.run(async () => {
	if (!OLD_URL) {
		console.log('FAIL OLD_APP_URL is not set: this suite needs the older build served beside this one (see the header)');
		process.exitCode = 2;
		return;
	}
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const view = { context: { viewport: { width: 1280, height: 720 } } };
	const N = await h.setupPage(browser, 'N', view); // this build
	const O = await h.setupPage(browser, 'O', { ...view, url: OLD_URL }); // the older build
	const bad = [];
	watchConsole(N.page, bad);
	watchConsole(O.page, bad);
	await installPage(N.page);
	await installOld(O.page);
	const versions = await Promise.all([N.page, O.page].map((p) => p.evaluate(() => ({ lattice: !!window.__tp.test.v1.latticeRuntime, app: document.documentElement.dataset.appVersion ?? '' }))));
	h.check(versions[0].lattice && !versions[1].lattice, 'premise: this build has the lattice, the older build has none (' + JSON.stringify(versions) + ')');

	// --- the scene: four kinds of owner -------------------------------------------------------------------------
	const ball = await primitive(N.page, { primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] });
	const ids = [];
	for (const [name, kind, x] of [['G box', 'Box', -4], ['G cone', 'Cone', -5.5]]) ids.push(await primitive(N.page, { primitive: kind, name, position: [x, 0.5, 0] }));
	await tool(N.page, 'group_objects', { memberUuids: ids, name: 'Pair' });
	const pair = await N.page.evaluate(() => window.__lx.byName('Pair'));
	const glb = (animated) =>
		N.page.evaluate(
			(animated) =>
				new Promise((resolve) => {
					const s = window.__tp.test.v1;
					const THREE = s.THREE;
					const { GLTFExporter } = s.GLTFExporterModule;
					const root = new THREE.Group();
					if (!animated) {
						const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.4, 24, 24), new THREE.MeshStandardMaterial({ color: 0x4477aa }));
						post.position.y = 1.2;
						post.name = 'Post';
						const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 20), new THREE.MeshStandardMaterial({ color: 0xeecc66 }));
						lamp.position.y = 2.7;
						lamp.name = 'Lamp';
						root.add(post, lamp);
						return new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true });
					}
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
					root.add(b0, mesh);
					root.updateMatrixWorld(true);
					mesh.bind(new THREE.Skeleton([b0, b1]));
					const q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.9);
					const clip = new THREE.AnimationClip('Bend', 2, [new THREE.QuaternionKeyframeTrack('Mid.quaternion', [0, 1, 2], [...q0.toArray(), ...q1.toArray(), ...q0.toArray()])]);
					new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true, animations: [clip] });
				}),
			animated
		);
	for (const [file, name, animated, x] of [['lamp.glb', 'Lamp post', false, 4], ['worm.glb', 'Worm rig', true, 7]]) {
		const bytes = await glb(animated);
		await N.page.evaluate(async ({ b, file, name, x }) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], file), name, undefined, [x, 0, 0]);
		}, { b: bytes, file, name, x });
		await h.eventually(() => N.page.evaluate((n) => window.__lx.byName(n), name), (u) => !!u, 'premise: ' + name + ' is placed', 30000);
	}
	const lamp = await N.page.evaluate(() => window.__lx.byName('Lamp post'));
	const worm = await N.page.evaluate(() => window.__lx.byName('Worm rig'));
	await N.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await lookFrom(N.page, [0, 5, 14], [0, 1, 0]);
	await lat(N.page, 'latticeActions', 'addLattice', ball, { n: [3, 3, 3], mode: 'bez' });
	await lat(N.page, 'latticeActions', 'presetLattice', ball, 'squash', 0.4, 'y');
	await lat(N.page, 'latticeActions', 'saveLatticeForm', ball, 'squashed');
	await lat(N.page, 'latticeActions', 'presetLattice', ball, 'stretch', 0.5, 'y');
	await lat(N.page, 'latticeActions', 'saveLatticeForm', ball, 'tall');
	await lat(N.page, 'latticeActions', 'addLattice', pair, { n: [4, 2, 2] });
	await lat(N.page, 'latticeActions', 'presetLattice', pair, 'bend', 0.8, 'x');
	await lat(N.page, 'latticeActions', 'addLattice', lamp, { n: [2, 4, 2], mode: 'bez' });
	await lat(N.page, 'latticeActions', 'presetLattice', lamp, 'bend', 0.7, 'y');
	await lat(N.page, 'latticeActions', 'addLattice', worm, { n: [2, 3, 2] });
	await lat(N.page, 'latticeActions', 'presetLattice', worm, 'taper', 0.6, 'y');
	await frames(N.page, 10);
	const NAMES = ['Ball', 'Pair', 'Lamp post', 'Worm rig'];
	const blocksOf = (page) =>
		page.evaluate(() => {
			/** @type {Record<string, any>} */
			const out = {};
			window.__lx.read(window.__tp.test.v1.objectsGroup).traverse((o) => {
				if (o.userData?.lattice) out[o.name] = JSON.parse(JSON.stringify(o.userData.lattice));
			});
			return out;
		});
	const made = await blocksOf(N.page);
	h.check(NAMES.every((n) => made[n]) && Object.keys(made.Ball.forms ?? {}).length === 2, 'premise: four owners carry a lattice, the ball with two forms (' + Object.keys(made).join(', ') + ')');

	// ------------------------------------------------------------------------------------------------------------
	console.log('== file: the older build opens the scene and saves it again');
	const saved = await N.page.evaluate(async () => JSON.stringify(await window.__tp.test.v1.sessions.buildSessionPayload('lattice-old-peer')));
	console.log('INFO the scene file is ' + saved.length + ' characters, formatMinor ' + JSON.parse(saved).formatMinor);
	const opened = await O.page.evaluate(async (json) => {
		const s = window.__tp.test.v1;
		const ok = await s.sessions.applySession(JSON.parse(json), { backup: false, replicate: false });
		await new Promise((r) => setTimeout(r, 1500));
		return { ok, names: window.__ox.names(), blocks: window.__ox.blocks() };
	}, saved);
	h.check(NAMES.every((n) => opened.names.includes(n)), 'file.1 the older build opens the scene: every object is there (' + opened.names.join(', ') + ')');
	for (const n of NAMES) h.check(!!made[n] && JSON.stringify(opened.blocks[n]) === JSON.stringify(made[n]), `file.2 ${n}: the older build holds its block untouched`);
	const dialog = await O.page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: /newer/i }).count();
	h.check(dialog === 0, 'file.3 it opens without a "newer format" question (the lattice is an additive revision)');
	const resaved = await O.page.evaluate(async () => JSON.stringify(await window.__tp.test.v1.sessions.buildSessionPayload('lattice-old-peer')));
	console.log('INFO the older build\'s save is ' + resaved.length + ' characters, formatMinor ' + JSON.parse(resaved).formatMinor);
	await N.page.evaluate(() => window.__lx.watchPlainDraws());
	const back = await N.page.evaluate(async (json) => {
		const s = window.__tp.test.v1;
		window.__lx.plainDraws = 0;
		const ok = await s.sessions.applySession(JSON.parse(json), { backup: false, replicate: false });
		return { ok };
	}, resaved);
	await frames(N.page, 45);
	const after = await blocksOf(N.page);
	for (const n of NAMES) h.check(!!made[n] && JSON.stringify(after[n]) === JSON.stringify(made[n]), `file.4 ${n}: its lattice survives the older build's save byte for byte` + (after[n] ? '' : ' (GONE)'));
	const st = await lat(N.page, 'latticeRuntime', 'latticeStats');
	const plain = await N.page.evaluate(() => window.__lx.plainDraws);
	h.check(back.ok !== false && st.owners === 4, `file.5 opened here again, all four are bent (${st.owners} owners, ${st.meshes} meshes)`);
	h.check(plain === 0, `file.6 on the first frame (${plain} plain draws in 45 frames)`);

	// ------------------------------------------------------------------------------------------------------------
	console.log('== session: the older build joins');
	await O.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const all = window.__ox.read(s.objectsGroup).children.map((c) => c.uuid);
		if (all.length) s.objectActions.deleteObjectsByUuid(all);
	});
	await h.connect(O, N);
	await h.eventually(() => O.page.evaluate(() => window.__ox.names()), (names) => NAMES.every((n) => names.includes(n)), 'session.1 the older build receives the four objects', 90000);
	await O.page.waitForTimeout(1500);
	const joined = await O.page.evaluate(() => window.__ox.blocks());
	for (const n of NAMES) h.check(!!after[n] && JSON.stringify(joined[n]) === JSON.stringify(after[n]), `session.2 ${n}: it holds the block it joined with`);
	const ballNow = await N.page.evaluate(() => window.__lx.byName('Ball'));
	// a live edit here: the older build has no applier for it
	await lat(N.page, 'latticeActions', 'presetLattice', ballNow, 'twist', 0.7, 'y');
	await O.page.waitForTimeout(2500);
	const stale = await O.page.evaluate(() => window.__ox.blocks().Ball);
	const fresh = (await blocksOf(N.page)).Ball;
	console.log('INFO a live lattice edit made here ' + (JSON.stringify(stale) === JSON.stringify(fresh) ? 'REACHED' : 'did NOT reach') + ' the older build (it keeps the block it joined with; nothing breaks: ' + h.pageErrors(O).length + ' page errors there)');
	h.check(h.pageErrors(O).length === 0, 'session.3 the lattice messages it does not know raise no error on the older build');

	// ------------------------------------------------------------------------------------------------------------
	console.log('== apply: it waits for the older peer, so no copy ever holds a block beside a baked mesh');
	const pairNow = await N.page.evaluate(() => window.__lx.byName('Pair'));
	const older = await lat(N.page, 'latticeActions', 'latticeOlderPeers');
	h.check(Array.isArray(older) && older.length === 1 && older[0] === O.id, 'apply.1 this build sees that the linked peer has no lattice (its dial carries no `lat` capability)');
	const meshBefore = await O.page.evaluate(() => window.__ox.hash('Pair'));
	const held = await lat(N.page, 'latticeActions', 'applyLattice', pairNow, { quiet: true });
	h.check(held?.ok === false && /older version/.test(held.why ?? ''), 'apply.2 Apply is refused with the reason while it is linked: "' + (held?.why ?? '') + '"');
	await O.page.waitForTimeout(1500);
	const meshAfter = await O.page.evaluate(() => window.__ox.hash('Pair'));
	h.check(JSON.stringify(meshAfter) === JSON.stringify(meshBefore) && meshAfter.lattice === true, 'apply.3 the older build still holds the plain meshes and the block it joined with');
	// the older peer leaves; Apply goes through; a save made there afterwards cannot exist, and one it rejoins with is baked
	await h.closePeer(O);
	await h.eventually(() => lat(N.page, 'latticeActions', 'latticeOlderPeers'), (ids) => Array.isArray(ids) && ids.length === 0, 'apply.4 the older peer has left', 60000);
	const applied = await lat(N.page, 'latticeActions', 'applyLattice', pairNow, { quiet: true });
	h.check(applied?.ok === true && applied.meshes === 2, 'apply.5 then Apply goes through: ' + JSON.stringify(applied));

	h.check(bad.length === 0, 'no shader error in either console' + (bad.length ? ': ' + bad[0].slice(0, 300) : ''));
	h.check(h.pageErrors(N).length === 0, 'no page error on this build (' + h.pageErrors(N).map((e) => String(e).slice(0, 160)).join(' | ') + ')');
	await h.finish(browser);
});
