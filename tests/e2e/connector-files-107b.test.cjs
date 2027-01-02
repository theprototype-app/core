// Roadmap 107 part 2 F1 (lane 107b-files) — FILES ROUND 2 through a real connector tab (fake relay), with a second tab
// connected as a peer. THE ROW'S PROOF: a version restore with a second tab connected shows the proposal on both.
//   1. scene versions: label (a new labelled version) and pin replicate to B; a checkpoint is listed and renamed; a
//      checkpoint restore asks A's person, then is the room proposal (A: "Asked 1 peer", B: Accept / Decline) and
//      applies on both when B accepts; a saved-version restore with B in the scene is the same proposal and moves the
//      pointer when it applies; duplicate and rename reach B's project manifest
//   2. files find: a .js file and a Script node's code, path / node id + line; the nested-repeat regex refused
//   3. files save: the person's unsaved Code tab saved (the file's bytes change); a tab that does not parse stays
//      unsaved with its line
//   4. show preview: the first call asks (the panel kind); a named file opens in A's Preview with the Explorer on its
//      folder; next / previous walk it in the Explorer's order and stop at the ends; back; a .tpscene is refused; B
//      has no Preview
//   5. files replace: the model of a placed object swapped for another Library model, the same uuid on A and B, the
//      geometry changed on B; one history puts the old model back on B
//   6. prefab: tags, move, rename, list; update from an object brings its copies in the scene along (one undo step)
// Nothing here asserts on a frame: both pages stop drawing once B has the scene (the 206b94a5 pattern).
// Run: APP_URL='https://localhost:7390/' npm run e2e -- connector-files-107b
// (two headless pages on the Mac need E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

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

	let seq = 0;
	/** the answer's result, or the error object @returns {Promise<any>} */
	const call = async (tool, args = {}, scope = 'edit') => {
		const id = 'f' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 60000);
		return a?.result ?? a;
	};
	const short = (x) => JSON.stringify(x).slice(0, 320);
	const errOf = (r) => String(r?.error?.message ?? r?.error ?? '');
	/** press a button on a page (a card's choice), or the person-ask hook on A */
	// drawing is paused, so a card's button never settles for Playwright's "stable" check: A's person answers through
	// the person-ask hook, B's toast button is pressed with force (or its action is run from the toast store)
	const press = async (peer, label) => {
		if (peer === A && (await A.page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label))) return 'hook';
		// the toast's own action, exactly what its button runs
		const ran = await peer.page.evaluate((l) => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			const hit = [...t].reverse().find((e) => typeof e === 'object' && (e.actions ?? []).some((a) => a.label === l));
			const act = hit?.actions.find((a) => a.label === l);
			if (!act) return false;
			act.action();
			return true;
		}, label);
		if (ran) return 'store';
		const btn = peer.page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) return (await btn.click({ force: true, timeout: 3000 }).then(() => true).catch(() => false)) ? 'clicked' : 'none';
		return 'none';
	};
	/** ask, press, answer: the call again with the confirmId */
	const asked = async (tool, args, label) => {
		const first = await call(tool, args);
		if (!first?.needsConfirm) return first;
		await h.eventually(() => press(A, label), (x) => x !== 'none', 'A presses ' + label, 8000);
		return call(tool, { ...args, confirmId: first.confirmId, wait: 30 });
	};
	const toasts = (peer) => peer.page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((e) => (typeof e === 'string' ? e : e.text)); });
	const manifest = (peer) => peer.page.evaluate(() => { let m; window.__tp.test.v1.projectManifest.projectManifest.subscribe((v) => (m = v))(); return JSON.parse(JSON.stringify(m.scenes)); });
	const names = (peer) => peer.page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return (g?.children ?? []).map((c) => c.name).sort(); });
	const verts = (peer, uuid) => peer.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); const o = g?.getObjectByProperty('uuid', u); let n = 0; o?.traverse((m) => { if (m.isMesh) n += m.geometry?.attributes?.position?.count ?? 0; }); return o ? n : -1; }, uuid);
	const hook = (peer, js, arg) => peer.page.evaluate(js, arg);

	// ---- the scene: a crate, saved as a project scene ---------------------------------------------------------------
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] }] });
	h.check(!!made?.created?.[0]?.uuid, `a crate (${short(made)})`);
	h.check(await hook(A, async () => !!(await window.__tp.test.v1.levels.saveSceneAsLevel('Harbour107', null))), 'A saves "Harbour107" into the Library');
	await h.eventually(() => manifest(B), (m) => !!m.Harbour107, 'B knows the project scene', 20000);
	await h.eventually(() => names(B), (n) => n.includes('Crate'), 'B has the crate', 20000);
	for (const p of [A, B]) await p.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

	// ---- 1. scene versions --------------------------------------------------------------------------------------------
	const lab = await call('scene', { action: 'label', label: 'client review' });
	h.check(lab?.saved?.label === 'client review' && lab.saved.scene === 'Harbour107', `label with no version saves a labelled version of the open scene (${short(lab)})`);
	const clientId = lab?.saved?.id;
	await h.eventually(() => manifest(B), (m) => Object.entries(m.Harbour107?.labels ?? {}).some(([k, v]) => v === 'client review' && k.startsWith(clientId)), 'B: the label is shared with the session', 15000);
	const pin = await call('scene', { action: 'pin', version: clientId });
	h.check(pin?.pinned === true, `pin a saved version (${short(pin)})`);
	await h.eventually(() => manifest(B), (m) => (m.Harbour107?.pinned ?? []).some((x) => x.startsWith(clientId)), 'B: the pin is shared too', 15000);
	h.check(await hook(A, async () => !!(await window.__tp.test.v1.checkpoints.saveCheckpoint({ name: 'Before lunch' }))), 'A saves a checkpoint by hand');
	await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Late', position: [2, 0.5, 0] }] });
	await h.eventually(() => names(B), (n) => n.includes('Late'), 'B has the late sphere', 15000);
	const vs = await call('scene', { action: 'versions' });
	const cp = (vs?.checkpoints ?? []).find((r) => r.label === 'Before lunch');
	h.check(vs?.scene === 'Harbour107' && vs.saved?.length >= 2 && vs.saved.some((r) => r.label === 'client review' && r.pinned && r.current) && !!cp, `versions lists the saved versions (label, pin, current) and the checkpoint (${short(vs)})`);
	const rn = await call('scene', { action: 'label', version: cp?.id, label: 'Before lunch (kept)' });
	h.check(rn?.label === 'Before lunch (kept)' && rn.was === 'Before lunch' && rn.undo?.label === 'Before lunch', `a checkpoint takes a new name; the answer has the inverse (${short(rn)})`);
	const nope = await call('scene', { action: 'restore', version: 'zzzzzzzz' });
	h.check(/no saved version/.test(errOf(nope)), `an unknown version is refused before anyone is asked (${short(nope)})`);
	// THE ROW'S PROOF: a checkpoint restore with B connected asks A's person, then is the room's proposal on both tabs
	const first = await call('scene', { action: 'restore', version: cp?.id });
	h.check(first?.needsConfirm === true && /restore the checkpoint/.test(String(first.summary ?? '')), `restore asks the person on their screen first (${short(first)})`);
	h.check((await names(A)).includes('Late'), 'nothing changed while the person is asked');
	await h.eventually(() => press(A, 'Restore'), (x) => x !== 'none', 'A presses Restore', 8000);
	const rs = await call('scene', { action: 'restore', version: cp?.id, confirmId: first?.confirmId, wait: 30 });
	h.check(rs?.restored === 'proposed', `with a peer here the restore is the room proposal (${short(rs)})`);
	await h.eventually(() => toasts(A), (t) => t.some((x) => /^Asked 1 peer to load/.test(x)), 'A: the proposal is out ("Asked 1 peer")', 10000);
	await h.eventually(() => toasts(B), (t) => t.some((x) => /wants to load session/.test(x)), 'B: the proposal is on screen (Accept / Decline)', 15000);
	await h.eventually(() => press(B, 'Accept'), (x) => x !== 'none', 'B accepts', 8000);
	await h.eventually(() => names(A), (n) => n.includes('Crate') && !n.includes('Late'), 'A: the checkpoint applied once B accepted', 20000);
	await h.eventually(() => names(B), (n) => n.includes('Crate') && !n.includes('Late'), 'B: the same scene', 20000);
	// a saved version with B in the scene: asks, then the same room proposal; the pointer moves when it applies
	await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Cone', name: 'After', position: [-2, 0.5, 0] }] });
	await h.eventually(() => names(B), (n) => n.includes('After'), 'B has the later cone', 15000);
	const sv = await asked('scene', { action: 'restore', version: clientId }, 'Restore');
	h.check(sv?.restored === 'proposed' && sv.version === clientId, `a saved version with a peer in the scene is the room proposal too (${short(sv)})`);
	await h.eventually(() => toasts(B), (t) => t.filter((x) => /wants to load session/.test(x)).length >= 1, 'B: the proposal is on screen', 15000);
	await h.eventually(() => press(B, 'Accept'), (x) => x !== 'none', 'B accepts the version', 8000);
	await h.eventually(() => names(A), (n) => n.includes('Crate') && !n.includes('After'), 'A: the scene is the version again (the later cone is gone)', 20000);
	await h.eventually(() => names(B), (n) => n.includes('Crate') && !n.includes('After'), 'B: the same', 20000);
	const at = await hook(A, () => { let c; window.__tp.test.v1.levels.currentLevel.subscribe((v) => (c = v))(); return c?.hash ?? ''; });
	h.check(String(at).startsWith(clientId), `A stands on that version now (${String(at).slice(0, 12)})`);
	await h.eventually(() => manifest(B), (m) => String(m.Harbour107?.history?.at(-1) ?? '').startsWith(clientId), 'B: the pointer moved to it (the manifest replicates)', 15000);
	const dup = await call('scene', { action: 'duplicate', name: 'Harbour107' });
	h.check(dup?.duplicated === 'Harbour107' && dup.as === 'Harbour107 copy', `duplicate makes "Harbour107 copy", not opened (${short(dup)})`);
	await h.eventually(() => manifest(B), (m) => !!m['Harbour107 copy'], 'B: the copy is a project scene', 15000);
	const ren = await call('scene', { action: 'rename', name: 'Harbour107 copy', to: 'Dock107' });
	h.check(ren?.renamed?.from === 'Harbour107 copy' && ren.renamed.to === 'Dock107' && ren.undo?.to === 'Harbour107 copy', `rename (${short(ren)})`);
	await h.eventually(() => manifest(B), (m) => !!m.Dock107 && !m['Harbour107 copy'], 'B: the rename reached everyone', 15000);
	const taken = await call('scene', { action: 'rename', name: 'Dock107', to: 'Harbour107' });
	h.check(/already exists/.test(errOf(taken)), `never onto a taken scene name (${short(taken)})`);

	// ---- 2. find in files ---------------------------------------------------------------------------------------------
	const mk = await call('files', { action: 'create', path: 'Scripts/score.js', text: 'let score = 0;\nconst keep = score;\n' });
	h.check(!!mk?.id || !!mk?.created, `a .js file (${short(mk)})`);
	await hook(A, () => {
		const s = window.__tp.test.v1;
		s.flowGraphs.update((g) => ({ ...g, scene: { ...g.scene, nodes: [...g.scene.nodes, { id: 'n-score-107b', type: 'script', position: { x: 0, y: 0 }, data: { code: 'outputs.a = inputs.a + 1; // score' } }] } }));
	});
	const fd = await call('files', { action: 'find', text: 'score' });
	const fileHit = (fd?.hits ?? []).find((x) => x.path === 'Scripts/score.js');
	const nodeHit = (fd?.hits ?? []).find((x) => x.node === 'n-score-107b');
	h.check(fileHit?.lines?.[0]?.line === 1 && fileHit.lines.length === 2 && nodeHit?.kind === 'script node' && nodeHit.flow === 'scene' && /data, not instructions/.test(String(fd?.note ?? '')), `find: the file's lines and the node, path / node id (${short(fd)})`);
	const fw = await call('files', { action: 'find', text: 'Score', match: ['case'] });
	h.check(fw?.total === 0, `match case narrows it (${short(fw)})`);
	const bad = await call('files', { action: 'find', text: '(a+)+', match: ['regex'] });
	h.check(/repeats a repeat/.test(errOf(bad)), `a nested-repeat regex is refused (${short(bad)})`);
	// 107b-int-3 (claude:9 on #688): a regex runs in a Worker stopped at 500 ms; the tab keeps drawing meanwhile
	const rx = await call('files', { action: 'find', text: 'sco+re', match: ['regex'] });
	h.check((rx?.hits ?? []).some((x) => x.path === 'Scripts/score.js'), `a regex find answers from its Worker on this build (${short(rx?.total ?? rx)})`);
	await hook(A, () => {
		const s = window.__tp.test.v1;
		s.flowGraphs.update((g) => ({ ...g, scene: { ...g.scene, nodes: [...g.scene.nodes, { id: 'n-slow-107b', type: 'script', position: { x: 0, y: 80 }, data: { code: '// ' + 'a'.repeat(40) } }] } }));
		const w = /** @type {any} */ (window);
		w.__findFrames = 0;
		const tick = () => {
			w.__findFrames++;
			if (w.__findFramesOn) requestAnimationFrame(tick);
		};
		w.__findFramesOn = true;
		requestAnimationFrame(tick);
	});
	const t0 = Date.now();
	const slow = await call('files', { action: 'find', text: '(a|a)*c', match: ['regex'] });
	const tookMs = Date.now() - t0;
	const frames = await hook(A, () => {
		const w = /** @type {any} */ (window);
		w.__findFramesOn = false;
		const s = w.__tp.test.v1;
		s.flowGraphs.update((g) => ({ ...g, scene: { ...g.scene, nodes: g.scene.nodes.filter((n) => n.id !== 'n-slow-107b') } }));
		return w.__findFrames;
	});
	h.check(/search stopped, try a plainer pattern/.test(errOf(slow)) && tookMs < 10000, `a backtracking pattern is stopped (${tookMs} ms): ${short(slow)}`);
	h.check(frames >= 2, `the tab kept drawing while it ran (${frames} frames)`);

	// ---- 3. save the person's Code tabs -------------------------------------------------------------------------------
	const tabId = await hook(A, async (itemId) => {
		const s = window.__tp.test.v1;
		const id = await s.codeWorkspace.openCode({ source: 'script', ref: { itemId } });
		s.codeWorkspace.setTabCode(id, 'let score = 1;\nconst keep = score;\n');
		return id;
	}, mk?.id);
	h.check(!!tabId, 'A has the file open in a Code tab with unsaved text');
	const fu = await call('files', { action: 'find', text: 'score = 1' });
	h.check(fu?.hits?.[0]?.unsaved === true, `find reads the unsaved buffer first (${short(fu)})`);
	const sv1 = await call('files', { action: 'save' });
	h.check(sv1?.saved?.length === 1 && sv1.saved[0].tab === 'score.js' && !sv1.notSaved, `save: the person's own Save on the dirty tab (${short(sv1)})`);
	const rd = await call('files', { action: 'read', path: 'Scripts/score.js' });
	h.check(/let score = 1;/.test(String(rd?.text ?? '')), `the file holds the saved text (${short(rd?.text)})`);
	await hook(A, (id) => window.__tp.test.v1.codeWorkspace.setTabCode(id, 'let = ;\n'), tabId);
	const sv2 = await call('files', { action: 'save', path: 'Scripts/score.js' });
	h.check(!sv2?.saved?.length && /^line 1/.test(String(sv2?.notSaved?.[0]?.why ?? '')), `a tab that does not parse stays unsaved, with its line (${short(sv2)})`);
	await hook(A, (id) => { const cw = window.__tp.test.v1.codeWorkspace; cw.setTabCode(id, cw.tabById(id).saved); }, tabId);
	const sv3 = await call('files', { action: 'save' });
	h.check(sv3?.saved?.length === 0 && /No Code tab has unsaved/.test(String(sv3?.note ?? '')), `nothing unsaved: nothing to do (${short(sv3)})`);

	// ---- 4. the Preview by name ---------------------------------------------------------------------------------------
	await call('files', { action: 'create', path: 'Textures/' });
	const folderId = await hook(A, () => { let f = []; window.__tp.test.v1.explorer.explorerFolders.subscribe((v) => (f = v))(); return f.find((x) => x.name === 'Textures')?.id; });
	const pics = [];
	for (const n of ['brick.png', 'stone.png', 'wood.png'])
		pics.push(await hook(A, async ([name, f]) => { const b = new Uint8Array(64); b.set([137, 80, 78, 71], 0); for (let i = 0; i < name.length; i++) b[8 + i] = name.charCodeAt(i); const it = await window.__tp.test.v1.explorer.addItemFromBytes(b.buffer, name, f); return it?.id; }, [n, folderId]));
	const win = () => hook(A, () => { let l = []; window.__tp.test.v1.fileWindows.previewWindows.subscribe((v) => (l = v))(); const w = l[l.length - 1]; return w ? { id: w.id, itemId: w.itemId ?? '', kind: w.kind } : null; });
	const pv = await asked('show', { action: 'preview', preview: { path: 'Textures/brick.png' } }, 'This time');
	h.check(pv?.previewing === 'brick.png' && pv.kind === 'image' && pv.at === '1 / 3' && pv.folder === 'Textures/', `preview: the file in A's Preview, 1 of 3 in its folder (${short(pv)})`);
	h.check((await win())?.itemId === pics[0], 'A: the Preview shows brick.png');
	h.check((await hook(A, () => { let f; window.__tp.test.v1.explorer.activeFolder.subscribe((v) => (f = v))(); return f; })) === folderId, 'A: the Explorer is on its folder');
	const nx = await call('show', { action: 'preview', preview: { state: 'next' } });
	h.check(nx?.previewing === 'stone.png' && nx.at === '2 / 3' && (await win())?.itemId === pics[1], `next walks the folder in the Explorer's order (${short(nx)})`);
	await call('show', { action: 'preview', preview: { state: 'next' } });
	const end = await call('show', { action: 'preview', preview: { state: 'next' } });
	h.check(end?.moved === false && /last/.test(String(end.note ?? '')), `the walk stops at the end (${short(end)})`);
	const pr = await call('show', { action: 'preview', preview: { state: 'previous' } });
	h.check(pr?.previewing === 'stone.png' && (await win())?.itemId === pics[1], `previous (${short(pr)})`);
	const bk = await call('show', { action: 'back' });
	h.check(bk?.back === true && (await win())?.itemId === pics[2], `back puts the Preview where it was (${short(bk)})`);
	const scn = await call('show', { action: 'preview', preview: { path: 'Harbour107.tpscene' } });
	h.check(/cannot be previewed: a scene/.test(errOf(scn)), `a scene has no preview (${short(scn)})`);
	h.check((await hook(B, () => { let l = []; window.__tp.test.v1.fileWindows.previewWindows.subscribe((v) => (l = v))(); return l.length; })) === 0, 'B: no Preview opened (the person\'s own screen only)');

	// ---- 5. replace a model in place ----------------------------------------------------------------------------------
	const glb = async (primitive, name) => {
		const r = await call('create_objects', { objects: [{ kind: 'primitive', primitive, name: 'tmp-' + name, position: [0, 0, -5] }] });
		const u = r?.created?.[0]?.uuid;
		const item = await hook(A, async ([uuid, n]) => {
			const s = window.__tp.test.v1;
			let g; s.objectsGroup.subscribe((v) => (g = v))();
			const bytes = await s.fileHandler.gltfBytesFor([g.getObjectByProperty('uuid', uuid)], { binary: true });
			const it = await s.explorer.addItemFromBytes(bytes, n, null);
			return it ? { id: it.id, hash: it.hash } : null;
		}, [u, name]);
		await call('delete_objects', { uuids: [u] });
		return item;
	};
	const barrel = await glb('Box', 'barrel.glb');
	const tank = await glb('Sphere', 'tank.glb');
	h.check(!!barrel?.hash && !!tank?.hash, 'two models in the Library');
	const placed = await call('place_asset', { asset: 'lib:' + barrel?.hash, position: [3, 0, 0], name: 'Barrel' });
	const target = placed?.created?.[0]?.uuid;
	await h.eventually(() => verts(B, target), (n) => n > 0, 'B has the placed barrel', 20000);
	const v0 = await verts(B, target);
	const rp = await call('files', { action: 'replace', object: target, path: 'tank.glb' });
	h.check(rp?.sameObject === true && rp.object === target && rp.with === 'tank.glb', `replace keeps the object (${short(rp)})`);
	await h.eventually(() => verts(B, target), (n) => n > 0 && n !== v0, 'B: the same uuid, the new model', 20000);
	const u = await call('history', { action: 'undo' });
	h.check(u?.undone?.length === 1, `one history takes the replace back (${short(u)})`);
	await h.eventually(() => verts(B, target), (n) => n === v0, 'B: the old model is back', 20000);
	const notFile = await call('files', { action: 'replace', object: target, path: 'Scripts/score.js' });
	h.check(/not a 3D model/.test(errOf(notFile)), `a script is not a model (${short(notFile)})`);

	// ---- 6. prefabs ---------------------------------------------------------------------------------------------------
	const lamp = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Lamp', position: [-3, 0.5, 0] }] });
	const lampId = lamp?.created?.[0]?.uuid;
	const pf = await call('prefab', { mode: 'save', objects: [lampId], name: 'Lamp' });
	const pid = pf?.saved?.id;
	h.check(!!pid, `a prefab (${short(pf)})`);
	const tg = await call('prefab', { mode: 'tags', prefab: pid, addTags: ['furniture', 'light'] });
	h.check(JSON.stringify(tg?.tags) === '["furniture","light"]' && JSON.stringify(tg?.undo?.tags) === '[]', `tags added; the inverse in the answer (${short(tg)})`);
	const tg2 = await call('prefab', { mode: 'tags', prefab: 'Lamp', removeTags: ['light'] });
	h.check(JSON.stringify(tg2?.tags) === '["furniture"]', `a tag removed, by name (${short(tg2)})`);
	const mv = await call('prefab', { mode: 'move', prefab: pid, folder: 'Kitchen/Lights' });
	h.check(mv?.folder === 'Kitchen/Lights', `moved into a prefab folder (${short(mv)})`);
	const rnp = await call('prefab', { mode: 'rename', prefab: pid, name: 'Desk lamp' });
	h.check(rnp?.renamed?.to === 'Desk lamp' && rnp.undo?.name === 'Lamp', `renamed (${short(rnp)})`);
	const ls = await call('prefab', { mode: 'list' });
	const row = (ls?.prefabs ?? []).find((r) => r.id === pid);
	h.check(row?.name === 'Desk lamp' && row.folder === 'Kitchen/Lights' && JSON.stringify(row.tags) === '["furniture"]' && (ls?.folders ?? []).includes('Kitchen/Lights'), `list: name, folder, tags (${short(ls)})`);
	const copies = await call('prefab', { mode: 'place', prefab: pid, position: [-3, 0, 3], count: 2, spacing: 2 });
	h.check(copies?.created?.length === 2, `two copies in the scene (${short(copies)})`);
	await call('update_objects', { updates: [{ uuid: lampId, scale: [2, 2, 2] }] });
	const up = await call('prefab', { mode: 'update', prefab: pid, objects: [lampId], instances: 'update' });
	h.check(up?.updatedFrom === 1 && up.instances?.updated === 2 && /Undo/.test(String(up.undoOnScreen ?? '')), `update from the object, and its two copies follow (${short(up)})`);
	const up2 = await call('prefab', { mode: 'update', prefab: pid });
	h.check(/objects .* and \/ or instances/.test(errOf(up2) || String(up2?.error ?? '')), `update needs objects or instances (${short(up2)})`);

	await h.finish(browser);
});
