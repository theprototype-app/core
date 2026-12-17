// bake-slot-shader: "Bake to texture" END TO END. The AI half runs through the agent bridge (a REAL MCP stdio client
// spawns `tools/agent/src/cli.js mcp <link>`, the host approves); every result is read back on the HOST page, and a
// second plain peer B checks the wire:
//   1  bake_shader is listed; a box with a UV ramp shader (red at u = 0, blue at u = 1) is baked: the box's OWN
//      material holds a 1024 px PNG whose left is red and right is blue; the shader stays on; B gets the same image
//   2  one undo step takes the bake back, one redo brings it back
//   3  refusals: an object with no shader, and a slot that does not exist, are skipped with a reason
//   4  the person's button: undo, then Inspector > Material > "Bake to texture" bakes the same image
//   5  detach (assign_shader null): the box draws its own material, which keeps the baked map
//   6  reload: the autosave restores the box with the baked map
// Run: APP_URL='https://localhost:<port>/' node tests/e2e/agent-shader-bake.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const RAMP = 'u = uv\ng = glsl {expression: "vec3(a.x, 0.0, 1.0 - a.x)", type: "vec3"}\nu -> g.a\nout = surface\ng -> out.albedo';
const short = (v) => JSON.stringify(v ?? null).slice(0, 240);

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-shader-bake passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/** the object's OWN material (the base under a whole-object shader) and what its map image is @param {any} page @param {string} uuid */
const ownMap = (page, uuid) =>
	page.evaluate(async (u) => {
		const T = window.__tp.test.v1;
		/** @type {any} */ let g;
		T.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const driven = !!T.shaderGraph.isShaderDriven(u);
		const own = (driven ? T.shaderGraph.baseMaterialOf(u) : null) ?? o.material;
		const url = own?.userData?.mapDataUrl ?? null;
		const out = { driven, drawsOwn: o.material === own, url: url ? url.slice(0, 22) + ':' + url.length : null, w: 0, left: null, right: null };
		if (!url) return out;
		const img = new Image();
		await new Promise((r, e) => ((img.onload = r), (img.onerror = e), (img.src = url)));
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = c.getContext('2d');
		ctx.drawImage(img, 0, 0);
		const at = (fx) => Array.from(ctx.getImageData(Math.floor(c.width * fx), c.height >> 1, 1, 1).data.slice(0, 3));
		return { ...out, w: c.width, left: at(0.1), right: at(0.9) };
	}, uuid);
const reddish = (rgb) => !!rgb && rgb[0] > 120 && rgb[2] < rgb[0] - 60;
const bluish = (rgb) => !!rgb && rgb[2] > 120 && rgb[0] < rgb[2] - 60;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const P = await h.setupPage(browser, 'B');
	await h.connect(P, A);
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	let crate = null;
	let plain = null;
	let baked = null;
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		h.check(tools.some((t) => t.name === 'bake_shader'), '1. bake_shader is listed');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		const made = json(await call(B.client, 'create_objects', { objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Plain', position: [2, 0.5, 0] }
		] }));
		[crate, plain] = (made?.created ?? []).map((c) => c.uuid);
		h.check(!!crate && !!plain, `premise: two boxes (${short(made)})`);
		const sh = json(await call(B.client, 'create_shader', { objects: [crate], text: RAMP }));
		h.check(sh?.created?.[0]?.ok === true, `premise: the ramp shader is kept (${short(sh)})`);
		await h.eventually(() => ownMap(A.page, crate), (s) => s?.driven, 'premise: the crate is shader-driven on the host', 20000);

		// ---- 1. bake through the agent -------------------------------------------------------------------
		console.log('\n=== 1. bake_shader ===');
		const res = json(await call(B.client, 'bake_shader', { objects: [crate] }));
		h.check(res?.updated?.[0]?.ok === true && res.updated[0].size === 1024, `1. baked at 1024 px (${short(res)})`);
		h.check(/one fixed view/.test(res?.note ?? ''), '1. the answer says the limits');
		const s1 = await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '1. the own material holds the image', 20000);
		h.check(/^data:image\/png;base64/.test(s1.url) && s1.w === 1024, `1. a 1024 px PNG (${short(s1)})`);
		h.check(reddish(s1.left) && bluish(s1.right), `1. red at u = 0.1, blue at u = 0.9 (${short([s1.left, s1.right])})`);
		h.check(s1.driven && !s1.drawsOwn, '1. the shader stays on');
		baked = s1.url;
		const onB = await h.eventually(() => ownMap(P.page, crate), (s) => s?.url === baked, '1. B has the same image', 20000);
		h.check(onB?.url === baked, '1. the bake reached the peer');

		// ---- 2. one undo step ----------------------------------------------------------------------------------
		console.log('\n=== 2. undo / redo ===');
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		const s2 = await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.url, '2. one undo takes the bake back', 10000);
		h.check(!s2.url && s2.driven, '2. undone: no map, the shader still on');
		await A.page.evaluate(() => window.__tp.test.v1.history.redo());
		const s2b = await h.eventually(() => ownMap(A.page, crate), (s) => s?.url === baked, '2. redo brings it back', 10000);
		h.check(s2b?.url === baked, '2. redone');

		// ---- 3. refusals ---------------------------------------------------------------------------------------
		console.log('\n=== 3. refusals ===');
		const none = json(await call(B.client, 'bake_shader', { objects: [plain] }));
		h.check(!none?.updated?.length && /No shader/.test(none?.skipped?.[0]?.reason ?? ''), `3. no shader: skipped with a reason (${short(none)})`);
		const noSlot = json(await call(B.client, 'bake_shader', { objects: [crate], slot: 'nope' }));
		h.check(!noSlot?.updated?.length && /slot/.test(noSlot?.skipped?.[0]?.reason ?? ''), `3. a missing slot: skipped (${short(noSlot)})`);
		h.check((await ownMap(A.page, plain))?.url === null, '3. the plain box is untouched');

		// ---- 4. the person's button ----------------------------------------------------------------------------
		console.log('\n=== 4. Inspector button ===');
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.url, '4. premise: undone again', 10000);
		await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), crate);
		await A.page.waitForTimeout(1000);
		await A.page.evaluate(() => {
			const heads = [...document.querySelectorAll('button .ui-section-label')];
			const mat = heads.find((b) => b.textContent.trim().startsWith('Material'));
			if (mat && !document.querySelector('#material-shader-note')) mat.click();
		});
		const button = A.page.locator('#material-bake-shader');
		await button.waitFor({ timeout: 15000 });
		h.check(/one fixed view/.test((await button.getAttribute('title')) ?? ''), '4. the button says the limits');
		await button.click();
		const s4 = await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '4. the button baked', 20000);
		h.check(s4.w === 1024 && reddish(s4.left) && bluish(s4.right), `4. the same ramp (${short(s4)})`);
		baked = s4.url;

		// ---- 5. detach ------------------------------------------------------------------------------------------
		console.log('\n=== 5. detach ===');
		const off = json(await call(B.client, 'assign_shader', { objects: [crate], shader: null }));
		h.check(off?.updated?.[0]?.ok === true, `5. the shader is taken off (${short(off)})`);
		const s5 = await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.driven, '5. the crate draws its own material', 20000);
		h.check(s5.drawsOwn && s5.url === baked, '5. ... which keeps the baked map');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}

	// ---- 6. reload ----------------------------------------------------------------------------------------------
	console.log('\n=== 6. reload ===');
	await A.page.evaluate(async () => {
		const m = await window.__tp.test.v1.load?.('autosave');
		await (m ?? window.__tp.test.v1.autosave).saveNow();
	});
	await A.page.reload();
	await A.page.waitForFunction(() => !!window.__tp?.test?.v1?.objectsGroup, null, { timeout: 60000 });
	await h.answerRestore(A, 'restore', 30000);
	const s6 = await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '6. the crate is back with a map', 60000);
	h.check(s6?.url === baked && !s6.driven && reddish(s6.left) && bluish(s6.right), `6. the baked map survived the reload (${short(s6)})`);

	await bounded(h.finish(browser), 30000);
});
