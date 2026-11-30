// @ts-nocheck -- a diagnostic script (card 142.127), not type-checked
// Measures the per-poke scene-wide name walks (shadowBudget getObjectByName("env-rig-sun"), ModuleContent
// getObjectByName(<registered group>), environment rigLights) on an N-object scene: pokes per second during a gizmo
// drag and a physics run, and the ms each walk costs per poke. Re-measure trigger (claude:9, 1 Dec 2026, card 142.127):
// scenes of 5,000+ objects with a physics run, or any report of poke cost in a profile. Measured 1 Dec 2026 on a built
// app at 2,000 objects: 0.08 ms per poke for the first two, ~0.15 ms with rigLights; 0 pokes during a gizmo drag.
// Run against a BUILT app (scripts/serve-build.cjs) for real numbers:
//   APP_URL=https://localhost:<port>/ N=2000 node scripts/perf-poke-walks.cjs
const path = require('path');
const h = require(path.join(__dirname, '../tests/e2e/helpers.cjs'));
const N = Number(process.env.N || 2000);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 720 } }
	});
	const page = A.page;
	const info = await page.evaluate(async (N) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		window.__read = read;
		const cmd = s.commandsHandler.sceneCommand;
		cmd('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		const g = read(s.objectsGroup);
		const proto = g.children[g.children.length - 1];
		proto.position.set(0, 1, 0);
		// 2,000 objects: 100 dynamic boxes falling on a static floor, the rest plain meshes in a grid
		const floor = proto.clone();
		floor.scale.set(60, 0.2, 60);
		floor.position.set(0, -0.1, 0);
		floor.name = 'Floor';
		floor.userData = { ...proto.userData, physics: { mode: 'static' } };
		g.add(floor);
		for (let i = 0; g.children.length < N; i++) {
			const o = proto.clone();
			o.name = 'Box' + i;
			o.userData = { ...proto.userData };
			if (i < 100) {
				o.position.set((i % 10) - 5, 2 + Math.floor(i / 10), -6);
				o.userData.physics = { mode: 'dynamic', mass: 1 };
			} else {
				o.position.set(((i % 45) - 22) * 1.2, 0.5, (Math.floor(i / 45) - 22) * 1.2 + 10);
			}
			g.add(o);
		}
		s.pokeScene();
		await new Promise((r) => setTimeout(r, 1500));
		const scene = read(s.globalScene);
		let count = 0;
		scene.traverse(() => count++);
		// instrument: every scene-level name search, timed, by name; and every flush
		const calls = new Map();
		const inner = scene.getObjectByName.bind(scene);
		scene.getObjectByName = (name) => {
			const t = performance.now();
			const r = inner(name);
			const dt = performance.now() - t;
			const st = (new Error().stack || '').split('\n');
			const key = name + ' @' + ((st[2] || '').trim().split(' ')[1] || '?');
			const e = calls.get(key) ?? { n: 0, ms: 0, found: 0, stack: null };
			e.n++;
			e.ms += dt;
			if (r) e.found++;
			if (!e.stack) e.stack = st.slice(2, 5).map((l) => l.trim().slice(0, 100));
			calls.set(key, e);
			return r;
		};
		let flushes = 0;
		s.sceneRevision.subscribe(() => flushes++);
		window.__probe = {
			reset() {
				calls.clear();
				flushes = 0;
			},
			snap() {
				return { flushes, calls: Object.fromEntries([...calls].map(([k, v]) => [k, v])) };
			}
		};
		// micro: one call each, 500 times
		const micro = {};
		for (const name of ['env-rig-sun', 'pong-module', 'no-such-group']) {
			for (let i = 0; i < 20; i++) inner(name);
			const t = performance.now();
			for (let i = 0; i < 500; i++) inner(name);
			micro[name] = (performance.now() - t) / 500;
		}
		return {
			isolated: window.crossOriginIsolated,
			objects: g.children.length,
			sceneNodes: count,
			micro,
			sceneChildren: scene.children.map((c) => c.name || c.type)
		};
	}, N);
	console.log('SCENE', JSON.stringify(info));

	const window_ = async (label, ms, act) => {
		await page.evaluate(() => window.__probe.reset());
		const t0 = Date.now();
		await act();
		const el = Date.now() - t0;
		const snap = await page.evaluate(() => window.__probe.snap());
		const per = {};
		for (const [k, v] of Object.entries(snap.calls))
			per[k] = {
				n: v.n,
				perFlush: +(v.n / Math.max(1, snap.flushes)).toFixed(2),
				msEach: +(v.ms / v.n).toFixed(4),
				stack: process.env.STACKS ? v.stack : undefined
			};
		console.log(
			label,
			JSON.stringify({
				seconds: el / 1000,
				flushes: snap.flushes,
				pokesPerSec: +(snap.flushes / (el / 1000)).toFixed(1),
				calls: per
			})
		);
	};

	// idle baseline (the 1 s ModuleContent catch-up + per-frame callers)
	await window_('IDLE', 3000, () => page.waitForTimeout(3000));

	// gizmo drag
	const box = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const g = window.__read(s.objectsGroup);
		const o = g.children.find((c) => c.name === 'Box150');
		o.position.set(0, 1, 0);
		o.updateMatrixWorld(true);
		s.objectActions.selectObject(o.uuid);
		return o.uuid;
	});
	await page.waitForTimeout(800);
	const point = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const controls = window.__read(s.TControls);
		const cam = window.__read(s.globalCamera);
		const helper = controls?.getHelper?.() ?? controls;
		let pick = null;
		helper?.traverse((n) => {
			if (!pick && n.isMesh && n.name === 'X') pick = n;
		});
		if (!pick || !cam) return null;
		const v = new s.THREE.Vector3();
		pick.getWorldPosition(v);
		v.project(cam);
		return [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
	});
	console.log('ARROW', JSON.stringify(point), box);
	const xOf = () =>
		page.evaluate(
			(u) =>
				window.__read(window.__tp.test.v1.objectsGroup).getObjectByProperty('uuid', u).position.x,
			box
		);
	const x0 = await xOf();
	if (point) {
		await window_('DRAG', 3000, async () => {
			await page.mouse.move(point[0], point[1]);
			await page.mouse.down();
			for (let i = 1; i <= 60; i++) {
				await page.mouse.move(point[0] + i * 2, point[1] + (i % 2), { steps: 1 });
				await page.waitForTimeout(40);
			}
			await page.mouse.up();
		});
	}
	await page.waitForTimeout(500);
	console.log('DRAG_MOVED', (await xOf()) - x0);
	await page.evaluate(() => window.__tp.test.v1.objectActions.clearSelection?.());

	// physics run
	await window_('PHYSICS', 4000, async () => {
		await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
		await page.waitForTimeout(4000);
	});
	const sim = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const on = window.__read(s.physics.simulating ?? s.simulating);
		s.physics.stopSimulation?.();
		return on;
	});
	console.log('SIM_WAS_ON', sim);
	await browser.close();
});
