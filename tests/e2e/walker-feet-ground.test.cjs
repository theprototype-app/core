// walker-feet-above-ground (1.96) — THE DEFAULT WALKER'S FEET STAND ON THE GROUND, on a flat floor, a 30 degree slope
// and stairs. Rapier's character controller rests its capsule a 2 cm skin over a flat floor and ~7 cm over a 30 degree
// slope (under its centre); the eye, the feet on the wire (peers stand your character on them) and the third-person
// body read eye - eyeHeight, so the walker's character floated by that much. A NEW scene (this page's first: play.walker)
// walks with the default walker, no Character Controller node. Each area: Play at its spawn, stand, walk forward ~1 s
// (up the slope / the stairs), stand again:
//   N.1 premise: the default walker is in force (charControl from 'default') on the rapier tier
//   N.2 standing: the eye is 1.7 m over the ground straight under the player, +-1.5 cm
//   N.3 the feet on the wire (avatarState.localFeet) are on that ground, +-1.5 cm
//   N.4 walking (flat and slope): every sample's feet within 2 cm of the ground under them
//   N.5 premise (slope, stairs): the walk climbed (the ground under the end is higher than at the start)
//   APP_URL=https://theprototype.app:5802/ node tests/e2e/walker-feet-ground.test.cjs   (GPU slot: E2E_PC=pc:8 e2e-slot --remote-only)
const h = require('./helpers.cjs');

const TOL_STAND = 0.015;
const TOL_WALK = 0.02;
const TAN30 = Math.tan(Math.PI / 6);
// areas, side by side along x; each starts at z = 0.5 and walks toward -z
const AREAS = {
	flat: { x: 0, ground: () => 0, walk: 900 },
	slope: { x: 12, ground: (z) => Math.max(0, -z * TAN30), walk: 700 },
	stairs: { x: -12, ground: (z) => (z >= 0 ? 0 : Math.min(6, Math.ceil(-z / 0.5 - 1e-9)) * 0.18), walk: 1100 }
};

const buildLevel = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const T = s.THREE;
		s.commandsHandler.sceneCommand('/clear all');
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const add = (name, geo, pos, rotX = 0) => {
			const m = new T.Mesh(geo, new T.MeshStandardMaterial({ color: 0x888888 }));
			m.name = name;
			m.position.set(pos[0], pos[1], pos[2]);
			m.rotation.x = rotX;
			m.userData.physics = { mode: 'static' };
			g.add(m);
		};
		// a 30 degree slope through (12, 0, 0) rising toward -z (y = -(z) tan 30), 8 m long
		const a = Math.PI / 6;
		add('Slope', new T.BoxGeometry(4, 0.2, 8), [12, -0.1 * Math.cos(a), -0.1 * Math.sin(a)], a);
		// six 0.18 m steps 0.5 m deep from z 0 toward -z at x -12, then an 8 m landing
		for (let i = 1; i <= 6; i++) {
			const hgt = i * 0.18;
			const depth = i === 6 ? 8 : 0.5;
			add('Step' + i, new T.BoxGeometry(4, hgt, depth), [-12, hgt / 2, -0.5 * (i - 1) - depth / 2]);
		}
		s.objectsGroup.update((v) => v);
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { simOnPlay: true, grounded: true } });
		s.flowNodes.set([]);
		s.flowEdges.set([]);
	});

const probe = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		let cam, ctrl, st;
		s.playerCam.subscribe((c) => (cam = c))();
		s.charController.charControl.subscribe((v) => (ctrl = v))();
		s.charController.walkerState.subscribe((v) => (st = v))();
		const p = cam.getWorldPosition(new s.THREE.Vector3());
		return { x: p.x, y: p.y, z: p.z, from: ctrl?.sourceNodeId ?? null, eyeHeight: ctrl?.eyeHeight ?? null, source: st?.source, grounded: st?.grounded, wire: s.avatars?.localFeet?.() ?? null };
	});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(3000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const walker0 = await page.evaluate(() => {
		let v;
		window.__tp.test.v1.scenePhysics.scenePlay.subscribe((x) => (v = x))();
		return v?.walker ?? null;
	});
	h.check(walker0 === true, `0.1 premise: the page's new scene has the default walker on (play.walker ${walker0})`);
	await buildLevel(page);
	await page.waitForTimeout(1200);

	let n = 0;
	for (const [name, area] of Object.entries(AREAS)) {
		n++;
		await page.evaluate((x) => window.__tp.test.v1.scenePhysics.setScenePhysics({ play: { spawn: { position: [x, 0.05, 0.5], yaw: 0 } } }), area.x);
		await page.waitForTimeout(400);
		await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await h.eventually(
			() => probe(page),
			(p) => p && p.from === 'default' && p.source === 'rapier' && p.grounded,
			`${n}.1 ${name}: premise: the default walker stands on the rapier tier`,
			15000
		);
		await page.waitForTimeout(1000);
		const before = await probe(page);
		const eh = before.eyeHeight ?? 1.7;
		const err = (p) => p.y - eh - area.ground(p.z);
		h.check(Math.abs(err(before)) <= TOL_STAND, `${n}.2 ${name}: standing, the eye is ${eh} m over the ground under it (feet ${(err(before) * 100).toFixed(1)} cm, +-${TOL_STAND * 100})`);
		await page.keyboard.down('KeyW');
		const walking = [];
		const t0 = Date.now();
		while (Date.now() - t0 < area.walk) {
			await page.waitForTimeout(100);
			const p = await probe(page);
			if (Date.now() - t0 > 250 && p.grounded) walking.push(err(p));
		}
		await page.keyboard.up('KeyW');
		await page.waitForTimeout(1200);
		const after = await probe(page);
		const errA = err(after);
		h.check(Math.abs(errA) <= TOL_STAND, `${n}.2b ${name}: standing after the walk (z ${after.z.toFixed(2)}, ground ${area.ground(after.z).toFixed(2)} m), feet ${(errA * 100).toFixed(1)} cm off it (+-${TOL_STAND * 100})`);
		const wireErr = after.wire === null ? null : after.wire - area.ground(after.z);
		h.check(wireErr !== null && Math.abs(wireErr) <= TOL_STAND, `${n}.3 ${name}: the feet on the wire stand on the ground (${wireErr === null ? 'none' : (wireErr * 100).toFixed(1) + ' cm'})`);
		if (name !== 'stairs') {
			const worst = walking.reduce((m, e) => (Math.abs(e) > Math.abs(m) ? e : m), 0);
			h.check(walking.length >= 3 && Math.abs(worst) <= TOL_WALK, `${n}.4 ${name}: walking, the feet stay within ${TOL_WALK * 100} cm of the ground (${walking.length} samples, worst ${(worst * 100).toFixed(1)} cm)`);
		} else console.log(`${n}.4 stairs walking (info): ${walking.map((e) => (e * 100).toFixed(1)).join(' ')} cm`);
		if (name !== 'flat') h.check(area.ground(after.z) > area.ground(before.z) + 0.15, `${n}.5 ${name}: premise: the walk climbed (ground ${area.ground(before.z).toFixed(2)} -> ${area.ground(after.z).toFixed(2)} m)`);
		await h.leavePlay(A);
		await page.waitForTimeout(600);
	}
	await h.finish(browser);
});
