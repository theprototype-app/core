// FUR IN THE CINEMATIC VIEW (src/lib/cinematic/furCover.js), on a real WebGPU adapter.
//   1. the view comes on without an error and draws the coat: hiding it changes the picture, in the fur's colour
//   1b. a second animal is drawn with its own coat (place and colour), not with the first one's
//   1c. an animal with bones, a texture and colours of its corners is drawn too (WebGPU takes eight vertex buffers)
//   1d. a shape key that moves its skin takes its coat along
//   2. leaving gives the material back, and the standard view draws the fur again
//   3. grass on a big ground (its blades are worked out in the shader) compiles and is drawn
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/fur-cinematic.test.cjs   (SHOTS=<dir> keeps the picture)
const h = require('./helpers.cjs');
const fs = require('fs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const mode = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	});
const strands = (page) => page.evaluate(() => window.__tp.test.v1.furRuntime?.furDebug?.().coats ?? []);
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
		o.position.set(0, 1.5, 0);
		o.material.color.set('#c02010');
		o.updateMatrixWorld(true);
		s.furActions.setObjectFur(o.uuid, { preset: 'long' });
		s.commandsHandler.sceneCommand('/create sphere');
		const second = read(s.selectedObject);
		second.position.set(-2, 1.5, 0);
		second.material.color.set('#1030c0');
		second.updateMatrixWorld(true);
		s.furActions.setObjectFur(second.uuid, { preset: 'long' });
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		const controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(1, 2, 5);
		if (controls?.target) controls.target.set(0, 1, 0);
		cam.lookAt(0, 1, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	// all a coat can have at once: bones, a texture and colours of its corners. Too many buffers, and the view does not start
	await page.evaluate(() => {
		const s = window.__tp.test.v1, { THREE } = s;
		let group;
		s.objectsGroup.subscribe((x) => (group = x))();
		const g = new THREE.SphereGeometry(0.5, 32, 24), n = g.attributes.position.count;
		g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
		g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
		g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
		g.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(n * 3).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3)];
		g.morphTargetsRelative = true;
		const map = new THREE.DataTexture(new Uint8Array([20, 160, 40, 255]), 1, 1);
		map.colorSpace = THREE.SRGBColorSpace;
		map.needsUpdate = true;
		const animal = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ map, vertexColors: true }));
		const [root, tip] = [new THREE.Bone(), new THREE.Bone()];
		root.add(tip);
		animal.add(root);
		const top = new THREE.Group();
		top.add(animal);
		top.position.set(2, 1.5, 0);
		group.add(top);
		top.updateMatrixWorld(true);
		animal.bind(new THREE.Skeleton([root, tip]));
		window.__animal = animal.uuid;
		s.furActions.setObjectFur(top.uuid, { preset: 'long' });
	});
	await h.eventually(() => strands(page), (x) => x.length === 3 && x.every((c) => c.strands >= 200), 'premise: both balls and the animal have fur', 30000);

	// ---- 1
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', '1. the view came on', 90000);
	await page.waitForTimeout(1500);
	const on = await grab(page);
	if (process.env.SHOTS) {
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		fs.writeFileSync(process.env.SHOTS + '/fur-cinematic.png', Buffer.from(on.split(',')[1], 'base64'));
	}
	/** @param {boolean} v @param {'#c02010' | '#1030c0' | '#ffffff'} skin whose coat, by the colour of its material */
	const show = (v, skin) =>
		page.evaluate(
			([x, skin]) => {
				let scene;
				window.__tp.test.v1.globalScene.subscribe((y) => (scene = y))();
				// by its animal: which coat is ready first is not told
				for (const n of ['fur-coat', 'fur-shells']) scene.children.find((o) => o.name === n && '#' + scene.getObjectByProperty('uuid', o.userData.coatOf)?.material.color.getHexString() === skin).visible = x;
			},
			[v, skin]
		);
	/** what a coat adds to the picture @param {'#c02010' | '#1030c0' | '#ffffff'} skin @param {string} [with_] the picture with it */
	const adds = async (skin, with_ = on) => {
		await show(false, skin);
		await page.waitForTimeout(500);
		const off = await grab(page);
		await show(true, skin);
		return page.evaluate(
			async (urls) => {
				let wide = 0;
				const [a, b] = await Promise.all(
					urls.map(async (url) => {
						const img = new Image();
						img.src = url;
						await img.decode();
						const c = document.createElement('canvas');
						[c.width, c.height] = [wide = img.width, img.height];
						const x = c.getContext('2d');
						x.drawImage(img, 0, 0);
						return x.getImageData(0, 0, c.width, c.height).data;
					})
				);
				let n = 0;
				let red = 0;
				let blue = 0;
				let green = 0;
				let greenDown = 0;
				for (let i = 0; i < a.length; i += 4) {
					if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 30) continue;
					n++;
					if (a[i] > a[i + 1] * 1.4 && a[i] > a[i + 2] * 1.4) red++;
					if (a[i + 2] > a[i] * 1.4 && a[i + 2] > a[i + 1] * 1.2) blue++;
					if (a[i + 1] > a[i] * 1.4 && a[i + 1] > a[i + 2] * 1.2) (green++, (greenDown += Math.floor(i / 4 / wide) / (a.length / 4 / wide)));
				}
				return { n, red, blue, green, share: n / (a.length / 4), greenDown: greenDown / green };
			},
			[with_, off]
		);
	};
	const diff = await adds('#c02010');
	const other = await adds('#1030c0');
	const boned = await adds('#ffffff');
	h.check(diff.share > 0.02, `1. the coat is in the picture (${(diff.share * 100).toFixed(1)} % of it)`);
	h.check(diff.red > diff.n * 0.4, `1. in their own colour (${diff.red} of ${diff.n})`);
	h.check(other.share > 0.02 && other.blue > other.n * 0.4, `1b. the second animal has its own coat (${(other.share * 100).toFixed(1)} % of the picture, ${other.blue} of ${other.n} blue)`);
	const leaf = (boned.green / boned.n) * boned.share;
	h.check(leaf > 0.02, `1c. one with bones, a texture and colours has its coat, in the texture's colour (${(leaf * 100).toFixed(1)} % of the picture)`);
	const pull = (w) => page.evaluate((w) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); g.getObjectByProperty('uuid', window.__animal).morphTargetInfluences[0] = w; }, w);
	await pull(1);
	await page.waitForTimeout(500);
	// by its own green: the grain of the other two coats differs from picture to picture
	const lifted = await adds('#ffffff', await grab(page));
	h.check(lifted.green > boned.green * 0.5 && lifted.greenDown < boned.greenDown - 0.2, `1d. a shape key takes the coat along (from ${boned.greenDown.toFixed(3)} to ${lifted.greenDown.toFixed(3)} of the picture's height)`);
	await pull(0);
	const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	h.check(d.errors.length === 0 && !d.fx?.errors?.length, `1. no error (${JSON.stringify([d.errors, d.fx?.errors]).slice(0, 600)})`);
	h.check(!d.state.notShown, `1. nothing is listed as not shown (${d.state.notShown || 'none'})`);

	// a coat that is the first lit thing of a picture is prepared, then its shadow is drawn, then the coat itself
	const between = await page.evaluate(async (name) => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const coat = scene.getObjectByName(name);
		const { onBeforeRender, onAfterRender, renderOrder } = coat;
		const open = [];
		let [shadows, wrong] = [0, 0];
		const now = () => [coat.geometry.instanceCount, (coat.strandUniforms ?? coat.furUniforms).hsView.value.x];
		coat.renderOrder = -100;
		coat.onBeforeRender = (...a) => {
			onBeforeRender.apply(coat, a);
			if (open.length) open[open.length - 1].between = true;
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
		return { shadows, wrong };
	}, 'fur-coat');
	h.check(between.shadows > 0, `1. premise: its shadow was drawn between its preparing and its drawing (${between.shadows} pictures)`);
	h.check(between.wrong === 0, `1. and it is drawn as prepared, not as its shadow (${between.wrong} pictures wrong)`);

	// ---- 2
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(() => mode(page), (m) => m === 'off', '2. the view went off', 60000);
	const left = await page.evaluate(() => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const m = scene.getObjectByName('fur-coat')?.material;
		return m ? ['positionNode', 'normalNode', 'colorNode', 'roughnessNode', 'maskNode'].filter((k) => m[k]).length : -1;
	});
	h.check(left === 0, `2. no node is left on the fur (${left})`);
	await h.eventually(() => strands(page), (x) => x.length === 3 && x.every((c) => c.strands >= 200), '2. and the fur is still there', 10000);

	// ---- 3
	const field = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const ground = s.addObjects.spawnAtPoint('/create box', [0, 0, 0]);
		ground.scale.set(200, 0.1, 200);
		ground.updateMatrixWorld(true);
		s.objectActions.deselectObject();
		s.furActions.setObjectFur(ground.uuid, { preset: 'meadow', color: '#00ff00', tip: '#00ff00' });
		return ground.uuid;
	});
	await h.eventually(() => strands(page), (x) => x.some((c) => c.uuid === field && c.field), '3. premise: the big ground draws rings of blades', 30000);
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', '3. the view comes on with a meadow', 60000);
	await page.waitForTimeout(1500);
	const after = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
	h.check(after.length === d.errors.length, `3. no error (${JSON.stringify(after.slice(d.errors.length)).slice(0, 400)})`);
	if ((await mode(page)) === 'on') {
		await page.evaluate((id) => {
			let scene;
			window.__tp.test.v1.globalScene.subscribe((y) => (scene = y))();
			window.__meadow = scene.children.find((o) => o.name === 'fur-coat' && o.userData.coatOf === id);
		}, field);
		const share = await page.evaluate(async () => {
			const view = await window.__tp.test.v1.cinematicState.cinematicView();
			const read = async () => {
				const img = new Image();
				img.src = await view.grabCinematic();
				await img.decode();
				const c = document.createElement('canvas');
				[c.width, c.height] = [img.width, img.height];
				const x = c.getContext('2d');
				x.drawImage(img, 0, 0);
				return x.getImageData(0, 0, c.width, c.height).data;
			};
			const a = await read();
			window.__meadow.visible = false;
			await new Promise((r) => setTimeout(r, 500));
			const b = await read();
			window.__meadow.visible = true;
			let n = 0;
			for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) >= 30) n++;
			return n / (a.length / 4);
		});
		h.check(share > 0.05, `3. the meadow is in the picture (${(share * 100).toFixed(1)} % of it)`);
	} else h.check(false, '3. the meadow is in the picture (the view is off)');
	await h.finish(browser);
});
