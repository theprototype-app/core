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
// 'tavern' (in WG_CASES): the Tavern template (TAVERN_TPSCENE, else SCENES_DIR's templates/tavern-interior), host and
// guest in Play: the guest walks at the front wall and climbs the oak stairs to the balcony (level-templates-33's walks).
// Its kit pieces come from PACKS_DIR (a local packs checkout; FIXTURE MISSING without it or without the scene).
// WG_FILM=<dir>: films B in the first case that runs (Playwright's video of the page).
//
//   APP_URL=https://localhost:7680/ node tests/e2e/play-walls-guest.test.cjs
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

const ALL = [
	'host-play',
	'host-editor-sim',
	'host-editor',
	'host-leaves',
	'three',
	'playlink',
	'tavern'
];
const CASES = (process.env.WG_CASES || ALL.join(',')).split(',').filter(Boolean);
const MODES = (process.env.WG_MODES || 'walk,pin').split(',').filter(Boolean);
const FILM = process.env.WG_FILM || '';
const SPEED = 0.08; // per-frame units (4.8 m/s)
const WALK_MS = 1600;
/** the lanes: x, what stands at z -3 (the step spans z -5.5 .. -2.5) */
const LANES = { wall: -6, gate: -3, step: 0, pickup: 3, sensor: 6 };
const START_Z = 0.5;
const PACKS_DIR = process.env.PACKS_DIR || '';
const TAVERN = [
	process.env.TAVERN_TPSCENE,
	process.env.SCENES_DIR &&
		path.join(process.env.SCENES_DIR, 'templates/tavern-interior/scene.tpscene'),
	path.resolve(__dirname, '../../../scenes/templates/tavern-interior/scene.tpscene')
].find((p) => p && fs.existsSync(p));
/** kit pieces from the local packs checkout (the CDN otherwise) */
const packsRoute = [
	'**/cdn.jsdelivr.net/**',
	(route) => {
		const m = route
			.request()
			.url()
			.match(/\/theprototype-app\/packs@[^/]+\/(.*)$/);
		if (m && PACKS_DIR) {
			const file = path.join(PACKS_DIR, decodeURIComponent(m[1]));
			if (fs.existsSync(file)) return route.fulfill({ body: fs.readFileSync(file) });
		}
		return route.continue();
	}
];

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
				sensor: make('/create Box 2 2.4 0.6', 'Sensor', [L.sensor, 1.2, -3], {
					mode: 'static',
					sensor: true
				})
			};
			delete g.getObjectByProperty('uuid', ids.gem).userData.physics;
			s.scenePhysics.setScenePhysics({
				ground: { enabled: true, height: 0 },
				play: { grounded: true, spawn: { position: [0, 0.1, 3], yaw: 0 } }
			});
			const N = (id, type, data, x = 0, y = 0) => ({
				id,
				type,
				position: { x, y },
				data: { label: id, ...data }
			});
			s.flowGraphs.update((m) => ({
				...m,
				[ids.gem]: {
					nodes: [
						N('collect', 'kit-pickups-collect', { label: 'Collect pickup', score: 1, respawn: 0 })
					],
					edges: []
				},
				scene: {
					nodes: [
						...(mode === 'walk'
							? [
									N(
										'walk',
										'charcontroller',
										{
											label: 'Character Controller',
											mode: 'walk',
											speed,
											jumpHeight: 1.1,
											eyeHeight: 1.7,
											gravity: true
										},
										0,
										-200
									)
								]
							: []),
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
		return {
			x: w.x,
			z: w.z,
			feet: w.y - 1.7,
			source: ws?.source,
			initiator: sim === true,
			remote: remote ?? null,
			world: !!s.physics.physicsRuntime(),
			query: !!s.physics.playerQueryWorldDebug?.()
		};
	});
const counts = (page, gem) =>
	page.evaluate((gem) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let t;
		s.flowTriggers.subscribe((v) => (t = v))();
		const d = s.kit.kitDebug();
		return {
			sensor: t?.count?.count ?? 0,
			taken: d.doc?.slices?.pickups?.taken?.[gem]?.by ?? null,
			score: d.doc?.slices?.score?.total ?? 0,
			me: d.me
		};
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
	console.log(
		`  [${label}] ${P.id}: world here ${r0.world}, query world ${r0.query} (initiator ${r0.initiator}, remote ${r0.remote ? 'yes' : 'no'}), walker '${r0.source}'`
	);
	// what is measured is the player's walls, so the walk starts once they exist (its own world, or the query world of
	// the one a peer steps). On a loaded box B's own world came after Play's 2.5 s (the Deck: the wall 'passes' with
	// no world on B at all); the wait while it is built is gem-arena-nodes' Play-entry check.
	await h.eventually(
		() => read(P.page),
		(r) => r.world || r.query,
		`${label} premise: ${P.id}'s walls exist (its own world or its query world)`,
		30000
	);
	for (const lane of lanes) {
		const x = LANES[lane];
		await place(P.page, x, START_Z);
		await P.page.waitForTimeout(400);
		const c0 = await counts(P.page, ids.gem);
		const hc0 = host ? await counts(host.page, ids.gem) : null;
		// the feet over the step, read EVERY FRAME in the page: a read from here every 80 ms missed the whole 2.4 m
		// window on a loaded box (the Deck: 'stopped' with B 10 m past the step)
		await P.page.evaluate(() => {
			const s = window.__tp?.test.v1;
			/** @type {any} */ let cam;
			s.playerCam.subscribe((c) => (cam = c))();
			const w = new s.THREE.Vector3();
			const probe = { maxFeet: -1, frames: 0, on: true };
			/** @type {any} */ (window).__wgStep = probe;
			const tick = () => {
				if (!probe.on) return;
				cam.getWorldPosition(w);
				probe.frames++;
				if (w.z < -2.8 && w.z > -5.2) probe.maxFeet = Math.max(probe.maxFeet, w.y - 1.7);
				requestAnimationFrame(tick);
			};
			requestAnimationFrame(tick);
		});
		await P.page.keyboard.down('KeyW');
		await P.page.waitForTimeout(WALK_MS);
		await P.page.keyboard.up('KeyW');
		await P.page.waitForTimeout(900);
		const { maxFeet } = await P.page.evaluate(() => {
			const probe = /** @type {any} */ (window).__wgStep;
			probe.on = false;
			return probe;
		});
		const r = await read(P.page);
		const c = await counts(P.page, ids.gem);
		const hc = host ? await counts(host.page, ids.gem) : null;
		let v = '?';
		if (lane === 'wall' || lane === 'gate') v = r.z > -2.9 ? 'stopped' : 'passes';
		else if (lane === 'step') v = maxFeet > 0.18 ? 'climbed' : r.z > -2.9 ? 'stopped' : 'passes';
		else if (lane === 'pickup') {
			// the player's owner decides: B judges its own touch, the host only receives it (one take, one point)
			v = c.taken === c.me && c0.taken !== c.me ? 'fires' : 'no fire';
			v += ` (here +${c.score - c0.score}${hc && hc0 ? `, host +${hc.score - hc0.score}${hc.taken === c.me ? '' : ' not B'}` : ''})`;
		} else if (lane === 'sensor') {
			const mine = c.sensor - c0.sensor;
			const theirs = hc && hc0 ? hc.sensor - hc0.sensor : null;
			v = mine >= 1 ? 'fires' : 'no fire';
			v += ` (here +${mine}${theirs === null ? '' : `, host +${theirs}`})`;
		}
		out[lane] = v;
		console.log(
			`  [${label}] ${P.id} ${lane.padEnd(6)} ${v.padEnd(26)} end z ${r.z.toFixed(2)} feet ${r.feet.toFixed(2)}${lane === 'step' ? ` (max on the step ${maxFeet.toFixed(2)})` : ''} walker '${r.source}'`
		);
	}
	return out;
}

/** the expected verdicts (a guest is a player like any other) */
function judge(label, who, v, lanes = Object.keys(LANES)) {
	const want = {
		wall: 'stopped',
		gate: 'stopped',
		step: 'climbed',
		pickup: 'fires',
		sensor: 'fires'
	};
	for (const lane of lanes) {
		if (lane === 'step' && label.endsWith('/pin')) {
			h.check(
				v.step !== 'stopped',
				`${label}: ${who} walks over the 0.25 m step (${v.step}; the built-in walk's body hangs 1 m under the eye)`
			);
			continue;
		}
		if (lane === 'sensor' || lane === 'pickup') {
			const once = /here \+1(, host \+1)?\)/.test(v[lane]);
			if (lane === 'pickup') {
				h.check(
					v.pickup.startsWith('fires') && once,
					`${label}: ${who}'s pickup is taken once, by ${who}, on ${who} and on the host (${v.pickup})`
				);
				continue;
			}
			h.check(
				v.sensor.startsWith('fires') && once,
				`${label}: ${who}'s sensor fires once, on ${who} and on the host (${v.sensor})`
			);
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
			if (kase === 'playlink' || kase === 'tavern') continue;
			if (mode === 'pin' && !['host-play', 'host-editor'].includes(kase) && !process.env.WG_MODES)
				continue;
			const label = `${kase}/${mode}`;
			console.log(`\n--- ${label}`);
			const A = await h.setupPage(browser, 'A', {
				context: { viewport: { width: 960, height: 600 } }
			});
			const ids = await buildArena(A.page, mode);
			await A.page.waitForTimeout(800);
			const B = await h.setupPage(browser, 'B', { context: ctxFor() });
			await h.connect(B, A);
			const C =
				kase === 'three'
					? await h.setupPage(browser, 'C', { context: { viewport: { width: 960, height: 600 } } })
					: null;
			if (C) await h.connect(C, A);
			const have = await B.page.evaluate((ids) => {
				const s = window.__tp?.test.v1;
				/** @type {any} */ let g, fg;
				s.objectsGroup.subscribe((v) => (g = v))();
				s.flowGraphs.subscribe((v) => (fg = v))();
				const wall = g.getObjectByProperty('uuid', ids.wall);
				return {
					wall: !!wall,
					physics: wall?.userData?.physics?.mode ?? null,
					graph: (fg?.scene?.nodes ?? []).length,
					gemGraph: (fg?.[ids.gem]?.nodes ?? []).length
				};
			}, ids);
			h.check(
				have.wall && have.physics === 'static' && have.graph >= 3 && have.gemGraph === 1,
				`${label} premise: B joined with the arena, its walls' physics and its graphs (${JSON.stringify(have)})`
			);

			if (kase === 'host-play' || kase === 'host-leaves' || kase === 'three') await play(A);
			if (kase === 'host-editor-sim') {
				await play(A);
				await h.leavePlay(A);
			}
			if (kase !== 'host-editor')
				await h.eventually(
					() => read(A.page),
					(r) => r.initiator,
					`${label} premise: A steps the world`,
					15000
				);
			await play(B);
			if (C) await play(C);
			if (kase === 'host-leaves') {
				const aId = A.id;
				await h.closePeer(A);
				// B has to notice before "the host left" is the case being measured (a closed page's link can linger)
				const t0 = Date.now();
				const gone = () =>
					B.page.evaluate((aId) => {
						const s = window.__tp?.test.v1;
						/** @type {any} */ let p, remote;
						s.peers.subscribe((v) => (p = v))();
						s.physics.remoteSimulating.subscribe((v) => (remote = v))();
						return {
							open: [...(p?.openedPeers ?? [])].includes(aId),
							conn: !!p?.connections?.[aId]?.open,
							remote: remote ?? null
						};
					}, aId);
				await h.eventually(
					gone,
					(g) => !g.open && !g.remote,
					`${label} premise: B notices the host left (its link and its run)`,
					45000
				);
				console.log(
					`  [${label}] B noticed after ${((Date.now() - t0) / 1000).toFixed(1)} s: ${JSON.stringify(await gone())}`
				);
				await B.page.waitForTimeout(1000);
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
			for (const P of [A, B, C])
				if (P && kase !== 'host-leaves' ? true : P && P !== A)
					h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.id}`);
			for (const P of [C, B, A])
				if (P && !(kase === 'host-leaves' && P === A)) await P.ctx.close().catch(() => {});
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
			const blob = await s.sessions.exportSessionZip(payload, {
				assets: true,
				packs: false,
				flow: true
			});
			return Array.from(
				blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer())
			); // a zipSync byte array
		});
		await S.ctx.close();
		const scene = Buffer.from(bytes);
		const open = async (name, hash) => {
			const P = await h.setupPage(browser, name, {
				context: { viewport: { width: 960, height: 600 } },
				route: [
					'**/e2e-scenes/*.tpscene',
					(route) =>
						route.fulfill({ status: 200, contentType: 'application/octet-stream', body: scene })
				]
			});
			await P.page.goto(
				h.URL +
					'play?scene=' +
					encodeURIComponent('/e2e-scenes/arena.tpscene') +
					(hash ? '#' + hash : ''),
				{ waitUntil: 'domcontentloaded', timeout: 90000 }
			);
			await P.page.waitForFunction(() => !!window.tpPlay && !!window.__tp?.test.v1?.physics, null, {
				timeout: 90000
			});
			await P.page.evaluate(() =>
				Promise.race([window.tpPlay.loaded, new Promise((r) => setTimeout(r, 60000))])
			);
			return P;
		};
		const A = await open('A');
		const aId = await A.page
			.waitForFunction(
				() => {
					let p;
					window.__tp.test.v1.peers.subscribe((v) => (p = v))();
					return p?.peer?.open && p.peer.id;
				},
				null,
				{ timeout: 30000 }
			)
			.then((r) => r.jsonValue());
		A.id = aId;
		await A.page.waitForTimeout(3000);
		const B = await open('B', aId);
		// the host answers the join card from Play: the play page's own card FIRST, else the store path. On a build with
		// roles (the hosted app) the card's button is "Editor access" and the store path approves with no role, which
		// leaves the guest a viewer: the host takes no pickup and no sensor from a viewer, and the rows below read
		// that as walls that do not judge (107b-int-3 preview proof: pickup "no fire", sensor "host +0")
		await A.page.waitForTimeout(4000);
		const approve = h.approveButton(A.page);
		const viaCard = await approve
			.waitFor({ state: 'visible', timeout: 8000 })
			.then(() => approve.click().then(() => true))
			.catch(() => false);
		if (!viaCard)
			await A.page
				.evaluate(() => {
					const s = window.__tp?.test.v1;
					/** @type {any} */ let pend;
					s.pendingApprovals?.subscribe?.((v) => (pend = v))?.();
					for (const card of pend ?? []) s.peerApproval?.approvePeer?.(card.peerId);
				})
				.catch(() => {});
		console.log(`   REPORT ${label}: the host approved through ${viaCard ? "the card's button" : 'the store path'}`);
		await B.page.waitForTimeout(9000);
		const joined = await B.page.evaluate((aId) => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			return !!p?.connections?.[aId]?.open;
		}, aId);
		h.check(joined, `${label} premise: B's play link joined A's game`);
		// a build with roles: the store path approved B with no role (a viewer). The host hands B the editor role, as
		// "Editor access" on the card does; a build without roles has no rolesInfo and this is a no-op
		const bId = await B.page.evaluate(() => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			return p?.peer?.id ?? null;
		});
		const roles = async () =>
			A.page
				.evaluate(async (bId) => {
					const hooks = await window.__tp?.test.v1?.cloudHooks;
					/** @type {any} */ let r;
					hooks?.rolesInfo?.subscribe?.((/** @type {any} */ v) => (r = v))?.();
					return r ? { mine: r.myRole ?? null, b: r.roleOf?.(bId) ?? null } : null;
				}, bId)
				.catch((e) => ({ unread: String(e?.message ?? e).slice(0, 80) }));
		const before = await roles();
		if (before && before.b && before.b !== 'editor' && before.b !== 'admin') {
			await A.page.evaluate(async (bId) => {
				const hooks = await window.__tp?.test.v1?.cloudHooks;
				/** @type {any} */ let r;
				hooks?.rolesInfo?.subscribe?.((/** @type {any} */ v) => (r = v))?.();
				r?.setRole?.(bId, 'editor');
			}, bId);
			await B.page.waitForTimeout(2000);
		}
		console.log(`   REPORT ${label}: roles on the host ${JSON.stringify(before)} -> ${JSON.stringify(await roles())}`);
		for (const P of [A, B]) {
			const locked = await P.page.evaluate(() => {
				let v;
				window.__tp.test.v1.isLocked.subscribe((x) => (v = x))();
				return v;
			});
			if (locked !== true) await play(P);
		}
		await B.page.waitForTimeout(2000);
		console.log(
			'  A',
			JSON.stringify(await read(A.page)),
			'\n  B',
			JSON.stringify(await read(B.page))
		);
		const vB = await probe(B, ids, A, label);
		matrix[`${label} B`] = vB;
		judge(label, 'B', vB);
		await B.ctx.close().catch(() => {});
		await A.ctx.close().catch(() => {});
	}

	if (CASES.includes('tavern')) {
		const label = 'tavern';
		console.log(`\n--- ${label}`);
		// a fixture, not a tier (claude:9 1 Dec): the battery snapshot sets SCENES_DIR and PACKS_DIR and asserts both, so
		// the kit pieces never wait on the public CDN (6-14 pending from it turned the premise red on a Deck local slot)
		if (!TAVERN) h.fixtureMissing('tavern: no tavern-interior scene (TAVERN_TPSCENE or SCENES_DIR/templates/tavern-interior)');
		if (!PACKS_DIR || !fs.existsSync(path.join(PACKS_DIR, 'architecture-kit')))
			h.fixtureMissing(`tavern: a local packs checkout for the kit pieces (PACKS_DIR=${PACKS_DIR || 'unset'}; the battery snapshot sets it)`);
		{
			const A = await h.setupPage(browser, 'A', {
				context: { viewport: { width: 960, height: 600 } },
				route: packsRoute
			});
			await A.page.evaluate(
				async (arr) => {
					const s = window.__tp?.test.v1;
					const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
					await s.sessions.applySession(payload, { backup: false });
				},
				Array.from(fs.readFileSync(TAVERN))
			);
			const loaded = (page) =>
				page.evaluate(() => {
					const s = window.__tp?.test.v1;
					/** @type {any} */ let g, pending;
					s.objectsGroup.subscribe((v) => (g = v))();
					s.packRefs.packRefsPending.subscribe((v) => (pending = v))();
					let refs = 0;
					let hollow = 0;
					g.traverse((n) => {
						if (n.userData?.packRef) refs++;
						if (n.userData?.packStub) hollow++;
					});
					return { refs, hollow, pending, marker: !!g.getObjectByName('Balcony stairs') };
				});
			const ready = (r) => r && r.marker && r.refs > 80 && r.hollow === 0 && r.pending === 0;
			await h.eventually(
				() => loaded(A.page),
				ready,
				`${label} premise: the Tavern loads on A, every kit piece refilled`,
				90000
			);
			const B = await h.setupPage(browser, 'B', { context: ctxFor(), route: packsRoute });
			await h.connect(B, A);
			await h.eventually(
				() => loaded(B.page),
				ready,
				`${label} premise: B joined with the Tavern, every kit piece refilled`,
				90000
			);
			await play(A);
			// a loaded box builds the Tavern's world in seconds: wait for it, and for each walker to stand in a world
			await h.eventually(
				() => read(A.page),
				(r) => r.initiator && r.source === 'rapier',
				`${label} premise: Play on A runs the Tavern's world and A's walker stands in it`,
				60000
			);
			await play(B);
			await h.eventually(
				() => read(B.page),
				(r) => !!r.remote,
				`${label} premise: B sees A's run`,
				30000
			);
			// B's walker: in a world (the query world) once one exists for it; before the fix it never does
			// counted in frames B DREW, not in seconds: a loaded machine draws few frames a second, and a fixed 20 s
			// was red there on every build (the world arrives within some 12 to 16 drawn frames). The time cap is wide
			// and only ends a page that draws nothing at all.
			{
				const FRAMES = 90;
				const CAP_MS = 120000;
				await B.page.evaluate(() => {
					const w = /** @type {any} */ (window);
					w.__wgFrames = 0;
					const tick = () => {
						w.__wgFrames++;
						requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
				});
				const t0 = Date.now();
				let frames = 0;
				let stands = false;
				while (!stands && frames <= FRAMES && Date.now() - t0 < CAP_MS) {
					stands = (await read(B.page)).source === 'rapier';
					frames = await B.page.evaluate(() => /** @type {any} */ (window).__wgFrames);
					if (!stands) await h.sleep(100);
				}
				console.log(`  ${label}: B's walker after ${frames} drawn frames (limit ${FRAMES}), ${((Date.now() - t0) / 1000).toFixed(1)} s`);
				h.check(stands, `${label}: B's walker stands in a world`);
			}
			/** walk with W for `ms` from feet (x, y, z) facing yaw */
			const walk = async (P, at, y, yaw, ms) => {
				await P.page.evaluate(
					({ at, y, yaw }) => {
						const s = window.__tp?.test.v1;
						/** @type {any} */ let cam;
						s.playerCam.subscribe((c) => (cam = c))();
						const v = new s.THREE.Vector3(at[0], y + 1.7, at[1]);
						cam.parent?.worldToLocal(v);
						cam.position.copy(v);
						cam.quaternion.setFromEuler(new s.THREE.Euler(0, yaw, 0, 'YXZ'));
						cam.updateMatrixWorld(true);
					},
					{ at, y, yaw }
				);
				await P.page.waitForTimeout(700);
				const before = await read(P.page);
				await P.page.keyboard.down('KeyW');
				await P.page.waitForTimeout(ms);
				await P.page.keyboard.up('KeyW');
				await P.page.waitForTimeout(400);
				return { before, end: await read(P.page) };
			};
			/** @type {Record<string, string>} */
			const v = {};
			for (const P of [A, B]) {
				const who = P === A ? 'A (host)' : 'B (guest)';
				const wall = await walk(P, [0, 3], 0.3, Math.PI, 2000);
				const stopped = wall.end.z < 3.9;
				const stairs = await walk(P, [-5, 1.3], 0.3, 0, 4500);
				const climbed = stairs.end.feet > 2.7 && stairs.end.z < -3.2;
				console.log(
					`  [${label}] ${who}: front wall z ${wall.before.z.toFixed(2)} -> ${wall.end.z.toFixed(2)} (${stopped ? 'stopped' : 'passes'}), stairs feet ${stairs.end.feet.toFixed(2)} z ${stairs.end.z.toFixed(2)} (${climbed ? 'climbed' : 'not climbed'}), walker '${stairs.end.source}'`
				);
				h.check(
					stopped && wall.end.z - wall.before.z > 0.3,
					`${label}: ${who} walks to the front wall and is stopped by it (z ${wall.end.z.toFixed(2)})`
				);
				h.check(
					climbed,
					`${label}: ${who} climbs the oak stairs to the balcony (feet ${stairs.end.feet.toFixed(2)}, z ${stairs.end.z.toFixed(2)})`
				);
				if (P === B)
					Object.assign(v, {
						wall: stopped ? 'stopped' : 'passes',
						stairs: climbed ? 'climbed' : 'not climbed'
					});
			}
			matrix[`${label} B`] = v;
			// row 4: what the guest's query world costs here (its sync = scan + follow + step, per frame; its size)
			const cost = await B.page.evaluate(() => {
				const ph = window.__tp.test.v1.physics;
				const mem = /** @type {any} */ (performance).memory;
				return {
					query: ph.playerQueryWorldDebug?.({ bytes: true }) ?? null,
					heapMB: mem ? Math.round(mem.usedJSHeapSize / 1e5) / 10 : null
				};
			});
			cost.hostWorldBytes = await A.page.evaluate(
				() => window.__tp.test.v1.physics.steppingWorldBytes?.() ?? null
			);
			console.log(`  [${label}] B's query world: ${JSON.stringify(cost)}`);
			for (const P of [A, B])
				h.check(h.pageErrors(P).length === 0, `${label}: no page error on ${P.id}`);
			await B.ctx.close().catch(() => {});
			await A.ctx.close().catch(() => {});
		}
	}

	console.log('\nMATRIX (guest per case: wall / gate / step / pickup / sensor)');
	for (const [k, v] of Object.entries(matrix))
		console.log(
			`  ${k.padEnd(34)} ${Object.entries(v)
				.map(([l, x]) => `${l}: ${x}`)
				.join(' | ')}`
		);
	await h.finish(browser);
});
