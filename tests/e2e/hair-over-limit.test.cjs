// MORE LONG-HAIRED HEADS THAN THIS SCREEN GROWS STRANDS ON, in the Cinematic view (cinematic/hairCover.js scalpLook): the rest wear
// painted hair in their own colour, dry and wet. They were bald there. Basic is enough for it, so any slot with a real GPU can run this.
//   APP_URL=https://theprototype.app:7208/ e2e-slot --dev $PWD 7208 -- env E2E_GPU=1 node tests/e2e/hair-over-limit.test.cjs   (SHOTS=<dir> keeps the pictures)
const h = require('./helpers.cjs');
const fs = require('fs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const strands = (page) => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []);
const grab = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('basic'));
	await h.webgpuPremise(page);
	if (process.env.SHOTS) fs.mkdirSync(process.env.SHOTS, { recursive: true });
	// more long-haired heads than this screen grows strands on: the rest wear painted hair in the view, dry and wet. They were bald
	await page.evaluate(async () => {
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
			o.position.set((i % 3) * 4 - 4, 20 + Math.floor(i / 3) * 4, 0);
			o.rotation.y = Math.PI; // the back of the head: hair reaches far down there
			o.material.color.set('#c8b090');
			o.updateMatrixWorld(true);
			// (the last has none at all: what bald looks like)
			if (i < 8) s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#c02010' });
			window.__row.push(o.uuid);
		}
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera), controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 25, 18);
		controls?.target?.set(0, 23.5, 0);
		cam.lookAt(0, 23.5, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => strands(page), (x) => x.length === 6, 'premise: six of the eight heads grow strands', 40000);
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	}), (m) => m === 'on', 'premise: the view came on', 90000);
	await page.waitForTimeout(3000);
	/** how red the back of each head is in the view, beside the parting: red over green */
	const crowns = async (name) => {
		const url = await grab(page);
		if (process.env.SHOTS) fs.writeFileSync(process.env.SHOTS + `/hair-over-limit-${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
		return page.evaluate(async (url) => {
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
				o.geometry.computeBoundingSphere();
				const p = o.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.2, 0.5, 0.84).multiplyScalar(o.geometry.boundingSphere.radius)).project(cam);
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
	console.log('ROW ', JSON.stringify(dryRow.all));
	h.check(dryRow.all.filter((x) => x.strands && x.red > 1.8).length === 6 && dryRow.bald.red < 1.5, 'premise: the place that is read tells hair from skin');
	h.check(dryRow.painted.length === 2 && dryRow.painted.every((x) => x.red > 1.8 && x.red > dryRow.bald.red * 1.3), `the two heads over the limit wear hair in its colour (${JSON.stringify(dryRow.painted)}, bald ${JSON.stringify(dryRow.bald)})`);
	await page.evaluate(() => window.__row.forEach((uuid) => window.__tp.test.v1.wetActions.setObjectWet(uuid, { amount: 1 })));
	await page.waitForTimeout(5000);
	const wetRow = await row('wet');
	console.log('ROW ', JSON.stringify(wetRow.all));
	h.check(wetRow.painted.length === 2 && wetRow.painted.every((x, i) => x.red > 1.8 && x.light < dryRow.painted[i].light), `wet they keep it, darker (${JSON.stringify(wetRow.painted)})`);
	const faults = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
	h.check(faults.length === 0, `no error (${JSON.stringify(faults).slice(0, 400)})`);


	await h.finish(browser);
});
