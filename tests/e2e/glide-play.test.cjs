// The glide (a Character Controller in mode "glide") end to end on one page:
//   1. Play flies by itself, sinking a little, with the camera behind the bird and the view put back after each draw;
//   2. keys: right turns right, Shift dives and gains speed, Space beats the wings (strength goes down), E rolls;
//   3. a wall is hit, never flown through, and the player is back at the spawn, flying;
//   4. leaving the mode (fly) gives the plain flier back.
//
//   APP_URL=https://localhost:6850/ node tests/e2e/glide-play.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
const read = (/** @type {any} */ p) =>
	E(p, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ let cam;
		s.playerCam.subscribe((/** @type {any} */ c) => (cam = c))();
		/** @type {any} */ let ctrl;
		s.charController.charControl.subscribe((/** @type {any} */ v) => (ctrl = v))();
		const w = cam.getWorldPosition(new s.THREE.Vector3());
		const view = s.playView.playViewDebug();
		return { x: w.x, y: w.y, z: w.z, mode: ctrl?.mode ?? null, glide: !!ctrl?.glide, now: view.glide, camera: view.camera ?? null };
	});
const setMode = (/** @type {any} */ p, /** @type {string} */ mode) =>
	E(
		p,
		(/** @type {string} */ mode) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			s.flowNodes.set([{ id: 'cc', type: 'charcontroller', position: { x: 0, y: 0 }, data: { mode, speed: 0.1, gravity: true, camera: 'third', distance: 5.5, height: 1.6, cruise: 26, help: false } }]);
		},
		mode
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.playView && /** @type {any} */ (window).__tp?.test.v1?.charController), { timeout: 30000 });

	console.log('\n=== 1. Play flies by itself ===');
	await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const T = s.THREE;
		s.commandsHandler.sceneCommand('/clear all');
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		// a thin wall far ahead: 400 m away, 300 m wide and high
		const wall = new T.Mesh(new T.BoxGeometry(300, 300, 0.4), new T.MeshStandardMaterial({ color: 0x888888 }));
		wall.name = 'Wall';
		wall.position.set(0, 150, -400);
		wall.userData.physics = { type: 'fixed' };
		g.add(wall);
		s.objectsGroup.update((/** @type {any} */ v) => v);
		s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 200, 0], yaw: 0 }, simOnPlay: true } });
		s.setActiveGraph?.(s.SCENE_GRAPH);
	});
	await setMode(A, 'glide');
	await A.page.waitForTimeout(800);
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.isLocked.set(true));
	await h.eventually(() => read(A), (r) => r.glide && !!r.now && r.z < -20, '1. the bird flies ahead with no key held', 20000);
	const a = await read(A);
	h.check(a.now.speed > 20 && a.now.speed < 34, `1. at about its cruise speed (${a.now.speed.toFixed(1)} m/s)`);
	h.check(a.y < 201 && a.y > 170, `1. sinking a little from 200 m (${a.y.toFixed(1)})`);
	h.check(!!a.camera && a.camera.z > a.z + 2, `1. the camera is behind the bird (${a.camera?.z?.toFixed(1)} against ${a.z.toFixed(1)})`);

	console.log('\n=== 2. the keys ===');
	await A.page.keyboard.down('KeyD');
	await A.page.waitForTimeout(900);
	await A.page.keyboard.up('KeyD');
	const b = await read(A);
	h.check(b.now.yaw < a.now.yaw - 0.2, `2. right turns right (yaw ${a.now.yaw.toFixed(2)} -> ${b.now.yaw.toFixed(2)})`);
	await A.page.keyboard.down('ShiftLeft');
	await A.page.waitForTimeout(900);
	await A.page.keyboard.up('ShiftLeft');
	const c = await read(A);
	h.check(c.now.speed > b.now.speed + 4 && c.y < b.y - 8, `2. Shift dives and gains speed (${b.now.speed.toFixed(1)} -> ${c.now.speed.toFixed(1)} m/s)`);
	await A.page.keyboard.press('Space', { delay: 200 });
	await A.page.keyboard.press('KeyE', { delay: 200 });
	await h.eventually(() => read(A), (r) => r.now?.events.includes('beat') && r.now.events.includes('trick:roll'), '2. Space beats the wings, E rolls', 5000);

	console.log('\n=== 3. the wall ===');
	let past = 0;
	let back = false;
	for (let i = 0; i < 120 && !back; i++) {
		const r = await read(A);
		if (Math.abs(r.x) < 150 && r.y < 300) past = Math.min(past, r.z);
		back = r.now?.events.includes('crash') && r.z > -200;
		await A.page.waitForTimeout(250);
		if (i === 4) await E(A, () => {
			// head straight for it, whatever the keys did before
			const s = /** @type {any} */ (window).__tp.test.v1;
			/** @type {any} */ let cam;
			s.playerCam.subscribe((/** @type {any} */ c) => (cam = c))();
			const v = new s.THREE.Vector3(0, 200, -250);
			if (cam.parent) cam.parent.worldToLocal(v);
			cam.position.copy(v);
			cam.rotation.set(0, 0, 0);
			cam.updateMatrixWorld(true);
		});
	}
	h.check(back, '3. hitting the wall is a crash, and the bird flies again from the spawn');
	h.check(past > -400.5, `3. it never got through the wall at z -400 (farthest ${past.toFixed(1)})`);

	console.log('\n=== 4. back to the plain flier ===');
	await setMode(A, 'fly');
	await h.eventually(() => read(A), (r) => r.mode === 'fly' && !r.glide, '4. mode fly is the plain flier again', 8000);
	const d = await read(A);
	await A.page.waitForTimeout(700);
	const e = await read(A);
	h.check(Math.hypot(e.x - d.x, e.y - d.y, e.z - d.z) < 0.05, '4. which stands still with no key held');

	await h.finish(browser);
});
