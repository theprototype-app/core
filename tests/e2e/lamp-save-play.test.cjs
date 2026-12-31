// A lamp a light node drives keeps the maker's own brightness through saves made while the game runs (#1474, #1482).
//   lamp 1 has a Light Switch that is off, lamp 2 a Light Flicker; both are made with brightness 3.
//   Play, the autosave twice, a file export that takes many frames, stop, reload, restore: 3 in every copy and after.
// The export is the row that is red without the hold: a model with KTX2 pictures stands before the lamps, the .glb writer
// waits for a file reader at each of them, and a node that writes meanwhile puts its level of that moment into the file.
const h = require('./helpers.cjs');
const { buildOptimizeFixtures } = require('./gltfOptimizeFixture.cjs');

const OWN = 3;
const GET = `(s) => { let v; s.subscribe((x) => (v = x))(); return v; }`;
const near = (/** @type {number} */ a) => Math.abs(a - OWN) < 1e-3;
const tool = (/** @type {any} */ page, /** @type {string} */ name, /** @type {any} */ args) =>
	page.evaluate((/** @type {any} */ [n, a]) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool(n, a, { physics: true, person: true }), [name, args]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const p = A.page;

	const { twin } = await buildOptimizeFixtures();
	const model = await p.evaluate(async (/** @type {number[]} */ bytes) => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		await t.autosave.clearSavedSession();
		return t.fileHandler.importFile(new File([new Uint8Array(bytes)], 'ball.glb'), 'ball', 'glb', [0, 1, -4]);
	}, twin);
	h.check(!!model, 'premise: a model with KTX2 pictures is in the scene');
	const made = await tool(p, 'create_objects', {
		objects: ['Switched', 'Fire'].map((name, i) => ({ kind: 'light', light: 'point', name, intensity: OWN, position: [i * 2, 1, 0] }))
	});
	const [switched, fire] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
	const lit = () =>
		p.evaluate(`(() => { const g = (${GET})(window.__tp.test.v1.objectsGroup); return ['Switched', 'Fire'].map((n) => { let l = null; g.getObjectByName(n)?.traverse((o) => { if (o.isLight && !l) l = o; }); return l ? l.intensity : -1; }); })()`);
	h.check(!!switched && !!fire && (await lit()).every(near), 'premise: two lamps of brightness 3: ' + JSON.stringify(await lit()));
	const nodes = [
		await tool(p, 'create_flow_nodes', { graph: switched, text: 's = lightswitch {on: false, fade: 0}' }),
		await tool(p, 'create_flow_nodes', { graph: fire, text: 'f = lightflicker {kind: "fire"}' })
	];
	h.check(nodes.every((n) => !n.error && !n.errors?.length), 'premise: a switch and a flicker: ' + JSON.stringify(nodes).slice(0, 240));

	await p.evaluate(() => /** @type {any} */ (window).__tp.test.v1.objectActions.setEditorMode('interact'));
	await h.eventually(lit, (v) => v[0] === 0 && v[1] > 0 && v[1] < OWN - 0.01, 'premise: in Play one lamp is off, the other wavers', 20000);

	const saved = () =>
		p.evaluate(async () => {
			const t = /** @type {any} */ (window).__tp.test.v1;
			await t.autosave.saveNow();
			const s = await t.idb.idbGet('latest');
			return { ts: s?.ts ?? 0, lights: (s?.lights ?? []).map((/** @type {any} */ l) => l.element?.object?.intensity) };
		});
	const one = await saved();
	await p.waitForTimeout(700);
	const two = await saved();
	console.log('autosaves', JSON.stringify([one, two]));
	h.check(one.ts > 0 && two.ts > one.ts, 'premise: the autosave wrote twice during Play');
	h.check([one, two].every((s) => s.lights.length === 2 && s.lights.every(near)), 'both autosaves hold both lamps at 3: ' + JSON.stringify([one.lights, two.lights]));

	const file = await p.evaluate(async (/** @type {string} */ get) => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		const roots = [...eval(get)(t.objectsGroup).children];
		// every file read takes 150 ms (big pictures, a slow phone), so frames run before the writer is at the lamps
		const real = FileReader.prototype.readAsArrayBuffer;
		let reads = 0;
		FileReader.prototype.readAsArrayBuffer = function (/** @type {Blob} */ blob) {
			reads++;
			setTimeout(() => real.call(this, blob), 150);
		};
		let frames = 0;
		let on = true;
		const count = () => { frames++; if (on) requestAnimationFrame(count); };
		requestAnimationFrame(count);
		/** @type {ArrayBuffer} */ let bytes;
		try {
			bytes = await t.fileHandler.gltfBytesFor(roots, { binary: true });
		} finally {
			on = false;
			FileReader.prototype.readAsArrayBuffer = real;
		}
		const j = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, new DataView(bytes).getUint32(12, true))));
		const order = roots.map((/** @type {any} */ o) => o.name);
		return { frames, reads, order, ktx2: (j.images ?? []).filter((/** @type {any} */ i) => i.mimeType === 'image/ktx2').length, lights: (j.extensions?.KHR_lights_punctual?.lights ?? []).map((/** @type {any} */ l) => l.intensity) };
	}, GET);
	h.check(file.frames >= 3 && file.ktx2 > 0 && file.order[0] === 'ball', 'premise: frames ran while the writer was at the pictures before the lamps: ' + JSON.stringify(file));
	h.check(file.lights.length === 2 && file.lights.every(near), 'the file has both lamps at 3: ' + JSON.stringify(file.lights));
	await h.eventually(lit, (v) => v[0] === 0 && v[1] < OWN - 0.01, 'the nodes drive the lamps again after it', 10000);

	await p.evaluate(() => /** @type {any} */ (window).__tp.test.v1.objectActions.setEditorMode('edit'));
	await p.waitForTimeout(500);
	await p.evaluate(async () => {
		const t = /** @type {any} */ (window).__tp.test.v1;
		await t.autosave.saveNow();
		t.autosave.autosaveEnabled.set(false);
	});
	await h.freshReload(A);
	await h.eventually(() => p.evaluate(`!!(${GET})(window.__tp.test.v1.autosave.restoreAvailable)`), (v) => v, 'premise: the restore offer is there after the reload', 20000);
	await p.evaluate(() => /** @type {any} */ (window).__tp.test.v1.autosave.restoreSnapshot());
	await h.eventually(lit, (v) => v[0] === 0 && v[1] > 0, 'the restored lamps are driven', 20000);
	// without its nodes a lamp shows what the scene holds for it
	const gone = [];
	for (const [i, graph] of [switched, fire].entries()) gone.push(await tool(p, 'update_flow_nodes', { graph, remove: (nodes[i].created ?? nodes[i].nodes ?? []).map((/** @type {any} */ n) => n.id ?? n) }));
	h.check(gone.every((g) => !g.error), 'premise: the nodes are taken out: ' + JSON.stringify(gone).slice(0, 240));
	await h.eventually(lit, (v) => v.every(near), 'after stop, reload and restore both lamps are 3 again', 10000);
	console.log('restored', JSON.stringify(await lit()));
	await h.finish(browser);
});
