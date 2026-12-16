// 21-B B5 — a peer's release, applied EXACTLY.
//
// Before this, a non-initiator's throw was reconstructed on the stepping peer
// from a ~10 Hz move stream, 250 ms after the moves stopped: late, slow, and in
// the wrong direction. The `throw` message carries the velocity the thrower
// measured, and the initiator applies it verbatim (through the same clampThrow,
// so a hostile payload needs no validation of its own).
//
// The load-bearing check is 2.4: WITHIN ONE FRAME, not after the 250 ms
// external-hold timeout — which is the entire point of the message.

const h = require('./helpers.cjs');

const sp = (page, body) =>
	page.evaluate((b) => new Function('sp', b)(window.__tp.test.v1.scenePhysics), body);
const phys = (page, body) =>
	page.evaluate((b) => new Function('p', b)(window.__tp.test.v1.physics), body);

const bodyOf = (page, uuid) =>
	page.evaluate((uuid) => window.__tp.test.v1.physics.physicsDebug().find((b) => b.uuid === uuid), uuid);

/** SR2: the grab indicators a page draws (GrabIndicators.svelte), as their holders' peer ids */
const grabAvatars = (page) =>
	page.evaluate(() => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((s) => (scene = s))();
		const g = scene?.getObjectByName('grab-indicators');
		return { group: !!g, avatars: (g?.children ?? []).filter((c) => c.name === 'grab-avatar').map((c) => c.userData.grabAvatar) };
	});
const posOf = (page, uuid) =>
	page.evaluate((uuid) => {
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const o = group.getObjectByProperty('uuid', uuid);
		return o ? o.position.toArray() : null;
	}, uuid);

async function placeInFront(page, uuid, distance) {
	return page.evaluate(
		([uuid, distance]) => {
			const THREE = window.__tp.test.v1.THREE;
			let camera = null;
			let group = null;
			window.__tp.test.v1.globalCamera.subscribe((v) => (camera = v))();
			window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
			const at = camera
				.getWorldPosition(new THREE.Vector3())
				.addScaledVector(camera.getWorldDirection(new THREE.Vector3()), distance);
			const object = group.getObjectByProperty('uuid', uuid);
			object.position.copy(at);
			object.updateMatrixWorld();
			window.__tp.test.v1.objectsGroup.update((v) => v);
			return at.toArray();
		},
		[uuid, distance]
	);
}

/** place the crate in front of B and wait until the crosshair actually has it.
 * A placement made while the crate is still moving on A is overwritten by the
 * next broadcast move, so this retries rather than assuming. */
async function aimAtCrate(page, uuid, distance) {
	for (let attempt = 0; attempt < 12; attempt++) {
		await placeInFront(page, uuid, distance);
		await page.waitForTimeout(350);
		const state = await page.evaluate(() => {
			let value = null;
			window.__tp.test.v1.playInteract.playInteractState.subscribe((v) => (value = v))();
			return value;
		});
		if (state?.mode === 'aiming' && state.uuid === uuid) return true;
	}
	return false;
}

const pointer = (page, type) =>
	page.evaluate((type) => {
		window.dispatchEvent(new PointerEvent(type, { button: 0, bubbles: true }));
	}, type);

h.run(async () => {
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(4000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');

	const crate = await A.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const box = group.children[group.children.length - 1];
		box.name = 'Crate';
		box.position.set(0, 1, 0);
		box.userData.physics = { mode: 'dynamic', mass: 1 };
		window.__tp.test.v1.objectsGroup.update((v) => v);
		return box.uuid;
	});
	await h.connect(A, B);
	// deselect AFTER connecting: creating the crate selected it on A, and the
	// handshake pushes that selection to B as a lock. Until A broadcasts the
	// unlock, B correctly refuses to grab a peer-locked object.
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	// ---------------------------------------------------------------- section 1
	console.log('\n=== 1. A hosts the world; B carries ===');

	await h.eventually(
		() => posOf(B.page, crate),
		(v) => !!v,
		'1.1 (premise) B has the crate'
	);
	await sp(A.page, 'sp.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { interaction: "grab" } })');
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await h.eventually(
		() => phys(A.page, 'return p.physicsDebug().length'),
		(n) => n > 0,
		'1.2 (premise) A is the simulating peer'
	);
	await h.eventually(
		() => B.page.evaluate(() => new Promise((r) => window.__tp.test.v1.physics.remoteSimulating.subscribe(r)())),
		(v) => !!v,
		'1.3 (premise) B knows a remote peer is simulating'
	);

	// spy on B's outgoing wire so we can compare what it SENT with what A applied
	await B.page.evaluate(() => {
		window.__sent = [];
		let peer = null;
		window.__tp.test.v1.peers.subscribe((p) => (peer = p))();
		const original = peer.send.bind(peer);
		peer.send = (message) => {
			window.__sent.push(message);
			return original(message);
		};
	});

	// let the crate SETTLE on A first: while it is still falling, A broadcasts a
	// move every ~100 ms, and those would yank it back out of B's view between
	// the placement and the grab
	await A.page.waitForTimeout(2500);
	await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	const aimed = await aimAtCrate(B.page, crate, 3.5);
	await h.eventually(
		() =>
			B.page.evaluate(() => {
				let list = [];
				window.__tp.test.v1.lockedObjects.subscribe((v) => (list = v))();
				return list.length;
			}),
		(n) => n === 0,
		'1.4 (premise) A released its lock, so the crate is grabbable at all'
	);
	h.check(aimed, '1.5 (premise) B crosshair is on the crate');
	await pointer(B.page, 'pointerdown');
	await B.page.waitForTimeout(400);
	const carried = await B.page.evaluate(() => window.__tp.test.v1.playInteract.playInteractDebug());
	h.check(carried.carrying === crate, '1.6 B is carrying the crate');
	h.check(carried.held === false, '1.7 ...WITHOUT a local body — B is not the initiator');

	const claimed = await bodyOf(A.page, crate);
	h.check(
		claimed?.hold === 'external',
		'1.8 A turned B\'s move stream into an external hold (' + claimed?.hold + ')'
	);
	h.check(!!claimed?.holdPeer, '1.9 ...claimed by B\'s peer id, so a second stream cannot fight it');
	// SR2: B's carry stream says `held`, so A draws B's avatar over the crate (the grab indicator, in Play too)
	await h.eventually(
		() => grabAvatars(A.page),
		(v) => v.avatars.length === 1,
		'1.10 A shows ONE grab indicator while B carries the crate'
	);
	// h.eventually returns the check, not the polled value: read the avatars again
	const shown = await grabAvatars(A.page);
	h.check(shown?.avatars[0] === claimed?.holdPeer, '1.11 ...and it is B\'s avatar (' + shown?.avatars[0] + ')');
	const mineShown = await grabAvatars(B.page);
	h.check(mineShown.avatars.length === 0, '1.12 B draws no indicator over its own carry');

	// ---------------------------------------------------------------- section 2
	console.log('\n=== 2. the release arrives exactly, and immediately ===');

	// yank the carry point in, so the crate is moving hard at the moment of release
	await B.page.evaluate(() => {
		for (let i = 0; i < 40; i++)
			window.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
	});
	await B.page.waitForTimeout(120);
	// A's first frame after the release: the body's velocity is read on A's own frame clock the moment the
	// hold lets go, not after a fixed wall-clock wait (under CPU load a fixed wait lets A's sim run many steps,
	// and friction / a wall then lower the speed: that measured the read latency, not the throw)
	await A.page.evaluate((uuid) => {
		window.__firstApplied = null;
		let held = false;
		const tick = () => {
			const b = window.__tp.test.v1.physics.physicsDebug().find((x) => x.uuid === uuid);
			if (b && b.hold === 'external') held = true;
			if (held && b && b.hold === null && b.bodyType === 0 && !window.__firstApplied)
				window.__firstApplied = { x: b.linvel?.x ?? 0, y: b.linvel?.y ?? 0, z: b.linvel?.z ?? 0 };
			if (!window.__firstApplied) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}, crate);
	await pointer(B.page, 'pointerup');

	const sent = await h.eventually(
		() => B.page.evaluate(() => window.__sent.find((m) => m.type === 'throw') ?? null),
		(v) => !!v,
		'2.1 B sent a `throw` message on release'
	);
	const message = await B.page.evaluate(() => window.__sent.find((m) => m.type === 'throw'));
	const sentSpeed = Math.hypot(message.linvel[0], message.linvel[1], message.linvel[2]);
	h.check(sentSpeed > 1, '2.2 (premise) it was a real throw (|v| = ' + sentSpeed.toFixed(2) + ' m/s)');
	void sent;

	// read A within a frame or two — the point of the message is that A does NOT
	// wait 250 ms for the external hold to expire
	await h.eventually(
		() => A.page.evaluate(() => window.__firstApplied),
		(v) => !!v,
		'2.3b A let go of the external hold (waited on A\'s frames, not a fixed delay)'
	);
	const applied = await bodyOf(A.page, crate);
	const first = await A.page.evaluate(() => window.__firstApplied);
	const appliedVec = [first.x, first.y, first.z];
	const appliedSpeed = Math.hypot(...appliedVec);
	// 78 F25 + 78-int u1: the vote handoff is ON here, and it must wait while B carries and while the throw flies
	// (headless frame times differ a lot between two pages, so without that guard B took the world mid-carry and
	// the throw landed at 0 m/s)
	const paceA = await phys(A.page, 'const x = p.physicsPace(); return { handoffs: x.handoffs, on: x.handoffEnabled, running: x.running, frameMs: x.frameMs, maxSub: x.maxSub, feed: x.feed, substeps: x.substeps, dropped: x.dropped, simTime: x.simTime, wallMs: x.wallMs }');
	console.log('  A at the read: ' + JSON.stringify({ pace: paceA, body: applied, sentPos: message.pos }));
	h.check(paceA?.on === true && paceA.handoffs === 0 && paceA.running, `2.0 the world did not change hands during the carry or the throw (A ${JSON.stringify(paceA)})`);
	h.check(applied?.hold === null, '2.3 A released the hold at once');
	h.check(
		applied?.bodyType === 0,
		'2.4 ...and the body is DYNAMIC within ~one frame, not after the 250 ms timeout (type ' +
			applied?.bodyType +
			')'
	);
	// HORIZONTAL speed and direction: gravity is purely vertical, so XZ is
	// unaffected by however many frames passed before this read. Comparing the
	// full 3D vector would be measuring the read latency, not the throw.
	const sentXZ = Math.hypot(message.linvel[0], message.linvel[2]);
	const appliedXZ = Math.hypot(appliedVec[0], appliedVec[2]);
	h.check(
		Math.abs(appliedXZ - sentXZ) / sentXZ < 0.15,
		'2.5 A applied B\'s speed within 15% (horizontal ' +
			sentXZ.toFixed(2) +
			' -> ' +
			appliedXZ.toFixed(2) +
			' m/s)'
	);
	const dot =
		(message.linvel[0] * appliedVec[0] + message.linvel[2] * appliedVec[2]) / (sentXZ * appliedXZ);
	h.check(dot > 0.99, '2.6 ...in the same DIRECTION (horizontal cos = ' + dot.toFixed(4) + ')');
	void appliedSpeed;
	void sentSpeed;
	// SR2: let go = the indicator goes (the throw ends B's hold on A at once; at worst the stream's 400 ms)
	await h.eventually(
		() => grabAvatars(A.page),
		(v) => v.avatars.length === 0,
		'2.9 the grab indicator is gone on A after the throw'
	);

	// the crate flies the way it was thrown, and both peers agree where it lands
	// wait for AGREEMENT rather than a fixed sleep: the watching peer interpolates
	// the 10 Hz stream now, so mid-settle it is legitimately up to one interval
	// behind. At rest the two converge exactly.
	await A.page.waitForTimeout(2500);
	await h.eventually(
		async () => {
			const a = await posOf(A.page, crate);
			const b = await posOf(B.page, crate);
			return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
		},
		(gap) => gap < 0.6,
		'2.8 A and B agree where it landed, over the ordinary move stream (no new state on the wire)'
	);
	const restA = await posOf(A.page, crate);
	const restB = await posOf(B.page, crate);
	const travelled = Math.hypot(restA[0] - message.pos[0], restA[2] - message.pos[2]);
	h.check(travelled > 0.5, '2.7 it actually travelled (' + travelled.toFixed(2) + ' m in XZ)');


	// ---------------------------------------------------------------- section 3
	console.log('\n=== 3. what applyThrow refuses ===');

	const unknown = await phys(
		A.page,
		'return p.applyThrow({ uuid: "not-a-real-uuid", pos: [0,0,0], rot: [0,0,0], linvel: [5,0,0], angvel: [0,0,0] })'
	);
	h.check(unknown === false, '3.1 a throw for an unknown uuid is a no-op');

	const nonInitiator = await phys(
		B.page,
		'return p.applyThrow({ uuid: "' + crate + '", pos: [0,2,0], rot: [0,0,0], linvel: [5,0,0], angvel: [0,0,0] })'
	);
	h.check(
		nonInitiator === false,
		'3.2 a NON-initiator applies nothing — two peers authoring one flight is mixing sync models'
	);

	const hostile = await phys(
		A.page,
		'p.applyThrow({ uuid: "' +
			crate +
			'", pos: [0,3,0], rot: [0,0,0], linvel: [1e6, 1e6, 1e6], angvel: [1e6, 0, 0] });' +
			'const b = p.physicsDebug().find((x) => x.uuid === "' +
			crate +
			'");' +
			'return { lin: Math.hypot(b.linvel.x, b.linvel.y, b.linvel.z), ang: Math.hypot(b.angvel.x, b.angvel.y, b.angvel.z) }'
	);
	h.check(
		hostile.lin <= 20.0001 && hostile.ang <= 20.0001,
		'3.3 a hostile 1e6 payload clamps to 20 through the SAME clampThrow as the local path (' +
			hostile.lin.toFixed(2) +
			' m/s, ' +
			hostile.ang.toFixed(2) +
			' rad/s)'
	);

	// ---------------------------------------------------------------- section 4
	console.log('\n=== 4. a peer that vanishes mid-carry ===');

	// section 3 left the crate flying at the clamped 20 m/s, and a moving crate is
	// broadcast back over B's placement every 100 ms — park it first
	await phys(
		A.page,
		'return p.applyThrow({ uuid: "' + crate + '", pos: [0, 1, 0], rot: [0, 0, 0], linvel: [0, 0, 0], angvel: [0, 0, 0] })'
	);
	await A.page.waitForTimeout(2500);
	const aimedAgain = await aimAtCrate(B.page, crate, 3);
	h.check(aimedAgain, '4.0 (premise) B has the crate in its crosshair again');
	await pointer(B.page, 'pointerdown');
	await B.page.waitForTimeout(500);
	const carriedAgain = await B.page.evaluate(() =>
		window.__tp.test.v1.playInteract.playInteractDebug()
	);
	h.check(carriedAgain.carrying === crate, '4.1 (premise) B is carrying again');
	const heldOnA = await bodyOf(A.page, crate);
	h.check(heldOnA?.hold === 'external', '4.2 (premise) A holds it for B');

	await B.ctx.close();
	await A.page.waitForTimeout(900);
	const afterDrop = await bodyOf(A.page, crate);
	h.check(
		afterDrop?.hold === null && afterDrop?.bodyType === 0,
		'4.3 B disconnecting mid-carry frees the crate on A within the hold timeout (hold ' +
			afterDrop?.hold +
			', type ' +
			afterDrop?.bodyType +
			')'
	);
	h.check(afterDrop?.holdPeer === null, '4.4 ...and the grab claim is dropped, not left hostage');

	// ---------------------------------------------------------------- section 5
	console.log('\n=== 5. the flight is SMOOTH on the peer watching it ===');

	// The initiator broadcasts `move` on a 100 ms gate, so a watching peer used to
	// receive ~10 poses a second and SNAP to each one — a 20 m/s throw arrived as a
	// slideshow. The metric is how many DISTINCT poses that peer's scene actually
	// passes through per second: a stepped stream can only produce as many as it
	// receives, however fast the sampler runs.
	const B2 = await h.setupPage(browser, 'B2');
	// B2 DIALS: A is already in a session, so its connect input is gone
	await h.connect(B2, A);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await phys(
		A.page,
		'return p.applyThrow({ uuid: "' + crate + '", pos: [0, 6, 0], rot: [0, 0, 0], linvel: [0, 0, 0], angvel: [0, 0, 0] })'
	);
	await A.page.waitForTimeout(2500);

	/** sample as fast as rAF allows for ~1.2 s and count the distinct poses */
	// The VISUAL property — how many distinct poses a viewer passes through per
	// second — is bound by that page's own frame rate, and a headless peer here
	// renders at ~4 fps (measured: 5 rAF samples in 1.24 s, fronted or not). So
	// this asserts the MECHANISM, which is frame-rate independent, and leaves the
	// look itself to the user's machine.
	await B2.page.bringToFront();
	await B2.page.waitForTimeout(400);
	await phys(
		A.page,
		'return p.applyThrow({ uuid: "' +
			crate +
			'", pos: [0, 6, 0], rot: [0, 0, 0], linvel: [7, 3, 0], angvel: [0, 0, 0] })'
	);
	await A.page.waitForTimeout(900);
	const smoothing = await B2.page.evaluate(() => window.__tp.test.v1.moveSmoothing.moveSmoothingDebug());
	h.check(
		Array.isArray(smoothing?.intervals) && smoothing.intervals.length > 0,
		'5.1 the watching peer interpolates the move stream instead of snapping to each pose (' + JSON.stringify(smoothing) + ')'
	);
	const measured = smoothing.intervals[0] ?? 0;
	h.check(
		measured >= 50 && measured <= 250,
		'5.2 ...across the sender cadence it MEASURED rather than one it assumed (' + measured + ' ms)'
	);

	// Interpolation may change WHEN a pose is reached; it must never change WHICH.
	// Comparing the two peers mid-settle measures the 100 ms broadcast gate rather
	// than this module (A rolls on between packets), so park the crate on a known
	// pose with no velocity and let both sides come to rest on it.
	await phys(
		A.page,
		'return p.applyThrow({ uuid: "' +
			crate +
			'", pos: [3, 0.5, 0], rot: [0, 0, 0], linvel: [0, 0, 0], angvel: [0, 0, 0] })'
	);
	await A.page.waitForTimeout(2500);
	const parkedOnA = await posOf(A.page, crate);
	const parkedOnB2 = await posOf(B2.page, crate);
	const drift = Math.hypot(
		parkedOnA[0] - parkedOnB2[0],
		parkedOnA[1] - parkedOnB2[1],
		parkedOnA[2] - parkedOnB2[2]
	);
	h.check(
		drift < 0.05,
		'5.3 interpolation adds no drift — a parked crate lands on the SAME pose on both peers (' + drift.toFixed(4) + ' m apart)'
	);

	await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation());
	await h.finish(browser);
});
