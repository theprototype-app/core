// The race kit and the kart, end to end on one page:
//   1. three Race gate nodes, a Start race node, Race time and Best time into two HUD texts ({t} = 1:05.32);
//   2. Play starts the player's clock, which counts up;
//   3. a gate reached out of order counts nothing;
//   4. a Character Controller in drive mode: holding forward drives the kart through the gates in order,
//      faster than a walk, and steering turns it;
//   5. the finish stops the clock, and the time is the device's best time.
//
//   APP_URL=https://localhost:6350/ node tests/e2e/kit-race-kart.test.cjs
const h = require('./helpers.cjs');

const E = (/** @type {any} */ p, /** @type {any} */ fn, /** @type {any} */ arg) => p.page.evaluate(fn, arg);

/** put the player at (x, 1.7, z) facing -Z @param {any} p */
const place = (p, x = 0, z = 0) =>
	E(
		p,
		(/** @type {number[]} */ [x, z]) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			/** @type {any} */ let cam;
			s.playerCam.subscribe((/** @type {any} */ c) => (cam = c))();
			cam.rotation.set(0, 0, 0);
			const v = new s.THREE.Vector3(x, 1.7, z);
			if (cam.parent) cam.parent.worldToLocal(v);
			cam.position.copy(v);
			cam.updateMatrixWorld(true);
		},
		[x, z]
	);

/** where the player is, how fast the kart goes, this racer's row and the two HUD texts @param {any} p */
const read = (p) =>
	E(
		p,
		(/** @type {string} */ me) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			/** @type {any} */ let cam;
			s.playerCam.subscribe((/** @type {any} */ c) => (cam = c))();
			const w = cam.getWorldPosition(new s.THREE.Vector3());
			const q = cam.getWorldQuaternion(new s.THREE.Quaternion());
			const yaw = new s.THREE.Euler().setFromQuaternion(q, 'YXZ').y;
			/** @type {any} */ let ctrl;
			s.charController.charControl.subscribe((/** @type {any} */ v) => (ctrl = v))();
			const text = (/** @type {string} */ id) => document.querySelector('[data-hud-id="' + id + '"] .hud-el')?.textContent?.trim() ?? null;
			const racers = s.kit.kitDebug().doc?.slices?.race?.racers ?? {};
			return { x: w.x, y: w.y, z: w.z, yaw, speed: s.charController.kartSpeedNow(), drive: ctrl?.drive ?? null, mode: ctrl?.mode ?? null, row: racers[me] ?? null, racers: Object.keys(racers).length, clock: text('clock'), best: text('best') };
		},
		p.id
	);

/** hold a key for `ms` @param {any} p @param {string[]} keys @param {number} ms */
async function hold(p, keys, ms) {
	for (const k of keys) await p.page.keyboard.down(k);
	await p.page.waitForTimeout(ms);
	for (const k of keys) await p.page.keyboard.up(k);
}
/** "1:05.32" -> seconds @param {string | null} t */
const seconds = (t) => {
	const m = /^(\d+):(\d\d)\.(\d\d)$/.exec(String(t ?? ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100 : NaN;
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test.v1?.hudDocs && /** @type {any} */ (window).__tp?.test.v1?.kit), { timeout: 30000 });

	console.log('\n=== 1. the race: three gates, the rules, a clock and a best time on the HUD ===');
	await E(A, () => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const T = s.THREE;
		s.commandsHandler.sceneCommand('/clear all');
		// a best time of an earlier run on this device would make "the time is the best time" a guess
		for (const k of Object.keys(localStorage)) if (k.includes('race:')) localStorage.removeItem(k);
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		/** @type {string[]} */
		const ids = [];
		[-12, -24, -36].forEach((z, i) => {
			// a flat marker on the floor: the gate is a place to pass, nothing to hit
			const m = new T.Mesh(new T.BoxGeometry(6, 0.05, 0.4), new T.MeshStandardMaterial({ color: i === 2 ? 0xffffff : 0xffaa00 }));
			m.name = i === 2 ? 'Finish' : 'Gate ' + (i + 1);
			m.position.set(0, 0.03, z);
			g.add(m);
			ids.push(m.uuid);
		});
		s.objectsGroup.update((/** @type {any} */ v) => v);
		s.hudDocs.setHudDocFor('scene', {
			screens: [
				{
					id: 'main',
					name: 'Race',
					elements: [
						{ id: 'clock', kind: 'text', label: '', anchor: 'top-center', x: 0, y: 20, w: 160, h: 26 },
						{ id: 'best', kind: 'text', label: '', anchor: 'top-right', x: 20, y: 20, w: 160, h: 26 }
					]
				}
			],
			active: 'main'
		});
		s.setActiveGraph?.(s.SCENE_GRAPH);
		const node = (/** @type {string} */ id, /** @type {string} */ type, /** @type {any} */ data, /** @type {number} */ i) => ({ id, type, position: { x: (i % 4) * 240, y: Math.floor(i / 4) * 160 }, data: { type, ...data } });
		s.flowNodes.set([
			node('cc', 'charcontroller', { mode: 'drive', speed: 0.1, jumpHeight: 0, eyeHeight: 1.7, gravity: true, camera: 'third', topSpeed: 14, accel: 12, turnRate: 2.2 }, 0),
			...ids.map((uuid, i) => node('g' + (i + 1), 'kit-race-gate', { gate: uuid, order: i + 1, radius: 3, touch: true, respawn: true }, i + 1)),
			node('start', 'kit-race-start', { laps: 1, win: false }, 4),
			node('time', 'kit-race-time', {}, 5),
			node('hclock', 'hudtext', { element: 'clock', format: '{t}' }, 6),
			node('bestv', 'kit-race-best', {}, 7),
			node('hbest', 'hudtext', { element: 'best', format: '{t}' }, 8)
		]);
		s.flowEdges.set([
			{ id: 'e-time-hclock.value', source: 'time', target: 'hclock', targetHandle: 'value' },
			{ id: 'e-bestv-hbest.value', source: 'bestv', target: 'hbest', targetHandle: 'value' }
		]);
	});
	await A.page.waitForTimeout(1500);
	await place(A, 0, 0);

	console.log('\n=== 2. Play starts the clock ===');
	await E(A, () => /** @type {any} */ (window).__tp.test.v1.isLocked.set(true));
	await h.eventually(() => read(A), (r) => r.mode === 'walk' && !!r.drive, '2. premise: the controller is in drive mode (a walker that steers)', 15000);
	await h.eventually(() => read(A), (r) => !!r.row && r.row.at > 0, '2. pressing Play enters this player in the race', 15000);
	let r = await read(A);
	h.check(r.drive.topSpeed === 14, `2. the drive settings come from the card (top speed ${r.drive?.topSpeed})`);
	const c1 = seconds(r.clock);
	await A.page.waitForTimeout(1200);
	const c2 = seconds((await read(A)).clock);
	h.check(Number.isFinite(c1) && c2 > c1 + 0.5, `2. the HUD clock counts up, shown as m:ss.cc (${c1} -> ${c2})`);
	h.check(seconds(r.best) === 0, `2. no best time yet (${r.best})`);

	console.log('\n=== 3. a gate out of order counts nothing ===');
	await place(A, 0, -36);
	await A.page.waitForTimeout(900);
	r = await read(A);
	h.check(r.row.gate === 0 && !r.row.end, `3. standing on the finish line first: still waiting for gate 1 (next gate index ${r.row.gate}, end ${r.row.end})`);
	await place(A, 0, -24);
	await A.page.waitForTimeout(900);
	r = await read(A);
	h.check(r.row.gate === 0, `3. and on gate 2: the same (${r.row.gate})`);

	console.log('\n=== 4. the kart drives the gates in order ===');
	await place(A, 0, 0);
	await A.page.waitForTimeout(600);
	const from = await read(A);
	h.check(Math.abs(from.speed) < 0.01, `4. the kart stands still with no gas (${from.speed.toFixed(2)} m/s)`);
	await A.page.keyboard.down('KeyW');
	await A.page.waitForTimeout(1500);
	const mid = await read(A);
	h.check(mid.speed > 8 && mid.speed <= 14.01, `4. holding forward builds speed past a walk's 6 m/s, up to the top speed (${mid.speed.toFixed(1)} m/s)`);
	h.check(mid.z < from.z - 6 && Math.abs(mid.x - from.x) < 1, `4. the kart moved ahead (z ${from.z.toFixed(1)} -> ${mid.z.toFixed(1)})`);
	h.check(Math.abs(mid.y - from.y) < 0.4, `4. and stays on the ground (eye y ${from.y.toFixed(2)} -> ${mid.y.toFixed(2)})`);
	await h.eventually(() => read(A), (v) => !!v.row?.end, '5. driving on through gates 1, 2 and the finish ends the race', 15000);
	await A.page.keyboard.up('KeyW');

	console.log('\n=== 5. the finish stops the clock; the time is the best time ===');
	await A.page.waitForTimeout(600);
	const f1 = await read(A);
	await A.page.waitForTimeout(1200);
	const f2 = await read(A);
	h.check(f1.clock === f2.clock && seconds(f1.clock) > 0, `5. the clock stands still after the finish (${f1.clock} then ${f2.clock})`);
	h.check(f1.row.lap === 1 && f1.row.place === 1, `5. one lap done, first place (lap ${f1.row.lap}, place ${f1.row.place})`);
	await h.eventually(() => read(A), (v) => v.best === f1.clock, `5. the best time on this device is that time (${f1.clock})`, 10000);

	console.log('\n=== 6. steering turns a moving kart, not a standing one ===');
	await place(A, 30, 0);
	await A.page.waitForTimeout(600);
	const s0 = await read(A);
	await hold(A, ['KeyD'], 800);
	const s1 = await read(A);
	h.check(Math.abs(s1.yaw - s0.yaw) < 0.02, `6. steering with no speed does not spin the kart (yaw ${s0.yaw.toFixed(2)} -> ${s1.yaw.toFixed(2)})`);
	await hold(A, ['KeyW', 'KeyD'], 900); // 2.2 rad/s: 1.5 s came to half a turn, where the angle jumps to the other sign
	const s2 = await read(A);
	h.check(s2.yaw < s1.yaw - 0.5, `6. gas and right turns it right (yaw ${s1.yaw.toFixed(2)} -> ${s2.yaw.toFixed(2)})`);
	h.check(s2.x > s1.x + 1, `6. and it heads right (x ${s1.x.toFixed(1)} -> ${s2.x.toFixed(1)})`);
	await A.page.waitForTimeout(400);
	await hold(A, ['KeyS'], 2500);
	const s3 = await read(A);
	h.check(s3.speed < 0 && s3.speed >= -14 * 0.4 - 0.01, `6. holding back brakes, then reverses slower (${s3.speed.toFixed(1)} m/s)`);

	await h.finish(browser);
});
