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
	await page.close();

	// a phone grows two: the third long-haired person is not bald, and a head that gains or loses its strands is bald in no picture between
	const phone = (await h.setupPage(browser, 'B', { context: { viewport: { width: 760, height: 420 } }, storage: { debugCinematicSoftware: '1' } })).page;
	await phone.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		s.environment.setShadowTierOverride('phone');
		s.cinematicState.setCinematicQuality('basic');
		window.__row = [];
		for (let i = 0; i < 3; i++) {
			s.commandsHandler.sceneCommand('/create sphere');
			const o = read(s.selectedObject);
			o.position.set(i * 2.4 - 2.4, 20, 0);
			o.rotation.y = Math.PI;
			o.material.color.set('#c8b090');
			o.updateMatrixWorld(true);
			s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#c02010' });
			window.__row.push(o.uuid);
		}
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera), controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 21, 7);
		controls?.target?.set(0, 20, 0);
		cam.lookAt(0, 20, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => strands(phone), (x) => x.length === 2, 'premise: a phone grows strands on two of the three heads', 40000);
	await phone.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => phone.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	}), (m) => m === 'on', 'premise: the view came on there', 90000);
	await phone.waitForTimeout(3000);
	/** pictures of the view while something happens, one after the other: the least red each head is in any of them, and its dimmest light and the last (null: no longer in the scene) */
	const film = (what) => phone.evaluate(async (what) => {
		const { THREE, ...s } = window.__tp.test.v1;
		let cam, group;
		s.globalCamera.subscribe((v) => (cam = v))();
		s.objectsGroup.subscribe((v) => (group = v))();
		const canvas = (await s.cinematicState.cinematicView()).cinematicLiveForTest().canvas;
		const grown = () => window.__row.map((u) => s.hairRuntime.strandsDebug().some((e) => e.uuid === u && e.strands > 0));
		const heads = window.__row.map((u) => group.getObjectByProperty('uuid', u));
		const was = grown(), shots = [];
		if (what === 'delete') s.objectActions.deleteObjectsByUuid([window.__row[was.indexOf(true)]]);
		if (what === 'swap') heads[was.indexOf(false)].scale.setScalar(1.7);
		for (const o of heads) o.updateMatrixWorld(true);
		const there = window.__row.map((u) => !!group.getObjectByProperty('uuid', u));
		await new Promise((r) => requestAnimationFrame(r));
		for (const t0 = performance.now(); shots.length < 12 || performance.now() - t0 < 5000; ) {
			await new Promise((r) => requestAnimationFrame(r));
			shots.push(canvas.toDataURL('image/jpeg', 0.95));
			if (shots.length > 40) await new Promise((r) => setTimeout(r, 80));
		}
		const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true }), least = heads.map(() => 99), lights = heads.map(() => []);
		for (const url of shots) {
			const img = new Image();
			img.src = url;
			await img.decode();
			[c.width, c.height] = [img.width, img.height];
			x.drawImage(img, 0, 0);
			heads.forEach((o, i) => {
				if (!there[i]) return void (least[i] = lights[i] = null);
				o.geometry.computeBoundingSphere();
				const p = o.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.2, 0.5, 0.84).multiplyScalar(o.geometry.boundingSphere.radius * o.scale.x)).project(cam);
				const px = x.getImageData(Math.round((p.x * 0.5 + 0.5) * c.width) - 3, Math.round((0.5 - p.y * 0.5) * c.height) - 3, 7, 7).data;
				let [r, g] = [0, 0];
				for (let k = 0; k < px.length; k += 4) [r, g] = [r + px[k], g + px[k + 1]];
				least[i] = Math.min(least[i], +(r / Math.max(g, 1)).toFixed(2));
				lights[i].push(Math.round(r / 49));
			});
		}
		return { was, now: grown(), pictures: shots.length, least, dimmest: lights.map((l) => l && [Math.min(...l), l.at(-1)]) };
	}, what);
	const never = (r) => r.pictures >= 12 && r.least.every((x) => x === null || x > 1.8) && r.dimmest.every((x) => !x || x[0] > x[1] * 0.65); // (nor a dim scalp under hair that is not there yet)
	const still = await film('nothing');
	h.check(never(still), `on a phone all three heads have hair (${JSON.stringify(still)})`);
	const swap = await film('swap');
	h.check(swap.was.some((x, i) => x && !swap.now[i]) && swap.was.some((x, i) => !x && swap.now[i]) && never(swap), `one gets bigger and takes the strands of another: neither is bald in any picture (${JSON.stringify(swap)})`);
	const gains = await film('delete');
	h.check(gains.was.some((x, i) => !x && gains.now[i]) && never(gains), `a head that gets the strands of a deleted one is bald in no picture (${JSON.stringify(gains)})`);
	const faults2 = await phone.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().errors);
	h.check(faults2.length === 0, `no error there (${JSON.stringify(faults2).slice(0, 400)})`);

	await h.finish(browser);
});
