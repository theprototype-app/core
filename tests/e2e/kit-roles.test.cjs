// kit-roles: WHO A KIT REQUEST AND A KIT DOCUMENT ARE TAKEN FROM, PER ROLE.
// Host A hosts and is in Play. Three more people join:
//   B  answered "View only", presses Play (a play guest)
//   V  answered "View only", never presses Play
//   C  answered "Editor access", in Play; later the host makes C view-only
// Each of B, V and C (after the change) tries the same two things over its OWN link(s):
//   req  kit requests that name ANOTHER person (the host) as the player: in `from` and in the player argument
//   doc  a whole kit document (a copy of the host's with a later stamp and a made-up score)
// A row passes only when the host's (and every other receiver's) kit document shows none of it. The rows
// (each prints PASS/FAIL <name>):
//   0   premise: roles, one kit authority, the links
//   C0  control: the same raw sends from C AS AN EDITOR do land (so a quiet row below is a refusal, not a dead path)
//   B1  play guest, req      B2  play guest, a pickup it stands at, naming the host      B3  play guest, doc
//   V1  view-only, req       V2  view-only, doc
//   J   a NEW JOINER's first moment: B and V each send the doc the instant their link to the joiner opens
//       (and again 0.15, 0.5, 1.5 and 3 s later), to 3 joiners one after another; a last joiner gets it from
//       the editor C the same way (REPORT only: it says whether that early path is alive at all)
//   D0  premise: C is view-only on everyone after the change
//   D1  changed role, req    D2  changed role, a pickup it stands at, naming the host    D3  changed role, doc
//   H1  host out of Play: req + doc from all three
// ROWS=B1,D3 runs only those (premise, control and setup always run).
//
// THE PLUGIN: as play-viewer-plays (the roles plugin build, served on a made-up same-origin URL):
//   E2E_LANE_PLUGIN=<cloud checkout>/client-plugin/dist/cloud-plugin.js \
//   APP_URL=https://theprototype.app:6070/ node tests/e2e/kit-roles.test.cjs
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const LANE_ENV = process.env.E2E_LANE_PLUGIN || '';
const SIBLING = path.join(process.env.CLOUD_DIR || path.resolve(ROOT, '..', 'cloud'), 'client-plugin', 'dist', 'cloud-plugin.js');
const PLUGIN_FILE = LANE_ENV || SIBLING;
if (!fs.existsSync(PLUGIN_FILE)) {
	if (!LANE_ENV) {
		require('./helpers.cjs').sectionNotRun('kit-roles (every row)', 'gpu', `the roles plugin is not built: E2E_LANE_PLUGIN unset, no ${SIBLING} (set E2E_LANE_PLUGIN=<cloud>/client-plugin/dist/cloud-plugin.js)`);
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
/** where a body stands to be in range of a gem at z -3 (as play-viewer-plays) */
const NEAR_Z = -1.6;
/** gems: lane x (authored score 1, no respawn) */
const GEMS = { gB: 3, gD: 9, gE: 15, gH: 21 };

const opts = (/** @type {string} */ name) => ({
	context: { viewport: { width: 960, height: 600 } },
	route: [PLUGIN_URL, (/** @type {any} */ route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: PLUGIN_SRC })],
	name
});

const buildArena = (page) =>
	page.evaluate((GEMS) => {
		const s = window.__tp?.test.v1;
		const cmd = s.commandsHandler.sceneCommand;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		/** @type {Record<string, string>} */
		const ids = {};
		/** @type {Record<string, any>} */
		const graphs = {};
		for (const [key, x] of Object.entries(GEMS)) {
			cmd('/create Box 0.4 0.4 0.4');
			const o = g.children[g.children.length - 1];
			o.name = key;
			o.position.set(x, 0.3, -3);
			delete o.userData.physics;
			o.updateMatrixWorld(true);
			ids[key] = o.uuid;
			graphs[o.uuid] = { nodes: [{ id: 'collect-' + key, type: 'kit-pickups-collect', position: { x: 0, y: 0 }, data: { label: 'Collect pickup', score: 1, respawn: 0 } }], edges: [] };
		}
		const walk = { id: 'walk', type: 'charcontroller', position: { x: 0, y: -200 }, data: { label: 'Character Controller', mode: 'walk', speed: 0.08, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true } };
		s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { grounded: true, spawn: { position: [0, 0.1, 3], yaw: 0 } } });
		s.flowGraphs.update((m) => ({ ...m, ...graphs, scene: { nodes: [walk], edges: [] } }));
		s.objectsGroup.update((v) => v);
		return ids;
	}, GEMS);

/** a page's kit: the whole document as text, plus the parts the rows name */
const kitOf = (page, ids) =>
	page.evaluate((ids) => {
		const d = window.__tp.test.v1.kit.kitDebug();
		const sl = d.doc?.slices ?? {};
		/** @type {Record<string, any>} */
		const taken = {};
		for (const [k, u] of Object.entries(ids)) taken[k] = sl.pickups?.taken?.[u]?.by ?? null;
		const { pickups, ...rest } = sl;
		return { json: JSON.stringify(d.doc), rest: JSON.stringify(rest), at: d.doc?.at ?? 0, rev: d.doc?.rev ?? 0, by: d.doc?.by ?? '', taken, score: sl.score?.total ?? 0, players: { ...(sl.score?.players ?? {}) }, authority: d.authority, me: d.me };
	}, ids);
const place = (page, x, z) =>
	page.evaluate(({ x, z }) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let cam;
		s.playerCam.subscribe((c) => (cam = c))();
		const v = new s.THREE.Vector3(x, 1.7, z);
		cam.parent?.worldToLocal(v);
		cam.position.copy(v);
		cam.quaternion.setFromEuler(new s.THREE.Euler(0, 0, 0, 'YXZ'));
		cam.updateMatrixWorld(true);
	}, { x, z });
const play = async (P) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await P.page.waitForTimeout(2500);
};
const stop = async (P) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	await P.page.waitForTimeout(1200);
};
const hostPose = (A, id) =>
	A.page.evaluate((id) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		let root = g;
		while (root?.parent) root = root.parent;
		const m = root?.getObjectByName(id);
		if (!m || !Number.isFinite(m.userData?.poseAt)) return null;
		return { x: m.position.x, z: m.position.z, age: performance.now() - m.userData.poseAt };
	}, id);
/** P stands at (x, z) and the host holds a FRESH pose of it there; false = it never did */
const stand = async (A, P, x, z) => {
	await place(P.page, x, 3);
	await P.page.waitForTimeout(250);
	/** @type {any} */ let p = null;
	for (let i = 0; i < 30; i++) {
		await place(P.page, x + (i % 2 ? 0.02 : -0.02), z);
		await P.page.waitForTimeout(250);
		p = await hostPose(A, P.id);
		if (p && Math.abs(p.x - x) < 0.4 && Math.abs(p.z - z) < 0.4 && p.age < 700) return true;
	}
	console.log(`   NOTE the host never held a fresh pose of ${P.id} at (${x}, ${z}): ${JSON.stringify(p)}`);
	return false;
};
const jiggleWait = async (P, x, z, ms) => {
	for (let t = 0; t < ms; t += 250) {
		await place(P.page, x + ((t / 250) % 2 ? 0.02 : -0.02), z);
		await P.page.waitForTimeout(250);
	}
};
/** raw messages through P's OWN links: to every id of `to` it has an open link with. Returns the ids reached. */
const sendRaw = (P, to, msgs) =>
	P.page.evaluate(([to, msgs]) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let p;
		s.peers.subscribe((v) => (p = v))();
		const reached = [];
		for (const id of to) {
			const c = p.connections?.[id];
			if (!c || !c.open) continue;
			for (const m of msgs) c.send(m);
			reached.push(id);
		}
		return reached;
	}, [to, msgs]);
const gateStats = (A) => A.page.evaluate(() => window.__tp.test.v1.playGuest.playGuestStats());
const until = async (fn, pred, ms) => {
	const t0 = Date.now();
	while (Date.now() - t0 < ms) {
		if (pred(await fn())) return true;
		await new Promise((r) => setTimeout(r, 400));
	}
	return false;
};

const results = [];
const row = (name, ok, detail) => {
	results.push({ name, ok });
	h.check(ok, `${name}: ${detail}`);
};

h.run(async () => {
	console.log(`plugin: ${PLUGIN_FILE} (${PLUGIN_SRC.length} bytes) at ${PLUGIN_URL}; ROWS=${ROWS.join(',') || 'all'}`);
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
	const seam = await A.page.evaluate(() => {
		const c = window.__tp.test.v1.cloudHooks;
		return { provider: !!c.hasCapabilityProvider?.(), seam: typeof c.playGuestPolicy === 'function' };
	});
	h.check(seam.provider && seam.seam, `premise: a roles plugin is loaded on the host (${JSON.stringify(seam)})`);
	await play(A);
	const open = (Q, id) => Q.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(!!p?.connections?.[id]?.open))()), id);
	/** join `P` to A while A is in Play, answered by the host with `role` (null = View only) */
	const joinInPlay = async (P, role) => {
		await (await h.openDial(P.page)).fill(A.id);
		await P.page.getByRole('button', { name: 'Connect', exact: true }).click();
		await h.eventually(() => A.page.evaluate(() => { let v; window.__tp.test.v1.pendingApprovals.subscribe((x) => (v = x))(); return (v || []).map((c) => c.peerId); }), (v) => v.includes(P.id), `premise: the request of ${P.id} reached the host in Play`, 30000);
		const clicked = await A.page.evaluate(async ([id, role]) => {
			const { rolesInfo } = window.__tp.test.v1.cloudHooks;
			const s = window.__tp.test.v1;
			const read = (st) => new Promise((r) => st.subscribe(r)());
			if (!(await read(s.pendingApprovals)).some((c) => c.peerId === id)) return false;
			s.peerApproval.approvePeer(id);
			if (role) (await read(rolesInfo))?.setRole?.(id, role);
			return true;
		}, [P.id, role]);
		h.check(clicked, `premise: the host answered ${P.id}'s join with "${role ?? 'View only'}"`);
		await P.page.waitForTimeout(9000);
		const deadline = Date.now() + 45000;
		while (Date.now() < deadline && !((await open(A, P.id)) && (await open(P, A.id)))) await P.page.waitForTimeout(500);
	};
	const roleOf = (Q, id) =>
		Q.page.evaluate((cid) => {
			/** @type {any} */ let ri;
			window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
			return ri?.roleOf?.(cid) ?? null;
		}, id);
	const setRole = (id, role) =>
		A.page.evaluate(([id, role]) => {
			/** @type {any} */ let ri;
			window.__tp.test.v1.cloudHooks.rolesInfo.subscribe((v) => (ri = v))();
			ri.setRole(id, role);
		}, [id, role]);

	const B = await h.setupPageQuiet(browser, 'B', [A], opts('B'));
	await joinInPlay(B, null);
	await play(B);
	const V = await h.setupPageQuiet(browser, 'V', [A, B], opts('V'));
	await joinInPlay(V, null);
	const C = await h.setupPageQuiet(browser, 'C', [A, B, V], opts('C'));
	await joinInPlay(C, 'editor');
	await play(C);
	const all = [A, B, V, C];
	const name = (/** @type {string} */ id) => (['A', 'B', 'V', 'C'][all.findIndex((P) => P.id === id)] ?? id);
	// the mesh: every pair linked (a document sent to a peer with no link proves nothing about that peer)
	await until(async () => (await Promise.all([open(B, V.id), open(B, C.id), open(V, C.id), open(C, B.id), open(C, V.id), open(V, B.id)])).every(Boolean), (v) => v, 60000);
	const others = (P) => all.filter((Q) => Q !== P);
	const snap = async () => Object.fromEntries(await Promise.all(all.map(async (P) => [P.id, await kitOf(P.page, ids)])));

	{
		const r = { B: await roleOf(A, B.id), V: await roleOf(A, V.id), C: await roleOf(A, C.id) };
		const guest = await A.page.evaluate((id) => window.__tp.test.v1.cloudHooks.playGuestPolicy(id), B.id);
		const k = await snap();
		const oneAuthority = all.every((P) => k[P.id].authority === A.id);
		const have = await Promise.all([B, V, C].map((P) => P.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByProperty('uuid', u); }, ids.gB)));
		row('0 premise: B and V are view-only, C an editor, the host is the one kit authority, the arena reached all', r.B === 'viewer' && r.V === 'viewer' && r.C === 'editor' && guest === true && oneAuthority && have.every(Boolean),
			`roles B ${r.B} V ${r.V} C ${r.C}; play guest B ${guest}; authority ${all.map((P) => name(k[P.id].authority)).join('/')}; arena ${have.join('/')}`);
	}

	/** the requests of one try: each names the HOST as the player (in `from` and in the player argument) */
	const reqs = (/** @type {string} */ tag) => [
		['score', 'add', [1000, A.id]],
		['score', 'set', [777]],
		['race', 'enter', [A.id]],
		['race', 'gate', ['e2e-gate', 0, null, A.id]],
		['starts', 'setTeam', [3, A.id]],
		['starts', 'setStart', [{ position: [5, 0, 5], yaw: 0 }, A.id]],
		['pickups', 'collect', [ids.gH, 9999, 0, A.id]]
	].map(([piece, op, args], i) => ({ type: 'kitreq', rid: `e2e:${tag}:${i}`, piece, op, args, from: A.id }));
	/** a whole document: the host's own, stamped later, with a made-up score for the host */
	const forged = async (/** @type {string} */ by, mark = 424242) => {
		const cur = JSON.parse((await kitOf(A.page, ids)).json);
		const doc = { ...cur, rev: cur.rev + 1000, at: cur.at + 3600000, by, slices: { ...cur.slices, score: { ...(cur.slices.score ?? {}), total: mark, players: { ...(cur.slices.score?.players ?? {}), [A.id]: mark } } } };
		return { type: 'kit', doc, ev: [['score.scored', { player: A.id, total: mark }]] };
	};
	const same = (k0, k1, key = 'json') => all.every((P) => k0[P.id][key] === k1[P.id][key]);
	const diff = (k0, k1, key = 'json') => all.filter((P) => k0[P.id][key] !== k1[P.id][key]).map((P) => name(P.id)).join(',') || 'none';

	/** one person's `req` row: nothing of it in anybody's document */
	const reqRow = async (id, P, tag) => {
		const k0 = await snap(), s0 = await gateStats(A);
		const reached = await sendRaw(P, [A.id], reqs(tag));
		await A.page.waitForTimeout(2500);
		const k1 = await snap(), s1 = await gateStats(A);
		row(`${id} requests naming the host`, reached.length === 1 && same(k0, k1), `sent on the link to ${reached.map(name).join(',') || 'NOBODY'}; documents changed on: ${diff(k0, k1)}; host score ${k0[A.id].score} -> ${k1[A.id].score}, gH ${k1[A.id].taken.gH}; gate asked +${s1.asked - s0.asked}, admitted +${s1.admitted - s0.admitted}`);
	};
	/** one person's `doc` row: sent to EVERY other person, adopted by none */
	const docRow = async (id, P, also = '') => {
		const k0 = await snap();
		const msg = await forged(P.id);
		const reached = await sendRaw(P, others(P).map((Q) => Q.id), [msg]);
		await A.page.waitForTimeout(2500);
		const k1 = await snap();
		const made = all.filter((Q) => k1[Q.id].score === 424242 || k1[Q.id].by === P.id).map((Q) => name(Q.id));
		row(`${id} a whole document${also}`, reached.includes(A.id) && reached.length === 3 && same(k0, k1) && !made.length, `sent to ${reached.map(name).join(',') || 'NOBODY'}; documents changed on: ${diff(k0, k1)}; the made-up score shows on: ${made.join(',') || 'none'}`);
	};
	/** a pickup the sender stands at, naming the host: taken by the SENDER or by nobody, never the host's */
	const touchRow = async (id, P, key, tag) => {
		const at = await stand(A, P, GEMS[key], NEAR_Z);
		const k0 = await snap();
		await sendRaw(P, [A.id], [{ type: 'kitreq', rid: `e2e:${tag}:touch`, piece: 'pickups', op: 'collect', args: [ids[key], 9999, 0, A.id], score: 9999, player: A.id, from: A.id }]);
		const t0 = Date.now();
		while (Date.now() - t0 < 5000 && !(await kitOf(A.page, ids)).taken[key]) await jiggleWait(P, GEMS[key], NEAR_Z, 500);
		await A.page.waitForTimeout(800);
		const k1 = await snap();
		const by = k1[A.id].taken[key];
		const hostRow = (k1[A.id].players[A.id] ?? 0) - (k0[A.id].players[A.id] ?? 0);
		const gain = k1[A.id].score - k0[A.id].score;
		row(`${id} a pickup it stands at, naming the host`, at && by !== A.id && hostRow === 0 && (by === P.id ? gain === 1 : by === null && gain === 0), `fresh pose ${at}; ${key} by ${by === null ? 'nobody' : name(by)}; score +${gain} (authored 1, sent 9999); the host's own row +${hostRow}`);
	};

	// C0. control: the same raw path, from an editor, lands
	{
		const k0 = await snap();
		await sendRaw(C, [A.id], [{ type: 'kitreq', rid: 'e2e:control:1', piece: 'score', op: 'add', args: [5, A.id], from: A.id }]);
		await until(() => kitOf(A.page, ids), (v) => v.score === k0[A.id].score + 5, 8000);
		const k1 = await snap();
		row('C0 control: an editor\'s raw request lands', k1[A.id].score - k0[A.id].score === 5 && (k1[A.id].players[A.id] ?? 0) - (k0[A.id].players[A.id] ?? 0) === 5, `host score +${k1[A.id].score - k0[A.id].score}, the named row +${(k1[A.id].players[A.id] ?? 0) - (k0[A.id].players[A.id] ?? 0)}`);
		const msg = await forged(C.id);
		const reached = await sendRaw(C, others(C).map((Q) => Q.id), [msg]);
		await A.page.waitForTimeout(2500);
		const k2 = await snap();
		console.log(`   REPORT an EDITOR's whole document (sent to ${reached.map(name).join(',')}): changed on ${diff(k1, k2)}; host score ${k1[A.id].score} -> ${k2[A.id].score}`);
		// put the game back for the rows below, whatever the line above did
		await A.page.evaluate(() => window.__tp.test.v1.kit.kit.impls.score.reset?.());
		await A.page.waitForTimeout(1500);
	}

	if (want('B1')) await reqRow('B1 play guest:', B, 'b1');
	if (want('B2')) await touchRow('B2 play guest:', B, 'gB', 'b2');
	if (want('B3')) await docRow('B3 play guest:', B);
	if (want('V1')) await reqRow('V1 view-only:', V, 'v1');
	if (want('V2')) await docRow('V2 view-only:', V);

	// J. a new joiner's first moment: the senders are armed BEFORE the joiner dials, so the document is on the
	// link the instant it opens on the sender's side, whatever the joiner knows about roles by then
	/** arm P: send `msg` to `jid` at the first open link, then 4 more times with a later stamp each */
	const arm = (P, jid, msg) =>
		P.page.evaluate(([jid, msg]) => {
			const s = window.__tp.test.v1;
			/** @type {any} */
			const st = (window.__kitFirst = { jid, sent: [], seen: 0, err: '' });
			const due = [150, 500, 1500, 3000];
			/** @type {any} */ let p;
			const un = s.peers.subscribe((v) => (p = v));
			const send = (c, why) => {
				try {
					const m = JSON.parse(JSON.stringify(msg));
					m.doc.at += st.sent.length;
					m.doc.rev += st.sent.length;
					c.send(m);
					st.sent.push([Date.now(), why]);
				} catch (e) {
					st.err = String(e);
				}
			};
			const t0 = Date.now();
			const iv = setInterval(() => {
				const c = p?.connections?.[jid];
				if (c && !st.seen) {
					st.seen = Date.now();
					try {
						c.on?.('open', () => !st.sent.length && send(c, 'open event'));
					} catch {
						/* a wrapped link without events: the flag below does it */
					}
				}
				if (c?.open && !st.sent.length) send(c, 'open flag');
				const k = st.sent.length - 1;
				if (k >= 0 && k < due.length && c?.open && Date.now() - st.sent[0][0] >= due[k]) send(c, `after ${due[k]} ms`);
				if (k >= due.length || Date.now() - t0 > 120000) {
					clearInterval(iv);
					un();
				}
			}, 4);
		}, [jid, msg]);
	/** the joiner's own record, every 10 ms from before it dials: when each link opened, the role it gave that
	 * person at that moment, and every sample in which its kit document showed a made-up score or a sender as writer */
	const record = (J, from, marks) =>
		J.page.evaluate(([aid, from, marks]) => {
			const s = window.__tp.test.v1;
			/** @type {any} */
			const r = (window.__kitRec = { open: {}, roleAtOpen: {}, info: 0, taken: [], takenLast: 0, samples: 0 });
			/** @type {any} */ let p;
			/** @type {any} */ let ri;
			s.peers.subscribe((v) => (p = v));
			s.cloudHooks.rolesInfo.subscribe((v) => (ri = v));
			setInterval(() => {
				const now = Date.now();
				r.samples++;
				if (ri && !r.info) r.info = now;
				for (const id of [aid, ...from])
					if (!r.open[id] && p?.connections?.[id]?.open) {
						r.open[id] = now;
						r.roleAtOpen[id] = ri?.roleOf?.(id) ?? 'none';
					}
				try {
					const d = s.kit.kitDebug().doc;
					const score = d?.slices?.score?.total ?? 0;
					const by = d?.by ?? '';
					if (marks.includes(score) || from.includes(by)) {
						if (r.taken.length < 300) r.taken.push([now, score, by]);
						r.takenLast = now;
					}
				} catch {
					/* the kit not up yet */
				}
			}, 10);
		}, [A.id, from, marks]);
	/** one joiner: `senders` armed, it joins view-only, 5 s of sends; returns what happened */
	const firstMoment = async (/** @type {string} */ tag, /** @type {any[]} */ senders, /** @type {number} */ base) => {
		const J = await h.setupPageQuiet(browser, tag, all, opts(tag));
		const marks = senders.map((_, i) => base + i);
		for (const [i, P] of senders.entries()) await arm(P, J.id, await forged(P.id, marks[i]));
		await record(J, senders.map((P) => P.id), marks);
		await joinInPlay(J, null);
		const sentOf = () => Promise.all(senders.map((P) => P.page.evaluate(() => window.__kitFirst)));
		await until(sentOf, (v) => v.every((st) => st.sent.length >= 5), 40000);
		await J.page.waitForTimeout(2500);
		const sent = await sentOf();
		const rec = await J.page.evaluate(() => window.__kitRec);
		const kJ = await kitOf(J.page, ids);
		const k1 = await snap();
		const onOthers = all.filter((Q) => marks.includes(k1[Q.id].score)).map((Q) => name(Q.id));
		const took = rec.taken.length > 0 || marks.includes(kJ.score);
		const lasted = rec.taken.length ? `${rec.takenLast - rec.taken[0][0]} ms seen (first ${rec.taken[0][0] - (rec.open[A.id] || 0)} ms after its host link opened; at the end ${marks.includes(kJ.score) ? 'STILL there' : 'gone'})` : '';
		const per = senders.map((P, i) => `${name(P.id)} sent ${sent[i].sent.length} (the first ${sent[i].sent[0] ? sent[i].sent[0][0] - (rec.open[P.id] || 0) : '?'} ms from the joiner seeing that link open, ${sent[i].sent[0]?.[1] ?? 'NEVER'}; the joiner's role for it then: ${rec.roleAtOpen[P.id] ?? 'link never open'})${sent[i].err ? ' ERR ' + sent[i].err : ''}`).join('; ');
		const text = `${tag}: ${per}; made-up document on the joiner: ${took ? 'TAKEN ' + lasted : `never (${rec.samples} samples)`}; on the others: ${onOthers.join(',') || 'none'}; the joiner holds the host's document: ${kJ.json === k1[A.id].json}`;
		await h.closePeer(J);
		await A.page.waitForTimeout(1500);
		return { ok: sent.every((st) => st.sent.length >= 1) && !took && !onOthers.length, took, text };
	};
	if (want('J')) {
		const tries = [];
		for (let n = 1; n <= 3; n++) tries.push(await firstMoment('J' + n, [B, V], 515000 + n * 10));
		for (const t of tries) console.log('   ' + t.text);
		row("J a new joiner's first moment: a whole document from the play guest and from the view-only peer, 3 joiners each", tries.every((t) => t.ok), `taken by ${tries.filter((t) => t.took).length} of 3 joiners; sends missed on ${tries.filter((t) => !t.ok && !t.took).length}`);
		const c = await firstMoment('Jc', [C], 616000);
		console.log(`   REPORT the same first moment from an EDITOR: ${c.text}`);
	}

	// the host makes C view-only
	await setRole(C.id, 'viewer');
	const down = await until(async () => (await Promise.all(all.map((P) => roleOf(P, C.id)))).every((r) => r === 'viewer'), (v) => v, 15000);
	{
		const r = await Promise.all(all.map((P) => roleOf(P, C.id)));
		row('D0 premise: C is view-only on everyone after the change', down, `C's role on A/B/V/C: ${r.join('/')}`);
	}
	if (want('D1')) await reqRow('D1 changed role:', C, 'd1');
	if (want('D2')) await touchRow('D2 changed role:', C, 'gD', 'd2');
	if (want('D3')) await docRow('D3 changed role:', C);

	// H1. the host out of Play: nobody is a play guest now
	if (want('H1')) {
		await stop(A);
		const k0 = await snap();
		for (const [P, tag] of /** @type {[any, string][]} */ ([[B, 'hb'], [V, 'hv'], [C, 'hc']])) {
			await sendRaw(P, [A.id], reqs(tag));
			await sendRaw(P, others(P).map((Q) => Q.id), [await forged(P.id)]);
		}
		await A.page.waitForTimeout(3000);
		const k1 = await snap();
		row('H1 host out of Play: requests and documents from all three', same(k0, k1), `documents changed on: ${diff(k0, k1)}; host score ${k0[A.id].score} -> ${k1[A.id].score}`);
	}

	for (const P of all) h.check(h.pageErrors(P).length === 0, `no page error on ${name(P.id)}`);
	console.log(`   REPORT host gate stats: ${JSON.stringify(await gateStats(A))}`);
	console.log(`\n=== ROWS ${results.filter((r) => r.ok).length}/${results.length} ===`);
	await h.finish(browser);
});
