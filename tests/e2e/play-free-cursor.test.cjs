// 30 P3 — FREE-CURSOR GAMES + NO EDITOR GRID IN PLAY (roadmap 30 fork 6).
//
// `scenePhysics.play.cursor: 'free'` enters play WITHOUT a pointer lock: the real cursor
// stays visible and AIMS — a tap fires On Click at the object under the cursor, a
// press-drag carries a dynamic body along the cursor ray — while the crosshair has nothing
// to draw. The field is OMITTED at its default, so a scene that never uses it saves
// byte-identically. Independently, the editor grid is never drawn in play (either cursor).
//
// Real input throughout: page.mouse at an object's PROJECTED pixel, with each target placed
// OFF the view centre, so the crosshair ray (NDC 0,0) would miss it — a pass here cannot be
// the old aim getting lucky.
const h = require('./helpers.cjs');

/** @param {any} page @param {string} body */
const sp = (page, body) => page.evaluate((b) => new Function('sp', b)(window.__tp.test.v1.scenePhysics), body);

/** place an object in front of the ACTIVE camera, offset sideways (camera right) and up
 * @param {any} page @param {string} uuid @param {number} ahead @param {number} right @param {number} [up] */
const placeInView = (page, uuid, ahead, right, up = 0) =>
	page.evaluate(
		([uuid, ahead, right, up]) => {
			const THREE = window.__tp.test.v1.THREE;
			let camera = null;
			let group = null;
			window.__tp.test.v1.globalCamera.subscribe((v) => (camera = v))();
			window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
			const pos = camera.getWorldPosition(new THREE.Vector3());
			const dir = camera.getWorldDirection(new THREE.Vector3());
			const side = new THREE.Vector3().crossVectors(dir, camera.up).normalize();
			const upv = new THREE.Vector3().crossVectors(side, dir).normalize();
			const at = pos.addScaledVector(dir, ahead).addScaledVector(side, right).addScaledVector(upv, up);
			const object = group.getObjectByProperty('uuid', uuid);
			object.position.copy(at);
			object.updateMatrixWorld();
			window.__tp.test.v1.objectsGroup.update((v) => v);
			return at.toArray();
		},
		[uuid, ahead, right, up]
	);

/** @param {any} page @param {string} uuid */
const posOf = (page, uuid) =>
	page.evaluate((uuid) => {
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		return group.getObjectByProperty('uuid', uuid)?.position.toArray() ?? null;
	}, uuid);

/** @param {any} page */
const counter = (page) =>
	page.evaluate(() => {
		let map = {};
		window.__tp.test.v1.flowTriggers.subscribe((v) => (map = v))();
		return map.fcCount?.count ?? 0;
	});

/** @param {any} page */
const status = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		let locked;
		let scene;
		s.isLocked.subscribe((v) => (locked = v))();
		s.globalScene.subscribe((v) => (scene = v))();
		let grid = null;
		scene?.traverse((o) => {
			if (o.name === 'editor-grid') grid = o;
		});
		return {
			locked,
			lockCalls: window.__lockCalls ?? 0,
			lockElement: !!document.pointerLockElement,
			reticle: !!document.querySelector('#play-reticle'),
			free: s.playCursor.playCursorFree(),
			grid: !!grid && grid.visible !== false
		};
	});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	{
		// rapier's wasm is lazy; warm the vite dep cache on a throwaway page first
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(3000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 720 } },
		storage: { showGrid: 'true', helpersInPlay: 'false' }
	});
	const page = A.page;
	// count every pointer-lock request the app makes, whatever element it asks for
	await page.evaluate(() => {
		window.__lockCalls = 0;
		const original = Element.prototype.requestPointerLock;
		Element.prototype.requestPointerLock = function (...args) {
			window.__lockCalls++;
			return original.apply(this, args);
		};
	});

	const ids = await page.evaluate(() => {
		const cmd = window.__tp.test.v1.commandsHandler.sceneCommand;
		let group = null;
		cmd('/create box');
		cmd('/create box');
		cmd('/create box');
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const [target, crate, floor] = group.children.slice(-3);
		target.name = 'Target';
		target.userData.physics = { mode: 'static' };
		crate.name = 'Crate';
		crate.userData.physics = { mode: 'dynamic', mass: 1 };
		floor.name = 'Floor';
		floor.scale.set(20, 0.2, 20);
		floor.position.set(0, -0.1, 0);
		floor.userData.physics = { mode: 'static' };
		window.__tp.test.v1.objectsGroup.update((v) => v);
		return { target: target.uuid, crate: crate.uuid };
	});
	await page.waitForTimeout(1500);

	// ===================================================================== 1. the field
	const saved = await page.evaluate(() => {
		const sp = window.__tp.test.v1.scenePhysics;
		sp.setScenePhysics({ gravity: -9 }); // a non-default scene, so a snapshot exists
		const plain = sp.scenePhysicsSnapshot();
		sp.setScenePhysics({ play: { cursor: 'locked' } });
		const locked = sp.scenePhysicsSnapshot();
		sp.setScenePhysics({ play: { cursor: 'nonsense' } });
		const junk = sp.scenePhysicsSnapshot();
		sp.setScenePhysics({ play: { cursor: 'free' } });
		const free = sp.scenePhysicsSnapshot();
		return { plain: plain?.play, locked: locked?.play, junk: junk?.play, free: free?.play };
	});
	h.check(!!saved.plain && !('cursor' in saved.plain), `a scene saved without the field has no cursor key (${JSON.stringify(saved.plain)})`);
	h.check(!('cursor' in (saved.locked ?? {})), "'locked' is the default and is never written");
	h.check(!('cursor' in (saved.junk ?? {})), 'an unknown value normalizes to the default (not written)');
	h.check(saved.free?.cursor === 'free', `'free' is written (${JSON.stringify(saved.free)})`);
	const resolved = await page.evaluate(() => window.__tp.test.v1.playSettings.resolvePlaySettings(null).cursor);
	h.check(resolved === 'free', `resolvePlaySettings carries it (${resolved})`);

	// ===================================================================== 2. the grid, editor side
	let st = await status(page);
	h.check(st.grid, 'premise: the editor grid is drawn in the editor');

	// ===================================================================== 3. enter play, free
	await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await page.waitForTimeout(800);
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	await h.eventually(() => status(page), (v) => v.locked === true, 'play mode is on', 5000);
	await page.waitForTimeout(1200);
	st = await status(page);
	h.check(st.free, 'the cursor is free');
	h.check(st.lockCalls === 0, `entering play asked for NO pointer lock (${st.lockCalls} requests)`);
	h.check(!st.lockElement, 'and nothing holds one');
	h.check(!st.reticle, 'the crosshair is not drawn (the cursor aims)');
	h.check(!st.grid, 'the editor grid is hidden in play');

	// ===================================================================== 4. a real click fires On Click
	await page.evaluate((uuid) => {
		const nodes = [
			{ id: 'fcClick', type: 'onclick', position: { x: 0, y: 0 }, data: { type: 'onclick', pulse: 0.3 }, class: 'w-[150px]' },
			{ id: 'fcSel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid }, class: 'w-[150px]' },
			{ id: 'fcCount', type: 'counter', position: { x: 0, y: 200 }, data: { type: 'counter', op: 'up', step: 1 }, class: 'w-[150px]' }
		];
		const edges = [
			{ id: 'e-fcClick-fcSel', source: 'fcClick', target: 'fcSel' },
			{ id: 'e-fcClick-fcCount', source: 'fcClick', target: 'fcCount' }
		];
		window.__tp.test.v1.flowGraphs.update((graphs) => ({ ...graphs, scene: { nodes, edges } }));
		window.__tp.test.v1.flowNodes.set(nodes);
		window.__tp.test.v1.flowEdges.set(edges);
	}, ids.target);
	// off-centre: 1.6 m right of the view axis at 5 m, so the crosshair would miss it
	const targetAt = await placeInView(page, ids.target, 5, 1.6);
	await page.waitForTimeout(600);
	const tp = await h.projectPoint(page, targetAt);
	const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName ?? null, tp);
	h.check(under === 'CANVAS', `premise: the target's pixel is the viewport (${under})`);
	h.check(Math.abs(tp.x - 640) > 60, `premise: the target is off the view centre (${Math.round(tp.x)}px)`);
	const before = await counter(page);
	await page.mouse.move(tp.x, tp.y);
	await page.mouse.down();
	await page.waitForTimeout(90);
	await page.mouse.up();
	await h.eventually(() => counter(page), (n) => n > before, `a real click at the target's pixel fires its On Click (${before} -> ?)`, 3000);
	const debugClick = await page.evaluate(() => window.__tp.test.v1.playInteract.playInteractDebug().lastUp);
	h.check(debugClick === 'click', `recorded as a click on an object (${debugClick})`);
	// 30 integrate: api.pointerRay() in a free-cursor game is the CURSOR's ray (30-core-modes'
	// P4 made it the crosshair under a lock; both lanes now ask the one playCursor leaf)
	const aimAgree = await page.evaluate((at) => {
		const S = window.__tp?.test.v1;
		let cam = null;
		S.globalCamera.subscribe((c) => { cam = c; })();
		const ray = S.moduleSDK.pointerRayNow();
		if (!ray || !cam) return null;
		const T = S.THREE;
		const camPos = cam.getWorldPosition(new T.Vector3());
		const toTarget = new T.Vector3(...at).sub(camPos).normalize();
		const centre = new T.Raycaster();
		centre.setFromCamera(new T.Vector2(0, 0), cam);
		return { target: ray.ray.direction.dot(toTarget), centre: ray.ray.direction.dot(centre.ray.direction) };
	}, targetAt);
	h.check(!!aimAgree && aimAgree.target > 0.999, `api.pointerRay() aims at the cursor in a free-cursor game (dot ${aimAgree?.target?.toFixed(5)})`);
	h.check(!!aimAgree && aimAgree.centre < 0.999, `and not along the view axis (dot ${aimAgree?.centre?.toFixed(5)})`);

	// ===================================================================== 5. a real press-drag carries a body
	const crateAt = await placeInView(page, ids.crate, 3, -0.9);
	await page.waitForTimeout(500);
	const cp = await h.projectPoint(page, crateAt);
	await page.mouse.move(cp.x, cp.y);
	await page.mouse.down();
	await page.waitForTimeout(250);
	const carrying = await page.evaluate(() => window.__tp.test.v1.playInteract.playInteractDebug().carrying);
	h.check(carrying === ids.crate, `a press on the crate's pixel grabs it (${carrying === ids.crate})`);
	// drag the cursor 260px to the right; the carried crate follows the cursor ray
	const startPos = await posOf(page, ids.crate);
	for (let i = 1; i <= 10; i++) {
		await page.mouse.move(cp.x + i * 26, cp.y);
		await page.waitForTimeout(40);
	}
	await page.waitForTimeout(700);
	const draggedPos = await posOf(page, ids.crate);
	const moved = Math.hypot(draggedPos[0] - startPos[0], draggedPos[2] - startPos[2]);
	const shown = await h.projectPoint(page, draggedPos);
	h.check(moved > 0.5, `the crate travelled with the cursor (${moved.toFixed(2)} m)`);
	h.check(Math.abs(shown.x - (cp.x + 260)) < 90, `and sits under it on screen (${Math.round(shown.x)}px vs cursor ${Math.round(cp.x + 260)}px)`);
	await page.mouse.up();
	await page.waitForTimeout(300);
	const released = await page.evaluate(() => window.__tp.test.v1.playInteract.playInteractDebug().carrying);
	h.check(released === null, 'releasing lets go');

	// a click on page CHROME is not a world gesture in a free-cursor game
	const chromeClick = await page.evaluate(() => {
		const before = window.__tp.test.v1.playInteract.playInteractDebug().lastUp;
		const b = document.createElement('button');
		b.textContent = 'chrome';
		b.style.cssText = 'position:fixed;left:4px;top:300px;z-index:99999';
		document.body.appendChild(b);
		const r = b.getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, before };
	});
	const beforeChrome = await counter(page);
	await page.mouse.click(chromeClick.x, chromeClick.y);
	await page.waitForTimeout(400);
	h.check((await counter(page)) === beforeChrome, 'a press on page chrome is not taken as a world tap');

	// ===================================================================== 5b. On Hover follows the free cursor, not the screen centre
	// The Target stands exactly in the middle of the view, where a crosshair would be over it all the time
	await page.evaluate((uuid) => {
		const nodes = [
			{ id: 'fcHover', type: 'onhover', position: { x: 0, y: 0 }, data: { type: 'onhover', on: 'enter', who: 'me', pulse: 0.3 }, class: 'w-[150px]' },
			{ id: 'fcClick', type: 'onclick', position: { x: 0, y: 100 }, data: { type: 'onclick', pulse: 0.3 }, class: 'w-[150px]' },
			{ id: 'fcSel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid }, class: 'w-[150px]' },
			{ id: 'fcCount', type: 'counter', position: { x: 0, y: 200 }, data: { type: 'counter', op: 'up', step: 1 }, class: 'w-[150px]' }
		];
		const edges = [
			{ id: 'e-fcHover-fcSel', source: 'fcHover', target: 'fcSel' },
			{ id: 'e-fcHover-fcCount', source: 'fcHover', target: 'fcCount' }
		];
		window.__tp.test.v1.flowTriggers.set({});
		window.__tp.test.v1.flowGraphs.update((graphs) => ({ ...graphs, scene: { nodes, edges } }));
		window.__tp.test.v1.flowNodes.set(nodes);
		window.__tp.test.v1.flowEdges.set(edges);
	}, ids.target);
	await placeInView(page, ids.crate, 3, 40); // out of the way
	await page.mouse.move(1000, 560);
	const midAt = await placeInView(page, ids.target, 5, 0);
	const over = () => page.evaluate(() => window.__tp.test.v1.hoverInput.hoverInputDebug());
	await h.eventually(over, (v) => v.samples > 5, 'premise: the hover sampler runs', 5000);
	await page.waitForTimeout(700);
	const idle = await over();
	h.check(idle.over.length === 0 && (await counter(page)) === 0, `the object in the middle of the screen is NOT hovered while the cursor is elsewhere (${JSON.stringify(idle.over)})`);
	const mp = await h.projectPoint(page, midAt);
	await page.mouse.move(mp.x, mp.y, { steps: 4 });
	await h.eventually(over, (v) => v.over[0] === ids.target, 'the cursor over it: hovered', 3000);
	await h.eventually(() => counter(page), (n) => n === 1, 'and On Hover (enter) fires once', 3000);
	const sideAt = await placeInView(page, ids.target, 5, 1.6);
	await h.eventually(over, (v) => v.over.length === 0, 'it moved from under the cursor: no longer hovered', 3000);
	const spt = await h.projectPoint(page, sideAt);
	await page.mouse.move(spt.x, spt.y, { steps: 4 });
	await h.eventually(() => counter(page), (n) => n === 2, 'the cursor over it off the centre: On Hover fires again', 3000);

	// ===================================================================== 5c. a RIGGED model measured right after it was placed takes the click
	await placeInView(page, ids.target, 5, 40);
	const rigged = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const THREE = s.THREE;
		let group = null;
		let camera = null;
		s.objectsGroup.subscribe((v) => (group = v))();
		s.globalCamera.subscribe((v) => (camera = v))();
		const root = new THREE.Group();
		root.name = 'Rigged';
		const geometry = new THREE.BoxGeometry(0.8, 0.8, 0.8);
		const n = geometry.attributes.position.count;
		const weight = new Float32Array(n * 4);
		for (let i = 0; i < n; i++) weight[i * 4] = 1;
		geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4));
		geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
		const bone = new THREE.Bone();
		const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ color: '#d08040' }));
		root.add(bone, mesh);
		mesh.bind(new THREE.Skeleton([bone]), new THREE.Matrix4());
		root.updateMatrixWorld(true);
		const dir = camera.getWorldDirection(new THREE.Vector3());
		const side = new THREE.Vector3().crossVectors(dir, camera.up).normalize();
		root.position.copy(camera.getWorldPosition(new THREE.Vector3())).addScaledVector(dir, 5).addScaledVector(side, -1.6);
		new THREE.Box3().setFromObject(root); // the measuring that used to keep a wrong box for good
		group.add(root);
		s.objectsGroup.update((v) => v);
		const nodes = [
			{ id: 'fcClick', type: 'onclick', position: { x: 0, y: 0 }, data: { type: 'onclick', pulse: 0.3 }, class: 'w-[150px]' },
			{ id: 'fcSel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: root.uuid }, class: 'w-[150px]' },
			{ id: 'fcCount', type: 'counter', position: { x: 0, y: 200 }, data: { type: 'counter', op: 'up', step: 1 }, class: 'w-[150px]' }
		];
		const edges = [
			{ id: 'e-fcClick-fcSel', source: 'fcClick', target: 'fcSel' },
			{ id: 'e-fcClick-fcCount', source: 'fcClick', target: 'fcCount' }
		];
		s.flowTriggers.set({});
		s.flowGraphs.update((graphs) => ({ ...graphs, scene: { nodes, edges } }));
		s.flowNodes.set(nodes);
		s.flowEdges.set(edges);
		return { uuid: root.uuid, at: root.position.toArray() };
	});
	await page.waitForTimeout(600);
	const rp = await h.projectPoint(page, rigged.at);
	await page.mouse.move(rp.x, rp.y, { steps: 4 });
	await page.mouse.down();
	await page.waitForTimeout(90);
	await page.mouse.up();
	await h.eventually(() => counter(page), (n) => n === 1, 'a click on a rigged model that was moved reaches its On Click', 3000);

	// ===================================================================== 6. Escape leaves
	await page.keyboard.press('Escape');
	await h.eventually(() => status(page), (v) => v.locked !== true, 'Escape leaves a free-cursor game', 5000);
	await h.eventually(() => status(page), (v) => v.grid, 'the grid is back in the editor', 3000);

	// ===================================================================== 7. locked: the lock IS asked for, the grid still hides
	await sp(page, 'sp.setScenePhysics({ play: { cursor: "locked" } })');
	await page.evaluate(() => {
		window.__lockCalls = 0;
	});
	await page.waitForTimeout(2200); // past the exit settle
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	await h.eventually(() => status(page), (v) => v.locked === true, 'play mode again, cursor locked', 5000);
	await page.waitForTimeout(800);
	st = await status(page);
	h.check(st.lockCalls > 0, `a LOCKED game still asks for the pointer lock (${st.lockCalls}) — the spy works`);
	h.check(!st.free, 'and reads as not free');
	h.check(!st.grid, 'the editor grid is hidden in play with a locked cursor too');
	await page.evaluate(() => window.__tp.test.v1.playMode.exitPlay());
	await page.waitForTimeout(500);

	await h.finish(browser);
});
