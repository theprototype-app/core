// WHERE EDIT STARTS IN THE HEADSET (vr/editStart.js), on an emulated Quest 3 standing at the origin, where new objects land.
// Each row builds a scene, presses Play (Edit: no game), and reads the head from the XR pose.
//   empty: as today · one box at the origin · three: the middle one, or the selected one · hills alone · a place saved as one group · a solid of 6 m · inside a room · a game's spawn wins · passthrough stays
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-start-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	/** boxes [x, y, z, w, h, d, kind]; kind 'room' = a box seen from inside; 'hills' = ground w x d, h high; oneGroup: all in one group (a string: its name) */
	/** @param {any[]} boxes @param {boolean | string} oneGroup */
	const build = (boxes, oneGroup = false) => page.evaluate(({ boxes, oneGroup }) => {
		const s = window.__tp.test.v1, T = s.THREE;
		let g; s.objectsGroup.subscribe((v) => (g = v))();
		for (const c of [...g.children]) g.remove(c);
		const into = oneGroup ? new T.Group() : g;
		if (oneGroup) g.add(into);
		if (typeof oneGroup === 'string') into.name = oneGroup;
		s.selectedObject.set({});
		for (const [x, y, z, w, hh, d, kind] of boxes) {
			const hills = kind === 'hills' ? new T.PlaneGeometry(w, d, 40, 40).rotateX(-Math.PI / 2) : null;
			if (hills) {
				const p = hills.attributes.position;
				for (let i = 0; i < p.count; i++) p.setY(i, Math.sin(p.getX(i) / 4) * Math.cos(p.getZ(i) / 5) * hh);
			}
			const m = new T.Mesh(hills ?? new T.BoxGeometry(w, hh, d), new T.MeshStandardMaterial({ color: '#c0703a', side: kind === 'room' ? T.BackSide : T.FrontSide }));
			m.name = kind ?? 'box';
			m.position.set(x, y, z);
			into.add(m);
		}
		s.objectsGroup.update((v) => v);
	}, { boxes, oneGroup });
	const head = async () => {
		await iwer.frames(page, 8);
		return page.evaluate(() => {
			let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
			const T = window.__tp.test.v1.THREE, c = r.xr.getCamera();
			c.updateMatrixWorld(true);
			const p = new T.Vector3().setFromMatrixPosition(c.matrixWorld), f = new T.Vector3(0, 0, -1).transformDirection(c.matrixWorld);
			return { p: p.toArray().map((v) => +v.toFixed(2)), f: f.toArray().map((v) => +v.toFixed(2)) };
		});
	};
	const inside = (p, b) => [0, 1, 2].every((k) => Math.abs(p[k] - b[k]) < b[k + 3] / 2);
	const faces = (a, b) => { const to = [b[0] - a.p[0], b[2] - a.p[2]], n = Math.hypot(...to); return (to[0] * a.f[0] + to[1] * a.f[2]) / n; };
	const row = async (name, boxes, shot, { oneGroup = false, select = '' } = {}) => {
		await build(boxes, oneGroup);
		if (select) await page.evaluate((n) => { let g; const s = window.__tp.test.v1; s.objectsGroup.subscribe((v) => (g = v))(); s.selectedObject.set(g.getObjectByName(n)); }, select);
		await iwer.enter(page);
		const at = await head();
		if (shot && process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${shot}.png`) });
		await iwer.exit(page);
		await page.waitForTimeout(400);
		console.log(`${name}: ${JSON.stringify(at)}`);
		return at;
	};

	const home = await row('empty', []);
	h.check(Math.hypot(home.p[0], home.p[2]) < 0.1, `an empty scene: where you stood (${home.p})`);
	const one = [0, 0.5, 0, 1, 1, 1];
	const a = await row('one box', [one], 'one');
	h.check(!inside(a.p, one) && Math.hypot(a.p[0], a.p[2]) > 1.2 && faces(a, one) > 0.99, `one box at the origin: in front of it, facing it (${JSON.stringify(a)})`);
	h.check(Math.abs(a.p[1] - home.p[1]) < 0.05, `feet on the floor: the head as high as before (${a.p[1]} / ${home.p[1]})`);
	const three = [[-6, 0.5, 0, 1, 1, 1], [0.5, 0.5, -1, 1, 1, 1], [6, 0.5, 0, 1, 1, 1]];
	const b = await row('three', [[0, -0.05, 0, 40, 0.1, 40, 'floor'], ...three], 'three');
	h.check(three.every((x) => !inside(b.p, x)) && faces(b, three[1]) > 0.99 && Math.hypot(b.p[0] - 0.5, b.p[2] + 1) < 4, `three on a floor: in front of the middle one (${JSON.stringify(b)})`);
	const picked = await row('selected', [[...three[0], 'picked'], three[1], three[2]], '', { select: 'picked' });
	h.check(!inside(picked.p, three[0]) && faces(picked, three[0]) > 0.99 && Math.hypot(picked.p[0] + 6, picked.p[2]) < 4, `three, one selected: in front of that one (${JSON.stringify(picked)})`);
	const hills = await row('hills', [[0, 0, 0, 100, 3, 100, 'hills']]);
	h.check(Math.hypot(hills.p[0], hills.p[2]) < 0.1, `hills alone: you stay on them (${JSON.stringify(hills)})`);
	const street = [[0, -0.05, 0, 30, 0.1, 30], [-10, 3, -4, 5, 6, 8], [11, 2, 5, 6, 4, 6], [4, 0.5, -3, 1, 1, 1, 'bench']];
	const place = await row('a place as one group', street, '', { oneGroup: true });
	h.check(Math.hypot(place.p[0], place.p[2]) < 0.1, `a place of 30 m saved as one group, open sky: you stay in it (${JSON.stringify(place)})`);
	const bench = await row('a part selected', street, '', { oneGroup: true, select: 'bench' });
	h.check(faces(bench, street[3]) > 0.99 && Math.hypot(bench.p[0] - 4, bench.p[2] + 3) < 4 && !street.some((x) => inside(bench.p, x)), `...with a part of it selected: in front of that part (${JSON.stringify(bench)})`);
	// the scan of one's own room, a piece of it selected: moving would take the scan off the real walls
	const mine = [[0, -0.01, 0, 5, 0.02, 5], [0, 1.25, -2.5, 5, 2.5, 0.02, 'wall'], [0, 1.25, 2.5, 5, 2.5, 0.02], [-2.5, 1.25, 0, 0.02, 2.5, 5], [2.5, 1.25, 0, 0.02, 2.5, 5]];
	const scan = await row('a scanned room', mine, '', { oneGroup: 'My room', select: 'wall' });
	h.check(Math.hypot(scan.p[0], scan.p[2]) < 0.1, `in your own scanned room, a wall selected: you stay (${JSON.stringify(scan)})`);
	const solid = [0, 3, 0, 6, 6, 6];
	const c = await row('solid', [solid]);
	h.check(!inside(c.p, solid) && faces(c, solid) > 0.99, `a 6 m solid round the origin: outside, facing it (${JSON.stringify(c)})`);
	const room = [0, 1.5, 0, 5, 3, 5, 'room'];
	const d = await row('room', [room]);
	h.check(Math.hypot(d.p[0], d.p[2]) < 0.1, `a room alone: you stay in it (${JSON.stringify(d)})`);
	const e = await row('room and box', [room, one], 'room');
	h.check(inside(e.p, room) && !inside(e.p, one) && faces(e, one) > 0.99, `a box in a room: in the room, in front of the box (${JSON.stringify(e)})`);

	await page.evaluate(() => window.__tp.test.v1.vrPassthrough.set(true));
	const f = await row('passthrough', [one]);
	h.check(Math.hypot(f.p[0], f.p[2]) < 0.1, `passthrough: you stay where you stand (${JSON.stringify(f)})`);
	await page.evaluate(() => window.__tp.test.v1.vrPassthrough.set(false));
	await page.evaluate(() => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { spawn: { position: [-10, 0, 10], yaw: 0 } } }));
	const s = await row('spawn', [one]);
	h.check(Math.hypot(s.p[0] + 10, s.p[2] - 10) < 0.1, `a game's start point wins (${JSON.stringify(s)})`);
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 3).join(' | ')})`);
	await h.finish(browser);
});
