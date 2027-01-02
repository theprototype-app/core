// WHAT ANOTHER PERSON DOES TO A LIGHT DOES NOT STOP OR BLACKEN THE PICTURE HERE (others-see-light). A edits in the standard view,
// B looks on in the Cinematic view: B's canvas is read during each change and after it, and B's own list of preparations.
//   1. a shadow off (update_objects, the tool of the connected AI), its undo, its redo
//   2. a light deleted, the undo, the redo
//   3. only the brightness: nothing to prepare, the light on B stays the same object
//   4. programs slowed on B: "Preparing light" stands on B, not on A, and goes
//   5. hidden and shown: a light, an object with a light in it
//   6. a prefab update that brings one light more; its undo
//   7. a light inside a light: only its brightness, then taken away
//   8. a large model (its own file) with a light beside it, deleted and brought back
// PARTS=1-4 or PARTS=5-8 runs a half (two runs side by side); none = all.
// Counterfactual, run on a99d87667 (parts 1 to 3): no preparation on B in 1 (all three) and in both undos of 2, a new object in 3. No picture was black there either.
// Parts 5 to 8 on b5ca345b2: ten rows red (no preparation for hide, show, the undos, the inner light; new light objects after a prefab update). Never black there either.
// Needs a browser in which the Cinematic view starts: on Windows one with the DXC shader compiler (installed Chrome), not the pc slots' own (battery-host-skip.json).
//   APP_URL=https://theprototype.app:7233/ e2e-slot --dev $PWD 7233 -- env E2E_GPU=1 node tests/e2e/light-switch-peer.test.cjs
const h = require('./helpers.cjs');
const [FIRST, LAST] = (process.env.PARTS ?? '1-8').split('-').map(Number);
const part = (/** @type {number} */ n) => n >= FIRST && n <= LAST;
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

setTimeout(() => {
	console.log('SCRIPT FAILED: light-switch-peer watchdog, over 420 s');
	process.exit(1);
}, 420000).unref();

/** from now on B's page looks at its own canvas in every frame it can: mean light (0-255) of the picture and of the floor @param {any} page */
const look = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const c = document.createElement('canvas');
		c.width = 160;
		c.height = 90;
		const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
		const mean = (x, y, w, hh) => {
			const d = ctx.getImageData(x, y, w, hh).data;
			let sum = 0;
			for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
			return +(sum / (d.length / 4)).toFixed(1);
		};
		const canvas = document.getElementById('cinematic-canvas');
		const out = { all: [], floor: [], note: 0, seen: s.lightArrival?.lightArrivalDebug?.().at(-1),  on: true };
		window.__look = out;
		(async () => {
			while (out.on) {
				await new Promise((r) => requestAnimationFrame(r)); // right after the app drew it (later the canvas reads blank)
				ctx.clearRect(0, 0, 160, 90);
				if (canvas?.isConnected) {
					// packed by the canvas itself: a drawImage of a WebGPU canvas reads empty in Chrome and Edge 159 on Windows
					const img = new Image();
					img.src = canvas.toDataURL('image/jpeg', 0.9);
					await img.decode();
					ctx.drawImage(img, 0, 0, 160, 90);
				}
				out.all.push(mean(0, 0, 160, 90));
				out.floor.push(mean(60, 50, 40, 20));
				if (document.getElementById('light-note')) out.note++;
				await new Promise((r) => setTimeout(r, 30));
			}
		})();
	});
// (the app keeps the last 20: counted from the last one seen, not by number)
const arrivals = (page) => page.evaluate(() => (window.__tp.test.v1.lightArrival?.lightArrivalDebug?.() ?? []).filter((a, i, l) => i > l.indexOf(window.__look.seen)).map((a) => ({ how: a.how, ready: a.ready, failed: a.failed })));
const least = (/** @type {number[]} */ l) => Math.min(...l);
const end = (/** @type {number[]} */ l) => l[l.length - 1];

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const view = { viewport: { width: 960, height: 600 } };
	const A = await h.setupPage(browser, 'A', { context: view });
	const B = await h.setupPage(browser, 'B', {
		context: view,
		storage: { debugCinematicSoftware: '1', autoQuality: 'false' },
		// part 4: the answer comes late, the call is the same (before the app starts: it keeps the function it finds)
		init: () => {
			const proto = window.GPUDevice?.prototype, make = proto?.createRenderPipelineAsync;
			if (!make) return;
			proto.createRenderPipelineAsync = async function (d) {
				const p = make.call(this, d);
				if (window.__late) await new Promise((r) => setTimeout(r, window.__late));
				return p;
			};
		}
	});
	const offered = await B.page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(B.page);
	for (const p of [A, B])
		await p.page.evaluate(() => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			window.__lights = () => { const l = []; read(s.objectsGroup).traverseVisible((o) => o.isLight && l.push(o)); return l; };
		});
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const add = (kind, x, y) => {
			s.commandsHandler.sceneCommand('/create ' + kind);
			const o = read(s.selectedObject);
			o.position.set(x, y, 0);
			o.material.color.set('#c8c8c8');
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			return o;
		};
		add('box', 0, 0).scale.set(8, 0.1, 8);
		add('sphere', -1, 1.2);
		add('box', 1, 1.2);
		s.commandsHandler.sceneCommand('/light point');
		s.commandsHandler.sceneCommand('/light point');
		window.__lights().forEach((l, i) => { l.position.set(i ? -2 : 2, 3, 2); l.castShadow = true; l.updateMatrixWorld(true); });
		const [first, second] = window.__lights().map((l) => l.uuid);
		s.selectedObjects?.set?.([]);
		const set = (row) => s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: first, ...row }] }, { physics: true, person: true });
		window.__do = {
			nothing: () => {},
			shadowOff: () => set({ castShadow: false }),
			bothOff: () => s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: second, castShadow: false }] }, { physics: true, person: true }),
			dim: () => set({ intensity: window.__lights()[0].intensity * 0.5 }),
			remove: () => s.commandsHandler.sceneCommand('/clear ' + second),
			hide: () => s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: second, visible: false }] }, { physics: true, person: true }),
			undo: () => s.history.undo(),
			redo: () => s.history.redo()
		};
	});
	await h.connect(B, A);
	const lamps = (/** @type {any} */ p) => p.page.evaluate(() => window.__lights().map((l) => l.castShadow).sort().join());
	await h.eventually(() => lamps(B), (v) => v === 'true,true', 'premise: B has both lights with their shadows', 20000);
	await B.page.evaluate(() => {
		window.__tp.test.v1.cinematicState.setCinematicQuality('high');
		void window.__tp.test.v1.cinematicState.setCinematic(true);
	});
	const mode = () => B.page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; });
	await h.eventually(mode, (m) => m === 'on', 'premise: the Cinematic view is on at B', 90000);
	await B.page.waitForTimeout(8000);

	/** A does `what`; B is looked at until its lights read `want` and its preparation (if any) is over
	 * @param {string} label @param {string} what @param {string} want @param {any} before @param {boolean} [prepared] */
	const step = async (label, what, want, before, prepared = true) => {
		await look(B.page);
		await A.page.evaluate((what) => window.__do[what](), what);
		await h.eventually(() => lamps(B), (v) => v === want, `${label}: B's scene has it (${want || 'none'})`, 8000);
		for (let i = 0; i < 20 && prepared && !(await arrivals(B.page)).length; i++) await B.page.waitForTimeout(300);
		await B.page.waitForTimeout(1500);
		const made = await arrivals(B.page);
		const r = await B.page.evaluate(() => ((window.__look.on = false), window.__look));
		if (before) {
			h.check(r.all.length >= 5 && least(r.all) > end(before.all) * 0.4 && least(r.floor) > end(before.floor) * 0.3, `${label}: no picture at B is black (darkest ${least(r.all)} / floor ${least(r.floor)}, before ${end(before.all)} / ${end(before.floor)}, ${r.all.length} pictures)`);
			if (prepared) h.check(made.length > 0 && made.every((/** @type {any} */ a) => a.how === 'cinematic' && a.failed === 0), `${label}: B made the programs beside the drawing: ${JSON.stringify(made)}`);
			else h.check(made.length === 0, `${label}: nothing to prepare at B: ${JSON.stringify(made)}`);
		}
		return r;
	};
	const lit = await step('premise', 'nothing', 'true,true', null, false);
	h.check(least(lit.all) > 25 && least(lit.floor) > 25, `premise: B's picture is lit (${end(lit.all)}, floor ${end(lit.floor)})`);

	if (part(1)) {
	// ---- 1. a shadow
	const off = await step('1. shadow off', 'shadowOff', 'false,true', lit);
	const on = await step('1. undo', 'undo', 'true,true', off);
	h.check(Math.abs(end(on.floor) - end(lit.floor)) < 4, `1. undo: B's picture is as it was (floor ${end(lit.floor)} and ${end(on.floor)})`);
	const off2 = await step('1. redo', 'redo', 'false,true', on);

	// ---- 2. a light
	const gone = await step('2. delete', 'remove', 'false', off2);
	// one light of two gone = 4.9 to 6.4 % darker here; the same reading without any change moves by 0.1 %
	h.check(end(gone.floor) < end(off2.floor) * 0.96, `2. B's picture shows that a light is gone (floor ${end(off2.floor)} > ${end(gone.floor)})`);
	const back = await step('2. undo', 'undo', 'false,true', gone);
	h.check(Math.abs(end(back.floor) - end(off2.floor)) < 4, `2. undo: B's picture is as it was (floor ${end(off2.floor)} and ${end(back.floor)})`);
	const gone2 = await step('2. redo', 'redo', 'false', back);
	await step('2. undo again', 'undo', 'false,true', gone2);

	// ---- 3. only the brightness
	const level = () => B.page.evaluate(() => { const l = window.__lights().find((x) => !x.castShadow); window.__same ??= l; return { i: l.intensity, same: l === window.__same }; });
	const was = await level();
	await step('3. brightness', 'dim', 'false,true', gone2, false);
	const now = await level();
	h.check(Math.abs(now.i - was.i / 2) < 1e-6 && now.same, `3. B's light has the new brightness and is the same light (${was.i} > ${now.i}, same ${now.same})`);

	// ---- 4. the line
	await B.page.evaluate(() => void (window.__late = 2500));
	await look(B.page);
	await A.page.evaluate(() => window.__do.bothOff()); // (a set of lights B has not had yet: one it had is made already)
	const note = (/** @type {any} */ p) => p.page.evaluate(() => document.getElementById('light-note')?.textContent ?? '');
	await h.eventually(() => note(B), (v) => v === 'Preparing light', '4. slow programs: "Preparing light" stands at B', 6000);
	h.check((await note(A)) === '', '4. not at A');
	await h.eventually(() => note(B), (v) => v === '', '4. it goes when the picture has the change', 12000);
	await B.page.evaluate(() => (window.__look.on = false));
	}

	if (part(5)) {
		if (part(1)) {
			// both lights as they were
			await A.page.evaluate(() => { window.__do.undo(); window.__do.undo(); window.__do.undo(); });
			await B.page.evaluate(() => void (window.__late = 0));
			await h.eventually(() => lamps(B), (v) => v === 'true,true', '5. premise: B has both lights with their shadows again', 20000);
			await B.page.waitForTimeout(6000);
		}
		// ---- 5. hidden and shown
		const same = (/** @type {string} */ key) => B.page.evaluate((key) => { const l = window.__lights().map((x) => x.uuid + x.id).sort().join(); const was = window[key]; window[key] = l; return was === undefined || was === l; }, key);
		await same('__ids');
		const full = await step('5. premise', 'nothing', 'true,true', null, false);
		const hidden = await step('5. hidden', 'hide', 'true', full);
		h.check(end(hidden.floor) < end(full.floor) * 0.95, `5. B's picture shows that a light is hidden (floor ${end(full.floor)} > ${end(hidden.floor)})`);
		const shown = await step('5. undo', 'undo', 'true,true', hidden);
		h.check(Math.abs(end(shown.floor) - end(full.floor)) < 4, `5. undo: B's picture is as it was (floor ${end(full.floor)} and ${end(shown.floor)})`);
		h.check(await same('__ids'), '5. the lights at B are the same lights');

		// ---- 6. a prefab with a light in it
		await A.page.evaluate(async () => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const find = (id) => read(s.objectsGroup).getObjectByProperty('uuid', id);
			const last = () => read(s.objectsGroup).children.at(-1);
			const tool = (name, args) => s.aiTools.executeAiTool(name, args, { physics: true, person: true });
			const under = async (parent, x) => {
				s.commandsHandler.sceneCommand('/light point');
				const l = last();
				await tool('update_objects', { updates: [{ uuid: l.uuid, parentUuid: parent, position: [x, 1, 0], castShadow: true }] });
				return l;
			};
			s.commandsHandler.sceneCommand('/create box');
			const box = last();
			box.position.set(0, 0.5, 2);
			await under(box.uuid, 1);
			await s.prefabs.loadPrefabs();
			const entry = await s.prefabs.savePrefab(box.uuid, 'Lamp');
			const copy = s.prefabs.instantiatePrefab(entry, { x: 2, y: 0.5, z: 2 });
			window.__copy = copy.uuid;
			s.commandsHandler.sceneCommand('/clear ' + box.uuid);
			Object.assign(window.__do, {
				prefab: async () => {
					// the prefab gets a second light
					const more = s.prefabs.instantiatePrefab(s.prefabs.prefabById(entry.id), { x: -9, y: 0.5, z: 9 });
					window.__more = more.uuid;
					await under(more.uuid, -1);
					await s.prefabs.updatePrefab(entry.id, [more.uuid], { toast: false });
					s.commandsHandler.sceneCommand('/clear ' + more.uuid);
					await s.prefabLinks.updateInstances(entry.id, { uuids: [copy.uuid], quiet: true });
				},
				prefabHidden: () => tool('update_objects', { updates: [{ uuid: copy.uuid, visible: false }] }),
				prefabGone: () => s.commandsHandler.sceneCommand('/clear ' + copy.uuid)
			});
		});
		await h.eventually(() => lamps(B), (v) => v === 'true,true,true', '6. premise: B has the copy with its light', 15000);
		await B.page.waitForTimeout(7000);
		const inCopy = () => B.page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); const l = []; g.getObjectByProperty('uuid', id)?.traverse((o) => o.isLight && l.push(o)); window.__kept ??= l[0]; return { n: l.length, kept: l.includes(window.__kept) }; }, copyId);
		const copyId = await A.page.evaluate(() => window.__copy);
		await inCopy();
		const three = await step('6. premise', 'nothing', 'true,true,true', null, false);
		const four = await step('6. prefab update', 'prefab', 'true,true,true,true', three);
		let c = await inCopy();
		h.check(c.n === 2 && c.kept, `6. the copy at B has both lights and the first is the same light (${JSON.stringify(c)})`);
		const three2 = await step('6. undo', 'undo', 'true,true,true', four);
		c = await inCopy();
		h.check(c.n === 1 && c.kept, `6. undo: one light, the same one (${JSON.stringify(c)})`);
		const two = await step('6. the copy hidden', 'prefabHidden', 'true,true', three2);
		await step('6. undo of that', 'undo', 'true,true,true', two);
		const two2 = await step('6. the copy deleted', 'prefabGone', 'true,true', two);

		// a prefab that is a light itself, with a bulb below it: both people end up with the same
		const root = await A.page.evaluate(async () => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const last = () => read(s.objectsGroup).children.at(-1);
			const tool = (row) => s.aiTools.executeAiTool('update_objects', { updates: [row] }, { physics: true, person: true });
			s.commandsHandler.sceneCommand('/light point');
			const l = last();
			const entry = await s.prefabs.savePrefab(l.uuid, 'Bulb lamp');
			const copy = s.prefabs.instantiatePrefab(entry, { x: 3, y: 3, z: 0 });
			s.commandsHandler.sceneCommand('/create sphere');
			l.add(last()); // (the AI's tool takes no light as a parent; the object list does)
			await tool({ uuid: l.uuid, castShadow: !l.castShadow });
			await s.prefabs.updatePrefab(entry.id, [l.uuid], { toast: false });
			await s.prefabLinks.updateInstances(entry.id, { uuids: [copy.uuid], quiet: true });
			s.commandsHandler.sceneCommand('/clear ' + l.uuid);
			return { copy: copy.uuid, shadow: l.castShadow };
		});
		const bulb = (/** @type {any} */ p) => p.page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); const o = g.getObjectByProperty('uuid', id); return o ? [o.castShadow, o.children.filter((c) => c.isMesh).length].join() : 'none'; }, root.copy);
		const want = root.shadow + ',1';
		await h.eventually(() => bulb(A), (v) => v === want, `6. a light as prefab: A has its new shadow and bulb (${want})`, 8000);
		await h.eventually(() => bulb(B), (v) => v === want, '6. a light as prefab: B has the same', 15000);
		await A.page.evaluate((id) => window.__tp.test.v1.commandsHandler.sceneCommand('/clear ' + id), root.copy);
		await h.eventually(() => lamps(B), (v) => v === 'true,true', '6. and it is gone again at B', 15000);
		await B.page.waitForTimeout(4000);

		// ---- 7. a light inside a light
		await A.page.evaluate(async () => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const outer = window.__lights()[0];
			// what the light panel sends: the whole light
			const send = async () => read(s.peers).send({ type: 'object', element: (await s.lightParams).lightElement(outer), override: true });
			const inner = outer.clone();
			inner.uuid = crypto.randomUUID();
			inner.position.set(0.5, 0.5, 0);
			outer.add(inner);
			await send();
			window.__inner = inner.uuid;
			Object.assign(window.__do, {
				outerDim: () => { outer.intensity *= 0.9; return send(); },
				innerGone: () => { outer.remove(outer.getObjectByProperty('uuid', window.__inner)); return send(); }
			});
		});
		await h.eventually(() => lamps(B), (v) => v === 'true,true,true', '7. premise: B has the light inside the light', 15000);
		await B.page.waitForTimeout(7000);
		const inner = await A.page.evaluate(() => window.__inner);
		const kept = () => B.page.evaluate((id) => { const l = window.__lights().find((x) => x.uuid === id); window.__in ??= l; return !!l && l === window.__in && l.parent.isLight; }, inner);
		h.check(await kept(), '7. premise: it is inside the other one at B');
		const nested = await step('7. brightness of the outer light', 'outerDim', 'true,true,true', two2, false);
		h.check(await kept(), '7. the inner light at B is the same light');
		const alone = await step('7. the inner light taken away', 'innerGone', 'true,true', nested);

		// ---- 8. a large model with a light beside it
		const rig = await A.page.evaluate(async () => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			const buf = async (u) => (await fetch(u)).arrayBuffer();
			const parse = (b) => new Promise((ok, no) => s.animatedImports.createGltfLoader().parse(b, '', ok, no));
			const knight = await buf('/avatars/knight.glb');
			const [lib, k] = [await parse(await buf('/avatars/clips.glb')), await parse(knight)];
			const index = s.modelClips.nodeIndexOf(k.scene, k.parser);
			const bytes = s.glbEdit.appendAnimations(knight, lib.animations.filter((x) => x.name === 'Idle').map((x) => s.modelClips.clipToGlbAnimation(x, index).animation));
			return s.fileHandler.importFile(new File([new Uint8Array(bytes)], 'knight.glb'), 'Knight');
		});
		await h.eventually(() => B.page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByProperty('uuid', id); }, rig), (v) => v, '8. premise: B has the model', 30000);
		const model = await A.page.evaluate(async (rig) => {
			const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			s.commandsHandler.sceneCommand('/light point');
			const l = read(s.objectsGroup).children.at(-1);
			await s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: l.uuid, position: [0, 2, 3], castShadow: true }] }, { physics: true, person: true });
			const g = await s.aiTools.executeAiTool('group_objects', { name: 'big', memberUuids: [rig, l.uuid] }, { physics: true, person: true });
			const root = read(s.objectsGroup).children.find((o) => o.getObjectByProperty('uuid', rig));
			Object.assign(window.__do, { modelGone: () => s.commandsHandler.sceneCommand('/clear ' + root.uuid) });
			return { rig, group: root.uuid, said: JSON.stringify(g).slice(0, 200), inside: !!root.getObjectByProperty('uuid', l.uuid) };
		}, rig);
		h.check(model.inside && model.group !== model.rig, `8. premise: model and light are one group (${model.said})`);
		const whole = () => B.page.evaluate((m) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByProperty('uuid', m.group)?.getObjectByProperty('uuid', m.rig); }, model);
		await h.eventually(whole, (v) => v, '8. premise: B has the group with the model', 30000);
		await h.eventually(() => lamps(B), (v) => v === 'true,true,true', '8. premise: and its light', 15000);
		await B.page.waitForTimeout(9000);
		const goneModel = await step('8. deleted', 'modelGone', 'true,true', alone);
		await step('8. undo', 'undo', 'true,true,true', goneModel);
		await h.eventually(whole, (v) => v, '8. undo: B has the model again', 20000);
	}

	h.check((await mode()) === 'on', 'the Cinematic view is still on at B');
	if (process.env.SHOT) await B.page.screenshot({ path: process.env.SHOT });
	await h.finish(browser);
});
