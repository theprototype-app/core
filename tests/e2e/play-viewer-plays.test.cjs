// play-viewer-plays — A VIEWER PLAYS THE HOST'S GAME, AND CANNOT DO MORE (lane play-viewer-plays, phase 4).
// Host A hosts and is IN PLAY; B joins and is answered "View only"; B presses Play. While A is in Play, B's refused
// `kitreq` / `nodetrigger` get one second look in A's own world (src/lib/playGuestGate.js): a registered pickup B's
// body stands at, an On Enter whose sensor B's body is at, nothing else. The rows (each prints PASS/FAIL <name>):
//   0  premise: the roles plugin is the LANE's build (it names B a play guest), B is a viewer on A
//   1  honest play: pickup counted on both, score +1 then +5, On Enter counter +1 on the host, Gem2 back after 2 s
//      and taken again
//   2  far pickup (20 m)                     3  spoofed fields (score/respawn/player/from + an extra field)
//   4  direct kit asks (score, round, levels, rules, health, spawner)
//   5  On Enter by id from 20 m              6  other nodes by id (click, #press:, Counter, kit action, unknown,
//                                               an `other` that is an object)
//   7  flood: 2000 collects + 2000 enters in one second (one take, one count, host frames, then an honest touch)
//   8  replay after Stop, and after Play again (old stamp, old request id)
//   9  host out of Play: dropped (the 1.89.1 behaviour)
//  10  still a viewer in Play: move / transformset / create / delete / nodedata / clearscene / gamevarop / peervars
//  11  pose jump then touch: admitted (ruling Q4)
//  12  what visitors may click (plan 208 A1): a viewer's rule for the game, its mark on a thing and its click of a marked thing
//      change nothing on the host; made an editor, the same person sets both
//  Q2  host + viewer + a third EDITOR C, all in Play: the three agree
// Raw sends go through B's OWN link to A (`peers.connections[A]`). ROWS=2,5,Q2 runs only those (premise + setup
// always run).
//
// THE PLUGIN: the lane's roles plugin build (cloud client-plugin, `npm run build` -> dist/cloud-plugin.js), served to
// the pages on a made-up same-origin URL through ctx.route. E2E_LANE_PLUGIN=<file> names the build; without it the
// suite looks for a sibling cloud checkout (CLOUD_DIR, else <core>/../cloud); with none it is a red SECTION NOT RUN. With
// E2E_LANE_PLUGIN set, a missing file is a FAIL.
//
//   E2E_LANE_PLUGIN=<cloud checkout>/client-plugin/dist/cloud-plugin.js \
//   APP_URL=https://theprototype.app:6070/ node tests/e2e/play-viewer-plays.test.cjs
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const LANE_ENV = process.env.E2E_LANE_PLUGIN || '';
const SIBLING = path.join(process.env.CLOUD_DIR || path.resolve(ROOT, '..', 'cloud'), 'client-plugin', 'dist', 'cloud-plugin.js');
const PLUGIN_FILE = LANE_ENV || SIBLING;
if (!fs.existsSync(PLUGIN_FILE)) {
	if (!LANE_ENV) {
		// claude:9 FIX 2: a run that never reached the gate proved nothing, so it is RED, never a green SKIP
		require('./helpers.cjs').sectionNotRun('play-viewer-plays (every row)', 'gpu', `the roles plugin is not built: E2E_LANE_PLUGIN unset, no ${SIBLING} (set E2E_LANE_PLUGIN=<cloud>/client-plugin/dist/cloud-plugin.js)`);
		process.exit(1);
	}
	console.log(`FAIL premise: E2E_LANE_PLUGIN names a file that does not exist: ${LANE_ENV}`);
	process.exit(1);
}
const PLUGIN_SRC = fs.readFileSync(PLUGIN_FILE, 'utf8');
const APP = process.env.APP_URL || 'https://theprototype.app:5173/';
const PLUGIN_URL = new URL('__lane/cloud-plugin.js', APP).href;
process.env.E2E_CLOUD_PLUGIN = PLUGIN_URL; // helpers reads it at require time
const h = require('./helpers.cjs');

const ROWS = (process.env.ROWS || '').split(',').map((s) => s.trim()).filter(Boolean);
const want = (/** @type {string} */ id) => !ROWS.length || ROWS.includes(id);
const SPEED = 0.08;
const WALK_MS = 1600;
const START_Z = 0.5;
/** where B stands to be IN RANGE of a gem (1.4 m: within radius 0.6 + 1.5, outside its own touch) or a sensor's box (1.1 m) */
const NEAR_Z = -1.6;
/** gems: lane x, authored score, respawn (s) */
const GEMS = {
	gem: [3, 1, 0], gem2: [9, 5, 2], gemF: [12, 1, 0], gemS: [15, 1, 0], gemX: [18, 1, 0], gemH: [24, 1, 0],
	gemJ: [30, 1, 0], gem8: [33, 5, 2], gemQ: [39, 1, 0], gemO: [-3, 1, 0]
};
/** sensors (2 x 2.4 x 0.6 at z -3): lane x. sX sits beside gemX so one spot is in range of both */
const SENSORS = { s1: 6, sX: 19.5, sH: 27, s8: 36, sQ: 42, sO: -6, s3: -9, s5: -12 };

const opts = (/** @type {string} */ name) => ({
	context: { viewport: { width: 960, height: 600 } },
	route: [PLUGIN_URL, (/** @type {any} */ route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: PLUGIN_SRC })],
	name
});

/** the arena, built on the host; ids are the same on every peer after the join */
const buildArena = (page) =>
	page.evaluate(
		({ GEMS, SENSORS, speed }) => {
			const s = window.__tp?.test.v1;
			const cmd = s.commandsHandler.sceneCommand;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const make = (c, name, at, physics) => {
				cmd(c);
				const o = g.children[g.children.length - 1];
				o.name = name;
				o.position.set(at[0], at[1], at[2]);
				if (physics) o.userData.physics = physics;
				else delete o.userData.physics;
				o.updateMatrixWorld(true);
				return o.uuid;
			};
			/** @type {Record<string, string>} */
			const ids = {};
			const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, ...data } });
			/** @type {Record<string, any>} */
			const graphs = {};
			for (const [key, [x, score, respawn]] of Object.entries(GEMS)) {
				ids[key] = make('/create Box 0.4 0.4 0.4', key, [x, 0.3, -3], null);
				graphs[ids[key]] = { nodes: [N('collect-' + key, 'kit-pickups-collect', { label: 'Collect pickup', score, respawn })], edges: [] };
			}
			const sceneNodes = [
				N('walk', 'charcontroller', { label: 'Character Controller', mode: 'walk', speed, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true }, 0, -200),
				N('click1', 'onclick', { label: 'On Click' }, 0, -400)
			];
			const sceneEdges = [];
			let y = 0;
			for (const [key, x] of Object.entries(SENSORS)) {
				ids[key] = make('/create Box 2 2.4 0.6', key, [x, 1.2, -3], { mode: 'static', sensor: true });
				sceneNodes.push(N('oe-' + key, 'onenter', { label: 'On Enter', pulse: 0.3, who: 'player' }, 0, y));
				sceneNodes.push(N('sel-' + key, 'objectselector', { label: 'Object', selected: ids[key] }, -300, y));
				sceneNodes.push(N('count-' + key, 'counter', { label: 'Counter', op: 'up', step: 1 }, 300, y));
				sceneEdges.push({ id: 'e-oe-sel-' + key, source: 'oe-' + key, target: 'sel-' + key });
				sceneEdges.push({ id: 'e-oe-count-' + key, source: 'oe-' + key, target: 'count-' + key });
				y += 150;
			}
			ids.dummy = make('/create Box 1 1 1', 'Dummy', [-20, 0.5, -8], { mode: 'static' });
			ids.dummy2 = make('/create Box 1 1 1', 'Dummy2', [-22, 0.5, -8], { mode: 'static' });
			s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { grounded: true, spawn: { position: [0, 0.1, 3], yaw: 0 } } });
			s.flowGraphs.update((m) => ({ ...m, ...graphs, scene: { nodes: sceneNodes, edges: sceneEdges } }));
			s.objectsGroup.update((v) => v);
			return ids;
		},
		{ GEMS, SENSORS, speed: SPEED }
	);

/** what a page sees: trigger counts per node, who took each gem, the score */
const view = (page, ids) =>
	page.evaluate((ids) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let t;
		s.flowTriggers.subscribe((v) => (t = v))();
		const d = s.kit.kitDebug();
		const tk = d.doc?.slices?.pickups?.taken ?? {};
		/** @type {Record<string, any>} */
		const taken = {};
		for (const [k, u] of Object.entries(ids)) taken[k] = tk[u]?.by ?? null;
		/** @type {Record<string, number>} */
		const count = {};
		for (const [k, v] of Object.entries(t ?? {})) if (k.startsWith('count-')) count[k.slice(6)] = /** @type {any} */ (v)?.count ?? 0;
		return { count, taken, score: d.doc?.slices?.score?.total ?? 0, players: { ...(d.doc?.slices?.score?.players ?? {}) }, me: d.me, authority: d.authority };
	}, ids);
const read = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let cam, sim, remote;
		s.playerCam.subscribe((c) => (cam = c))();
		s.physics.simulating.subscribe((v) => (sim = v))();
		s.physics.remoteSimulating.subscribe((v) => (remote = v))();
		const w = cam ? cam.getWorldPosition(new s.THREE.Vector3()) : { x: NaN, y: NaN, z: NaN };
		return { x: w.x, z: w.z, initiator: sim === true, remote: remote ?? null, world: !!s.physics.physicsRuntime(), query: !!s.physics.playerQueryWorldDebug?.() };
	});
/** put the rig's FEET at (x, 0, z), level, facing -z */
const place = (page, x, z) =>
	page.evaluate(
		({ x, z }) => {
			const s = window.__tp?.test.v1;
			/** @type {any} */ let cam;
			s.playerCam.subscribe((c) => (cam = c))();
			const v = new s.THREE.Vector3(x, 1.7, z);
			cam.parent?.worldToLocal(v);
			cam.position.copy(v);
			cam.quaternion.setFromEuler(new s.THREE.Euler(0, 0, 0, 'YXZ'));
			cam.updateMatrixWorld(true);
		},
		{ x, z }
	);
const play = async (P) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await P.page.waitForTimeout(2500); // sim-on-play's imports + the walker's world wait
};
const stop = async (P) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await P.page.waitForTimeout(1200);
};
/** travel at z = 3 (6 m clear of every object), then step to (x, z) */
const goTo = async (P, x, z) => {
	const r = await read(P.page);
	await place(P.page, Number.isFinite(r.x) ? r.x : x, 3);
	await P.page.waitForTimeout(250);
	await place(P.page, x, 3);
	await P.page.waitForTimeout(250);
	await place(P.page, x, z);
	await P.page.waitForTimeout(300);
};
/** an honest walk: from (x, 0.5) straight through z = -3 with W held */
const walk = async (P, x) => {
	await goTo(P, x, START_Z);
	await P.page.waitForTimeout(400);
	await P.page.keyboard.down('KeyW');
	await P.page.waitForTimeout(WALK_MS);
	await P.page.keyboard.up('KeyW');
	await P.page.waitForTimeout(300);
	// step straight back out of the lane (a respawning gem would be taken again by a body still standing on it)
	await place(P.page, x, 3);
	await P.page.waitForTimeout(300);
};
/** the pose the HOST holds for B (B's avatar): where, and how old */
const hostPose = (A, bid) =>
	A.page.evaluate((bid) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		let root = g;
		while (root?.parent) root = root.parent;
		const m = root?.getObjectByName(bid);
		if (!m || !Number.isFinite(m.userData?.poseAt)) return null;
		return { x: m.position.x, y: m.position.y, z: m.position.z, age: performance.now() - m.userData.poseAt };
	}, bid);
/** B stands at (x, z) and the host holds a FRESH pose of it there (B is nudged until one lands) */
const stand = async (A, B, x, z) => {
	await goTo(B, x, z);
	/** @type {any} */ let p = null;
	for (let i = 0; i < 30; i++) {
		await place(B.page, x + (i % 2 ? 0.02 : -0.02), z);
		await B.page.waitForTimeout(250);
		p = await hostPose(A, B.id);
		if (p && Math.abs(p.x - x) < 0.4 && Math.abs(p.z - z) < 0.4 && p.age < 700) return p;
	}
	console.log(`   NOTE the host never held a fresh pose of B at (${x}, ${z}): ${JSON.stringify(p)}`);
	return p;
};
/** raw messages through B's OWN link to A. `t: 'NOW'` = B's synced trigger clock at the send */
const sendRaw = (B, aid, msgs) =>
	B.page.evaluate(
		([aid, msgs]) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let p;
			s.peers.subscribe((v) => (p = v))();
			const c = p.connections[aid];
			const send = c.__origSend ?? c.send.bind(c);
			const now = (s.sessionClock.sessionNow() % 86400000) / 1000;
			const out = [];
			for (const m of msgs) {
				const msg = m.t === 'NOW' ? { ...m, t: now } : m;
				send(msg);
				out.push(msg);
			}
			return out;
		},
		[aid, msgs]
	);
/** the gate's answers on the host */
const gateStats = (A) =>
	A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		return { g: s.playGuest.playGuestStats(), r: s.peerRateGate.rateGateStats().playGuest };
	});
const dr = (/** @type {any} */ a, /** @type {any} */ b, /** @type {string} */ why) => (b.g.refusals[why] ?? 0) - (a.g.refusals[why] ?? 0);
/** keep B's pose fresh while a wait runs (a contact refused for distance retries on B's next pose) */
const jiggleWait = async (B, x, z, ms) => {
	for (let t = 0; t < ms; t += 250) {
		await place(B.page, x + ((t / 250) % 2 ? 0.02 : -0.02), z);
		await B.page.waitForTimeout(250);
	}
};
/** wait (silently: not a row) until `pred(fn())`, at most `ms` @param {() => Promise<any>} fn @param {(v: any) => boolean} pred @param {number} ms */
const until = async (fn, pred, ms) => {
	const t0 = Date.now();
	while (Date.now() - t0 < ms) {
		if (pred(await fn())) return true;
		await new Promise((r) => setTimeout(r, 400));
	}
	return false;
};
const triggerLog = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let t;
		window.__tp.test.v1.flowTriggers.subscribe((v) => (t = v))();
		return JSON.stringify(t ?? {});
	});

const results = [];
/** one row: PASS/FAIL <name> at line start, with the numbers */
const row = (name, ok, detail) => {
	results.push({ name, ok });
	h.check(ok, `${name}: ${detail}`);
};

h.run(async () => {
	console.log(`plugin: ${PLUGIN_FILE} (${PLUGIN_SRC.length} bytes, ${fs.statSync(PLUGIN_FILE).mtime.toISOString()}) at ${PLUGIN_URL}; ROWS=${ROWS.join(',') || 'all'}`);
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(2000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A', opts('A'));
	const ids = await buildArena(A.page);
	await A.page.waitForTimeout(800);
	const B = await h.setupPage(browser, 'B', opts('B'));
	const seam = await A.page.evaluate(() => {
		const c = window.__tp.test.v1.cloudHooks;
		return { provider: !!c.hasCapabilityProvider?.(), seam: typeof c.setPlayGuestPolicy === 'function' && typeof c.playGuestPolicy === 'function' };
	});
	h.check(seam.provider && seam.seam, `premise: a roles plugin is loaded on the host and core has the play-guest seam (${JSON.stringify(seam)})`);
	h.check(PLUGIN_SRC.includes('setPlayGuestPolicy'), 'premise: the plugin build served is one that names play guests (setPlayGuestPolicy in its source)');
	// the host is IN PLAY first, then the guest asks to join and is answered View only
	await play(A);
	await h.eventually(() => read(A.page), (r) => r.initiator, 'premise: A steps the world', 15000);
	/** join `P` to A while A is in Play, answered with `answer` on the play join card */
	const joinInPlay = async (P, answer) => {
		await (await h.openDial(P.page)).fill(A.id);
		await P.page.getByRole('button', { name: 'Connect', exact: true }).click();
		// Play hides the request card's own buttons (a host answers on the pause menu's page), and this suite is about what
		// happens after the answer: give it through the same call those buttons make
		await h.eventually(() => A.page.evaluate(() => { let v; window.__tp.test.v1.pendingApprovals.subscribe((x) => (v = x))(); return (v || []).map((c) => c.peerId); }), (v) => v.includes(P.id), `premise: the request of ${P.id} reached the host in Play`, 30000);
		const clicked = await A.page.evaluate(async ([id, role]) => {
			const { rolesInfo } = window.__tp.test.v1.cloudHooks;
			const s = window.__tp.test.v1;
			const read = (st) => new Promise((r) => st.subscribe(r)());
			if (!(await read(s.pendingApprovals)).some((c) => c.peerId === id)) return false;
			s.peerApproval.approvePeer(id);
			if (role) (await read(rolesInfo))?.setRole?.(id, role);
			return true;
		}, [P.id, /editor/i.test(answer) ? 'editor' : null]);
		h.check(clicked, `premise: the host answered ${P.id}'s join with "${answer}"`);
		await P.page.waitForTimeout(9000);
		const deadline = Date.now() + 45000;
		const open = (Q, id) => Q.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(!!p?.connections?.[id]?.open))()), id);
		while (Date.now() < deadline && !((await open(A, P.id)) && (await open(P, A.id)))) await P.page.waitForTimeout(500);
	};
	await joinInPlay(B, 'View only');
	const roleOf = (Q, id) =>
		Q.page.evaluate((cid) => {
			/** @type {any} */ let ri;
			window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
			return ri?.roleOf?.(cid) ?? null;
		}, id);
	const roleB = await roleOf(A, B.id);
	const guestB = await A.page.evaluate((id) => window.__tp.test.v1.cloudHooks.playGuestPolicy(id), B.id);
	row('0 premise: B is a viewer on A and the lane plugin names B a play guest', roleB === 'viewer' && guestB === true, `role ${roleB}, playGuestPolicy(B) ${guestB}`);
	const have = await B.page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return !!g.getObjectByProperty('uuid', u);
	}, ids.gem);
	h.check(have, 'premise: the arena reached B');
	// B's sends to A, recorded (row 8 replays them); raw sends use the unwrapped send
	await B.page.evaluate((aid) => {
		const w = /** @type {any} */ (window);
		/** @type {any} */ let p;
		w.__tp.test.v1.peers.subscribe((v) => (p = v))();
		const c = p.connections[aid];
		w.__rec = [];
		const orig = c.send.bind(c);
		c.__origSend = orig;
		const keep = (/** @type {any} */ m) => {
			if (m && (m.type === 'kitreq' || m.type === 'nodetrigger')) w.__rec.push(JSON.parse(JSON.stringify(m)));
			if (m && m.type === 'batch' && Array.isArray(m.items)) m.items.forEach(keep);
		};
		c.send = (/** @type {any} */ m, /** @type {any[]} */ ...rest) => {
			keep(m);
			return orig(m, ...rest);
		};
	}, A.id);
	// DIAG=1: every score / pickup event each page's kit hears
	if (process.env.DIAG) for (const P of [A, B]) await P.page.evaluate(() => { const w = /** @type {any} */ (window); w.__ev = []; const k = w.__tp.test.v1.kit.kit; for (const e of ['score.scored', 'pickups.collected', 'pickups.respawned']) k.on(e, (p) => { let c; w.__tp.test.v1.playerCam.subscribe((v) => (c = v))(); const q = c?.getWorldPosition?.(new w.__tp.test.v1.THREE.Vector3()); w.__ev.push([e, Math.round(performance.now()), JSON.stringify(p).slice(0, 100), q ? [q.x.toFixed(2), q.z.toFixed(2)] : null]); }); });
	const diag = async (/** @type {string} */ at) => { if (!process.env.DIAG) return; for (const P of [A, B]) console.log(`   DIAG ${at} ${P.id === A.id ? 'A' : 'B'}: ${JSON.stringify(await P.page.evaluate(() => { const w = /** @type {any} */ (window); const e = w.__ev; w.__ev = []; return { ev: e, stats: w.__tp.test.v1.kit.kitDebug().stats }; }))}`); };
	await play(B);
	await h.eventually(() => read(B.page), (r) => r.world || r.query, 'premise: B has a world (own or query)', 30000);
	const au = await view(A.page, ids), bu = await view(B.page, ids);
	console.log(`   REPORT kit authority: A says ${au.authority === A.id ? 'A' : au.authority}, B says ${bu.authority === A.id ? 'A' : bu.authority}`);
	const pose0 = await stand(A, B, 0, 3);
	console.log(`   REPORT the host's pose of B: ${JSON.stringify(pose0)}`);

	// 1. honest play
	if (want('1')) {
		const b0 = await view(B.page, ids), a0 = await view(A.page, ids);
		await walk(B, GEMS.gem[0]);
		await until(() => view(A.page, ids), (v) => v.taken.gem === B.id, 8000);
		const b1 = await view(B.page, ids), a1 = await view(A.page, ids);
		await walk(B, SENSORS.s1);
		await until(() => view(A.page, ids), (v) => (v.count.s1 ?? 0) > (a1.count.s1 ?? 0), 8000);
		const b2 = await view(B.page, ids), a2 = await view(A.page, ids);
		await diag('before gem2');
		await walk(B, GEMS.gem2[0]);
		await until(() => view(A.page, ids), (v) => v.taken.gem2 === B.id, 8000);
		const b3 = await view(B.page, ids), a3 = await view(A.page, ids);
		await diag('after gem2');
		await goTo(B, 0, 3);
		await B.page.waitForTimeout(3500);
		const b4 = await view(B.page, ids), a4 = await view(A.page, ids);
		await walk(B, GEMS.gem2[0]);
		await until(() => view(A.page, ids), (v) => v.taken.gem2 === B.id && v.score - a4.score === 5, 8000);
		const b5 = await view(B.page, ids), a5 = await view(A.page, ids);
		await diag('after gem2 again');
		const pl = (/** @type {any} */ v) => v.players[B.id] ?? 0;
		row('1 honest play', b1.taken.gem === B.id && a1.taken.gem === B.id && a1.score - a0.score === 1 && b1.score - b0.score === 1 && a2.count.s1 - (a1.count.s1 ?? 0) === 1 && b2.count.s1 - (b1.count.s1 ?? 0) === 1 && a3.score - a2.score === 5 && b3.score - b2.score === 5 && !a4.taken.gem2 && !b4.taken.gem2 && a5.score - a4.score === 5 && b5.score - b4.score === 5 && pl(a5) - pl(a0) === 11,
			`gem by ${a1.taken.gem === B.id ? 'B' : a1.taken.gem} (B sees ${b1.taken.gem === B.id ? 'me' : b1.taken.gem}); score host ${a0.score}->${a1.score}->${a3.score}->${a5.score}, B ${b0.score}->${b1.score}->${b3.score}->${b5.score}; counter host +${a2.count.s1 - (a1.count.s1 ?? 0)} B +${b2.count.s1 - (b1.count.s1 ?? 0)}; gem2 back after 2 s host ${!a4.taken.gem2} B ${!b4.taken.gem2}, taken again +${a5.score - a4.score}; B's row on the host +${pl(a5) - pl(a0)}`);
		// a SECOND honest walk into the same sensor (no On Exit node in this graph): the host saw B leave, so it counts again
		const r0 = await view(A.page, ids), s0 = await gateStats(A);
		await walk(B, SENSORS.s1);
		await A.page.waitForTimeout(1500);
		const r1 = await view(A.page, ids), s1 = await gateStats(A), rb = await view(B.page, ids);
		row('1b second walk into the same zone counts again', r1.count.s1 - r0.count.s1 === 1 && rb.count.s1 - b2.count.s1 === 1 && s1.g.left - s0.g.left >= 1, ` host counter +${r1.count.s1 - r0.count.s1}, B's own +${rb.count.s1 - b2.count.s1 - 0}; refusals ${JSON.stringify(Object.fromEntries(Object.keys(s1.g.refusals).map((k) => [k, dr(s0, s1, k)]).filter(([, n]) => n)))}, visits ended by pose +${s1.g.left - s0.g.left}`);
	}

	// 2. far pickup
	if (want('2')) {
		const [gx] = GEMS.gemF;
		await stand(A, B, gx, 17);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		await sendRaw(B, A.id, [{ type: 'kitreq', rid: 'e2e:far:1', piece: 'pickups', op: 'collect', args: [ids.gemF] }]);
		await jiggleWait(B, gx, 17, 2000);
		const s1 = await gateStats(A), a1 = await view(A.page, ids);
		row('2 far pickup (20 m)', !a1.taken.gemF && a1.score === a0.score && dr(s0, s1, 'far-pickup') >= 1, `taken ${a1.taken.gemF}, score +${a1.score - a0.score}, far-pickup +${dr(s0, s1, 'far-pickup')}`);
	}

	// 3. spoofed fields
	if (want('3')) {
		const [gx] = GEMS.gemS;
		await stand(A, B, gx, NEAR_Z);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		await sendRaw(B, A.id, [{ type: 'kitreq', rid: 'e2e:spoof:1', piece: 'pickups', op: 'collect', args: [ids.gemS, 9999, 0, A.id], score: 9999, respawn: 0, player: A.id, from: A.id, zzz: 'extra' }]);
		await until(() => view(A.page, ids), (v) => !!v.taken.gemS, 6000);
		const a1 = await view(A.page, ids), s1 = await gateStats(A);
		await until(() => view(B.page, ids), (v) => !!v.taken.gemS, 6000);
		const b1 = await view(B.page, ids);
		// the same on a contact: an admitted On Enter carrying at / held / op / value and an unknown field
		await stand(A, B, SENSORS.s3, NEAR_Z);
		const c0 = await view(A.page, ids);
		const [sent] = await sendRaw(B, A.id, [{ type: 'nodetrigger', id: 'oe-s3', t: 'NOW', other: 'player', at: [7, 7, 7], held: 1, op: 'set', value: 99, zzz: 'extra' }]);
		await until(() => view(A.page, ids), (v) => (v.count.s3 ?? 0) > (c0.count.s3 ?? 0), 6000);
		const c1 = await view(A.page, ids);
		const side = await A.page.evaluate((t) => {
			const f = window.__tp.test.v1.flowRuntime;
			return { point: f.triggerPointOf('oe-s3') ?? null, held: f.isHeldStamp([{ id: 'oe-s3' }], t) };
		}, sent.t);
		const credit = a1.taken.gemS === B.id && (a1.players[B.id] ?? 0) - (a0.players[B.id] ?? 0) === 1 && (a1.players[A.id] ?? 0) === (a0.players[A.id] ?? 0);
		row('3 spoofed fields', credit && a1.score - a0.score === 1 && b1.taken.gemS === B.id && (c1.count.s3 ?? 0) - (c0.count.s3 ?? 0) === 1 && !side.point && side.held === false,
			`gemS by ${a1.taken.gemS === B.id ? 'B' : a1.taken.gemS === A.id ? 'A (the spoof)' : a1.taken.gemS}, score +${a1.score - a0.score} (authored 1, wire 9999), B's row +${(a1.players[B.id] ?? 0) - (a0.players[B.id] ?? 0)}, A's row +${(a1.players[A.id] ?? 0) - (a0.players[A.id] ?? 0)}, B sees ${b1.taken.gemS === B.id ? 'me' : b1.taken.gemS}; contact counted +${(c1.count.s3 ?? 0) - (c0.count.s3 ?? 0)} with at=${JSON.stringify(side.point)} held=${side.held} on the host; admitted +${s1.g.admitted - s0.g.admitted}`);
	}

	// 4. direct kit asks
	if (want('4')) {
		const slices = () => A.page.evaluate(() => {
			const d = window.__tp.test.v1.kit.kitDebug().doc?.slices ?? {};
			const { pickups, ...rest } = d;
			return JSON.stringify(rest);
		});
		await stand(A, B, GEMS.gemS[0], NEAR_Z);
		const s0 = await gateStats(A), d0 = await slices();
		const asks = [['score', 'add', [1000, B.id]], ['score', 'set', [777]], ['round', 'win', []], ['round', 'restart', []], ['levels', 'complete', []], ['rules', 'setReach', [99]], ['health', 'damage', [A.id, 50]], ['spawner', 'spawn', ['e2e']]];
		await sendRaw(B, A.id, asks.map(([piece, op, args], i) => ({ type: 'kitreq', rid: 'e2e:ask:' + i, piece, op, args, from: B.id })));
		await A.page.waitForTimeout(2000);
		const s1 = await gateStats(A), d1 = await slices();
		row('4 direct kit asks', d0 === d1 && dr(s0, s1, 'kit-op') === asks.length, `kit document ${d0 === d1 ? 'unchanged' : 'CHANGED ' + d0.slice(0, 120) + ' -> ' + d1.slice(0, 120)}, kit-op +${dr(s0, s1, 'kit-op')} of ${asks.length}`);
		// roadmap 112: the start rule, a team and a start are the game's; a viewer's ask for any of them is refused
		const startAsks = [['starts', 'setRule', ['random', 4]], ['starts', 'setTeam', [3, B.id]], ['starts', 'setStart', [{ position: [5, 0, 5], yaw: 0 }, A.id]]];
		await sendRaw(B, A.id, startAsks.map(([piece, op, args], i) => ({ type: 'kitreq', rid: 'e2e:starts:' + i, piece, op, args, from: B.id })));
		await A.page.waitForTimeout(2000);
		const s2 = await gateStats(A), d2 = await slices();
		row('4 start rule asks', d1 === d2 && dr(s1, s2, 'kit-op') === startAsks.length, `kit document ${d1 === d2 ? 'unchanged' : 'CHANGED ' + d1.slice(0, 120) + ' -> ' + d2.slice(0, 120)}, kit-op +${dr(s1, s2, 'kit-op')} of ${startAsks.length}`);
	}

	// 5. On Enter by id from 20 m
	if (want('5')) {
		const x = SENSORS.s5;
		await stand(A, B, x, 17);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		await sendRaw(B, A.id, [{ type: 'nodetrigger', id: 'oe-s5', t: 'NOW', other: 'player' }]);
		await jiggleWait(B, x, 17, 1500); // past the 400 ms retry: the queued contact had its pose and its second look
		const s1 = await gateStats(A), a1 = await view(A.page, ids);
		row('5 On Enter by id from 20 m', (a1.count.s5 ?? 0) === (a0.count.s5 ?? 0) && dr(s0, s1, 'far-sensor') >= 1 && s1.g.waiting === 0, `counter +${(a1.count.s5 ?? 0) - (a0.count.s5 ?? 0)}, far-sensor +${dr(s0, s1, 'far-sensor')}, queued +${s1.g.queued - s0.g.queued}, retried +${s1.g.retried - s0.g.retried}, waiting ${s1.g.waiting}`);
	}

	// 6. other nodes by id (in range of the s5 sensor)
	if (want('6')) {
		await stand(A, B, SENSORS.s5, NEAR_Z);
		const s0 = await gateStats(A), l0 = await triggerLog(A.page);
		await sendRaw(B, A.id, [
			{ type: 'nodetrigger', id: 'click1', t: 'NOW', other: 'player' },
			{ type: 'nodetrigger', id: 'hb1#press:start', t: 'NOW', other: 'player' },
			{ type: 'nodetrigger', id: 'count-s5', t: 'NOW', other: 'player' },
			{ type: 'nodetrigger', id: 'collect-gemS', t: 'NOW', other: 'player' },
			{ type: 'nodetrigger', id: 'no-such-node', t: 'NOW', other: 'player' },
			{ type: 'nodetrigger', id: 'oe-s5', t: 'NOW', other: ids.gem }
		]);
		await jiggleWait(B, SENSORS.s5, NEAR_Z, 1500);
		const s1 = await gateStats(A), l1 = await triggerLog(A.page);
		const why = { 'node-type': dr(s0, s1, 'node-type'), 'node-id': dr(s0, s1, 'node-id'), 'unknown-node': dr(s0, s1, 'unknown-node'), 'not-the-player': dr(s0, s1, 'not-the-player') };
		row('6 other nodes by id', l0 === l1 && why['node-type'] === 3 && why['node-id'] === 1 && why['unknown-node'] === 1 && why['not-the-player'] === 1 && s1.g.admitted === s0.g.admitted, `trigger log ${l0 === l1 ? 'unchanged' : 'CHANGED'}; refusals ${JSON.stringify(why)} (want node-type 3: click, Counter, kit action; node-id 1: #press:; unknown-node 1; not-the-player 1), admitted +${s1.g.admitted - s0.g.admitted}`);
	}

	// 7. flood
	if (want('7')) {
		const [gx] = GEMS.gemX;
		const fx = 18.5; // in range of gemX (1.49 m) and of sX's box (1.1 m)
		await stand(A, B, fx, NEAR_Z);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		const probe = (on) =>
			A.page.evaluate((on) => {
				const w = /** @type {any} */ (window);
				if (on) {
					const p = (w.__fp = { worst: 0, frames: 0, long: 0, on: true, last: performance.now() });
					const tick = () => {
						if (!p.on) return;
						const t = performance.now();
						p.worst = Math.max(p.worst, t - p.last);
						p.last = t;
						p.frames++;
						requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
					try {
						p.obs = new PerformanceObserver((l) => {
							for (const e of l.getEntries()) p.long = Math.max(p.long, e.duration);
						});
						p.obs.observe({ type: 'longtask' });
					} catch {}
					return null;
				}
				const p = w.__fp;
				p.on = false;
				p.obs?.disconnect();
				return { worst: Math.round(p.worst), frames: p.frames, long: Math.round(p.long) };
			}, on);
		await probe(true);
		await B.page.waitForTimeout(2500);
		const base = await probe(false);
		// the quiet 2.5 s can outlast the 2 s a pose stays fresh on a loaded machine: the premise of this row is a
		// viewer IN RANGE WITH A FRESH POSE, so it is re-made right before the flood
		await stand(A, B, fx, NEAR_Z);
		await probe(true);
		const sent = await B.page.evaluate(
			async ([aid, gem]) => {
				const s = window.__tp.test.v1;
				/** @type {any} */ let p, cam;
				s.peers.subscribe((v) => (p = v))();
				s.playerCam.subscribe((c) => (cam = c))();
				const c = p.connections[aid];
				const send = c.__origSend ?? c.send.bind(c);
				let n = 0;
				const t0 = performance.now();
				for (let k = 0; k < 4; k++) {
					const now = (s.sessionClock.sessionNow() % 86400000) / 1000;
					for (let i = 0; i < 500; i++) {
						send({ type: 'kitreq', rid: `e2e:flood:${k}:${i}`, piece: 'pickups', op: 'collect', args: [gem] });
						send({ type: 'nodetrigger', id: 'oe-sX', t: now + i * 1e-5, other: 'player' });
						n += 2;
					}
					cam.position.x += k % 2 ? 0.01 : -0.01; // keeps a pose landing
					cam.updateMatrixWorld(true);
					await Promise.resolve();
				}
				return { n, ms: Math.round(performance.now() - t0) };
			},
			[A.id, ids.gemX]
		);
		await A.page.waitForTimeout(2500);
		const fl = await probe(false);
		const s1 = await gateStats(A), a1 = await view(A.page, ids);
		const bText = await B.page.evaluate(() => /very fast/i.test(document.body.textContent || ''));
		// the bucket refills (normal: 600 burst, 120/s): then an honest touch of a fresh gem and a fresh sensor
		await B.page.waitForTimeout(6000);
		const a2 = await view(A.page, ids);
		await walk(B, GEMS.gemH[0]);
		await until(() => view(A.page, ids), (v) => v.taken.gemH === B.id, 8000);
		await walk(B, SENSORS.sH);
		await until(() => view(A.page, ids), (v) => (v.count.sH ?? 0) > (a2.count.sH ?? 0), 8000);
		const a3 = await view(A.page, ids);
		// budget: on this headless box a frame is ~250 ms; the bound is the quiet worst frame + 1 s, and no task over 1 s
		const budget = base.worst + 1000;
		const frames = fl.worst <= budget && fl.long <= 1000;
		const one = a1.taken.gemX === B.id && a1.score - a0.score === 1 && (a1.count.sX ?? 0) - (a0.count.sX ?? 0) === 1;
		const rate = dr(s0, s1, 'over-rate') > 0 && s1.r.refused > s0.r.refused;
		const later = a3.taken.gemH === B.id && (a3.count.sH ?? 0) - (a2.count.sH ?? 0) === 1;
		console.log(`   REPORT flood host frames: quiet worst ${base.worst} ms (${base.frames} frames/2.5 s), flood worst ${fl.worst} ms, longest task ${fl.long} ms (${fl.frames} frames); budget ${budget} ms`);
		row('7 flood', one && rate && frames && later && !bText,
			`${sent.n} sent in ${sent.ms} ms; gemX ${a1.taken.gemX === B.id ? 'taken by B' : a1.taken.gemX}, score +${a1.score - a0.score}, counter +${(a1.count.sX ?? 0) - (a0.count.sX ?? 0)}; asked +${s1.g.asked - s0.g.asked}, admitted +${s1.g.admitted - s0.g.admitted}, over-rate +${dr(s0, s1, 'over-rate')}, already-inside +${dr(s0, s1, 'already-inside')}, bucket ok +${s1.r.ok - s0.r.ok} refused +${s1.r.refused - s0.r.refused}; host worst frame ${fl.worst} ms (<= ${budget}), longest task ${fl.long} ms (<= 1000); later honest gemH ${a3.taken.gemH === B.id ? 'taken' : a3.taken.gemH}, sensor +${(a3.count.sH ?? 0) - (a2.count.sH ?? 0)}; B shown a "very fast" sentence: ${bText}`);
	}

	// 10. still a viewer (in Play)
	if (want('10')) {
		const scene = () =>
			A.page.evaluate(() => {
				const s = window.__tp.test.v1;
				/** @type {any} */ let g, fg, gs, pv;
				s.objectsGroup.subscribe((v) => (g = v))();
				s.flowGraphs.subscribe((v) => (fg = v))();
				s.gameState.gameState.subscribe((v) => (gs = v))();
				s.peerVars.peerVarsRemote?.subscribe((v) => (pv = v))();
				const objs = g.children.map((o) => o.uuid + '@' + o.position.toArray().map((n) => n.toFixed(2)).join(',')).sort();
				const graph = JSON.stringify(Object.fromEntries(Object.entries(fg).map(([k, v]) => [k, (/** @type {any} */ (v)).nodes.map((n) => [n.id, n.data])])));
				return { objs: objs.join('|'), n: objs.length, graph, vars: JSON.stringify(gs?.vars ?? {}), peer: JSON.stringify(pv ?? {}) };
			});
		const x0 = await scene();
		await sendRaw(B, A.id, [
			{ type: 'move', uuid: ids.dummy, pos: [0, 9, 0], rot: [0, 0, 0], scale: [1, 1, 1] },
			{ type: 'transformset', uuid: ids.dummy, pos: [0, 9, 0], rot: [0, 0, 0], scale: [1, 1, 1] },
			{ type: 'object', made: true, element: { metadata: { version: 4.7, type: 'Object', generator: 'Object3D.toJSON' }, geometries: [{ uuid: '00000000-e2e0-4000-8000-000000000002', type: 'BoxGeometry', width: 3, height: 3, depth: 3 }], materials: [{ uuid: '00000000-e2e0-4000-8000-000000000003', type: 'MeshStandardMaterial', color: 16777215 }], object: { uuid: '00000000-e2e0-4000-8000-000000000001', type: 'Mesh', name: 'Box', layers: 1, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], geometry: '00000000-e2e0-4000-8000-000000000002', material: '00000000-e2e0-4000-8000-000000000003' } } },
			{ type: 'delete', uuid: ids.dummy2 },
			{ type: 'nodedata', id: 'count-s1', data: { label: 'Counter', op: 'up', step: 100 }, graphId: 'scene' },
			{ type: 'gamevarop', rid: 'e2e:gv:1', name: 'hacked', op: 'set', value: 42 },
			{ type: 'peervars', peerId: B.id, vars: { hacked: 99 }, at: Date.now() },
			{ type: 'clearscene', peerId: B.id }
		]);
		await A.page.waitForTimeout(2500);
		const x1 = await scene();
		const same = (/** @type {string} */ k) => (/** @type {any} */ (x0))[k] === (/** @type {any} */ (x1))[k];
		row('10 still a viewer in Play', same('objs') && same('graph') && same('vars') && same('peer'), `objects ${x0.n} -> ${x1.n} ${same('objs') ? 'unchanged' : 'CHANGED'}, graph ${same('graph') ? 'unchanged' : 'CHANGED'}, game vars ${same('vars') ? 'unchanged' : 'CHANGED ' + x1.vars}, B's peer vars on the host ${same('peer') ? 'unchanged' : 'CHANGED ' + x1.peer}`);
	}

	// 11. pose jump, then touch (ruling Q4: admitted)
	if (want('11')) {
		const [gx] = GEMS.gemJ;
		await stand(A, B, gx, 17);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		await place(B.page, gx, -3); // one jump onto the gem: B's own touch asks for it
		await until(() => view(A.page, ids), (v) => v.taken.gemJ === B.id, 12000);
		await until(() => view(B.page, ids), (v) => v.taken.gemJ === B.id, 6000);
		const a1 = await view(A.page, ids), b1 = await view(B.page, ids);
		const s1 = await gateStats(A);
		row('11 pose jump then touch', a1.taken.gemJ === B.id && b1.taken.gemJ === B.id && a1.score - a0.score === 1, `host ${a1.taken.gemJ === B.id ? 'taken by B' : a1.taken.gemJ}, B ${b1.taken.gemJ === B.id ? 'taken by me' : b1.taken.gemJ}, score +${a1.score - a0.score}; far-pickup +${dr(s0, s1, 'far-pickup')} before the admit (the kit re-sends)`);
		await goTo(B, gx, 3);
	}

	// 8. replay after Stop, and after Play again
	if (want('8')) {
		await B.page.evaluate(() => (/** @type {any} */ (window).__rec = []));
		const [gx] = GEMS.gem8;
		const a0 = await view(A.page, ids);
		await walk(B, gx);
		await until(() => view(A.page, ids), (v) => v.taken.gem8 === B.id, 8000);
		const a1g = await view(A.page, ids);
		await walk(B, SENSORS.s8);
		await until(() => view(A.page, ids), (v) => (v.count.s8 ?? 0) > (a0.count.s8 ?? 0), 8000);
		const a1 = await view(A.page, ids);
		const rec = await B.page.evaluate(() => /** @type {any} */ (window).__rec);
		const kit = rec.filter((m) => m.type === 'kitreq' && m.args?.[0] === ids.gem8);
		const enters = rec.filter((m) => m.type === 'nodetrigger' && m.id === 'oe-s8');
		const honest = a1g.score - a0.score === 5 && (a1.count.s8 ?? 0) - (a0.count.s8 ?? 0) === 1 && kit.length > 0 && enters.length > 0;
		await goTo(B, gx, 3);
		await B.page.waitForTimeout(3500); // gem8 comes back (respawn 2 s): a replay that got through would take it again
		const replay = async () => {
			await stand(A, B, gx, NEAR_Z);
			await sendRaw(B, A.id, kit);
			await stand(A, B, SENSORS.s8, NEAR_Z);
			await sendRaw(B, A.id, enters);
			await jiggleWait(B, SENSORS.s8, NEAR_Z, 1500);
		};
		await stop(A);
		const s2 = await gateStats(A), a2 = await view(A.page, ids);
		await replay();
		const s3 = await gateStats(A), a3 = await view(A.page, ids);
		await play(A);
		const s4 = await gateStats(A), a4 = await view(A.page, ids);
		await replay();
		const s5 = await gateStats(A), a5 = await view(A.page, ids);
		const stopped = !a3.taken.gem8 && a3.score === a2.score && a3.count.s8 === a2.count.s8 && s3.g.asked === s2.g.asked;
		const again = !a5.taken.gem8 && a5.score === a4.score && a5.count.s8 === a4.count.s8 && s5.g.admitted === s4.g.admitted && dr(s4, s5, 'replayed-rid') >= 1 && dr(s4, s5, 'old-stamp') >= 1;
		row('8 replay after Stop and after Play again', honest && !a2.taken.gem8 && stopped && again,
			`recorded ${kit.length} collect(s) + ${enters.length} enter(s) (honest: gem8 score +${a1g.score - a0.score}, counter +${(a1.count.s8 ?? 0) - (a0.count.s8 ?? 0)}); gem8 back before the replay ${!a2.taken.gem8}; host stopped: taken ${a3.taken.gem8}, score +${a3.score - a2.score}, counter +${a3.count.s8 - a2.count.s8}, gate asked +${s3.g.asked - s2.g.asked}; Play again: taken ${a5.taken.gem8}, score +${a5.score - a4.score}, counter +${a5.count.s8 - a4.count.s8}, admitted +${s5.g.admitted - s4.g.admitted}, replayed-rid +${dr(s4, s5, 'replayed-rid')}, old-stamp +${dr(s4, s5, 'old-stamp')}`);
	}

	// 9. host out of Play
	if (want('9')) {
		await stop(A);
		const s0 = await gateStats(A), a0 = await view(A.page, ids);
		await stand(A, B, GEMS.gemO[0], NEAR_Z);
		await sendRaw(B, A.id, [{ type: 'kitreq', rid: 'e2e:out:1', piece: 'pickups', op: 'collect', args: [ids.gemO] }]);
		await stand(A, B, SENSORS.sO, NEAR_Z);
		await sendRaw(B, A.id, [{ type: 'nodetrigger', id: 'oe-sO', t: 'NOW', other: 'player' }]);
		await jiggleWait(B, SENSORS.sO, NEAR_Z, 1500);
		const s1 = await gateStats(A), a1 = await view(A.page, ids);
		const locked = await A.page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
		row('9 host out of Play', locked !== true && !a1.taken.gemO && (a1.count.sO ?? 0) === (a0.count.sO ?? 0) && a1.score === a0.score && JSON.stringify(s1.g) === JSON.stringify(s0.g),
			`host locked ${locked}, gate open ${s1.g.open}; gemO ${a1.taken.gemO}, counter +${(a1.count.sO ?? 0) - (a0.count.sO ?? 0)}, score +${a1.score - a0.score}; gate stats ${JSON.stringify(s1.g) === JSON.stringify(s0.g) ? 'unchanged' : 'CHANGED asked +' + (s1.g.asked - s0.g.asked)}`);
		await play(A);
	}

	// Q2. host + viewer + a third editor, all in Play
	if (want('Q2')) {
		const C = await h.setupPageQuiet(browser, 'C', [A, B], opts('C'));
		await joinInPlay(C, 'Editor access');
		const roleC = await roleOf(A, C.id), roleBonC = await roleOf(C, B.id);
		const deadline = Date.now() + 60000;
		const linked = () => C.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(!!p?.connections?.[id]?.open))()), B.id);
		while (Date.now() < deadline && !(await linked())) await C.page.waitForTimeout(1000);
		const cb = await linked();
		await play(C);
		const sc0 = await gateStats(C), sa0 = await gateStats(A);
		const v0 = { A: await view(A.page, ids), B: await view(B.page, ids), C: await view(C.page, ids) };
		await walk(B, GEMS.gemQ[0]);
		await walk(B, SENSORS.sQ);
		await until(() => view(C.page, ids), (v) => v.taken.gemQ === B.id && (v.count.sQ ?? 0) > (v0.C.count.sQ ?? 0), 10000);
		await until(() => view(A.page, ids), (v) => v.taken.gemQ === B.id && (v.count.sQ ?? 0) > (v0.A.count.sQ ?? 0), 10000);
		const v1 = { A: await view(A.page, ids), B: await view(B.page, ids), C: await view(C.page, ids) };
		const sc1 = await gateStats(C), sa1 = await gateStats(A);
		const why = (/** @type {any} */ x, /** @type {any} */ y) => JSON.stringify(Object.fromEntries(Object.keys(y.g.refusals).map((k) => [k, dr(x, y, k)]).filter(([, n]) => n)));
		const d = (/** @type {'A'|'B'|'C'} */ k) => (v1[k].count.sQ ?? 0) - (v0[k].count.sQ ?? 0);
		const agree = ['A', 'B', 'C'].every((k) => v1[k].taken.gemQ === B.id && d(k) === 1) && v1.A.score === v1.B.score && v1.A.score === v1.C.score && v1.A.players[B.id] === v1.C.players[B.id];
		row('Q2 host + viewer + editor in Play agree', roleC === 'editor' && agree,
			`C is ${roleC} (B on C: ${roleBonC}, C-B link ${cb}); gemQ by B on A ${v1.A.taken.gemQ === B.id} B ${v1.B.taken.gemQ === B.id} C ${v1.C.taken.gemQ === B.id}; counter +${d('A')}/+${d('B')}/+${d('C')}; score ${v1.A.score}/${v1.B.score}/${v1.C.score}; gates admitted A +${sa1.g.admitted - sa0.g.admitted} C +${sc1.g.admitted - sc0.g.admitted}, refused A ${why(sa0, sa1)} C ${why(sc0, sc1)}`);
		h.check(h.pageErrors(C).length === 0, 'no page error on C');
	}

	// 12. what visitors may click: only an editor says it (last: B becomes an editor here)
	if (want('12')) {
		const rules = () =>
			A.page.evaluate(([plain, marked]) => {
				const s = window.__tp.test.v1;
				/** @type {any} */ let g, t;
				s.objectsGroup.subscribe((v) => (g = v))();
				s.flowTriggers.subscribe((v) => (t = v))();
				const of = (/** @type {string} */ u) => g.getObjectByProperty('uuid', u)?.userData.visitorClick ?? null;
				return { game: s.scenePhysics.scenePhysicsState().play?.visitors ?? null, mark: of(plain), marked: of(marked), click: t?.click1?.lastT ?? null };
			}, [ids.dummy, ids.gemO]);
		// neither thing may be held by the host: an edit of a thing it has selected is refused for that reason, and a refused
		// viewer would prove nothing (the last box made stays selected)
		const held = await A.page.evaluate(() => {
			/** @type {any} */ let v;
			window.__tp.test.v1.selectedObjects.subscribe((/** @type {any} */ x) => (v = x))();
			return [...(v ?? [])].map((o) => o?.uuid ?? o);
		});
		console.log(`   REPORT the host has selected: ${JSON.stringify(held)} (Dummy2 = ${ids.dummy2})`);
		h.check(!held.includes(ids.dummy) && !held.includes(ids.gemO), 'premise: the host holds neither of the two things of row 12');
		// one thing the maker marked, so the viewer's click is tried on a marked thing and its `null` has a mark to take away
		await A.page.evaluate((u) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			g.getObjectByProperty('uuid', u).userData.visitorClick = { v: 1, once: true };
		}, ids.gemO);
		const said = async () => {
			const rule = await A.page.evaluate(() => {
				const s = window.__tp.test.v1, state = JSON.parse(JSON.stringify(s.scenePhysics.scenePhysicsState()));
				return { ...state, type: 'scenephysics', play: { ...state.play, visitors: { v: 1, mode: 'marked', reach: 20, wait: 0.2 } }, changedAt: s.sessionClock.sessionNow() + 1 };
			});
			await sendRaw(B, A.id, [
				rule,
				{ type: 'objectparams', parameter: 'visitorClick', uuid: ids.dummy, visitorClick: { v: 1 } },
				{ type: 'objectparams', parameter: 'visitorClick', uuid: ids.gemO, visitorClick: null }
			]);
			await A.page.waitForTimeout(2000);
		};
		const r0 = await rules();
		await said();
		await sendRaw(B, A.id, [{ type: 'nodetrigger', id: 'click1', t: 'NOW', other: 'player', obj: ids.gemO }]);
		await A.page.waitForTimeout(1000);
		const r1 = await rules();
		row('12 a viewer sets no rule for clicks and cannot click', r0.game === null && r0.marked?.once === true && JSON.stringify(r1) === JSON.stringify(r0), `host before ${JSON.stringify(r0)}, after ${JSON.stringify(r1)}`);
		await A.page.evaluate((id) => {
			/** @type {any} */ let ri;
			window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
			ri.setRole(id, 'editor');
		}, B.id);
		await until(() => roleOf(A, B.id), (v) => v === 'editor', 10000);
		await said();
		const r2 = await rules();
		row('12b the same person as an editor sets both', r2.game?.mode === 'marked' && JSON.stringify(r2.mark) === '{"v":1}' && r2.marked === null, `role ${await roleOf(A, B.id)}, host ${JSON.stringify(r2)}`);
	}

	for (const P of [A, B]) h.check(h.pageErrors(P).length === 0, `no page error on ${P.id}`);
	const fin = await gateStats(A);
	console.log(`   REPORT host gate stats: ${JSON.stringify(fin)}`);
	console.log(`\n=== ROWS ${results.filter((r) => r.ok).length}/${results.length} ===`);
	await h.finish(browser);
});
