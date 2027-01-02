// section-cut — WHAT A CUT COSTS (not a suite: a measurement, run by hand on one slot).
//
//   node tests/e2e/section-cut-perf.cjs [out.md]      (APP_URL as for the suites; XR=0 skips the Quest rows)
//
// A big local scene (BOXES meshes over MATS materials, an InstancedMesh of INST copies, SPHERES spheres each
// with its own material), then per row: draw calls and triangles of one frame, linked programs, how many
// times a material's program changed while the row ran, and the frame time p50 / p95 over SECONDS.
//   no cut | 1 cut, still | 1 cut moving every frame | 3 cuts moving | cuts off again
// The claim it checks: moving a cut never recompiles (programs and changes stay put after the first frame
// of a row), and a cut adds no draw call. Desktop first, then the same rows inside an IWER Quest 3 session.
const fs = require('fs');
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const BOXES = Number(process.env.BOXES || 3000);
const MATS = Number(process.env.MATS || 60);
const INST = Number(process.env.INST || 5000);
const SPHERES = Number(process.env.SPHERES || 200);
const SECONDS = Number(process.env.SECONDS || 4);

async function build(page) {
	await page.evaluate(
		({ BOXES, MATS, INST, SPHERES }) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const THREE = s.THREE;
			if (!THREE) throw new Error('no THREE on the test seam');
			const mats = Array.from({ length: MATS }, (_, i) => new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(i / MATS, 0.5, 0.5) }));
			const box = new THREE.BoxGeometry(0.4, 0.4, 0.4);
			const side = Math.ceil(Math.sqrt(BOXES));
			for (let i = 0; i < BOXES; i++) {
				const m = new THREE.Mesh(box, mats[i % MATS]);
				m.position.set((i % side) - side / 2, 0.2 + (i % 7) * 0.5, Math.floor(i / side) - side / 2);
				m.name = 'PerfBox';
				g.add(m);
			}
			const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshStandardMaterial({ color: 0x88aacc }), INST);
			const mx = new THREE.Matrix4();
			for (let i = 0; i < INST; i++) inst.setMatrixAt(i, mx.makeTranslation(Math.sin(i) * side * 0.5, 4 + (i % 13) * 0.3, Math.cos(i * 1.3) * side * 0.5));
			inst.name = 'PerfInstanced';
			g.add(inst);
			for (let i = 0; i < SPHERES; i++) {
				const m = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setHSL(i / SPHERES, 0.7, 0.5), clearcoat: (i % 3) / 2 }));
				m.position.set(Math.cos(i) * 8, 1 + (i % 5), Math.sin(i) * 8);
				m.name = 'PerfSphere';
				g.add(m);
			}
			g.updateMatrixWorld(true);
		},
		{ BOXES, MATS, INST, SPHERES }
	);
}

/** before row 1: draw until the linked program count holds for 30 frames (three links programs in parallel and
 * SKIPS a draw whose program is not ready, so a cold frame counts about half the calls), at most 90 s */
async function warm(page) {
	return page.evaluate(async () => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let r;
		s.globalRenderer.subscribe((x) => (r = x))();
		const G = s.overloadGuard;
		const end = performance.now() + 90000;
		let last = -1;
		let still = 0;
		while (still < 30 && performance.now() < end) {
			/** @type {any} */ let p = null;
			G?.renderPaused?.subscribe((/** @type {any} */ v) => (p = v))();
			if (p) G.resumeRendering();
			await new Promise((res) => (r.xr?.isPresenting ? r.xr.getSession().requestAnimationFrame(res) : requestAnimationFrame(res)));
			const n = r.info.programs?.length ?? 0;
			still = n === last ? still + 1 : 0;
			last = n;
		}
	});
}

/** one row: `setup` runs once, `tick` every frame (in page), then SECONDS of frames are measured */
async function row(page, label, setup, tick) {
	return page.evaluate(
		async ({ label, setup, tick, SECONDS }) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let r;
			s.globalRenderer.subscribe((x) => (r = x))();
			const run = setup ? eval(setup) : null;
			if (run) run(s);
			const step = tick ? eval(tick) : null;
			// the overload guard pauses drawing after 10 frames over 250 ms on a heavy scene (a software GPU here): a
			// paused frame draws nothing, so every frame of a row resumes it and the row counts how often it tripped
			const G = s.overloadGuard;
			let paused = 0;
			const keepDrawing = () => {
				/** @type {any} */ let p = null;
				G?.renderPaused?.subscribe((/** @type {any} */ v) => (p = v))();
				if (p) {
					paused++;
					G.resumeRendering();
				}
			};
			const rawFrame = () => new Promise((res) => (r.xr?.isPresenting ? r.xr.getSession().requestAnimationFrame(() => res(performance.now())) : requestAnimationFrame(() => res(performance.now()))));
			const frame = () => (keepDrawing(), rawFrame());
			// settle: the first frames of a row link programs (a count change recompiles, once)
			for (let i = 0; i < 40; i++) {
				if (step) step(s, i);
				await frame();
			}
			// one WHOLE frame's draw calls (info resets per render call otherwise: shadow, post and XR eyes are several)
			r.info.autoReset = false;
			r.info.reset();
			if (step) step(s, 40);
			await frame();
			const calls = r.info.render.calls;
			const tris = r.info.render.triangles;
			r.info.autoReset = true;
			const programs0 = r.info.programs?.length ?? 0;
			/** @type {Map<any, any>} */
			const progOf = new Map();
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const watch = [];
			g.traverse((n) => n.material && !Array.isArray(n.material) && !n.userData?.sectionCut && watch.push(n.material)); // the markers' own first compile is not a recompile
			for (const m of watch) progOf.set(m, r.properties.get(m)?.currentProgram ?? null);
			const times = [];
			let last = await frame();
			const end = last + SECONDS * 1000;
			let i = 41;
			while (last < end) {
				if (step) step(s, i++);
				const t = await frame();
				times.push(t - last);
				last = t;
			}
			let changes = 0;
			for (const m of watch) if ((r.properties.get(m)?.currentProgram ?? null) !== progOf.get(m)) changes++;
			times.sort((a, b) => a - b);
			const q = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(p * times.length))] * 10) / 10;
			return {
				label,
				calls,
				tris,
				programs: r.info.programs?.length ?? 0,
				programsAtStart: programs0,
				programChanges: changes,
				frames: times.length,
				p50: q(0.5),
				p95: q(0.95),
				planes: s.sectionCuts.sectionCutStats().planes.length,
				clipped: s.sectionCuts.sectionCutStats().materials,
				paused
			};
		},
		{ label, setup: setup ? setup.toString() : null, tick: tick ? tick.toString() : null, SECONDS }
	);
}

const ROWS = [
	['no cut', null, null],
	['no cut (again: row 1 links programs)', null, null],
	[
		'plain box added and selected, no cut',
		(s) => {
			s.commandsHandler.sceneCommand('/create Box');
		},
		null
	],
	[
		'1 cut, still',
		(s) => {
			s.commandsHandler.sceneCommand('/create SectionCut');
		},
		null
	],
	[
		'1 cut moving every frame',
		null,
		(s, i) => {
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const cuts = [];
			g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
			cuts[0].position.z = Math.sin(i / 20) * 5;
			cuts[0].rotation.y = i / 50;
		}
	],
	[
		'3 cuts moving',
		(s) => {
			s.commandsHandler.sceneCommand('/create SectionCut');
			s.commandsHandler.sceneCommand('/create SectionCut');
		},
		(s, i) => {
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const cuts = [];
			g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
			cuts.forEach((c, k) => {
				c.position.set(k * 3 - 3, 1, Math.sin(i / 20 + k) * 5);
				c.rotation.y = i / 50 + k;
			});
		}
	],
	[
		'1 cut moving (again, after the others)',
		(s) => {
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const cuts = [];
			g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
			cuts.slice(1).forEach((c) => s.sectionCuts.setSectionCutFor(c.uuid, { on: false }));
		},
		(s, i) => {
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const cuts = [];
			g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
			cuts[0].position.z = Math.sin(i / 20) * 5;
		}
	],
	[
		'cuts off again',
		(s) => {
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const cuts = [];
			g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
			for (const c of cuts) s.sectionCuts.setSectionCutFor(c.uuid, { on: false });
		},
		null
	]
];

ROWS.push([
	'no cut (markers deleted: drift check against row 1)',
	(s) => {
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const cuts = [];
		g.traverse((n) => n.userData?.sectionCut && cuts.push(n));
		for (const c of cuts) c.parent.remove(c);
		s.pokeScene?.();
	},
	null
]);

function table(title, rows) {
	const out = ['### ' + title, '', '| row | draw calls | triangles | programs | program changes in the row | frames | p50 ms | p95 ms | planes | clipped materials | guard resumes |', '|---|---|---|---|---|---|---|---|---|---|---|'];
	for (const r of rows) out.push(`| ${r.label} | ${r.calls} | ${r.tris} | ${r.programsAtStart} -> ${r.programs} | ${r.programChanges} | ${r.frames} | ${r.p50} | ${r.p95} | ${r.planes} | ${r.clipped} | ${r.paused} |`);
	return out.join('\n');
}

h.run(async () => {
	const browser = await h.launch();
	const md = [`## Section cut cost: ${BOXES} boxes over ${MATS} materials, ${INST} instanced spheres, ${SPHERES} spheres with their own material; ${SECONDS} s per row`, ''];
	const P = await h.setupPage(browser, 'perf', { context: { viewport: { width: 1280, height: 720 } } });
	await build(P.page);
	const desk = [];
	await warm(P.page);
	for (const [label, setup, tick] of ROWS) desk.push(await row(P.page, label, setup, tick));
	md.push(table('Desktop', desk), '');
	console.log(table('Desktop', desk));
	for (const r of desk.slice(4, 7)) h.check(r.programChanges === 0 && r.programs === r.programsAtStart, `desktop "${r.label}": no program change while the cut moves`);
	h.check(desk[3].calls - desk[2].calls <= 3, `desktop: a cut adds no draw call beyond its marker (${desk[2].calls} -> ${desk[3].calls})`);
	await P.page.context().close();

	if (process.env.XR !== '0') {
		const Q = await h.setupPage(browser, 'perf-xr', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
		await build(Q.page);
		const st = await iwer.enter(Q.page);
		h.check(!!st?.presenting || !!st, 'premise: an IWER Quest 3 session is on (' + JSON.stringify(st).slice(0, 120) + ')');
		const xr = [];
		await warm(Q.page);
		for (const [label, setup, tick] of ROWS) xr.push(await row(Q.page, label, setup, tick));
		md.push(table('IWER Quest 3 (headless: the numbers compare rows, they are not a Quest frame rate)', xr), '');
		console.log(table('IWER Quest 3', xr));
		for (const r of xr.slice(4, 7)) h.check(r.programChanges === 0 && r.programs === r.programsAtStart, `XR "${r.label}": no program change while the cut moves`);
		await iwer.exit(Q.page).catch(() => {});
	}
	if (process.argv[2]) fs.writeFileSync(process.argv[2], md.join('\n') + '\n');
	await h.finish(browser);
});
