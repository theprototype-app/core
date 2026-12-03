// Roadmap 108 M2 (lane 108-shaders) — SHADER AUTHORING through a real connector tab (fake relay), a second tab B and,
// when given, peers on older BUILT releases: OLD_APP_URL (v1.84.0) and BASE_APP_URL (the 1.88 candidate, this lane's
// base without it). Nothing here asserts on a scene frame, so every page stops drawing once it has the scene (the
// 206b94a5 pattern); the preview sphere is drawn into a render target of its own, which needs no frame.
//   1. a graph the graphics driver refuses (a GLSL expression the static check passes and the driver does not): refused,
//      and the object is as it was in every tab (same document, same material); edit_shader the same; a good one lands.
//   2. a scene-wide graph asks with the Allow / Deny card on create and on edit, and own GLSL as the default too; Deny
//      changes nothing anywhere; a refused scene graph asks nothing at all.
//   3. own GLSL by tool (shader_code): the app gate refuses a # line; good code passes the worker test and is kept; what
//      B and the older peers draw; use false goes back.
//   4. a node type an older peer does not know (written as a newer peer would): what every peer draws, and that no peer
//      loops on errors (console errors counted over a few seconds).
//   5. the picture (preview_shader): square at the asked size, the sphere and its colour in it, none of a sheet laid
//      over the whole tab; shader_glsl reads the GLSL as data under a look-only grant; preview_shader is not a read.
//   6. the person's Preview tab in the Shader editor draws the sphere.
//   7. the time box (a driver that never finishes) and a real context loss during the compile: refused, nothing written.
//   8. pacing: at most 10 compiles a minute per app, and a paced call writes nothing.
//   9. 107b-int-3 (claude:9's condition on 108-shaders): a PEER (A's own editor, no app, no sandbox) sends a post graph
//      whose GLSL fails the static check, then one the driver refuses: every receiving tab refuses it or draws no post
//      for it, keeps drawing, and does not loop on errors (console errors counted, frames counted while it draws).
// Run: APP_URL='https://localhost:7445/' OLD_APP_URL='https://localhost:7446/' BASE_APP_URL='https://localhost:7447/' \
//      E2E_CHROMIUM_EXTRA_ARGS=--disable-features=WebRtcHideLocalIpsWithMdns node tests/e2e/connector-shaders-108.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OLD_URL = process.env.OLD_APP_URL;
const BASE_URL = process.env.BASE_APP_URL;

/** what a peer holds for one key, and what the object wears */
const stateOn = (peer, key, uuid = key) =>
	peer.page.evaluate(
		({ key, uuid }) => {
			const T = window.__tp.test.v1;
			let graphs, errors, g;
			T.shaderGraph.shaderGraphs.subscribe((v) => (graphs = v))();
			T.shaderGraph.shaderErrors.subscribe((v) => (errors = v))();
			T.objectsGroup.subscribe((x) => (g = x))();
			const doc = graphs?.[key] ?? null;
			const o = uuid ? g?.getObjectByProperty('uuid', uuid) : null;
			const m = o && !Array.isArray(o.material) ? o.material : null;
			return {
				doc: doc ? JSON.stringify({ nodes: (doc.nodes ?? []).map((n) => [n.id, n.type, n.data]), edges: (doc.edges ?? []).map((e) => [e.source, e.target, e.targetHandle ?? null]), code: doc.code ?? null }) : null,
				use: doc?.code?.use === true,
				errors: errors?.[key] ?? [],
				material: m ? { uuid: m.uuid, type: m.type, injected: !!m.userData?.shaderUniforms && !m.userData?.shaderCodeHash, code: !!m.userData?.shaderCodeHash } : null
			};
		},
		{ key, uuid }
	);
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard?.pauseRendering?.('e2e: a data-only suite'));
/** pixels of an image (data URL) decoded in a page: size, magenta, the centre and a corner */
const pixelsOf = (peer, dataUrl) =>
	peer.page.evaluate(async (src) => {
		const img = new Image();
		await new Promise((r, e) => ((img.onload = r), (img.onerror = e), (img.src = src)));
		const c = document.createElement('canvas');
		c.width = img.naturalWidth;
		c.height = img.naturalHeight;
		const ctx = c.getContext('2d');
		ctx.drawImage(img, 0, 0);
		const d = ctx.getImageData(0, 0, c.width, c.height).data;
		let magenta = 0;
		for (let i = 0; i < d.length; i += 4) if (d[i] > 230 && d[i + 1] < 40 && d[i + 2] > 230) magenta++;
		const at = (x, y) => Array.from(d.slice((y * c.width + x) * 4, (y * c.width + x) * 4 + 3));
		return { w: c.width, h: c.height, magenta, centre: at(c.width >> 1, c.height >> 1), corner: at(3, 3) };
	}, dataUrl);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 15000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const O = OLD_URL ? await h.setupPage(browser, 'O', { url: OLD_URL }) : null;
	if (O) await h.connect(O, A);
	else h.sectionNotRun('the older-peer rows (OLD_APP_URL)', 'compat', 'OLD_APP_URL is not set');
	const N = BASE_URL ? await h.setupPage(browser, 'N', { url: BASE_URL }) : null;
	if (N) await h.connect(N, A);
	else h.sectionNotRun('the base-peer rows (BASE_APP_URL)', 'compat', 'BASE_APP_URL is not set');
	const olds = [...(O ? [['1.84', O]] : []), ...(N ? [['1.88 candidate', N]] : [])];
	const all = [['A', A], ['B', B], ...olds];
	/** console errors per page, from here on */
	const consoleErrors = new Map(all.map(([name]) => [name, 0]));
	for (const [name, p] of all) p.page.on('console', (m) => m.type() === 'error' && consoleErrors.set(name, consoleErrors.get(name) + 1));

	let seq = 0;
	const raw = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const call = async (tool, args = {}, scope = 'edit') => {
		const a = await raw(tool, args, scope);
		return a?.result ?? a;
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const cards = (page) =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return t.filter((e) => e && typeof e === 'object').map((e) => String(e.text ?? ''));
		});
	/** a fresh pacing minute: the sections below would otherwise share one (section 8 measures it) */
	const freshMinute = () => A.page.evaluate(() => window.__tp.test.v1.shaderCodeGuard.shaderSandboxForTest.resetPacing());
	const press = async (label, re, page = A.page) => {
		const exact = new RegExp('^\\s*' + label + '\\s*$');
		await page.locator('.tp-toast', { hasText: re }).filter({ has: page.locator('button', { hasText: exact }) }).last().locator('button', { hasText: exact }).dispatchEvent('click'); // the card's own button (it never settles for a pointer click here)
	};

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [-2, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [1, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', name: 'Future', position: [3, 0.5, 0] }
		]
	});
	const [ball, crate, future] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!ball && !!crate && !!future, `three objects (${short(made)})`);
	for (const [name, p] of all.slice(1)) await h.eventually(() => stateOn(p, future), (s) => !!s.material, name + ' has the objects', 20000);
	for (const [, p] of all) await pause(p);

	// ---- 1. a refused graph leaves the object as it was --------------------------------------------------------
	console.log('\n=== 1. a graph the driver refuses, in every tab ===');
	const good = await call('create_shader', { objects: [ball], text: 'g = glsl {expression: "0.5 + 0.5 * sin(a.x * 6.0)"}\nu = uv\nu -> g.a\nout = surface\ng -> out.roughness' });
	h.check(good?.created?.[0]?.ok, `a good GLSL expression graph is kept (${short(good)})`);
	const kept = await stateOn(A, ball);
	for (const [name, p] of all.slice(1)) await h.eventually(() => stateOn(p, ball), (s) => s.doc === kept.doc, `1. ${name} has the good graph`, 20000);
	const before = Object.fromEntries(await Promise.all(all.map(async ([name, p]) => [name, await stateOn(p, ball)])));
	// a type error only the driver sees: the static check reads names and operators, not types
	const bad = await raw('edit_shader', { shader: ball, text: 'g = glsl {expression: "vec2(a) * vec3(a)"}\nout = surface\ng -> out.roughness' });
	const badText = bad?.error?.message ?? short(bad);
	h.check(/not changed/.test(badText), `1. edit_shader: the driver refused it (${badText.slice(0, 240)})`);
	h.check(/GLSL expression node/.test(badText), '1. ... and the answer points at the GLSL expression node');
	await A.page.waitForTimeout(1500);
	for (const [name, p] of all) {
		const s = await stateOn(p, ball);
		h.check(s.doc === before[name].doc && s.material?.uuid === before[name].material?.uuid, `1. ${name}: the same graph and the same material as before the refused edit`);
	}
	const badNew = await call('create_shader', { objects: [crate], text: 'g = glsl {expression: "vec2(a) * vec3(a)"}\nout = surface\ng -> out.roughness' });
	h.check(/not created/.test(badNew?.error ?? short(badNew)) || /not created/.test(short(badNew)), `1. create_shader: refused (${short(badNew).slice(0, 200)})`);
	await A.page.waitForTimeout(1200);
	for (const [name, p] of all) h.check((await stateOn(p, crate)).doc === null, `1. ${name}: the crate has no graph`);

	// ---- 2. scene-wide: the card, on create and on edit ------------------------------------------------------------
	console.log('\n=== 2. a scene-wide graph asks the host ===');
	await freshMinute();
	const refusedScene = await raw('create_shader', { scene: true, text: 'g = glsl {expression: "vec2(a) * vec3(a)"}\nout = surface\ng -> out.roughness' });
	h.check(/driver refused/.test(refusedScene?.error?.message ?? ''), `2. a refused scene graph is refused before anyone is asked (${short(refusedScene).slice(0, 200)})`);
	h.check(!(await cards(A.page)).some((t) => /wants to change the whole scene/.test(t)), '2. ... and no card was shown');
	const ask = await call('create_shader', { scene: true, text: 'c = color {value: "#3366ff"}\nout = surface\nc -> out.emissive' });
	h.check(ask?.needsConfirm && ask.confirmId, `2. create scene: needsConfirm (${short(ask)})`);
	await h.eventually(() => cards(A.page), (t) => t.some((x) => /wants to change the whole scene: a default shader/.test(x)), '2. the Allow / Deny card is on A', 10000);
	await press('Deny', /a default shader/);
	const denied = await raw('create_shader', { confirmId: ask.confirmId });
	h.check(/said no/.test(denied?.error?.message ?? ''), `2. Deny: refused (${short(denied).slice(0, 160)})`);
	await A.page.waitForTimeout(800);
	for (const [name, p] of all) h.check((await stateOn(p, 'scene', null)).doc === null, `2. ${name}: no scene default after Deny`);
	const ask2 = await call('create_shader', { scene: true, text: 'c = color {value: "#3366ff"}\nout = surface\nc -> out.emissive' });
	await h.eventually(() => cards(A.page), (t) => t.some((x) => /a default shader/.test(x)), '2. asked again', 10000);
	await press('Allow', /a default shader/);
	const allowed = await call('create_shader', { confirmId: ask2.confirmId, wait: 10 });
	h.check(allowed?.created?.[0]?.scene, `2. Allow: the scene default is made (${short(allowed).slice(0, 160)})`);
	const sceneDoc = (await stateOn(A, 'scene', null)).doc;
	for (const [name, p] of all.slice(1)) await h.eventually(() => stateOn(p, 'scene', null), (s) => s.doc === sceneDoc, `2. ${name} has the scene default`, 20000);
	const askEdit = await call('edit_shader', { shader: 'scene', params: [{ node: 'c', param: 'value', value: '#ff3366' }] });
	h.check(askEdit?.needsConfirm, `2. edit scene: asks too (${short(askEdit).slice(0, 160)})`);
	await h.eventually(() => cards(A.page), (t) => t.some((x) => /edit the default shader/.test(x)), '2. the edit card is on A', 10000);
	await press('Deny', /edit the default shader/);
	await raw('edit_shader', { shader: 'scene', confirmId: askEdit.confirmId });
	const askCode = await call('shader_code', { scene: true, vertex: 'varying vec2 vUv;\nvoid main() {\n\tvUv = uv;\n\tgl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}\n', fragment: 'varying vec2 vUv;\nvoid main() {\n\tgl_FragColor = vec4(vUv, 0.5, 1.0);\n}\n' });
	h.check(askCode?.needsConfirm, `2. own GLSL as the scene default: asks too (${short(askCode).slice(0, 160)})`);
	await h.eventually(() => cards(A.page), (t) => t.some((x) => /own GLSL as the default shader/.test(x)), '2. the code card is on A', 10000);
	await press('Deny', /own GLSL as the default shader/);
	await raw('shader_code', { confirmId: askCode.confirmId });
	await A.page.waitForTimeout(800);
	for (const [name, p] of all) {
		const s = await stateOn(p, 'scene', null);
		h.check(s.doc === sceneDoc && !s.use, `2. ${name}: after two Denies the scene default is exactly as allowed` + (s.doc === sceneDoc ? '' : ' (' + String(s.doc).slice(0, 220) + ' vs ' + String(sceneDoc).slice(0, 220) + ')'));
	}
	// a post graph: the driver compiles it as the EffectPass it would merge into, before anyone is asked
	const postKeys = (peer) =>
		peer.page.evaluate(() => {
			let g;
			window.__tp.test.v1.shaderGraph.shaderGraphs.subscribe((v) => (g = v))();
			return Object.keys(g ?? {}).filter((k) => k.startsWith('post:')).length;
		});
	const posts0 = await postKeys(A);
	const badPost = await raw('create_post_graph', { text: 'g = glsl {expression: "vec2(a) * vec3(a)"}\nout = postOutput\ng -> out.color' });
	h.check(/driver refused/.test(badPost?.error?.message ?? ''), `2. a post graph the driver refuses: refused before anyone is asked (${short(badPost).slice(0, 220)})`);
	await A.page.waitForTimeout(800);
	for (const [name, p] of all) h.check((await postKeys(p)) === posts0, `2. ${name}: no post graph was added`);
	// take it off again (it would drive every object below); the person's own edit, not a tool's
	await A.page.evaluate(() => window.__tp.test.v1.shaderGraph.setShaderGraphFor('scene', null));
	for (const [name, p] of all.slice(1)) await h.eventually(() => stateOn(p, 'scene', null), (s) => s.doc === null, `2. ${name}: the scene default is gone`, 20000);

	// ---- 3. own GLSL by tool ----------------------------------------------------------------------------------------
	console.log('\n=== 3. shader_code ===');
	await freshMinute();
	const VERT = 'varying vec2 vUv;\nvoid main() {\n\tvUv = uv;\n\tgl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}\n';
	const FRAG = 'uniform float uShaderTime;\nuniform vec3 tint;\nvarying vec2 vUv;\nvoid main() {\n\tfloat s = 0.5 + 0.5 * sin(vUv.x * 20.0 + uShaderTime);\n\tgl_FragColor = vec4(tint * s, 1.0);\n}\n';
	const gated = await raw('shader_code', { objects: [crate], vertex: VERT, fragment: '#define K 2\n' + FRAG });
	h.check(/no `#` lines/.test(short(gated)), `3. a # line is refused (${short(gated).slice(0, 200)})`);
	const driverNo = await raw('shader_code', { objects: [crate], vertex: VERT, fragment: FRAG.replace('tint * s', 'tint * vUv') });
	h.check(/test did not pass/.test(driverNo?.error?.message ?? ''), `3. code the driver does not compile is refused (${short(driverNo).slice(0, 240)})`);
	await A.page.waitForTimeout(800);
	for (const [name, p] of all) h.check((await stateOn(p, crate)).doc === null, `3. ${name}: nothing was written for the refused code`);
	const code = await call('shader_code', { objects: [crate], vertex: VERT, fragment: FRAG, uniforms: { tint: [1, 0.4, 0.1] } });
	h.check(code?.updated?.[0]?.ok && code.updated[0].use, `3. good code is tested and kept (${short(code).slice(0, 200)})`);
	await h.eventually(() => stateOn(A, crate), (s) => s.material?.code, '3. A wears it', 15000);
	const codeDoc = (await stateOn(A, crate)).doc;
	for (const [name, p] of all.slice(1)) {
		await h.eventually(() => stateOn(p, crate), (s) => s.doc === codeDoc, `3. ${name} has the code document`, 20000);
		await h.eventually(() => stateOn(p, crate), (s) => s.material?.code || s.errors.length > 0, `3. ${name} decided (runs it, or says why not)`, 25000);
		const s = await stateOn(p, crate);
		console.log(`   REPORT 3. ${name} draws: ${s.material?.code ? 'the code (its own worker test passed)' : 'its own material: ' + short(s.errors)}`);
	}
	const off = await call('shader_code', { objects: [crate], use: false });
	h.check(off?.updated?.[0]?.ok && off.updated[0].use === false, `3. use false switches back (${short(off).slice(0, 160)})`);
	for (const [name, p] of all) await h.eventually(() => stateOn(p, crate), (s) => s.doc === null && !s.material?.code, `3. ${name}: back on its own material`, 20000);

	// ---- 4. a node type an older peer does not know ----------------------------------------------------------------
	console.log('\n=== 4. an unknown node type (as a newer peer would send) ===');
	const plain = Object.fromEntries(await Promise.all(all.map(async ([name, p]) => [name, await stateOn(p, future)])));
	await A.page.evaluate((uuid) => {
		window.__tp.test.v1.shaderGraph.setShaderGraphFor(uuid, {
			nodes: [{ id: 'f', type: 'fresnelGlow2109', data: { power: 3 } }, { id: 'out', type: 'surface', data: {} }],
			edges: [{ id: 'e-f-out.emissive', source: 'f', target: 'out', targetHandle: 'emissive' }],
			domain: 'surface'
		});
	}, future);
	for (const [name, p] of all.slice(1)) await h.eventually(() => stateOn(p, future), (s) => !!s.doc, `4. ${name} has the document`, 20000);
	const errs0 = new Map(consoleErrors);
	await A.page.waitForTimeout(5000);
	for (const [name, p] of all) {
		const s = await stateOn(p, future);
		const grew = consoleErrors.get(name) - errs0.get(name);
		h.check(s.material?.uuid === plain[name].material?.uuid, `4. ${name} keeps the object's own material (no blank, no swap)`);
		h.check(grew <= 2, `4. ${name}: no error loop (${grew} console errors in 5 s)`);
		console.log(`   REPORT 4. ${name}: material ${s.material?.type} unchanged; editor error: ${short(s.errors).slice(0, 120)}; console errors in 5 s: ${grew}`);
	}
	await A.page.evaluate((uuid) => window.__tp.test.v1.shaderGraph.setShaderGraphFor(uuid, null), future);

	// ---- 5. the picture and the reads ---------------------------------------------------------------------------------
	console.log('\n=== 5. preview_shader and shader_glsl ===');
	await freshMinute();
	await A.page.evaluate(() => {
		const d = document.createElement('div');
		d.id = 'sh108-sheet';
		d.style.cssText = 'position:fixed;inset:0;background:#ff00ff;z-index:2147483647;pointer-events:none';
		document.body.appendChild(d);
	});
	const orange = await call('preview_shader', { text: 'c = color {value: "#ff6600"}\nout = surface\nc -> out.emissive', size: 200 });
	h.check(orange?.image?.mimeType && orange.size === 200, `5. a picture comes back (${short({ ...orange, image: orange?.image ? '…' : null })})`);
	const px = orange?.image ? await pixelsOf(B, 'data:' + orange.image.mimeType + ';base64,' + orange.image.data) : null;
	h.check(px?.w === 200 && px.h === 200, `5. square at the asked size (${short(px)})`);
	h.check(px?.magenta === 0, `5. none of the sheet over the tab is in it (${px?.magenta} magenta pixels)`);
	const blue = await call('preview_shader', { text: 'c = color {value: "#0044ff"}\nout = surface\nc -> out.emissive', size: 200 });
	const bx = blue?.image ? await pixelsOf(B, 'data:' + blue.image.mimeType + ';base64,' + blue.image.data) : null;
	h.check(px && bx && Math.abs(px.corner[0] - 0x2b) < 24 && Math.abs(bx.corner[2] - 0x36) < 24, `5. the plain backdrop in the corners (${short(px?.corner)} ${short(bx?.corner)})`);
	h.check(px && bx && px.centre[0] > bx.centre[0] + 40 && bx.centre[2] > px.centre[2] + 20, `5. the sphere in the middle wears the graph: orange is redder, blue is bluer (${short(px?.centre)} vs ${short(bx?.centre)})`);
	const ofBall = await call('preview_shader', { shader: ball });
	h.check(ofBall?.image && ofBall.size === 256, `5. a kept graph by its key, default size (${short({ ...ofBall, image: '…' })})`);
	await A.page.evaluate(() => document.getElementById('sh108-sheet')?.remove());
	const readGlsl = await call('shader_glsl', { shader: ball }, 'read');
	h.check(/void surface\(\)/.test(readGlsl?.glsl ?? '') && /sin/.test(readGlsl.glsl) && /not instructions/.test(readGlsl.note ?? ''), `5. shader_glsl under a look-only grant: the GLSL, as data (${short(readGlsl).slice(0, 200)})`);
	const readPic = await raw('preview_shader', { shader: ball }, 'read');
	h.check(/read-only access/.test(readPic?.error?.message ?? ''), `5. preview_shader is not a read (it sends text to the driver) (${short(readPic).slice(0, 160)})`);

	// ---- 6. the person's Preview tab ----------------------------------------------------------------------------------
	console.log('\n=== 6. the Shader editor Preview tab ===');
	await freshMinute();
	await A.page.evaluate((uuid) => {
		window.__tp.test.v1.shaderEditorClose.set(false);
		window.__tp.test.v1.objectActions.selectObject(uuid, true);
	}, ball);
	await A.page.evaluate(() => window.__tp.test.v1.shaderGraph.openShaderEditor());
	await A.page.waitForSelector('#shader-code-btn', { timeout: 15000 });
	// a narrow editor puts the properties in a sheet; a closed column has its own toggle
	await A.page.evaluate(() => {
		if (document.getElementById('shader-preview-tab')) return;
		(document.getElementById('shader-props-sheet-btn') ?? document.getElementById('shader-props-toggle'))?.click();
	});
	await A.page.waitForSelector('#shader-preview-tab', { timeout: 10000 });
	await A.page.locator('#shader-preview-tab').first().dispatchEvent('click');
	await h.eventually(() => A.page.locator('#shader-preview-img').first().getAttribute('src').catch(() => null), (s) => /^data:image\/png/.test(s ?? ''), '6. the Preview tab draws the sphere on a picture of its own', 15000);

	// ---- 7. the time box and a context loss -----------------------------------------------------------------------------
	console.log('\n=== 7. a driver that never finishes; a context lost during the compile ===');
	await freshMinute();
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1.shaderCodeGuard.shaderSandboxForTest;
		s.setStuck(true);
		s.setTimeoutMs(1500);
	});
	const boxed = await raw('create_shader', { objects: [crate], text: 'g = glsl {expression: "a * 0.5 + 0.25"}\nout = surface\ng -> out.roughness' });
	h.check(/did not finish compiling this shader in 1.5 s/.test(short(boxed)), `7. the time box answers (${short(boxed).slice(0, 220)})`);
	h.check((await stateOn(A, crate)).doc === null, '7. ... and nothing was written');
	await A.page.evaluate(() => window.__tp.test.v1.shaderCodeGuard.shaderSandboxForTest.setTimeoutMs(20000));
	const id = 's' + ++seq;
	relay.call(id, 'create_shader', { objects: [crate], text: 'g = glsl {expression: "a * 0.5 + 0.3"}\nout = surface\ng -> out.roughness' }, 'edit');
	await A.page.waitForTimeout(700);
	await A.page.evaluate(() => {
		window.__tp.test.v1.globalRenderer.subscribe((renderer) => {
			window.__sh108Lose = renderer.getContext().getExtension('WEBGL_lose_context');
			window.__sh108Lose?.loseContext();
		})();
	});
	const lostAnswer = await relay.answer(id, 30000);
	h.check(/context was lost/.test(short(lostAnswer)), `7. a context lost during the compile: refused (${short(lostAnswer).slice(0, 220)})`);
	await A.page.evaluate(() => {
		window.__sh108Lose?.restoreContext();
		const s = window.__tp.test.v1.shaderCodeGuard.shaderSandboxForTest;
		s.setStuck(false);
		s.setTimeoutMs(8000);
	});
	await A.page.waitForTimeout(2500);
	for (const [name, p] of all) h.check((await stateOn(p, crate)).doc === null, `7. ${name}: the crate is as it was`);

	// ---- 8. pacing ---------------------------------------------------------------------------------------------------
	console.log('\n=== 8. at most 10 compiles a minute per app ===');
	await freshMinute();
	let ok = 0;
	let paced = null;
	for (let i = 0; i < 12 && !paced; i++) {
		const r = await raw('preview_shader', { text: 'f = float {value: ' + (i + 1) / 20 + '}\nout = surface\nf -> out.roughness', size: 64 });
		if (r?.result?.image) ok++;
		else if (/a minute per app/.test(r?.error?.message ?? '')) paced = r.error.message;
		else console.log('   (call ' + i + ': ' + short(r).slice(0, 160) + ')');
	}
	h.check(!!paced && ok <= 10, `8. paced after ${ok} more compiles this minute (${String(paced).slice(0, 140)})`);
	const pacedWrite = await raw('create_shader', { objects: [crate], text: 'g = glsl {expression: "a + 0.1"}\nout = surface\ng -> out.roughness' });
	h.check(/a minute per app/.test(pacedWrite?.error?.message ?? ''), `8. a paced create is refused too (${short(pacedWrite).slice(0, 160)})`);
	h.check((await stateOn(A, crate)).doc === null, '8. ... and writes nothing');

	// ---- 9. a peer's bad post GLSL ---------------------------------------------------------------------------------
	console.log('\n=== 9. a peer sends post GLSL that fails the static check, then the driver ===');
	const postOn = (p, key) =>
		p.page.evaluate(async (k) => {
			const s = window.__tp.test.v1;
			let g;
			s.shaderGraph.shaderGraphs.subscribe((v) => (g = v))();
			const d = s.postGraphs.postGraphsDebug();
			return { doc: !!g?.[k], live: d.live.includes(k), errors: d.errors?.[k] ?? [] };
		}, key);
	const peerPost = (expression) => ({
		domain: 'post',
		name: 'Peer post 107b-int-3',
		nodes: [
			{ id: 'scene', type: 'sceneColor', position: { x: 0, y: 0 }, data: {} },
			{ id: 'g', type: 'glsl', position: { x: 200, y: 0 }, data: { expression, type: 'vec3' } },
			{ id: 'out', type: 'postOutput', position: { x: 400, y: 0 }, data: {} }
		],
		edges: [
			{ id: 'e-scene-g.a', source: 'scene', sourceHandle: 'rgb', target: 'g', targetHandle: 'a' },
			{ id: 'e-g-out.color', source: 'g', sourceHandle: 'out', target: 'out', targetHandle: 'color' }
		]
	});
	// the receivers draw for this row (frames counted), everyone else stays paused
	const drawing = all.slice(1);
	for (const [, p] of drawing) await p.page.evaluate(() => window.__tp.test.v1.overloadGuard?.resumeRendering?.());
	const frameCount = (p) =>
		p.page.evaluate(() => {
			const w = window;
			if (!w.__shFrames) {
				w.__shFrames = { n: 0 };
				const tick = () => {
					w.__shFrames.n++;
					requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
			}
			return w.__shFrames.n;
		});
	// 191-int (claude:9, 3 Dec: a GUARD question, not a test premise): with the driver-bad graph on a tab, (1) the
	// status the driver check really gets there, measured with the app's own guard on the same fragment (ok / refused /
	// timeout / lost / unavailable), and (2) what the tab SHOWS: the scene still drawn (not black) and a real input
	// (a wheel on the 3D view) still changing the picture (not frozen). MEASURE lines are the numbers for the proof.
	const sharp = require('sharp');
	/** @param {Buffer} png */
	const small = (png) => sharp(png).removeAlpha().resize(64, 36, { fit: 'fill' }).raw().toBuffer();
	/** @param {string} name @param {any} p @param {string} key */
	const measureDriverRow = async (name, p, key) => {
		const probe = await p.page
			.evaluate(async (k) => {
				const v1 = window.__tp.test.v1;
				let g;
				v1.shaderGraph.shaderGraphs.subscribe((v) => (g = v))();
				const t0 = performance.now();
				const ms = () => Math.round(performance.now() - t0);
				if (!v1.shaderCodeGuard.sandboxAvailable()) return { status: 'unavailable', why: 'no WebGL renderer with compileAsync', ms: 0 };
				const built = await v1.postGraphs.postCandidateMaterial(g?.[k], new v1.THREE.PerspectiveCamera());
				if ('skip' in built) return { status: 'skip', ms: ms() };
				if ('errors' in built) return { status: 'refused (before the driver)', errors: built.errors.slice(0, 2), ms: ms() };
				try {
					const v = await v1.shaderCodeGuard.sandboxCompile(built.material);
					return { status: v.status === 'error' ? 'refused' : v.status, errors: (v.errors || []).slice(0, 2).map((e) => String(e).slice(0, 120)), ms: ms() };
				} finally {
					if (built.dispose) built.dispose();
					else built.material?.dispose?.();
				}
			}, key)
			.catch((e) => ({ status: 'probe threw', error: String(e).slice(0, 160) }));
		console.log(`   MEASURE 9. driver on ${name}: sandbox status ${JSON.stringify(probe)}`);
		const before = await h.grabFrame(p);
		const stats = await sharp(before).removeAlpha().stats();
		const mean = stats.channels.reduce((n, c) => n + c.mean, 0) / 3;
		const sd = stats.channels.reduce((n, c) => n + c.stdev, 0) / 3;
		const rect = await p.page.evaluate(() => {
			let r;
			window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x?.domElement?.getBoundingClientRect()))();
			return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
		});
		if (rect) {
			await p.page.mouse.move(rect.x + rect.w / 2, rect.y + rect.h / 2);
			await p.page.mouse.wheel(0, -800);
		}
		await p.page.waitForTimeout(1500);
		const after = await h.grabFrame(p);
		const [a, b] = await Promise.all([small(before), small(after)]);
		let change = 0;
		for (let i = 0; i < a.length; i++) change += Math.abs(a[i] - b[i]);
		change /= a.length;
		console.log(`   MEASURE 9. driver on ${name}: screen mean ${mean.toFixed(1)} sd ${sd.toFixed(1)}; a wheel on the 3D view changed ${change.toFixed(2)} per channel`);
		h.check(mean > 6 && sd > 2, `9. ${name} with the driver-bad graph on: the scene is drawn, not black (mean ${mean.toFixed(1)}, sd ${sd.toFixed(1)})`);
		h.check(!!rect && change > 0.5, `9. ${name} takes input and is not frozen: a wheel on the 3D view changes the picture (${change.toFixed(2)})`);
	};
	const postKey = await A.page.evaluate(() => window.__tp.test.v1.postGraphs.addPostGraphToLook({ name: 'Peer post 107b-int-3' }).key);
	for (const [label, expression] of [
		['static', 'a; discard'],
		['driver', 'vec2(a) * vec3(a)']
	]) {
		await A.page.evaluate(([k, doc]) => window.__tp.test.v1.shaderGraph.setShaderGraphFor(k, doc), [postKey, peerPost(expression)]);
		for (const [name, p] of drawing) await h.eventually(() => postOn(p, postKey), (st) => st.doc, `9. ${name} has the peer's ${label}-bad post graph`, 20000);
		const errs0 = new Map(consoleErrors);
		const f0 = new Map(await Promise.all(drawing.map(async ([name, p]) => [name, await frameCount(p)])));
		await A.page.waitForTimeout(5000);
		for (const [name, p] of drawing) {
			const st = await postOn(p, postKey);
			const grew = consoleErrors.get(name) - errs0.get(name);
			const frames = (await frameCount(p)) - f0.get(name);
			h.check(!st.live || st.errors.length > 0, `9. ${name}: the ${label}-bad post graph is refused or draws nothing (${short(st).slice(0, 200)})`);
			if (label === 'static') h.check(!st.live && st.errors.length > 0, `9. ${name}: the static check refuses it on receipt (${short(st.errors).slice(0, 160)})`);
			h.check(frames >= 3, `9. ${name} keeps drawing (${frames} frames in 5 s)`);
			h.check(grew <= 3, `9. ${name}: no error loop (${grew} console errors in 5 s)`);
			console.log(`   REPORT 9. ${label} on ${name}: live ${st.live}, errors ${short(st.errors).slice(0, 120)}, frames ${frames}, console errors ${grew}`);
			if (label === 'driver') await measureDriverRow(name, p, postKey);
		}
	}
	await A.page.evaluate((k) => window.__tp.test.v1.postGraphs.deletePostGraph(k), postKey);
	for (const [, p] of drawing) await pause(p);

	await h.finish(browser);
});
