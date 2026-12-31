// The Chase wall (kit.chase) in the app, one page:
//   1. its rules load only with the node, and the wall starts behind the player at their Play press;
//   2. an object wired to "Wall place" with Move To goes with it, and it gets darker as it comes closer;
//   3. a player it reaches is back at the spawn and has room; 4. Read Flight answers; 5. leaving Play ends the hunt.
//
//   APP_URL=https://localhost:6850/ node tests/e2e/chase-wall.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);
const read = (/** @type {any} */ p) =>
	E(p, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const c = s.kit.kit.impls.chase;
		/** @type {any} */ let cam;
		s.playerCam.subscribe((/** @type {any} */ v) => (cam = v))();
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const w = cam.getWorldPosition(new s.THREE.Vector3());
		const storm = g.getObjectByName('Storm');
		return {
			z: w.z,
			run: c.host.state().run,
			on: c.chasing(),
			gap: c.gap(),
			dark: c.dark(),
			front: [...c.front()],
			storm: storm ? storm.getWorldPosition(new s.THREE.Vector3()).z : null,
			flight: s.playView.playViewDebug().glide
		};
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.playView && /** @type {any} */ (window).__tp?.test.v1?.kit && /** @type {any} */ (window).__tp?.test.v1?.pathActions), { timeout: 30000 });

	const made = await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const T = s.THREE;
		s.commandsHandler.sceneCommand('/clear all');
		const path = s.pathActions.createPath({ points: [[0, 100, 0], [0, 100, -500], [0, 100, -1500]], name: 'Course', smooth: false });
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const storm = new T.Mesh(new T.BoxGeometry(60, 60, 2), new T.MeshStandardMaterial({ color: 0x223344 }));
		storm.name = 'Storm';
		g.add(storm);
		s.objectsGroup.update((/** @type {any} */ v) => v);
		s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 200, 0], yaw: 0 }, simOnPlay: true } });
		s.setActiveGraph?.(s.SCENE_GRAPH);
		const at = { x: 0, y: 0 };
		s.flowNodes.set([
			{ id: 'cc', type: 'charcontroller', position: at, data: { mode: 'glide', gravity: true, camera: 'third', distance: 5.5, height: 1.6, cruise: 20, help: false } },
			{ id: 'p', type: 'objectselector', position: at, data: { selected: path.object?.uuid } },
			{ id: 'w', type: 'kit-chase-start', position: at, data: { kind: 'storm', speed: 60, start: 150, near: 10, far: 200, back: 120, mercy: 0 } },
			{ id: 'f', type: 'kit-chase-front', position: at, data: {} },
			{ id: 'one', type: 'number', position: at, data: { value: 1 } },
			{ id: 'm', type: 'moveto', position: at, data: { space: 'world', duration: 1 } },
			{ id: 'o', type: 'objectselector', position: at, data: { selected: storm.uuid } }
		]);
		s.flowEdges.set([
			{ id: 'e1', source: 'p', target: 'w', targetHandle: 'path' },
			{ id: 'e2', source: 'f', target: 'm', targetHandle: 'to' },
			{ id: 'e3', source: 'one', target: 'm', targetHandle: 'amount' },
			{ id: 'e4', source: 'm', target: 'o' }
		]);
		return { path: !!path.object, error: path.error ?? '' };
	});
	h.check(made.path, '0. the course is a Path object ' + made.error);
	await A.page.waitForTimeout(1500);
	h.check((await read(A)).run === null, '1. no wall while nobody plays');

	console.log('\n=== 1. it starts behind the player ===');
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.isLocked.set(true));
	await h.eventually(() => read(A), (r) => r.on && r.gap > 60 && r.gap < 200, '1. Play: a wall behind the player', 20000);
	const a = await read(A);
	h.check(a.front[2] > a.z + 50, `1. behind, not ahead (wall z ${a.front[2].toFixed(0)}, player z ${a.z.toFixed(0)})`);

	console.log('\n=== 2. it comes closer, and its look with it ===');
	await h.eventually(() => read(A), (r) => r.gap > 0 && r.gap < a.gap - 25 && r.dark > a.dark, '2. closer and darker', 20000);
	await h.eventually(() => read(A), (r) => r.on && Math.abs(r.storm - r.front[2]) < 8, '2. the storm object stands where the wall is', 8000);

	console.log('\n=== 3. caught ===');
	await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */ (window).__caught = 0;
		s.kit.kit.impls.chase.on('caught', () => /** @type {any} */ (window).__caught++);
	});
	await h.eventually(() => E(A, () => /** @type {any} */ (window).__caught), (n) => n >= 1, '3. a slow bird is taken', 40000);
	await h.eventually(() => read(A), (r) => r.z > -80 && r.gap > 40, '3. and is back at the start with room behind', 6000);

	console.log('\n=== 4. the flight as numbers ===');
	const v = await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		return s.playView.playViewDebug().glide;
	});
	h.check(v && v.speed > 10 && v.strength > 0 && v.strength <= 1, '4. speed and strength are there for a meter');

	console.log('\n=== 5. leaving Play ===');
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.isLocked.set(false));
	await h.eventually(() => read(A), (r) => r.run === null && !r.on, '5. nobody plays: the hunt is over', 8000);

	await h.finish(browser);
});
