// card ai-paint-rule: PAINT BY RULE (edges, cavity, top) on the 1.75 paint layer, for the connected AI
// (set_look {action: "paint"} through a real connector tab and a fake relay) and for a person (the UV editor's
// Paint panel row). Asserted on PIXELS and colours, on the painter and on a second peer:
//   1. AI, a map: edges on a box-unwrapped textured slab paint red near its edges only (not the face middles),
//      ONE undo step, B has the same committed map (its bytes) and red share, undo takes it back on both.
//   2. AI, vertex colours: top on a plain box (overlapping UVs) paints the up-facing corners green only, B the same.
//   3. AI refusals and "nothing painted": unknown rule, no colour, roughness on a mesh with no usable UVs, cavity on a
//      box (no inner edges): an answer that says why, and no undo step.
//   4. the person: Paint by rule ▸ Top in the panel paints the selected object, one undo step.
// Run: APP_URL='https://localhost:7435/' node tests/e2e/paint-rule.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const undoDepth = (peer) => peer.page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((v) => r(v.length))()));
const undo = (peer) => peer.page.evaluate(() => window.__tp.test.v1.history.undo());
/** the committed colour map (its data URL: the same bytes on every peer once the commit has landed) */
const urlOf = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g?.getObjectByProperty('uuid', uuid)?.material?.userData?.mapDataUrl ?? null;
	}, uuid);
const sized = (u) => (u ? u.slice(0, 22) + '..' + u.length : String(u));
/** share of the colour map's pixels that are red (painted) */
const redShare = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		const img = o?.material?.map?.image;
		if (!img || !img.width) return -1;
		const c = document.createElement('canvas');
		c.width = img.width;
		c.height = img.height;
		const ctx = c.getContext('2d');
		ctx.drawImage(img, 0, 0);
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let red = 0;
		for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) red++;
		return red / (d.length / 4);
	}, uuid);
/** the vertex colours per corner, rounded, and how many corners are green */
const coloursOf = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', uuid);
		const geo = o?.geometry;
		const col = geo?.attributes?.color;
		if (!col) return { key: null, green: 0, corners: 0 };
		const idx = geo.index;
		const n = idx ? idx.count : col.count;
		const out = [];
		let green = 0;
		for (let i = 0; i < n; i++) {
			const j = idx ? idx.getX(i) : i;
			const r = col.getX(j), gg = col.getY(j), b = col.getZ(j);
			if (gg > 0.9 && r < 0.1 && b < 0.1) green++;
			out.push(Math.round(r * 100), Math.round(gg * 100), Math.round(b * 100));
		}
		return { key: out.join(','), green, corners: n, vertexColors: !!o.material?.vertexColors };
	}, uuid);

const agentDir = path.join(__dirname, '../../tools/agent');

h.run(async () => {
	// the agent package's own listing: set_look {action: "paint"} resolves to the tab's paint_by_rule
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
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
	const raw = async (tool, args = {}, scope = 'edit') => {
		const id = 'p' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, 60000);
	};
	const call = async (tool, args = {}) => {
		const a = await raw(tool, args);
		return a?.result ?? a;
	};
	/** a family call as the agent package sends it: resolved to the fine tool, then to the tab */
	const family = async (name, args) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		if (r && r.error) return { error: r.error };
		return call(r ? r.tool : name, r ? r.args : args);
	};
	const paint = (args) => family('set_look', { action: 'paint', ...args });
	h.check(catalog.connector.tools.some((t) => t.name === 'set_look'), 'set_look is in the connector listing');
	h.check(JSON.stringify(resolveFamilyCall(catalog.connector.families, 'set_look', { action: 'paint', rule: 'top' })) === '{"tool":"paint_by_rule","args":{"rule":"top"}}', 'set_look {paint} resolves to paint_by_rule');
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Plain', position: [-2, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Slab', position: [1, 0.5, 0], params: [2, 1, 1] }
		]
	});
	const [plain, slab] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!plain && !!slab, `two boxes (${short(made)})`);
	const tex = (await call('set_material', { objects: [slab], pattern: { name: 'checker', size: 64 } }))?.updated?.[0];
	h.check(tex?.ok, `the slab gets a texture (${short(tex)})`);
	const unwrapped = (await call('uv_unwrap', { objects: [slab], method: 'box' }))?.updated?.[0];
	h.check(unwrapped?.ok, `the slab is box-unwrapped (${short(unwrapped)})`);
	// the painter is a lazy chunk (the test facade loads it); the suite's hash reader needs it on both pages
	await h.eventually(() => B.page.evaluate(() => !!window.__tp.test.v1.meshPaint), (x) => x, 'B has the painter loaded', 30000);

	// ---- 1. edges on a map -----------------------------------------------------------------------------------------
	console.log('\n=== 1. AI: edges on a textured, unwrapped slab ===');
	const url0 = await urlOf(A, slab);
	const d0 = await undoDepth(A);
	const edges = await paint({ object: slab, rule: 'edges', color: '#ff0000', width: 0.1, hardness: 1 });
	h.check(edges?.ok === true && edges.mode === 'map' && edges.edges === 12 && edges.painted > 0, `edges: a map, 12 outer edges, texels painted (${short(edges)})`);
	h.check((await undoDepth(A)) === d0 + 1, 'one undo step');
	const share = await redShare(A, slab);
	h.check(share > 0.02 && share < 0.6, `red near the edges only, not the whole map (${share.toFixed(3)})`);
	const url1 = await urlOf(A, slab);
	h.check(!!url1 && url1 !== url0, `A: a new map was committed (${sized(url0)} -> ${sized(url1)})`);
	await h.eventually(() => urlOf(B, slab), (x) => x === url1, '1. B has exactly the committed map', 20000);
	await h.eventually(() => redShare(B, slab), (x) => Math.abs(x - share) < 0.02, '1. B shows the same red share', 20000);
	await undo(A);
	await h.eventually(() => urlOf(A, slab), (x) => x === url0, '1. undo: A is back to the map before', 15000);
	await h.eventually(() => urlOf(B, slab), (x) => x === url0, '1. undo: B is back too', 20000);
	await h.eventually(() => redShare(B, slab), (x) => x >= 0 && x < 0.001, '1. undo: no red left on B', 20000);

	// ---- 2. top on vertex colours ----------------------------------------------------------------------------------
	console.log('\n=== 2. AI: top on a plain box (vertex colours) ===');
	const d1 = await undoDepth(A);
	const top = await paint({ object: plain, rule: 'top', color: 'lime' });
	h.check(top?.ok === true && top.mode === 'vertex colours' && top.painted > 0, `top: vertex colours (${short(top)})`);
	h.check((await undoDepth(A)) === d1 + 1, 'one undo step');
	const cA = await coloursOf(A, plain);
	h.check(cA.vertexColors && cA.green > 0 && cA.green < cA.corners, `only the up-facing corners are green (${cA.green} of ${cA.corners})`);
	await h.eventually(() => coloursOf(B, plain), (c) => c.key === cA.key, '2. B has the same corner colours', 20000);

	// ---- 3. refusals and nothing painted ---------------------------------------------------------------------------
	console.log('\n=== 3. refusals ===');
	const d2 = await undoDepth(A);
	const bad = await paint({ object: slab, rule: 'rust', color: '#ff0000' });
	h.check(/rule/.test(String(bad?.error?.message ?? bad?.error ?? '')), `an unknown rule says which exist (${short(bad)})`);
	const noColour = await paint({ object: slab, rule: 'edges' });
	h.check(/color/.test(String(noColour?.error?.message ?? noColour?.error ?? '')), `no colour is asked for (${short(noColour)})`);
	const rough = await paint({ object: plain, rule: 'top', channel: 'roughness', value: 0.2 });
	h.check(/UV/.test(String(rough?.error?.message ?? rough?.error ?? '')), `roughness on a mesh without usable UVs says why (${short(rough)})`);
	const cavity = await paint({ object: slab, rule: 'cavity', color: '#ff0000' });
	h.check(cavity?.ok === true && cavity.painted === 0 && /inner edges/.test(cavity.note ?? ''), `cavity on a box: nothing, and why (${short(cavity)})`);
	h.check((await undoDepth(A)) === d2, 'no undo step for any of them');

	// ---- 4. the person's panel -------------------------------------------------------------------------------------
	console.log('\n=== 4. the panel: Paint by rule > Top ===');
	await A.page.evaluate((uuid) => {
		const w = window.__tp.test.v1;
		w.objectActions.selectObject(uuid);
		w.uvEditorClose.set(false);
		w.bottomDock.activateDock('uv');
		w.uvEditor.uvTool.set('paint');
		const p = w.meshPaintPrefs;
		p.paintChannel.set('color');
		p.paintOpacity.set(1);
		p.paintErase.set(false);
		w.uvEditor.uvBrushColor.set('#ff0000');
	}, slab);
	await A.page.waitForSelector('#paint-rule button[data-rule="top"]', { timeout: 60000 }).catch(() => {});
	const titled = await A.page.evaluate(() => [...document.querySelectorAll('#paint-rule button')].map((b) => !!b.getAttribute('title')));
	h.check(titled.length === 3 && titled.every(Boolean), `three rule buttons, each with a tooltip (${short(titled)})`);
	const d3 = await undoDepth(A);
	const before = await urlOf(A, slab);
	await A.page.locator('#paint-rule button[data-rule="top"]').click();
	await h.eventually(() => undoDepth(A), (n) => n === d3 + 1, '4. one undo step from the panel', 15000);
	const after = await urlOf(A, slab);
	h.check(!!after && after !== before, '4. a new map was committed');
	await h.eventually(() => urlOf(B, slab), (x) => x === after, '4. B has the panel paint', 20000);
	await h.eventually(() => redShare(B, slab), (x) => x > 0.05, '4. B shows red on the top', 20000);

	await h.finish(browser);
});
