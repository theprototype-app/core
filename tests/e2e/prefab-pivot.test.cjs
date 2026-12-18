// Owner bug (10 Nov): a prefab saved away from the origin kept that offset. Placed somewhere
// else, its gizmo (the object's origin) sat metres away from the mesh. The cause was in the
// prefab, not the import or the save: a SELECTION of objects was baked into a holder group
// that stayed at the origin while its children kept their scene positions, and the .glb bytes
// of a prefab were the objects exported at their scene positions. Fixed in prefabs.js and
// saveAs.js: the holder sits at the selection's bottom centre and its children are relative
// to it, and the .glb is written around the same point.
//
// 1. one object saved at (6, 0, -10), placed at the origin: the mesh is on the gizmo
// 2. two objects saved around (7, 0, -10), placed at the origin: the meshes are around the gizmo
// 3. the same two, and the one, as a .glb prefab: its FILE, imported at the origin, has the meshes on the gizmo
// 4. Place without a drop point keeps the selection where it was saved (no jump)
const h = require('./helpers.cjs');

/** horizontal distance from a placed object's origin to its meshes' bounding-box centre,
 * and the box's bottom relative to the origin */
const offsetOf = (p, uuid) =>
	p.page.evaluate(async (uuid) => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const o = g.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		o.updateMatrixWorld(true);
		const box = new THREE.Box3().setFromObject(o);
		const c = box.getCenter(new THREE.Vector3());
		const at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
		return { dx: Math.hypot(c.x - at.x, c.z - at.z), bottom: box.min.y - at.y, at: at.toArray(), centre: c.toArray() };
	}, uuid);

const prefabNamed = (p, name) =>
	p.page.evaluate((name) => {
		let list;
		window.__tp.test.v1.prefabs.prefabs.subscribe((v) => (list = v))();
		return (list ?? []).find((x) => x.name === name)?.id ?? null;
	}, name);

/** place a library prefab; `at` = a drop point, or none for the menu's Place */
const place = (p, id, at) =>
	p.page.evaluate(
		({ id, at }) => {
			const s = window.__tp.test.v1;
			const prefab = s.prefabs.prefabById(id);
			const o = s.prefabs.instantiatePrefab(prefab, at ? { x: at[0], y: at[1], z: at[2] } : undefined);
			return o?.uuid ?? null;
		},
		{ id, at }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// two boxes away from the origin, 2 m apart
	const ids = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const out = [];
		for (const [name, x] of [
			['Left', 6],
			['Right', 8]
		]) {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 600));
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			const box = g.children[g.children.length - 1];
			box.name = name;
			box.position.set(x, 0.5, -10);
			box.updateMatrixWorld(true);
			out.push(box.uuid);
		}
		s.pokeScene();
		return out;
	});
	h.check(ids.length === 2 && ids.every(Boolean), 'two boxes at (6, 0.5, -10) and (8, 0.5, -10)');

	// ---- 1. one object -------------------------------------------------------------------
	await page.evaluate((sel) => window.__tp.test.v1.saveAs.saveSelectionAs('snapshot', sel, 'OnePivot'), [ids[0]]);
	await h.eventually(() => prefabNamed(A, 'OnePivot'), (v) => !!v, 'a one-object prefab is saved');
	let uuid = await place(A, await prefabNamed(A, 'OnePivot'), [0, 0, 0]);
	let off = await offsetOf(A, uuid);
	h.check(!!off && off.dx < 0.01, `one object placed at the origin: the mesh is on its gizmo (${JSON.stringify(off)})`);

	// ---- 2. a selection (snapshot) -------------------------------------------------------
	await page.evaluate((sel) => window.__tp.test.v1.saveAs.saveSelectionAs('snapshot', sel, 'TwoPivot'), ids);
	await h.eventually(() => prefabNamed(A, 'TwoPivot'), (v) => !!v, 'a two-object prefab is saved');
	const twoId = await prefabNamed(A, 'TwoPivot');
	uuid = await place(A, twoId, [0, 0, 0]);
	off = await offsetOf(A, uuid);
	h.check(
		!!off && off.dx < 0.01,
		`a selection placed at the origin: the meshes are centred on its gizmo, not 12 m away (${JSON.stringify(off)})`
	);
	h.check(!!off && Math.abs(off.bottom) < 0.01, `…and stand on the drop point (bottom ${off?.bottom})`);

	// ---- 4. Place without a drop point: no jump ------------------------------------------
	uuid = await place(A, twoId, null);
	off = await offsetOf(A, uuid);
	h.check(
		!!off && Math.abs(off.centre[0] - 7) < 0.01 && Math.abs(off.centre[2] + 10) < 0.01,
		`Place with no drop point keeps the selection where it was saved (centre ${off?.centre})`
	);

	// ---- 3. the .glb file ----------------------------------------------------------------
	/** save `sel` as a .glb prefab named `name`, import its FILE at the origin, return the new object */
	const glbPlaced = async (sel, name) => {
		await page.evaluate(({ sel, name }) => window.__tp.test.v1.saveAs.saveSelectionAs('glb', sel, name), { sel, name });
		await h.eventually(() => prefabNamed(A, name), (v) => !!v, `the .glb prefab ${name} is saved`);
		return page.evaluate(
			async ({ id, name }) => {
				const s = window.__tp.test.v1;
				const prefab = s.prefabs.prefabById(id);
				const before = new Set((await new Promise((r) => s.objectsGroup.subscribe(r)())).children.map((c) => c.uuid));
				const file = new File([prefab.bytes], name + '.glb', { type: 'model/gltf-binary' });
				await s.fileHandler.importFile(file, name, 'glb', [0, 0, 0]);
				const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
				return g.children.find((c) => !before.has(c.uuid))?.uuid ?? null;
			},
			{ id: await prefabNamed(A, name), name }
		);
	};
	off = await offsetOf(A, await glbPlaced(ids, 'GlbPivot'));
	h.check(
		!!off && off.dx < 0.01,
		`the .glb prefab's FILE imported at the origin has its meshes on the gizmo (${JSON.stringify(off)})`
	);
	off = await offsetOf(A, await glbPlaced([ids[0]], 'GlbOne'));
	h.check(
		!!off && off.dx < 0.01,
		`…and so has a one-object .glb prefab saved at (6, 0.5, -10) (${JSON.stringify(off)})`
	);

	await h.finish(browser);
});
