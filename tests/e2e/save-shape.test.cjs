// PLAN-2.0 W2, FORM-09 + FORM-07b: one scene-field table, and autosave's side fields from the session builder.
//   1. a saved scene's keys are the table's, in the table's order, an unset optional field left out;
//   2. the crash-recovery snapshot holds the SAME value under the SAME key for every row the table marks
//      'same' (the same scene, captured by the builder and by autosave), and nothing the table does not list;
//   3. a reload + restore brings the side fields back, a sound trim included (it was not in a snapshot before);
//   4. a snapshot as an OLDER build wrote it (no stamp, null for "nothing", no walker flag) still restores,
//      through the same upgrade steps as its file would;
//   5. a payload that was applied is not changed by the app afterwards: two saves of one scene, the first
//      applied in between, are equal with no run-time tag in either (seen by node-file-minor3 on #1058).
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const p = A.page;

	// --- author: a box with an object graph, gravity, a HUD, a sound trim ---------------------------
	console.log('\n=== 1. a saved scene is written through the table ===');
	const made = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.autosave.autosaveEnabled.set(true);
		s.commandsHandler.sceneCommand('/create box');
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const box = g.children[g.children.length - 1];
		box.name = 'ShapeBox';
		s.flowGraphsCtl.createObjectGraph(box.uuid);
		s.nodesHandler.createFlowNode({ id: 'spin-shape', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', axis: 'y', speed: 2 } }, box.uuid);
		s.hudDocs.setHudDocFor('scene', { screens: [{ id: 'main', name: 'Main', elements: [{ id: 't', kind: 'text', label: 'SHAPE', anchor: 'top-left' }] }], active: 'main' });
		s.soundEdits.setSoundEdit('feedfacefeedface', { start: 0.25, end: 1.5 });
		await new Promise((r) => setTimeout(r, 400));
		return { uuid: box.uuid, trims: Object.keys(s.soundEdits.soundEditsSnapshot() ?? {}) };
	});
	h.check(!!made.uuid && made.trims.length === 1, `premise: a box with a flow, a HUD and one sound trim (${JSON.stringify(made.trims)})`);

	const shape = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		const F = s.sceneFields;
		const payload = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('shape', { thumbnail: false })));
		const keys = Object.keys(payload);
		const order = F.sceneFieldKeys().filter((k) => keys.includes(k));
		const rows = Object.fromEntries(F.SCENE_FIELDS.map((r) => [r.key, r]));
		return {
			keys,
			unknown: keys.filter((k) => !rows[k]),
			inOrder: JSON.stringify(keys) === JSON.stringify(order),
			always: F.SCENE_FIELDS.filter((r) => r.write === 'always' && !['chat', 'library'].includes(r.key) && !keys.includes(r.key)).map((r) => r.key),
			nullSet: keys.filter((k) => rows[k]?.write === 'set' && payload[k] === null),
			hasTrim: !!payload.soundEdits,
			empty: Object.keys(s.sessions.emptySessionPayload('e')).filter((k) => !rows[k])
		};
	});
	h.check(shape.unknown.length === 0, `every key of a saved scene has a row in the table (${shape.keys.length} keys; unknown ${JSON.stringify(shape.unknown)})`);
	h.check(shape.inOrder, 'the keys are in the table order');
	h.check(shape.always.length === 0, `every "always" field is there (${JSON.stringify(shape.always)})`);
	h.check(shape.nullSet.length === 0, `an optional field is never written as null (${JSON.stringify(shape.nullSet)})`);
	h.check(shape.hasTrim, 'the sound trim is in the saved scene');
	h.check(shape.empty.length === 0, 'an empty scene is written through the table too');

	// --- 2. the snapshot's side fields are the builder's ---------------------------------------------
	console.log('\n=== 2. the snapshot holds the same fields ===');
	const twin = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		const F = s.sceneFields;
		await s.autosave.saveNow();
		await new Promise((r) => setTimeout(r, 900));
		const snap = await s.idb.idbGet('latest');
		const payload = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('shape', { thumbnail: false })));
		const same = F.sceneFieldKeys('autosave');
		// changedAt: the last change the snapshot covers (autosave's change stamp, read by Restore previous session)
		const own = ['ts', 'changedAt', 'objects', 'scene', 'multiMaterial', 'groups', 'lights', 'camera', 'hidden'];
		const plain = (/** @type {any} */ v) => JSON.stringify(v === undefined ? '<absent>' : v);
		const differ = same.filter((k) => plain(snap[k]) !== plain(payload[k]));
		return {
			wrote: !!snap?.scene,
			differ: differ.map((k) => k + ': ' + plain(snap[k]).slice(0, 80) + ' / ' + plain(payload[k]).slice(0, 80)),
			extra: Object.keys(snap).filter((k) => !same.includes(k) && !own.includes(k)),
			carried: same.filter((k) => k in snap),
			stamp: [snap.format, snap.formatMinor, typeof snap.appVersion],
			minor: s.formatUpgrades.SESSION_FORMAT_MINOR,
			nullSet: Object.keys(snap).filter((k) => F.sceneField(k)?.write === 'set' && snap[k] === null),
			trim: snap.soundEdits?.feedfacefeedface ?? null,
			cameraOk: Array.isArray(snap.camera?.position)
		};
	});
	h.check(twin.wrote, 'premise: autosave wrote a snapshot');
	h.check(twin.differ.length === 0, `every shared field has the same value in the snapshot and in the saved scene (${twin.carried.length} carried; differ ${JSON.stringify(twin.differ)})`);
	h.check(twin.extra.length === 0, `the snapshot holds nothing outside the table and its own object fields (${JSON.stringify(twin.extra)})`);
	h.check(twin.stamp[0] === 1 && twin.stamp[1] === twin.minor && twin.stamp[2] === 'string', `the snapshot carries the scene stamp (${JSON.stringify(twin.stamp)})`);
	h.check(twin.nullSet.length === 0, `an optional field is left out of the snapshot, not written as null (${JSON.stringify(twin.nullSet)})`);
	h.check(!!twin.trim && twin.trim.start === 0.25, `the sound trim rides in the snapshot (${JSON.stringify(twin.trim)})`);
	h.check(twin.cameraOk, 'the snapshot keeps where the camera was');

	// a trim alone asks for a snapshot
	const dirty = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		// settle first: write once, so nothing is outstanding (building a payload above may have poked the scene)
		await s.autosave.saveNow();
		await new Promise((r) => setTimeout(r, 900));
		const before = s.autosave.isDirty();
		s.soundEdits.setSoundEdit('feedfacefeedface', { start: 0.5, end: 1.5 });
		await new Promise((r) => setTimeout(r, 200));
		const after = s.autosave.isDirty();
		await s.autosave.saveNow();
		return { before, after };
	});
	h.check(dirty.before === false && dirty.after === true, `a sound trim alone marks autosave dirty (${dirty.before} -> ${dirty.after})`);

	// --- 3. reload + restore ----------------------------------------------------------------------------
	console.log('\n=== 3. reload and restore ===');
	const offer = async () => {
		await h.freshReload(A);
		await h.eventually(
			() => p.evaluate(() => new Promise((r) => window.__tp.test.v1.autosave.restoreAvailable.subscribe((v) => r(!!v))())),
			(v) => v === true,
			'the restore offer appears after reload'
		);
		await p.evaluate(() => window.__tp.test.v1.autosave.restoreSnapshot());
		await p.waitForTimeout(1800);
	};
	const read = () =>
		p.evaluate(async () => {
			const s = window.__tp.test.v1;
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			const box = g.children.find((/** @type {any} */ c) => c.name === 'ShapeBox');
			let graphs;
			s.flowGraphs.subscribe((/** @type {any} */ v) => (graphs = v))();
			const physics = s.sessions.buildSessionPayload('r', { thumbnail: false }).physics ?? null;
			return {
				uuid: box?.uuid ?? null,
				nodes: box ? (graphs[box.uuid]?.nodes ?? []).map((/** @type {any} */ n) => n.id) : [],
				hud: s.hudDocs.hudDocOf('scene')?.screens?.[0]?.elements?.[0]?.label ?? null,
				trim: s.soundEdits.soundEditsSnapshot()?.feedfacefeedface ?? null,
				walker: physics?.play?.walker ?? null
			};
		});
	await offer();
	const back = await read();
	h.check(back.uuid === made.uuid, 'the box came back under its saved id');
	h.check(back.nodes.join() === 'spin-shape', `its flow came back (${JSON.stringify(back.nodes)})`);
	h.check(back.hud === 'SHAPE', `the HUD came back (${back.hud})`);
	h.check(!!back.trim && back.trim.start === 0.5 && back.trim.end === 1.5, `the sound trim came back (${JSON.stringify(back.trim)})`);

	// --- 4. a snapshot as an older build wrote it ----------------------------------------------------------
	console.log('\n=== 4. an older snapshot ===');
	const aged = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		await s.autosave.saveNow();
		await new Promise((r) => setTimeout(r, 900));
		const snap = await s.idb.idbGet('latest');
		// before 1.98: no stamp; before this change: null for "nothing", top-level nodes / edges, no soundEdits;
		// before the walker step: a play block that does not say
		delete snap.format;
		delete snap.formatMinor;
		delete snap.appVersion;
		delete snap.soundEdits;
		for (const key of ['environment', 'embed', 'transport', 'patch', 'sequences', 'chats', 'chatRefs', 'bake', 'nodeDefs', 'flowViews']) if (!(key in snap)) snap[key] = null;
		snap.physics = { play: { grounded: true } };
		await s.idb.idbPut('latest', snap);
		const stored = await s.idb.idbGet('latest');
		return { stamped: 'formatMinor' in stored, nulls: Object.keys(stored).filter((k) => stored[k] === null).length };
	});
	h.check(aged.stamped === false && aged.nulls >= 8, `premise: the stored snapshot has an older build's shape (no stamp, ${aged.nulls} null fields)`);
	await offer();
	const old = await read();
	h.check(old.uuid === made.uuid && old.nodes.join() === 'spin-shape' && old.hud === 'SHAPE', `the older snapshot restores: box, flow and HUD (${JSON.stringify(old)})`);
	h.check(old.trim === null, 'and it had no sound trim to bring back');
	h.check(old.walker === false, `its play block went through the walker step, as its file would (walker ${old.walker})`);

	// --- 5. an applied payload stays as it was -----------------------------------------------------------
	console.log('\n=== 5. an applied payload is not touched ===');
	const held = await p.evaluate(async () => {
		const s = window.__tp.test.v1;
		const nodesOf = (/** @type {any} */ d) => Object.values(d.graphs ?? {}).flatMap((/** @type {any} */ g) => g.nodes ?? []);
		const one = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('held', { thumbnail: false })));
		const before = JSON.stringify(one.graphs);
		await s.sessions.applySession(one, { backup: false });
		await new Promise((r) => setTimeout(r, 1500)); // the flow runtime walks the graphs (and tags its own nodes)
		// the apply may add to the scene graph once (the Main graph links of step U02), so the stable pair is
		// the save after it and the save after applying THAT
		const two = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('held', { thumbnail: false })));
		const twoBefore = JSON.stringify(two.graphs);
		await s.sessions.applySession(two, { backup: false });
		await new Promise((r) => setTimeout(r, 1500));
		const three = JSON.parse(JSON.stringify(s.sessions.buildSessionPayload('held', { thumbnail: false })));
		const tags = (/** @type {any} */ d) => nodesOf(d).filter((/** @type {any} */ n) => '__graph' in n).length;
		return {
			count: nodesOf(one).length,
			heldSame: JSON.stringify(one.graphs) === before && JSON.stringify(two.graphs) === twoBefore,
			tagInHeld: tags(one) + tags(two),
			tagInSaved: tags(three),
			equal: JSON.stringify(two.graphs) === JSON.stringify(three.graphs)
		};
	});
	h.check(held.count >= 1, `premise: the scene has graph nodes (${held.count})`);
	h.check(held.heldSame && held.tagInHeld === 0, `a payload that was applied is unchanged afterwards, with no run-time tag (${held.tagInHeld} tagged)`);
	h.check(held.tagInSaved === 0 && held.equal, 'a save, an apply and a second save give the same graphs');

	await h.finish(browser);
});
