// 65-servo — joints that move to an angle, pistons that stop, two peers. A hydraulic arm of plain pivot groups
// (Shoulder carries the Rod mount; the Barrel mount sits under it) with a SERVO on the shoulder, a STROKE stop and the
// piston's look_at pair:
//   1. at rest both peers agree; the record is the only thing that travelled;
//   2. a goal edit (the Inspector's path) is ONE undo step; mid-move both peers stand at the same angle for the same
//      session time, and arrive at the same angle; undo snaps it back on both;
//   3. sent past the stroke, the shoulder stops: the piston never over-extends in the sweep (sampled every frame) and
//      the barrel and rod stay on one line, on both peers;
//   4. flow: Set Joint Target (a trigger with a shared stamp) moves it on both peers from the same start; Joint
//      Reached Target pulses on both with the same stamp;
//   5. save carries the record, a GLTF export the rest pose (the turned pose only with Bake constraints), B reloads
//      and stands where A stands, and the servo still moves in Play;
//   old (SERVO_OLD_URL / OLD_APP_URL = the previous release, the compat tier): that peer keeps both kinds, stands
//      where this build stands, and takes a later goal edit with no page error.
// SERVO_PART = main | old (comma list; default main, plus old when OLD_APP_URL / SERVO_OLD_URL is set).
const h = require('./helpers.cjs');

const OLD_URL = process.env.SERVO_OLD_URL || process.env.OLD_APP_URL || ''; // OLD_APP_URL: the compat pass's previous release
// default: main, plus old when the compat pass serves the previous release (sweep-2: with 'main' only, the compat tier
// set OLD_APP_URL and never ran the old part)
const PARTS = (process.env.SERVO_PART || (OLD_URL ? 'main,old' : 'main')).split(',').map((s) => s.trim());

/** in-page helpers (installed after every reload) */
async function install(page) {
	await page.evaluate(() => {
		const t = /** @type {any} */ (window).__tp?.test?.v1 ?? /** @type {any} */ (window).__stores;
		const get = (s) => new Promise((r) => s.subscribe(r)());
		const byName = async (name) => (await get(t.objectsGroup)).getObjectByName(name);
		const world = (o) => {
			o.updateWorldMatrix(true, false);
			const e = o.matrixWorld.elements;
			return [e[12], e[13], e[14]];
		};
		/** @type {any} */ (window).__sv = {
			t,
			get,
			byName,
			now: () => (t.sessionClock?.sessionNow ? t.sessionClock.sessionNow() : Date.now()),
			async pose() {
				const s = await byName('Shoulder Group');
				const b = await byName('Barrel Group');
				const r = await byName('Rod Group');
				if (!s || !b || !r) return null;
				const THREE = t.THREE;
				const ez = s.rotation.z * (180 / Math.PI);
				const pb = world(b), pr = world(r);
				const len = Math.hypot(pb[0] - pr[0], pb[1] - pr[1], pb[2] - pr[2]);
				let align = null;
				if (THREE) {
					const q = new THREE.Quaternion();
					b.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3());
					const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
					const line = new THREE.Vector3(pr[0] - pb[0], pr[1] - pb[1], pr[2] - pb[2]).normalize();
					align = up.angleTo(line) * (180 / Math.PI);
				}
				return { ez, len, align, n: (s.userData.constraints ?? []).length, now: /** @type {any} */ (window).__sv.now() };
			},
			status: (uuid, id, at) => t.constraints?.servoStatus?.(uuid, id, at) ?? null
		};
	});
}

/** freshReload with a slow-boot grace (constraints.test's) */
async function reload(peer) {
	try {
		await h.freshReload(peer);
	} catch (e) {
		if (!/Timeout/.test(String(e?.message ?? e))) throw e;
		console.log('  (slow boot: waiting up to 150 s more for the debug hook)');
		await peer.page.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.moduleSDK, null, { timeout: 150000 });
	}
}

const pose = (peer) => peer.page.evaluate(() => window.__sv.pose());
const frames = (page, n = 3) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r(undefined) : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);

/** A builds the arm through replicated commands; returns the uuids */
async function buildArm(A) {
	return A.page.evaluate(async () => {
		const { t, get, byName } = window.__sv;
		const cmd = t.commandsHandler.sceneCommand;
		const peer = await get(t.peers);
		const place = async (name, pos) => {
			cmd('/group ' + name);
			const o = await byName(name + ' Group');
			o.position.set(pos[0], pos[1], pos[2]);
			o.updateMatrixWorld(true);
			peer.send({ type: 'move', uuid: o.uuid, pos, rot: [0, 0, 0], scale: [1, 1, 1] });
			return o.uuid;
		};
		const shoulder = await place('Shoulder', [0, 1, 0]);
		const barrel = await place('Barrel', [1, 0, 0]);
		const rod = await place('Rod', [1, 1, 0]);
		t.objectActions.moveObjectToGroup(rod, shoulder);
		t.objectActions.applySelectionSet?.([]);
		return { shoulder, barrel, rod };
	});
}

/** the arm's four constraints, written on A through the one write path (each its own undo entry) */
async function rigArm(A, ids, servo = {}) {
	await A.page.evaluate(
		({ ids, servo }) => {
			const e = window.__sv.t.constraintEdit;
			e.setConstraintsFor(ids.shoulder, [
				{ id: 'sv', kind: 'servo', axis: 'z', value: 0, speed: 20, ease: 'linear', ...servo },
				{ id: 'st', kind: 'stroke', target: { uuid: ids.barrel }, end: { uuid: ids.rod }, min: 0.8, max: 1.3 }
			]);
			e.setConstraintsFor(ids.barrel, [{ id: 'lb', kind: 'lookat', target: { uuid: ids.rod }, aim: '+y' }]);
			e.setConstraintsFor(ids.rod, [{ id: 'lr', kind: 'lookat', target: { uuid: ids.barrel }, aim: '-y' }]);
		},
		{ ids, servo }
	);
}

async function main(browser) {
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	for (const peer of [A, B]) {
		await reload(peer); // collapse the dev-server dual module instance before connecting
		await h.answerRestore(peer).catch(() => {});
		await install(peer.page);
	}
	await h.connect(B, A);
	const ids = await buildArm(A);
	await h.eventually(() => pose(B), (p) => p && Math.abs(p.len - 1) < 1e-3, 'premise: B holds the arm (piston 1 m at rest)', 20000);
	await rigArm(A, ids);

	// ---- 1. at rest -------------------------------------------------------------------------------------------
	for (const [label, peer] of [['A', A], ['B', B]])
		await h.eventually(() => pose(peer), (p) => p && p.n === 2 && Math.abs(p.ez) < 1e-6 && Math.abs(p.len - 1) < 1e-4 && p.align !== null && p.align < 0.05, `${label}: at rest (servo 0 deg, piston 1 m, the pair on one line)`, 20000);

	// ---- 2. a goal edit: one undo step, the same move on both peers ---------------------------------------
	const undoBefore = await A.page.evaluate(async () => (await window.__sv.get(window.__sv.t.history.undoStack)).length);
	await A.page.evaluate((u) => window.__sv.t.constraintEdit.updateConstraint(u, 'sv', { value: 15, speed: 10 }), ids.shoulder);
	const undoAfter = await A.page.evaluate(async () => (await window.__sv.get(window.__sv.t.history.undoStack)).length);
	h.check(undoAfter === undoBefore + 1, `one goal edit = one undo step (${undoBefore} -> ${undoAfter})`);
	const rec = await A.page.evaluate(async (u) => (await window.__sv.byName('Shoulder Group')).userData.constraints[0], ids.shoulder);
	h.check(rec.value === 15 && rec.from === 0 && rec.at > 0, `the record carries the whole move (value ${rec.value}, from ${rec.from}, at ${rec.at})`);
	await h.eventually(() => B.page.evaluate(async () => (await window.__sv.byName('Shoulder Group')).userData.constraints[0]), (c) => c && c.value === 15 && c.at === rec.at, 'B received the record with the same stamp', 10000);
	const mid = rec.at + 750;
	const sA = await A.page.evaluate(({ u, mid }) => window.__sv.status(u, 'sv', mid), { u: ids.shoulder, mid });
	const sB = await B.page.evaluate(({ u, mid }) => window.__sv.status(u, 'sv', mid), { u: ids.shoulder, mid });
	h.check(sA && sB && Math.abs(sA.value - 7.5) < 1e-6 && Math.abs(sA.value - sB.value) < 1e-9, `mid-move both peers stand at the same angle for the same session time (A ${sA?.value}, B ${sB?.value})`);
	// live poses mid-move: each tab's drawn angle is the move's value at that tab's session time.
	// 107b-int-3 (claude:9, 1 Dec): every sample is logged (session t, clock u, drawn, expected, the tab's frame dt);
	// two verdicts: (i) MID-move (0 < u < 1) within two of the tab's frames, judged only at >= 10 fps (below that the row
	// says NO VERDICT: a pose is read up to a frame late and a few frames cover the whole move); (ii) at ANY fps a sample
	// past the end (u = 1) more than two of its own frames after the end draws the END angle, and one before the start
	// draws the start: a tab still at 0 deg two frames after its clock says the move ended is a servo that did not land
	const endAt = rec.at + 1500;
	for (const peer of [A, B])
		await peer.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			if (w.__svf) return;
			w.__svf = { dt: 0, prev: 0 };
			const f = (/** @type {number} */ t) => {
				if (w.__svf.prev) w.__svf.dt = t - w.__svf.prev;
				w.__svf.prev = t;
				requestAnimationFrame(f);
			};
			requestAnimationFrame(f);
		});
	const sample = (peer) => peer.page.evaluate(async () => ({ ...(await window.__sv.pose()), dt: /** @type {any} */ (window).__svf.dt }));
	let worstLive = 0;
	let liveSamples = 0;
	let slowest = 0;
	const landing = [];
	for (let i = 0; i < 24; i++) {
		const [pa, pb] = await Promise.all([sample(A), sample(B)]);
		for (const [tab, p] of [['A', pa], ['B', pb]]) {
			const u = Math.max(0, Math.min(1, (p.now - rec.at) / 1500));
			const expected = 15 * u;
			// no frame measured yet (the rAF probe was installed one frame ago): not a 1000 ms frame, no verdict from it
			// (sweep-2: every run's first sample read dt 0 -> 'slowest frame 1000 ms', a NO VERDICT on any GPU)
			if (!p.dt) {
				console.log(`  SAMPLE ${tab} t=${Math.round(p.now - rec.at)} ms (no frame measured yet: this sample is dropped, the next one counts)`);
				continue;
			}
			const dt = p.dt;
			console.log(`  SAMPLE ${tab} t=${Math.round(p.now - rec.at)} ms u=${u.toFixed(3)} drawn=${p.ez.toFixed(3)} expected=${expected.toFixed(3)} dt=${Math.round(dt)} ms`);
			if (u > 0 && u < 1) {
				liveSamples++;
				slowest = Math.max(slowest, dt);
				worstLive = Math.max(worstLive, Math.abs(p.ez - expected) - (10 * (2 * dt)) / 1000);
			} else if (u === 1 && p.now - endAt > 2 * dt) landing.push({ tab, late: Math.round(p.now - endAt), dt: Math.round(dt), off: Math.abs(p.ez - 15) });
			else if (u === 0 && rec.at - p.now > 2 * dt) landing.push({ tab, early: Math.round(rec.at - p.now), dt: Math.round(dt), off: Math.abs(p.ez) });
		}
		if (pa.now > endAt + 2500 && pb.now > endAt + 2500 && landing.length >= 2) break;
		await A.page.waitForTimeout(150);
	}
	// (i) worst = how far past its own two-frame slack a mid-move sample was (<= 0.2 deg rounding allowed)
	if (liveSamples >= 2 && slowest <= 100)
		h.check(worstLive < 0.2, `mid-move the drawn angle follows the shared clock on both tabs (${liveSamples} samples mid-move, worst ${worstLive.toFixed(3)} deg past two of the tab's frames, slowest frame ${Math.round(slowest)} ms)`);
	else h.sectionNotRun('mid-move angle', 'gpu', `>= 10 fps only (claude:9): ${liveSamples} samples mid-move, slowest frame ${Math.round(slowest)} ms`);
	// (ii) at any fps: two of its own frames after the end it has landed (and before the start it had not moved)
	const unlanded = landing.filter((x) => x.off > 1e-3);
	h.check(landing.length >= 2 && unlanded.length === 0, `past the end the servo has landed on both tabs at any fps (${landing.length} samples more than two frames past an end, ${unlanded.length} off: ${JSON.stringify(unlanded.slice(0, 3))})`);
	for (const [label, peer] of [['A', A], ['B', B]]) await h.eventually(() => pose(peer), (p) => Math.abs(p.ez - 15) < 1e-4, `${label}: arrives at 15 deg`, 10000);
	await A.page.evaluate(() => window.__sv.t.history.undo());
	for (const [label, peer] of [['A', A], ['B', B]]) await h.eventually(() => pose(peer), (p) => Math.abs(p.ez) < 1e-4, `${label}: undo puts the arm back at 0 deg`, 10000);

	// ---- 3. past the stroke: the joint stops ----------------------------------------------------------------
	const sweep = await A.page.evaluate(async (u) => {
		const { t, byName } = window.__sv;
		t.constraintEdit.updateConstraint(u, 'sv', { value: 90, speed: 60 });
		const b = await byName('Barrel Group');
		const r = await byName('Rod Group');
		let worst = 0;
		let held = 0;
		let n = 0;
		const until = performance.now() + 2600;
		await new Promise((done) => {
			const f = () => {
				b.updateWorldMatrix(true, false);
				r.updateWorldMatrix(true, false);
				const e1 = b.matrixWorld.elements, e2 = r.matrixWorld.elements;
				const L = Math.hypot(e1[12] - e2[12], e1[13] - e2[13], e1[14] - e2[14]);
				worst = Math.max(worst, L - 1.3);
				n++;
				if (Math.abs(L - 1.3) < 1e-3) held++;
				if (performance.now() < until) requestAnimationFrame(f);
				else done(undefined);
			};
			requestAnimationFrame(f);
		});
		return { worst, held, n };
	}, ids.shoulder);
	h.check(sweep.n >= 5 && sweep.worst < 1e-3, `A: the piston never over-extends in the sweep (${sweep.n} frames, worst ${(sweep.worst * 1000).toFixed(3)} mm past 1.3 m)`);
	h.check(sweep.held > 2, `A: it sat on the stop (${sweep.held} frames at 1.3 m)`);
	for (const [label, peer] of [['A', A], ['B', B]])
		await h.eventually(() => pose(peer), (p) => Math.abs(p.len - 1.3) < 1e-3 && p.align < 0.05 && p.ez > 10 && p.ez < 30, `${label}: held at the stop, the pair on one line`, 10000);
	const [stopA, stopB] = await Promise.all([pose(A), pose(B)]);
	h.check(Math.abs(stopA.ez - stopB.ez) < 1e-3, `both peers stop the joint at the same angle (A ${stopA.ez.toFixed(4)}, B ${stopB.ez.toFixed(4)} deg)`);
	const said = await A.page.evaluate((u) => window.__sv.t.constraints.lastResults.get(u + '|st'), ids.shoulder);
	h.check(said?.stopped === true, `the stroke reports holding at the stop (${JSON.stringify(said)})`);

	// ---- 4. flow: Set Joint Target + Joint Reached Target ------------------------------------------------------
	await A.page.evaluate((u) => {
		const nh = window.__sv.t.nodesHandler;
		nh.createFlowNode({ id: 'sv-sel', type: 'objectselector', position: { x: 600, y: 0 }, data: { type: 'objectselector', selected: u } });
		nh.createFlowNode({ id: 'sv-sel2', type: 'objectselector', position: { x: 600, y: 200 }, data: { type: 'objectselector', selected: u } });
		nh.createFlowNode({ id: 'sv-click', type: 'onclick', position: { x: 0, y: 0 }, data: { type: 'onclick' } });
		nh.createFlowNode({ id: 'sv-jt', type: 'jointtarget', position: { x: 300, y: 0 }, data: { type: 'jointtarget', constraint: '', value: -8, speed: 40 } });
		nh.createFlowNode({ id: 'sv-jr', type: 'jointreached', position: { x: 300, y: 200 }, data: { type: 'jointreached', constraint: '' } });
		nh.createFlowEdge({ id: 'e-sv-click-jt.trigger', source: 'sv-click', target: 'sv-jt', targetHandle: 'trigger' });
		nh.createFlowEdge({ id: 'e-sv-jt-sel', source: 'sv-jt', target: 'sv-sel' });
		nh.createFlowEdge({ id: 'e-sv-jr-sel2', source: 'sv-jr', target: 'sv-sel2' });
	}, ids.shoulder);
	await h.eventually(
		() => Promise.all([A, B].map((p) => p.page.evaluate(() => window.__sv.t.nodesHandler.graphHash()))),
		(hs) => hs[0] === hs[1],
		'premise: both peers hold the graph',
		30000
	);
	await A.page.waitForTimeout(1500); // past both peers' first sight of the nodes
	const still = await pose(A);
	h.check(Math.abs(still.len - 1.3) < 1e-3, 'an un-pulsed Set Joint Target leaves the servo on its record');
	await A.page.evaluate(() => window.__sv.t.flowRuntime.applyNodeTrigger('sv-click', window.__sv.t.flowRuntime.effectClockNow(), true));
	const flowSt = async (peer) => peer.page.evaluate((u) => window.__sv.status(u, 'sv'), ids.shoulder);
	await h.eventually(() => flowSt(B), (s) => s && s.flow && s.goal === -8, 'B: the pulse reached the servo (flow command, goal -8)', 10000);
	const at = (await flowSt(A)).at;
	// the move starts where the stop holds the joint (17.4 deg), not from 90 where the servo was sent
	const from = await A.page.evaluate(({ u, at }) => window.__sv.status(u, 'sv', at).value, { u: ids.shoulder, at });
	h.check(Math.abs(from - stopA.ez) < 0.01, `the reverse move starts from where the stop held the joint (${from.toFixed(3)} vs ${stopA.ez.toFixed(3)} deg)`);
	const atB = (await flowSt(B)).at;
	h.check(at === atB, `the flow command starts at the pulse's shared stamp on both peers (A ${at}, B ${atB})`);
	const fmid = at + 400;
	const [fA, fB] = await Promise.all([A, B].map((p) => p.page.evaluate(({ u, fmid }) => window.__sv.status(u, 'sv', fmid).value, { u: ids.shoulder, fmid })));
	h.check(Math.abs(fA - fB) < 1e-9, `mid flow move both peers agree (${fA.toFixed(4)} / ${fB.toFixed(4)} deg)`);
	for (const [label, peer] of [['A', A], ['B', B]]) await h.eventually(() => pose(peer), (p) => Math.abs(p.ez + 8) < 1e-3, `${label}: the flow node brings it to -8 deg`, 15000);
	const pulse = async (peer) => peer.page.evaluate(async () => (await window.__sv.get(window.__sv.t.flowTriggers))?.['sv-jr']?.lastT ?? null);
	await h.eventually(() => Promise.all([pulse(A), pulse(B)]), ([a, b]) => typeof a === 'number' && typeof b === 'number', 'Joint Reached Target pulsed on both peers', 10000);
	const [pa, pb] = await Promise.all([pulse(A), pulse(B)]);
	h.check(Math.abs(pa - pb) < 0.002, `the pulse carries the same stamp on both (${pa} / ${pb})`);

	// ---- 5. save / export / reload / Play ---------------------------------------------------------------------
	const saved = await A.page.evaluate(() => {
		const json = JSON.stringify(window.__sv.t.sessions.buildSessionPayload('servo-proof'));
		return { servo: json.includes('"kind":"servo"'), stroke: json.includes('"kind":"stroke"') };
	});
	h.check(saved.servo && saved.stroke, 'a save carries the servo and the stroke stop');
	const turnOf = async (bake) =>
		A.page.evaluate(
			async ({ u, bake }) => {
				const { t } = window.__sv;
				const root = (await window.__sv.get(t.objectsGroup)).getObjectByProperty('uuid', u);
				const doc = JSON.parse(new TextDecoder().decode(await t.fileHandler.gltfBytesFor([root], { binary: false, bakeConstraints: bake })));
				const n = doc.nodes.find((x) => x.name === 'Shoulder Group');
				const m = n?.matrix ?? null;
				const q = n?.rotation ?? null;
				return m ? Math.abs(m[1]) : q ? Math.abs(q[2]) : 0;
			},
			{ u: ids.shoulder, bake }
		);
	const plain = await turnOf(false);
	const baked = await turnOf(true);
	h.check(plain < 1e-6 && baked > 0.1, `a GLTF export carries the rest pose, the turned one only with Bake constraints (${plain.toFixed(4)} / ${baked.toFixed(4)})`);
	await reload(B);
	await h.eventually(() => B.page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(p?.openedPeers?.size ?? 0))())), (n) => n >= 1, 'B rejoined after the reload', 60000);
	await install(B.page);
	const aNow = await pose(A);
	await h.eventually(() => pose(B), (p) => p && Math.abs(p.ez - aNow.ez) < 1e-3, `after the reload B stands where A stands (${aNow.ez.toFixed(3)} deg)`, 30000);
	await A.page.evaluate(() => window.__sv.t.isLocked.set(true));
	await A.page.evaluate((u) => window.__sv.t.constraintEdit.updateConstraint(u, 'sv', { value: 10, speed: 90 }), ids.shoulder);
	await h.eventually(() => pose(A), (p) => Math.abs(p.ez - 10) < 1e-3, 'in Play the servo still moves (to 10 deg)', 15000);
	await h.leavePlay(A);
	await h.eventually(() => pose(B), (p) => p && Math.abs(p.ez - 10) < 1e-3, 'B follows to 10 deg', 15000);
	h.check(h.pageErrors(A).length === 0 && h.pageErrors(B).length === 0, `no page errors (${[...h.pageErrors(A), ...h.pageErrors(B)].slice(0, 2).join(' | ')})`);
	await A.ctx?.close?.();
	await B.ctx?.close?.();
}

async function old(browser) {
	if (!OLD_URL) return h.sectionNotRun('old: an older peer', 'compat', 'SERVO_OLD_URL / OLD_APP_URL is not set (the previous release, served by the compat pass)');
	const A = await h.setupPage(browser, 'A');
	await reload(A);
	await h.answerRestore(A).catch(() => {});
	await install(A.page);
	const O = await h.setupPage(browser, 'O', { url: OLD_URL });
	await install(O.page);
	const version = await O.page.evaluate(() => fetch('/version.json').then((r) => r.json()).then((j) => j.version + ' ' + j.sha).catch(() => '?'));
	await h.connect(O, A);
	const ids = await buildArm(A);
	await h.eventually(() => pose(O), (p) => p && Math.abs(p.len - 1) < 1e-3, `premise: the ${version} peer holds the arm`, 20000);
	await rigArm(A, ids, { value: 15, from: 15, at: 1 }); // standing at 15 deg here (inside the stroke)
	await h.eventually(() => pose(A), (p) => p && Math.abs(p.ez - 15) < 1e-3, 'this build: the servo stands at 15 deg', 10000);
	await h.eventually(() => pose(O), (p) => p && p.n === 2, `the ${version} peer keeps both new kinds`, 15000);
	// was 'the older peer shows the arm at rest': that needs a peer older than servos (pre-feature); the compat peer is
	// the previous release, which has servos, so it must stand where this build stands (sweep-2)
	// LANE EVIDENCE (sweep-2, claude:9): against a peer older than servos (v1.84.0, EVIDENCE_PREFEATURE=1 by hand, battery.json
	// desk.evidence) the old row holds: it keeps both kinds and shows the arm AT REST. The gate's peer has servos.
	if (process.env.EVIDENCE_PREFEATURE === '1') {
		await O.page.waitForTimeout(1500);
		const seen = await pose(O);
		h.check(Math.abs(seen.ez) < 1e-6 && Math.abs(seen.len - 1) < 1e-3, `the ${version} peer shows the arm at rest (${seen.ez.toFixed(4)} deg, piston ${seen.len.toFixed(4)} m)`);
	} else {
		h.evidenceOnly('a pre-servo peer shows the arm at rest (v1.84.0, EVIDENCE_PREFEATURE=1)');
		await h.eventually(() => pose(O), (p) => p && Math.abs(p.ez - 15) < 1e-3, `the ${version} peer stands where this build stands (15 deg)`, 10000);
	}
	await A.page.evaluate((u) => window.__sv.t.constraintEdit.updateConstraint(u, 'sv', { value: 10 }), ids.shoulder);
	await h.eventually(() => O.page.evaluate(async () => (await window.__sv.byName('Shoulder Group')).userData.constraints[0]?.value), (v) => v === 10, `the ${version} peer takes a later goal edit (kept verbatim)`, 10000);
	await O.page.waitForTimeout(1000);
	const errs = h.pageErrors(O).filter((m) => !/favicon|peerjs|net::/i.test(m));
	h.check(errs.length === 0, `no page error on the ${version} peer (${errs.slice(0, 2).join(' | ')})`);
	await A.ctx?.close?.();
	await O.ctx?.close?.();
}

h.run(async () => {
	// on the Mac host, E2E_CHROMIUM_EXTRA_ARGS (its lane env) carries the mDNS switch two headless pages need there
	// GPU_ARGS: the mid-move verdict wants >= 10 fps on two tabs; without them the Mac draws on SwiftShader (~8 fps)
	const browser = await h.launch({ args: h.GPU_ARGS });
	if (PARTS.includes('main')) await main(browser);
	if (PARTS.includes('old')) await old(browser);
	await h.finish(browser);
});
