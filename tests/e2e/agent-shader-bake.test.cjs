// bake-slot-shader: "Bake to texture" END TO END. The AI half runs through the agent bridge (a REAL MCP stdio client
// spawns `tools/agent/src/cli.js mcp <link>`, the host approves); every result is read back on the HOST page, so the
// image crossed the wire from the agent's page:
//   1  bake_shader is listed; a box with a UV ramp shader (blue at u = 0, red at u = 1) is baked: the box's OWN
//      material holds a 1024 px image (webp/jpeg, like a picked map), blue on the left and red on the right; the shader stays on
//   2  the AI log has a line for it, and that line's Undo takes the bake back
//   3  refusals: an object with no shader, and a slot that does not exist, are skipped with a reason
//   3b one slot of a material list: only that slot gets the image; a slot without a shader is skipped
//   4  the person's button: Inspector > Material > "Bake to texture" (its title says the limits) bakes the same ramp;
//      one undo takes it back, one redo brings it back
//   5  detach (assign_shader null, after the person lets go of the box): the box draws its own material, which keeps
//      the baked map
//   6  reload: the autosave restores the box with the baked map and no shader
//   7  undo after a bake puts the OLD map back under a whole-object shader: own GLSL (whose compiled material holds
//      no map) and a graph (whose compiled copy remembers an older map)
//   8  shaders switched off on this device: the AI and the button refuse with the reason
//   9  own GLSL: refused before its first frame passed here; the bake draw is time-boxed and journaled like it, and a
//      block from it reaches the live material at once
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
		return { ...out, w: c.width, left: at(0.1), right: at(0.9), pngLen: c.toDataURL('image/png').length };
	}, uuid);
const reddish = (rgb) => !!rgb && rgb[0] > 120 && rgb[2] < rgb[0] - 60;
const bluish = (rgb) => !!rgb && rgb[2] > 120 && rgb[0] < rgb[2] - 60;
/** the ramp: blue at u = 0.1, red at u = 0.9 (the counterfactual, a mirrored image, fails both) */
const ramp = (s) => !!s && bluish(s.left) && reddish(s.right);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	let crate = null;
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
		const [c, plain] = (made?.created ?? []).map((x) => x.uuid);
		crate = c;
		h.check(!!crate && !!plain, `premise: two boxes (${short(made)})`);
		const sh = json(await call(B.client, 'create_shader', { objects: [crate], text: RAMP }));
		h.check(sh?.created?.[0]?.ok === true, `premise: the ramp shader is kept (${short(sh)})`);
		await h.eventually(() => ownMap(A.page, crate), (s) => s?.driven, 'premise: the crate is shader-driven on the host', 20000);
		h.check((await ownMap(A.page, crate))?.url === null, 'premise: the crate has no texture yet');

		// ---- 1. bake through the agent -------------------------------------------------------------------
		console.log('\n=== 1. bake_shader ===');
		const res = json(await call(B.client, 'bake_shader', { objects: [crate] }));
		h.check(res?.updated?.[0]?.ok === true && res.updated[0].size === 1024, `1. baked at 1024 px (${short(res)})`);
		h.check(/one fixed view/.test(res?.note ?? ''), '1. the answer says the limits');
		await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '1. the host: the own material holds the image', 20000);
		const s1 = await ownMap(A.page, crate);
		h.check(/^data:image\/(webp|jpeg);base64/.test(s1?.url ?? '') && s1.w === 1024, `1. a 1024 px compact image, not a PNG (${short(s1)})`);
		console.log('wire: 1024 px bake map = ' + (s1?.url ?? '').split(':').pop() + ' chars; the same pixels as PNG = ' + s1?.pngLen + ' chars');
		h.check(ramp(s1), `1. blue at u = 0.1, red at u = 0.9 (${short([s1?.left, s1?.right])})`);
		h.check(s1?.driven && !s1.drawsOwn, '1. the shader stays on');

		// ---- 2. the AI log line and its Undo ---------------------------------------------------------------------
		console.log('\n=== 2. AI log Undo ===');
		await h.eventually(
			() => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.agentLog.agentLog.subscribe((v) => r(JSON.parse(JSON.stringify(v ?? []))))())),
			(log) => log.some((e) => e.tool === 'bake_shader' && e.ok !== false),
			'2. the AI log has a bake_shader line',
			20000
		);
		const line = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.agentLog.agentLog.subscribe((v) => r(JSON.parse(JSON.stringify((v ?? []).find((e) => e.tool === 'bake_shader' && e.ok !== false) ?? null))))()));
		h.check(/baked a shader into the texture of 1 object/.test(line?.text ?? ''), `2. the line says what happened (${short(line?.text)})`);
		await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), line);
		await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.url, '2. Undo on that line takes the bake back', 20000);
		h.check((await ownMap(A.page, crate))?.driven === true, '2. ... and leaves the shader on');

		// ---- 3. refusals ---------------------------------------------------------------------------------------
		console.log('\n=== 3. refusals ===');
		const none = json(await call(B.client, 'bake_shader', { objects: [plain] }));
		h.check(!none?.updated?.length && /No shader/.test(none?.skipped?.[0]?.reason ?? ''), `3. no shader: skipped with a reason (${short(none)})`);
		const noSlot = json(await call(B.client, 'bake_shader', { objects: [crate], slot: 'nope' }));
		h.check(!noSlot?.updated?.length && /slot/.test(noSlot?.skipped?.[0]?.reason ?? ''), `3. a missing slot: skipped (${short(noSlot)})`);
		h.check((await ownMap(A.page, plain))?.url === null && (await ownMap(A.page, crate))?.url === null, '3. nothing was written');

		// ---- 3b. one slot of a material list ----------------------------------------------------------------
		console.log('\n=== 3b. one slot ===');
		const duoMade = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Duo', position: [-2, 0.5, 0] }] }));
		const duo = duoMade?.created?.[0]?.uuid;
		const split = json(await call(B.client, 'set_material', { objects: [duo], faces: { normal: 'top' }, color: '#ffffff' }));
		const slotsOf = () =>
			A.page.evaluate((u) => {
				const T = window.__tp.test.v1;
				/** @type {any} */ let g;
				T.objectsGroup.subscribe((x) => (g = x))();
				const o = g?.getObjectByProperty('uuid', u);
				return o ? T.materialsHandler.materialsOf(o).map((m) => (m?.userData?.mapDataUrl ? m.userData.mapDataUrl.length : 0)) : null;
			}, duo);
		await h.eventually(slotsOf, (l) => Array.isArray(l) && l.length === 2, `3b. premise: the box has two slots (${short(split)})`, 20000);
		const slotShader = json(await call(B.client, 'create_shader', { objects: [duo], slot: 1, text: RAMP }));
		h.check(slotShader?.created?.[0]?.ok === true, `3b. premise: slot 1 has its own shader (${short(slotShader)})`);
		const one = json(await call(B.client, 'bake_shader', { objects: [duo], slot: 1, size: 256 }));
		h.check(one?.updated?.[0]?.ok === true && one.updated[0].slot === 1 && one.updated[0].size === 256, `3b. slot 1 baked at 256 px (${short(one)})`);
		await h.eventually(slotsOf, (l) => !!l && l[1] > 0, '3b. slot 1 holds the image', 20000);
		h.check((await slotsOf())?.[0] === 0, '3b. slot 0 is untouched');
		const zero = json(await call(B.client, 'bake_shader', { objects: [duo], slot: 0 }));
		h.check(!zero?.updated?.length && /No shader/.test(zero?.skipped?.[0]?.reason ?? ''), `3b. slot 0 has no shader: skipped (${short(zero)})`);

		// ---- 4. the person's button, one undo step -------------------------------------------------------------
		console.log('\n=== 4. Inspector button ===');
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
		await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '4. the button baked', 20000);
		const s4 = await ownMap(A.page, crate);
		h.check(s4?.w === 1024 && ramp(s4) && s4.driven, `4. the same ramp, the shader still on (${short(s4)})`);
		baked = s4?.url;
		await A.page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.url, '4. one undo takes the bake back', 10000);
		h.check((await ownMap(A.page, crate))?.driven === true, '4. ... and the shader is still on');
		await A.page.evaluate(() => window.__tp.test.v1.history.redo());
		await h.eventually(() => ownMap(A.page, crate), (s) => s?.url === baked, '4. one redo brings it back', 10000);

		// ---- 5. detach ------------------------------------------------------------------------------------------
		console.log('\n=== 5. detach ===');
		await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject()); // the person lets go (lock)
		await A.page.waitForTimeout(1500);
		const off = json(await call(B.client, 'assign_shader', { objects: [crate], shader: null }));
		h.check(off?.updated?.[0]?.ok === true, `5. the shader is taken off (${short(off)})`);
		await h.eventually(() => ownMap(A.page, crate), (s) => s && !s.driven, '5. the crate draws its own material', 20000);
		const s5 = await ownMap(A.page, crate);
		h.check(s5?.drawsOwn && s5.url === baked && ramp(s5), `5. ... which keeps the baked map (${short(s5)})`);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}

	// ---- 6. reload ----------------------------------------------------------------------------------------------
	console.log('\n=== 6. reload ===');
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await A.page.reload();
	await A.page.waitForFunction(() => !!window.__tp?.test?.v1?.objectsGroup, null, { timeout: 60000 });
	await h.answerRestore(A, 'restore', 30000);
	await h.eventually(() => ownMap(A.page, crate), (s) => !!s?.url, '6. the crate is back with a map', 60000);
	const s6 = await ownMap(A.page, crate);
	h.check(s6?.url === baked && !s6.driven && ramp(s6), `6. the baked map survived the reload, no shader (${short(s6)})`);

	// ---- 7-9 run on the host's own AI path (executeAiTool): the same bake_shader, no bridge needed -----------
	const exec = (tool, args) => A.page.evaluate(([x, a]) => window.__tp.test.v1.aiTools.executeAiTool(x, a), [tool, args]);
	const mkBox = async (name, x) => {
		const r = await exec('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 2] }] });
		const id = r?.created?.[0]?.uuid;
		if (!id) throw new Error('create_objects: ' + short(r));
		return id;
	};
	/** a plain colour map set the way the map picker sets one (one undo step) */
	const paint = (uuid, css) =>
		A.page.evaluate(async ([u, c]) => {
			const cv = document.createElement('canvas');
			cv.width = cv.height = 64;
			const ctx = cv.getContext('2d');
			ctx.fillStyle = c;
			ctx.fillRect(0, 0, 64, 64);
			const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
			return window.__tp.test.v1.materialsHandler.setObjectsTexture([u], blob, 0);
		}, [uuid, css]);
	const CODE = {
		use: true,
		vertex: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }\n',
		fragment: 'varying vec2 vUv;\nvoid main() { gl_FragColor = vec4(vUv.x, 0.0, 1.0 - vUv.x, 1.0); }\n',
		uniforms: {}
	};
	const setCode = (uuid) => A.page.evaluate(([u, c]) => window.__tp.test.v1.shaderGraph.setShaderGraphFor(u, { nodes: [], edges: [], code: c }), [uuid, CODE]);
	const codeState = (uuid) =>
		A.page.evaluate((u) => {
			const T = window.__tp.test.v1;
			const m = T.shaderGraph.shaderProductOf(u);
			/** @type {any} */ let blocked;
			T.shaderCodeGuard.shaderCodeBlocked.subscribe((v) => (blocked = v))();
			const hash = m?.userData?.shaderCodeHash ?? null;
			return {
				hash,
				firstFrameMs: m?.userData?.shaderCodeFirstFrameMs ?? null,
				blocked: hash ? blocked?.[hash] ?? '' : '',
				journal: JSON.parse(localStorage.getItem('shaderCodeJournal') || '[]').includes(hash)
			};
		}, uuid);
	const undo = () => A.page.evaluate(() => window.__tp.test.v1.history.undo());
	// by pixel: ownMap's url is a prefix + length, the same for two flat 64 px images
	const greenMap = (st) => !!st?.left && st.w === 64 && st.left[1] > 200 && st.left[0] < 60 && st.left[2] < 60;
	const yellowMap = (st) => !!st?.left && st.w === 64 && st.left[0] > 200 && st.left[1] > 200 && st.left[2] < 60;

	// ---- 7. undo puts the OLD map back under a whole-object shader (code, then graph) ------------------------
	console.log('\n=== 7. undo restores the old map ===');
	const coded = await mkBox('Coded', -2);
	await paint(coded, '#00ff00');
	await h.eventually(() => ownMap(A.page, coded), greenMap, '7. premise: the code box has a green map', 20000);
	await setCode(coded);
	await h.eventually(() => codeState(coded), (c) => Number.isFinite(c?.firstFrameMs), '7. premise: the code shader drew its first frame here', 30000);
	const b7 = await exec('bake_shader', { objects: [coded] });
	h.check(b7?.updated?.[0]?.ok === true, `7. own GLSL bakes once its first frame passed (${short(b7)})`);
	await h.eventually(() => ownMap(A.page, coded), (s) => s?.w === 1024, '7. the bake replaced the map', 20000);
	h.check(ramp(await ownMap(A.page, coded)), '7. the code ramp is in the image');
	const c7 = await codeState(coded);
	h.check(!c7.journal && !c7.blocked, `7. the guarded draw left the journal clear and the code unblocked (${short(c7)})`);
	await undo();
	await h.eventually(() => ownMap(A.page, coded), greenMap, '7. code shader: undo puts the green map back (not none)', 10000);

	const graphed = await mkBox('Graphed', -4);
	await paint(graphed, '#00ff00');
	await h.eventually(() => ownMap(A.page, graphed), greenMap, '7. premise: the graph box has a green map', 20000);
	const sh7 = await exec('create_shader', { objects: [graphed], text: RAMP });
	h.check(sh7?.created?.[0]?.ok === true, `7. premise: the graph box has the ramp (${short(sh7)})`);
	await h.eventually(() => ownMap(A.page, graphed), (s) => s?.driven, '7. premise: the graph box is shader-driven', 20000);
	// a map set AFTER the compile: the compiled copy still remembers the green one
	await paint(graphed, '#ffff00');
	await h.eventually(() => ownMap(A.page, graphed), yellowMap, '7. premise: a yellow map under the graph shader', 20000);
	const g7 = await exec('bake_shader', { objects: [graphed] });
	h.check(g7?.updated?.[0]?.ok === true, `7. the graph box bakes (${short(g7)})`);
	await h.eventually(() => ownMap(A.page, graphed), (s) => s?.w === 1024, '7. the bake replaced the yellow map', 20000);
	await undo();
	await h.eventually(() => ownMap(A.page, graphed), yellowMap, '7. graph shader: undo puts the yellow map back (not the green one)', 10000);

	// ---- 8. shaders switched off on this device: no bake, from the AI or the button ---------------------------
	console.log('\n=== 8. shaders off here ===');
	await A.page.evaluate(() => window.__tp.test.v1.viewportOverrides.setRenderLayer('shaders', false));
	try {
		const off8 = await exec('bake_shader', { objects: [graphed] });
		h.check(!off8?.updated?.length && /switched off on this device/.test(off8?.skipped?.[0]?.reason ?? ''), `8. AI: refused with the reason (${short(off8)})`);
		await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), graphed);
		await A.page.waitForTimeout(1000);
		const btn = A.page.locator('#material-bake-shader');
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			await h.eventually(() => h.toastShown(A.page, /switched off on this device/), (v) => v, '8. button: the toast says shaders are off here', 10000);
		} else h.check(true, '8. button: not offered while shaders are off here');
		h.check(yellowMap(await ownMap(A.page, graphed)), '8. nothing was written');
		await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	} finally {
		await A.page.evaluate(() => window.__tp.test.v1.viewportOverrides.setRenderLayer('shaders', true));
	}

	// ---- 9. own GLSL: no bake before its first frame passed; the bake draw itself is time-boxed -----------------
	console.log('\n=== 9. first-frame guard ===');
	const fresh = await mkBox('Fresh', -6);
	/** @type {string | null} */
	let codeHash = null;
	await A.page.evaluate(() => {
		const g = window.__tp.test.v1.shaderCodeGuard.shaderCodeGuardForTest;
		g.setFirstFrameMs(120000);
		g.setFenceStuck(true);
	});
	try {
		await setCode(fresh);
		await h.eventually(() => codeState(fresh), (c) => !!c?.hash, '9. premise: the code is installed, its first frame still open', 30000);
		const early = await exec('bake_shader', { objects: [fresh] });
		h.check(!early?.updated?.length && /not drawn on this device yet/.test(early?.skipped?.[0]?.reason ?? ''), `9. before the first frame passed: refused (${short(early)})`);
		await A.page.evaluate(() => window.__tp.test.v1.shaderCodeGuard.shaderCodeGuardForTest.setFenceStuck(false));
		await h.eventually(() => codeState(fresh), (c) => Number.isFinite(c?.firstFrameMs), '9. premise: the first frame passes', 30000);
		// a bake draw past the box counts like a first frame past it: refused, and the code is blocked here
		await A.page.evaluate(() => window.__tp.test.v1.shaderCodeGuard.shaderCodeGuardForTest.setFirstFrameMs(0));
		codeHash = (await codeState(fresh)).hash;
		const slow = await exec('bake_shader', { objects: [fresh] });
		h.check(!slow?.updated?.length && /took more than/.test(slow?.skipped?.[0]?.reason ?? ''), `9. a bake draw past the box: refused (${short(slow)})`);
		const c9 = await A.page.evaluate((hash) => {
			/** @type {any} */ let blocked;
			window.__tp.test.v1.shaderCodeGuard.shaderCodeBlocked.subscribe((v) => (blocked = v))();
			return { blocked: blocked?.[hash] ?? '', journal: JSON.parse(localStorage.getItem('shaderCodeJournal') || '[]').includes(hash) };
		}, codeHash);
		h.check(!!c9.blocked && !c9.journal, `9. ... the code is blocked on this device, the journal clear (${short(c9)})`);
		h.check((await ownMap(A.page, fresh))?.url === null, '9. nothing was written');
		// the block reaches the live material at once: it stops drawing the code without waiting for another compile
		await h.eventually(() => codeState(fresh), (c) => c?.hash !== codeHash, '9. ... and the object stops drawing the blocked code now', 15000);
	} finally {
		await A.page.evaluate(async (hash) => {
			const T = window.__tp.test.v1;
			T.shaderCodeGuard.shaderCodeGuardForTest.setFenceStuck(false);
			T.shaderCodeGuard.shaderCodeGuardForTest.setFirstFrameMs(6000);
			if (hash) T.shaderCodeGuard.retryShaderCode(hash);
		}, codeHash);
	}

	await bounded(h.finish(browser), 30000);
});
