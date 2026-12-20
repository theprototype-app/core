// Roadmap 67 S5 R2 — SCENE PANELS NEVER LEAVE IN AN EXPORTED GAME. A panel with a marked script is in the scene
// (premise: the scene's save data holds the mark); the exported game, every file in it unpacked (zips inside zips
// too), holds neither the mark nor the scenePanels field. Needs the BUILT app (the exporter reads
// build/export-manifest.json), so it runs in the desk's built-app pass.
//
// Run: APP_URL='https://localhost:<built port>/' npm run e2e -- scene-tool-panels-67-export
const { unzipSync, strFromU8 } = require('fflate');
const h = require('./helpers.cjs');
const { buildZip } = require('./export-helpers.cjs');

const MARK = 'PANEL-MARK-67-' + Date.now().toString(36);

/** every text inside a zip, zips inside it included @param {Uint8Array} bytes */
function zipText(bytes, depth = 0) {
	let out = '';
	for (const data of Object.values(unzipSync(bytes))) {
		if (data[0] === 0x50 && data[1] === 0x4b && depth < 3) out += zipText(data, depth + 1);
		else out += strFromU8(data, true);
	}
	return out;
}

h.run(async () => {
	const browser = await h.launch();
	const H = await h.setupPage(browser, 'H');
	await H.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePanels && !!window.__tp?.test.v1?.exportBuilder, null, { timeout: 60000 });
	const made = await H.page.evaluate(async (mark) => {
		const s = window.__tp.test.v1;
		const p = s.agentPanels.scenePanelsDebug.newScenePanel();
		let v;
		s.scenePanels.scenePanels.subscribe((x) => (v = x))();
		s.scenePanels.setScenePanels(v.list.map((x) => (x.id === p.id ? { ...x, script: x.script + '\n// ' + mark } : x)));
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1300));
		return JSON.stringify(s.scenePanels.scenePanelsSnapshot());
	}, MARK);
	h.check(made.includes(MARK), 'premise: the scene holds a panel with the marked script');
	const built = await buildZip(H.page, { title: 'Panels export' });
	const text = zipText(new Uint8Array(built.bytes));
	h.check(text.length > 1000 && /"objects"/.test(text), `premise: the export unpacked and holds the scene (${text.length} chars)`);
	h.check(!text.includes(MARK), 'the exported game holds no panel script text');
	h.check(!text.includes('"scenePanels"'), '…and no scenePanels field');
	await h.finish(browser);
});
