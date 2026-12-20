// Roadmap 67 S1/S2/S4/S5 — SCENE PANELS, the release proof. Two people: H hosts and makes a panel, G joins as an
// editor (later a viewer).
//   1  H: Scene panels list ▸ New panel → the window, the app's "Scene panel" mark, not held (made here)
//   2  H presses "Make boxes": 10 boxes on both pages; ONE undo takes them all away on both
//   3  G opens the same panel: held ("Scripts are off…", from-this-scene line), the button disabled, a press via
//      the runner does nothing; Allow → G's press makes boxes on both pages
//   4  H changes one character of the script: G's panel is held again with "changed by" line
//   5  a viewer: "View only", controls disabled, the runner refuses
//   6  .tppanel round trip: the file comes back as a new panel, held (it came from a file); a panel with a text box
//      from someone else shows no text box
//   7  Play hides every scene panel window
//   8  an exported game carries no panel script text (the scene did)
//
// Run: APP_URL='https://localhost:5981/' npm run e2e -- scene-tool-panels-67
const { unzipSync, strFromU8 } = require('fflate');
const h = require('./helpers.cjs');
const { buildZip } = require('./export-helpers.cjs');

const MARK = 'PANEL-MARK-67-' + Date.now().toString(36);
const boxes = (p) =>
	p.page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return (g?.children ?? []).filter((c) => /^Box \d+$/.test(c.name)).length;
	});
const panels = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.scenePanels.scenePanels.subscribe((x) => (v = x))();
		return v.list.map((x) => ({ id: x.id, title: x.spec.title, script: x.script }));
	});
const win = (p, id) => p.page.locator('[data-scene-panel="' + id + '"]');
const held = async (p, id) => (await win(p, id).getAttribute('data-held').catch(() => null)) === '1';
/** the person's way in: app menu ▸ Scene panels */
const openList = async (p) => {
	await p.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await p.page.waitForTimeout(300);
	await p.page.click('#open-scene-panels');
};

/** every text inside a zip, zips inside it included @param {Uint8Array} bytes */
function zipText(bytes, depth = 0) {
	let out = '';
	for (const [name, data] of Object.entries(unzipSync(bytes))) {
		if (data[0] === 0x50 && data[1] === 0x4b && depth < 3) out += zipText(data, depth + 1);
		else if (/\.(json|js|html|txt|tpscene|tp)$/i.test(name) || data.length < 4_000_000) out += strFromU8(data, true);
	}
	return out;
}

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	const G = await h.setupPage(browser, 'G');
	for (const p of [H, G]) {
		await p.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePanels && !!window.__tp?.test.v1?.objectsGroup, null, { timeout: 60000 });
		await p.page.evaluate(() => window.__tp.test.v1.scenePanels.forgetScenePanelsMine());
	}
	await h.connect(G, H);

	// ---- 1. New panel ------------------------------------------------------------------------------------
	await openList(H);
	await h.eventually(() => H.page.locator('[data-scene-panels-list]').isVisible().catch(() => false), (v) => v === true, 'the Scene panels list opens', 20000);
	await H.page.getByRole('button', { name: 'New panel' }).click();
	await h.eventually(() => panels(H), (l) => l.length === 1, 'New panel adds one panel to the scene', 10000);
	const id = (await panels(H))[0].id;
	await h.eventually(() => win(H, id).isVisible().catch(() => false), (v) => v === true, 'the panel window opens', 10000);
	const markH = await H.page.locator('#' + 'ap-scene-' + id + ' [data-scene-panel-mark], [data-scene-panel-mark]').first().innerText();
	h.check(/Scene panel/.test(markH) && !/From this scene/.test(markH), `H's own panel wears the app's mark only (${markH.replace(/\s+/g, ' ')})`);
	h.check(!(await held(H, id)), "H's own panel is not held (made here)");
	await h.eventually(() => panels(G), (l) => l.length === 1, 'G receives the panel', 20000);

	// ---- 2. press, one undo --------------------------------------------------------------------------------
	const b0 = await boxes(H);
	await win(H, id).getByRole('button', { name: 'Make boxes' }).click();
	await h.eventually(() => boxes(H), (n) => n === b0 + 10, 'H: one press makes 10 boxes', 20000);
	await h.eventually(() => boxes(G), (n) => n === b0 + 10, 'G sees the 10 boxes', 20000);
	await H.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => boxes(H), (n) => n === b0, 'ONE undo takes all 10 away on H', 20000);
	await h.eventually(() => boxes(G), (n) => n === b0, '…and on G', 20000);

	// ---- 3. G: held, Allow ---------------------------------------------------------------------------------
	await G.page.evaluate((pid) => window.__tp.test.v1.scenePanels.openScenePanels.set([pid]), id);
	await h.eventually(() => win(G, id).isVisible().catch(() => false), (v) => v === true, 'G opens the panel', 20000);
	h.check(await held(G, id), "G: H's panel is held on G");
	const gText = (await win(G, id).innerText()).replace(/\s+/g, ' ');
	h.check(/Scripts are off\. This panel came from someone else\./.test(gText), 'G: the held row says so');
	const gMark = (await G.page.locator('[data-scene-panel-mark]').first().innerText()).replace(/\s+/g, ' ');
	h.check(/From this scene, not from theprototype\.app/.test(gMark), `G: the from-this-scene line (${gMark})`);
	h.check(await win(G, id).getByRole('button', { name: 'Make boxes' }).isDisabled(), 'G: the held button is disabled');
	const refused = await G.page.evaluate((pid) => window.__tp.test.v1.agentPanels.scenePanelsDebug.scenePanelEvent(pid, { control: 'make', kind: 'press' }), id);
	await h.sleep(800);
	h.check(/scripts are off/.test(String(refused)) && (await boxes(G)) === b0, `G: a press on the held panel runs nothing (${refused})`);
	await win(G, id).locator('[data-allow]').click();
	await h.eventually(() => held(G, id), (v) => v === false, 'G: Allow lifts the hold', 10000);
	await win(G, id).getByRole('button', { name: 'Make boxes' }).click();
	await h.eventually(() => boxes(G), (n) => n === b0 + 10, "G: after Allow, G's press makes 10 boxes", 20000);
	await h.eventually(() => boxes(H), (n) => n === b0 + 10, '…and H sees them', 20000);
	await G.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => boxes(H), (n) => n === b0, "G's one undo removes them on H too", 20000);

	// ---- 4. a change elsewhere re-holds ---------------------------------------------------------------------
	await H.page.evaluate(
		async ([pid, mark]) => {
			await window.__tp.test.v1.agentPanels;
			const s = window.__tp.test.v1.scenePanels;
			let v;
			s.scenePanels.subscribe((x) => (v = x))();
			s.setScenePanels(v.list.map((p) => (p.id === pid ? { ...p, script: p.script + '\n// ' + mark } : p)));
		},
		[id, MARK]
	);
	await h.eventually(() => held(G, id), (v) => v === true, "G: one changed character holds the panel again", 20000);
	await h.eventually(() => win(G, id).locator('[data-changed]').innerText().catch(() => ''), (t) => /This panel was changed by .+\. Its scripts are off again\./.test(t), 'G: the changed-by line', 10000);

	// ---- 5. viewer -------------------------------------------------------------------------------------------
	await G.page.evaluate(() => {
		window.__tp.test.v1.cloudHooks.rolesInfo.set({ myId: 'g', myRole: 'viewer', amAdmin: false, order: [], roleOf: () => 'viewer', setRole() {} });
	});
	await h.eventually(() => win(G, id).innerText().catch(() => ''), (t) => !/Allow lets/.test(t), 'viewer: no Allow row', 10000);
	h.check(/View only/.test(await G.page.locator('[data-scene-panel-mark]').first().locator('xpath=..').innerText()), 'viewer: "View only"');
	h.check(await win(G, id).getByRole('button', { name: 'Make boxes' }).isDisabled(), 'viewer: controls disabled');
	const vr = await G.page.evaluate((pid) => window.__tp.test.v1.agentPanels.scenePanelsDebug.scenePanelEvent(pid, { control: 'make', kind: 'press' }), id);
	h.check(/viewer/.test(String(vr)), `viewer: the runner refuses (${vr})`);
	await G.page.evaluate(() => window.__tp.test.v1.cloudHooks.rolesInfo.set(null));

	// ---- 6. .tppanel round trip; no text boxes from someone else -------------------------------------------------
	const back = await H.page.evaluate(async (pid) => {
		const m = await window.__tp.test.v1.agentPanels;
		const f = m.scenePanelsDebug.scenePanelFile(pid);
		const r = m.scenePanelsDebug.importScenePanel(f.text);
		return { name: f.name, hasScript: f.text.includes('"script"'), id: r.panel?.id ?? null, error: r.error ?? null };
	}, id);
	h.check(back.hasScript && /\.tppanel$/.test(back.name), `the .tppanel file carries the script (${back.name})`);
	h.check(!!back.id, `the file comes back as a new panel (${back.error})`);
	await H.page.evaluate((pid) => window.__tp.test.v1.scenePanels.openScenePanels.update((o) => [...o, pid]), back.id);
	await h.eventually(() => held(H, back.id), (v) => v === true, 'a panel from a file is held until Allow', 10000);
	const withText = JSON.stringify({ format: 'tppanel', v: 1, spec: { title: 'Notes tool', controls: [{ type: 'text', id: 'say', label: 'Your words' }, { type: 'button', id: 'go', label: 'Go' }] }, values: {}, script: "panel.log('x')" });
	const tid = await G.page.evaluate((t) => window.__tp.test.v1.agentPanels.scenePanelsDebug.importScenePanel(t).panel?.id ?? null, withText);
	await G.page.evaluate((pid) => window.__tp.test.v1.scenePanels.openScenePanels.update((o) => [...o, pid]), tid);
	await h.eventually(() => win(G, tid).locator('[data-text-off]').count().catch(() => 0), (n) => n === 1, 'a text box in a panel from someone else is not drawn', 10000);
	h.check((await win(G, tid).locator('input[type="text"]').count()) === 0, '…no text input at all');
	const tr = await G.page.evaluate((pid) => window.__tp.test.v1.agentPanels.scenePanelsDebug.scenePanelEvent(pid, { control: 'say', kind: 'change', value: 'hello' }), tid);
	h.check(/text boxes are off/.test(String(tr)), `…and the runner refuses a typed value (${tr})`);

	// ---- 7. Play hides them --------------------------------------------------------------------------------------
	await H.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(() => H.page.locator('[data-scene-panel]').count(), (n) => n === 0, 'Play hides every scene panel window', 10000);
	await H.page.evaluate(() => window.__tp.test.v1.isLocked.set(null));
	await h.eventually(() => H.page.locator('[data-scene-panel]').count(), (n) => n > 0, '…and they come back after Play', 10000);

	// ---- 8. export carries no script ---------------------------------------------------------------------------
	const snap = await H.page.evaluate(() => JSON.stringify(window.__tp.test.v1.scenePanels.scenePanelsSnapshot()));
	h.check(snap.includes(MARK), 'premise: the scene holds the marked script');
	await H.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await h.sleep(1200);
	const built = await buildZip(H.page, { title: 'Panels export' });
	const text = zipText(new Uint8Array(built.bytes));
	h.check(text.length > 1000, `premise: the export unpacked (${text.length} chars)`);
	h.check(!text.includes(MARK) && !text.includes('scenePanels'), 'an exported game carries no scene panel script');

	await h.finish(browser);
});
