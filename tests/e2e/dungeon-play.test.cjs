// Phase 58: dungeon playable layer — the raster publishes for collision
// (slide along walls), spawns are seed-deterministic per peer, the minimap
// shows in play mode, and a late joiner rebuilds the same raster. On-device VR
// walking is the user's manual check.
// 2.0: the sdk 2 Dungeon Kit opens a toolbox from its 'Dungeon Kit' menu item (#dk-seed,
// #dk-generate); the old key→door objective left the Kit with sdk 2 (the game is Dungeon
// Realms: gems, portals, victory and its late joiner live in game-dungeon-realms).
const h = require('./helpers.cjs');

const playData = (page) =>
	page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.globalScene.subscribe((scene) => {
					const group = scene?.getObjectByName('dungeon-module');
					const play = group?.userData?.play;
					resolve(
						play
							? { width: play.width, height: play.height, rooms: play.rooms.length, checksum: group.userData.checksum }
							: null
					);
				})();
			})
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A, 8000);
	// 17-A: dungeon lives in the modules repo now — install it on BOTH peers
	// (every peer needs the same modules for shared behaviour to match)
	if (!require('fs').existsSync(h.moduleZipPath('dungeon'))) {
		h.fixtureMissing('../theprototype.app-modules/dungeon.zip not built (npm run pack -- --all there)');
		return;
	}
	await h.installModule(A, 'dungeon');
	await h.installModule(B, 'dungeon');

	// generate on A through the Kit's toolbox (sdk 2: registerToolbox, opened by its menu item)
	await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.moduleSDK.moduleMenuItems.subscribe((items) => {
					items.find((i) => i.label === 'Dungeon Kit').action();
					resolve();
				})();
			})
	);
	await A.page.waitForTimeout(500);
	// the seed input commits on change (not input): fill, then leave the field
	await A.page.locator('#dk-seed').fill('4242');
	await A.page.locator('#dk-seed').dispatchEvent('change');
	await A.page.locator('#dk-generate').click();
	await A.page.waitForTimeout(1500);

	const a = await playData(A.page);
	h.check(!!a && a.rooms > 2, `play raster published (${a?.rooms} rooms)`);
	await h.eventually(
		() => playData(B.page),
		(b) => b && b.checksum === a.checksum,
		'identical raster on B'
	);

	// collision: a step into a wall slides, open floor passes
	const collide = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.globalScene.subscribe((scene) => {
					const d = window.__tp.test.v1.dungeonPlay.dungeonData(scene);
					const rooms = d.rooms;
					const c = window.__tp.test.v1.dungeonPlay.roomCenter(rooms[0]);
					// find the wall west of the room: walk left until blocked
					let x = c.x;
					let steps = 0;
					while (steps < 400 && window.__tp.test.v1.dungeonPlay.walkable(d, x - 0.2, c.z)) {
						x -= 0.2;
						steps++;
					}
					const blocked = window.__tp.test.v1.dungeonPlay.slideMove(d, x, c.z, -1, 0);
					const open = window.__tp.test.v1.dungeonPlay.slideMove(d, c.x, c.z, 0.3, 0.2);
					// slideMove sub-steps a move (mac-walk-sweep), so it may creep up to the wall but never
					// as far as the first blocked probe (0.2 m west), and it ends on walkable floor
					resolve({
						x,
						blockedX: blocked.x,
						blockedStays:
							steps < 400 &&
							blocked.x > x - 0.2 &&
							blocked.x <= x + 1e-9 &&
							window.__tp.test.v1.dungeonPlay.walkable(d, blocked.x, c.z),
						openMoves: Math.abs(open.x - (c.x + 0.3)) < 0.001 && Math.abs(open.z - (c.z + 0.2)) < 0.001
					});
				})();
			})
	);
	h.check(collide.blockedStays, `a step into the wall is blocked (${JSON.stringify(collide)})`);
	h.check(collide.openMoves, 'open floor passes');

	// spawns: both peers agree on the assignment, one room apart
	const ids = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				let me;
				window.__tp.test.v1.peers.subscribe((p) => (me = p?.peer?.id))();
				window.__tp.test.v1.userdata.subscribe((users) => resolve({ me, all: users.map((u) => u[0]) }))();
			})
	);
	const spawns = await A.page.evaluate(
		({ all }) =>
			new Promise((resolve) => {
				window.__tp.test.v1.globalScene.subscribe((scene) => {
					const d = window.__tp.test.v1.dungeonPlay.dungeonData(scene);
					resolve(all.sort().map((id) => window.__tp.test.v1.dungeonPlay.spawnPointFor(d, all, id)));
				})();
			}),
		ids
	);
	h.check(
		spawns.length === 2 && (spawns[0].x !== spawns[1].x || spawns[0].z !== spawns[1].z),
		`peers spawn one room apart (${JSON.stringify(spawns)})`
	);

	// entering play spawns at MY room + shows the minimap
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await A.page.waitForTimeout(700);
	const inPlay = await A.page.evaluate(
		() =>
			new Promise((resolve) => {
				window.__tp.test.v1.playerCam.subscribe((cam) => {
					const world = cam ? cam.getWorldPosition(new window.__tp.test.v1.THREE.Vector3()) : null;
					resolve({
						pos: world ? [world.x, world.z] : null,
						minimap: !document.querySelector('#dungeon-minimap')?.classList.contains('hidden')
					});
				})();
			})
	);
	const mySpawn = await A.page.evaluate(
		({ me, all }) =>
			new Promise((resolve) => {
				window.__tp.test.v1.globalScene.subscribe((scene) => {
					const d = window.__tp.test.v1.dungeonPlay.dungeonData(scene);
					resolve(window.__tp.test.v1.dungeonPlay.spawnPointFor(d, all, me));
				})();
			}),
		ids
	);
	h.check(
		inPlay.pos && Math.abs(inPlay.pos[0] - mySpawn.x) < 0.01 && Math.abs(inPlay.pos[1] - mySpawn.z) < 0.01,
		`play mode spawns in my room (${inPlay.pos?.map((v) => v.toFixed(1))})`
	);
	h.check(inPlay.minimap, 'minimap shows in play mode');
	await A.page.evaluate(() => window.__tp.test.v1.isLocked.set(false));

	// late joiner: rebuilds the same dungeon from the replicated {seed, params}
	const C = await h.setupPage(browser, 'C');
	// the late joiner needs the module too - a peer without it cannot rebuild
	// the dungeon from the replicated {seed, params} (that IS the netcode)
	await h.installModule(C, 'dungeon');
	await h.connect(C, A, 12000);
	await h.eventually(
		() => playData(C.page),
		(c) => c && c.checksum === a.checksum,
		'late joiner rebuilt the dungeon'
	);

	await h.finish(browser);
});
