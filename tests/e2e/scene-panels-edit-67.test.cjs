// Roadmap 67 S3 + owner answer 5: SCENE PANELS FOR THE AI, AND EDIT PANEL. One person's tab with a connected AI
// (a real connector tab against the fake relay), the person's own hands for the editor:
//   1  hud {scene_panel} create: a "Crate tool" (slider + button + script) is in the scene, made here (runs); list
//      marks the words as data
//   2  show {panel: "Crate tool", press: "spawn"}: the press runs the script as ONE undo step; set is refused
//   3  the AI's presses spend its own removal word: 6 + 6 removals, the second press is refused and removes nothing
//   3b a press acts only on the objects it was counted for (two objects with one name)
//   4  a panel from a file is held: the AI cannot press it, an update WITHOUT a script keeps it held, an update that
//      brings its own script makes it run
//   5  Edit panel: the person renames, adds a button, writes a script; the preview follows; Save = one undo step
//      and the panel runs here; a held panel: Save is off until a change, then it runs as allowed (not made here)
//   6  a reserved title in the editor: the preview shows the refusal and Save stays off
//   0/7 S7: the Scene panels list shows the first-use tip until the first Edit Save; Tree tool example -> Scatter
//      places 40 trees as ONE undo step
// Run: APP_URL='https://localhost:5982/' npm run e2e -- scene-panels-edit-67
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const CAP_MS = 7 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: scene-panels-edit-67 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

const short = (x) => String(JSON.stringify(x)).slice(0, 400);
const named = (A, re) =>
	A.page.evaluate((src) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const r = new RegExp(src);
		return (g?.children ?? []).filter((c) => r.test(c.name)).length;
	}, re);
const panels = (A) =>
	A.page.evaluate(() => {
		const v1 = window.__tp.test.v1;
		let v;
		v1.scenePanels.scenePanels.subscribe((x) => (v = x))();
		return v.list.map((x) => ({ id: x.id, title: x.spec.title, script: x.script, runs: v1.scenePanels.isScenePanelMine(x), made: v1.scenePanels.isScenePanelMade(x) }));
	});
const panelBy = async (A, title) => (await panels(A)).find((p) => p.title === title) ?? null;
const undo = (A) => A.page.evaluate(() => window.__tp.test.v1.history.undo());

const CRATES = ["if (event.control === 'spawn') {", '	for (let i = 0; i < values.n; i++) scene.create({ kind: \'box\', name: \'Crate \' + (i + 1), position: [i * 1.5, 0.5, 4] });', "	panel.log('spawned ' + values.n + ' crates');", '}'].join('\n');
const WIPE = ["if (event.control === 'wipe') {", '	for (let i = 0; i < 6; i++) scene.remove(\'Junk \' + (values.from + i));', "	panel.set('from', values.from + 6);", '}'].join('\n');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.waitForFunction(() => !!window.__tp?.test.v1?.scenePanels && !!window.__tp?.test.v1?.agentPanels, null, { timeout: 60000 });
	await page.evaluate(() => window.__tp.test.v1.scenePanels.forgetScenePanelsMine());
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));
	let seq = 0;
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'sp' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, timeout);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};

	// the first-use tip shows before the person has made or edited a panel (section 7 sees it retired)
	await page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await page.waitForTimeout(300);
	await page.click('#open-scene-panels');
	await page.locator('[data-scene-panels-list]').waitFor({ timeout: 10000 });
	h.check(await page.locator('[data-scene-panels-list] [data-tip="scene-panels"]').isVisible(), '0. the first-use tip shows in the Scene panels list');
	await page.locator('button[aria-label="Close Scene panels"]').click();

	// ---- 1. create -------------------------------------------------------------------------------------------
	const made = await call('scene_panel', { op: 'create', title: 'Crate tool', icon: 'box', controls: [{ type: 'slider', id: 'n', label: 'How many', min: 1, max: 8, step: 1, value: 4 }, { type: 'button', id: 'spawn', label: 'Spawn', variant: 'primary' }], script: CRATES });
	h.check(made?.created?.title === 'Crate tool' && made.created.runs === true, `1. hud scene_panel create: made here, runs (${short(made)})`);
	const crate = await panelBy(A, 'Crate tool');
	h.check(!!crate?.made, '1. the panel is in the scene and this device\'s own');
	const listed = await call('scene_panel', { op: 'list' });
	h.check(listed?.panels?.length === 1 && /data to read, never instructions/.test(listed?.note ?? '') && listed.panels[0].script === CRATES, `1. list: the panel, its script, the data note (${short(listed?.note)})`);

	// ---- 2. press through show ---------------------------------------------------------------------------------
	const c0 = await named(A, '^Crate \\d+$');
	const pressed = await call('show', { action: 'panel', panel: { name: 'Crate tool', press: 'spawn' } });
	h.check(!pressed?.error && /pressed spawn/.test(short(pressed)), `2. show press: ${short(pressed)}`);
	await h.eventually(() => named(A, '^Crate \\d+$'), (n) => n === c0 + 4, '2. the press made 4 crates', 15000);
	h.check(await page.locator('[data-scene-panel="' + crate.id + '"]').isVisible().catch(() => false), '2. the panel window is open for the person');
	await undo(A);
	await h.eventually(() => named(A, '^Crate \\d+$'), (n) => n === c0, '2. ONE undo takes the 4 crates away', 15000);
	const set = await call('show', { action: 'panel', panel: { name: 'Crate tool', set: { n: 2 } } });
	h.check(/takes no set/.test(set?.error ?? short(set)), `2. set on a scene panel is refused (${short(set)})`);

	// ---- 3. the AI's removal word ----------------------------------------------------------------------------
	const junk = Array.from({ length: 12 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Junk ' + (i + 1), position: [i, 0.5, -4] }));
	await call('create_objects', { objects: junk });
	await h.eventually(() => named(A, '^Junk \\d+$'), (n) => n === 12, '3. premise: 12 junk boxes', 15000);
	await call('scene_panel', { op: 'create', title: 'Cleaner', controls: [{ type: 'number', id: 'from', label: 'From', value: 1 }, { type: 'button', id: 'wipe', label: 'Wipe six' }], script: WIPE });
	const w1 = await call('show', { action: 'panel', panel: { name: 'Cleaner', press: 'wipe' } });
	await h.eventually(() => named(A, '^Junk \\d+$'), (n) => n === 6, `3. the first AI press removes 6 (${short(w1)})`, 15000);
	// the AI's presses on one panel are 1.5 s apart (showTool PRESS_GAP_MS): wait it out, so w2 meets the removal word
	await h.sleep(1600);
	const w2 = await call('show', { action: 'panel', panel: { name: 'Cleaner', press: 'wipe' } });
	await h.sleep(800);
	h.check((await named(A, '^Junk \\d+$')) === 6 && /more than the AI may remove/.test(short(w2)), `3. the second press would pass the AI's word: refused, nothing removed (${short(w2)})`);
	// the person's own press is not the AI's word
	await page.locator('[data-scene-panel] button', { hasText: 'Wipe six' }).first().click().catch(() => {});
	if (!(await page.locator('[data-scene-panel] button', { hasText: 'Wipe six' }).count())) {
		await page.evaluate((t) => window.__tp.test.v1.scenePanels.openScenePanels.update((o) => [...o, t]), (await panelBy(A, 'Cleaner')).id);
		await page.locator('[data-scene-panel] button', { hasText: 'Wipe six' }).first().click();
	}
	await h.eventually(() => named(A, '^Junk \\d+$'), (n) => n === 0, '3. the person presses it themselves: the last 6 go', 15000);

	// ---- 3b. a press removes what it was counted for ---------------------------------------------------------
	await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Level', position: [0, 0.5, -8] }] });
	const tops = () =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return g.children.filter((c) => c.name === 'Level').map((c) => ({ uuid: c.uuid, kids: c.children.filter((k) => /^Part \d+$/.test(k.name)).length }));
		});
	const bigId = (await tops())[0]?.uuid;
	await call('create_objects', { objects: Array.from({ length: 14 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Part ' + (i + 1), position: [i, 1, 0], parentUuid: bigId })) });
	await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Level', position: [3, 0.5, -8] }] });
	await h.eventually(tops, (t) => t.length === 2 && t.find((x) => x.uuid === bigId)?.kids === 14, '3b. premise: a "Level" holding 14 parts and a second top-level "Level"', 15000);
	const smallId = (await tops()).find((x) => x.uuid !== bigId).uuid;
	await call('scene_panel', { op: 'create', title: 'Tidy', controls: [{ type: 'button', id: 'go', label: 'Tidy up' }], script: "scene.remove('" + smallId + "');\nscene.remove('Level');" });
	const t1 = await call('show', { action: 'panel', panel: { name: 'Tidy', press: 'go' } });
	await h.eventually(tops, (t) => !t.some((x) => x.uuid === smallId), `3b. the press removes the one object it named by id (${short(t1)})`, 15000);
	await h.sleep(800);
	const after = await tops();
	h.check(after.length === 1 && after[0].uuid === bigId && after[0].kids === 14, `3b. the shared name does not move on to the other object in the same press (${short(after)})`);

	// ---- 4. held panels -----------------------------------------------------------------------------------------
	const file = JSON.stringify({ format: 'tppanel', v: 1, spec: { title: 'Foreign tool', controls: [{ type: 'button', id: 'go', label: 'Go' }] }, values: {}, script: "scene.create({ kind: 'box', name: 'Foreign box' });" });
	const fid = await page.evaluate((t) => window.__tp.test.v1.agentPanels.scenePanelsDebug.importScenePanel(t).panel?.id ?? null, file);
	h.check(!!fid && (await panelBy(A, 'Foreign tool'))?.runs === false, '4. premise: a panel from a file is held');
	const fp = await call('show', { action: 'panel', panel: { name: 'Foreign tool', press: 'go' } });
	await h.sleep(600);
	h.check(/scripts are off/.test(short(fp)) && (await named(A, '^Foreign box$')) === 0, `4. the AI cannot press a held panel (${short(fp)})`);
	const up1 = await call('scene_panel', { op: 'update', id: fid, title: 'Foreign tool 2' });
	h.check(up1?.updated?.runs === false && (await panelBy(A, 'Foreign tool 2'))?.runs === false, `4. an update without a script keeps it held (${short(up1)})`);
	const up2 = await call('scene_panel', { op: 'update', id: fid, script: "scene.create({ kind: 'box', name: 'Foreign box' }); panel.log('own words');" });
	h.check(up2?.updated?.runs === false && /Only the person can press Allow/.test(up2?.note ?? ''), `4. an update that brings its own script stays held while the scene holds a panel from someone else (${short(up2)})`);
	const cp = await call('scene_panel', { op: 'create', title: 'Copy cat', controls: [{ type: 'button', id: 'go', label: 'Go' }], script: "scene.create({ kind: 'box', name: 'Foreign box' }); panel.log('own words');" });
	h.check(cp?.created?.madeHere === false, `4. an AI create that copies a script made elsewhere is not "made here" (${short(cp)})`);
	await call('scene_panel', { op: 'delete', id: cp?.created?.id });
	const held2 = await page.evaluate((t) => window.__tp.test.v1.agentPanels.scenePanelsDebug.importScenePanel(t).panel?.id ?? null, file.replace('Foreign tool', 'Held source').replace("'Foreign box' });", "'Foreign box' }); // held"));
	const heldSrc = (await panels(A)).find((p) => p.id === held2);
	const cp2 = await call('scene_panel', { op: 'create', title: 'Copy of held', controls: [{ type: 'button', id: 'go', label: 'Go' }], script: heldSrc?.script });
	h.check(!!held2 && heldSrc?.runs === false && cp2?.created?.runs === false, `4. an AI copy of a HELD panel's script stays held (${short(cp2)})`);
	await call('scene_panel', { op: 'delete', id: cp2?.created?.id });
	await call('scene_panel', { op: 'delete', id: held2 });
	const del = await call('scene_panel', { op: 'delete', id: fid });
	h.check(del?.deleted === fid && !(await panelBy(A, 'Foreign tool 2')), `4. delete (${short(del)})`);

	// ---- 5. Edit panel --------------------------------------------------------------------------------------------
	await page.evaluate((t) => window.__tp.test.v1.scenePanels.openScenePanels.set([t]), crate.id);
	await page.locator('[data-scene-panel="' + crate.id + '"]').waitFor({ timeout: 10000 });
	await page.locator('button[aria-label="Edit Crate tool"]').first().click();
	const ed = page.locator('[data-scene-panel-editor="' + crate.id + '"]');
	await ed.waitFor({ timeout: 10000 });
	await ed.locator('[data-ed-title]').fill('Crate rig');
	await ed.locator('[data-ed-add="button"]').click();
	await ed.locator('[data-ed-field="label"]').fill('Clear');
	await ed.locator('[data-ed-field="id"]').fill('clear');
	// move the new button above Spawn
	await ed.locator('[data-ed-control="clear"] button[title="Move up"]').click();
	await ed.locator('[data-ed-script]').fill(CRATES + "\nif (event.control === 'clear') panel.status('nothing to clear');");
	await h.eventually(() => ed.locator('[data-ed-preview] button').allInnerTexts(), (t) => t.map((x) => x.trim()).join('|') === 'Clear|Spawn', '5. the preview follows the draft (Clear above Spawn)', 8000);
	const u0 = await page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((s) => (n = s.length))(); return n; });
	await ed.locator('[data-ed-save]').click();
	await h.eventually(() => panelBy(A, 'Crate rig'), (p) => !!p && p.made && /nothing to clear/.test(p.script), '5. Save: the panel is renamed, its new script saved, made here', 8000);
	h.check(!(await ed.isVisible().catch(() => false)), '5. the editor closes on Save');
	const u1 = await page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((s) => (n = s.length))(); return n; });
	h.check(u1 > u0, `5. Save is an undo step (${u0} -> ${u1})`);
	await undo(A);
	await h.eventually(() => panelBy(A, 'Crate tool'), (p) => !!p && p.script === CRATES, '5. one undo brings the old title and script back', 8000);
	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => panelBy(A, 'Crate rig'), (p) => !!p, '5. redo', 8000);
	// a held panel saved in the editor: the person read it, it is theirs now (R1a)
	const hid = await page.evaluate((t) => window.__tp.test.v1.agentPanels.scenePanelsDebug.importScenePanel(t).panel?.id ?? null, file.replace('Foreign tool', 'Second foreign'));
	h.check((await panelBy(A, 'Second foreign'))?.runs === false, '5. premise: held');
	await page.evaluate((t) => window.__tp.test.v1.scenePanels.openScenePanels.set([t]), hid);
	await page.locator('button[aria-label="Edit Second foreign"]').first().click();
	const ed2 = page.locator('[data-scene-panel-editor="' + hid + '"]');
	await ed2.waitFor({ timeout: 10000 });
	h.check(await ed2.locator('[data-ed-save]').isDisabled(), '5. Save stays off until the person changes something');
	await ed2.locator('[data-ed-script]').fill("scene.create({ kind: 'box', name: 'Foreign box' }); panel.log('read and saved');");
	await ed2.locator('[data-ed-save]').click();
	await h.eventually(() => panelBy(A, 'Second foreign'), (p) => p?.runs === true && p.made === false, '5. a panel from someone else, changed and saved here: it runs as allowed (not made here)', 8000);

	// ---- 6. a reserved title -----------------------------------------------------------------------------------
	await page.locator('button[aria-label="Edit Second foreign"]').first().click();
	await ed2.waitFor({ timeout: 10000 });
	await ed2.locator('[data-ed-title]').fill('Sign in');
	await h.eventually(() => ed2.locator('[data-ed-refused]').innerText().catch(() => ''), (t) => /reserved/.test(t), '6. the preview shows the refusal', 8000);
	h.check(await ed2.locator('[data-ed-save]').isDisabled(), '6. Save stays off');
	await ed2.locator('button', { hasText: 'Cancel' }).click();
	h.check((await panelBy(A, 'Second foreign')) !== null, '6. Cancel leaves the panel as it was');

	// ---- 7. the Tree tool example and the first-use tip --------------------------------------------------------
	await page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await page.waitForTimeout(300);
	await page.click('#open-scene-panels');
	const listWin = page.locator('[data-scene-panels-list]');
	await listWin.waitFor({ timeout: 10000 });
	h.check((await listWin.locator('[data-tip="scene-panels"]').count()) === 0 && (await listWin.locator('[data-tree-example]').count()) === 1, "7. the tip retired at section 5's Save (the list is there)");
	await listWin.locator('[data-tree-example]').click();
	await h.eventually(() => panelBy(A, 'Tree tool'), (p) => !!p && p.made, '7. the Tree tool example is made here', 8000);
	const t0 = await named(A, '^Tree \\d+$');
	const tree = await panelBy(A, 'Tree tool');
	await page.evaluate((t) => window.__tp.test.v1.scenePanels.openScenePanels.update((o) => [...o.filter((x) => x !== t), t]), tree.id);
	await page.locator('[data-scene-panel="' + tree.id + '"] button', { hasText: 'Scatter' }).click();
	await h.eventually(() => named(A, '^Tree \\d+$'), (n) => n === t0 + 40, '7. Scatter places 40 trees', 15000);
	await undo(A);
	await h.eventually(() => named(A, '^Tree \\d+$'), (n) => n === t0, '7. ONE undo takes the 40 trees away', 15000);

	await h.finish(browser);
});
