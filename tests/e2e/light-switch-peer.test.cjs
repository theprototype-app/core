// WHAT ANOTHER PERSON DOES TO A LIGHT DOES NOT STOP OR BLACKEN THE PICTURE HERE (others-see-light). A edits in the standard view,
// B looks on in the Cinematic view: B's canvas is read during each change and after it, and B's own list of preparations.
//   1. a shadow off (update_objects, the tool of the connected AI), its undo, its redo
//   2. a light deleted, the undo, the redo
//   3. only the brightness: nothing to prepare, the light on B stays the same object
//   4. programs slowed on B: "Preparing light" stands on B, not on A, and goes
// Counterfactual, run on a99d87667 (parts 1 to 3): no preparation on B in 1 (all three) and in both undos of 2, a new object in 3. No picture was black there either.
//   APP_URL=https://theprototype.app:7233/ e2e-slot --dev $PWD 7233 -- env E2E_GPU=1 node tests/e2e/light-switch-peer.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

setTimeout(() => {
	console.log('SCRIPT FAILED: light-switch-peer watchdog, over 360 s');
	process.exit(1);
}, 360000).unref();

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
		const out = { all: [], floor: [], note: 0, n0: s.lightArrival?.lightArrivalDebug?.().length ?? 0, on: true };
		window.__look = out;
		(async () => {
			while (out.on) {
				await new Promise((r) => requestAnimationFrame(r)); // right after the app drew it (later the canvas reads blank)
				ctx.clearRect(0, 0, 160, 90);
				if (canvas?.isConnected) ctx.drawImage(canvas, 0, 0, 160, 90);
				out.all.push(mean(0, 0, 160, 90));
				out.floor.push(mean(60, 50, 40, 20));
				if (document.getElementById('light-note')) out.note++;
				await new Promise((r) => setTimeout(r, 30));
			}
		})();
	});
const arrivals = (page) => page.evaluate(() => (window.__tp.test.v1.lightArrival?.lightArrivalDebug?.() ?? []).slice(window.__look.n0).map((a) => ({ how: a.how, ready: a.ready, failed: a.failed })));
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
			window.__lights = () => { const l = []; read(s.objectsGroup).traverse((o) => o.isLight && l.push(o)); return l; };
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

	// ---- 1. a shadow
	const off = await step('1. shadow off', 'shadowOff', 'false,true', lit);
	const on = await step('1. undo', 'undo', 'true,true', off);
	h.check(Math.abs(end(on.floor) - end(lit.floor)) < 4, `1. undo: B's picture is as it was (floor ${end(lit.floor)} and ${end(on.floor)})`);
	const off2 = await step('1. redo', 'redo', 'false,true', on);

	// ---- 2. a light
	const gone = await step('2. delete', 'remove', 'false', off2);
	h.check(end(gone.floor) < end(off2.floor) * 0.95, `2. B's picture shows that a light is gone (floor ${end(off2.floor)} > ${end(gone.floor)})`);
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

	h.check((await mode()) === 'on', 'the Cinematic view is still on at B');
	if (process.env.SHOT) await B.page.screenshot({ path: process.env.SHOT });
	await h.finish(browser);
});
