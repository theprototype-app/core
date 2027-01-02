// SPIKE mac-deform-lattice: PROOF 5, cost. Frame rate with 3 deformed objects on the HONOR PROFILE:
//   viewport 718 x 587 CSS px at deviceScaleFactor 2, touch + mobile, and CDP Emulation.setCPUThrottlingRate (THROTTLE,
//   default 4). The GPU here is the Mac's (Metal through ANGLE): the CPU side of the cost is what this row measures;
//   the vertex-stage cost on the HONOR's own GPU needs the device (named in the report).
// Rows: no lattice (still / moving), 2x2x2 trilinear, 5x5x5 Bezier, 5x5x5 Bezier animated every frame.
const { h, watchConsole, frames, lat } = require('./lattice-lib.cjs');

const THROTTLE = Number(process.env.THROTTLE ?? 4);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 718, height: 587 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	const cdp = await page.context().newCDPSession(page);

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		window.__lx = { read, obj: (uuid) => read(s.objectsGroup).getObjectByProperty('uuid', uuid), byName: (n) => read(s.objectsGroup).children.find((c) => c.name === n)?.uuid ?? null };
		// the frame rate is capped by vsync on this host, so also count the CPU time spent INSIDE renderer.render per
		// animation frame (every pass of the frame: shadows, scene, post): program setup + uniform upload + draw calls
		const r = read(s.globalRenderer);
		const render = r.render.bind(r);
		window.__lx.cpu = { ms: 0, calls: 0 };
		r.render = (...a) => {
			const t0 = performance.now();
			const out = render(...a);
			window.__lx.cpu.ms += performance.now() - t0;
			window.__lx.cpu.calls++;
			return out;
		};
	});
	// three models of ~10 k vertices each (a torus knot), imported as GLB: the "imported model" case, three times
	const bytes = await page.evaluate(
		() =>
			new Promise((resolve) => {
				const s = window.__tp.test.v1;
				const THREE = s.THREE;
				const { GLTFExporter } = s.GLTFExporterModule;
				const root = new THREE.Group();
				const m = new THREE.Mesh(new THREE.TorusKnotGeometry(0.6, 0.22, 320, 32), new THREE.MeshStandardMaterial({ color: 0x5588cc, roughness: 0.5 }));
				m.position.y = 1.1;
				root.add(m);
				new GLTFExporter().parse(root, (buf) => resolve(Array.from(new Uint8Array(buf))), () => resolve(null), { binary: true });
			})
	);
	const uuids = [];
	for (const [i, x] of [-2.2, 0, 2.2].entries()) {
		await page.evaluate(async ({ b, name, x }) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(b)], 'knot.glb'), name, undefined, [x, 0, 0]);
		}, { b: bytes, name: 'Knot ' + i, x });
		await h.eventually(() => page.evaluate((n) => window.__lx.byName(n), 'Knot ' + i), (u) => !!u, 'knot ' + i + ' placed', 30000);
		uuids.push(await page.evaluate((n) => window.__lx.byName(n), 'Knot ' + i));
	}
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const cam = window.__lx.read(s.globalCamera);
		cam.position.set(0, 3, 7.5);
		cam.lookAt(0, 1, 0);
		cam.updateMatrixWorld(true);
		s.orbitControls?.subscribe?.((oc) => {
			if (oc?.target) {
				oc.target.set(0, 1, 0);
				oc.update?.();
			}
		})();
	});
	const verts = await page.evaluate((ids) => ids.reduce((n, u) => {
		window.__lx.obj(u).traverse((o) => {
			if (o.isMesh) n += o.geometry.attributes.position.count;
		});
		return n;
	}, 0), uuids);
	const dpr = await page.evaluate(() => ({ dpr: window.devicePixelRatio, w: innerWidth, h: innerHeight, canvas: (() => {
		const c = window.__lx.read(window.__tp.test.v1.globalRenderer).domElement;
		return [c.width, c.height];
	})() }));
	console.log(`INFO profile: ${dpr.w} x ${dpr.h} CSS px, dpr ${dpr.dpr}, drawing buffer ${dpr.canvas.join(' x ')}, CPU throttle ${THROTTLE}x (CDP Emulation.setCPUThrottlingRate); 3 models, ${verts} vertices in all; host load ${require('os').loadavg()[0].toFixed(1)}`);

	/** median fps of three 2 s windows + the worst frame gap seen */
	const measure = async () => {
		const runs = [];
		const fps = () =>
			page.evaluate(
				() =>
					new Promise((resolve) => {
						let n = 0;
						const t0 = performance.now();
						const tick = () => {
							n++;
							if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
							else resolve(Math.round(((n * 1000) / (performance.now() - t0)) * 10) / 10);
						};
						requestAnimationFrame(tick);
					})
			);
		for (let i = 0; i < 3; i++) runs.push(await fps());
		runs.sort((a, b) => a - b);
		const gaps = await page.evaluate(
			() =>
				new Promise((resolve) => {
					const ts = [];
					const t0 = performance.now();
					window.__lx.cpu.ms = 0;
					window.__lx.cpu.calls = 0;
					const tick = (t) => {
						ts.push(t);
						if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
						else {
							const d = ts.slice(1).map((v, i) => v - ts[i]).sort((a, b) => a - b);
							resolve({ p50: d[Math.floor(d.length / 2)] ?? 0, p95: d[Math.floor(d.length * 0.95)] ?? 0, renderMs: window.__lx.cpu.ms / Math.max(1, ts.length - 1), passes: window.__lx.cpu.calls / Math.max(1, ts.length - 1) });
						}
					};
					requestAnimationFrame(tick);
				})
		);
		return { fps: runs[1], all: runs, p50: Math.round(gaps.p50 * 10) / 10, p95: Math.round(gaps.p95 * 10) / 10, renderMs: Math.round(gaps.renderMs * 100) / 100, passes: Math.round(gaps.passes * 10) / 10 };
	};
	/** an in-page loop that moves something every frame: 'spin' the objects (no lattice) or 'pose' the lattices */
	const drive = (kind) =>
		page.evaluate(
			({ kind, ids }) => {
				cancelAnimationFrame(window.__lx.raf ?? 0);
				if (!kind) return;
				const s = window.__tp.test.v1;
				const step = () => {
					const t = performance.now() / 1000;
					for (const [i, u] of ids.entries()) {
						const o = window.__lx.obj(u);
						if (kind === 'spin') o.position.y = 0.3 * Math.abs(Math.sin(t * 3 + i));
						else {
							// the pose written directly, as a playing clip's fold would: every point's y breathes
							const pose = s.latticeRuntime.latticePoseOf(o);
							const k = 0.35 * Math.sin(t * 4 + i);
							const n = pose.length / 3;
							for (let p = 0; p < n; p++) s.latticeRuntime.previewLatticePoint(o, p, pose[p * 3], k * ((p % 5) - 2) * 0.3, pose[p * 3 + 2]);
						}
					}
					window.__lx.raf = requestAnimationFrame(step);
				};
				window.__lx.raf = requestAnimationFrame(step);
			},
			{ kind, ids: uuids }
		);
	const rows = [];
	const row = async (name) => {
		await frames(page, 20);
		const m = await measure();
		rows.push({ name, ...m });
		console.log(`ROW ${name} | fps ${m.fps} (runs ${m.all.join(', ')}) | frame gap p50 ${m.p50} ms, p95 ${m.p95} ms | CPU in render ${m.renderMs} ms / frame over ${m.passes} passes`);
	};

	for (const rate of [1, THROTTLE, 20]) {
		await cdp.send('Emulation.setCPUThrottlingRate', { rate });
		const tag = rate === 1 ? 'no throttle' : rate + 'x CPU';
		for (const u of uuids) await lat(page, 'latticeActions', 'removeLattice', u);
		await drive(null);
		await row(`${tag} | A no lattice, still`);
		await drive('spin');
		await row(`${tag} | B no lattice, objects moving (shadows redraw every frame)`);
		await drive(null);
		for (const u of uuids) {
			await lat(page, 'latticeActions', 'addLattice', u, { n: [2, 2, 2], mode: 'tri' });
			await lat(page, 'latticeActions', 'presetLattice', u, 'squash', 0.4, 'y');
		}
		await row(`${tag} | C 3 x lattice 2x2x2 trilinear, still`);
		for (const u of uuids) {
			await lat(page, 'latticeActions', 'addLattice', u, { n: [5, 5, 5], mode: 'bez' });
			await lat(page, 'latticeActions', 'presetLattice', u, 'twist', 0.8, 'y');
		}
		await row(`${tag} | D 3 x lattice 5x5x5 Bezier, still`);
		await drive('pose');
		await row(`${tag} | E 3 x lattice 5x5x5 Bezier, every point moving every frame (shadows redraw)`);
		await drive(null);
		for (const u of uuids) await lat(page, 'latticeActions', 'addLattice', u, { n: [2, 2, 2], mode: 'tri' });
		await drive('pose');
		await row(`${tag} | F 3 x lattice 2x2x2 trilinear, moving every frame`);
		await drive(null);
	}
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

	// the CPU the runtime itself spends per frame (3 owners), and one pick's CPU deform
	const cpu = await page.evaluate((ids) => {
		const s = window.__tp.test.v1;
		const group = window.__lx.read(s.objectsGroup);
		const N = 300;
		const t0 = performance.now();
		for (let i = 0; i < N; i++) s.latticeRuntime.tickLattices(group);
		const tick = (performance.now() - t0) / N;
		const o = window.__lx.obj(ids[0]);
		const t1 = performance.now();
		let n = 0;
		for (let i = 0; i < 10; i++) n = s.latticeRuntime.latticeDrawnPositions(o)[0].positions.length / 3;
		const pick = (performance.now() - t1) / 10;
		return { tickMs: Math.round(tick * 1000) / 1000, pickMs: Math.round(pick * 100) / 100, pickVertices: n, stats: s.latticeRuntime.latticeStats() };
	}, uuids);
	console.log('INFO runtime CPU (unthrottled): tickLattices ' + cpu.tickMs + ' ms per frame for ' + cpu.stats.owners + ' lattices / ' + cpu.stats.meshes + ' meshes; one CPU deform for picking ' + cpu.pickMs + ' ms for ' + cpu.pickVertices + ' vertices (2x2x2)');
	const gl = await page.evaluate(() => {
		const r = window.__lx.read(window.__tp.test.v1.globalRenderer);
		const g = r.getContext();
		const ext = g.getExtension('WEBGL_debug_renderer_info');
		return { renderer: ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'n/a', maxVertexUniformVectors: g.getParameter(g.MAX_VERTEX_UNIFORM_VECTORS), programs: r.info.programs?.length ?? null };
	});
	console.log('INFO GL: ' + JSON.stringify(gl));

	const pick = (tag, letter) => rows.find((r) => r.name.startsWith(tag) && r.name.includes('| ' + letter + ' '));
	for (const tag of ['no throttle', THROTTLE + 'x CPU', '20x CPU']) {
		const a = pick(tag, 'A'), b = pick(tag, 'B'), c = pick(tag, 'C'), d = pick(tag, 'D'), e = pick(tag, 'E');
		h.check(c.fps >= a.fps * 0.85, `${tag}: three STILL 2x2x2 lattices keep the frame rate (${a.fps} -> ${c.fps} fps)`);
		h.check(d.fps >= a.fps * 0.85, `${tag}: three STILL 5x5x5 Bezier lattices keep the frame rate (${a.fps} -> ${d.fps} fps)`);
		h.check(e.fps >= b.fps * 0.8, `${tag}: animated every frame they cost no more than the same objects simply moving (${b.fps} moving -> ${e.fps} fps deforming)`);
	}
	h.check(bad.length === 0, 'no shader error in the console' + (bad.length ? ': ' + bad[0] : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
