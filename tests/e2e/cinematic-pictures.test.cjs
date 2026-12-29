// @ts-nocheck
// PICTURES AND THE HEADSET WHILE THE CINEMATIC VIEW IS ON. The standard renderer's context is given away then, so what it draws is empty,
// without an error: each picture is read back here and must hold the red box. A pretended headset notes in which state it was asked.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/cinematic-pictures.test.cjs
const fs = require('fs');
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

/** how much of a picture is there, and how much of it is red */
const read = (page, url) =>
	page.evaluate(async (src) => {
		if (!src) return null;
		const i = new Image();
		i.src = src;
		await i.decode();
		const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }), x = c.getContext('2d');
		x.drawImage(i, 0, 0);
		const p = x.getImageData(0, 0, i.width, i.height).data;
		let solid = 0, red = 0;
		for (let k = 0; k < p.length; k += 4) (solid += p[k + 3] > 250), (red += p[k] > 90 && p[k] > 2 * p[k + 1]);
		return { w: i.width, h: i.height, solid: solid / (p.length / 4), red: red / (p.length / 4) };
	}, url);
const mode = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; });

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugCinematicSoftware: '1' }, context: { acceptDownloads: true } });
	const { page } = A;
	// a headset that is there and says no (play-reentry's), and notes the state it was asked in
	await page.context().addInitScript(() => {
		window.__asked = [];
		const requestSession = () => {
			let r;
			window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))();
			window.__asked.push({ lost: r.getContext().isContextLost(), may: navigator.userActivation?.isActive });
			return Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
		};
		Object.defineProperty(navigator, 'xr', { configurable: true, value: { isSessionSupported: async (m) => m === 'immersive-vr', requestSession, addEventListener() {}, removeEventListener() {} } });
	});
	await page.reload({ waitUntil: 'domcontentloaded' });
	await h.waitForBoot(page, 'A', { atLeast: 30000 });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => {
		const { THREE, ...s } = window.__tp.test.v1;
		let group, cam;
		s.objectsGroup.subscribe((g) => (group = g))();
		s.globalCamera.subscribe((c) => (cam = c))();
		const box = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 3), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
		box.position.set(0, 1.5, 0);
		group.add(box);
		s.objectsGroup.update((g) => g);
		cam.position.set(5, 4, 6);
		cam.lookAt(0, 1.5, 0);
		s.cinematicState.setCinematicQuality('basic');
		void s.cinematicState.setCinematic(true);
	});
	await h.eventually(() => mode(page), (m) => m === 'on', 'premise: the Cinematic view is on', 60000);
	const good = (r, what) => h.check(!!r && r.solid > 0.99 && r.red > 0.02, `${what}: a picture with the red box in it (${JSON.stringify(r)})`);

	console.log('\n=== 1. pictures ===');
	const down = page.waitForEvent('download', { timeout: 20000 });
	await page.mouse.click(300, 500, { button: 'right' });
	await page.getByText('View', { exact: true }).last().hover();
	await page.getByText('Screenshot', { exact: true }).first().click();
	const file = await (await down).path();
	good(await read(page, 'data:image/png;base64,' + fs.readFileSync(file).toString('base64')), '1a. Screenshot');
	good(await read(page, await page.evaluate(async () => {
		const r = await window.__tp.test.v1.chatAttach.viewportPicture();
		return r.data ? `data:${r.mimeType};base64,${r.data}` : null;
	})), "1b. the chat's viewport picture");
	good(await read(page, await page.evaluate(async () => (await window.__tp.test.v1.checkpoints.saveCheckpoint({ name: 'pictures', quiet: true }))?.thumbnail)), '1c. a checkpoint');
	good(await read(page, await page.evaluate(async () => (await window.__tp.test.v1.sessions.saveSession('pictures'))?.thumbnail)), '1d. a saved session');
	good(await read(page, await page.evaluate(async () => {
		const s = window.__tp.test.v1, item = await s.levels.saveSceneAsLevel('pictures');
		const files = s.fflate.unzipSync(new Uint8Array(await (await s.explorer.itemBlob(item.id)).arrayBuffer()));
		return JSON.parse(new TextDecoder().decode(files['session.json'])).thumbnail; // the picture is in the file
	})), '1e. a scene saved into the project');
	const shot = page.waitForEvent('download', { timeout: 20000 });
	const size = await page.evaluate(() => {
		const { THREE, ...s } = window.__tp.test.v1;
		let group;
		s.objectsGroup.subscribe((g) => (group = g))();
		const cam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshBasicMaterial());
		cam.position.set(0, 1.5, 9); // a camera looks along its own -Z: at the box
		cam.userData.camera = {};
		group.add(cam);
		cam.updateMatrixWorld(true);
		return s.cameraObjects.captureThroughCamera(cam.uuid, 360);
	});
	const pic = await read(page, 'data:image/png;base64,' + fs.readFileSync(await (await shot).path()).toString('base64'));
	good(pic, "1f. a camera's Capture");
	h.check(pic?.h === 360 && pic?.w === size?.width, `1f. in the size that was asked for (${pic?.w} x ${pic?.h})`);
	h.check((await mode(page)) === 'on', '1g. the view is still on');

	console.log('\n=== 2. a bake says why it does not run ===');
	const said = await page.evaluate(() => window.__tp.test.v1.shaderBake.renderBake({}, 256).error);
	h.check(/Turn Cinematic off/.test(said), `2. (${said})`);

	console.log('\n=== 3. a headset is asked for once the view is off, by the same press ===');
	await page.evaluate(() => {
		const press = Object.assign(document.createElement('button'), { id: 'press-vr', textContent: 'press', onclick: () => window.__tp.test.v1.playMode.requestPlay() });
		press.style.cssText = 'position:fixed;left:40%;top:40%;z-index:99999;width:80px;height:40px';
		document.body.append(press);
	});
	await page.click('#press-vr');
	await h.eventually(() => page.evaluate(() => window.__asked), (a) => a.length === 1 && a[0].lost === false && a[0].may !== false, '3. asked once, with the context back and the press still counting', 15000);
	h.check((await mode(page)) === 'off', '3. the view is off');
	h.check(h.pageErrors(A).length === 0, `4. no page error (${h.pageErrors(A).length})`);
	await h.finish(browser);
});
