// Cards 141.17 + 141.18 — undo restores what it should.
// 1. 141.17: a one-material box wearing a Physical material with values the Lambert type lacks (clearcoat, sheen,
//    ior, transmission, roughness, metalness...) switches to Lambert and back with ONE Ctrl+Z: every number of the old
//    material comes back, here AND on a connected peer. Redo gives the Lambert back.
// 2. 141.18: a SELECTED plain box is deleted with the Delete key and put back with Ctrl+Z: the picture is the one
//    before (the box comes back selected, outline and all), and it is still one object in the selection.
//    claude:9 on #740: the {selected} part is LOCAL to the peer that undoes. Peer B (a second tab) keeps its own
//    selection through A's delete -> undo and selects nothing it receives; A's undo sends no message that says
//    selected (the restored object's record has no outline layer). Re-selecting on A sends what a click on the box
//    sends (the lock, and the gizmo attach's move with the pose unchanged), so B sees A holding the box again exactly
//    as before the delete.
// 3. claude:9 on #740: the whole-material undo entry with TEXTURED materials (real data-URL images through the app's
//    own texture paths). A typical box (colour map + normal map) stays under the history snapshot cap (5 MB) and is a
//    plain payload; a BIG map (a 1024 px lossless noise PNG, ~4x over the cap with before + after) keeps the step and
//    holds the map BY REFERENCE (the very TextureSource the box wore). Either way one undo gives the old material
//    back here and on B, image for image, through the same `materials` message as before.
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
	// UMD_OLD_URL (a two-version run): page C runs THAT build (v1.88.1) beside this one, and section 3 asks it to end
	// on the same material as A and B after each undo (the receiver of the `materials` message is the old code)
	const C = process.env.UMD_OLD_URL ? await h.setupPage(browser, 'C', { url: process.env.UMD_OLD_URL }) : null;
	if (C) await h.connect(C, A);
	const page = A.page;
	const undoKey = async () => {
		await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
		await page.keyboard.press('ControlOrMeta+z');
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
	const selectedOn = (p) => p.evaluate(() => { let s = []; window.__tp.test.v1.selectedObjects.subscribe((v) => (s = v))(); return s; });
	const selected = () => selectedOn(page);
	const hasOn = (p, u) => p.evaluate((x) => { let g; window.__tp.test.v1.objectsGroup.subscribe((y) => (g = y))(); return !!g.getObjectByProperty('uuid', x); }, u);
	await h.eventually(() => hasOn(B.page, box), (x) => x === true, 'the box reached B', 15000);
	// peer B (the second tab) has a selection of its own: the first box
	await B.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, false), uuid);
	const bSel0 = await selectedOn(B.page);
	h.check(JSON.stringify(bSel0) === JSON.stringify([uuid]), `B has its own selection (${JSON.stringify(bSel0)})`);
	// A's outgoing wire, tapped (every peer.send) from here on
	await page.evaluate(() => {
		let peer;
		window.__tp.test.v1.peers.subscribe((p) => (peer = p))();
		const original = peer.send.bind(peer);
		window.__sentA = [];
		peer.send = (msg) => (window.__sentA.push(JSON.parse(JSON.stringify(msg))), original(msg));
	});
	// `camera` is the periodic camera presence every page sends; it has nothing to do with the steps here
	const takeSent = () => page.evaluate(() => window.__sentA.splice(0).filter((m) => m.type !== 'camera'));
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, false), box);
	h.check(JSON.stringify(await selected()) === JSON.stringify([box]), 'the box is selected');
	await page.waitForTimeout(1000);
	const clickSent = await takeSent();
	console.log('  a click on A sends:', JSON.stringify(clickSent.map((m) => ({ type: m.type, uuid: m.uuid }))));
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
	await h.eventually(() => hasOn(B.page, box), (x) => x === false, 'the delete reached B', 15000);
	await takeSent();
	await undoKey();
	await h.eventually(gone, (x) => x === false, 'one Ctrl+Z puts the box back', 5000);
	h.check(JSON.stringify(await selected()) === JSON.stringify([box]), `the box is back selected (${JSON.stringify(await selected())})`);
	await h.eventually(() => hasOn(B.page, box), (x) => x === true, 'the box is back on B', 15000);
	await page.waitForTimeout(1000);
	const undoSent = await takeSent();
	console.log('  A sent on undo:', JSON.stringify(undoSent.map((m) => m.type)));

	const wire = JSON.stringify(undoSent);
	h.check(undoSent.length > 0 && !/"selected"/.test(wire), 'nothing A sends on undo says selected');
	const objMsg = undoSent.find((m) => m.type === 'object');
	h.check(objMsg?.element?.object?.uuid === box && objMsg.element.object.layers === 1, `the restored object's record carries no outline layer (layers ${objMsg?.element?.object?.layers})`);
	// the rest is what SELECTING sends: the lock the click above sent, and the move the gizmo's attach sends for the
	// re-created instance (TransformControls.attach -> Scene onchange; measured 1 Dec) with the pose unchanged
	const others = undoSent.filter((m) => m.type !== 'object');
	h.check(
		others.some((m) => m.type === 'lock') &&
			others.every((m) => m.uuid === box && (m.type === 'move' || clickSent.some((c) => c.type === m.type && c.uuid === m.uuid))),
		`the other messages are the lock a click on the box sends, and a gizmo pose (${JSON.stringify(others.map((m) => m.type))}; click ${JSON.stringify(clickSent.map((m) => m.type))})`
	);
	const moved = others.filter((m) => m.type === 'move');
	h.check(moved.every((m) => JSON.stringify(m.pos) === '[0,0.5,0]' && JSON.stringify(m.scale) === '[1,1,1]'), `a move among them states the pose unchanged (${JSON.stringify(moved.map((m) => m.pos))})`);
	const bSel1 = await selectedOn(B.page);
	h.check(JSON.stringify(bSel1) === JSON.stringify(bSel0), `B's selection is unchanged by A's undo (${JSON.stringify(bSel1)}), B selects nothing it received`);
	const f1 = await frame();
	const d = await h.frameDelta(page, f0, f1, 24);
	// threshold from measured runs (Mac, 1 Dec): noise 0.00 %, base 8.67-8.73 % (the outline), fixed 0.00 % x3
	h.check(!d.error && d.fraction < 0.005, `delete -> undo gives the same picture (${d.error ?? (d.fraction * 100).toFixed(2) + '%'} changed, < 0.5 %)`);

	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(gone, (x) => x === true, 'redo deletes it again', 5000);
	h.check((await selected()).length === 0, 'and it leaves the selection with it');
	h.check(JSON.stringify(await selectedOn(B.page)) === JSON.stringify(bSel0), "and B's selection is still its own");
	await B.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject?.());

	console.log('\n=== 3. the whole-material entry with TEXTURED materials, and the 5 MB cap ===');
	/** a PNG/JPEG File drawn in the page: 'photo' = smooth gradients (what a texture usually is), 'noise' = incompressible */
	const makeFile = (kind, side) =>
		page.evaluate(
			async ([k, n]) => {
				const c = document.createElement('canvas');
				c.width = c.height = n;
				const g = c.getContext('2d');
				if (k === 'noise') {
					const img = g.createImageData(n, n);
					let x = 12345;
					for (let i = 0; i < img.data.length; i++) img.data[i] = i % 4 === 3 ? 255 : (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 23;
					g.putImageData(img, 0, 0);
				} else {
					const gr = g.createLinearGradient(0, 0, n, n);
					gr.addColorStop(0, k === 'normal' ? '#8080ff' : '#a0522d');
					gr.addColorStop(1, k === 'normal' ? '#7f90f0' : '#f4a460');
					g.fillStyle = gr;
					g.fillRect(0, 0, n, n);
					for (let i = 0; i < 400; i++) (g.fillStyle = `hsl(${(i * 37) % 360} 40% 50% / 0.3)`), g.fillRect((i * 97) % n, (i * 53) % n, 40, 12);
				}
				const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
				window.__files = window.__files || {};
				window.__files[k] = new File([blob], k + '.png', { type: 'image/png' });
				return blob.size;
			},
			[kind, side]
		);
	/** the box's material: type, a few values, and a short hash of each map's image as three serializes it */
	const lookOf = (p, u) =>
		p.evaluate((x) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((y) => (g = y))();
			const m = g.getObjectByProperty('uuid', x)?.material;
			if (!m || Array.isArray(m)) return null;
			const hash = (s) => {
				if (typeof s !== 'string') return null;
				let a = 0;
				for (let i = 0; i < s.length; i++) a = (a * 31 + s.charCodeAt(i)) | 0;
				return s.length + ':' + (a >>> 0).toString(16);
			};
			const img = (t) => (t?.source ? hash(t.source.toJSON().url) : null);
			return { type: m.type, roughness: m.roughness, metalness: m.metalness, color: m.color?.getHexString(), map: img(m.map), normalMap: img(m.normalMap), mapDataUrl: hash(m.userData?.mapDataUrl) };
		}, u);
	const topEntry = () =>
		page.evaluate(() => {
			let s = [];
			window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))();
			const e = s.at(-1);
			if (!e) return null;
			const held = e.before.held;
			return {
				depth: s.length,
				param: e.param,
				bytes: e.bytes,
				copy: JSON.stringify(e).length,
				held: !!held,
				heldIsTheSource: !!held && held.get(window.__oldSource?.uuid) === window.__oldSource
			};
		});
	const CAP = 5_000_000;
	const textured = async (label, kind, side, normal) => {
		const t = await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [-3, 0.5, -4])?.uuid);
		await h.eventually(() => hasOn(B.page, t), (x) => x === true, `${label}: the box reached B`, 15000);
		const bytes = await makeFile(kind, side);
		if (normal) await makeFile('normal', 512);
		await page.evaluate(
			async ([u, k, n]) => {
				const v1 = window.__tp.test.v1;
				await v1.materialsHandler.setObjectTexture(u, window.__files[k], 0, { lossless: k === 'noise' });
				v1.materialsHandler.setMaterialParam(u, 'roughness', 0.31, true);
				v1.materialsHandler.setMaterialParam(u, 'metalness', 0.44, true);
				if (n) await v1.materialMaps.setObjectsMapSlot([u], 'normalMap', window.__files.normal);
			},
			[t, kind, normal]
		);
		const before = await lookOf(page, t);
		console.log(`  ${label}: file ${bytes} B, before ${JSON.stringify(before)}`);
		h.check(!!before?.map && (!normal || !!before.normalMap), `${label}: the box wears its map${normal ? 's' : ''}`);
		await h.eventually(() => lookOf(B.page, t), (v) => JSON.stringify(v) === JSON.stringify(before), `${label}: B holds the same textured material`, 30000);
		if (C) await h.eventually(() => lookOf(C.page, t), (v) => JSON.stringify(v) === JSON.stringify(before), `${label}: the v1.88.1 peer C holds it too`, 30000);
		await page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((y) => (g = y))();
			window.__oldSource = g.getObjectByProperty('uuid', u).material.map.source;
			window.__tp.test.v1.history.undoStack.set([]);
		}, t);
		await page.evaluate((u) => window.__tp.test.v1.materialsHandler.switchMaterialType(u, 'MeshPhongMaterial'), t);
		const e = await topEntry();
		console.log(`  ${label}: entry ${JSON.stringify(e)} (cap ${CAP})`);
		h.check(e?.depth === 1 && e.param === 'type', `${label}: the switch is ONE undo step (never dropped)`);
		h.check(e && e.copy < CAP, `${label}: the entry's own copy is under the 5 MB cap (${e?.copy} chars)`);
		await h.eventually(() => lookOf(B.page, t), (v) => v?.type === 'MeshPhongMaterial', `${label}: B switched too`, 15000);
		await undoKey();
		await h.eventually(() => lookOf(page, t), (v) => JSON.stringify(v) === JSON.stringify(before), `${label}: one Ctrl+Z gives the old material back, image for image`, 15000);
		await h.eventually(() => lookOf(B.page, t), (v) => JSON.stringify(v) === JSON.stringify(before), `${label}: B ends on the same material, image for image`, 30000);
		if (C) {
			await h.eventually(() => lookOf(C.page, t), (v) => JSON.stringify(v) === JSON.stringify(before), `${label}: the v1.88.1 peer C ends on the same material, image for image`, 30000);
			console.log(`  ${label}: C is ${C.page.url()}`);
		}
		return e;
	};
	const small = await textured('typical (colour + normal map)', 'photo', 1024, true);
	h.check(small && small.bytes < CAP && !small.held, `typical: the whole entry is under the cap (${small?.bytes} chars), kept as a plain payload`);
	const big = await textured('BIG (1024 px noise, lossless)', 'noise', 1024, false);
	h.check(big && big.bytes > CAP, `BIG: the whole entry would be over the cap (${big?.bytes} chars)`);
	h.check(big?.held && big.heldIsTheSource, 'BIG: the entry holds the map BY REFERENCE (the very TextureSource the box wore)');

	await h.finish(browser);
});
