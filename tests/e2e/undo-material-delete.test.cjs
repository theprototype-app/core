// Cards 141.17 + 141.18 — undo restores what it should.
// 1. 141.17: a one-material box wearing a Physical material with values the Lambert type lacks (clearcoat, sheen,
//    ior, transmission, roughness, metalness...) switches to Lambert and back with ONE Ctrl+Z: every number of the old
//    material comes back, here AND on a connected peer. Redo gives the Lambert back.
// 2. 141.18: a SELECTED plain box is deleted with the Delete key and put back with Ctrl+Z: the picture is the one
//    before (the box comes back selected, outline and all), and it is still one object in the selection.
// Counterfactual (v1.88.1): §1 undo brings back a Physical material at its defaults (clearcoat 0, ior 1.5, ...), on
// both peers; §2 the box comes back unselected and ~8.7 % of the clip moves (its outline; 9.63 % measured on the PC).
const h = require('./helpers.cjs');

/** the box's material as plain values (its instance id left out) @param {any} page @param {string} uuid */
const valuesOf = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const m = g.getObjectByProperty('uuid', u)?.material;
		if (!m || Array.isArray(m)) return null;
		const json = m.toJSON();
		delete json.uuid;
		delete json.metadata;
		return json;
	}, uuid);

/** the parts of a material snapshot worth printing @param {any} v */
const brief = (v) =>
	v && JSON.stringify({ type: v.type, clearcoat: v.clearcoat, sheen: v.sheen, reflectivity: v.reflectivity, transmission: v.transmission, roughness: v.roughness, metalness: v.metalness });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const page = A.page;
	const undoKey = async () => {
		await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
		await page.keyboard.press('Control+z');
	};
	const depth = () => page.evaluate(() => { let s = []; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.length; });

	console.log('\n=== 1. 141.17: a type switch undoes with every value ===');
	const uuid = await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [3, 0.5, -4])?.uuid);
	h.check(!!uuid, 'a one-material box');
	await h.eventually(() => valuesOf(B.page, uuid), (v) => !!v, 'the box reached B', 15000);
	// Physical with values Lambert has no field for; set through the replicated paths so B holds the same material
	await page.evaluate((u) => {
		const M = window.__tp.test.v1.materialsHandler;
		M.switchMaterialType(u, 'MeshPhysicalMaterial');
		const params = { clearcoat: 0.7, clearcoatRoughness: 0.33, sheen: 0.4, ior: 1.9, transmission: 0.25, roughness: 0.23, metalness: 0.61 };
		for (const [k, v] of Object.entries(params)) M.setMaterialParam(u, k, v, true);
		M.setObjectColor(u, '#33aa55', true);
	}, uuid);
	const before = await valuesOf(page, uuid);
	console.log('  before:', brief(before));
	h.check(before?.type === 'MeshPhysicalMaterial' && before.clearcoat === 0.7 && before.sheen === 0.4 && before.transmission === 0.25, 'the box wears the Physical material with its values');
	await h.eventually(() => valuesOf(B.page, uuid), (v) => v?.clearcoat === 0.7 && v?.type === 'MeshPhysicalMaterial', 'B holds the same Physical values', 15000);
	await page.evaluate(() => window.__tp.test.v1.history.undoStack.set([]));

	await page.evaluate((u) => window.__tp.test.v1.materialsHandler.switchMaterialType(u, 'MeshLambertMaterial'), uuid);
	const lambert = await valuesOf(page, uuid);
	h.check(lambert?.type === 'MeshLambertMaterial', 'switched to Lambert');
	h.check((await depth()) === 1, 'the switch is ONE undo step');
	await h.eventually(() => valuesOf(B.page, uuid), (v) => v?.type === 'MeshLambertMaterial', 'B switched too', 15000);

	await undoKey();
	await h.eventually(() => valuesOf(page, uuid), (v) => v?.type === 'MeshPhysicalMaterial', 'one Ctrl+Z gives the Physical material back', 10000);
	const after = await valuesOf(page, uuid);
	console.log('  after: ', brief(after));
	const lost = Object.keys(before ?? {}).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after?.[k]));
	h.check(!!after && lost.length === 0, `every value of the old material is back (${lost.length ? 'lost: ' + lost.map((k) => k + ' ' + JSON.stringify(before[k]) + ' -> ' + JSON.stringify(after?.[k])).join(', ') : 'none lost'})`);
	let lostB = ['(B never matched)'];
	await h.eventually(
		async () => {
			const v = await valuesOf(B.page, uuid);
			lostB = Object.keys(before ?? {}).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(v?.[k]));
			return lostB.length;
		},
		(n) => n === 0,
		'B gets every value back too',
		15000
	);
	if (lostB.length) console.log('  B lost:', lostB.join(', '));

	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => valuesOf(page, uuid), (v) => JSON.stringify(v) === JSON.stringify(lambert), 'redo gives the same Lambert material back', 10000);
	await h.eventually(() => valuesOf(B.page, uuid), (v) => v?.type === 'MeshLambertMaterial', 'redo reaches B', 15000);

	console.log('\n=== 2. 141.18: delete -> undo gives the same picture ===');
	const box = await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0])?.uuid);
	h.check(!!box, 'a plain one-material box');
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, false), box);
	const selected = () => page.evaluate(() => { let s = []; window.__tp.test.v1.selectedObjects.subscribe((v) => (s = v))(); return s; });
	h.check(JSON.stringify(await selected()) === JSON.stringify([box]), 'the box is selected');
	const frame = async () => {
		await page.evaluate(() => window.__tp.test.v1.pokeScene?.());
		await page.waitForTimeout(1500);
		return h.grabFrame(A, await h.centeredClip(A, [0, 0.5, 0], 220));
	};
	await page.waitForTimeout(2000);
	const f0 = await frame();
	const noise = await h.frameDelta(page, f0, await frame(), 24);
	console.log(`  noise (nothing changed): ${noise.error ?? (noise.fraction * 100).toFixed(2) + '%'}`);
	await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
	await page.evaluate(() => window.__tp.test.v1.objectActions.deleteSelection());
	const gone = () => page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !g.getObjectByProperty('uuid', u); }, box);
	await h.eventually(gone, (x) => x === true, 'Delete removed the box', 5000);
	const fGone = await frame();
	const dGone = await h.frameDelta(page, f0, fGone, 24);
	h.check(!dGone.error && dGone.fraction > 0.02, `the delete changes the picture (${dGone.error ?? (dGone.fraction * 100).toFixed(2) + '%'}; the clip sees the box)`);
	await undoKey();
	await h.eventually(gone, (x) => x === false, 'one Ctrl+Z puts the box back', 5000);
	h.check(JSON.stringify(await selected()) === JSON.stringify([box]), `the box is back selected (${JSON.stringify(await selected())})`);
	const f1 = await frame();
	const d = await h.frameDelta(page, f0, f1, 24);
	// threshold from measured runs (Mac, 1 Dec): noise 0.00 %, base 8.67-8.73 % (the outline), fixed 0.00 % x3
	h.check(!d.error && d.fraction < 0.005, `delete -> undo gives the same picture (${d.error ?? (d.fraction * 100).toFixed(2) + '%'} changed, < 0.5 %)`);

	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(gone, (x) => x === true, 'redo deletes it again', 5000);
	h.check((await selected()).length === 0, 'and it leaves the selection with it');

	await h.finish(browser);
});
