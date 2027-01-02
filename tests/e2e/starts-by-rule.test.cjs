// roadmap 112 (1.98 "Starts by rule") — WHERE EACH PLAYER STARTS, END TO END.
//
// A host holds a floor, the scene's one start and four boxes. Two joiners, then a third who joins a game under way.
//   1  OLD SCENE: one start, no rule, no marks: the players start around it as before (the ring), and the scene's
//      play block carries no `starts` key
//   2  AI: a real MCP client on the agent package marks the four boxes as start points (order + team) and sets the
//      rule with game_setup {action: 'spawn'}; set_look {action: 'environment'} reads both back; the host and a joiner hold the marks
//   3  SLOTS: two players who press Play together stand on two different start points
//   4  LATE JOINER: a third page joins the game under way and starts clear of both, on a start point
//   5  TEAMS: the kit's Set team puts both joiners on team 2: both start on team 2's points; moved to team 1,
//      the kit's Respawn puts that player on a team 1 point and "respawned" fires
//   6  FALL: a walker that falls below the scene's fall depth is back on their start ("respawned", why fall)
//   7  (run before 6) CONFIGURE SCENE > PLAY: the start rule rows on desktop and on a phone (one undo step each, the
//      peers hold them, Teams 2-8, the fall switch); the object menu's Start point offers all eight teams; random:
//      one seed per session (the host's), the same on every page, never in the scene state; a respawn moves it on
// Run: e2e-slot --dev <lane> <port> -- node tests/e2e/starts-by-rule.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
/** the four start boxes: name -> [x, z], team, order */
const POINTS = [
	{ name: 'Start north west', at: [-6, -6], team: 1, order: 1 },
	{ name: 'Start north east', at: [6, -6], team: 1, order: 2 },
	{ name: 'Start south west', at: [-6, 6], team: 2, order: 3 },
	{ name: 'Start south east', at: [6, 6], team: 2, order: 4 }
];

const CAP_MS = 14 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: starts-by-rule passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);

const where = (P) =>
	P.page.evaluate(() => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		let cam;
		s.playerCam.subscribe((v) => (cam = v))();
		const v = cam.getWorldPosition(new cam.position.constructor());
		return { at: [v.x, v.y, v.z], pick: s.playSpawn?.lastSpawnPick?.() ?? null };
	});
const locked = (P) => P.page.evaluate(() => { let v; /** @type {any} */ (window).__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
const play = (P) => P.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.playMode.requestPlay({ flat: true }));
const stop = async (P) => {
	if ((await locked(P)) === true) await P.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.playMode.exitPlay());
	await h.eventually(() => locked(P), (v) => v !== true, `${P.name ?? P.id} is back in the editor`, 20000);
};
const playAll = async (list) => {
	await Promise.all(list.map((P) => play(P)));
	for (const P of list) await h.eventually(() => locked(P), (v) => v === true, `${P.id} is in play`, 30000);
	await list[0].page.waitForTimeout(1200);
	const out = [];
	for (const P of list) out.push(await where(P));
	return out;
};
const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** the start box a spot stands on (within `reach` metres), or null */
const pointAt = (at, reach = 0.4) => POINTS.find((p) => Math.hypot(at[0] - p.at[0], at[2] - p.at[1]) <= reach) ?? null;
const playBlock = (P) =>
	P.page.evaluate(async () => {
		const sp = await /** @type {any} */ (window).__tp.test.v1.scenePhysics;
		let v;
		sp.scenePhysicsState_.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v?.play ?? null));
	});
const marksOn = (P) =>
	P.page.evaluate(() => {
		let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		/** @type {Record<string, any>} */
		const out = {};
		g.traverse((o) => {
			if (o.userData?.spawnPoint) out[o.name] = o.userData.spawnPoint;
		});
		return out;
	});
const kitSlice = (P) => P.page.evaluate(async () => JSON.parse(JSON.stringify((await /** @type {any} */ (window).__tp.test.v1.kit).kit.impls.starts.extra.current())));
const others = (P, peopleOnly = false) => P.page.evaluate((only) => /** @type {any} */ (window).__tp.test.v1.playSpawn.otherPlayerIds(only), peopleOnly);
/** how many open links this page holds (the mesh: an edit reaches only the peers a page is linked to) */
const links = (P) => P.page.evaluate(() => new Promise((r) => /** @type {any} */ (window).__tp.test.v1.peers.subscribe((p) => r(Object.values(p?.connections ?? {}).filter((c) => /** @type {any} */ (c)?.open).length))()));
const avatarsOn = (P) => P.page.evaluate(() => { const s = /** @type {any} */ (window).__tp.test.v1.playSpawn; return s.avatarPositions(s.otherPlayerIds()); });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const uuids = await A.page.evaluate(async (points) => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const THREE = await s.THREE;
		const sp = await s.scenePhysics;
		sp.setScenePhysics({ play: { spawn: { position: [0, 0, 0], yaw: 0 } } });
		let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const floor = new THREE.Mesh(new THREE.BoxGeometry(30, 0.2, 30), new THREE.MeshStandardMaterial({ color: 0x888888 }));
		floor.name = 'Floor';
		floor.position.set(0, -0.1, 0);
		g.add(floor);
		/** @type {Record<string, string>} */
		const ids = {};
		for (const p of points) {
			const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 0.6), new THREE.MeshStandardMaterial({ color: 0x3377ff }));
			box.name = p.name;
			box.position.set(p.at[0], 0.02, p.at[1]);
			g.add(box);
			ids[p.name] = box.uuid;
		}
		g.updateMatrixWorld(true);
		s.commandsHandler.pokeScene?.();
		return ids;
	}, POINTS);

	const J0 = await h.setupPageQuiet(browser, 'J0', [A]);
	await h.connect(J0, A);
	const J1 = await h.setupPageQuiet(browser, 'J1', [A, J0]);
	await h.connect(J1, A);
	await h.eventually(() => marksOn(J1).then(() => J1.page.evaluate(() => { let g; /** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g.getObjectByName('Start south east'); })), (v) => v === true, 'premise: the second joiner holds the four boxes', 60000);

	console.log('\n=== 1. an old scene: one start, no rule ===');
	{
		const spots = await playAll([J0, J1]);
		console.log('spots', short(spots.map((s) => ({ at: s.at.map((v) => +v.toFixed(2)), rule: s.pick?.rule, slot: s.pick?.slot }))));
		h.check(spots.every((s) => s.pick?.rule === 'ring'), `1. both starts came from the ring rule (${spots.map((s) => s.pick?.rule).join(', ')})`);
		h.check(spots.every((s) => flat(s.at, [0, 0, 0]) <= 2.6), `1. both stand around the scene's start (${spots.map((s) => flat(s.at, [0, 0, 0]).toFixed(2)).join(', ')} m from it)`);
		h.check(flat(spots[0].at, spots[1].at) >= 1 - 1e-6, `1. the two are at least 1 m apart (${flat(spots[0].at, spots[1].at).toFixed(2)} m)`);
		h.check(spots.every((s) => !pointAt(s.at)), '1. nobody was dealt onto an unmarked box');
		const block = await playBlock(A);
		h.check(block && !('starts' in block), '1. the play block has no starts key: ' + short(block));
		await stop(J0);
		await stop(J1);
	}

	console.log('\n=== 2. the AI marks the start points and sets the rule ===');
	{
		let changed = 0;
		const B = await startBridge([BASE + '/#' + A.id], () => changed++);
		try {
			await h.approveButton(A.page).click({ timeout: 120000 });
			await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
			let st = null;
			for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
				st = json(await call(B.client, 'status'));
				if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
			}
			h.check(st?.joined === true, 'premise: the agent joined');
			if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
			// the agent's page edits the scene itself: its edits reach the peers it is linked to, so the mesh first
			for (const P of [J0, J1]) await h.eventually(() => links(P), (n) => n >= 3, `${P.id} is linked to the host, the other joiner and the agent`, 60000);
			await h.eventually(() => others(A), (ids) => ids.length === 3, 'the host lists the agent beside the two joiners', 30000);
			h.check((await others(A, true)).length === 2, '2. the agent is not one of the people the rules deal (two, of three peers)');
			const set = json(await call(B.client, 'game_setup', { action: 'spawn', points: POINTS.map((p) => ({ object: uuids[p.name], team: p.team, order: p.order })), rule: 'slots' }));
			h.check(!set.error && set.starts?.rule === 'slots' && set.startPoints?.length === 4, '2. game_setup spawn answers the rule and four start points: ' + short(set));
			h.check((await playBlock(A))?.spawn?.position?.join() === '0,0,0', "2. the scene's own start is left alone");
			await h.eventually(() => marksOn(A), (m) => POINTS.every((p) => m[p.name]?.team === p.team && m[p.name]?.order === p.order), '2. the host holds the four marks (team + order)', 20000);
			await h.eventually(() => marksOn(J0), (m) => POINTS.every((p) => m[p.name]?.team === p.team && m[p.name]?.order === p.order), '2. a joiner holds the four marks', 30000);
			await h.eventually(() => playBlock(J0), (b) => b?.starts?.rule === 'slots', '2. a joiner holds the rule', 30000);
			const env = json(await call(B.client, 'set_look', { action: 'environment' }));
			h.check(env.play?.starts?.rule === 'slots' && env.play?.startPoints?.length === 4 && env.play.startPoints.some((p) => p.uuid === uuids['Start south east'] && p.team === 2 && p.order === 4), '2. set_look environment reads them back: ' + short(env.play));
			const team = json(await call(B.client, 'game_setup', { action: 'spawn', rule: 'team', teams: 3 }));
			h.check(team.starts?.rule === 'team' && team.starts?.teams === 3, '2. game_setup spawn sets the team rule and the team count: ' + short(team.starts));
			const bad = json(await call(B.client, 'game_setup', { action: 'spawn', rule: 'nearest' }));
			h.check(typeof bad.error === 'string' && /ring/.test(bad.error), '2. an unknown rule is refused in words: ' + short(bad));
			const gone = json(await call(B.client, 'game_setup', { action: 'spawn', points: [{ object: uuids['Start north west'], remove: true }], rule: 'slots', teams: 2 }));
			h.check(gone.startPoints?.length === 3 && gone.starts?.rule === 'slots', '2. remove: true takes a mark off: ' + short(gone.startPoints));
			const back = json(await call(B.client, 'game_setup', { action: 'spawn', points: [{ object: uuids['Start north west'], team: 1, order: 1 }] }));
			h.check(back.startPoints?.length === 4, '2. and it is marked again');
		} finally {
			await bounded(B.client.close().catch(() => {}), 10000);
		}
		await h.eventually(() => others(A), (ids) => ids.length === 2, 'the agent left: the host counts two other players', 60000);
		await h.eventually(() => others(J0), (ids) => ids.length === 2, 'the agent left the joiner too', 60000);
		await h.eventually(() => others(J1), (ids) => ids.length === 2, 'and the second joiner', 60000);
	}

	console.log('\n=== 3. slots: two players, two start points ===');
	let standing = [];
	{
		await h.eventually(() => playBlock(J1), (b) => b?.starts?.rule === 'slots', 'premise: the second joiner holds the rule', 30000);
		await h.eventually(() => marksOn(J1), (m) => Object.keys(m).length === 4, 'premise: the second joiner holds the four marks', 30000);
		const spots = await playAll([J0, J1]);
		console.log('spots', short(spots.map((s) => ({ at: s.at.map((v) => +v.toFixed(2)), rule: s.pick?.rule, slot: s.pick?.slot }))));
		const on = spots.map((s) => pointAt(s.at));
		h.check(spots.every((s) => s.pick?.rule === 'slots'), `3. both starts came from the slots rule (${spots.map((s) => s.pick?.rule).join(', ')})`);
		h.check(on.every(Boolean), `3. each player stands on a start point (${on.map((p) => p?.name ?? 'none').join(' / ')})`);
		h.check(on[0] && on[1] && on[0].name !== on[1].name, '3. two players, two different start points');
		h.check(spots.every((s) => Math.abs(s.at[1] - 1.7) < 0.2), `3. every eye on the floor + 1.7 m (${spots.map((s) => s.at[1].toFixed(2)).join(', ')})`);
		standing = spots;
	}

	console.log('\n=== 4. a late joiner into the game under way ===');
	const J2 = await h.setupPageQuiet(browser, 'J2', [A, J0, J1]);
	{
		await h.connect(J2, A);
		await h.eventually(() => playBlock(J2), (b) => b?.starts?.rule === 'slots', 'premise: the late joiner holds the rule', 60000);
		await h.eventually(() => marksOn(J2), (m) => Object.keys(m).length === 4, 'premise: the late joiner holds the four marks', 60000);
		// the two players' avatars must be on its page before it plays (a joiner who presses Play before it is linked
		// to a player cannot stand clear of them: the ring's rule too)
		await h.eventually(() => avatarsOn(J2), (av) => standing.every((s) => av.some((a) => flat(a, s.at) < 0.5)), 'premise: the late joiner sees both players where they stand', 60000);
		const [mine] = await playAll([J2]);
		const now = [await where(J0), await where(J1)];
		console.log('late', short({ at: mine.at.map((v) => +v.toFixed(2)), pick: mine.pick, others: now.map((s) => s.at.map((v) => +v.toFixed(2))) }));
		h.check(now.every((s, i) => flat(s.at, standing[i].at) < 0.05), '4. the two players already standing were not moved');
		h.check(mine.pick?.rule === 'slots', `4. the late joiner's start came from the slots rule (${mine.pick?.rule})`);
		const closest = Math.min(...now.map((s) => flat(s.at, mine.at)));
		h.check(closest >= 1 - 1e-6, `4. clear of both players (closest ${closest.toFixed(2)} m)`);
		h.check(!!pointAt(mine.at, 2.6), '4. on or around a start point, not the bare scene start');
		for (const P of [J0, J1, J2]) await stop(P);
	}

	console.log('\n=== 5. teams ===');
	{
		await A.page.evaluate(async (ids) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			(await s.scenePhysics).setScenePhysics({ play: { starts: { rule: 'team', teams: 3, fall: -50 } } });
			const starts = (await s.kit).kit.impls.starts;
			for (const id of ids.play) starts.setTeam(2, id);
			// the team rule deals every person in the session, playing or not, by peer id: the host and the idle J2 go to
			// team 3 (no points), so team 1 below is J0 alone and team 2 is J0 + J1 whatever the ids (else a third team 1
			// member takes a point about one run in three)
			for (const id of ids.idle) starts.setTeam(3, id);
		}, { play: [J0.id, J1.id], idle: [A.id, J2.id] });
		for (const P of [J0, J1]) {
			await h.eventually(() => playBlock(P), (b) => b?.starts?.rule === 'team', `${P.id} holds the team rule`, 30000);
			await h.eventually(() => kitSlice(P), (k) => k.team?.[J0.id] === 2 && k.team?.[J1.id] === 2, `${P.id} holds both team rows`, 30000);
		}
		const spots = await playAll([J0, J1]);
		const on = spots.map((s) => pointAt(s.at));
		console.log('spots', short(spots.map((s, i) => ({ at: s.at.map((v) => +v.toFixed(2)), team: s.pick?.team, on: on[i]?.name }))));
		h.check(spots.every((s) => s.pick?.rule === 'team' && s.pick?.team === 2), `5. both are on team 2 (${spots.map((s) => s.pick?.team).join(', ')})`);
		h.check(on.every((p) => p?.team === 2), `5. both start on team 2's points (${on.map((p) => p?.name ?? 'none').join(' / ')})`);
		h.check(on[0] && on[1] && on[0].name !== on[1].name, '5. team mates take different points');
		// moved to team 1 mid-game: the kit's Respawn puts that player on a team 1 point
		await J0.page.evaluate(async () => {
			const starts = (await /** @type {any} */ (window).__tp.test.v1.kit).kit.impls.starts;
			/** @type {any} */ (window).__respawned = [];
			starts.on('respawned', (/** @type {any} */ e) => /** @type {any} */ (window).__respawned.push(e?.why ?? e));
		});
		await A.page.evaluate(async (id) => (await /** @type {any} */ (window).__tp.test.v1.kit).kit.impls.starts.setTeam(1, id), J0.id);
		await h.eventually(() => kitSlice(J0), (k) => k.team?.[J0.id] === 1, 'the joiner holds its new team row', 30000);
		const moved = await J0.page.evaluate(async () => {
			const starts = (await /** @type {any} */ (window).__tp.test.v1.kit).kit.impls.starts;
			return { moved: starts.respawn(), team: starts.team() };
		});
		await J0.page.waitForTimeout(600);
		const after = await where(J0);
		h.check(moved.moved === true && moved.team === 1, '5. Respawn moved the player; My team says 1: ' + short(moved));
		h.check(pointAt(after.at)?.team === 1, `5. the respawn landed on a team 1 point (${pointAt(after.at)?.name ?? 'none'})`);
		const fired = await J0.page.evaluate(() => /** @type {any} */ (window).__respawned);
		h.check(fired.length === 1 && fired[0] === 'respawn', '5. "respawned" fired once on that player: ' + short(fired));
		h.check(flat((await where(J1)).at, spots[1].at) < 0.05, '5. the other player was not moved');
		for (const P of [J0, J1]) await stop(P);
	}

	console.log('\n=== 7. Configure Scene > Play: the start rule rows (desktop, phone), the menu\'s eight teams, the session seed ===');
	{
		// the phone: a page dials at desktop width (the dial field is not on a phone's first screen), then is a 385 px phone
		const P = await h.setupPageQuiet(browser, 'P', [A, J0, J1, J2]);
		await h.connect(P, A);
		await P.page.setViewportSize({ width: 385, height: 864 });
		await h.eventually(() => P.page.evaluate(async () => { let v; (await /** @type {any} */ (window).__tp.test.v1.phoneShell).phoneShell.subscribe((x) => (v = x))(); return v; }), (v) => v === true, 'premise: the 385 px page is in the phone shell', 20000);
		await h.eventually(() => playBlock(P), (b) => b?.starts?.rule === 'team', 'premise: the phone holds the team rule', 60000);
		const undos = (Q) => Q.page.evaluate(async () => { let v; (await /** @type {any} */ (window).__tp.test.v1.history).undoStack.subscribe((x) => (v = x))(); return v.length; });
		const undo = (Q) => Q.page.evaluate(async () => (await /** @type {any} */ (window).__tp.test.v1.history).undo());
		const openPlay = (Q) => Q.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.openSceneSection('Play'));
		const rulePicked = (Q) => Q.page.locator('#physics-play-starts-rule [role="radio"][aria-checked="true"]').innerText().catch(() => '');

		// 7.1 desktop: the rule row shows the scene's rule; Random is one press, one undo step, and the peers hold it
		await openPlay(A);
		await h.eventually(() => rulePicked(A), (t) => /team/i.test(t), '7.1 premise: the desktop row shows the team rule', 20000);
		const n0 = await undos(A);
		await A.page.locator('#physics-play-starts-rule-random').click();
		await h.eventually(() => playBlock(A), (b) => b?.starts?.rule === 'random', '7.1 the Random press sets the rule', 10000);
		// a hand edit becomes its undo step when its burst seals (sceneSetupHistory handSeal), a moment after the write
		await h.eventually(() => undos(A), (n) => n === n0 + 1, `7.1 one undo step (from ${n0})`, 10000);
		for (const Q of [J0, P]) await h.eventually(() => playBlock(Q), (b) => b?.starts?.rule === 'random', `7.1 ${Q.id} holds the random rule`, 30000);
		await undo(A);
		h.check((await playBlock(A))?.starts?.rule === 'team', '7.1 one undo puts the team rule back: ' + short((await playBlock(A))?.starts));
		await h.eventually(() => playBlock(J0), (b) => b?.starts?.rule === 'team', '7.1 and the peers follow the undo', 30000);

		// 7.2 phone: the same rows; the team count (Team shows it, 2-8) and the fall switch
		await openPlay(P);
		await h.eventually(() => P.page.locator('#physics-play-starts-teams').isVisible().catch(() => false), (v) => v === true, '7.2 the phone shows the Teams row under the team rule', 20000);
		const n1 = await undos(P);
		await P.page.locator('#physics-play-starts-teams').click();
		await P.page.locator('[role="listbox"] [role="option"]', { hasText: '8 teams' }).click();
		await h.eventually(() => playBlock(P), (b) => b?.starts?.teams === 8, '7.2 the phone picks 8 teams', 10000);
		await h.eventually(() => undos(P), (n) => n === n1 + 1, `7.2 one undo step on the phone (from ${n1})`, 10000);
		await h.eventually(() => playBlock(A), (b) => b?.starts?.rule === 'team' && b?.starts?.teams === 8, '7.2 the host holds 8 teams', 30000);
		await P.page.locator('#physics-play-starts-fall').click();
		await h.eventually(() => playBlock(A), (b) => b?.starts && b.starts.fall === null, '7.2 the fall switch off reaches the host (fall null)', 30000);
		await P.page.locator('#physics-play-starts-fall').click();
		await h.eventually(() => playBlock(A), (b) => b?.starts?.fall === -50, '7.2 and on again: -50 m', 30000);
		await P.page.locator('#physics-play-starts-rule-ring').click();
		await P.page.locator('#physics-play-starts-teams').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
		h.check((await P.page.locator('#physics-play-starts-teams').count()) === 0, '7.2 the Teams row is gone under ring');
		await h.eventually(() => playBlock(A), (b) => b?.starts?.rule === 'ring' && b.starts.teams === 8, '7.2 ring keeps the team count (not the default: the key stays)', 30000);

		// 7.3 the object menu: Start point offers all eight teams in three rows
		const menu = await A.page.evaluate(async (id) => {
			const rows = (await /** @type {any} */ (window).__tp.test.v1.objectMenu).buildObjectMenuItems(id).find((r) => r.label === 'Start point')?.children ?? [];
			return rows.map((r) => ({ label: r.label, checked: !!r.checked, note: r.note ?? null, kids: (r.children ?? []).map((k) => k.label + (k.checked ? '*' : '')) }));
		}, uuids['Start south east']);
		h.check(menu.map((r) => r.label).join() === 'Any team,Team,Remove start point', '7.3 three rows: ' + short(menu.map((r) => r.label)));
		const teamRow = menu.find((r) => r.label === 'Team');
		h.check(teamRow?.kids.length === 8 && teamRow.kids[1] === 'Team 2*' && teamRow.note === '2', '7.3 Team holds Team 1-8, Team 2 picked and noted: ' + short(teamRow));
		const n2 = await undos(A);
		await A.page.evaluate(async (id) => {
			const rows = (await /** @type {any} */ (window).__tp.test.v1.objectMenu).buildObjectMenuItems(id).find((r) => r.label === 'Start point').children;
			rows.find((r) => r.label === 'Team').children.find((k) => k.label === 'Team 7').action();
		}, uuids['Start south east']);
		await h.eventually(() => undos(A), (n) => n === n2 + 1, '7.3 Team 7 is one undo step', 10000);
		for (const Q of [A, J0, P]) await h.eventually(() => marksOn(Q), (m) => m['Start south east']?.team === 7 && m['Start south east']?.order === 4, `7.3 ${Q.id} holds team 7 on the box (order kept)`, 30000);
		await undo(A);
		await h.eventually(() => marksOn(J0), (m) => m['Start south east']?.team === 2, '7.3 one undo gives team 2 back, on the peers too', 30000);
		await P.page.context().close();

		// 7.4 random: one seed per session (the host's), so every page agrees on a Play start; a respawn moves on
		await A.page.evaluate(async () => (await /** @type {any} */ (window).__tp.test.v1.scenePhysics).setScenePhysics({ play: { starts: { rule: 'random', teams: 2, fall: -50 } } }));
		for (const Q of [J0, J1, J2]) await h.eventually(() => playBlock(Q), (b) => b?.starts?.rule === 'random', `7.4 premise: ${Q.id} holds the random rule`, 30000);
		const spots = await playAll([A, J0, J1, J2]);
		const seeds = spots.map((s) => s.pick?.seed);
		console.log('random', short(spots.map((s) => ({ at: s.at.map((v) => +v.toFixed(2)), rule: s.pick?.rule, seed: s.pick?.seed }))));
		h.check(spots.every((s) => s.pick?.rule === 'random'), `7.4 every start came from the random rule (${spots.map((s) => s.pick?.rule).join(', ')})`);
		h.check(typeof seeds[0] === 'string' && seeds[0].length > 0 && seeds.every((v) => v === seeds[0]), `7.4 one seed on all four pages, the host's (${seeds.join(', ')})`);
		h.check(spots.every((s) => !!pointAt(s.at, 2.6)), `7.4 each player on or around a start point (${spots.map((s) => pointAt(s.at, 2.6)?.name ?? 'none').join(' / ')})`);
		h.check((await Promise.all([A, J0].map(playBlock))).every((b) => b?.starts && !('seed' in b.starts)), '7.4 the seed is not in the scene state (never saved)');
		await J0.page.evaluate(async () => (await /** @type {any} */ (window).__tp.test.v1.kit).kit.impls.starts.respawn());
		const again = await where(J0);
		// the count is this page's respawns (J0 respawned in section 5 too)
		h.check(new RegExp('^' + seeds[0] + ':[1-9][0-9]*$').test(again.pick?.seed ?? ''), `7.4 a respawn moves the seed on: the session's + this page's respawn count (${again.pick?.seed})`);
		for (const Q of [A, J0, J1, J2]) await stop(Q);
	}

	console.log('\n=== 6. a fall puts the walker back on their start ===');
	{
		await A.page.evaluate(async () => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			(await s.scenePhysics).setScenePhysics({ ground: { enabled: false, height: 0 }, play: { starts: { rule: 'slots', teams: 2, fall: -6 } } });
			s.setActiveGraph(s.SCENE_GRAPH);
			s.flowNodes.set([{ id: 'cc', type: 'charcontroller', position: { x: 0, y: 0 }, data: { type: 'charcontroller', mode: 'walk', speed: 0.05, jumpHeight: 1, eyeHeight: 1.7, gravity: true }, class: 'w-[150px]' }]);
			s.flowEdges.set([]);
			const starts = (await s.kit).kit.impls.starts;
			/** @type {any} */ (window).__respawned = [];
			starts.on('respawned', (/** @type {any} */ e) => /** @type {any} */ (window).__respawned.push(e?.why ?? e));
		});
		const [start] = await playAll([A]);
		console.log('start', short({ at: start.at.map((v) => +v.toFixed(2)), pick: start.pick, avatars: await avatarsOn(A) }));
		const home = pointAt(start.at, 2.6);
		h.check(!!home, `6. premise: the host stands on or around a start point (${home?.name ?? 'none'})`);
		await A.page.waitForTimeout(1500);
		const stood = await where(A);
		h.check(flat(stood.at, start.at) < 0.3 && stood.at[1] > 1, `6. premise: the walker stands there (eye ${stood.at[1].toFixed(2)} m), no respawn yet`);
		h.check((await A.page.evaluate(() => /** @type {any} */ (window).__respawned)).length === 0, '6. standing on the floor fires no respawn');
		// off the edge of the floor (30 m wide), over nothing
		const lowest = await A.page.evaluate(async () => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			let cam;
			s.playerCam.subscribe((v) => (cam = v))();
			cam.position.x = -40;
			cam.updateMatrixWorld(true);
			let low = cam.position.y;
			const until = Date.now() + 30000;
			while (Date.now() < until && !(/** @type {any} */ (window).__respawned.length)) {
				low = Math.min(low, cam.position.y);
				await new Promise((r) => requestAnimationFrame(r));
			}
			return low;
		});
		const fired = await A.page.evaluate(() => /** @type {any} */ (window).__respawned);
		h.check(fired.length >= 1 && fired[0] === 'fall', `6. "respawned" fired with why fall (${short(fired)}; lowest eye ${lowest.toFixed(1)} m)`);
		h.check(lowest < 0, `6. the walker did fall first (lowest eye ${lowest.toFixed(1)} m)`);
		await A.page.waitForTimeout(1500);
		const back = await where(A);
		console.log('back', short({ at: back.at.map((v) => +v.toFixed(2)), pick: back.pick, avatars: await avatarsOn(A) }));
		h.check(pointAt(back.at, 2.6)?.name === home?.name && back.at[1] > 1, `6. back on the same start point, standing (${back.at.map((v) => v.toFixed(2)).join(', ')}; ${pointAt(back.at, 2.6)?.name ?? 'none'})`);
		h.check((await A.page.evaluate(() => /** @type {any} */ (window).__respawned)).length === fired.length, '6. and no second respawn while standing there');
		await stop(A);
	}
	await h.finish(browser);
});
