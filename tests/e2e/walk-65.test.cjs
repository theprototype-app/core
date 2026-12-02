// 65 WALK ON LEGS — the battery suite. A bug whose legs touch the ground and crawl (the owner's ask, 29 Nov), made
// the way a person makes it and checked on every computer:
//   1. ui: Inspector > Constraints > Add > Walk on legs on a six-legged body (pivot-group legs, no constraints):
//      the walk is FIRST in its stack, a two-bone IK per foot; the rows show the legs; driven round a loop it steps
//      (tripods), every foot's IK reaches its planted point; on a plain box the same Add says no legs were found;
//   2. two tabs (B joins A): the bug and its walk arrive by the ordinary messages; both tabs drive the body from the
//      session clock (the Follow Path model), and B's bug walks on its OWN feet; the same gait (same step rhythm);
//      "Same feet for everyone" (mode clock, set on A, replicated): at rest the planted feet agree to the millimetre;
//      a Walk on Legs flow node set to off on A: the legs rest on BOTH tabs (the graph replicates, the override is
//      each tab's);
//   3. save and reload: the autosave round trip (GLTF) keeps the walk; driven again it walks;
//   4. Play here: it walks in Play;
//   5. a running simulation: the ground probe is rapier's (an invisible static slab only physics has carries the
//      feet), and the walker's own collider is never ground;
//   6. export (WALK_EXPORT=1, against a BUILT tree: scripts/serve-build.cjs): the exported game (an Orbit node moves
//      the bug) boots the slim play entry and the legs step there too; no new export file.
// Drawing is paused on a page while nothing it draws is asserted (the connect, a page boot), never while it walks:
// the walk runs in the frame's constraint pass.
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('./helpers.cjs');
const { buildBug } = require('./gaitFixtures.cjs');
const { gaitLab } = require('./gaitLab.cjs');

const EXPORT = process.env.WALK_EXPORT === '1';

/** the lab + the bug builder, into a page */
async function install(page) {
	await page.evaluate(`window.__buildBug = ${buildBug.toString()}; (${gaitLab.toString()})()`);
}
const debugOf = (page) => page.evaluate(() => window.__tp.test.v1.constraints.gaitDebug());
const pause = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: walk-65 waits'));
const resume = (peer) => peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.resumeRendering());
void pause, resume;

/** a bug with NO constraints (the person's own build), added through the app's object path and sent to peers */
const addBug = (page, opts) =>
	page.evaluate((o) => {
		const t = window.__tp.test.v1;
		const b = window.__buildBug(t.THREE, { ...o, noWalk: true });
		b.traverse((n) => delete n.userData.constraints);
		let g;
		t.objectsGroup.subscribe((x) => (g = x))();
		g.add(b);
		b.updateMatrixWorld(true);
		let peer;
		t.peers.subscribe((x) => (peer = x))();
		peer?.send?.({ type: 'object', element: b.toJSON() });
		t.markConstraintsDirty?.();
		return b.uuid;
	}, opts);
/** drive a named body round a loop from the session clock (every tab computes the same pose) */
/** `until` = a session second the body stops at (both tabs stop it at the same place) */
const driveLoop = (page, name, on = true, until = Infinity) =>
	page.evaluate(
		({ name, on, until }) => {
			const L = window.__gaitLab;
			L.drivers = L.drivers.filter((d) => d.root.name !== name);
			if (!on) return;
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const b = g.getObjectByName(name);
			const path = L.loop([[0, -1.4], [1.4, 0], [0, 1.4], [-1.4, 0]], 0.35);
			L.drive(b, (s) => path(Math.min(s, until ?? Infinity)));
			L.start();
		},
		{ name, on, until: Number.isFinite(until) ? until : null }
	);
const sessionSec = (page) => page.evaluate(() => window.__tp.test.v1.sessionClock.sessionNow() / 1000);
/** the walk entry and the IK kinds on a body @param {any} page @param {string} name */
const stackOf = (page, name) =>
	page.evaluate((n) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const b = g?.getObjectByName(n);
		return (b?.userData?.constraints ?? []).map((c) => ({ id: c.id, kind: c.kind, legs: c.legs?.length, mode: c.mode, bone: c.bone }));
	}, name);
/** every IK result of the last frame for one body */
const ikOf = (page, uuid) =>
	page.evaluate((u) => [...window.__tp.test.v1.constraints.lastResults.entries()].filter(([k]) => k.startsWith(u + '|')).map(([, v]) => v), uuid);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	await install(A.page);
	await A.page.evaluate(() => window.__gaitLab.box(16, 0.2, 16, [0, -0.1, 0], 0x8a8f7a));

	// --- 1. Make it walk in the Inspector --------------------------------------------------------------------------
	const bugId = await addBug(A.page, { legs: 6, name: 'Crawler' });
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), bugId);
	const add = A.page.locator('#constraints-add');
	await add.waitFor({ state: 'visible', timeout: 30000 });
	await add.click();
	await A.page.locator('[role="option"]', { hasText: 'Walk on legs' }).first().click();
	await h.eventually(() => stackOf(A.page, 'Crawler'), (s) => s.length === 7, 'the Inspector wrote the walk and six legs', 10000);
	const stack = await stackOf(A.page, 'Crawler');
	h.check(stack[0].kind === 'walk' && stack[0].legs === 6, `the walk is first in the stack, with six legs (${JSON.stringify(stack[0])})`);
	h.check(stack.slice(1).every((c) => c.kind === 'ik2'), `each foot got a two-bone IK (${stack.slice(1).map((c) => c.kind).join(' ')})`);
	await A.page.locator('[data-walk-legs]').first().waitFor({ state: 'visible', timeout: 10000 });
	const legsLine = await A.page.locator('[data-walk-legs]').first().innerText();
	h.check(/^6 legs: /.test(legsLine), `the Walk rows name the legs ("${legsLine.slice(0, 60)}")`);
	h.check((await A.page.locator('#walk-mode-' + stack[0].id).count()) === 1, 'the stepping mode row is there');
	await driveLoop(A.page, 'Crawler');
	await A.page.waitForTimeout(5000);
	let d = (await debugOf(A.page)).find((x) => x.name === 'Crawler');
	h.check(d && d.missing.length === 0 && d.feet.every((f) => f.ik && f.kind === 'ik2'), `six feet, each found with its IK (${JSON.stringify(d?.missing)})`);
	h.check(d?.steps > 10, `it steps as it walks (${d?.steps} steps in 5 s)`);
	h.check(d?.feet.every((f) => f.swinging || Math.abs(f.planted[1]) < 0.02), `planted feet are on the floor (y ${d?.feet.map((f) => f.planted[1].toFixed(3)).join(' ')})`);
	const ik = await ikOf(A.page, bugId);
	h.check(ik.length === 7 && ik.filter((r) => r.miss !== undefined).every((r) => r.ok && r.miss < 0.02), `every foot's IK reaches its point (miss ${ik.map((r) => (r.miss ?? -1).toFixed(3)).join(' ')})`);
	const status = await A.page.locator(`[data-constraint="${stack[0].id}"] [data-constraint-status]`).innerText().catch(() => '');
	h.check(status === 'Walking', `the walk's status line says Walking ("${status}")`);
	// a plain box: the same Add says no legs
	const boxId = await A.page.evaluate(() => {
		const t = window.__tp.test.v1;
		const m = window.__gaitLab.box(0.6, 0.6, 0.6, [3, 0.3, 3], 0x996633);
		m.name = 'Crate';
		return m.uuid;
	});
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), boxId);
	await A.page.waitForTimeout(400);
	await add.click();
	await A.page.locator('[role="option"]', { hasText: 'Walk on legs' }).first().click();
	const toasts = () => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.toastStore.subscribe((l) => r(l.map((t) => (typeof t === 'string' ? t : t.text))))()));
	await h.eventually(toasts, (l) => l.some((m) => /no legs found/i.test(m)), 'a box: the Add says no legs were found', 5000);
	h.check((await stackOf(A.page, 'Crate')).length === 0, 'and writes nothing on it');
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject?.());

	// --- 2. two tabs -----------------------------------------------------------------------------------------------
	// B boots with A's drawing paused (setupPageQuiet); the connect itself runs with both drawing (A approves)
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	await install(B.page);
	await h.eventually(() => stackOf(B.page, 'Crawler'), (s) => s.length === 7 && s[0].kind === 'walk', 'B has the bug, its walk and its six legs', 30000);
	await driveLoop(B.page, 'Crawler');
	await A.page.evaluate(() => window.__tp.test.v1.constraints.resetGaitStats());
	const s0 = [(await debugOf(A.page)).find((x) => x.name === 'Crawler')?.steps ?? 0, (await debugOf(B.page)).find((x) => x.name === 'Crawler')?.steps ?? 0];
	await A.page.waitForTimeout(6000);
	const s1 = [(await debugOf(A.page)).find((x) => x.name === 'Crawler')?.steps ?? 0, (await debugOf(B.page)).find((x) => x.name === 'Crawler')?.steps ?? 0];
	const stepsA = s1[0] - s0[0], stepsB = s1[1] - s0[1];
	h.check(stepsB > 10, `B's bug walks on its own feet (${stepsB} steps in 6 s)`);
	h.check(Math.abs(stepsA - stepsB) <= Math.max(4, 0.25 * stepsA), `the same gait on both tabs (A ${stepsA}, B ${stepsB} steps)`);
	// Same feet for everyone: set on A (the Inspector's write path), replicated; stop and settle
	await A.page.evaluate(
		({ u, id }) => window.__tp.test.v1.constraintEdit.updateConstraint(u, id, { mode: 'clock' }),
		{ u: bugId, id: stack[0].id }
	);
	await h.eventually(() => stackOf(B.page, 'Crawler'), (s) => s[0]?.mode === 'clock', 'B has mode clock', 10000);
	await A.page.waitForTimeout(3000);
	const stopAt = (await sessionSec(A.page)) + 1.5;
	await Promise.all([A, B].map((p) => driveLoop(p.page, 'Crawler', true, stopAt)));
	await A.page.waitForTimeout(4500);
	const [ra, rb] = await Promise.all([debugOf(A.page), debugOf(B.page)]);
	const fa = ra.find((x) => x.name === 'Crawler'), fb = rb.find((x) => x.name === 'Crawler');
	const gap = fa && fb ? Math.max(...fa.feet.map((f, i) => Math.hypot(f.planted[0] - fb.feet[i].planted[0], f.planted[1] - fb.feet[i].planted[1], f.planted[2] - fb.feet[i].planted[2]))) : NaN;
	h.check(gap <= 0.001, `same feet for everyone: at rest the feet agree to the millimetre (worst ${(gap * 1000).toFixed(2)} mm)`);
	// a Walk on Legs node set to off in the bug's own graph: both tabs rest the legs
	const made = await A.page.evaluate((u) => window.__tp.test.v1.aiTools.executeAiTool('create_flow_nodes', { graph: u, nodes: [{ ref: 'walkoff', type: 'walkonlegs', data: { on: false } }] }), bugId);
	const offId = made?.created?.[0]?.id ?? made?.created?.[0];
	h.check(!!offId && !made.error, `a Walk on Legs node in the bug's graph (${JSON.stringify(made).slice(0, 120)})`);
	await Promise.all([A, B].map((p) => driveLoop(p.page, 'Crawler')));
	await A.page.waitForTimeout(3000);
	const off = await Promise.all([A, B].map(async (p) => {
		const before = (await debugOf(p.page)).find((x) => x.name === 'Crawler')?.steps ?? 0;
		await p.page.waitForTimeout(1500);
		const after = (await debugOf(p.page)).find((x) => x.name === 'Crawler')?.steps ?? 0;
		const res = await p.page.evaluate(() => [...window.__tp.test.v1.constraints.lastResults.values()].map((r) => r.reason ?? 'ok'));
		return { steps: after - before, res };
	}));
	h.check(off.every((o) => o.steps === 0), `Walk on Legs off: no steps on either tab (A ${off[0].steps}, B ${off[1].steps})`);
	h.check(off.every((o) => o.res.includes('off')), `and the walk entry reads off on both (${off.map((o) => o.res.join(',')).join(' | ')})`);
	await A.page.evaluate(({ u, id }) => window.__tp.test.v1.aiTools.executeAiTool('update_flow_nodes', { graph: u, remove: [id] }), { u: bugId, id: offId });
	await Promise.all([A, B].map((p) => driveLoop(p.page, 'Crawler', false)));
	const errorsB = h.pageErrors(B).filter((m) => !/favicon|peerjs|net::/i.test(m));
	h.check(errorsB.length === 0, `no page error on B (${errorsB.slice(0, 2).join(' | ')})`);
	await B.ctx.close();

	// --- 3. save and reload ----------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await install(A.page);
	await h.eventually(() => stackOf(A.page, 'Crawler'), (s) => s.length === 7 && s[0].kind === 'walk' && s[0].legs === 6, 'after a reload the bug has its walk and its legs', 30000);
	await driveLoop(A.page, 'Crawler');
	await A.page.waitForTimeout(4000);
	d = (await debugOf(A.page)).find((x) => x.name === 'Crawler');
	h.check(d?.steps > 6 && d.missing.length === 0, `after the reload it walks (${d?.steps} steps, missing ${JSON.stringify(d?.missing)})`);

	// --- 4. Play here ----------------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
	await h.eventually(() => A.page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; }), (v) => v === true, 'in Play', 15000);
	const p0 = (await debugOf(A.page)).find((x) => x.name === 'Crawler')?.steps ?? 0;
	await A.page.waitForTimeout(3000);
	const p1 = (await debugOf(A.page)).find((x) => x.name === 'Crawler')?.steps ?? 0;
	h.check(p1 - p0 > 4, `in Play it walks (${p1 - p0} steps in 3 s)`);
	await h.leavePlay(A);
	await driveLoop(A.page, 'Crawler', false);

	// --- 5. a running simulation: the ground is rapier's, and the walker's own collider is not ground ---------------
	// an INVISIBLE static slab 6 cm above the floor (only the physics world has it: the mesh probe skips invisible
	// meshes) and the bug itself a static body (its collider encloses its legs, the thing a foot must not stand on)
	const [slabId, crateId] = await A.page.evaluate((u) => {
		const t = window.__tp.test.v1;
		const m = window.__gaitLab.box(8, 0.12, 8, [0, 0, 0], 0x445566);
		m.name = 'Physics slab';
		m.visible = false;
		m.userData.physics = { mode: 'static' };
		// a run needs a body that moves (an all-static scene is "nothing to simulate"): a crate off to the side
		const crate = window.__gaitLab.box(0.3, 0.3, 0.3, [3.5, 1, 3.5], 0x996633);
		crate.name = 'Falling crate';
		crate.userData.physics = { mode: 'dynamic', mass: 1 };
		let g;
		t.objectsGroup.subscribe((x) => (g = x))();
		g.getObjectByProperty('uuid', u).userData.physics = { mode: 'static' };
		t.constraints.markConstraintsDirty();
		return [m.uuid, crate.uuid];
	}, bugId);
	await A.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
	await A.page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await h.eventually(() => A.page.evaluate(() => { let v; window.__tp.test.v1.physics.simulating.subscribe((x) => (v = x))(); return v; }), (v) => v === true, 'the simulation runs', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.constraints.resetGaitStats());
	await driveLoop(A.page, 'Crawler');
	await A.page.waitForTimeout(4000);
	const sim = await A.page.evaluate(() => {
		const c = window.__tp.test.v1.constraints;
		const d = c.gaitDebug().find((x) => x.name === 'Crawler');
		return { rapier: c.groundStats.rapier, rays: c.groundStats.rays, feet: d?.feet.filter((f) => !f.swinging).map((f) => [f.planted[1], f.on]), steps: d?.steps };
	});
	const own = await A.page.evaluate(() => window.__tp.test.v1.physics.physicsWorldDebug().fixed.find((f) => f.name === 'Crawler'));
	h.check(own && own.colliders > 0, `the bug is a body in the physics world, its colliders round its legs (${JSON.stringify(own)})`);
	h.check(sim.rapier > 20, `while a simulation runs the probe asks rapier (${sim.rapier} of ${sim.rays} probes)`);
	h.check(sim.feet.length > 0 && sim.feet.every(([y, on]) => Math.abs(y - 0.06) < 0.01 && on === 'Physics slab'), `planted feet stand on the physics slab, not on the bug's own collider (${JSON.stringify(sim.feet)})`);
	await A.page.evaluate(() => window.__tp.test.v1.physics.stopSimulation());
	await driveLoop(A.page, 'Crawler', false);
	await A.page.evaluate(({ s, c, u }) => {
		const t = window.__tp.test.v1;
		let g;
		t.objectsGroup.subscribe((x) => (g = x))();
		g.getObjectByProperty('uuid', s)?.removeFromParent();
		g.getObjectByProperty('uuid', c)?.removeFromParent();
		delete g.getObjectByProperty('uuid', u).userData.physics;
		t.constraints.markConstraintsDirty();
	}, { s: slabId, c: crateId, u: bugId });

	// --- 6. the exported game (a built tree) -----------------------------------------------------------------------
	if (EXPORT) {
		const X = require('./export-helpers.cjs');
		// a mover that rides the scene: an Orbit node in the bug's own graph
		await A.page.evaluate((u) => window.__tp.test.v1.aiTools.executeAiTool('create_flow_nodes', { graph: u, nodes: [{ ref: 'orbit', type: 'orbit', data: { radius: 1.2, speed: 0.3 } }] }), bugId);
		await A.page.waitForTimeout(1500);
		const zip = await X.buildZip(A.page, { preset: 'itch', title: 'Walk' });
		const work = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'tp-walk-export-'));
		X.unzipTo(new Uint8Array(zip.bytes), path.join(work, 'game'));
		const files = [];
		const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : files.push(e.name)));
		walk(path.join(work, 'game'));
		fs.writeFileSync(path.join(work, 'host.html'), X.hostHtml('/html/index.html'));
		const server = await X.serve({ '/html/': path.join(work, 'game'), '/': work });
		const origin = 'http://127.0.0.1:' + server.address().port;
		const G = await X.openFramed(browser, origin + '/host.html', { allowOrigins: [origin] });
		await h.eventually(() => X.phaseOf(G.frame), (s) => s.phase === 'ready' || s.phase === 'playing' || s.phase === 'running', 'the exported game boots', 90000).catch(() => null);
		const legs = async () =>
			G.frame.evaluate(() => {
				const t = window.__tp.test.v1;
				let g;
				t.objectsGroup?.subscribe?.((x) => (g = x))();
				const b = g?.getObjectByName('Crawler');
				const q = [];
				b?.traverse((n) => !n.isMesh && /Femur|Tibia/.test(n.name) && q.push(n.quaternion.toArray())); // the joints, not their segment boxes
				return { has: !!b, q, pos: b?.position.toArray() };
			});
		const l0 = await legs();
		await G.p.waitForTimeout(3000);
		const l1 = await legs();
		const turned = l0.q.reduce((n, q, i) => n + (Math.abs(q[0] - (l1.q[i]?.[0] ?? q[0])) + Math.abs(q[3] - (l1.q[i]?.[3] ?? q[3])) > 1e-3 ? 1 : 0), 0);
		const moved = l0.pos && l1.pos ? Math.hypot(l0.pos[0] - l1.pos[0], l0.pos[2] - l1.pos[2]) : 0;
		h.check(l1.has && moved > 0.1, `the exported game moves the bug (${moved.toFixed(2)} m in 3 s)`);
		h.check(turned >= 6, `and its legs step there (${turned} of ${l0.q.length} leg joints turned)`);
		// the export suites' rule: nothing refused, no failed load, no thrown error (a headless frame's Pointer Lock
		// refusal is console noise there too, logged and not failed)
		const bad = G.errors.filter((e) => /fetch|net::|ERR_|load|404|pageerror/i.test(e));
		if (G.errors.length) console.log(`  export console errors: ${G.errors.slice(0, 4).join(' | ')}`);
		h.check(bad.length === 0 && G.refused.length === 0, `no failed load, no thrown error, nothing refused in the exported game (${[...bad, ...G.refused].slice(0, 2).join(' | ')})`);
		console.log(`  export: ${files.length} files in the zip`);
		await G.ctx.close();
		server.close();
	}
	const errorsA = h.pageErrors(A).filter((m) => !/favicon|peerjs|net::/i.test(m));
	h.check(errorsA.length === 0, `no page error on A (${errorsA.slice(0, 2).join(' | ')})`);
	await h.finish(browser);
});
