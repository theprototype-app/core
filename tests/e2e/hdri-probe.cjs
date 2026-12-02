// 37-hdri — evidence probe (not a suite): pick each HDRI preset, screenshot the viewport.
//   APP_URL=https://theprototype.app:5356/ node tests/e2e/hdri-probe.cjs [preset ...]
const h = require('./helpers.cjs');
const os = require('os');
const path = require('path');
const OUT = process.env.HDRI_OUT || path.join(os.homedir(), '.code/lanes-30/after-37/37-hdri');
h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	// a few lit objects to read the IBL on
	await page.evaluate(() => {
		const c = window.__tp.test.v1.commandsHandler;
		c.sceneCommand('/create box');
		c.sceneCommand('/create sphere');
	});
	await page.waitForTimeout(1500);
	const made = await page.evaluate(() => {
		const g = window.__tp.test.v1.objectsGroup;
		let group;
		g.subscribe((v) => (group = v))();
		const kids = group.children.filter((o) => o.isMesh);
		kids.forEach((m, i) => {
			m.position.set(i * 2 - 1, 0.6, 0);
			if (m.material) {
				m.material.metalness = i === 1 ? 1 : 0;
				m.material.roughness = i === 1 ? 0.15 : 0.6;
				m.material.color?.set(i === 1 ? '#ffffff' : '#c8c8c8');
			}
		});
		window.__tp.test.v1.selectedObjects.set([]);
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		tc?.detach?.();
		// a low 3/4 view with the horizon in frame: the sky, the IBL on both objects, the sun's shadow
		let camera;
		let orbit;
		window.__tp.test.v1.globalCamera.subscribe((v) => (camera = v))();
		window.__tp.test.v1.orbitControls.subscribe((v) => (orbit = v))();
		camera.position.set(3.2, 1.6, 4.2);
		orbit?.target?.set(0, 0.8, 0);
		camera.lookAt(0, 0.8, 0);
		orbit?.update?.();
		camera.updateMatrixWorld(true);
		return kids.length;
	});
	console.log('objects', made);
	const presets = process.argv.slice(2).length ? process.argv.slice(2) : ['studio', 'meadow', 'clearsky', 'sunrise', 'starlight', 'photostudio'];
	for (const [i, key] of presets.entries()) {
		await page.evaluate((k) => window.__tp.test.v1.environment.setEnvironment(k), key);
		const state = await page.evaluate(() => window.__tp.test.v1.hdri.hdriDebug.settle());
		await page.waitForTimeout(800);
		const info = await page.evaluate(() => {
			let scene;
			window.__tp.test.v1.globalScene.subscribe((s) => (scene = s))();
			let st;
			window.__tp.test.v1.hdriStores.hdriStatus.subscribe((s) => (st = s))();
			return { status: st, env: scene.environment?.name ?? null, bg: scene.background?.name ?? scene.background?.constructor?.name, post: window.__postDebug?.() && { chain: window.__postDebug().chain, type: window.__postDebug().composerBufferType } };
		});
		console.log(key, state, JSON.stringify(info));
		await page.screenshot({ path: `${OUT}/${String(i + 1).padStart(2, '0')}-preset-${key}.png` });
	}
	// HDRI_UI=1: the Inspector section in the dark and light themes (Meadow, rotated, blurred a little)
	if (process.env.HDRI_UI === '1') {
		await page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.environment.setEnvironment('meadow');
			s.environment.editEnvSky({ hdri: { rotation: 40, blur: 0.1 } });
			s.openSceneSection('Environment');
		});
		await page.evaluate(() => window.__tp.test.v1.hdri.hdriDebug.settle());
		await page.waitForTimeout(1200);
		await page.evaluate(() => document.getElementById('env-hdri')?.scrollIntoView({ block: 'center' }));
		for (const [n, theme] of [['10', 'dark'], ['11', 'light']]) {
			await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
			await page.waitForTimeout(800);
			await page.screenshot({ path: `${OUT}/${n}-inspector-hdri-${theme}.png` });
		}
		// the quality row in Settings (it sits right after the water rows)
		await page.evaluate(() => {
			const s = window.__tp?.test.v1;
			s.settingsSection.set('scene');
			s.settingsOpen.set(true);
		});
		await page.waitForTimeout(1200);
		await page.evaluate(() => (document.getElementById('hdri-quality')?.closest('.setting-row') ?? document.getElementById('hdri-quality'))?.scrollIntoView({ block: 'center' }));
		for (const [n, theme] of [['12', 'dark'], ['13', 'light']]) {
			await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
			await page.waitForTimeout(800);
			await page.screenshot({ path: `${OUT}/${n}-settings-hdri-${theme}.png` });
		}
	}
	console.log('errors', JSON.stringify(page.__errors));
	await browser.close();
});
