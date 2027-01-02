// A FILM GOES BY ITS OWN TIME (filmClock.js). The export draws every picture at least twice and waits for the encoder, so
// what moves by the device's clock got a random piece of time per picture, and long hair jerked. The page is held up by a
// different amount each frame here, and the same short timeline is exported twice.
//   1. the hair of a head that moves is in the same places in both films
//   2. a flow's Spin turns by the same angle, a falling ball goes by the same fall, cloth takes the same steps, picture by picture
//   3. afterwards the scene goes on by the live clock
//   APP_URL=https://localhost:7280/ node tests/e2e/film-clock.test.cjs
const h = require('./helpers.cjs');
const FPS = 30;
const FRAMES = 45;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } } });
	const ids = await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const make = (cmd, name, pos, scale = 1) => {
			S.commandsHandler.sceneCommand('/create ' + cmd);
			const g = read(S.objectsGroup);
			const o = g.children[g.children.length - 1];
			o.name = name;
			o.position.set(...pos);
			o.scale.setScalar(scale);
			o.updateMatrix();
			return o;
		};
		const head = make('sphere', 'film-head', [-0.6, 1.5, 0], 0.3);
		const spin = make('box', 'film-spin', [2, 0.5, 0], 0.5);
		const ball = make('sphere', 'film-ball', [-2.5, 60, 0], 0.4);
		const flag = make('plane', 'film-flag', [0, 3, -2]);
		ball.userData.physics = { mode: 'dynamic' };
		for (const o of [head, spin, flag]) o.userData.physics = { mode: 'none' };
		S.hairActions.setObjectHair(head.uuid, { length: 2, density: 0.5, hold: 0.12, cover: 0.55, comb: 'parted' });
		S.flowGraphsCtl.createObjectGraph(spin.uuid);
		S.nodesHandler.createFlowNode({ id: 'film-sp', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', speed: 2 } }, spin.uuid);
		(await S.softProps.loadSoft()).setSoft(flag.uuid, 'cloth', {});
		const seq = S.sequences.createSequence('Sway', { duration: 1.5 });
		const track = S.sequences.addPropTrack(seq, { target: head.uuid, path: 'position', type: 'vec3', t: 0, value: [-0.6, 1.5, 0] });
		S.sequences.editSequence(seq, (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === track ? { ...t, keys: [0, 0.5, 1, 1.5].map((at, i) => ({ t: at, v: [i % 2 ? 0.6 : -0.6, 1.5, 0], i: 'linear' })) } : t)) }));
		// the flag moves too, so the cloth keeps moving: at rest it takes no steps and the row about them has nothing
		// to count (not wind: that pushes the hair as well, and its tip then differs from film to film)
		const wave = S.sequences.addPropTrack(seq, { target: flag.uuid, path: 'position', type: 'vec3', t: 0, value: [0, 3, -2] });
		S.sequences.editSequence(seq, (s) => ({ ...s, tracks: s.tracks.map((t) => (t.id === wave ? { ...t, keys: [0, 0.5, 1, 1.5].map((at, i) => ({ t: at, v: [i % 2 ? 0.5 : -0.5, 3, -2], i: 'linear' })) } : t)) }));
		S.objectActions.deselectObject();
		return { head: head.uuid, spin: spin.uuid, ball: ball.uuid, flag: flag.uuid, seq };
	});
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []), (v) => v.some((x) => x.strands > 0), 'setup: the head grows strands', 60000);
	await h.eventually(() => page.evaluate(async () => (await window.__tp.test.v1.softProps.loadSoft()).softState().items.some((i) => i.drawn && i.age > 1)), (v) => v, 'setup: the cloth hangs', 60000);

	/** export it, and read what stands in each picture as it is copied to the file @param {number} seed */
	const film = (seed) =>
		page.evaluate(
			async ({ ids, seed, FPS, FRAMES }) => {
				const S = window.__tp.test.v1;
				const read = (st) => {
					let v;
					st.subscribe((x) => (v = x))();
					return v;
				};
				const at = (id) => read(S.objectsGroup).getObjectByProperty('uuid', id);
				const soft = await S.softProps.loadSoft();
				const { startExport, exportDebug } = S.videoExport;
				at(ids.ball).position.set(-2.5, 60, 0);
				await S.physics.toggleSimulation();
				let busy = true;
				let n = seed;
				const hold = () => {
					n = (n * 16807) % 2147483647;
					const end = performance.now() + (n % 90);
					while (performance.now() < end);
					if (busy) requestAnimationFrame(hold);
				};
				hold();
				const rows = [];
				const proto = CanvasRenderingContext2D.prototype;
				const was = proto.drawImage;
				proto.drawImage = function (...a) {
					const d = exportDebug();
					if (d && d.phase === 'rendering' && this.canvas.width === d.size.w && this.canvas.height === d.size.h && rows.length === d.frame) {
						const hair = S.hairRuntime.strandsDebug().find((x) => x.strands > 0);
						rows.push({ tip: hair.tip, head: at(ids.head).position.x, turn: at(ids.spin).rotation.y, fall: at(ids.ball).position.y, steps: soft.softState().steps });
					}
					return was.apply(this, a);
				};
				const ok = await startExport({ mode: 'timeline', sequence: ids.seq, format: 'webp', resolution: 'square480', fps: FPS, duration: FRAMES / FPS, sound: false });
				const state = await new Promise((r) => {
					const t0 = performance.now();
					const look = () => {
						const s = read(S.recordingStores.recordingState);
						if (s.status === 'done' || s.status === 'error' || performance.now() - t0 > 100000) r({ status: s.status, error: s.error, frames: s.result?.frames });
						else setTimeout(look, 100);
					};
					look();
				});
				busy = false;
				proto.drawImage = was;
				await S.physics.toggleSimulation();
				return { ok, state, rows };
			},
			{ ids, seed, FPS, FRAMES }
		);
	const a = await film(11);
	const b = await film(4242);
	for (const [name, f] of [['first', a], ['second', b]]) h.check(f.state.status === 'done' && f.rows.length === FRAMES, `the ${name} film is made (${f.state.status} ${f.state.error ?? ''}, ${f.rows.length} of ${FRAMES} pictures seen)`);
	const steps = (f, k) => f.rows.slice(1).map((r, i) => r[k] - f.rows[i][k]);
	const spread = (l) => Math.max(...l) - Math.min(...l);
	const cm = (x) => (x * 100).toFixed(2) + ' cm';

	// ---- 1
	const apart = a.rows.map((r, i) => Math.hypot(...r.tip.map((x, k) => x - b.rows[i].tip[k])));
	const way = spread(a.rows.map((r) => r.tip[0]));
	h.check(way > 0.3, `1. the hair moves with the head (${cm(way)})`);
	h.check(Math.max(...apart) < 0.02, `1. a tip is in the same place in both films (at most ${cm(Math.max(...apart))} apart)`);
	if (process.env.FILM_ROWS) a.rows.forEach((r, i) => console.log(i, r.head.toFixed(3), r.tip.map((x) => x.toFixed(2)).join(' '), '|', b.rows[i].head.toFixed(3), b.rows[i].tip.map((x) => x.toFixed(2)).join(' ')));
	const jerk = (f) => Math.max(...f.rows.slice(2, 14).map((r, i) => Math.abs(r.tip[0] - 2 * f.rows[i + 1].tip[0] + f.rows[i].tip[0])));
	h.check(Math.max(jerk(a), jerk(b)) < 0.025, `1. and goes evenly from picture to picture (at most ${cm(jerk(a))} and ${cm(jerk(b))} off a straight course)`);

	// ---- 2
	for (const f of [a, b]) {
		const turn = steps(f, 'turn').map((x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
		h.check(turn[5] > 0.01 && spread(turn) < 0.002, `2. a Spin turns by the same angle each time (${Math.min(...turn).toFixed(4)} to ${Math.max(...turn).toFixed(4)})`);
		const fall = steps(f, 'fall');
		const more = fall.slice(1).map((x, i) => fall[i] - x);
		h.check(fall[20] < 0 && spread(more) < 0.003, `2. a ball falls evenly (faster by ${cm(Math.min(...more))} to ${cm(Math.max(...more))} each picture)`);
		const soft = steps(f, 'steps');
		h.check(soft[5] > 0 && spread(soft) <= 1, `2. cloth takes the same steps each time (${Math.min(...soft)} to ${Math.max(...soft)})`);
	}

	// ---- 3
	const turned = await page.evaluate(async (id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', id);
		const [t, y] = [performance.now(), o.rotation.y];
		await new Promise((r) => setTimeout(r, 700));
		return { by: o.rotation.y - y, s: (performance.now() - t) / 1000 };
	}, ids.spin);
	h.check(Math.abs(turned.by) > 0.05, `3. after the film the scene goes on (turned by ${turned.by.toFixed(2)} in ${turned.s.toFixed(2)} s)`);
	await h.finish(browser);
});
