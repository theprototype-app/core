// mac-walls-load-hold — A GUEST MAKES ONE RAPIER, AND ITS QUERY WORLD LEAVES NOTHING BEHIND.
// A guest's walls are a query world of its own (mac-play-walls-guest). On 549d7140 a fresh guest's first Play
// instantiated rapier's wasm THREE times in 3 ms: the walker asked physics.warmup() every frame while rapier loaded,
// and rapier3d-compat's init() is not re-entrant. Here the three finished before any world existed; on a loaded box they
// finish apart, and a world built on one instance runs on another's memory ("memory access out of bounds" from rapier's
// finalizers, a guest walker on the 'plane'; on the Deck, a tab that crashed in the Tavern's guest walk). warmup() is
// single-flight now (sim/singleFlight.js).
// A (host) runs an all-static arena; B (a fresh guest page) enters and leaves Play 5x, walking each time, then hops
// between two project scenes in Play. A hook on WebAssembly.instantiate* counts B's rapier instances (exports named
// raw*) and reads their memory; the JS heap is read through CDP after a GC (logged, not judged).
//
//   APP_URL=https://localhost:5802/ node tests/e2e/guest-rapier-once.test.cjs
const h = require('./helpers.cjs');

const WASM_HOOK = () => {
	/** @type {{rapier: boolean, mem: WebAssembly.Memory | null}[]} */
	const list = [];
	/** @type {any} */ (window).__wasmInst = list;
	const keep = (/** @type {any} */ res) => {
		try {
			const ex = (res && (res.instance || res)).exports;
			if (ex)
				list.push({
					rapier: Object.keys(ex).some((k) =>
						/^raw(world|collider|kinematiccharactercontroller)_/.test(k)
					),
					mem:
						/** @type {any} */ (Object.values(ex).find((v) => v instanceof WebAssembly.Memory)) ||
						null
				});
		} catch {}
		return res;
	};
	const oi = WebAssembly.instantiate;
	// @ts-ignore
	WebAssembly.instantiate = function (...a) {
		// @ts-ignore
		return oi.apply(this, a).then(keep);
	};
	const os = WebAssembly.instantiateStreaming;
	if (os)
		// @ts-ignore
		WebAssembly.instantiateStreaming = function (...a) {
			// @ts-ignore
			return os.apply(this, a).then(keep);
		};
};

const sample = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const inst = /** @type {any} */ ((window).__wasmInst || []).filter(
			(/** @type {any} */ i) => i.rapier
		);
		/** @type {any} */ let locked;
		s.isLocked.subscribe((/** @type {any} */ v) => (locked = v))();
		const q = s.physics.playerQueryWorldDebug?.() ?? null;
		return {
			rapier: inst.length,
			wasmMB: inst.map((/** @type {any} */ i) =>
				i.mem ? Math.round((i.mem.buffer.byteLength / 1048576) * 10) / 10 : -1
			),
			// the scene's own colliders: the walker's capsule is one more in the same world, there from its first step on
			q: q ? { colliders: q.colliders, bodies: q.bodies, steps: q.steps } : null,
			// this page steps the scene itself: its player stands in that world, and there is no query world
			own: (() => {
				/** @type {any} */ let on;
				s.physics.simulating.subscribe((/** @type {any} */ v) => (on = v))();
				return on ? (s.physics.playerWorldRuntime({ ask: false })?.world.colliders.len() ?? 0) : null;
			})(),
			locked
		};
	});

h.run(async () => {
	const browser = await h.launch();
	const newContext = browser.newContext.bind(browser);
	browser.newContext = async (/** @type {any} */ o) => {
		const c = await newContext(o);
		await c.addInitScript(WASM_HOOK);
		return c;
	};
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 960, height: 600 } } });
	await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const cmd = s.commandsHandler.sceneCommand;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		const make = (/** @type {string} */ c, /** @type {number[]} */ at) => {
			cmd(c);
			const o = g.children[g.children.length - 1];
			o.position.set(at[0], at[1], at[2]);
			o.userData.physics = { mode: 'static' };
			o.updateMatrixWorld(true);
		};
		make('/create Box 12 1.5 0.3', [0, 0.75, -6]);
		make('/create Box 12 1.5 0.3', [0, 0.75, 6]);
		make('/create Box 0.3 1.5 12', [-6, 0.75, 0]);
		make('/create Box 0.3 1.5 12', [6, 0.75, 0]);
		for (let i = 0; i < 20; i++)
			make('/create Box 0.5 0.5 0.5', [(i % 5) - 2, 0.25, Math.floor(i / 5) - 2]);
		s.scenePhysics.setScenePhysics({
			ground: { enabled: true, height: 0 },
			play: { grounded: true, spawn: { position: [0, 0.1, 4], yaw: 0 } }
		});
		s.objectsGroup.update((/** @type {any} */ v) => v);
	});
	await A.page.waitForTimeout(800);
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 960, height: 600 } } });
	await h.connect(B, A);
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(
		() => A.page.evaluate(() => window.__tp.test.v1.physics.isInitiator()),
		(v) => v === true,
		'premise: A steps the arena',
		30000
	);
	const b0 = await sample(B.page);
	h.check(
		b0.rapier === 0 && b0.q === null,
		`premise: B is a fresh guest, no rapier and no query world yet (${JSON.stringify(b0)})`
	);

	const cdp = await B.page.context().newCDPSession(B.page);
	await cdp.send('Performance.enable');
	const heap = async () => {
		await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
		const m = (await cdp.send('Performance.getMetrics')).metrics.find(
			(/** @type {any} */ x) => x.name === 'JSHeapUsedSize'
		);
		return Math.round(((m?.value ?? 0) / 1048576) * 10) / 10;
	};

	const rounds = [];
	for (let i = 1; i <= 5; i++) {
		await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		// the first Play loads rapier: walk once its world is there
		await h.eventually(() => sample(B.page), (/** @type {any} */ s) => !!s.q, `Play ${i}: B has a query world`, 15000);
		await B.page.keyboard.down('KeyW');
		await B.page.waitForTimeout(1000);
		await B.page.keyboard.up('KeyW');
		const inPlay = await sample(B.page);
		await h.leavePlay(B);
		await B.page.waitForTimeout(3200); // the query world is freed 2 s after its last ask
		const left = { ...(await sample(B.page)), heapMB: await heap() };
		console.log(`  Play ${i}: ${JSON.stringify(inPlay)} | left: ${JSON.stringify(left)}`);
		rounds.push({ inPlay, left });
	}
	const most = Math.max(...rounds.map((r) => r.left.rapier));
	h.check(
		most === 1,
		`B instantiated rapier's wasm ONCE (${most} instances; 549d7140: 3, in 3 ms)`
	);
	const cols = rounds.map((r) => r.inPlay.q?.colliders ?? null);
	h.check(
		cols.every((c) => c !== null && c === cols[0]),
		`B's query world has the arena's colliders in every Play (${cols.join(', ')})`
	);
	h.check(
		rounds.every((r) => r.left.q === null),
		`…and is freed after every Play (${rounds.map((r) => (r.left.q ? 'kept' : 'freed')).join(', ')})`
	);
	const mem = rounds.map((r) => Math.round(r.left.wasmMB.reduce((a, b) => a + b, 0) * 10) / 10);
	h.check(
		mem[mem.length - 1] <= mem[0] + 0.5,
		`rapier's memory does not climb over 5 Plays (${mem.join(' -> ')} MB)`
	);
	console.log(
		`  B's JS heap after each Play (after a GC): ${rounds.map((r) => r.left.heapMB).join(' -> ')} MB`
	);

	// a level hop in Play: B's own project scenes (the arena it joined, an empty hub); the query world follows the scene
	const arena = await B.page.evaluate(() => window.__tp.test.v1.levels.saveSceneAsLevel('Arena'));
	const hub = await B.page.evaluate(() => window.__tp.test.v1.levels.newLevel('Hub'));
	h.check(!!arena?.hash && !!hub?.hash, 'premise: two project scenes to hop between');
	await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await B.page.waitForTimeout(1500);
	const hops = [];
	for (const [to, name] of [
		[hub, 'Hub'],
		[arena, 'Arena']
	]) {
		await B.page.evaluate(
			({ hash, name }) => window.__tp.test.v1.levels.travelToLevel(hash, name),
			{ hash: to.hash, name }
		);
		await B.page.waitForTimeout(2500);
		if ((await sample(B.page)).locked !== true)
			await B.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await B.page.waitForTimeout(1500);
		await B.page.keyboard.down('KeyW');
		await B.page.waitForTimeout(800);
		await B.page.keyboard.up('KeyW');
		// a loaded slot lands the hop late: walk again until the query world is there (the wait is logged, 15 s at most)
		let s = await sample(B.page);
		const t0 = Date.now();
		while (!s.q && s.own === null && Date.now() - t0 < 15000) {
			await B.page.keyboard.down('KeyW');
			await B.page.waitForTimeout(500);
			await B.page.keyboard.up('KeyW');
			s = await sample(B.page);
		}
		console.log(`  hop -> ${name}: ${JSON.stringify(s)} (+${Date.now() - t0} ms)`);
		hops.push(s);
	}
	h.check(
		(hops[0].q?.colliders === 1 || hops[0].own >= 1) && hops[1].own === null && hops[1].q?.colliders === cols[0],
		`a hop gives the walls of the scene it lands in (Hub ${hops[0].q ? hops[0].q.colliders : 'run by B itself, ' + hops[0].own} = the ground, Arena ${hops[1].own === null ? hops[1].q?.colliders : 'run by B itself, ' + hops[1].own} = ${cols[0]}, followed)`
	);
	h.check(
		hops.every((s) => s.rapier === 1),
		`…still on one rapier (${hops.map((s) => s.rapier).join(', ')})`
	);
	await h.leavePlay(B);
	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, 'no page error');
	await h.finish(browser);
});
