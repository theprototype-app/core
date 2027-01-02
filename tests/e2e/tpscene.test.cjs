// Roadmap #9 B3: the .tpscene format — session bundle + include-checkboxes
// (assets/packs/flow) + pack restore with item-id remap, and the Sidebar
// export-settings cog UI (Scene primary, JSON demoted).
const h = require('./helpers.cjs');
const { unzipSync, strFromU8 } = require('fflate');

/** a 32 x 32 bitmap of noise as a data URL: big enough to be worth sharing */
function woodPicture() {
	const head = Buffer.alloc(54);
	head.write('BM');
	head.writeUInt32LE(54 + 3072, 2);
	head.writeUInt32LE(54, 10);
	head.writeUInt32LE(40, 14);
	head.writeInt32LE(32, 18);
	head.writeInt32LE(32, 22);
	head.writeUInt16LE(1, 26);
	head.writeUInt16LE(24, 28);
	head.writeUInt32LE(3072, 34);
	return 'data:image/bmp;base64,' + Buffer.concat([head, Buffer.from(Array.from({ length: 3072 }, (_, i) => (i * 73 + (i >> 5) * 151) % 256))]).toString('base64');
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: { 'ui:projectActions': 'list' } }); // 41b H14: the List layout's format row

	// scene: one box + a flow node + an imported pack (box glb)
	const glbArr = await A.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		s.flowNodes.set([{ id: 'n1', type: 'slider', position: { x: 0, y: 0 }, data: { value: 5 } }]);
		const mesh = new s.THREE.Mesh(new s.THREE.BoxGeometry(1, 1, 1), new s.THREE.MeshStandardMaterial());
		const glb = await new Promise((res, rej) =>
			new s.GLTFExporterModule.GLTFExporter().parse(mesh, (r) => res(r), (e) => rej(e), { binary: true })
		);
		return Array.from(new Uint8Array(glb));
	});
	const { zipSync, strToU8 } = require('fflate');
	const packZip = zipSync(
		{
			'manifest.json': strToU8(JSON.stringify({ id: 'tp-pack', name: 'TP Pack', items: [{ id: 'b', name: 'B', file: 'assets/b/model.glb' }] })),
			'assets/b/model.glb': new Uint8Array(glbArr)
		},
		{ level: 6 }
	);
	await A.page.evaluate(async (zipArr) => {
		await window.__tp.test.v1.packs.importPackZip(new File([new Uint8Array(zipArr)], 'tp-pack.zip'));
	}, Array.from(packZip));

	// export with everything ON, and once with flow OFF
	const zips = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1.sessions;
		const payload = s.buildSessionPayload('t');
		const all = await s.exportSessionZip(payload, { assets: true, packs: true, flow: true });
		const noFlow = await s.exportSessionZip(payload, { assets: true, packs: true, flow: false });
		return { all: Array.from(all), noFlow: Array.from(noFlow) };
	});
	const allEntries = unzipSync(new Uint8Array(zips.all));
	const sessionAll = JSON.parse(strFromU8(allEntries['session.json']));
	h.check(sessionAll.objects.length >= 1 && sessionAll.graphs?.scene?.nodes?.length === 1 && sessionAll.nodes === undefined, 'bundle carries objects + flow (the graphs map alone: no top-level nodes)');
	h.check(!!allEntries['packs/index.json'], 'packs checkbox bundles a packs section');
	const packIdx = JSON.parse(strFromU8(allEntries['packs/index.json']));
	h.check(packIdx.packs.some((p) => p.name === 'tp-pack') && packIdx.items.length === 1, 'imported pack + item blob included');
	const noFlowSession = JSON.parse(strFromU8(unzipSync(new Uint8Array(zips.noFlow))['session.json']));
	h.check(Object.keys(noFlowSession.graphs ?? { x: 1 }).length === 0 && noFlowSession.nodes === undefined && noFlowSession.edges === undefined, 'flow OFF strips every graph (and writes no top-level nodes / edges)');

	// wipe local state, re-import the bundle -> objects + flow + pack restored
	const restored = await A.page.evaluate(async (zipArr) => {
		const s = window.__tp?.test.v1;
		s.packs.removeImportedPack('tp-pack');
		s.commandsHandler.sceneCommand('/clear all');
		s.flowNodes.set([]);
		const payload = await s.sessions.importSessionZip(new Uint8Array(zipArr).buffer);
		await s.sessions.applySession(payload); // the Load path (requestLoadSession) confirms first
		await new Promise((r) => setTimeout(r, 600));
		let g, nodes, packs;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.flowNodes.subscribe((x) => (nodes = x))();
		s.packs.packs.subscribe((x) => (packs = x))();
		const pack = packs.find((p) => p.name === 'tp-pack');
		const blob = pack?.items?.[0]?.id ? await s.explorer.itemBlob(pack.items[0].id) : null;
		return { objects: g.children.length, nodes: nodes.length, packBack: !!pack, blobBack: !!blob };
	}, zips.all);
	h.check(restored.objects >= 1 && restored.nodes === 1, `import restores objects + flow (${restored.objects}/${restored.nodes})`);
	h.check(restored.packBack && restored.blobBack, 'imported pack re-registers with a resolvable item blob');

	// Sidebar UI: Scene is primary, JSON hidden until enabled via the cog
	await A.page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await A.page.waitForTimeout(400);
	h.check((await A.page.locator('#format-tpscene').count()) === 1, 'Scene format segment present');
	h.check((await A.page.getByText('JSON', { exact: true }).count()) === 0, 'JSON hidden by default');
	await A.page.locator('#export-settings-cog').click();
	await A.page.waitForSelector('#save-options-modal', { state: 'visible', timeout: 5000 });
	h.check((await A.page.locator('#save-options-modal').count()) === 1, 'cog opens Save options');
	h.check((await A.page.locator('#tpscene-packs').count()) === 1, 'include-packs switch present');

	// a picture on several objects is in the file once, and every object shows it again when the file is opened
	const wood = woodPicture();
	const once = await A.page.evaluate(async (url) => {
		const s = window.__tp.test.v1;
		const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.commandsHandler.sceneCommand('/clear all');
		await wait(300);
		for (let i = 0; i < 4; i++) s.commandsHandler.sceneCommand('/create box');
		await wait(300);
		for (const o of g.children) s.materialsHandler.applyMap(o, url);
		await wait(800);
		const payload = s.sessions.buildSessionPayload('shared');
		const zip = Array.from(await s.sessions.exportSessionZip(payload, { assets: true, packs: false, flow: true }));
		const saved = await s.sessions.saveSession('shared');
		return { zip, objects: g.children.length, id: saved?.id ?? null, live: payload.objects.every((/** @type {any} */ o) => o.images[0].url === url) };
	}, wood);
	const onceEntries = unzipSync(new Uint8Array(once.zip));
	const onceText = strFromU8(onceEntries['session.json']);
	const inFile = onceText.split(wood).length - 1;
	h.check(once.objects === 4 && inFile === 1, 'a picture on ' + once.objects + ' objects is in the file once (' + inFile + ')');
	h.check(once.live, 'saving leaves the live payload with its own pictures');
	/** every object's picture after a payload is loaded: its width, whether it is the wood, whether the Inspector's copy is */
	const shown = (/** @type {{zip?: number[], id?: string}} */ from) =>
		A.page.evaluate(async ([from, wood]) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			s.commandsHandler.sceneCommand('/clear all');
			const payload = from.zip ? await s.sessions.readSessionZip(new Uint8Array(from.zip).buffer) : await s.sessions.getSession(from.id);
			await s.sessions.applySession(payload);
			// the pictures decode after the objects are there
			for (let i = 0; i < 60 && !(g.children.length === 4 && g.children.every((/** @type {any} */ o) => o.material?.map?.image?.width)); i++) await new Promise((r) => setTimeout(r, 250));
			return g.children.map((/** @type {any} */ o) => [o.material?.map?.image?.width, o.material?.map?.image?.src === wood, o.material?.userData?.mapDataUrl === wood]);
		}, [from, wood]);
	const whole = JSON.stringify(Array(4).fill([32, true, true]));
	const fromFile = JSON.stringify(await shown({ zip: once.zip }));
	h.check(fromFile === whole, 'the opened file shows the picture on every object ' + fromFile);
	const fromStore = JSON.stringify(await shown({ id: once.id }));
	h.check(fromStore === whole, 'a stored session does as well ' + fromStore);
	// a file that names pictures it does not hold still opens: the objects come, in a plain colour
	const crafted = JSON.parse(onceText);
	crafted.sharedPictures = ['https://example.com/a'];
	crafted.objects[1].images[0].sharedPicture = 1e9;
	const plain = await shown({ zip: Array.from(zipSync({ ...onceEntries, 'session.json': strToU8(JSON.stringify(crafted)) })) });
	h.check(plain.length === 4 && plain.every((/** @type {any} */ p) => p[0] === 1 && !p[1]), 'missing pictures: the objects open in a plain colour ' + JSON.stringify(plain));

	await h.finish(browser);
});
