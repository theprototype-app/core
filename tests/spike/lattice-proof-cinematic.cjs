// SPIKE mac-deform-lattice: PROOF 4. The Cinematic view (WebGPU): does a lattice-deformed object draw deformed there?
// The view's own frame (grabCinematic) with the lattice on, against the same frame with the object's lattice removed,
// and against the WebGL frame of the same camera (silhouette only: the two renderers light differently).
// Also (d): the Set form flow action, once.
const fs = require('fs');
const path = require('path');
const { h, OUT, watchConsole, primitive, frames, lat, shot, lookFrom } = require('./lattice-lib.cjs');

const state = (page) => page.evaluate(() => {
	let s;
	window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
	return s;
});
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
async function poll(fn, pred, ms) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = await fn();
		if (pred(v)) return v;
		await new Promise((r) => setTimeout(r, 250));
	}
	return null;
}
/** the view's own frame as a PNG buffer */
const grabCine = async (page, name) => {
	const url = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());
	if (!url) return null;
	const buf = Buffer.from(url.split(',')[1], 'base64');
	if (name) fs.writeFileSync(path.join(OUT, name + (url.includes('jpeg') ? '.jpg' : '.png')), buf);
	return { buf, url };
};
/** pixels that differ between two data-url frames, in the page (the view's frames are not the canvas rect) */
const diffUrls = (page, a, b) =>
	page.evaluate(
		async ({ a, b }) => {
			const load = async (u) => {
				const img = new Image();
				img.src = u;
				await img.decode();
				const c = document.createElement('canvas');
				c.width = 640;
				c.height = 360;
				const x = c.getContext('2d');
				x.drawImage(img, 0, 0, 640, 360);
				return x.getImageData(0, 0, 640, 360).data;
			};
			const da = await load(a), db = await load(b);
			let n = 0;
			for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 36) n++;
			return n;
		},
		{ a, b }
	);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS, ...h.WEBGPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	const hw = await h.webgpuPremise(page);
	const offered = await page.waitForSelector('#cinematic-toggle', { timeout: 30000 }).then(() => true, () => false);
	h.check(offered, 'the Cinematic view is offered here (hardware adapter: ' + hw + ')');
	if (!offered) return h.finish(browser);

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		window.__lx = { read, obj: (uuid) => read(s.objectsGroup).getObjectByProperty('uuid', uuid), pose: (uuid) => Array.from(s.latticeRuntime.latticePoseOf(read(s.objectsGroup).getObjectByProperty('uuid', uuid)) ?? [], (v) => Math.round(v * 1e4) / 1e4) };
	});
	const ball = await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [-1.6, 1, 0] });
	const box = await primitive(page, { primitive: 'Cylinder', name: 'Pillar', position: [1.6, 1, 0] });
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await lookFrom(page, [0, 3.5, 8], [0, 1.2, 0]);
	await lat(page, 'latticeActions', 'addLattice', ball, { n: [2, 2, 2] });
	await lat(page, 'latticeActions', 'presetLattice', ball, 'squash', 0.55, 'y');
	await lat(page, 'latticeActions', 'addLattice', box, { n: [2, 4, 2], mode: 'bez' });
	await lat(page, 'latticeActions', 'presetLattice', box, 'bend', 0.9, 'y');
	await frames(page, 10);
	await shot(page, 'cinematic-0-webgl-reference');

	await page.click('#cinematic-toggle');
	const came = await poll(() => state(page), (v) => v.mode === 'on' || (v.mode === 'off' && !!v.disabled), 120000);
	h.check(came?.mode === 'on', 'the view came on: ' + JSON.stringify(came));
	if (came?.mode !== 'on') {
		console.log('INFO the Cinematic view did not start on this host: ' + JSON.stringify(came) + ' | shader lines: ' + JSON.stringify(bad.slice(0, 3)));
		return h.finish(browser);
	}
	await page.waitForTimeout(2500);
	const d = await debug(page);
	console.log('INFO cinematicDebug: ' + JSON.stringify(d).slice(0, 700));
	const on = await grabCine(page, 'cinematic-1-lattice-on');
	await shot(page, 'cinematic-1-page');
	// counterfactual in the SAME view: take the lattices off
	const keptBall = await page.evaluate((u) => JSON.parse(JSON.stringify(window.__lx.obj(u).userData.lattice)), ball);
	const keptBox = await page.evaluate((u) => JSON.parse(JSON.stringify(window.__lx.obj(u).userData.lattice)), box);
	await lat(page, 'latticeActions', 'removeLattice', ball);
	await lat(page, 'latticeActions', 'removeLattice', box);
	await page.waitForTimeout(2500);
	const off = await grabCine(page, 'cinematic-2-lattice-off');
	h.check(!!on && !!off, 'the view hands over its frames');
	if (on && off) {
		const moved = await diffUrls(page, on.url, off.url);
		h.check(moved > 1500, `IN THE CINEMATIC VIEW the deformed objects draw deformed: ${moved} of 230400 px differ from the same view with the lattices off`);
	}
	// put them back and move a control point: the view follows a pose change (no rebuild)
	await lat(page, 'latticeActions', 'setLattice', ball, keptBall);
	await lat(page, 'latticeActions', 'setLattice', box, keptBox);
	await page.waitForTimeout(2500);
	const back = await grabCine(page, null);
	const sameAgain = on && back ? await diffUrls(page, on.url, back.url) : -1;
	await lat(page, 'latticeActions', 'presetLattice', ball, 'stretch', 0.8, 'y');
	await page.waitForTimeout(2000);
	const changed = await grabCine(page, 'cinematic-3-pose-changed');
	const poseDiff = back && changed ? await diffUrls(page, back.url, changed.url) : -1;
	h.check(sameAgain >= 0 && sameAgain < 1500 && poseDiff > 1500, `the lattices come back (${sameAgain} px from the first frame; the view denoises over time) and a new pose shows (${poseDiff} px)`);
	const d2 = await debug(page);
	console.log('INFO cinematicDebug after: ' + JSON.stringify(d2).slice(0, 500));
	const notShown = JSON.stringify(d2).match(/notShown[^\]]*\]/)?.[0] ?? '';
	console.log('INFO not-shown chip: ' + notShown);
	await page.click('#cinematic-toggle');
	await poll(() => state(page), (v) => v.mode === 'off', 30000);

	// ---- (d) the Set form flow action, once -------------------------------------------------------------------
	await lat(page, 'latticeActions', 'setLatticePoints', ball, new Array(24).fill(0));
	await lat(page, 'latticeActions', 'saveLatticeForm', ball, 'flat', await page.evaluate((u) => window.__tp.test.v1.latticeCore.presetOffsets(window.__lx.obj(u).userData.lattice, 'squash', 0.6, 'y'), ball));
	await page.evaluate((u) => {
		const s = window.__tp.test.v1;
		// an action acts on the stamp of the event wired into its trigger: a key press node -> Set form
		s.nodesHandler.createFlowNode({ id: 'key1', type: 'keypress', position: { x: 0, y: 0 }, data: { type: 'keypress', key: 'KeyF' } });
		s.nodesHandler.createFlowNode({ id: 'sf1', type: 'setform', position: { x: 200, y: 0 }, data: { type: 'setform', form: 'flat', seconds: 0.5, object: u } });
		s.nodesHandler.createFlowEdge({ id: 'e-key1-sf1', source: 'key1', target: 'sf1', targetHandle: 'trigger' });
	}, ball);
	await page.waitForTimeout(1200); // the node must have been seen before the pulse (a stamp older than the node is not a pulse)
	const before = await page.evaluate((u) => window.__lx.pose(u), ball);
	await page.evaluate(() => window.__tp.test.v1.flowRuntime.applyNodeTrigger('key1', Date.now(), false));
	await page.waitForTimeout(250);
	const mid = await page.evaluate((u) => window.__lx.pose(u), ball);
	await page.waitForTimeout(900);
	const end = await page.evaluate((u) => ({ pose: window.__lx.pose(u), stored: window.__lx.obj(u).userData.lattice.p, flat: window.__lx.obj(u).userData.lattice.forms.flat }), ball);
	const topY = 7 * 3 + 1;
	h.check(before.every((v) => v === 0) && mid[topY] < -0.02 && Math.abs(end.pose[topY] - end.flat[topY]) < 1e-3, `d.1 a pulse into "Set form" blends the object to the named form (top y ${before[topY]} -> ${mid[topY]} -> ${end.pose[topY]})`);
	h.check(end.stored.every((v) => v === 0), 'd.2 and the STORED shape is untouched (a game cannot leave a squashed object in the save)');

	h.check(bad.length === 0, 'no shader error in the console' + (bad.length ? ': ' + bad.slice(0, 2).join(' | ') : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
