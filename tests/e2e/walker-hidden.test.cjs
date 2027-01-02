// walker-hidden (1.97) — A HIDDEN OR DELETED OBJECT IS NOT THERE FOR THE PLAYER. The default walker's world kept the
// collider of an object that was hidden (a collected pickup, a gate opened by hiding it), so the walker stopped at
// thin air where the eye-height pin walked on. Now the player's world follows what is shown: hidden things (and
// things under a hidden parent) do not block, shown again they block again, a deleted thing is gone at once.
// A new scene (the default walker, no Character Controller node), two walls across two lanes, walked straight at:
//   1.x one peer, its own stepping world: shown -> stopped; the eye in the object list -> through; shown -> stopped;
//       a Visibility node off / on; a hidden LAYER is shown in Play (layers are an editor view) -> stopped;
//       deleted while playing -> through
//   2.x two peers, A steps the world and B is a guest (the default walker is the stepping peer's; a guest walks the eye-height pin against the query world): A hides -> B through; A shows -> B stopped;
//       B hides -> A through (a peer's edit on the stepping side); B shows -> A stopped; A deletes -> B through
//   APP_URL=https://localhost:7810/ node tests/e2e/walker-hidden.test.cjs   (GPU slot: e2e-slot --remote-only)
const h = require('./helpers.cjs');

const START_Z = 0.5;
const WALL_Z = -3;
const WALK_MS = 2200;
const LANES = { wall: 0, wall2: 8 };

const buildLevel = (page) =>
	page.evaluate(
		({ L, z }) => {
			const s = window.__tp?.test.v1;
			const T = s.THREE;
			s.commandsHandler.sceneCommand('/clear all');
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			/** @type {Record<string, string>} */
			const ids = {};
			for (const [key, x] of Object.entries(L)) {
				const m = new T.Mesh(
					new T.BoxGeometry(5, 2, 0.3),
					new T.MeshStandardMaterial({ color: 0x8888cc })
				);
				m.name = key;
				m.position.set(x, 1, z);
				m.userData.physics = { mode: 'static' };
				g.add(m);
				ids[key] = m.uuid;
			}
			s.objectsGroup.update((v) => v);
			s.scenePhysics.setScenePhysics({
				ground: { enabled: true, height: 0 },
				play: { simOnPlay: true, grounded: true, spawn: { position: [0, 0.05, 0.5], yaw: 0 } }
			});
			s.flowNodes.set([]);
			s.flowEdges.set([]);
			return ids;
		},
		{ L: LANES, z: WALL_Z }
	);

const read = (page, uuid = '') =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let cam, ctrl, ws, sim, g;
		s.playerCam.subscribe((c) => (cam = c))();
		s.charController.charControl.subscribe((v) => (ctrl = v))();
		s.charController.walkerState.subscribe((v) => (ws = v))();
		s.physics.simulating.subscribe((v) => (sim = v))();
		s.objectsGroup.subscribe((v) => (g = v))();
		const w = cam ? cam.getWorldPosition(new s.THREE.Vector3()) : { x: NaN, y: NaN, z: NaN };
		const o = uuid ? g.getObjectByProperty('uuid', uuid) : null;
		return {
			x: w.x,
			z: w.z,
			from: ctrl?.sourceNodeId ?? null,
			source: ws?.source,
			grounded: !!ws?.grounded,
			initiator: sim === true,
			world: !!s.physics.physicsRuntime(),
			query: !!s.physics.playerQueryWorldDebug?.(),
			there: !!o,
			visible: o ? o.visible : null
		};
	}, uuid);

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

/** walk a lane straight at its wall @returns {Promise<{ z: number, verdict: string }>} */
async function walk(P, lane) {
	await place(P.page, LANES[lane], START_Z);
	await P.page.waitForTimeout(500);
	await P.page.keyboard.down('KeyW');
	await P.page.waitForTimeout(WALK_MS);
	await P.page.keyboard.up('KeyW');
	await P.page.waitForTimeout(500);
	const r = await read(P.page);
	const verdict =
		r.z > WALL_Z + 0.1
			? r.z < START_Z - 1
				? 'stopped'
				: 'did not walk'
			: r.z < WALL_Z - 0.6
				? 'through'
				: 'inside';
	return { z: r.z, verdict };
}
const expectWalk = async (P, lane, want, label) => {
	const r = await walk(P, lane);
	h.check(
		r.verdict === want,
		`${label}: ${want} (${r.verdict}, z ${r.z.toFixed(2)}, the wall at ${WALL_Z})`
	);
};
const eye = (page, uuid) =>
	page.evaluate((uuid) => window.__tp.test.v1.objectActions.toggleObjectVisibility(uuid), uuid);
const seen = (P, uuid, want, label) =>
	h.eventually(
		() => read(P.page, uuid),
		(r) => (want === null ? !r.there : r.there && r.visible === want),
		label,
		10000
	);
const play = async (P, label, guest = false) => {
	await P.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(
		() => read(P.page),
		(r) =>
			guest
				? r.query && !r.initiator
				: r.from === 'default' && r.source === 'rapier' && r.grounded && r.world,
		label,
		30000
	);
	await P.page.waitForTimeout(800);
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	{
		const warm = await h.setupPage(browser, 'warm');
		await warm.page.evaluate(() => window.__tp.test.v1.physics.warmup().catch(() => {}));
		await warm.page.waitForTimeout(3000);
		await warm.ctx.close();
	}
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 960, height: 600 } } });
	const ids = await buildLevel(A.page);
	await A.page.waitForTimeout(1200);

	// ---- 1: one peer, its own world
	await play(A, '1.1 premise: the default walker stands on the rapier tier, in its own world');
	await expectWalk(A, 'wall', 'stopped', '1.2 a shown wall');
	await eye(A.page, ids.wall);
	await seen(A, ids.wall, false, '1.3a premise: the eye hid the wall');
	await expectWalk(A, 'wall', 'through', '1.3 the wall hidden by its eye');
	await eye(A.page, ids.wall);
	await seen(A, ids.wall, true, '1.4a premise: the eye shows the wall again');
	await expectWalk(A, 'wall', 'stopped', '1.4 the wall shown again');

	// a Visibility node on the wall's own graph
	const setNode = (on) =>
		A.page.evaluate(
			({ uuid, on }) => {
				const s = window.__tp?.test.v1;
				s.flowGraphs.update((m) => ({
					...m,
					[uuid]: {
						nodes: [
							{
								id: 'vis',
								type: 'visibility',
								position: { x: 0, y: 0 },
								data: { label: 'Visibility', type: 'visibility', on }
							}
						],
						edges: []
					}
				}));
			},
			{ uuid: ids.wall, on }
		);
	await setNode(false);
	await seen(A, ids.wall, false, '1.5a premise: the Visibility node hid the wall');
	await expectWalk(A, 'wall', 'through', '1.5 the wall hidden by a Visibility node');
	await setNode(true);
	await seen(A, ids.wall, true, '1.6a premise: the Visibility node shows the wall');
	await expectWalk(A, 'wall', 'stopped', '1.6 the wall shown by the Visibility node');
	await h.leavePlay(A);
	await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		s.flowGraphs.update((m) => {
			const next = { ...m };
			delete next[uuid];
			return next;
		});
	}, ids.wall);
	await A.page.waitForTimeout(600);

	// a hidden layer: an editor view only, Play shows it
	await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		g.getObjectByProperty('uuid', uuid).userData.layer = 'wh-layer';
		s.layersRuntime.setLayerHidden('wh-layer', true);
	}, ids.wall);
	await seen(A, ids.wall, false, '1.7a premise: the wall is hidden with its layer in the editor');
	await play(A, '1.7b premise: Play again, the default walker in its own world');
	await seen(A, ids.wall, true, '1.7c premise: Play shows a hidden layer');
	await expectWalk(A, 'wall', 'stopped', '1.7 a wall on a hidden layer, shown in Play');
	await A.page.evaluate(() => window.__tp.test.v1.layersRuntime.setLayerHidden('wh-layer', false));

	// deleted while playing
	await expectWalk(A, 'wall2', 'stopped', '1.8 premise: the second wall');
	await A.page.evaluate(
		(uuid) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([uuid]),
		ids.wall2
	);
	await seen(A, ids.wall2, null, '1.9a premise: the second wall is deleted');
	await expectWalk(A, 'wall2', 'through', '1.9 the wall deleted while playing');
	await h.leavePlay(A);
	await A.page.waitForTimeout(600);

	// ---- 2: two peers; A steps the world, B is a guest
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 960, height: 600 } } });
	await h.connect(B, A);
	await seen(B, ids.wall, true, '2.0 premise: B joined with the wall');
	await play(A, '2.1a premise: A plays in its own world');
	await h.eventually(
		() => read(A.page),
		(r) => r.initiator,
		'2.1b premise: A steps the world',
		15000
	);
	await play(B, '2.1c premise: B plays as a guest (the query world, not the stepping peer)', true);
	await expectWalk(B, 'wall', 'stopped', '2.2 guest: a shown wall');
	await eye(A.page, ids.wall);
	await seen(B, ids.wall, false, '2.3a premise: B sees the wall A hid');
	await expectWalk(B, 'wall', 'through', '2.3 guest: the wall the host hid');
	await eye(A.page, ids.wall);
	await seen(B, ids.wall, true, '2.4a premise: B sees the wall A shows again');
	await expectWalk(B, 'wall', 'stopped', '2.4 guest: the wall shown again');
	await eye(B.page, ids.wall);
	await seen(A, ids.wall, false, '2.5a premise: A sees the wall B hid');
	await expectWalk(A, 'wall', 'through', "2.5 host: the wall a peer's edit hid");
	await eye(B.page, ids.wall);
	await seen(A, ids.wall, true, '2.6a premise: A sees the wall B shows again');
	await expectWalk(A, 'wall', 'stopped', "2.6 host: the wall a peer's edit shows again");
	await A.page.evaluate(
		(uuid) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([uuid]),
		ids.wall
	);
	await seen(B, ids.wall, null, '2.7a premise: the wall A deleted is gone on B');
	await expectWalk(B, 'wall', 'through', '2.7 guest: the wall the host deleted');
	await h.finish(browser);
});
