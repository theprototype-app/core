// b1-settle: "Settle into the ground" END TO END, on a person's page, a second person's page and through the agent bridge
// (a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`):
//   1  the object menu row: crates on a lawn with a 1024 px picture sink a little, ONE mesh "Settled ground" with the
//      lawn's picture appears, one undo step, the lawn untouched; the second person has the same mesh and heights
//   2  one undo takes all of it back on both, one redo brings it back with the picture
//   3  settling again replaces the earth and does not sink twice
//   4  the connected AI: settle_objects (the connector's edit_shape {action: settle}) on another crate, the AI log line and its Undo; remove: true; a refusal
//   5  a painted terrain with scatter: the cones at the rock's foot go, one undo brings them back, on both
//   6  reload: the autosave restores the settled ground with its picture
// Run: APP_URL='https://localhost:<port>/' node tests/e2e/agent-settle.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e;

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-settle passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/** heights of `uuids` and every settled ground in the scene @param {any} page @param {string[]} uuids */
const look = (page, uuids) =>
	page.evaluate((ids) => {
		const T = window.__tp.test.v1;
		/** @type {any} */ let g;
		T.objectsGroup.subscribe((x) => (g = x))();
		/** @type {any[]} */ const patches = [];
		g.traverse((o) => {
			if (!o.userData?.settled) return;
			const p = o.geometry.attributes.position;
			const seam = o.children.find((/** @type {any} */ c) => c.name === 'Seam');
			patches.push({
				uuid: o.uuid,
				name: o.name,
				objects: o.userData.settled.objects,
				tris: o.geometry.index.count / 3,
				colors: !!o.geometry.attributes.color,
				picture: o.material.map?.image?.width ?? 0,
				seam: seam ? [seam.geometry.index.count / 3, seam.material.map?.image?.width ?? 0, seam.material.transparent, seam.material.depthWrite].join() : null,
				box: o.userData.terrainSplat?.box ?? null,
				sum: Math.round(Array.from(p.array.slice(0, 3000)).reduce((a, v) => a + v, 0) * 100) / 100
			});
		});
		return { y: ids.map((u) => g.getObjectByProperty('uuid', u)?.position.y ?? null), patches };
	}, uuids);
const depth = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((s) => r(s.length))()));
const cones = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const t = g?.getObjectByProperty('uuid', u);
		if (!t) return -1;
		const b = s.terrainSurface.terrainBounds(t);
		const block = s.terrainScatterCore.normalizeScatter(t.userData.terrainScatter, s.terrainPaintCore.base64ToBytes);
		return (block?.sets ?? []).reduce((n, set) => n + s.terrainScatterCore.decodeInstances(s.terrainPaintCore.base64ToBytes(set.data), b).length, 0);
	}, uuid);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const B = await h.setupPage(browser, 'other');
	await h.connect(B, A);
	const exec = (tool, args) => A.page.evaluate(([x, a]) => window.__tp.test.v1.aiTools.executeAiTool(x, a), [tool, args]);
	const undo = () => A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const redo = () => A.page.evaluate(() => window.__tp.test.v1.history.redo());
	const row = (uuids) =>
		A.page.evaluate(async (ids) => {
			const m = window.__tp.test.v1.objectMenu;
			const item = m.flattenMenuItems(m.buildObjectMenuItems(ids[0], { selection: ids })).find((i) => /^Settle into the ground/.test(i.label));
			await item?.action();
			return item?.label ?? null;
		}, uuids);

	const made = await exec('create_objects', { objects: [
		{ kind: 'primitive', primitive: 'Box', name: 'Lawn', position: [0, -0.1, 0], scale: [8, 0.1, 8] },
		{ kind: 'primitive', primitive: 'Box', name: 'Crate 1', position: [0, 0.5, 0], scale: [0.5, 0.5, 0.5] },
		{ kind: 'primitive', primitive: 'Box', name: 'Crate 2', position: [1.6, 0.5, 0.3], scale: [0.5, 0.5, 0.5] },
		{ kind: 'primitive', primitive: 'Box', name: 'Crate 3', position: [-5, 0.5, 4], scale: [0.5, 0.5, 0.5] }
	] }); // prettier-ignore
	const [lawn, c1, c2, c3] = (made?.created ?? []).map((x) => x.uuid);
	h.check(!!c3, `premise: a lawn and three crates (${short(made)})`);
	const start = (await look(A.page, [c1, c2, c3])).y;
	// a noisy 1024 px picture (over 5 MB in all, undo keeps the live mesh and re-sends it the slow way: not this suite's matter)
	const chars = await A.page.evaluate(async (u) => {
		const cv = document.createElement('canvas');
		cv.width = cv.height = 1024;
		const ctx = cv.getContext('2d');
		const d = ctx.createImageData(1024, 1024);
		let s = 7;
		for (let i = 0; i < d.data.length; i += 4) {
			s = (s * 1103515245 + 12345) & 0x7fffffff;
			const v = (s >> 16) & 63;
			d.data[i] = 60 + v;
			d.data[i + 1] = 90 + v;
			d.data[i + 2] = 30 + (v >> 1);
			d.data[i + 3] = 255;
		}
		ctx.putImageData(d, 0, 0);
		const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.9));
		await window.__tp.test.v1.materialsHandler.setObjectsTexture([u], blob, 0);
		return blob.size;
	}, lawn);
	console.log('the lawn picture: ' + chars + ' bytes');
	await h.eventuallyAfter(A, B, () => look(B.page, [c1, c2, c3]), (v) => v.y.every((y) => y !== null), 'premise: the other person has the scene', 30000);

	// a box here is 2 m wide: these are 1 m crates that stand on the lawn (its top is y 0)
	// ---- 1. the menu row ---------------------------------------------------------------------------------
	console.log('\n=== 1. object menu ===');
	const d0 = await depth(A.page);
	const label = await row([c1, c2]);
	h.check(/^Settle into the ground/.test(label ?? ''), `1. the object menu has the row (${label})`);
	const s1 = await look(A.page, [c1, c2, c3]);
	h.check(s1.patches.length === 1 && s1.patches[0].name === 'Settled ground' && s1.patches[0].tris > 500 && s1.patches[0].tris <= 32000, `1. one settled ground (${short(s1.patches)})`);
	h.check(s1.patches[0]?.picture > 0 && s1.patches[0].colors, '1. it wears the picture of the lawn and its own shades');
	h.check(/^\d+,256,true,false$/.test(s1.patches[0]?.seam ?? '') && parseInt(s1.patches[0].seam) > 200, `1. a soft seam lies on it (${s1.patches[0]?.seam})`);
	h.check(s1.y[0] < start[0] - 0.005 && s1.y[1] < start[1] - 0.005 && s1.y[2] === start[2], `1. the two crates sank a little, the third did not (${short(s1.y)})`);
	h.check((await depth(A.page)) === d0 + 1, '1. one undo step');
	const same = (a) => (b) => b.patches.length === a.patches.length && b.patches[0]?.sum === a.patches[0]?.sum && b.patches[0]?.picture > 0 && b.patches[0].seam === a.patches[0].seam && b.y.every((y, i) => near(y, a.y[i]));
	await h.eventuallyAfter(A, B, () => look(B.page, [c1, c2, c3]), same(s1), '1. the other person sees the same earth, picture and heights', 40000);

	// ---- 2. undo, redo -----------------------------------------------------------------------------------
	console.log('\n=== 2. undo and redo ===');
	const gone = (v) => v.patches.length === 0 && v.y.every((y, i) => near(y, start[i]));
	await undo();
	await h.eventually(() => look(A.page, [c1, c2, c3]), gone, '2. one undo takes the earth away and lifts the crates', 15000);
	await h.eventuallyAfter(A, B, () => look(B.page, [c1, c2, c3]), gone, '2. ... for the other person too', 20000);
	await redo();
	await h.eventually(() => look(A.page, [c1, c2, c3]), same(s1), '2. one redo brings it back with the picture', 20000);
	await h.eventuallyAfter(A, B, () => look(B.page, [c1, c2, c3]), same(s1), '2. ... for the other person too', 40000);

	// ---- 3. again ----------------------------------------------------------------------------------------
	console.log('\n=== 3. settle again ===');
	await row([c1]);
	const s3 = await look(A.page, [c1, c2, c3]);
	h.check(s3.patches.length === 1 && s3.patches[0].uuid !== s1.patches[0].uuid && s3.patches[0].objects.length === 2, `3. new earth in place of the old, for both crates (${short(s3.patches)})`);
	h.check(s3.y.every((y, i) => near(y, s1.y[i])), '3. nothing sinks twice');
	await h.eventuallyAfter(A, B, () => look(B.page, [c1, c2, c3]), (v) => v.patches.length === 1 && v.patches[0].uuid === s3.patches[0].uuid, '3. the other person has only the new one', 40000);

	// ---- 5. a painted terrain with scatter ------------------------------------------------------------------
	console.log('\n=== 5. painted terrain with scatter ===');
	const land = await A.page.evaluate(async () => {
		const T = window.__tp.test.v1;
		T.commandsHandler.sceneCommand('/create Terrain 24 48');
		const g = await new Promise((r) => T.objectsGroup.subscribe(r)());
		const t = g.children[g.children.length - 1];
		t.position.set(40, 0, 0);
		t.updateMatrixWorld(true);
		T.terrainSculpt.enterSculpt(t.uuid);
		const stroke = async (op) => {
			T.terrainSculpt.sculptOp.set(op);
			T.terrainSculpt.sculptRadius.set(3);
			T.terrainSculpt.beginStroke(t.uuid);
			for (let i = 0; i < 6; i++) {
				T.terrainSculpt.strokeMove(t.uuid, 0, 0, 0.05);
				await new Promise((r) => setTimeout(r, 20));
			}
			T.terrainSculpt.endStroke();
		};
		await stroke('paint');
		T.terrainPaint.scatterDensity.set(1);
		T.terrainPaint.scatterSource.set({ kind: 'primitive', type: 'Cone' });
		T.scatterEdit.setScatterTool('paint');
		await stroke('scatter');
		T.terrainSculpt.exitSculpt?.();
		const at = new t.position.constructor(0, 0, 0);
		const grid = T.terrainScatterCore.buildHeightGrid(t.geometry.attributes.position.array);
		at.y = T.terrainScatterCore.sampleHeight(grid, 0, 0).y;
		return { uuid: t.uuid, painted: !!t.userData.terrainSplat, y: at.applyMatrix4(t.matrixWorld).toArray() };
	});
	const n0 = await cones(A.page, land.uuid);
	h.check(land.painted && n0 > 20, `premise: a painted terrain with ${n0} cones`);
	const rock = (await exec('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Rock', position: [land.y[0], land.y[1] + 0.8, land.y[2]] }] }))?.created?.[0]?.uuid;
	await h.eventuallyAfter(A, B, () => cones(B.page, land.uuid), (n) => n === n0, 'premise: the other person has the cones', 20000);
	const r5 = await exec('settle_objects', { objects: [rock] });
	const n1 = await cones(A.page, land.uuid);
	h.check(r5?.ok === true && r5.scatterRemoved > 0 && n1 === n0 - r5.scatterRemoved && n1 > 0, `5. cones at the foot are gone, the others stay (${n0} -> ${n1}, ${short(r5)})`);
	h.check((await look(A.page, [])).patches.some((p) => p.box?.length === 4 && p.objects[0] === rock), '5. the earth wears the paint of the terrain');
	await h.eventuallyAfter(A, B, () => cones(B.page, land.uuid), (n) => n === n1, '5. ... for the other person too', 20000);
	await undo();
	await h.eventually(() => cones(A.page, land.uuid), (n) => n === n0, '5. one undo brings the cones back', 15000);
	h.check((await look(A.page, [])).patches.length === 1, '5. ... and takes that earth away');

	// ---- 4. the connected AI ----------------------------------------------------------------------------------
	console.log('\n=== 4. settle_objects through the agent package ===');
	let changed = 0;
	const C = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(C.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const r4 = json(await call(C.client, 'settle_objects', { objects: [c3], amount: 1.2 }));
		h.check(r4?.ok === true && r4.created?.length === 1 && r4.settled?.[0]?.uuid === c3 && r4.settled[0].sunk > 0, `4. the AI settles a crate (${short(r4)})`);
		await h.eventually(() => look(A.page, [c3]), (v) => v.patches.length === 2 && v.y[0] < start[2] - 0.005, '4. the person sees it', 40000);
		const lines = () => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.agentLog.agentLog.subscribe((v) => r(JSON.parse(JSON.stringify((v ?? []).filter((e) => /into the ground/.test(e.text ?? ''))))))()));
		await h.eventually(lines, (l) => l.length > 0, '4. the AI log says it settled something', 20000);
		await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), (await lines()).at(-1));
		await h.eventually(() => look(A.page, [c3]), (v) => v.patches.length === 1 && near(v.y[0], start[2]), '4. Undo on that line takes it back', 30000);
		const no = json(await call(C.client, 'settle_objects', { objects: [c3], remove: true }));
		h.check(/no settled ground/.test(no?.error ?? ''), `4. nothing to remove: refused with a reason (${short(no)})`);
	} finally {
		await bounded(C.client.close().catch(() => {}), 10000);
	}

	// ---- 6. reload --------------------------------------------------------------------------------------------
	console.log('\n=== 6. reload ===');
	const s6 = await look(A.page, [c1, c2, c3]);
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await A.page.reload();
	await A.page.waitForFunction(() => !!window.__tp?.test?.v1?.objectsGroup, null, { timeout: 60000 });
	await h.answerRestore(A, 'restore', 30000);
	await h.eventually(() => look(A.page, [c1, c2, c3]), same(s6), '6. the settled ground is back with its picture, the crates where they were', 60000);

	await h.finish(browser);
});
