// The small-fix batch of 24 Dec 2026, in the app (the pure halves: tests/unit/fixBatch2412.test.js).
//   1. a sky whose storage read timed out comes by itself, and is as bright as one that was there first (AO + bloom on)
//   2. an outline is gone when nothing is selected, also after a save that ran across the deselect
//   3. (the warning for a one-sided sheet facing down: build-with-code.test.cjs, it needs a connected agent); a search of several words finds what matches any
//   4. (wind and its question: tests/unit/windGate.test.js)
//   5. a Light Flicker node moves a light, and hands its own brightness back
//   6. group_objects: the pivot in the members' middle on both peers, and a wrong field makes nothing
const h = require('./helpers.cjs');

const GET = `(s) => { let v; s.subscribe((x) => (v = x))(); return v; }`;
const tool = (/** @type {any} */ page, /** @type {string} */ name, /** @type {any} */ args) =>
	page.evaluate((/** @type {any} */ [n, a]) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool(n, a, { physics: true, person: true }), [name, args]);

/** an even sky of radiance 8 as .hdr bytes, put in the library; `salt` makes another file of the same picture */
const addSky = (/** @type {any} */ page, /** @type {number} */ salt) =>
	page.evaluate(async (/** @type {number} */ n) => {
		const st = /** @type {any} */ (window).__tp.test.v1;
		const head = new TextEncoder().encode('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 128 +X 256\n');
		const bytes = new Uint8Array(head.length + 256 * 128 * 4 + n);
		bytes.set(head);
		for (let i = head.length; i < head.length + 256 * 128 * 4; i += 4) bytes.set([128, 128, 128, 132], i);
		const item = await st.explorer.addItemFromBytes(bytes.buffer, 'even-' + n + '.hdr', null, { imported: true, kind: 'hdri' });
		return item.hash;
	}, salt);
const useSky = (/** @type {any} */ page, /** @type {string} */ hash) =>
	page.evaluate((/** @type {string} */ x) => {
		const e = /** @type {any} */ (window).__tp.test.v1.environment;
		e.editEnvSky({ hdri: { src: 'hash:' + x, name: 'even.hdr' } });
		e.environment.update((/** @type {any} */ s) => ({ ...s, exposure: 0.1 }));
		e.applyEnvironment();
	}, hash);
const status = (/** @type {any} */ page) => page.evaluate(`(${GET})(window.__tp.test.v1.hdriStores.hdriStatus)`);
const chain = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__postDebug());
/** the middle grey of a piece of sky no card or bar covers, 0..255 */
async function skyLight(/** @type {any} */ page) {
	await page.waitForTimeout(700);
	const png = await page.screenshot({ clip: { x: 120, y: 420, width: 120, height: 60 } });
	return page.evaluate(async (/** @type {string} */ b64) => {
		const img = new Image();
		img.src = 'data:image/png;base64,' + b64;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.width; c.height = img.height;
		const x = /** @type {any} */ (c.getContext('2d'));
		x.drawImage(img, 0, 0);
		const d = x.getImageData(0, 0, c.width, c.height).data;
		const v = [];
		for (let i = 0; i < d.length; i += 4) v.push(d[i + 1]);
		return v.sort((a, b) => a - b)[v.length >> 1];
	}, png.toString('base64'));
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const opts = { context: { viewport: { width: 1280, height: 720 } } };
	const [A, B] = await Promise.all([h.setupPage(browser, 'A', opts), h.setupPage(browser, 'B', opts)]);
	const p = A.page;
	await h.connect(B, A);

	console.log('\n=== 6. group_objects ===');
	const made = await tool(p, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Lantern body', position: [-4, 1, 0] }, { kind: 'primitive', primitive: 'Box', name: 'Lantern top', position: [-3, 2, 0] }] });
	const ids = made.created.map((/** @type {any} */ c) => c.uuid);
	const count = () => p.evaluate(`(${GET})(window.__tp.test.v1.objectsGroup).children.length`);
	const before = await count();
	const wrong = await tool(p, 'group_objects', { name: 'Lantern', members: ids });
	h.check(/"members"/.test(wrong.error ?? '') && /memberUuids/.test(wrong.error) && (await count()) === before, '6. a wrong field is refused by name and makes nothing: ' + JSON.stringify(wrong).slice(0, 200));
	const g = await tool(p, 'group_objects', { name: 'Lantern', memberUuids: ids });
	const where = (/** @type {any} */ page) =>
		page.evaluate(`(([group, ids]) => {
			const root = (${GET})(window.__tp.test.v1.objectsGroup);
			const at = (u) => { const o = root.getObjectByProperty('uuid', u); if (!o) return null; o.updateWorldMatrix(true, false); return [12, 13, 14].map((i) => Math.round(o.matrixWorld.elements[i] * 100) / 100); };
			return { group: at(group), members: ids.map(at) };
		})(${JSON.stringify([g.groupUuid, ids])})`);
	const want = { group: [-3.5, 1.5, 0], members: [[-4, 1, 0], [-3, 2, 0]] };
	const eq = (/** @type {any} */ w) => JSON.stringify(w) === JSON.stringify(want);
	h.check(eq(await where(p)), '6. the pivot is the members\' middle, nothing moved: ' + JSON.stringify(await where(p)));
	await h.eventually(() => where(B.page), eq, '6. the same on the peer', 20000);

	console.log('\n=== 5. Light Flicker ===');
	const lampMade = await tool(p, 'create_objects', { objects: [{ kind: 'light', light: 'point', name: 'Fire', position: [3, 1, 0] }] });
	const lamp = lampMade.created?.[0]?.uuid;
	h.check(!!lamp, '5. premise: a lamp: ' + JSON.stringify(lampMade).slice(0, 200));
	const lit = () => p.evaluate(`(() => { let l = null; (${GET})(window.__tp.test.v1.objectsGroup).getObjectByProperty('uuid', '${lamp}').traverse((o) => { if (o.isLight && !l) l = o; }); return l.intensity; })()`);
	const own = await lit();
	const node = await tool(p, 'create_flow_nodes', { graph: lamp, text: 'f = lightflicker {kind: "fire"}' });
	h.check(!node.error && !node.errors?.length, '5. the AI adds it by its type: ' + JSON.stringify(node).slice(0, 200));
	await p.waitForTimeout(500);
	const seen = [];
	for (let i = 0; i < 15; i++) { seen.push(await lit()); await p.waitForTimeout(120); }
	h.check(new Set(seen).size > 8 && Math.max(...seen) <= own + 1e-6 && Math.min(...seen) > own * 0.3 && Math.max(...seen) - Math.min(...seen) > own * 0.05, '5. the light wavers under its own ' + own + ': ' + Math.min(...seen).toFixed(2) + ' to ' + Math.max(...seen).toFixed(2));

	console.log('\n=== 3. asset search ===');
	const found = await tool(p, 'search_assets', { query: 'mannequin zebra neon', sources: ['kits'] });
	h.check(found.found >= 2, '3. several words find what matches any of them: ' + found.results?.map((/** @type {any} */ r) => r.name).join(', '));

	console.log('\n=== 2. the outline ===');
	// post on, so every frame is composed
	await p.evaluate(() => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		t.scenePost.addPostEffect('ao');
		t.scenePost.addPostEffect('bloom');
	});
	await h.eventually(() => chain(p), (c) => c.chain.some((/** @type {string} */ k) => /ao/.test(k)), 'premise: AO and bloom are in the chain', 30000);
	const imported = await p.evaluate(async () => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let g;
		t.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const had = new Set(g.children.map((/** @type {any} */ c) => c.uuid));
		const obj = 'o Tent\nv -1 0 -1\nv 1 0 -1\nv 1 0 1\nv -1 0 1\nv 0 2 0\nf 2 1 5\nf 3 2 5\nf 4 3 5\nf 1 4 5\nf 1 2 3 4\n';
		await t.fileHandler.importFile(new File([obj], 'tent.obj'), 'Tent', 'obj', [0, 0, 2]);
		for (let i = 0; i < 100; i++) {
			const o = g.children.find((/** @type {any} */ c) => !had.has(c.uuid));
			if (o) return o.uuid;
			await new Promise((r) => setTimeout(r, 100));
		}
		return null;
	});
	h.check(!!imported, '2. premise: a model file is imported');
	const mask = () => p.evaluate(() => /** @type {any} */ (window).__outlineMask().count);
	const select = (/** @type {string | null} */ u) => p.evaluate((/** @type {any} */ x) => /** @type {any} */ (window).__tp.test.v1.selectedObjects.set(x ? [x] : []), u);
	await select(imported);
	await h.eventually(mask, (n) => n > 0.001, '2. premise: the imported model is outlined while selected');
	// a save starts, the person deselects, the save ends: its restore must not give the outline back
	await p.evaluate(`(() => { const t = window.__tp.test.v1; window.__restore = t.editOverlays.parkEditOverlays((${GET})(t.objectsGroup)); })()`);
	await select(null);
	await p.waitForTimeout(400);
	await p.evaluate(() => /** @type {any} */ (window).__restore());
	await select(ids[0]);
	await p.waitForTimeout(400);
	await select(null);
	await h.eventually(mask, (n) => n === 0, '2. nothing selected, nothing in the outline\'s mask');
	// any other mesh that wears the layer (a copy made while its source was selected) is not drawn into the last picture
	await p.evaluate(`(() => { const t = window.__tp.test.v1; (${GET})(t.objectsGroup).getObjectByProperty('uuid', '${imported}').traverse((o) => { for (const l of t.editOverlays.outlineLayerList()) o.layers.enable(l); }); })()`);
	await select(ids[0]);
	await p.waitForTimeout(400);
	await select(null);
	await h.eventually(mask, (n) => n === 0, '2. a mesh left wearing the layer leaves no outline behind');

	console.log('\n=== 1. the sky ===');
	await p.evaluate(() => { const t = /** @type {any} */ (window).__tp.test.v1; t.commandsHandler.sceneCommand('/clear all'); t.hdriPrefs.hdriQuality.set('standard'); });
	const [late, first] = [await addSky(p, 1), await addSky(p, 2)];
	h.check((await chain(p)).composerBufferType === 1009, '1. premise: the effects are built at 8 bits before the sky');
	await p.evaluate(() => {
		const { idb } = /** @type {any} */ (window).__tp.test.v1;
		idb.debugTimeoutMs(300);
		/** @type {any} */ (window).__stall = setInterval(() => idb.debugForceNextTx('stall'), 2);
	});
	await useSky(p, late);
	const waiting = await h.eventually(() => status(p), (s) => s.retrying === true && s.state === 'loading', '1. a timed-out read says it is still loading, not lost', 20000);
	void waiting;
	await p.evaluate(() => {
		const { idb } = /** @type {any} */ (window).__tp.test.v1;
		clearInterval(/** @type {any} */ (window).__stall);
		idb.debugForceNextTx(null);
		idb.debugTimeoutMs(null);
	});
	await h.eventually(() => status(p), (s) => s.state === 'ready' && s.src === 'hash:' + late, '1. the sky comes by itself', 30000);
	h.check((await chain(p)).composerBufferType === 1016, '1. the frame is half float now');
	const lateLight = await skyLight(p);
	// the same picture with the effects built after the sky: the reference
	await p.evaluate(() => { const s = /** @type {any} */ (window).__tp.test.v1.scenePost; s.postStacks.update((/** @type {any} */ v) => ({ ...v, scene: { ...v.scene, effects: [] } })); });
	await useSky(p, first);
	await h.eventually(() => status(p), (s) => s.state === 'ready' && s.src === 'hash:' + first, '1. premise: the second sky is up', 30000);
	await p.evaluate(() => { const s = /** @type {any} */ (window).__tp.test.v1.scenePost; s.addPostEffect('ao'); s.addPostEffect('bloom'); });
	await h.eventually(() => chain(p), (c) => c.chain.some((/** @type {string} */ k) => /ao/.test(k)), '1. premise: AO is built after the sky', 30000);
	const firstLight = await skyLight(p);
	h.check(firstLight > 150, '1. premise: the bright sky is bright at exposure 0.1: ' + firstLight);
	h.check(Math.abs(lateLight - firstLight) <= 4, '1. a late sky is as bright as an early one: ' + lateLight + ' and ' + firstLight);
	await h.finish(browser);
});
