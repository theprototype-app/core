// mac-remote-bodies-1fps (card 141.99156): a page drawing ~1 frame a second keeps its remote
// physics bodies up with the stepper.
//
// Before: every `move` rewound the body to its last DRAWN pose (moveSmoothing, 21-B). With no frame
// between two packets, each ease restarted from that same stale pose, so on the slow page the body
// crawled behind the stepper until the 3 m snap rule teleported it.
//
// How: A steps a crate at a constant velocity (gravity 0, no ground). B's requestAnimationFrame is
// held to ONE flush a second (an init script, so every frame loop in the page, three's included,
// draws at 1 fps while the data channel keeps delivering the ~10 Hz stream). After each flush B
// records the pose it actually drew; A records the stepper's pose all along. The bound comes from
// the product's own stream: B may trail by at most speed x (2 x B's measured stream interval + slack):
// the newest pose it holds is one interval old, and the ease spans one more.

const h = require('./helpers.cjs');

/** rAF gate: while window.__rafHold is a number (Hz), callbacks queue and are flushed at that rate */
const SLOW_RAF = () => {
	const native = window.requestAnimationFrame.bind(window);
	const nativeCancel = window.cancelAnimationFrame.bind(window);
	let queue = new Map();
	let nextId = 1e9;
	/** @type {any} */ (window).__drawn = [];
	window.requestAnimationFrame = (cb) => {
		if (!(/** @type {any} */ (window).__rafHold)) return native(cb);
		const id = nextId++;
		queue.set(id, cb);
		return id;
	};
	window.cancelAnimationFrame = (id) => {
		if (!queue.delete(id)) nativeCancel(id);
	};
	let timer = null;
	/** @type {any} */ (window).__setRafHold = (hz) => {
		/** @type {any} */ (window).__rafHold = hz;
		clearInterval(timer);
		if (!hz) {
			const pending = [...queue.values()];
			queue = new Map();
			for (const cb of pending) native(cb);
			return;
		}
		timer = setInterval(() => {
			const due = [...queue.values()];
			queue = new Map();
			const t = performance.now();
			for (const cb of due) {
				try {
					cb(t);
				} catch (e) {
					console.error(e);
				}
			}
			const w = /** @type {any} */ (window);
			if (w.__track && w.__tp?.test?.v1) {
				let group = null;
				w.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
				const o = group?.getObjectByProperty('uuid', w.__track);
				if (o) w.__drawn.push([Date.now(), o.position.x, due.length]);
			}
		}, 1000 / hz);
	};
};

const posX = (page, uuid) =>
	page.evaluate((uuid) => {
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const o = group.getObjectByProperty('uuid', uuid);
		return o ? o.position.x : null;
	}, uuid);

/** the stepper's x at wall time t, from A's history [[t, x], ...] */
function stepperAt(history, t) {
	for (let i = 1; i < history.length; i++) {
		const [t1, x1] = history[i];
		const [t0, x0] = history[i - 1];
		if (t1 >= t) return t1 === t0 ? x1 : x0 + ((x1 - x0) * (t - t0)) / (t1 - t0);
	}
	return null;
}

h.run(async () => {
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(4000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { init: SLOW_RAF });

	const crate = await A.page.evaluate(() => {
		window.__tp.test.v1.commandsHandler.sceneCommand('/create box');
		let group = null;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const box = group.children[group.children.length - 1];
		box.name = 'Crate';
		box.position.set(-8, 2, 0);
		box.userData.physics = { mode: 'dynamic', mass: 1 };
		window.__tp.test.v1.objectsGroup.update((v) => v);
		return box.uuid;
	});
	await h.connect(A, B);
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	console.log('\n=== 1. A steps a crate at a constant velocity; B watches ===');
	await h.eventually(() => posX(B.page, crate), (v) => v !== null, '1.1 (premise) B has the crate');
	await A.page.evaluate(() =>
		window.__tp.test.v1.scenePhysics.setScenePhysics({ gravity: 0, ground: { enabled: false, height: 0 } })
	);
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await h.eventually(
		() => A.page.evaluate(() => window.__tp.test.v1.physics.physicsDebug().length),
		(n) => n > 0,
		'1.2 (premise) A is the stepping peer'
	);
	const SPEED = 2; // m/s: 0.2 m a packet, well inside the 3 m snap rule
	// keep the velocity pinned (damping would otherwise bleed it) and record the stepper's pose
	const driving = await A.page.evaluate(
		([uuid, speed]) => {
			const w = /** @type {any} */ (window);
			w.__history = [];
			const ok = w.__tp.test.v1.physics.setBodyVelocity(uuid, [speed, 0, 0], [0, 0, 0]);
			w.__drive = setInterval(() => w.__tp.test.v1.physics.setBodyVelocity(uuid, [speed, 0, 0], [0, 0, 0]), 250);
			// the stepper's pose is written once per A frame, so it is recorded once per A frame: a timer
			// after the frame's callbacks, so the pose is the one that frame wrote (and sent)
			w.__recOn = true;
			const rec = () => {
				if (!w.__recOn) return;
				setTimeout(() => {
					let group = null;
					w.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
					const o = group.getObjectByProperty('uuid', uuid);
					if (o) w.__history.push([Date.now(), o.position.x]);
				}, 0);
				requestAnimationFrame(rec);
			};
			requestAnimationFrame(rec);
			return ok;
		},
		[crate, SPEED]
	);
	h.check(driving, '1.3 (premise) A drives the crate (setBodyVelocity accepted)');
	await h.eventually(
		() => B.page.evaluate(() => window.__tp.test.v1.moveSmoothing.moveSmoothingDebug()),
		(d) => d.intervals.length > 0,
		'1.4 (premise) B measures a live move stream from A'
	);

	console.log('\n=== 2. B draws at ~1 fps; its crate keeps up with the stepper ===');
	await B.page.evaluate((uuid) => {
		const w = /** @type {any} */ (window);
		w.__track = uuid;
		w.__setRafHold(1);
	}, crate);
	await B.page.waitForTimeout(10500);
	const drawn = await B.page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__setRafHold(0);
		return w.__drawn;
	});
	const debug = await B.page.evaluate(() => window.__tp.test.v1.moveSmoothing.moveSmoothingDebug());
	const history = await A.page.evaluate(() => {
		const w = /** @type {any} */ (window);
		clearInterval(w.__drive);
		w.__recOn = false;
		return w.__history;
	});
	h.check(drawn.length >= 6, `2.1 (premise) B drew about once a second (${drawn.length} frames in 10.5 s)`);
	// a measurement is only meaningful against a HEALTHY stepper: a starved A steps and sends at its own
	// slow frame rate, its moves stop being a stream, and B has nothing to keep up with
	const span = history.filter(([t]) => t >= drawn[0][0] && t <= drawn[drawn.length - 1][0]);
	const gaps = span.slice(1).map(([t], i) => t - span[i][0]).sort((a, b) => a - b);
	const aGap = gaps[Math.floor(gaps.length / 2)] ?? Infinity;
	const aGapP95 = gaps[Math.floor(gaps.length * 0.95)] ?? Infinity;
	// moveSmoothing treats moves closer than STREAM_MS (400) as a stream; well inside it keeps the measurement honest
	h.check(aGapP95 <= 250, `2.1b (premise) A steps and sends as a stream (frame gap median ${aGap} ms, p95 ${aGapP95} ms)`);
	h.check(
		drawn.every(([, , n]) => n <= 6),
		'2.2 (premise) ...and each flush ran only the frame loops, not a backlog (' + drawn.map((d) => d[2]).join(',') + ')'
	);
	// the stepper's own speed, measured over the window (not assumed)
	const [ta, xa] = history.find(([t]) => t >= drawn[0][0]) ?? history[0];
	const [tb, xb] = history[history.length - 1];
	const speed = (xb - xa) / ((tb - ta) / 1000);
	h.check(speed > SPEED * 0.8, `2.3 (premise) the stepper moved at ${speed.toFixed(2)} m/s`);
	const interval = Math.max(...debug.intervals);
	// the bound is the product's own stream: the newest pose B holds is at most one stream interval old
	// (A sends on a 100 ms gate from its own frames; `interval` is B's measurement of the real spacing),
	// and the ease spans one more interval. SLACK covers delivery and B's message handling.
	const SLACK_MS = 100;
	const bound = (speed * (2 * interval + SLACK_MS)) / 1000;
	const lags = drawn
		.slice(1) // the first flush may land inside the switch-over
		.map(([t, x]) => {
			const at = stepperAt(history, t);
			return at === null ? null : at - x;
		})
		.filter((v) => v !== null);
	const worst = Math.max(...lags.map((v) => Math.abs(v)));
	console.log(
		`   stream interval ${interval} ms, bound ${bound.toFixed(2)} m, lags ` + lags.map((v) => v.toFixed(2)).join(' ')
	);
	h.check(lags.length >= 7, `2.4 (premise) ${lags.length} drawn frames compared with the stepper`);
	h.check(
		worst <= bound,
		`2.5 every frame B drew at ~1 fps trails the stepper by at most speed x (2 stream intervals + slack): worst ${worst.toFixed(2)} m <= ${bound.toFixed(2)} m`
	);
	const travelled = drawn[drawn.length - 1][1] - drawn[1][1];
	const stepped = stepperAt(history, drawn[drawn.length - 1][0]) - stepperAt(history, drawn[1][0]);
	h.check(
		Math.abs(travelled - stepped) <= bound,
		`2.6 ...and covered the stepper's distance (${travelled.toFixed(2)} m drawn vs ${stepped.toFixed(2)} m stepped)`
	);

	console.log('\n=== 3. back at full frame rate the stream still eases ===');
	await B.page.waitForTimeout(1500);
	const after = await B.page.evaluate(() => window.__tp.test.v1.moveSmoothing.moveSmoothingDebug());
	h.check(after.intervals.length > 0, '3.1 B still measures the stream after the slow spell');

	await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation());
	await h.finish(browser);
});
