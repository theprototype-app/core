// LONG HAIR IN THE CINEMATIC VIEW (src/lib/cinematic/hairCover.js), on a real WebGPU adapter.
//   1. the view comes on without an error and draws the strands: hiding them changes the picture, in the hair's colour
//   3. (run before 2) a step up from Basic draws the near head as thin lines: no error, as much hair as the ribbons, and hiding it hides them
//   2. leaving gives the material back, and the standard view draws the hair again
//   APP_URL=https://theprototype.app:7208/ e2e-slot --dev $PWD 7208 -- env E2E_GPU=1 node tests/e2e/hair-cinematic.test.cjs   (SHOTS=<dir> keeps the picture)
const h = require('./helpers.cjs');
const fs = require('fs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const mode = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	});
const strands = (page) => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []);
const grab = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('basic'));
	await h.webgpuPremise(page);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		s.commandsHandler.sceneCommand('/create sphere');
		const o = read(s.selectedObject);
		o.position.set(0, 5.5, 0); // clear of the ground: its see-through shadow would lie over the ribbons, not over the lines
		o.material.color.set('#c99a78');
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#c02010' });
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		const controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(1, 6, 5);
		if (controls?.target) controls.target.set(0, 5, 0);
		cam.lookAt(0, 5, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => strands(page), (x) => x.length === 1 && x[0].strands >= 200, 'premise: the head has strands', 30000);

	// ---- 1
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', '1. the view came on', 90000);
	await page.waitForTimeout(1500);
	const on = await grab(page);
	if (process.env.SHOTS) {
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		fs.writeFileSync(process.env.SHOTS + '/hair-cinematic.png', Buffer.from(on.split(',')[1], 'base64'));
	}
	const show = (v) =>
		page.evaluate((x) => {
			let scene;
			window.__tp.test.v1.globalScene.subscribe((y) => (scene = y))();
			scene.getObjectByName('hair-strands').visible = x;
		}, v);
	await show(false);
	await page.waitForTimeout(500);
	const off = await grab(page);
	await show(true);
	/** how many pixels two pictures differ in, how many of those are red @param {string[]} two */
	const differs = (two) => page.evaluate(
		async (urls) => {
			const [a, b] = await Promise.all(
				urls.map(async (url) => {
					const img = new Image();
					img.src = url;
					await img.decode();
					const c = document.createElement('canvas');
					[c.width, c.height] = [img.width, img.height];
					const x = c.getContext('2d');
					x.drawImage(img, 0, 0);
					return x.getImageData(0, 0, c.width, c.height).data;
				})
			);
			let n = 0;
			let red = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 30) continue;
				n++;
				if (a[i] > a[i + 1] * 1.4 && a[i] > a[i + 2] * 1.4) red++;
			}
			return { n, red, share: n / (a.length / 4) };
		},
		two
	);
	const diff = await differs([on, off]);
	h.check(diff.share > 0.02, `1. the strands are in the picture (${(diff.share * 100).toFixed(1)} % of it)`);
	h.check(diff.red > diff.n * 0.4, `1. in their own colour (${diff.red} of ${diff.n})`);
	const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	h.check(d.errors.length === 0 && !d.fx?.errors?.length, `1. no error (${JSON.stringify([d.errors, d.fx?.errors]).slice(0, 600)})`);
	h.check(!d.state.notShown, `1. nothing is listed as not shown (${d.state.notShown || 'none'})`);

	// ---- 3
	const lines = () => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().hairLines);
	h.check((await lines())?.drawn === 0, '3. Basic draws ribbons');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('standard'));
	await h.eventually(lines, (x) => x?.drawn === 1 || x?.failed, '3. the head is drawn as lines', 60000);
	await page.waitForTimeout(800);
	const thin = await grab(page);
	if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/hair-cinematic-lines.png', Buffer.from(thin.split(',')[1], 'base64'));
	const red = (url) =>
		page.evaluate(async (u) => {
			const img = new Image();
			img.src = u;
			await img.decode();
			const c = document.createElement('canvas');
			[c.width, c.height] = [img.width, img.height];
			const x = c.getContext('2d');
			x.drawImage(img, 0, 0);
			const p = x.getImageData(0, 0, c.width, c.height).data;
			let [n, sum] = [0, 0];
			for (let i = 0; i < p.length; i += 4) if (p[i] > 40 && p[i] > p[i + 1] * 1.6 && p[i] > p[i + 2] * 1.6) [n, sum] = [n + 1, sum + p[i]];
			return { n, light: Math.round(sum / Math.max(n, 1)) };
		}, url);
	const [ribbon, line] = [await red(on), await red(thin)];
	const [ribbonPx, linePx] = [ribbon.n, line.n];
	h.check(linePx > ribbonPx * 0.6 && linePx < ribbonPx * 1.6, `3. as much hair as the ribbons (${linePx} against ${ribbonPx} pixels)`);
	await show(false);
	await page.waitForTimeout(500);
	const hidden = await grab(page);
	if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/hair-cinematic-hidden.png', Buffer.from(hidden.split(',')[1], 'base64'));
	const none = (await red(hidden)).n;
	const gone = (await lines())?.drawn;
	await show(true);
	// a slow computer steps down while the lines are drawn: the old picture goes on until Basic is ready, and must not take the ribbons along
	const quality = () => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().quality);
	const after = [];
	for (let i = 0; i < 5; i++) {
		await h.eventually(lines, (x) => x?.drawn === 1, `3. drawn as lines before step down ${i + 1}`, 60000);
		// one more picture of the old kind after the step has begun: on a slow computer there is always one
		const late = await page.evaluate(async () => {
			const view = await window.__tp.test.v1.cinematicState.cinematicView();
			const g = view.cinematicLiveForTest();
			const old = g.built;
			const step = view.stepDownForTest();
			const begun = !!g.rebuilding && g.built === old;
			old.render();
			await step;
			return begun;
		});
		h.check(late, `3. the old picture was drawn after step ${i + 1} had begun`);
		await h.eventually(quality, (q) => q === 'basic', `3. stepped down to Basic ${i + 1}`, 60000);
		await page.waitForTimeout(700);
		after.push((await red(await grab(page))).n);
		await page.evaluate(async () => {
			const c = window.__tp.test.v1.cinematicState;
			(await c.cinematicView()).cinematicLiveForTest().drops = 0;
			c.setCinematicQuality('basic');
			c.setCinematicQuality('standard');
		});
	}
	h.check(after.every((n) => n > ribbonPx * 0.6), `3. a step down to Basic keeps the hair, 5 times (${after.join(', ')} of ${ribbonPx} pixels)`);
	await h.eventually(lines, (x) => x?.drawn === 1, '3. and lines again after it', 60000);
	// the same quality without the lines: a head that changes from one to the other must not change its light
	const reopen = async (/** @type {boolean} */ ribbons) => {
		await page.evaluate((r) => (r ? localStorage.setItem('debugCinematicNoHairLines', '1') : localStorage.removeItem('debugCinematicNoHairLines'), void window.__tp.test.v1.cinematicState.setCinematic(false)), ribbons);
		await h.eventually(() => mode(page), (m) => m === 'off', '3. the view went off', 60000);
		await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
		await h.eventually(() => mode(page), (m) => m === 'on', '3. and on again', 90000);
		await page.waitForTimeout(1500);
	};
	await reopen(true);
	const ribbons = await grab(page);
	if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + '/hair-cinematic-ribbons.png', Buffer.from(ribbons.split(',')[1], 'base64'));
	// over the same pixels, those that are hair in both: `red` leaves the dark ones out, and the lines have more of them
	const light = await page.evaluate(async (urls) => {
		const [a, b, bare] = await Promise.all(urls.map(async (u) => {
			const img = new Image();
			img.src = u;
			await img.decode();
			const c = document.createElement('canvas');
			[c.width, c.height] = [img.width, img.height];
			c.getContext('2d').drawImage(img, 0, 0);
			return c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		}));
		const far = (p, i) => Math.max(Math.abs(p[i] - bare[i]), Math.abs(p[i + 1] - bare[i + 1]), Math.abs(p[i + 2] - bare[i + 2])) > 12;
		let [n, x, y] = [0, 0, 0];
		for (let i = 0; i < a.length; i += 4) if (far(a, i) && far(b, i)) [n, x, y] = [n + 1, x + a[i], y + b[i]];
		return { n, lines: +(x / Math.max(n, 1)).toFixed(1), ribbons: +(y / Math.max(n, 1)).toFixed(1) };
	}, [thin, ribbons, hidden]);
	h.check((await lines()) === null && light.n > 50000 && Math.abs(light.lines / light.ribbons - 1) < 0.12, `3. as light as the ribbons: neither is shaded a second time (${light.lines} against ${light.ribbons} over ${light.n} pixels)`);
	await reopen(false);
	await h.eventually(lines, (x) => x?.drawn === 1, '3. the lines are back', 60000);
	h.check(gone === 0 && none < linePx * 0.2, `3. a hidden head has no lines (${gone} drawn; ${none} red pixels are its scalp)`);
	const e = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	h.check(e.errors.length === 0 && !e.hairLines.failed, `3. no error (${JSON.stringify(e.errors).slice(0, 600)})`);

	// ---- 4: hair given, cut and made longer while the view is on. Its grid was not handed over before the first count, and the card refused the frame
	for (const change of [{ style: 'none' }, { style: 'bob' }, { style: 'curly' }, { length: 0.6 }, { style: 'long' }]) {
		await page.evaluate((change) => {
			let scene;
			const s = window.__tp.test.v1;
			s.globalScene.subscribe((x) => (scene = x))();
			let o;
			scene.traverse((x) => x.userData?.hair && (o = x));
			s.hairActions.setObjectHair(o.uuid, change);
		}, change);
		await page.waitForTimeout(1200);
	}
	await h.eventually(() => strands(page), (x) => x.length === 1 && x[0].strands >= 200, '4. the new haircut has strands', 30000);
	const cut = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	h.check((await mode(page)) === 'on' && cut.errors.length === 0, `4. a haircut in the view gives no error (${JSON.stringify(cut.errors).slice(0, 400)})`);

	// a short straight cut has no waves, and was a painted cap without one hair
	await page.evaluate(() => {
		let scene;
		const s = window.__tp.test.v1;
		s.globalScene.subscribe((x) => (scene = x))();
		let o;
		scene.traverse((x) => x.userData?.hair && (o = x));
		s.hairActions.setObjectHair(o.uuid, { style: 'short' });
	});
	await page.waitForTimeout(2500);
	const shortOn = await grab(page);
	await show(false);
	await page.waitForTimeout(500);
	const short = await differs([shortOn, await grab(page)]);
	await show(true);
	h.check(short.share > 0.004, `4. a short cut has strands in the picture (${(short.share * 100).toFixed(2)} % of it)`);

	// 5. each cut: what is prepared is what the drawing asks for, and the first hair of a scene puts the picture together with its mask
	const five = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		const view = await s.cinematicState.cinematicView();
		const scene = read(s.globalScene);
		const heads = [];
		read(s.objectsGroup).traverse((o) => o.userData.hair && heads.push(o));
		for (const o of heads) s.hairActions.setObjectHair(o.uuid, { style: 'none' });
		await wait(1500);
		const bare = view.cinematicDebug().masked;
		const made = [];
		const was = GPUDevice.prototype.createShaderModule;
		GPUDevice.prototype.createShaderModule = function (d) {
			if (/aRoot/.test(d.code)) made.push({ code: d.code, shown: scene.children.some((c) => c.name === 'hair-strands' && c.visible) });
			return was.call(this, d);
		};
		// the lines' points: made ready beside the drawing, or by a picture that waits for them
		const [codes, points] = [new WeakMap(), { beside: 0, late: 0 }];
		const [pipe, pipeAsync, module] = [GPUDevice.prototype.createRenderPipeline, GPUDevice.prototype.createRenderPipelineAsync, GPUDevice.prototype.createShaderModule];
		GPUDevice.prototype.createShaderModule = function (d) {
			const m = module.call(this, d);
			codes.set(m, d.code);
			return m;
		};
		const ofPoints = (d) => d.primitive?.topology === 'point-list' && /aRoot/.test(codes.get(d.vertex.module) ?? '');
		GPUDevice.prototype.createRenderPipeline = function (d) {
			if (ofPoints(d)) points.late++;
			return pipe.call(this, d);
		};
		GPUDevice.prototype.createRenderPipelineAsync = function (d) {
			if (ofPoints(d)) points.beside++;
			return pipeAsync.call(this, d);
		};
		const out = {};
		let masked = null;
		for (const style of ['bob', 'long', 'curly', 'short', 'spiky']) {
			// the view keeps the programs of the last cuts: out and in again, so that this one has to make its own
			await s.cinematicState.setCinematic(false);
			await s.cinematicState.setCinematic(true);
			await wait(1000);
			made.length = 0;
			s.hairActions.setObjectHair(heads[0].uuid, { style, color: '#c02010' });
			await wait(3000);
			masked ??= view.cinematicDebug().masked;
			const before = new Set(made.filter((m) => !m.shown).map((m) => m.code));
			// (its shadow is not prepared: a program without the way to the eye; the points of its lines come when it stands: they do not move from picture to picture)
			const own = (m) => /positionViewDirection/.test(m.code) && /positionPrevious/.test(m.code);
			const late = made.filter((m) => m.shown && !before.has(m.code));
			out[style] = { prepared: before.size, late: late.filter(own).length };
			s.hairActions.setObjectHair(heads[0].uuid, { style: 'none' });
			await wait(700);
		}
		// and back to a cut it had a moment ago: nothing is made
		made.length = 0;
		s.hairActions.setObjectHair(heads[0].uuid, { style: 'spiky', color: '#c02010' });
		await wait(3000);
		const back = made.length;
		[GPUDevice.prototype.createRenderPipeline, GPUDevice.prototype.createRenderPipelineAsync, GPUDevice.prototype.createShaderModule] = [pipe, pipeAsync, was];
		s.hairActions.setObjectHair(heads[0].uuid, { style: 'long', color: '#c02010' });
		await wait(3000);
		return { bare, masked, back, out, points, errors: view.cinematicDebug().errors };
	});
	console.log('5.', JSON.stringify(five));
	h.check(five.bare === true && five.masked === true, `5. hair is left out of the screen's shade from the start: the first one makes nothing anew (${five.bare}, ${five.masked})`);
	for (const [cut, n] of Object.entries(five.out)) h.check(n.prepared > 0 && n.late === 0, `5. ${cut}: the drawing asks for no program but the ${n.prepared} that were prepared (${n.late} others)`);
	h.check(five.points.beside > 0 && five.points.late === 0, `5. no picture makes a program for the lines, they are all made beside it (${JSON.stringify(five.points)})`);
	h.check(five.back === 0, `5. back to a haircut makes no program (${five.back})`);
	h.check(five.errors.length === 0, `5. no error (${JSON.stringify(five.errors).slice(0, 400)})`);

	// a coat that is the first lit thing of a picture is prepared, then its shadow is drawn, then the coat itself
	const between = await page.evaluate(async (name) => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const coat = scene.getObjectByName(name);
		const { onBeforeRender, onAfterRender, renderOrder } = coat;
		const open = [];
		let [shadows, wrong, own] = [0, 0, 0];
		const now = () => [coat.geometry.instanceCount, (coat.strandUniforms ?? coat.furUniforms).hsView.value.x];
		coat.renderOrder = -100;
		coat.onBeforeRender = (...a) => {
			onBeforeRender.apply(coat, a);
			if (open.length) {
				open[open.length - 1].between = true;
				if (now()[1] < 0) own++;
			}
			open.push({ was: now() });
		};
		coat.onAfterRender = (...a) => {
			const o = open.pop();
			if (o?.between) (shadows++, (wrong += now().some((x, i) => x !== o.was[i]) ? 1 : 0));
			onAfterRender.apply(coat, a);
		};
		for (let i = 0; i < 40; i++) {
			coat.shadowShape = (coat.shadowShape ?? 0) + 1;
			await new Promise((f) => requestAnimationFrame(f));
		}
		Object.assign(coat, { onBeforeRender, onAfterRender, renderOrder });
		return { shadows, wrong, own };
	}, 'hair-strands');
	h.check(between.shadows > 0, `1. premise: its shadow was drawn between its preparing and its drawing (${between.shadows} pictures)`);
	h.check(between.own >= between.shadows, `1. the shadow has its own hairs, at no distance (${between.own} times)`);
	h.check(between.wrong === 0, `1. and it is drawn as prepared, not as its shadow (${between.wrong} pictures wrong)`);

	// ---- 2
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(() => mode(page), (m) => m === 'off', '2. the view went off', 60000);
	const left = await page.evaluate(() => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const m = scene.getObjectByName('hair-strands')?.material;
		return m ? ['positionNode', 'normalNode', 'colorNode', 'roughnessNode', 'mrtNode'].filter((k) => m[k]).length : -1;
	});
	h.check(left === 0, `2. no node is left on the hair (${left})`);
	await h.eventually(() => strands(page), (x) => x.length === 1 && x[0].broken === 0, '2. and the hair is still there', 10000);
	await page.close();

	// 6. a slow computer: the first heads come into an open view, and the picture they are prepared for is replaced meanwhile (it was thrown away under them, and the view started again)
	const slow = (await h.setupPage(browser, 'B', { context: { viewport: { width: 900, height: 600 } }, storage: { debugCinematicSoftware: '1' } })).page;
	const cdp = await slow.context().newCDPSession(slow);
	await slow.evaluate(async () => {
		const s = window.__tp.test.v1;
		window.__read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		// what the card holds: made and not given back, on a device that lives (a destroyed one holds nothing, and what is asked of it afterwards is not made)
		const onCard = new Map();
		const dead = new WeakSet();
		Object.defineProperty(window, '__held', { get: () => [...onCard.values()].reduce((n, x) => n + x.size, 0) });
		const end1 = GPUDevice.prototype.destroy;
		GPUDevice.prototype.destroy = function () {
			dead.add(this);
			onCard.delete(this);
			return end1.call(this);
		};
		const make = GPUDevice.prototype.createTexture;
		GPUDevice.prototype.createTexture = function (d) {
			const t = make.call(this, d);
			if (dead.has(this)) return t;
			if (!onCard.has(this)) onCard.set(this, new Set());
			const mine = onCard.get(this);
			mine.add(t);
			const end = t.destroy;
			t.destroy = function () {
				mine.delete(t);
				return end.call(this);
			};
			return t;
		};
		window.__on = async (on) => {
			void s.cinematicState.setCinematic(on);
			for (let i = 0; i < 400 && window.__read(s.cinematicState.cinematicState).mode !== (on ? 'on' : 'off'); i++) await new Promise((f) => setTimeout(f, 50));
		};
		s.cinematicState.setCinematicQuality('standard');
		await window.__on(true);
		await new Promise((f) => setTimeout(f, 1500));
	});
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
	const six = await slow.evaluate(async () => {
		const s = window.__tp.test.v1;
		const o = [];
		for (const [i, style] of ['bob', 'short', 'long', 'curly'].entries()) {
			s.commandsHandler.sceneCommand('/create sphere');
			const m = window.__read(s.selectedObject);
			m.position.set(i * 1.6 - 2.4, 2, 0);
			m.updateMatrixWorld(true);
			o.push([m.uuid, style]);
		}
		for (const [uuid, style] of o) s.hairActions.setObjectHair(uuid, { style, color: '#c02010' });
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		window.__heads = o;
		const t0 = performance.now();
		const up = () => window.__read(s.globalScene).children.filter((c) => c.name === 'hair-strands' && c.visible).length;
		while (up() < 4 && performance.now() - t0 < 30000) await new Promise((f) => setTimeout(f, 200));
		await new Promise((f) => setTimeout(f, 1000));
		const view = await s.cinematicState.cinematicView();
		return { up: up(), ms: Math.round(performance.now() - t0), again: view.preparesNothing(), masked: view.cinematicDebug().masked, errors: view.cinematicDebug().errors, mode: window.__read(s.cinematicState.cinematicState).mode };
	});
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
	h.check(six.up === 4 && six.mode === 'on' && six.masked, `6. on a slow computer the first four heads get their hair (${six.up} in ${six.ms} ms, ${six.mode})`);
	h.check(!six.again && six.errors.length === 0, `6. and the view did not start again (${six.again}, ${JSON.stringify(six.errors).slice(0, 400)})`);

	// 7. what was replaced is given back: after ten haircuts, after going in and out five times, also in the middle of a haircut
	const seven = await slow.evaluate(async () => {
		const s = window.__tp.test.v1;
		const wait = (ms) => new Promise((f) => setTimeout(f, ms));
		const head = window.__heads[0][0];
		const cut = (style) => s.hairActions.setObjectHair(head, { style, color: '#c02010' });
		for (const [uuid] of window.__heads.slice(1)) s.hairActions.setObjectHair(uuid, { style: 'none' });
		await window.__on(false);
		await window.__on(true);
		await wait(2500);
		const start = window.__held;
		for (const style of ['short', 'long', 'curly', 'spiky', 'none', 'bob', 'none', 'long', 'short', 'bob']) {
			cut(style);
			await wait(700);
		}
		await wait(2500);
		const cuts = window.__held;
		for (let i = 0; i < 5; i++) {
			cut(i % 2 ? 'bob' : 'long');
			await wait(i * 60);
			await window.__on(false);
			await window.__on(true);
		}
		cut('bob');
		await wait(3000);
		return { start, cuts, trips: window.__held };
	});
	console.log('7.', JSON.stringify(seven));
	h.check(seven.cuts <= seven.start + 2, `7. ten haircuts leave no picture behind on the card (${seven.start} textures, then ${seven.cuts})`);
	h.check(seven.trips <= seven.start + 2, `7. nor do five times in and out, in the middle of a haircut (${seven.start}, then ${seven.trips})`);
	// ---- 8: on and off faster than a start takes, on a slow computer: the last wish counts, and nothing of the others stays
	const brake = await slow.context().newCDPSession(slow);
	await brake.send('Emulation.setCPUThrottlingRate', { rate: 6 });
	const quick = (/** @type {any[]} */ steps) =>
		slow.evaluate(async (steps) => {
			const s = window.__tp.test.v1;
			const wait = (ms) => new Promise((r) => setTimeout(r, ms));
			let state;
			let most = 0;
			let told = null;
			let ran = false; // a start began before the leaving was over
			const stop = s.cinematicState.cinematicState.subscribe((v) => {
				ran ||= state?.mode === 'leaving' && v.mode === 'entering';
				state = v;
				if (told?.[0] === v.mode) told[1]();
			});
			const look = new MutationObserver(() => (most = Math.max(most, document.querySelectorAll('#cinematic-canvas').length)));
			look.observe(document.body, { childList: true, subtree: true });
			for (const [on, ms] of steps) {
				void s.cinematicState.setCinematic(on);
				if (typeof ms === 'string') await Promise.race([new Promise((r) => (state.mode === ms ? r() : (told = [ms, r]))), wait(8000)]); // in the same moment
				else await wait(ms);
			}
			const last = steps.at(-1)[0];
			for (let i = 0, same = 0; i < 600 && same < 15; i++) {
				same = state.mode === (last ? 'on' : 'off') ? same + 1 : 0;
				await wait(100);
			}
			stop();
			look.disconnect();
			return { ran, most, mode: state.mode, views: document.querySelectorAll('#cinematic-canvas').length, covers: document.querySelectorAll('#last-picture').length };
		}, steps);
	for (const [name, steps] of [
		['off during a start, on again while it leaves', [[false, 1500], [true, 'entering'], [false, 'leaving'], [true, 0]]],
		['on, off as it leaves, on again', [[false, 1500], [true, 'on'], [false, 'leaving'], [true, 0]]],
		['on, off, on', [[false, 1500], [true, 120], [false, 120], [true, 0]]],
		['six times, off last', [[false, 1500], [true, 60], [false, 60], [true, 60], [false, 60], [true, 60], [false, 0]]],
		['off in the middle of a start', [[true, 900], [false, 0]]],
		['six times, on last', [[true, 300], [false, 40], [true, 300], [false, 700], [true, 40], [false, 40], [true, 0]]]
	]) {
		const r = await quick(steps);
		const on = steps.at(-1)[0];
		h.check(r.mode === (on ? 'on' : 'off') && r.views === (on ? 1 : 0) && r.covers === 0 && !r.ran && r.most <= 1, `8. ${name}: the last wish counts and nothing stays (${JSON.stringify(r)})`);
	}
	await brake.send('Emulation.setCPUThrottlingRate', { rate: 1 });

	// ---- 9: a scene with heads opened in the view, on a page that has met no hair yet: its first picture with the heads has their painted hair, they are never bald
	const saved = await slow.evaluate(async () => {
		const { THREE, ...s } = window.__tp.test.v1;
		await s.cinematicState.setCinematic(false);
		s.commandsHandler.sceneCommand('/create sphere');
		let o;
		s.selectedObject.subscribe((v) => (o = v))();
		o.name = 'opened-head';
		o.material.color.set('#c89070');
		s.hairActions.setObjectHair(o.uuid, { style: 'bob', color: '#301808' });
		return JSON.stringify(await s.sessions.buildSessionPayload());
	});
	const { page: fresh } = await h.setupPage(browser, 'C', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const opened = await fresh.evaluate(async (saved) => {
		const s = window.__tp.test.v1;
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		let state, scene;
		s.cinematicState.cinematicState.subscribe((v) => (state = v));
		s.globalScene.subscribe((v) => (scene = v))();
		void s.cinematicState.setCinematic(true);
		for (let i = 0; i < 300 && state.mode !== 'on'; i++) await wait(100);
		await wait(1000);
		const seen = [];
		const was = scene.onAfterRender;
		scene.onAfterRender = function (...a) {
			was?.apply(this, a);
			const head = scene.getObjectByName('opened-head');
			if (head && seen.length < 400) seen.push(!!head.material.scalpNodes?.());
		};
		void s.sessions.applySession(JSON.parse(saved), { backup: false });
		for (let i = 0; i < 100 && seen.length < 60; i++) await wait(100);
		scene.onAfterRender = was;
		return { mode: state.mode, pictures: seen.length, bald: seen.filter((x) => !x).length, first: seen[0] };
	}, saved);
	h.check(opened.mode === 'on' && opened.pictures > 0 && opened.first === true && opened.bald === 0, `9. a scene opened in the view: no picture with a bald head (${JSON.stringify(opened)})`);

	// ---- 10: haircuts tapped faster than they grow: never a picture without hair, and the last one stays
	const taps = await fresh.evaluate(async () => {
		const s = window.__tp.test.v1;
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		let scene;
		s.globalScene.subscribe((v) => (scene = v))();
		const head = scene.getObjectByName('opened-head');
		const cut = (style) => s.hairActions.setObjectHair(head.uuid, { style, color: '#301808' });
		const hairs = () => scene.children.filter((c) => c.name === 'hair-strands' && c.visible);
		const shape = () => hairs().map((c) => [...c.strandUniforms.hsCut.value.toArray(), ...c.strandUniforms.hsForm.value.toArray()].map((x) => x.toFixed(3)).join()).join('|');
		const calm = {};
		for (const style of ['curly', 'bob']) {
			cut(style);
			await wait(3500);
			calm[style] = shape();
		}
		const out = [];
		for (const [list, gap] of [[['short', 'long', 'spiky', 'curly'], 250], [['short', 'bob', 'spiky', 'curly'], 250], [['short', 'long', 'spiky', 'curly', 'long', 'short', 'curly', 'bob'], 375]]) {
			const t0 = performance.now();
			let [i, bald] = [0, 0];
			while (performance.now() - t0 < list.length * gap + 4000) {
				if (i < list.length && performance.now() - t0 >= i * gap) cut(list[i++]);
				await new Promise((r) => requestAnimationFrame(r));
				if (!hairs().length) bald++;
			}
			out.push({ taps: list.length, bald, last: shape() === calm[list.at(-1)] });
		}
		// a storm: replaced at every moment of its preparation, the view off and on in the middle. No program comes out wrong, or the whole view would start again
		const view = await s.cinematicState.cinematicView();
		const wrong = view.cinematicDebug().errors.length;
		let bald = 0;
		for (let n = 0; n < 40; n++) {
			cut(['short', 'long', 'spiky', 'curly', 'bob'][n % 5]);
			if (n === 20) {
				await s.cinematicState.setCinematic(false);
				await s.cinematicState.setCinematic(true);
			}
			const till = performance.now() + 30 + ((n * 37) % 420);
			while (performance.now() < till) {
				await new Promise((r) => requestAnimationFrame(r));
				if (!hairs().length) bald++;
			}
		}
		await wait(4000);
		return { two: calm.curly !== calm.bob, out, storm: { bald, wrong: view.cinematicDebug().errors.length - wrong, last: shape() === calm.bob, plain: view.preparesNothing() } };
	});
	h.check(!taps.storm.bald && !taps.storm.wrong && !taps.storm.plain && taps.storm.last, `10. a storm of 40 haircuts, the view off and on in the middle: never without hair, no program comes out wrong (${JSON.stringify(taps.storm)})`);
	h.check(taps.two && taps.out.every((x) => !x.bald && x.last), `10. haircuts tapped fast: never without hair, the last one stays (${JSON.stringify(taps)})`);

	// ---- 11: colours by hand in the view: only a head that has some gets the programs that read them
	const hands = await fresh.evaluate(async () => {
		const s = window.__tp.test.v1;
		const wait = (ms) => new Promise((r) => setTimeout(r, ms));
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const view = await s.cinematicState.cinematicView();
		const scene = read(s.globalScene), head = scene.getObjectByName('opened-head');
		// (other heads of the parts before are there still)
		const strands = () => {
			const mine = read(s.objectsGroup).getObjectByName('opened-head');
			return scene.children.find((o) => o.name === 'hair-strands' && o.userData.coatOf === mine.uuid);
		};
		const logged = () => view.cinematicDebug().hands.length;
		// what the card is asked for: of the hair or its scalp, reading colours or not, and by a picture (late) or beside the drawing
		const made = [];
		const [was, wasSync] = [GPUDevice.prototype.createShaderModule, GPUDevice.prototype.createRenderPipeline];
		const codes = new WeakMap();
		GPUDevice.prototype.createShaderModule = function (d) {
			const m = was.call(this, d);
			codes.set(m, d.code);
			if (/2\.51327/.test(d.code)) made.push('hand');
			return m;
		};
		GPUDevice.prototype.createRenderPipeline = function (d) {
			const code = codes.get(d.vertex.module) ?? '';
			if (/aRoot|vHairAt/.test(code)) made.push('late'), out.lateOnes.push([/positionPrevious/.test(code), /vHairAt/.test(code), code.length]);
			return wasSync.call(this, d);
		};
		const count = (what) => made.filter((x) => x === what).length;
		const out = { lateOnes: [] };
		const again = async () => {
			await s.cinematicState.setCinematic(false);
			made.length = 0;
			await s.cinematicState.setCinematic(true);
			await wait(3000);
		};
		const errors = view.cinematicDebug().errors.length;
		await again();
		out.plain = { hand: count('hand'), swaps: logged() };
		// the first colour: plain until its programs are there, then all of it at once; no picture asks for one
		made.length = 0;
		const lateBefore = out.lateOnes.length;
		const node = () => [!!strands().material.handColours, !!head.material.handColours];
		await (await s.hairActions.hairColours()).colourHair(head.uuid, [{ region: 'all', colour: '#ff2f9e' }]);
		const seen = [];
		for (let i = 0; i < 500 && logged() === out.plain.swaps; i++) {
			await new Promise((r) => requestAnimationFrame(r));
			seen.push(node().join());
		}
		await wait(2000);
		out.lateFirst = out.lateOnes.slice(lateBefore);
		out.first = { hand: count('hand'), late: count('late'), swaps: logged() - out.plain.swaps, pictures: seen.length, half: seen.filter((x) => x === 'true,false' || x === 'false,true').length, after: node().join() };
		// they go: it keeps its programs
		made.length = 0;
		await (await s.hairActions.hairColours()).colourHair(head.uuid, null);
		await wait(1500);
		out.gone = { made: made.length, kept: !!strands().material.handColours };
		// a scene that is loaded with colours has them from its first picture on
		await (await s.hairActions.hairColours()).colourHair(head.uuid, [{ region: 'all', colour: '#ff2f9e' }]);
		await wait(500);
		const saved = JSON.stringify(await s.sessions.buildSessionPayload());
		s.hairActions.setObjectHair(head.uuid, { style: 'none' });
		await wait(1000);
		const n = logged();
		void s.sessions.applySession(JSON.parse(saved), { backup: false });
		await wait(5000);
		const u = strands().strandUniforms;
		out.loaded = { swaps: logged() - n, colours: u.hsMapAt.value.x === 1 && u.hsMapAt.has };
		// a photo straight after the first colour has it in, also in a tab nobody looks at (no picture is drawn there)
		const pink = async () => {
			const im = await createImageBitmap(await view.viewStill({ width: 600, height: 400 }));
			const c = new OffscreenCanvas(600, 400).getContext('2d');
			c.drawImage(im, 0, 0);
			const px = c.getImageData(0, 0, 600, 400).data;
			let n = 0;
			for (let i = 0; i < px.length; i += 4) if (px[i] > 60 && px[i] > px[i + 1] * 1.8 && px[i + 2] > px[i + 1] * 1.3 && px[i + 2] > px[i] * 0.35) n++;
			return n;
		};
		const raf = window.requestAnimationFrame, held = [];
		const drawn = () => view.cinematicDebug().pictures;
		out.photo = {};
		for (const tab of ['visible', 'hidden']) {
			const o = read(s.objectsGroup).getObjectByName('opened-head');
			(await s.hairActions.hairColours()).colourHair(o.uuid, null);
			await wait(1000);
			await again();
			if (tab === 'hidden') window.requestAnimationFrame = (f) => held.push(f);
			await wait(200);
			// (in the hidden one nothing else draws: what is counted there are pictures the wait makes, none, ever)
			const extra = [];
			const photo = async () => {
				const n = drawn(), t = performance.now(), pinks = await pink();
				extra.push(drawn() - n);
				return [pinks, Math.round(performance.now() - t)];
			};
			const [before] = await photo();
			(await s.hairActions.hairColours()).colourHair(o.uuid, [{ region: 'all', colour: '#ff2f9e' }]);
			const [after, ms] = await photo();
			const [still] = await photo();
			out.photo[tab] = { before, after, still, ms, extra };
			window.requestAnimationFrame = raf;
			for (const f of held.splice(0)) raf(f);
		}
		[GPUDevice.prototype.createShaderModule, GPUDevice.prototype.createRenderPipeline] = [was, wasSync];
		out.errors = view.cinematicDebug().errors.slice(errors);
		return out;
	});
	console.log('11.', JSON.stringify(hands));
	h.check(hands.plain.hand === 0 && hands.plain.swaps === 0, `11. a scene without colours makes no program that reads them (${JSON.stringify(hands.plain)})`);
	h.check(hands.first.hand > 0 && hands.first.swaps === 1 && hands.first.after === 'true,true', `11. the first colour gets them (${JSON.stringify(hands.first)})`);
	h.check(hands.first.late === 0 && hands.first.half === 0, `11. beside the drawing, and hair and scalp in one picture (${JSON.stringify(hands.first)})`);
	h.check(hands.gone.made === 0 && hands.gone.kept, `11. it keeps them when the colours go (${JSON.stringify(hands.gone)})`);
	h.check(hands.loaded.swaps === 0 && hands.loaded.colours, `11. a head loaded with colours has them from the start (${JSON.stringify(hands.loaded)})`);
	for (const [tab, x] of Object.entries(hands.photo)) h.check(x.after > 300 && x.after > x.before * 5 && x.ms < 9000 && x.still > 300, `11. a photo straight after the first colour has it, tab ${tab} (${JSON.stringify(x)})`);
	h.check(hands.photo.hidden.extra.join() === '0,0,0', `11. a photo costs no extra picture of the view: without colours, with a fresh one, with one that is in (${hands.photo.hidden.extra})`);
	h.check(hands.errors.length === 0, `11. no error (${JSON.stringify(hands.errors).slice(0, 400)})`);


	// ---- 12: more long-haired heads than this screen grows strands on: the rest wear painted hair in the view, dry and wet. They were bald
	await fresh.evaluate(async () => {
		const { THREE, ...s } = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		for (const o of [...read(s.objectsGroup).children]) if (o.userData.hair) s.hairActions.setObjectHair(o.uuid, { style: 'none' });
		window.__row = [];
		for (let i = 0; i < 9; i++) {
			s.commandsHandler.sceneCommand('/create sphere');
			const o = read(s.selectedObject);
			o.position.set((i % 3) * 2.2 - 2.2, 20 + Math.floor(i / 3) * 2.2, 0);
			o.material.color.set('#c8b090');
			o.updateMatrixWorld(true);
			// (the last has none at all: what bald looks like)
			if (i < 8) s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#c02010' });
			window.__row.push(o.uuid);
		}
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera), controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 24, 9);
		controls?.target?.set(0, 22.2, 0);
		cam.lookAt(0, 22.2, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => strands(fresh), (x) => x.length === 6, '12. premise: six of the eight heads grow strands', 40000);
	await fresh.waitForTimeout(3000);
	/** how red the crown of each head is in the view: red over green in the middle of what is drawn there */
	const crowns = async (name) => {
		const url = await grab(fresh);
		if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + `/hair-cinematic-over-limit-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
		return fresh.evaluate(async (url) => {
			const { THREE, ...s } = window.__tp.test.v1;
			let cam, group;
			s.globalCamera.subscribe((v) => (cam = v))();
			s.objectsGroup.subscribe((v) => (group = v))();
			const img = new Image();
			img.src = url;
			await img.decode();
			const c = document.createElement('canvas');
			[c.width, c.height] = [img.width, img.height];
			const x = c.getContext('2d');
			x.drawImage(img, 0, 0);
			const grown = new Set(s.hairRuntime.strandsDebug().map((e) => e.uuid));
			return window.__row.map((uuid) => {
				const o = group.getObjectByProperty('uuid', uuid);
				const p = o.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.12, 0.34, 0.25)).project(cam); // up on the head, beside the parting
				const px = x.getImageData(Math.round((p.x * 0.5 + 0.5) * c.width) - 3, Math.round((0.5 - p.y * 0.5) * c.height) - 3, 7, 7).data;
				let [r, g] = [0, 0];
				for (let i = 0; i < px.length; i += 4) [r, g] = [r + px[i], g + px[i + 1]];
				return { strands: grown.has(uuid), red: +(r / Math.max(g, 1)).toFixed(2), light: Math.round(r / 49) };
			});
		}, url);
	};
	const row = async (name) => {
		const all = await crowns(name);
		return { painted: all.slice(0, 8).filter((x) => !x.strands), bald: all[8], all };
	};
	const dryRow = await row('dry');
	console.log('12.', JSON.stringify(dryRow.all));
	h.check(dryRow.painted.length === 2 && dryRow.painted.every((x) => x.red > 1.8 && x.red > dryRow.bald.red * 1.3), `12. the two heads over the limit wear hair in its colour (${JSON.stringify(dryRow.painted)}, bald ${JSON.stringify(dryRow.bald)})`);
	await fresh.evaluate(() => window.__row.forEach((uuid) => window.__tp.test.v1.wetActions.setObjectWet(uuid, { amount: 1 })));
	await fresh.waitForTimeout(5000);
	const wetRow = await row('wet');
	console.log('12.', JSON.stringify(wetRow.all));
	h.check(wetRow.painted.length === 2 && wetRow.painted.every((x, i) => x.red > 1.8 && x.light < dryRow.painted[i].light), `12. wet they keep it, darker (${JSON.stringify(wetRow.painted)})`);
	const faults = await fresh.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
	h.check(faults.length === 0, `12. no error (${JSON.stringify(faults).slice(0, 400)})`);

	await h.finish(browser);
});
