// HAIR LOOK (userData.hair): a mesh draws as hair through its own clone, the same for everyone.
//   1. no hair: nothing loaded; a look puts the shader in and it compiles
//   2. the highlight is a band across the strands, and it is gone again with the look (None = the picture before)
//   3. a peer gets it, a change too, and undo takes one step back
//   4. wet: darker, and nothing breaks where both shaders meet; a skinned mesh compiles too
//   5. long hair: strands on both screens, drawn far from the origin, gone again with None
//   6. a head left out of the picture (scene too full, or broken in Play) takes its hair along and gets it back
//   9. a phone draws dry hair with a program that knows no water; the first water brings the other one, and it is kept
//   7. the shadow of long hair is drawn again while the hair moves, and not while it rests
//   APP_URL=https://theprototype.app:7208/ e2e-slot --remote-only --dev $PWD 7208 -- node tests/e2e/hair-look.test.cjs
const h = require('./helpers.cjs');

const hair = (page) => page.evaluate(() => window.__tp.test.v1.hairRuntime?.hairDebug?.() ?? []);
const setLong = (page, patch) => page.evaluate((p) => window.__tp.test.v1.hairActions.setObjectHair(window.__longId, p), patch);
const setHair = (page, patch) => page.evaluate((p) => window.__tp.test.v1.hairActions.setObjectHair(window.__hairId, p), patch);

/** mean luma of 24 rows of the test head, top to bottom, lit from the front */
const rows = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const { THREE } = s;
		const r = read(s.globalRenderer);
		const head = read(s.objectsGroup).getObjectByName('test-head');
		const scene = new THREE.Scene();
		const copy = new THREE.Mesh(head.geometry, head.material);
		const sun = new THREE.DirectionalLight('#ffffff', 3);
		sun.position.set(0, 1, 3);
		scene.add(copy, sun, new THREE.AmbientLight('#ffffff', 0.3));
		const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
		cam.position.set(0, 0, 2.6);
		const N = 96;
		const t = new THREE.WebGLRenderTarget(N, N);
		const old = r.getRenderTarget();
		r.setRenderTarget(t);
		r.render(scene, cam);
		const px = new Uint8Array(N * N * 4);
		r.readRenderTargetPixels(t, 0, 0, N, N, px);
		r.setRenderTarget(old);
		t.dispose();
		const out = [];
		for (let y = N - 14; y >= 14; y -= 3) {
			let sum = 0;
			for (let x = 40; x < 56; x++) for (let k = 0; k < 3; k++) sum += px[(y * N + x) * 4 + k];
			out.push(sum / 48);
		}
		return out;
	});
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	/** @type {string[]} */
	const shaderErrors = [];
	for (const p of [A.page, B.page]) p.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 1500)));
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		o.name = 'test-head';
		o.material.color.set('#5a2d14');
		o.material.roughness = 0.8;
		window.__hairId = o.uuid;
		s.selectedObjects?.set?.([]);
	});

	// ---- 1
	h.check((await hair(A.page)).length === 0, '1. no object has a hair look: nothing draws as hair');
	const plain = await rows(A.page);
	await setHair(A.page, { preset: 'silky' });
	await h.eventually(() => hair(A.page), (x) => x.length === 1 && x[0].live, '1. the look is on the mesh', 15000);
	const silky = await rows(A.page);
	h.check(shaderErrors.length === 0, `1. the shader compiles (${shaderErrors[0] ?? 'no error'})`);

	// ---- 2
	const top = Math.max(...silky);
	const at = silky.indexOf(top);
	h.check(top > Math.max(...plain) * 1.1, `2. it shines (${Math.max(...plain).toFixed(0)} to ${top.toFixed(0)})`);
	h.check(at > 0 && at < silky.length - 1 && silky[silky.length - 1] < top * 0.6, `2. the shine is a band: row ${at} of ${silky.length} (${silky.map((v) => v.toFixed(0)).join(' ')})`);

	// ---- 3
	await h.connect(A, B);
	await h.eventually(() => hair(B.page), (x) => x.length === 1 && x[0].live, '3. a joiner sees the hair', 30000);
	await setHair(A.page, { strands: 99 });
	await h.eventually(() => hair(B.page), (x) => x[0]?.a[3] === 99, '3. a change reaches the peer', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => hair(B.page), (x) => x[0]?.a[3] === 320, '3. undo takes that one change back on both', 10000);

	// ---- 4
	const before = mean(await rows(A.page));
	await A.page.evaluate(() => window.__tp.test.v1.wetActions.setObjectWet(window.__hairId, { amount: 1 }));
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.wetRuntime?.wetDebug?.() ?? {}), (w) => w.own === 1 && w.materials > 0, '4. the hair is wet', 15000);
	const wet = await rows(A.page);
	h.check(mean(wet) < before * 0.97, `4. wet hair is darker (${before.toFixed(1)} to ${mean(wet).toFixed(1)})`);
	await A.page.evaluate(() => window.__tp.test.v1.wetActions.setObjectWet(window.__hairId, { amount: 0 }));
	const skinned = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const { THREE } = s;
		const g = new THREE.CylinderGeometry(0.3, 0.3, 2, 12, 6);
		const n = g.attributes.position.count;
		g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
		g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
		const m = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ color: '#331100' }));
		const bone = new THREE.Bone();
		m.add(bone);
		m.bind(new THREE.Skeleton([bone]));
		m.userData.hair = { along: 'v' };
		m.name = 'test-tail';
		m.position.x = 2;
		s.objectsGroup.update((x) => (x.add(m), x));
		return m.uuid;
	});
	await h.eventually(() => hair(A.page), (x) => x.some((e) => e.uuid === skinned && e.live), '4. a skinned mesh takes the look', 10000);
	await A.page.waitForTimeout(1500);

	await setHair(A.page, null);
	await h.eventually(() => hair(A.page), (x) => x.every((e) => e.uuid === skinned), '2. None takes it off', 10000);
	const again = await rows(A.page);
	h.check(again.every((v, i) => Math.abs(v - plain[i]) < 1.5), '2. and the picture is the one from before');

	// ---- 5: long hair, far from the scene's middle (its strands hang in world space: culled by the origin they were never drawn)
	const strands = (page) => page.evaluate(() => (window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []).filter((e) => e.uuid === window.__longId));
	const far = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		window.__longId = o.uuid;
		s.selectedObjects?.set?.([]);
		o.position.set(60, 1, 60);
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'long' });
		return o.uuid;
	});
	await B.page.evaluate((id) => (window.__longId = id), far);
	await h.eventually(() => strands(A.page), (x) => x.length === 1 && x[0].strands >= 200, '5. a style grows strands', 20000);
	await h.eventually(() => strands(B.page), (x) => x.length === 1 && x[0].strands >= 200, '5. on the peer too', 30000);
	/** pixels the strands change in a picture of the far head */
	const covers = () =>
		A.page.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			const { THREE } = s;
			const r = read(s.globalRenderer);
			const scene = read(s.globalScene);
			const hair = scene.getObjectByName('hair-strands');
			const cam = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
			cam.position.set(60, 1, 64);
			cam.updateMatrixWorld(true);
			const N = 128;
			const t = new THREE.WebGLRenderTarget(N, N);
			const take = () => {
				const old = r.getRenderTarget();
				const px = new Uint8Array(N * N * 4);
				r.setRenderTarget(t);
				r.render(scene, cam);
				r.readRenderTargetPixels(t, 0, 0, N, N, px);
				r.setRenderTarget(old);
				return px;
			};
			const on = take();
			hair.visible = false;
			const off = take();
			hair.visible = true;
			t.dispose();
			let n = 0;
			for (let i = 0; i < on.length; i += 4) if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 12) n++;
			return n;
		});
	await h.eventually(covers, (n) => n > 400, '5. and they are drawn 85 m from the middle', 15000);
	h.check((await strands(A.page))[0].broken === 0, '5. every guide is a number');

	// the wind row, as a person moves it: on the peer too, one step back, and the style stays what it is
	const sway = (page) => page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return g.getObjectByProperty('uuid', window.__longId)?.userData?.hair?.sway;
	});
	await A.page.evaluate(() => {
		window.__tp.test.v1.objectActions.selectObject(window.__longId);
		window.__tp.test.v1.inspectorClose.set(false);
	});
	const row = A.page.locator('#hair-sway');
	h.check(await row.waitFor({ state: 'attached', timeout: 15000 }).then(() => true, () => false), '5. long hair has the wind row');
	h.check(await A.page.evaluate(() => document.getElementById('hair-cover').getBoundingClientRect().top < document.getElementById('hair-sway').getBoundingClientRect().top && document.body.textContent.includes('Moves in the wind')), '5. it says "Moves in the wind", at the end of its sliders');
	await setLong(A.page, { sway: 0 });
	await h.eventually(() => sway(B.page), (v) => v === 0, '5. wind off reaches the peer', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => sway(B.page), (v) => v === 0.5, '5. and one undo puts it back on both', 15000);
	await A.page.evaluate(() => {
		window.__tp.test.v1.objectActions.deselectObject();
		window.__tp.test.v1.inspectorClose.set(true);
	});

	// ---- 6: a head that is left out of the picture takes its hair along (both leave it `visible`: only its layers say so)
	const over = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		// older than the head and as big as the budget: the guard sets the newest aside, which is the head
		const crowd = new s.THREE.Group();
		for (let i = 0; i < s.sceneBudget.BUDGETS.find((b) => b.key === 'objects').desktop[1]; i++) crowd.add(new s.THREE.Object3D());
		crowd.parent = g;
		g.children.unshift(crowd);
		s.overloadGuard.reduceScene('desktop');
		g.children.splice(g.children.indexOf(crowd), 1);
		return s.overloadGuard.isReduced(window.__longId);
	});
	h.check(over, '6. a too full scene leaves the head out');
	await h.eventually(covers, (n) => n === 0, '6. and its hair', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.overloadGuard.restoreReduced());
	await h.eventually(covers, (n) => n > 400, '6. both are back', 10000);

	await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		window.__breaking = await (await s.softProps.loadSoft()).loadBreaking();
		window.__breaking.setBreakable(window.__longId, { pieces: 12 });
	});
	await A.page.waitForTimeout(500);
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	const broke = () => A.page.evaluate(() => window.__breaking.breakDebug(window.__longId));
	await h.eventually(broke, (v) => v?.ready && v.pieces > 5, '6. the head can break', 40000);
	h.check((await covers()) > 400, '6. whole, it has its hair');
	await A.page.evaluate(() => window.__breaking.askBreak(window.__longId, 'all', null, 1));
	await h.eventually(broke, (v) => v.gone.length === v.pieces && v.drawn, '6. it breaks', 15000);
	await h.eventually(covers, (n) => n === 0, '6. and no hair hangs in the air', 10000);
	await A.page.evaluate(() => window.__breaking.askBreak(window.__longId, 'mend', null, 1));
	await h.eventually(covers, (n) => n > 400, '6. mended, the hair is back', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());

	await setLong(A.page, null);
	await h.eventually(() => strands(B.page), (x) => x.length === 0, '5. None takes them off everywhere', 10000);
	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);

	// ---- 8: the same picture with a new shadow, after a view from close by and after one from afar: the shadow does not depend on it
	const D = await h.setupPage(browser, 'D');
	await D.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		window.__longId = o.uuid;
		s.selectedObjects?.set?.([]);
		o.position.set(0, 6, 0);
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'spiky' });
		o.material.color.set('#c99a78');
	});
	await h.eventually(() => strands(D.page), (x) => x.length === 1 && x[0].strands >= 200, '8. spikes on a new page', 20000);
	await D.page.waitForTimeout(1500);
	const seen = await D.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const { THREE } = s;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const [r, scene] = [read(s.globalRenderer), read(s.globalScene)];
		const [W, H] = [300, 200];
		const draw = (pos) => {
			const c = new THREE.PerspectiveCamera(20, W / H, 0.1, 200);
			c.position.set(...pos);
			c.lookAt(0, 6.1, 0);
			c.updateMatrixWorld(true);
			const t = new THREE.WebGLRenderTarget(W, H);
			const old = r.getRenderTarget();
			r.setRenderTarget(t);
			r.render(scene, c);
			const px = new Uint8Array(W * H * 4);
			r.readRenderTargetPixels(t, 0, 0, W, H, px);
			r.setRenderTarget(old);
			t.dispose();
			return px;
		};
		const near = [-1, 7, 3];
		// performance.now stands still: no wind and no swing between the pictures
		const now = performance.now();
		const real = performance.now;
		performance.now = () => now;
		const after = (before) => {
			draw(before);
			r.shadowMap.needsUpdate = true;
			return draw(near);
		};
		const [a, b, again] = [after(near), after([0, 6, 90]), after(near)];
		performance.now = real;
		const differ = (x, y) => {
			let n = 0;
			for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 24) n++;
			return n;
		};
		return { afar: differ(a, b), same: differ(a, again) };
	});
	h.check(seen.same < 20, `8. premise: the same picture twice is the same (${seen.same} pixels differ)`);
	h.check(seen.afar <= seen.same + 20, `8. and after a view from afar too: its shadow has its own hairs (${seen.afar} pixels differ)`);

	// 9. a phone: two programs, each made once
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 412, height: 800 }, hasTouch: true, isMobile: true }, storage: { autoQuality: 'false' } });
	const faults = [];
	P.page.on('console', (m) => /Shader Error|long hair stopped/.test(m.text()) && faults.push(m.text().slice(0, 300)));
	await P.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		s.selectedObject.subscribe((o) => (window.__phoneHead ??= o?.uuid))();
		s.hairActions.setObjectHair(window.__phoneHead, { style: 'bob' });
	});
	await P.page.waitForFunction(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.().length === 1, null, { timeout: 60000 });
	const programs = () => P.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let r, scene, hair;
		s.globalRenderer.subscribe((x) => (r = x))();
		s.globalScene.subscribe((x) => (scene = x))();
		scene.traverse((o) => o.name === 'hair-strands' && (hair = o));
		const name = (p) => (/hairstrands3dry/.test(p?.cacheKey) ? 'dry' : 'wet');
		return name(r.properties.get(hair.material).currentProgram) + ' of ' + r.info.programs.filter((p) => /hairstrands3/.test(p.cacheKey)).map(name).sort().join('+');
	});
	const pour = (amount) => P.page.evaluate((amount) => window.__tp.test.v1.wetActions.setObjectWet(window.__phoneHead, { amount }), amount);
	await h.eventually(programs, (p) => p === 'dry of dry', '9. dry hair on a phone: the dry program and no other', 20000);
	await pour(1);
	await h.eventually(programs, (p) => p === 'wet of dry+wet', '9. water comes: the wet one', 20000);
	await pour(0);
	await h.eventually(programs, (p) => p === 'dry of dry+wet', '9. dry again: the dry one, nothing made anew', 40000);
	h.check(!faults.length, `9. every program was made ${faults.join(' ')}`);

	// ---- 7: a shadow map is drawn only when something it shows changed, and hair moves in its shader. One head alone on a new page: nothing else moves there
	const C = await h.setupPage(browser, 'C');
	await C.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((x) => (o = x))();
		window.__longId = o.uuid;
		s.selectedObjects?.set?.([]);
		s.hairActions.setObjectHair(o.uuid, { style: 'long' });
	});
	await h.eventually(() => strands(C.page), (x) => x.length === 1 && x[0].strands >= 200, '7. long hair on a new page', 20000);
	const maps = () => C.page.evaluate(() => window.__tp.test.v1.shadowUpdates.shadowUpdateStats().drawn);
	const drawnIn = async (ms) => {
		const from = await maps();
		await C.page.waitForTimeout(ms);
		return (await maps()) - from;
	};
	await h.eventually(() => drawnIn(1000), (n) => n === 0, '7. hair at rest asks for no new shadow', 30000);
	await C.page.evaluate(() => window.__tp.test.v1.wetActions.setObjectWet(window.__longId, { amount: 1 }));
	await C.page.waitForTimeout(400); // the wet look itself may draw it once
	const sinking = await drawnIn(2500);
	h.check(sinking >= 3, `7. while wet hair sinks its shadow comes along (${sinking} times)`);
	await h.eventually(() => drawnIn(1000), (n) => n === 0, '7. and once it hangs still, no more', 30000);

	await h.finish(browser);
});
