// TORN CLOTH, one person making it: every way in ends in the same settings, and Play tears it.
//   1  the Inspector: Tears on, a preset, off again
//   2  the AI: update_objects sets cloth.tear*, a blade that is not there is refused, create_flow_nodes makes a Tear Cloth
//   3  save and open keep the settings and the node; the rags hang again
//   3b photo mode draws the rags, not the whole sheet
//   4  Play, with nothing simulating: the node tears it in strips; back in the editor it is whole
//   5  Simulate in the editor, with no body in the scene
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const errors = [];
	A.page.on('console', (m) => /WebGLProgram|shader error|\[cloth\]|tear cloth failed/i.test(m.text()) && errors.push(m.text().slice(0, 300)));
	const tp = (fn, arg) => A.page.evaluate(fn, arg);
	await tp(() => {
		const S = window.__tp.test.v1;
		const read = (s) => {
			let v;
			s.subscribe((x) => (v = x))();
			return v;
		};
		window.__te = { S, read, named: (n) => read(S.objectsGroup).children.find((o) => o.name === n), item: async (n) => (await S.softProps.loadSoft()).softState().items.find((i) => i.uuid === window.__te.named(n)?.uuid) ?? null };
	});
	const tear = (n) => tp((k) => window.__te.named(k)?.userData.cloth?.tear ?? null, n);
	const item = (n) => tp(async (k) => { const i = await window.__te.item(k); return i && { ...i, points: null }; }, n);
	const ai = (name, args) => tp(([n, a]) => window.__te.S.aiTools.executeAiTool(n, a), [name, args]);

	// ---- 2 (the AI makes what 1 then edits)
	const made = await ai('create_objects', { objects: [{ kind: 'primitive', primitive: 'Curtain', name: 'Banner', position: [0, 3, 0] }, { kind: 'primitive', primitive: 'Box', name: 'Blade', position: [4, 3, 0] }] });
	const ids = await tp(() => ({ banner: window.__te.named('Banner')?.uuid, blade: window.__te.named('Blade')?.uuid }));
	h.check(!!ids.banner && !!ids.blade, 'setup: a curtain and a box ' + JSON.stringify(made).slice(0, 160));
	const wrote = await ai('update_objects', { updates: [{ uuid: ids.banner, set: { 'cloth.tearStrength': 0.9, 'cloth.tearSeam': 'strips', 'cloth.tearBlade': ids.blade, 'cloth.tearFray': 0.7 } }] });
	await h.eventually(() => tear('Banner'), (t) => t?.on === true && t.strength === 0.9 && t.seam === 'strips' && t.fray === 0.7 && t.blades[0] === ids.blade, '2: the AI sets how it tears ' + JSON.stringify(wrote).slice(0, 200));
	const bad = await ai('update_objects', { updates: [{ uuid: ids.banner, set: { 'cloth.tearBlade': 'nobody' } }] });
	h.check(/no such object/.test(JSON.stringify(bad)) && (await tear('Banner')).blades[0] === ids.blade, '2: a blade that is not there is refused, the old one stays ' + JSON.stringify(bad).slice(0, 160));
	const flow = await ai('create_flow_nodes', { graph: 'scene', text: `n1 = keypress {code: "KeyK"}\nn2 = tearcloth {how: "strips", target: "${ids.banner}"}\nn1 -> n2.trigger` });
	const nodes = () => tp(() => window.__te.read(window.__te.S.flowNodes).filter((n) => n.type === 'tearcloth').map((n) => ({ how: n.data.how, target: n.data.target })));
	await h.eventually(nodes, (v) => v.length === 1 && v[0].how === 'strips' && v[0].target === ids.banner, '2: and makes a Tear Cloth node ' + JSON.stringify(flow).slice(0, 200));

	// ---- 1
	await tp((u) => (window.__te.S.objectActions.selectObject(u), window.__te.S.inspectorClose.set(false)), ids.banner);
	const chip = (id) => A.page.locator('#' + id);
	await chip('tear-no').waitFor({ state: 'attached', timeout: 20000 });
	const press = (id) => chip(id).evaluate((el) => el.click());
	await press('tear-no');
	await h.eventually(() => tear('Banner'), (t) => t === null, '1: Tears off', 10000);
	await press('tear-weak');
	await h.eventually(() => tear('Banner'), (t) => t?.on === true && t.strength === 0.2, '1: a preset', 10000);
	await tp(() => window.__te.S.history.undo());
	await h.eventually(() => tear('Banner'), (t) => t === null, '1: one undo takes it back', 10000);
	await tp(() => window.__te.S.history.redo());
	await tp(() => window.__te.S.inspectorClose.set(true));

	// ---- 3
	await ai('update_objects', { updates: [{ uuid: ids.banner, set: { 'cloth.tearWorn': 0.5 } }] });
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.torn > 10, '3: worn: it hangs in rags', 40000);
	const rags = (await item('Banner')).torn;
	await tp(async () => {
		const { S } = window.__te;
		const zip = await S.sessions.exportSessionZip(S.sessions.buildSessionPayload('tear', { thumbnail: false }), { assets: false, packs: false, flow: true });
		S.commandsHandler.sceneCommand('/clear all');
		await S.sessions.applySession(await S.sessions.importSessionZip(zip.buffer ?? zip), { backup: false, quiet: true });
	});
	await h.eventually(() => tear('Banner'), (t) => t?.on === true && t.worn === 0.5, '3: opened again it tears the same way', 20000);
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.torn === rags, '3: and hangs in the same rags', 40000);
	h.check((await nodes()).length === 1, '3: with its node');

	// ---- 3b: it glows red, so a picture measures its shape. The rags have gaps, the whole sheet has none
	const redIn = (/** @type {string} */ png) =>
		tp(async (t) => {
			const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + t)).blob());
			const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
			c.drawImage(img, 0, 0);
			const { data, width, height } = c.getImageData(0, 0, img.width, img.height);
			let n = 0;
			for (let y = Math.round(height * 0.13); y < height * 0.8; y++)
				for (let x = Math.round(width * 0.06); x < width * 0.94; x++) {
					const i = (y * width + x) * 4;
					if (data[i] >= 60 && data[i] >= 2 * data[i + 1] && data[i] >= 2 * data[i + 2]) n++;
				}
			return n / (width * height);
		}, png);
	const photo = async () => {
		const out = await tp(async () => {
			const { S } = window.__te;
			const own = window.__te.named('Banner').geometry;
			try {
				const { blob } = await (await S.photo.render()).renderPhoto({ samples: 4, seconds: 60, width: 1280, height: 720, denoise: false });
				const b = new Uint8Array(await blob.arrayBuffer());
				let t = '';
				for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
				return { png: btoa(t), back: window.__te.named('Banner').geometry === own };
			} catch (e) {
				return { error: String(e?.message ?? e) };
			}
		});
		return out.error ? out : { ...out, png: '', red: await redIn(out.png) };
	};
	await tp(() => {
		const { S, read, named } = window.__te;
		const o = named('Banner');
		o.material.color.set('#ff0000');
		o.material.emissive?.set('#ff0000');
		S.environment.setWind(null);
		S.objectActions.deselectObject();
		read(S.globalCamera).position.set(o.position.x, o.position.y, o.position.z + 5);
		const k = read(S.orbitControls);
		k?.target?.copy(o.position);
		k?.update?.();
	});
	await ai('update_objects', { updates: [{ uuid: await tp(() => window.__te.named('Banner').uuid), set: { 'cloth.tearWorn': 1 } }] });
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.torn > rags && i.age >= 1, '3b: worn to shreds', 40000);
	await A.page.waitForTimeout(1500);
	const seen = await redIn((await A.page.screenshot()).toString('base64'));
	const torn = await photo();
	h.check(!torn.error && torn.back && seen > 0.01, '3b: a photo of it, the stored mesh put back ' + JSON.stringify(torn));

	// ---- 4
	await ai('update_objects', { updates: [{ uuid: (await tp(() => window.__te.named('Banner').uuid)), set: { 'cloth.tearWorn': 0 } }] });
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.torn === 0 && i.age >= 1, '4: mended', 40000);
	const whole = await photo();
	// the view also eats the edges away (clothLook.js), the photo does not: nearer to the view than to the whole sheet
	h.check(!whole.error && torn.red < whole.red * 0.95 && Math.abs(torn.red - seen) < whole.red - torn.red, '3b: the photo shows the rags as the view does, not the whole sheet ' + JSON.stringify({ seen, torn: torn.red, whole: whole.red }));
	await tp(() => window.__te.S.playMode.requestPlay());
	await h.eventually(() => tp(() => window.__te.read(window.__te.S.isLocked) === true), (v) => v, '4: playing', 30000);
	h.check((await item('Banner')).rips === 0, '4: whole at the start');
	await A.page.keyboard.press('k');
	await h.eventually(() => item('Banner'), (i) => i?.rips > 0 && i.torn > 0, '4: the key tears it in strips', 30000);
	await tp(() => window.__te.S.playMode.exitPlay?.());
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.rips === 0 && i.torn === 0, '4: out of Play it is whole again', 40000);

	// ---- 5: nothing here has a body: a run starts all the same, or this cloth could never tear in the editor
	const sim = () => tp(() => window.__te.read(window.__te.S.physics.simulating));
	await tp(() => (window.__te.S.objectActions.deselectObject(), window.__te.S.physics.toggleSimulation()));
	await h.eventually(sim, (v) => v === true, '5: Simulate runs a scene that has only cloth', 30000);
	await A.page.keyboard.press('k');
	await h.eventually(() => item('Banner'), (i) => i?.rips > 0, '5: and it tears', 30000);
	await tp(() => window.__te.S.physics.stopSimulation());
	await h.eventually(() => item('Banner'), (i) => i?.drawn && i.rips === 0, '5: stopped, whole again', 40000);
	h.check(errors.length === 0, 'no shader or cloth errors ' + JSON.stringify(errors.slice(0, 2)));
	await h.finish(browser);
});
