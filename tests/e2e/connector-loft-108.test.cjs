// Roadmap 108 M3 (lane 108-loft) — SWEEP, LOFT AND A RESULT IN WORDS through a real connector tab (fake relay), a second
// tab B and, with OLD_APP_URL, a peer on the previous BUILT release (OLD_LABEL; the compat tier serves it; was v1.84.0 before
// 1.88). Nothing here asserts on a 3D frame, so every page stops drawing once it has the scene (the 206b94a5 pattern).
//   1. a sweep of a drawn circle along a drawn curve: one undo step, the record on A, the same mesh on B (rebuilt from
//      nothing: it came with its triangles) and on the older peer as a plain mesh, no error there.
//   2. a parameter edit (taper + twist): B rebuilds from the record; the older peer gets the mesh (`loftFallback`);
//      one undo step takes it back everywhere.
//   3. a vase from three rings picked out of order: in order, closed, checked in words.
//   4. a heavy sweep (its triangles stay home): B rebuilds it from the record, the older peer gets the mesh; undo and
//      redo (the step holds the record) take it away and bring it back everywhere.
//   5. a sweep over 166,666 triangles is made and lands everywhere (the pre-feature-peer refusal and section 6 are
//      deleted: they need a peer older than lofts; the compat peer is the previous release).
//   7. the words: a table, a lamp floating over it and a coin buried in its top; check_shapes names both.
//   9. the editor: Shape > Sweep along path and Shape > Loft through sections, then an Inspector row's own setter.
//   8. save, reload, edit a parameter: the vase rebuilds; the plain boxes load unchanged (run last: it closes B).
// Run: APP_URL='https://localhost:7440/' OLD_APP_URL='https://localhost:7441/' OLD_LABEL=1.84 \
//      E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns node tests/e2e/connector-loft-108.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OLD_URL = process.env.OLD_APP_URL;
const OLD = process.env.OLD_LABEL || 'older';

/** an object's mesh as one number string (position count + a rounded FNV of the positions), or null */
const meshOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		const p = o?.geometry?.attributes?.position;
		if (!p?.count) return null;
		let hash = 2166136261;
		for (let i = 0; i < p.array.length; i++) hash = Math.imul(hash ^ (Math.round(p.array[i] * 1e4) | 0), 16777619) >>> 0;
		return p.count + ':' + hash;
	}, uuid);
/** the record's kind on that peer ('Loft' while it is a loft) */
const gtypeOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g?.getObjectByProperty('uuid', uuid)?.userData?.geometryParams?.gtype ?? null;
	}, uuid);
const recordOn = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return JSON.parse(JSON.stringify(g?.getObjectByProperty('uuid', uuid)?.userData?.geometryParams ?? null));
	}, uuid);
const objectCount = (peer) =>
	peer.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g.children.length;
	});
const undoDepth = (peer) =>
	peer.page.evaluate(() => {
		let s;
		window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))();
		return s.length;
	});
/** the kinds of the newest undo steps */
const undoKinds = (peer, n) =>
	peer.page.evaluate((n) => {
		let s;
		window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))();
		return s.slice(-n).map((e) => e.kind + (e.label ? ':' + e.label : '') + (e.entries ? '[' + e.entries.map((x) => x.kind).join(',') + ']' : ''));
	}, n);
const toasts = (peer) =>
	peer.page.evaluate(() => {
		let t;
		window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
		return JSON.stringify(t ?? []);
	});
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const O = OLD_URL ? await h.setupPage(browser, 'O', { url: OLD_URL }) : null;
	if (O) await h.connect(O, A);
	else h.sectionNotRun('the older-peer rows of 1-4', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	for (const p of [A, B, ...(O ? [O] : [])]) await pause(p);
	const oErrors0 = O ? h.pageErrors(O).length : 0;

	let seq = 0;
	const raw = async (tool, args = {}, scope = 'edit') => {
		const id = 'l' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, 60000);
	};
	const call = async (tool, args = {}, scope = 'edit') => {
		const a = await raw(tool, args, scope);
		return a?.result ?? a;
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	/** the same mesh on every peer */
	const sameEverywhere = async (uuid, label) => {
		const want = await meshOn(A, uuid);
		await h.eventually(() => meshOn(B, uuid), (m) => m === want, label + ': B has the same mesh', 20000);
		if (O) await h.eventually(() => meshOn(O, uuid), (m) => m === want, label + `: the ${OLD} peer has the same mesh (a plain mesh to it)`, 20000);
		return want;
	};

	// the sources: a circle (the profile), a drawn curve standing up (the path), three rings lying flat
	const profile = (await call('create_vector', { kind: 'ellipse', width: 0.1, height: 0.1, position: [-2, 1, 0], rotation: [0, 0, 0] }))?.uuid;
	const curve = (await call('create_vector', { kind: 'path', vertices: [[0, 0], [0.6, 0.5], [1.4, 0.3], [2, 0.9]], smooth: true, position: [0, 0.2, -2], rotation: [0, 0, 0] }))?.uuid;
	const rings = [];
	for (const [y, w] of [[0.6, 0.2], [0, 0.3], [0.3, 0.5]]) rings.push((await call('create_vector', { kind: 'ellipse', width: w, height: w, position: [3, y, 1], rotation: [-Math.PI / 2, 0, 0] }))?.uuid);
	h.check(!!profile && !!curve && rings.every(Boolean), 'the sources: a circle, a curve and three rings');

	// ---- 1. a sweep --------------------------------------------------------------------------------------
	console.log('\n=== 1. a sweep of the circle along the curve ===');
	const depth0 = await undoDepth(A);
	const sweep = await call('create_loft', { mode: 'sweep', profile, path: curve, name: 'Pipe' });
	const pipe = sweep?.uuid;
	h.check(sweep?.ok && sweep.triangles > 0 && typeof sweep.checks?.words === 'string', `made, with a result in words (${short({ ...sweep, checks: sweep?.checks?.words })})`);
	h.check((await undoDepth(A)) === depth0 + 1, `one undo step (${depth0} -> ${await undoDepth(A)}: ${(await undoKinds(A, 3)).join(' | ')})`);
	h.check((await gtypeOn(A, pipe)) === 'Loft', 'A: it is a loft (its record is its geometry)');
	await sameEverywhere(pipe, '1');
	h.check((await gtypeOn(B, pipe)) === 'Loft', '1. B: a loft too (it can edit it)');
	if (O) h.check(h.pageErrors(O).length === oErrors0, `1. no error on the ${OLD} peer`);

	// ---- 2. a parameter edit -----------------------------------------------------------------------------
	console.log('\n=== 2. a parameter edit, then undo ===');
	const before = await meshOn(A, pipe);
	const edited = await call('set_geometry', { updates: [{ uuid: pipe, params: { scaleEnd: 0.5, twist: 90 } }] });
	const row = edited?.updated?.[0];
	h.check(row?.ok && row.params?.scaleEnd === 0.5 && row.params?.twist === 90 && typeof row.checks?.words === 'string', `taper and twist (${short({ ...row, checks: row?.checks?.words })})`);
	const after = await meshOn(A, pipe);
	h.check(after !== before, 'A: the mesh was rebuilt from the record');
	await sameEverywhere(pipe, '2');
	await call('history', { action: 'undo' });
	h.check((await meshOn(A, pipe)) === before, '2. one undo step takes it back on A');
	await sameEverywhere(pipe, '2 (undone)');
	await call('set_geometry', { updates: [{ uuid: pipe, params: { scaleEnd: 0.5 } }] });
	await sameEverywhere(pipe, '2 (tapered again)');

	// ---- 3. a vase from three rings, picked out of order -------------------------------------------------
	console.log('\n=== 3. a vase from three rings ===');
	const vaseMade = await call('create_loft', { mode: 'loft', sections: rings, name: 'Vase' });
	const vase = vaseMade?.uuid;
	h.check(vaseMade?.ok && vaseMade.rings > 3, `made (${short({ ...vaseMade, checks: vaseMade?.checks?.words })})`);
	const rec = await recordOn(A, vase);
	const ys = (rec?.params?.sections ?? []).map((s) => Math.round(s.o[1] * 100) / 100);
	h.check(ys.length === 3 && ys[0] < ys[1] && ys[1] < ys[2], `the sections in order from the foot up, whatever order they were given in (${ys.join(', ')})`);
	h.check(rec?.params?.caps === true && rec.params.profileClosed === true, 'closed rings, capped');
	await sameEverywhere(vase, '3');

	// ---- 4. a heavy sweep (its triangles stay home) ------------------------------------------------------
	console.log('\n=== 4. a heavy sweep ===');
	const heavyMade = await call('create_loft', { mode: 'sweep', profile: { shape: 'circle', radius: 0.04, sides: 64 }, path: { points: [[-3, 0.5, 3], [-1, 1.5, 3], [1, 0.5, 3], [3, 1.5, 3]], smooth: true }, segments: 200, name: 'Rail' });
	const rail = heavyMade?.uuid;
	h.check(heavyMade?.ok && heavyMade.triangles > 5000, `made, ${heavyMade?.triangles} triangles: past the size an object message carries its triangles at`);
	const railMesh = await sameEverywhere(rail, '4 (B rebuilt it from the record)');
	// its undo step holds the record, not the mesh (a mesh this size passes the 5 MB snapshot limit)
	const d4 = await undoDepth(A);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => meshOn(B, rail), (m) => m === null, '4. undo: gone on B', 15000);
	if (O) await h.eventually(() => meshOn(O, rail), (m) => m === null, `4. ... and on the ${OLD} peer`, 15000);
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	h.check((await meshOn(A, rail)) === railMesh && (await undoDepth(A)) === d4, '4. redo: rebuilt from the record on A, the same mesh');
	await sameEverywhere(rail, '4 (redone)');

	// LANE EVIDENCE (sweep-2, claude:9): the pre-loft refusal (5) and an older peer's mesh edit (6) need a peer older
	// than lofts (v1.84.0). They run only with EVIDENCE_PREFEATURE=1 and OLD_APP_URL = v1.84.0 (battery.json desk.evidence,
	// by hand at a minor int); the gate (compat = the previous release) runs the version below.
	if (process.env.EVIDENCE_PREFEATURE === '1' && O) {
		// ---- 5. over what one mesh can carry to an older peer ------------------------------------------------
		console.log('\n=== 5. too big for an older peer ===');
		const n0 = await objectCount(A);
		const d5 = await undoDepth(A);
		const tooBig = await raw('create_loft', { mode: 'sweep', profile: { shape: 'circle', radius: 0.05, sides: 128 }, path: { points: [[0, 1, 4], [6, 1, 4]], smooth: false }, segments: 1024, name: 'Huge' });
		if (O) {
			h.check(/older version of the app/.test(tooBig?.error?.message ?? '') && /166,666/.test(tooBig?.error?.message ?? ''), `refused with the reason (${short(tooBig)})`);
			h.check((await objectCount(A)) === n0 && (await undoDepth(A)) === d5, '5. nothing was made: no object, no undo step');
		} else {
			const made = tooBig?.result ?? tooBig;
			h.check(made?.ok && made.triangles <= 200000, `without an older peer it is made, at most 200,000 triangles (${made?.triangles})`);
			await sameEverywhere(made?.uuid, '5');
			await call('history', { action: 'undo' });
		}

		// ---- 6. the older peer edits a sweep's mesh ----------------------------------------------------------
		console.log('\n=== 6. an older peer edits the mesh ===');
		{
			const moved = await O.page.evaluate((uuid) => {
				const T = window.__tp.test.v1;
				let g;
				T.objectsGroup.subscribe((x) => (g = x))();
				const o = g.getObjectByProperty('uuid', uuid);
				const before = Array.from(o.geometry.attributes.position.array);
				const after = before.map((v, i) => (i % 3 === 1 ? v + 0.1 : v));
				return T.faceEdit.commitMeshGeoSnapshot(uuid, before, after);
			}, pipe);
			h.check(moved, `the ${OLD} peer lifts the pipe's mesh 10 cm (its own mesh edit)`);
			const lifted = await meshOn(O, pipe);
			await h.eventually(() => meshOn(A, pipe), (m) => m === lifted, '6. A has the edited mesh', 15000);
			await h.eventually(() => gtypeOn(A, pipe), (g) => g === null, '6. A: the loft settings are gone on purpose (a plain mesh now)', 10000);
			await h.eventually(() => gtypeOn(B, pipe), (g) => g === null, '6. ... and on B', 10000);
			h.check((await meshOn(B, pipe)) === lifted, '6. B has the edited mesh');
			h.check(/in an older version of the app: it is a plain mesh now/.test(await toasts(A)), '6. a toast on A says why');
			const refusedEdit = await call('set_geometry', { updates: [{ uuid: pipe, params: { twist: 30 } }] });
			h.check(!!refusedEdit?.error || refusedEdit?.updated?.[0]?.ok !== true, `6. it no longer takes loft params (${short(refusedEdit)})`);
			h.check((await meshOn(A, pipe)) === lifted, '6. ... and nothing was rebuilt over the edit');
		}

	} else {
		h.evidenceOnly('rows 1-4 + 5 vs a pre-loft peer (v1.84.0, EVIDENCE_PREFEATURE=1)');
		// ---- 5. over what one mesh carried to a pre-loft peer -------------------------------------------------
		console.log('\n=== 5. a heavy sweep is made ===');
		const tooBig = await raw('create_loft', { mode: 'sweep', profile: { shape: 'circle', radius: 0.05, sides: 128 }, path: { points: [[0, 1, 4], [6, 1, 4]], smooth: false }, segments: 1024, name: 'Huge' });
		// The refusal ("too big for an older version of the app") needs a peer older than lofts (v1.84.0); the compat
		// tier's peer is the previous release, which has lofts and rebuilds from the record, so the refusal and the old
		// section 6 (an older peer's mesh edit turns a sweep into a plain mesh) are deleted: they only hold against a
		// pre-feature peer, which the gate no longer runs (sweep-2, claude:9's SECTION rule). With or without the peer: made.
		const made = tooBig?.result ?? tooBig;
		h.check(made?.ok && made.triangles <= 200000, `5. it is made, at most 200,000 triangles (${made?.triangles})`);
		await sameEverywhere(made?.uuid, '5');
		await call('history', { action: 'undo' });

	}

	// ---- 7. the words ------------------------------------------------------------------------------------
	console.log('\n=== 7. a result in words ===');
	const scene = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Table', position: [6, 0.375, -3], params: [1.2, 0.75, 0.8] },
			{ kind: 'primitive', primitive: 'Box', name: 'Lamp', position: [6.2, 1.1, -3], params: [0.2, 0.3, 0.2] },
			{ kind: 'primitive', primitive: 'Box', name: 'Coin', position: [6, 0.5, -3], params: [0.05, 0.02, 0.05] }
		]
	});
	const [table, lamp, coin] = (scene?.created ?? []).map((c) => c.uuid);
	h.check(!!table && !!lamp && !!coin, `a table, a lamp over it and a coin inside its top (${short(scene)})`);
	const words = await call('check_shapes', { uuids: [table, lamp, coin] }, 'read');
	h.check((words?.floating ?? []).some((f) => f.name === 'Lamp') && !(words?.floating ?? []).some((f) => f.name === 'Table' || f.name === 'Coin'), `the floating part is named, and only it (${short(words?.floating)})`);
	h.check((words?.inside ?? []).some((f) => f.name === 'Coin' && /Table/.test(f.in)), `the buried part is named, and where (${short(words?.inside)})`);
	h.check(/"Lamp" floats/.test(words?.words ?? '') && /"Coin" is inside "Table"/.test(words?.words ?? ''), `in words (${short(words?.words)})`);
	h.check(/data/.test(words?.note ?? ''), 'the names are said to be data');
	h.check(!/\[\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*\]\s*,\s*\[/.test(JSON.stringify(words)), 'names and counts, never a list of coordinates');
	const tableMesh = await meshOn(A, table);
	const tableRecord = JSON.stringify(await recordOn(A, table));

	// ---- 9. the editor: the Shape menu's two rows ------------------------------------------------------------
	console.log('\n=== 9. the Shape menu ===');
	/** run a Shape row of the real object menu for a selection; the new object's uuid (the selection after) */
	const shapeRow = (uuids, label) =>
		A.page.evaluate(
			async ({ uuids, label }) => {
				const T = window.__tp.test.v1;
				T.objectActions.applySelectionSet(uuids);
				const items = T.objectMenu.buildObjectMenuItems(uuids[0], { selection: uuids });
				const shape = items.find((i) => i?.label === 'Shape');
				const row = shape?.children?.find((c) => c?.label?.startsWith(label));
				if (!row) return { missing: (shape?.children ?? []).map((c) => c?.label) };
				const picked = () => {
					let s;
					T.selectedObjects.subscribe((v) => (s = v))();
					return (s ?? []).map((x) => x?.uuid ?? x);
				};
				await row.action();
				const now = picked();
				return { icon: row.icon, disabled: !!row.disabled, uuid: now.length === 1 && !uuids.includes(now[0]) ? now[0] : null };
			},
			{ uuids, label }
		);
	const menuSweep = await shapeRow([profile, curve], 'Sweep along path');
	h.check(menuSweep?.icon === 'spline' && !menuSweep.disabled && !!menuSweep.uuid, `Shape > Sweep along path (a Lucide icon) made a sweep and selected it (${short(menuSweep)})`);
	h.check((await gtypeOn(A, menuSweep?.uuid)) === 'Loft', '9. it is a loft (its Inspector rows rebuild it)');
	await h.eventually(() => meshOn(B, menuSweep?.uuid), (m) => !!m, '9. B has it', 15000);
	const menuLoft = await shapeRow(rings, 'Loft through sections (3)');
	h.check(menuLoft?.icon === 'layers' && !!menuLoft.uuid, `Shape > Loft through sections (3) made a loft (${short(menuLoft)})`);
	await sameEverywhere(menuLoft?.uuid, '9');
	const scrub = await A.page.evaluate((uuid) => {
		const T = window.__tp.test.v1;
		return T.geometryEdit.applyGeometry(uuid, { segments: 3 });
	}, menuLoft?.uuid);
	h.check(scrub, '9. an Inspector row edit (applyGeometry, the rows\' own setter) rebuilds it');
	await sameEverywhere(menuLoft?.uuid, '9 (row edit)');

	// ---- 8. save, reload, edit a parameter ---------------------------------------------------------------
	console.log('\n=== 8. save, reload, edit ===');
	const vaseMesh = await meshOn(A, vase);
	await A.page.evaluate(async () => {
		await window.__tp.test.v1.autosave.saveNow();
	});
	await A.page.waitForTimeout(600);
	if (O) await O.page.context().close();
	await B.page.context().close();
	await h.freshReload(A);
	const answered = await h.answerRestore(A, 'restore', 20000);
	h.check(answered, 'A was offered its autosave and restored it');
	await h.eventually(() => meshOn(A, vase), (m) => m === vaseMesh, '8. after the reload the vase is the same mesh', 30000);
	h.check((await gtypeOn(A, vase)) === 'Loft', '8. ... and still a loft');
	h.check((await meshOn(A, table)) === tableMesh && JSON.stringify(await recordOn(A, table)) === tableRecord, '8. a plain box (a save with no loft field) loads unchanged');
	await pause(A);
	// the connector link does not survive a reload: the same tool, in A's own tab
	const rebuilt = await A.page.evaluate((uuid) => window.__tp.test.v1.aiTools.executeAiTool('set_geometry', { updates: [{ uuid, params: { segments: 2, smooth: false } }] }), vase);
	h.check(rebuilt?.updated?.[0]?.ok, `8. a parameter edit after the reload (${short(rebuilt?.updated?.[0]?.params)})`);
	h.check((await meshOn(A, vase)) !== vaseMesh, '8. the vase was rebuilt from its saved record');

	await h.finish(browser);
});
