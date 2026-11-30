// mac-play-walls-guest — DOES A GUEST IN PLAY HAVE WALLS? A level's walls are colliders of the world the STEPPING
// peer (the physics initiator) holds, and before this lane every other peer had no world at all: a guest who pressed
// Play in a shared game walked on the flat ground plane, through every wall, gate and step (mac-play-stop-walls' note).
//
// The arena (all static: a walk level, so Play starts its world by itself, 78 F11) has five lanes, each walked
// straight at from the same distance by the GUEST (B):
//   wall    a 1.5 m wall             -> stopped
//   gate    a 2 m gate (gem-arena's) -> stopped
//   step    a 0.25 m step            -> climbed (the feet ride up onto it; the walker's autostep)
//   pickup  a Collect pickup gem     -> fires once (taken by B)
//   sensor  a sensor + On Enter      -> fires once on B AND once on the host (one replicated stamp, never two)
// The cases (WG_CASES, default all): the host (A, the initiator) is in Play too; the host left Play with its world
// still running (sim-on-play never stops it); the host stays in the editor with nothing running (B's own Play starts
// the world: the control row); the host leaves the room while B plays; three peers (B and C both guests); a play
// link (`/play`, what `/p/<id>` frames) opened by two people. WG_MODES: 'walk' (a Character Controller walker) and
// 'pin' (gem-arena's built-in grounded walk, the 1.64 eye-height pin).
// WG_FILM=<dir>: films B in the first case that runs (Playwright's video of the page).
//
//   APP_URL=https://localhost:7680/ node tests/e2e/play-walls-guest.test.cjs
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const ALL = ['host-play', 'host-editor-sim', 'host-editor', 'host-leaves', 'three', 'playlink'];
const CASES = (process.env.WG_CASES || ALL.join(',')).split(',').filter(Boolean);
const MODES = (process.env.WG_MODES || 'walk,pin').split(',').filter(Boolean);
const FILM = process.env.WG_FILM || '';
const SPEED = 0.08; // per-frame units (4.8 m/s)
const WALK_MS = 1600;
/** the lanes: x, what stands at z -3 (the step spans z -5.5 .. -2.5) */
const LANES = { wall: -6, gate: -3, step: 0, pickup: 3, sensor: 6 };
const START_Z = 0.5;

/** the arena, built on the page that will host it; returns the ids (the same on every peer after the join) */
const buildArena = (page, mode) =>
	page.evaluate(
		({ L, mode, speed }) => {
			const s = window.__tp?.test.v1;
			const cmd = s.commandsHandler.sceneCommand;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const make = (c, name, at, physics) => {
				cmd(c);
				const o = g.children[g.children.length - 1];
				o.name = name;
				o.position.set(at[0], at[1], at[2]);
				o.userData.physics = physics;
				o.updateMatrixWorld(true);
				return o.uuid;
			};
			const fixed = { mode: 'static' };
			const ids = {
				wall: make('/create Box 2 1.5 0.3', 'Wall', [L.wall, 0.75, -3], fixed),
				gate: make('/create Box 2 2 0.3', 'Gate', [L.gate, 1, -3], fixed),
				step: make('/create Box 1.6 0.25 3', 'Step', [L.step, 0.125, -4], fixed),
				gem: make('/create Box 0.4 0.4 0.4', 'Gem', [L.pickup, 0.3, -3], undefined),
				sensor: make('/create Box 2 2.4 0.6', 'Sensor', [L.sensor, 1.2, -3], { mode: 'static', sensor: true })
			};
			delete g.getObjectByProperty('uuid', ids.gem).userData.physics;
			s.scenePhysics.setScenePhysics({ ground: { enabled: true, height: 0 }, play: { grounded: true, spawn: { position: [0, 0.1, 3], yaw: 0 } } });
			const N = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { label: id, ...data } });
			s.flowGraphs.update((m) => ({
				...m,
				[ids.gem]: { nodes: [N('collect', 'kit-pickups-collect', { label: 'Collect pickup', score: 1, respawn: 0 })], edges: [] },
				scene: {
					nodes: [
						...(mode === 'walk' ? [N('walk', 'charcontroller', { label: 'Character Controller', mode: 'walk', speed, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true }, 0, -200)] : []),
						N('oe', 'onenter', { label: 'On Enter', pulse: 0.3, who: 'player' }, 0, 0),
						N('sel', 'objectselector', { label: 'Object', selected: ids.sensor }, -300, 0),
						N('count', 'counter', { label: 'Counter', op: 'up', step: 1 }, 300, 0)
					],
					edges: [
						{ id: 'e-oe-sel', source: 'oe', target: 'sel' },
						{ id: 'e-oe-count', source: 'oe', target: 'count' }
					]
				}
			}));
			s.objectsGroup.update((v) => v);
			return ids;
		},
		{ L: LANES, mode, speed: SPEED }
	);

const read = (page) =>
	page.evaluate(() => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let cam, ws, sim, remote;
		s.playerCam.subscribe((c) => (cam = c))();
		s.charController.walkerState.subscribe((v) => (ws = v))();
		s.physics.simulating.subscribe((v) => (sim = v))();
		s.physics.remoteSimulating.subscribe((v) => (remote = v))();
		const w = cam ? cam.getWorldPosition(new s.THREE.Vector3()) : { x: NaN, y: NaN, z: NaN };
		return { x: w.x, z: w.z, feet: w.y - 1.7, source: ws?.source, initiator: sim === true, remote: remote ?? null, world: !!s.physics.physicsRuntime() };
	});
const counts = (page, gem) =>
	page.evaluate((gem) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let t;
		s.flowTriggers.subscribe((v) => (t = v))();
		const d = s.kit.kitDebug();
		return { sensor: t?.count?.count ?? 0, taken: d.doc?.slices?.pickups?.taken?.[gem]?.by ?? null, me: d.me };
	}, gem);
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

/** B walks every lane: the verdict per element @returns {Promise<Record<string, string>>} */
async function probe(P, ids, host, label, lanes = Object.keys(LANES)) {
	/** @type {Record<string, string>} */
	const out = {};
	const r0 = await read(P.page);
	console.log(`  [${label}] ${P.id}: world here ${r0.world} (initiator ${r0.initiator}, remote ${r0.remote ? 'yes' : 'no'}), walker '${r0.source}'`);
	for (const lane of lanes) {
		const x = LANES[lane];
		await place(P.page, x, START_Z);
		await P.page.waitForTimeout(400);
		const c0 = await counts(P.page, ids.gem);
		const hc0 = host ? await counts(host.page, ids.gem) : null;
		let maxFeet = -1;
		await P.page.keyboard.down('KeyW');
		const t0 = Date.now();
		while (Date.now() - t0 < WALK_MS) {
			const r = await read(P.page);
			if (r.z < -2.8 && r.z > -5.2) maxFeet = Math.max(maxFeet, r.feet);
			await P.page.waitForTimeout(80);
		}
		await P.page.keyboard.up('KeyW');
		await P.page.waitForTimeout(900);
		const r = await read(P.page);
		const c = await counts(P.page, ids.gem);
		const hc = host ? await counts(host.page, ids.gem) : null;
		let v = '?';
		if (lane === 'wall' || lane === 'gate') v = r.z > -2.9 ? 'stopped' : 'passes';
		else if (lane === 'step') v = maxFeet > 0.18 ? 'climbed' : maxFeet < 0 ? 'stopped' : 'passes';
		else if (lane === 'pickup') v = c.taken === c.me && c0.taken !== c.me ? 'fires' : 'no fire';
		else if (lane === 'sensor') {
			const mine = c.sensor - c0.sensor;
			const theirs = hc && hc0 ? hc.sensor - hc0.sensor : null;
			v = mine >= 1 ? 'fires' : 'no fire';
			v += ` (here +${mine}${theirs === null ? '' : `, host +${theirs}`})`;
		}
		out[lane] = v;
		console.log(`  [${label}] ${P.id} ${lane.padEnd(6)} ${v.padEnd(26)} end z ${r.z.toFixed(2)} feet ${r.feet.toFixed(2)}${lane === 'step' ? ` (max on the step ${maxFeet.toFixed(2)})` : ''} walker '${r.source}'`);
	}
	return out;
}

/** the expected verdicts (a guest is a player like any other) */
function judge(label, who, v, lanes = Object.keys(LANES)) {
	const want = { wall: 'stopped', gate: 'stopped', step: 'climbed', pickup: 'fires', sensor: 'fires' };
	for (const lane of lanes) {
		if (lane === 'step' && label.endsWith('/pin')) {
			h.check(v.step !== 'stopped', `${label}: ${who} walks over the 0.25 m step (${v.step}; the built-in walk's body hangs 1 m under the eye)`);
			continue;
		}
		if (lane === 'sensor') {
			const once = /here \+1(, host \+1)?\)/.test(v.sensor);
			h.check(v.sensor.startsWith('fires') && once, `${label}: ${who}'s sensor fires once, on ${who} and on the host (${v.sensor})`);
			continue;
		}
		h.check(v[lane] === want[lane], `${label}: ${who} at the ${lane}: ${want[lane]} (${v[lane]})`);
	}
}

h.run(async () => {
	const browser = await h.launch();
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(2000);
		await warm.ctx.close();
	}
	/** @type {Record<string, Record<string, string>>} */
	const matrix = {};
	let filmed = false;
	const ctxFor = () => {
		const c = { viewport: { width: 960, height: 600 } };
		if (FILM && !filmed) {
			filmed = true;
			fs.mkdirSync(FILM, { recursive: true });
			return { ...c, recordVideo: { dir: FILM, size: { width: 960, height: 600 } } };
		}
		return c;
	};

	for (const mode of MODES) {
		for (const kase of CASES) {
			if (kase === 'playlink') continue;
			if (mode === 'pin' && !['host-play', 'host-editor'].includes(kase) && !process.env.WG_MODES) continue;
			const label = `${kase}/${mode}`;
			console.log(`\n--- ${label}`);
			const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 960, height: 600 } } });
			const ids = await buildArena(A.page, mode);
			await A.page.waitForTimeout(800);
			const B = await h.setupPage(browser, 'B', { context: ctxFor() });
			await h.connect(B, A);
			const C = kase === 'three' ? await h.setupPage(browser, 'C', { context: { viewport: { width: 960, height: 600 } } }) : null;
			if (C) await h.connect(C, A);
			const have = await B.page.evaluate((ids) => {
				const s = window.__tp?.test.v1;
				/** @type {any} */ let g, fg;
				s.objectsGroup.subscribe((v) => (g = v))();
				s.flowGraphs.subscribe((v) => (fg = v))();
				const wall = g.getObjectByProperty('uuid', ids.wall);
				return { wall: !!wall, physics: wall?.userData?.physics?.mode ?? null, graph: (fg?.scene?.nodes ?? []).length, gemGraph: (fg?.[ids.gem]?.nodes ?? []).length };
			}, ids);
			h.check(have.wall && have.physics === 'static' && have.graph >= 3 && have.gemGraph === 1, `${label} premise: B joined with the arena, its walls' physics and its graphs (${JSON.stringify(have)})`);

			if (kase === 'host-play' || kase === 'host-leaves' || kase === 'three') await play(A);
			if (kase === 'host-editor-sim') {
				await play(A);
				await h.leavePlay(A);
			}
			if (kase !== 'host-editor')
				h.check((await read(A.page)).initiator, `${label} premise: A steps the world (${JSON.stringify(await read(A.page))})`);
			await play(B);
			if (C) await play(C);
			if (kase === 'host-leaves') {
				await h.closePeer(A);
				await B.page.waitForTimeout(4000);
			}
			const host = kase === 'host-leaves' ? null : A;
			const vB = await probe(B, ids, host, label);
			matrix[`${label} B`] = vB;
			judge(label, 'B', vB);
			if (C) {
				const vC = await probe(C, ids, host, label, ['wall', 'gate', 'step', 'sensor']);
				matrix[`${label} C`] = vC;
				judge(label, 'C', vC, ['wall', 'gate', 'step', 'sensor']);
			}
			if (kase === 'host-leaves') {
				// …and pressing Play again (the room is B's alone now)
				await h.leavePlay(B);
				await play(B);
				const again = await probe(B, ids, null, label + ' replay', ['wall', 'step']);
				matrix[`${label} B after Play again`] = again;
			}
			for (const P of [A, B, C]) if (P && kase !== 'host-leaves' ? true : P && P !== A) h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.id}`);
			for (const P of [C, B, A]) if (P && !(kase === 'host-leaves' && P === A)) await P.ctx.close().catch(() => {});
		}
	}

	if (CASES.includes('playlink')) {
		const label = 'playlink/pin';
		console.log(`\n--- ${label}`);
		// the arena as a .tpscene (built and exported on a scratch page), served to two /play pages
		const S = await h.setupPage(browser, 'S');
		const ids = await buildArena(S.page, 'pin');
		const bytes = await S.page.evaluate(async () => {
			const s = window.__tp?.test.v1;
			const payload = s.sessions.buildSessionPayload('Walls arena');
			const blob = await s.sessions.exportSessionZip(payload, { assets: true, packs: false, flow: true });
			return Array.from(new Uint8Array(await blob.arrayBuffer()));
		});
		await S.ctx.close();
		const scene = Buffer.from(bytes);
		const open = async (name, hash) => {
			const P = await h.setupPage(browser, name, { context: { viewport: { width: 960, height: 600 } }, route: ['**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: scene })] });
			await P.page.goto(h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/arena.tpscene') + (hash ? '#' + hash : ''), { waitUntil: 'domcontentloaded', timeout: 90000 });
			await P.page.waitForFunction(() => !!window.tpPlay && !!window.__tp?.test.v1?.physics, null, { timeout: 90000 });
			await P.page.evaluate(() => Promise.race([window.tpPlay.loaded, new Promise((r) => setTimeout(r, 60000))]));
			return P;
		};
		const A = await open('A');
		const aId = await A.page.waitForFunction(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p?.peer?.open && p.peer.id; }, null, { timeout: 30000 }).then((r) => r.jsonValue());
		A.id = aId;
		await A.page.waitForTimeout(3000);
		const B = await open('B', aId);
		// the host answers the join card from Play (the play page's own card, else the store path)
		await A.page.waitForTimeout(4000);
		await A.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			/** @type {any} */ let pend;
			s.pendingApprovals?.subscribe?.((v) => (pend = v))?.();
			for (const card of pend ?? []) s.peerApproval?.approvePeer?.(card.peerId);
		}).catch(() => {});
		const approve = h.approveButton(A.page);
		if (await approve.isVisible().catch(() => false)) await approve.click().catch(() => {});
		await B.page.waitForTimeout(9000);
		const joined = await B.page.evaluate((aId) => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return !!p?.connections?.[aId]?.open; }, aId);
		h.check(joined, `${label} premise: B's play link joined A's game`);
		for (const P of [A, B]) {
			const locked = await P.page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
			if (locked !== true) await play(P);
		}
		await B.page.waitForTimeout(2000);
		console.log('  A', JSON.stringify(await read(A.page)), '\n  B', JSON.stringify(await read(B.page)));
		const vB = await probe(B, ids, A, label);
		matrix[`${label} B`] = vB;
		judge(label, 'B', vB);
		await B.ctx.close().catch(() => {});
		await A.ctx.close().catch(() => {});
	}

	console.log('\nMATRIX (guest per case: wall / gate / step / pickup / sensor)');
	for (const [k, v] of Object.entries(matrix)) console.log(`  ${k.padEnd(34)} ${Object.entries(v).map(([l, x]) => `${l}: ${x}`).join(' | ')}`);
	await h.finish(browser);
});
