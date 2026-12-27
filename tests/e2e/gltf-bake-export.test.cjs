// gltf-bake-export: "Bake looks into textures" END TO END, through the person's own export (Save as GLTF, a real
// download), the file read back with the app's glTF loader.
//   1  the scene: a box drawn by a UV ramp shader (blue at u = 0, red at u = 1), a floor and a crate under baked
//      light (Bake light, a small test atlas), a box with a shader and no UVs, a plain box
//   2  option on (the default): the file's ramp box carries a colour texture (blue left, red right), the floor an
//      emissive texture (the baked light) and an occlusion texture; the no-UV box is named in the summary and
//      exported plain; the plain box gets nothing new
//   3  what you see: the original and the re-imported file drawn side by side under the same lights and camera
//      match within a tolerance; the same draw of the option-off file does not (the counterfactual)
//   4  the scene is not changed: the shader stays, the own material has no map, the floor keeps its light map, no
//      undo step, no new object
//   5  option off: the old output (no baked textures)
//   6  Cancel on the progress row: no file
//   7  a phone: refused with a clear line, the file carries plain materials
// Run: APP_URL='https://localhost:<port>/' node tests/e2e/gltf-bake-export.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');

const RAMP = 'u = uv\ng = glsl {expression: "vec3(a.x, 0.0, 1.0 - a.x)", type: "vec3"}\nu -> g.a\nout = surface\ng -> out.albedo';
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const CAP_MS = 7 * 60 * 1000;
setTimeout(() => {
	console.log('SCRIPT FAILED: gltf-bake-export passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(1);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const exec = (tool, args) => A.page.evaluate(([x, a]) => window.__tp.test.v1.aiTools.executeAiTool(x, a), [tool, args]);

	// ---------------------------------------------------------------- 1. the scene
	console.log('\n=== 1. the scene ===');
	const box = (name, params, position) => ({ kind: 'primitive', primitive: 'Box', name, params, position });
	const made = await exec('create_objects', {
		objects: [
			box('Floor', [6, 0.2, 6], [0, -0.1, 0]),
			box('Crate', [1, 1, 1], [-1, 0.5, -1]),
			box('Ramp', [1, 1, 1], [1.5, 0.5, 1.5]),
			box('Bare', [1, 1, 1], [-2, 0.5, 2]),
			box('Plain', [1, 1, 1], [2.2, 0.5, -1.8]),
			{ kind: 'light', light: 'directional', name: 'Sun', position: [3, 6, 2] }
		]
	});
	const ids = Object.fromEntries((made?.created ?? []).map((c) => [c.name, c.uuid]));
	h.check(['Floor', 'Crate', 'Ramp', 'Bare', 'Plain', 'Sun'].every((n) => ids[n]), '1.1 premise: six objects (' + short(Object.keys(ids)) + ')');
	// Plain MOVES (physics): the light bake leaves it out, so it has neither a shader nor baked light
	await A.page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		g.getObjectByProperty('uuid', u).userData.physics = { mode: 'dynamic' };
	}, ids.Plain);
	// the baked light must be what shows on the floor and the crate: white, no glow of their own, a strong sun
	await A.page.evaluate((ids) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		for (const u of [ids.Floor, ids.Crate]) {
			const m = g.getObjectByProperty('uuid', u).material;
			m.color.setRGB(1, 1, 1);
			m.emissive?.setRGB(0, 0, 0);
		}
		g.getObjectByProperty('uuid', ids.Sun).intensity = 8;
	}, ids);
	// the light bake first (Ramp is a box it lights too: a shader AND baked light; the shaders come after)
	const baked = await A.page.evaluate(async () => {
		const runner = window.__tp.test.v1.bakeRunner;
		runner.setBakeTestLimits({ atlas: 256, rays: 8, ms: 45000 });
		return runner.runBake({ quality: 'normal' });
	});
	h.check(baked?.ok !== false, '1.2 premise: the light bake ran (' + short(baked) + ')');
	const litOf = (name) =>
		A.page.evaluate((u) => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const m = g.getObjectByProperty('uuid', u)?.material;
			return !!m?.lightMap?.userData?.bake;
		}, ids[name]);
	await h.eventually(() => litOf('Floor'), (v) => v === true, '1.3 premise: the floor shows the baked light map', 20000);
	for (const name of ['Ramp', 'Bare']) {
		const sh = await exec('create_shader', { objects: [ids[name]], text: RAMP });
		h.check(sh?.created?.[0]?.ok === true, '1.4 premise: ' + name + ' gets the ramp shader (' + short(sh) + ')');
	}
	// a mesh with no UVs (local to this page: an export reads this page's scene)
	await A.page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		g.getObjectByProperty('uuid', u).geometry.deleteAttribute('uv');
	}, ids.Bare);
	const driven = () => A.page.evaluate((list) => list.map((u) => window.__tp.test.v1.shaderGraph.isShaderDriven(u)), [ids.Ramp, ids.Bare]);
	await h.eventually(driven, (v) => v.every(Boolean), '1.5 premise: both shader boxes are shader-driven', 20000);
	// the shaders draw a first frame before any bake (the guard's rule for own GLSL; a graph needs none)
	await A.page.waitForTimeout(500);

	/** scene facts that the export must not change */
	const sceneFacts = () =>
		A.page.evaluate((ids) => {
			const T = window.__tp.test.v1;
			/** @type {any} */ let g;
			T.objectsGroup.subscribe((x) => (g = x))();
			let depth = 0;
			T.history.undoStack.subscribe((s) => (depth = s.length))();
			const base = T.shaderGraph.baseMaterialOf(ids.Ramp);
			const floor = g.getObjectByProperty('uuid', ids.Floor);
			return {
				objects: g.children.length,
				depth,
				rampDriven: T.shaderGraph.isShaderDriven(ids.Ramp),
				rampOwnMap: !!base?.map,
				floorLight: !!floor?.material?.lightMap?.userData?.bake,
				floorEmissiveMap: !!floor?.material?.emissiveMap
			};
		}, ids);

	/** the GLTF Save of the whole selection, as the person presses it: the downloaded file, parsed @returns {Promise<any>} */
	const selectAll = () =>
		A.page.evaluate((list) => {
			const T = window.__tp.test.v1;
			T.selectedObjects.set([]);
			T.selectedObject.set([]);
			for (const u of list) T.objectActions.selectObject(u, false, true);
		}, Object.values(ids));
	const exportFile = async () => {
		await selectAll();
		const [download] = await Promise.all([
			A.page.waitForEvent('download', { timeout: 90000 }),
			A.page.evaluate(() => window.__tp.test.v1.fileHandler.save('gltf'))
		]);
		return fs.readFileSync(await download.path(), 'utf8');
	};
	const selectedCount = () => A.page.evaluate(() => { let s; window.__tp.test.v1.selectedObjects.subscribe((v) => (s = v))(); return (s ?? []).length; });

	/** what each named mesh's material carries in a file @param {string} text */
	const fileLooks = (text) => {
		const json = JSON.parse(text);
		/** @type {Record<string, any>} */
		const out = {};
		for (const node of json.nodes ?? []) {
			if (node.mesh === undefined || !node.name) continue;
			const prim = json.meshes[node.mesh].primitives[0];
			const m = json.materials?.[prim.material] ?? {};
			const pbr = m.pbrMetallicRoughness ?? {};
			out[node.name.replace(/_/g, ' ')] = {
				color: pbr.baseColorTexture?.index ?? null,
				emissive: m.emissiveTexture?.index ?? null,
				strength: m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? null,
				factor: m.emissiveFactor ?? null,
				ao: m.occlusionTexture?.index ?? null
			};
		}
		return { out, images: (json.images ?? []).length };
	};

	/**
	 * Draw a mesh of the scene and the same-named mesh of a file in one fixed setup (ambient light only, `ambient`
	 * strong for a colour check, faint where the baked light must show; a camera in front and above, 128 px), each
	 * at the origin with its own geometry and material; mean |difference| over the pixels either covers (0..255),
	 * and both colours at u = 0.15 and u = 0.85 of the front (+Z) face.
	 */
	const drawPair = (text, name, ambient) =>
		A.page.evaluate(async ([text, u, name, ambient]) => {
			const T = window.__tp.test.v1;
			const THREE = T.THREE;
			/** @type {any} */ let g, r;
			T.objectsGroup.subscribe((x) => (g = x))();
			T.globalRenderer.subscribe((x) => (r = x))();
			const live = g.getObjectByProperty('uuid', u);
			const parsed = await T.gltfLoader.parseGltf(new TextEncoder().encode(text).buffer);
			let fileMesh = null;
			parsed.scene.traverse((o) => {
				if (!fileMesh && o.isMesh && (o.name === name || o.parent?.name === name)) fileMesh = o;
			});
			if (!live || !fileMesh) return { error: 'missing ' + (!live ? 'live' : 'file') + ' mesh' };
			const S = 128;
			const draw = (mesh) => {
				const scene = new THREE.Scene();
				scene.add(new THREE.AmbientLight(0xffffff, ambient));
				scene.add(mesh);
				mesh.geometry.computeBoundingSphere();
				const sph = mesh.geometry.boundingSphere;
				const cam = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
				cam.position.copy(sph.center).add(new THREE.Vector3(0, 0.6, 1).normalize().multiplyScalar(sph.radius * 3));
				cam.lookAt(sph.center);
				cam.updateMatrixWorld(true);
				const target = new THREE.WebGLRenderTarget(S, S, { type: THREE.UnsignedByteType });
				target.texture.colorSpace = THREE.SRGBColorSpace;
				const before = r.getRenderTarget();
				const px = new Uint8Array(S * S * 4);
				const c0 = r.getClearColor(new THREE.Color()), a0 = r.getClearAlpha();
				try {
					r.setRenderTarget(target);
					r.setClearColor(0x000000, 0);
					r.clear();
					r.render(scene, cam);
					r.readRenderTargetPixels(target, 0, 0, S, S, px);
				} finally {
					r.setRenderTarget(before);
					r.setClearColor(c0, a0);
					target.dispose();
				}
				return { px, cam };
			};
			const da = draw(new THREE.Mesh(live.geometry, live.material));
			const db = draw(new THREE.Mesh(fileMesh.geometry, fileMesh.material));
			const a = da.px, b = db.px;
			let sum = 0, n = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (!a[i + 3] && !b[i + 3]) continue;
				n++;
				sum += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3;
			}
			// a point of the front face (u runs with x on a box's +Z face), projected to a pixel (row 0 = bottom)
			live.geometry.computeBoundingBox();
			const bb = live.geometry.boundingBox;
			const at = (px, fu) => {
				const p = new THREE.Vector3(bb.min.x + (bb.max.x - bb.min.x) * fu, (bb.min.y + bb.max.y) / 2, bb.max.z).project(da.cam);
				const x = Math.min(S - 1, Math.floor(((p.x + 1) / 2) * S)), y = Math.min(S - 1, Math.floor(((p.y + 1) / 2) * S));
				const i = (y * S + x) * 4;
				return [px[i], px[i + 1], px[i + 2]];
			};
			const top = (px) => {
				const p = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.max.y, (bb.min.z + bb.max.z) / 2).project(da.cam);
				const i = (Math.floor(((p.y + 1) / 2) * S) * S + Math.floor(((p.x + 1) / 2) * S)) * 4;
				return [px[i], px[i + 1], px[i + 2], px[i + 3]];
			};
			const facts = (m) => ({ type: m.type, color: m.color?.getHexString(), em: m.emissive?.getHexString(), emI: m.emissiveIntensity, emMap: !!m.emissiveMap, map: !!m.map, light: !!m.lightMap, ao: !!m.aoMap, lightI: m.lightMapIntensity });
			return { diff: n ? sum / n : 255, covered: n, left: at(b, 0.15), right: at(b, 0.85), liveLeft: at(a, 0.15), liveRight: at(a, 0.85), top: top(b), liveTop: top(a), liveM: facts(live.material), fileM: facts(fileMesh.material) };
		}, [text, ids[name], name, ambient]);

	// ---------------------------------------------------------------- 2. option on (the default)
	console.log('\n=== 2. option on ===');
	const opt = await A.page.evaluate(() => { let o; window.__tp.test.v1.saveOptions.saveOptions.subscribe((v) => (o = v))(); return { on: o.bakeLooks, size: o.bakeLookSize }; });
	h.check(opt.on === true && opt.size === 1024, '2.0 the option is on by default, at 1024 px (' + short(opt) + ')');
	const before = await sceneFacts();
	h.check(before.rampDriven && !before.rampOwnMap && before.floorLight, '2.0b premise: shader on, no own map, floor baked (' + short(before) + ')');
	const onText = await exportFile();
	h.check((await selectedCount()) === Object.keys(ids).length, '2.0c premise: the whole set was selected');
	const on = fileLooks(onText);
	const report = await A.page.evaluate(() => window.__tp.test.v1.gltfLookBake.lastLookBake);
	console.log('file (on): ' + short(on.out) + ' images=' + on.images);
	console.log('bake: ' + short(report));
	console.log('light passes: ' + JSON.stringify(report?.light ?? null).slice(0, 700));
	h.check(on.out.Ramp?.color !== null && on.out.Ramp?.color !== undefined, '2.1 the ramp box carries a colour texture');
	h.check(on.out.Floor?.emissive !== null && on.out.Floor?.emissive !== undefined, '2.2 the floor carries the baked light as an emissive texture');
	h.check(on.out.Floor?.ao !== null && on.out.Floor?.ao !== undefined, '2.3 ...and the bake AO as its occlusion texture');
	h.check(on.out.Crate?.emissive !== null && on.out.Crate?.emissive !== undefined, '2.4 the crate (baked light, no shader) too');
	h.check(on.out.Bare?.color === null, '2.5 the no-UV box is exported plain');
	h.check(!!report?.skipped?.some((s) => s.name === 'Bare' && /no UVs/.test(s.why)), '2.6 ...and named in the summary with the reason (' + short(report?.skipped) + ')');
	h.check(on.out.Plain?.color === null && on.out.Plain?.emissive === null, '2.7 the plain box (no shader, no baked light) gets nothing new');
	const summary = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.toastStore.subscribe((l) => r(l.map((t) => (typeof t === 'string' ? t : t.text)).join(' | ')))()));
	h.check(/Baked the look of \d+ objects? into textures/.test(summary) && /"Bare" \(no UVs/.test(summary), '2.8 the person reads the summary line (' + summary.slice(0, 240) + ')');
	h.check(!/shader graphs? (was|were) not exported/i.test(summary), '2.9 ...and not the old "shader not exported" note');

	// ---------------------------------------------------------------- 4. the scene is unchanged
	console.log('\n=== 4. the scene is unchanged ===');
	const after = await sceneFacts();
	h.check(JSON.stringify(after) === JSON.stringify(before), '4.1 shader, own map, light map, undo depth and objects are as before (' + short(after) + ')');

	// ---------------------------------------------------------------- 5. option off
	console.log('\n=== 5. option off ===');
	await A.page.evaluate(() => window.__tp.test.v1.saveOptions.setSaveOptions({ bakeLooks: false }));
	const offText = await exportFile();
	const off = fileLooks(offText);
	console.log('file (off): ' + short(off.out) + ' images=' + off.images);
	h.check(off.out.Ramp?.color === null && off.out.Floor?.emissive === null && off.out.Floor?.ao === null, '5.1 option off: no baked textures (the old output)');
	h.check(off.images === 0, '5.2 ...no images at all in this scene (' + off.images + ')');
	// the selection set's blue tint is a selection look: the floor (no glow of its own) leaves with none
	h.check(off.out.Floor?.factor === null, '5.3 the selection tint is not written as emissive (' + short(off.out.Floor?.factor) + ')');

	// ---------------------------------------------------------------- 3. what you see (on vs off, against the scene)
	console.log('\n=== 3. what you see ===');
	// the scene's own look: no selection tint on the live materials
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	const rampOn = await drawPair(onText, 'Ramp', 3);
	const rampOff = await drawPair(offText, 'Ramp', 3);
	// faint ambient: what shows is the baked light (the scene's light map, the file's emissive)
	const floorOn = await drawPair(onText, 'Floor', 0.05);
	const floorOff = await drawPair(offText, 'Floor', 0.05);
	console.log('ramp on ' + short(rampOn) + '\nramp off ' + short(rampOff) + '\nfloor on ' + short(floorOn) + '\nfloor off ' + short(floorOff));
	// blue on the left, red on the right: (blue - red) falls by more than 60 from u = 0.15 to u = 0.85
	const ramp = (l, r) => !!l && !!r && l[2] - l[0] - (r[2] - r[0]) > 60;
	h.check(ramp(rampOn.liveLeft, rampOn.liveRight), '3.0 premise: the scene draws the ramp (' + short([rampOn.liveLeft, rampOn.liveRight]) + ')');
	h.check(ramp(rampOn.left, rampOn.right), '3.1 the file draws it too (' + short([rampOn.left, rampOn.right]) + ')');
	h.check(!ramp(rampOff.left, rampOff.right), '3.1b counterfactual: the option-off file does not (' + short([rampOff.left, rampOff.right]) + ')');
	h.check(rampOn.covered > 500 && rampOn.diff < 25, '3.2 the ramp box matches the scene within 25/255 (' + rampOn.diff.toFixed(1) + ')');
	h.check(rampOff.diff > rampOn.diff + 15, '3.3 counterfactual: the option-off file does not (' + rampOff.diff.toFixed(1) + ')');
	h.check(floorOn.covered > 500 && floorOn.diff + 10 < floorOff.diff, '3.4 the floor with its baked light is closer to the scene than without (' + floorOn.diff.toFixed(1) + ' < ' + floorOff.diff.toFixed(1) + ')');
	h.check(floorOn.diff < 25, '3.5 ...within 25/255');

	// ---------------------------------------------------------------- 6. Cancel
	console.log('\n=== 5b. an autosave is writing ===');
	// a save has the baked light off the objects while it writes: the export waits for it
	await A.page.evaluate(() => {
		const T = window.__tp.test.v1;
		T.saveOptions.setSaveOptions({ bakeLooks: true });
		const back = T.flowRuntime.parkAnimatedAtBase();
		setTimeout(back, 1500);
	});
	const during = fileLooks(await exportFile());
	h.check(during.out.Floor?.emissive != null && during.out.Crate?.emissive != null, '5b.1 baked light is in the file (' + short(during.out) + ')');
	h.check(during.out.Ramp?.color != null && during.out.Ramp?.emissive != null, '5b.2 ...and the shader box has its colour and its light');

	console.log('\n=== 6. Cancel ===');
	await A.page.evaluate(() => window.__tp.test.v1.saveOptions.setSaveOptions({ bakeLooks: true }));
	// press the progress row's own Cancel the moment the row appears
	await A.page.evaluate(() => {
		const T = window.__tp.test.v1;
		const stop = T.toastStore.subscribe((list) => {
			const row = list.find((t) => t && t.id === 'gltf-look-bake');
			const cancel = row?.actions?.find((a) => a.label === 'Cancel');
			if (cancel && !window.__lookBakeCancelled) {
				window.__lookBakeCancelled = true;
				queueMicrotask(() => cancel.action());
			}
		});
		window.__lookBakeStop = stop;
	});
	let downloaded = false;
	const onDownload = () => (downloaded = true);
	A.page.on('download', onDownload);
	await selectAll();
	await A.page.evaluate(() => window.__tp.test.v1.fileHandler.save('gltf'));
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.gltfLookBake.lastLookBake?.cancelled), (v) => v === true, '6.1 the bake stops on Cancel', 30000);
	await A.page.waitForTimeout(2500);
	A.page.off('download', onDownload);
	await A.page.evaluate(() => window.__lookBakeStop?.());
	h.check(!downloaded, '6.2 no file after Cancel');
	const cancelLine = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.toastStore.subscribe((l) => r(l.map((t) => (typeof t === 'string' ? t : t.text)).join(' | ')))()));
	h.check(/Export cancelled/.test(cancelLine), '6.3 the person is told (' + cancelLine.slice(0, 160) + ')');

	// ---------------------------------------------------------------- 7. a phone
	console.log('\n=== 7. a phone ===');
	await A.page.evaluate(() => window.__tp.test.v1.phoneShell.phoneShellActive.set(true));
	const phoneText = await exportFile();
	await A.page.evaluate(() => window.__tp.test.v1.phoneShell.phoneShellActive.set(false));
	const phone = fileLooks(phoneText);
	const phoneReport = await A.page.evaluate(() => window.__tp.test.v1.gltfLookBake.lastLookBake);
	h.check(/desktop only/.test(phoneReport?.refused ?? ''), '7.1 refused with the desktop-only line (' + short(phoneReport) + ')');
	h.check(phone.out.Ramp?.color === null && phone.out.Floor?.emissive === null, '7.2 the file carries plain materials');

	await h.finish(browser);
});
