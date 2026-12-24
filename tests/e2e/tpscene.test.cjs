// Roadmap #9 B3: the .tpscene format — session bundle + include-checkboxes
// (assets/packs/flow) + pack restore with item-id remap, and the Sidebar
// export-settings cog UI (Scene primary, JSON demoted).
const h = require('./helpers.cjs');
const { unzipSync, strFromU8 } = require('fflate');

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
	const once = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.commandsHandler.sceneCommand('/clear all');
		await wait(300);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = 64;
		const ctx = canvas.getContext('2d');
		for (let i = 0; i < 256; i++) {
			ctx.fillStyle = 'rgb(200,' + ((i * 37) % 60) + ',' + ((i * 91) % 60) + ')';
			ctx.fillRect((i % 16) * 4, (i >> 4) * 4, 4, 4);
		}
		const url = canvas.toDataURL('image/png');
		for (let i = 0; i < 4; i++) s.commandsHandler.sceneCommand('/create box');
		await wait(300);
		for (const o of g.children) s.materialsHandler.applyMap(o, url);
		await wait(800);
		const payload = s.sessions.buildSessionPayload('shared');
		const zip = Array.from(await s.sessions.exportSessionZip(payload, { assets: true, packs: false, flow: true }));
		const saved = await s.sessions.persistSession(payload);
		return { url, zip, objects: g.children.length, id: saved?.id ?? null, live: payload.objects.every((/** @type {any} */ o) => o.images[0].url === url) };
	});
	const onceEntries = unzipSync(new Uint8Array(once.zip));
	const onceText = strFromU8(onceEntries['session.json']);
	const inFile = onceText.split(once.url).length - 1;
	h.check(once.objects === 4 && inFile === 1, 'a picture on ' + once.objects + ' objects is in the file once (' + inFile + ')');
	h.check(once.live, 'saving leaves the live payload with its own pictures');
	/** the red of the first pixel of every object's picture after a payload is loaded */
	const reds = (/** @type {{zip?: number[], id?: string}} */ from) =>
		A.page.evaluate(async (from) => {
			const s = window.__tp.test.v1;
			const payload = from.zip ? await s.sessions.readSessionZip(new Uint8Array(from.zip).buffer) : await s.sessions.getSession(from.id);
			await s.sessions.applySession(payload);
			await new Promise((r) => setTimeout(r, 1000));
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			return g.children.map((/** @type {any} */ o) => {
				const image = o.material?.map?.image;
				if (!image?.width) return null;
				const c = document.createElement('canvas');
				c.width = c.height = 1;
				const x = c.getContext('2d');
				x.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1);
				return [image.width, x.getImageData(0, 0, 1, 1).data[0], (o.material.userData?.mapDataUrl ?? '').length];
			});
		}, from);
	const whole = JSON.stringify(Array(4).fill([64, 200, once.url.length]));
	const fromFile = JSON.stringify(await reds({ zip: once.zip }));
	h.check(fromFile === whole, 'the opened file shows the picture on every object ' + fromFile);
	const fromStore = JSON.stringify(await reds({ id: once.id }));
	h.check(fromStore === whole, 'a stored session does as well ' + fromStore);
	// a file that names pictures it does not hold still opens: the objects come, in a plain colour
	const crafted = JSON.parse(onceText);
	crafted.sharedPictures = ['https://example.com/a.png'];
	crafted.objects[1].images[0].sharedPicture = 1e9;
	const plain = await reds({ zip: Array.from(zipSync({ ...onceEntries, 'session.json': strToU8(JSON.stringify(crafted)) })) });
	h.check(plain.length === 4 && plain.every((/** @type {any} */ p) => p?.[0] === 1), 'missing pictures: the objects open in a plain colour ' + JSON.stringify(plain));

	await h.finish(browser);
});
