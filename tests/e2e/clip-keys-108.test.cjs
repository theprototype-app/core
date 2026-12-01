// 108 clip-keys (owner 29 Nov: "a .tpanim must open and be editable as keys") — two tabs, B's drawing paused (bone
// poses are read from the scene graph; the mixers and the authored preview still pose every tick).
//   1. a TOOL-MADE clip (animate_parts pose through the connector fake) opens from the Explorer: a double-click on
//      its card with Ana selected lands in the Animation window with that clip chosen;
//   2. EDIT AS KEYS: the clip becomes an authored clip on Ana named after the file (node channels on her root), the
//      file kept, the key count said; one undo step takes it back on both tabs, redo brings it back;
//   3. MOVE ONE KEY (the window's own setter): her arm changes on A AND on B; one undo puts it back;
//   4. SAVE AS CLIP FILE writes a NEW .tpanim beside the source (the source unchanged) and adds it to her clips;
//   5. a clip for ANOTHER SKELETON is refused with the reason and nothing is written; a drop on empty space with
//      nothing selected says what to select, with Ana selected it lands on her;
//   6. AFTER A RELOAD the edited keys come back and play changed;
//   7. PHONE sizes (folded and unfolded, a separate page): opening a clip shows Edit as keys with no extra tap; a tap
//      on it works; no emoji on it.
//   8. 107b-int-3 (claude:9 on #698): with a peer on an older build (B dials without the `ck` flag, as 1.88 does; or
//      OLD_APP_URL = a built 1.88 as a third tab), Edit as keys says "People on older versions will not see this motion
//      until you save it as a clip file"; with only current peers (section 2) it does not.
// Counterfactual: on 4bb3b6d6 there is no #clip-edit-keys (a clip file cannot become keys), a double-click plays
// the clip without opening the Animation window, and a clip dropped on empty space only toasts.
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');

/** the world direction from bone a to bone b of the top-level model `model` */
const boneDir = (page, model, a, b) =>
	page.evaluate(
		({ model, a, b }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const THREE = window.__tp.test.v1.THREE;
					const root = g?.children.find((c) => c.name === model || c.uuid === model);
					const A = root?.getObjectByName(a);
					const B = root?.getObjectByName(b);
					if (!A || !B) return r(null);
					root.updateMatrixWorld(true);
					r(new THREE.Vector3().setFromMatrixPosition(B.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(A.matrixWorld)).normalize().toArray());
				})()
			),
		{ model, a, b }
	);
/** Ana's facts on a page: uuid, refs, the imported transport, her authored clips */
const facts = (page, model) =>
	page.evaluate((model) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const root = g?.children.find((c) => c.name === model || c.uuid === model);
		if (!root) return null;
		let st;
		s.animatedImports.animatedObjects.subscribe((m) => (st = m[root.uuid]))();
		const set = s.animationPreview.getAnimSet(root.uuid);
		const clips = set ? Object.entries(set.clips).map(([id, c]) => ({ id, name: c.name, tracks: c.tracks.length, node: c.tracks.filter((t) => t.channel[0] === '@').length, keys: c.tracks.reduce((n, t) => n + t.keys.length, 0), source: c.source ?? null })) : [];
		let pb;
		s.animationPreview.playback.subscribe((m) => (pb = m[root.uuid]))();
		return { uuid: root.uuid, refs: (root.userData.clipRefs ?? []).map((x) => ({ name: x.name, hash: x.hash })), clip: st?.clip ?? null, playing: !!st?.playing, clips, active: set?.active ?? null, authoredPlaying: !!pb?.playing };
	}, model);
const near = (a, b, tol = 0.03) => !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < tol;
const up = (d) => !!d && d[1] > 0.99;
const toasts = (page) => page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore?.subscribe((v) => (t = v))(); return (t ?? []).map((x) => (typeof x === 'string' ? x : String(x?.text ?? ''))); });

async function importRig(page, name, x) {
	const glb = await mixamoGlb(page, {});
	await page.evaluate(
		async ({ bytes, name, x }) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], name + '.glb'), name, undefined, [x, 0, 0]);
		},
		{ bytes: glb, name, x }
	);
}
const select = (page, uuid) => page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), uuid);
const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());
const redo = (page) => page.evaluate(() => window.__tp.test.v1.history.redo());

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 860 } } });
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-button').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 30000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 'k' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};

	await importRig(A.page, 'Ana', 0);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Ana'), (f) => !!f, `${who}: holds Ana`, 60000);
	// B is read only through the scene graph: stop its drawing (A keeps drawing — its pause overlay would take the clicks)
	await B.page.evaluate(() => window.__tp.test.v1.overloadGuard?.pauseRendering('e2e: a data-only page'));

	// ---- 1. a tool-made clip opens from the Explorer ------------------------------------------------------------
	const wave = await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { rightUpperArm: 'up' } });
	h.check(wave?.ok === true && wave.clip === 'Pose', `the connector makes a pose clip file (${JSON.stringify(wave).slice(0, 160)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: Ana's arm is up`, 60000);
	const ana = await facts(A.page, 'Ana');
	const poseRef = ana.refs.find((r) => r.name === 'Pose');
	const card = await A.page.evaluate((hash) => { let items = []; window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (items = v))(); const it = items.find((x) => x.hash === hash); return it ? { id: it.id, name: it.name } : null; }, poseRef?.hash);
	h.check(!!card && /\.tpanim$/.test(card.name), `the pose is a clip file in the Explorer (${card?.name})`);
	// stop the clip and close the window, so the double-click is what chooses and opens
	await A.page.evaluate((u) => { const s = window.__tp.test.v1; s.animatedImports.setAnimationState(u, { playing: false }); s.animationClose.set(true); }, ana.uuid);
	await select(A.page, ana.uuid);
	await A.page.locator('#explorer-slot').click();
	await A.page.waitForTimeout(900);
	await A.page.locator('[data-card-id="' + card.id + '"]').dblclick();
	await A.page.locator('#clip-edit-keys').waitFor({ state: 'visible', timeout: 15000 });
	const opened = await facts(A.page, 'Ana');
	h.check(opened.clip === 'Pose' && opened.playing, `a double-click opens the clip on Ana in the Animation window, chosen and playing (${opened.clip}, ${opened.playing})`);

	// ---- 2. Edit as keys ------------------------------------------------------------------------------------------
	const before = await facts(A.page, 'Ana');
	await A.page.locator('#clip-edit-keys').click();
	await h.eventually(() => facts(A.page, 'Ana'), (f) => f.clips.some((c) => c.node > 0), 'Edit as keys writes an authored clip of node channels', 15000);
	const k = await facts(A.page, 'Ana');
	const kc = k.clips.find((c) => c.node > 0);
	const fileBare = card.name.replace(/\.tpanim$/, '');
	h.check(kc.name === fileBare && kc.source?.hash === poseRef.hash && k.active === kc.id, `named after the file, remembering it, and the clip being edited (${kc.name}, ${kc.source?.name})`);
	h.check(k.refs.some((r) => r.hash === poseRef.hash) && !k.playing, 'the clip file stays on Ana; her imported clip stopped so the keys pose her');
	h.check(kc.keys > 0 && kc.keys <= 30 && kc.node === kc.tracks, `a few keys, all on her joints (${kc.keys} keys on ${kc.tracks} channels)`);
	const said = await A.page.locator('#clip-keys-said').innerText();
	h.check(/^Opened "Pose" as keys: \d+ keys? on \d+ joints? \(from \d+ samples, within 0\.5 degrees and 1 mm per axis/.test(said), `the window says how many keys came out (${said.slice(0, 160)})`);
	h.check(await A.page.locator('#keys-to-clip').isVisible(), 'the window offers Save as clip file');
	h.check(!(await A.page.locator('#clip-keys-older').isVisible().catch(() => false)), 'every peer here is current: no older-version line');
	await h.eventually(() => facts(B.page, 'Ana'), (f) => f?.clips.some((c) => c.name === kc.name && c.node === kc.node) && f.authoredPlaying, 'B holds the same keys, playing', 30000);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: the keys hold her arm up, as the clip did`, 30000);
	// one undo step per action
	await undo(A.page);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Ana'), (f) => !f.clips.some((c) => c.node > 0) && f.refs.length === before.refs.length, `${who}: one undo takes the keys away and nothing else`, 30000);
	await redo(A.page);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Ana'), (f) => f.clips.some((c) => c.id === kc.id && c.node === kc.node), `${who}: redo brings them back`, 30000);
	if (!(await facts(A.page, 'Ana')).authoredPlaying) await A.page.evaluate(({ u, id }) => window.__tp.test.v1.animationPreview.play(u, id, { from: 0 }), { u: ana.uuid, id: kc.id });

	// ---- 3. move one key ------------------------------------------------------------------------------------------
	const moved = await A.page.evaluate(({ u, id }) => {
		const ap = window.__tp.test.v1.animationPreview;
		const clip = ap.getAnimSet(u).clips[id];
		const arm = clip.tracks.filter((t) => t.channel.startsWith('@mixamorigRightArm/rot.'));
		const t = arm.reduce((a, b) => (Math.abs(b.keys[0].v) > Math.abs(a.keys[0].v) ? b : a));
		ap.updateKey(u, t.id, 0, { v: t.keys[0].v + 0.8 }, id);
		return { channel: t.channel, from: t.keys[0].v, keys: t.keys.length };
	}, { u: ana.uuid, id: kc.id });
	await h.eventually(() => boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => !!d && d[1] < 0.95, `A: moving one key of ${moved.channel} moves her arm`, 15000);
	const dirA = await boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm');
	await h.eventually(() => boneDir(B.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => near(d, dirA), `B: it plays changed in the second tab (${dirA?.map((v) => v.toFixed(2))})`, 30000);
	await undo(A.page);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: one undo puts that key back`, 30000);
	await redo(A.page);
	await h.eventually(() => boneDir(B.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => near(d, dirA), 'B: and redo moves it again', 30000);

	// ---- 4. Save as clip file ------------------------------------------------------------------------------------
	const itemsBefore = await A.page.evaluate(() => { let items = []; window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (items = v))(); return items.map((x) => ({ name: x.name, hash: x.hash })); });
	await A.page.locator('#keys-to-clip').click();
	await h.eventually(() => facts(A.page, 'Ana'), (f) => f.refs.length === k.refs.length + 1, 'Save as clip file adds the new file to her clips', 20000);
	const after = await facts(A.page, 'Ana');
	const newRef = after.refs.find((r) => !k.refs.some((o) => o.hash === r.hash));
	const itemsAfter = await A.page.evaluate(() => { let items = []; window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (items = v))(); return items.map((x) => ({ name: x.name, hash: x.hash })); });
	const made = itemsAfter.find((x) => x.hash === newRef?.hash);
	h.check(!!made && made.name === fileBare + ' (edited).tpanim' && newRef.hash !== poseRef.hash, `a NEW file "${made?.name}"`);
	h.check(itemsAfter.some((x) => x.hash === poseRef.hash && x.name === card.name) && itemsAfter.length === itemsBefore.length + 1, 'the source file is still there, unchanged');
	// the saved file plays the edited pose: play it as a clip (keys stopped) and read the arm
	await A.page.evaluate(({ u, n }) => { const s = window.__tp.test.v1; s.animationPreview.resetPreview(u); s.animatedImports.setAnimationState(u, { clip: n, playing: true }); }, { u: ana.uuid, n: newRef.name });
	await h.eventually(() => boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => near(d, dirA, 0.06), 'the saved clip file plays the moved key', 30000);
	await h.eventually(() => boneDir(B.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => near(d, dirA, 0.06), 'B: so does its copy of the file', 30000);

	// ---- 5. another skeleton, and drops ----------------------------------------------------------------------------
	const fan = await A.page.evaluate(async () => {
		const S = window.__tp.test.v1;
		const s45 = Math.SQRT1_2;
		const tp = {
			name: 'Spin', duration: 1, fps: 30, frames: 30, loop: true, rootMotion: 'inplace',
			nodes: [{ name: 'FanBody', parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }, { name: 'Rotor', parent: 0, t: [0, 1, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }],
			tracks: [{ node: 1, path: 'rotation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 0, s45, 0, s45]), interp: 'LINEAR' }],
			humanoid: null, sig: '', provenance: { tool: 'test' }, tpExtras: true
		};
		const it = await S.explorer.addItemFromBytes(S.tpanim.encodeTpanim(tp), 'Fan spin.tpanim', null, { kind: 'anim' });
		return { id: it.id, hash: it.hash, name: it.name };
	});
	// a drop on empty sky with NOTHING selected says what to select
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await A.page.evaluate((id) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'anim', name: 'Fan spin.tpanim' }, 640, 40), fan.id);
	await h.eventually(() => toasts(A.page), (t) => t.some((x) => /^Select a character or a model first/.test(x)), 'a drop on empty space with nothing selected says what to select', 10000);
	h.check(!(await facts(A.page, 'Ana')).refs.some((r) => r.hash === fan.hash), 'and lands nowhere');
	// with Ana selected, the same drop lands on her (and opens the Animation window with it chosen)
	await A.page.evaluate(() => window.__tp.test.v1.animationClose.set(true));
	await select(A.page, ana.uuid);
	await A.page.evaluate((id) => window.__tp.test.v1.explorerDrop.dropExplorerItem({ id, kind: 'anim', name: 'Fan spin.tpanim' }, 640, 40), fan.id);
	await h.eventually(() => facts(A.page, 'Ana'), (f) => f.refs.some((r) => r.hash === fan.hash) && f.clip === 'Fan spin', 'with Ana selected the drop lands on her, chosen', 15000);
	await A.page.locator('#clip-edit-keys').waitFor({ state: 'visible', timeout: 15000 });
	const pre = await facts(A.page, 'Ana');
	const undoDepth = () => A.page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((v) => (n = v.length))(); return n; });
	const depth0 = await undoDepth();
	await A.page.locator('#clip-edit-keys').click();
	await A.page.locator('#clip-keys-why').waitFor({ state: 'visible', timeout: 15000 });
	const why = await A.page.locator('#clip-keys-why').innerText();
	h.check(/"Fan spin" was made for another skeleton: none of its bones are in "Ana"\. Nothing was changed\./.test(why), `a clip for another skeleton is refused with the reason (${why.slice(0, 160)})`);
	const post = await facts(A.page, 'Ana');
	h.check(JSON.stringify(post.clips) === JSON.stringify(pre.clips) && post.refs.length === pre.refs.length && (await undoDepth()) === depth0, 'and nothing was written: no clip, no ref, no undo step');

	// ---- 6. after a reload -------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.autosave.isDirty()), (d) => d === false, 'the autosave is written', 30000);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, 'Ana'), (f) => f?.clips.some((c) => c.id === kc.id && c.node === kc.node), 'after a reload the edited keys are back on Ana', 60000);
	const back = await A.page.evaluate(({ u, id, ch }) => window.__tp.test.v1.animationPreview.getAnimSet(u).clips[id].tracks.find((t) => t.channel === ch)?.keys[0].v, { u: ana.uuid, id: kc.id, ch: moved.channel });
	h.check(Math.abs(back - (moved.from + 0.8)) < 1e-6, `the moved key is saved (${back?.toFixed(3)})`);
	await A.page.evaluate(({ u, id }) => { const s = window.__tp.test.v1; s.animatedImports.setAnimationState(u, { playing: false }); s.animationPreview.play(u, id, { from: 0 }); }, { u: ana.uuid, id: kc.id });
	await h.eventually(() => boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => near(d, dirA, 0.04), 'and it plays changed after the reload', 60000);

	// ---- 7. phone sizes ------------------------------------------------------------------------------------------
	for (const [label, viewport] of [['folded', { width: 390, height: 896 }], ['unfolded', { width: 770, height: 850 }]]) {
		const F = await h.setupPage(browser, label, { context: { viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
		await importRig(F.page, 'Ana', 0);
		await h.eventually(() => facts(F.page, 'Ana'), (f) => !!f, `${label}: holds Ana`, 60000);
		const u = (await facts(F.page, 'Ana')).uuid;
		const item = await F.page.evaluate(async (wantUp) => {
			const S = window.__tp.test.v1;
			const s45 = Math.SQRT1_2;
			const tp = {
				name: 'Nod', duration: 1, fps: 30, frames: 30, loop: true, rootMotion: 'inplace',
				nodes: [{ name: 'mixamorigHips', parent: -1, t: [0, 1, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }, { name: 'mixamorigSpine', parent: 0, t: [0, 0.1, 0], r: [0, 0, 0, 1], s: [1, 1, 1] }],
				tracks: [{ node: 1, path: 'rotation', times: new Float32Array([0, 0.5, 1]), values: new Float32Array([0, 0, 0, 1, s45 * 0.5, 0, 0, Math.sqrt(1 - 0.125), 0, 0, 0, 1]), interp: 'LINEAR' }],
				humanoid: null, sig: '', provenance: { tool: 'test' }, tpExtras: true
			};
			const it = await S.explorer.addItemFromBytes(S.tpanim.encodeTpanim(tp), 'Bow.tpanim', null, { kind: 'anim' });
			return { hash: it.hash, name: it.name };
		});
		await select(F.page, u);
		await F.page.evaluate(async ({ u, item }) => window.__tp.test.v1.clipAssets.openClipOn(u, item), { u, item });
		const btn = F.page.locator('#clip-edit-keys');
		await btn.waitFor({ state: 'attached', timeout: 20000 });
		// opening a clip on a model shows the Animation window's clip pane (a phone-narrow window shows one pane at a
		// time; a wider touch one keeps its side panes behind arrow handles, closed by default) — no extra tap
		await btn.waitFor({ state: 'visible', timeout: 15000 });
		await btn.scrollIntoViewIfNeeded();
		const box = await btn.boundingBox();
		const inView = !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1;
		h.check(inView && (await btn.isVisible()), `${label}: Edit as keys is on screen (${JSON.stringify(box)})`);
		h.check(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(await btn.innerText()), `${label}: no emoji on it`);
		await btn.tap();
		await h.eventually(() => facts(F.page, 'Ana'), (f) => f.clips.some((c) => c.node > 0), `${label}: a tap opens the clip as keys`, 20000);
		await F.page.context().close();
	}

	// ---- 8. a peer on an older version ---------------------------------------------------------------------------
	console.log('\n=== 8. a peer on an older version ===');
	const OLD_URL = process.env.OLD_APP_URL;
	/** @type {any} */
	let C = null;
	if (OLD_URL) {
		// a real built 1.88 as a third tab, linked to A
		C = await h.setupPage(browser, 'C', { url: OLD_URL });
		await h.connect(C, A);
		await h.eventually(() => A.page.evaluate((id) => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return !!p?.connections?.[id]?.open; }, C.id), (v) => v, 'premise: the 1.88 tab is linked to A', 60000);
	} else {
		// B's link as a 1.88 build dials it: the same caps without `ck` (what A holds for B is all A reads)
		await A.page.evaluate((id) => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			const { ck: _ck, ...rest } = p.peerCaps.get(id) ?? {};
			p.peerCaps.set(id, rest);
		}, B.id);
	}
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet([u], false), ana.uuid);
	const reopened = await A.page.evaluate(async ({ u, name }) => (await window.__tp.test.v1.clipEdit.editClipAsKeys(u, name)), { u: ana.uuid, name: 'Pose' });
	h.check(reopened?.ok === true && reopened.olderPeers >= 1 && reopened.olderLine === 'People on older versions will not see this motion until you save it as a clip file.', `with a peer on an older version Edit as keys says so (${JSON.stringify(reopened).slice(0, 220)})`);
	if (C) await C.page.context().close();

	await h.finish(browser);
});
