// TEMP-12: the `ai-starter` template is the one place to start building with the AI (it took over from
// `agent-workshop` and `game-plot`). The file is authored ONLY through the app's agent tools
// (scripts/templates/ai-starter.cjs: agentSteps). This is its scripted play test, and the proof that a
// connected AI can build on it. The file comes from the sibling scenes checkout
// (templates/ai-starter/scene.tpscene) or AI_STARTER_TPSCENE=<path> (a lane builds it into a scratch
// folder with `--only ai-starter --out`). Skip-never-fail when neither exists.
//   1  the file: the plot, the workbench corner, the arch, four gems, a spawn, walking, and no old value
//      or logic node (each gem is a Pickup and a Tally counts them: library instances, pinned)
//   2  Play: the walker stands on the ground at the start pad, the tally reads 0
//   3  held W from in front of Gem 1 walks the player into it (real keys, real physics): "Gem 1 of 4"
//   4  the other three: "All 4 gems found!" (the GOAL), each gem announced once
//   5  the AI builds on it through the agent package: it finds the table, stands a vase on it, and
//      "undo that" takes the vase away again
//
//   AI_STARTER_TPSCENE=<file> APP_URL=https://theprototype.app:5800/ node tests/e2e/ai-starter-play.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const SCENES_REPO = [path.resolve(__dirname, '../../../theprototype.app-scenes'), path.resolve(__dirname, '../../../scenes')].find((p) => fs.existsSync(p));
const TPSCENE = process.env.AI_STARTER_TPSCENE || (SCENES_REPO && path.join(SCENES_REPO, 'templates/ai-starter/scene.tpscene'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const OLD_VALUE_OR_LOGIC = ['math', 'compare', 'gate', 'select', 'maprange', 'random', 'latch', 'counter', 'once', 'clamp', 'logic', 'not', 'and', 'or'];
const S = (page, fn, arg) => page.evaluate(fn, arg);
const graphs = (page) => S(page, () => new Promise((r) => window.__tp.test.v1.flowGraphs.subscribe((g) => r(JSON.parse(JSON.stringify(g))))()));
const handles = (page, id) =>
	S(page, (id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__handles : null;
	}, id);
const objects = (page) =>
	S(page, () => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		/** @type {Record<string, {uuid: string, visible: boolean, physics: any}>} */ const out = {};
		g?.traverse((o) => {
			if (o.name && !out[o.name]) out[o.name] = { uuid: o.uuid, visible: o.visible, physics: o.userData?.physics ?? null };
		});
		return out;
	});
const said = (page) =>
	S(page, () => {
		let log = [];
		window.__tp.test.v1.gameAnnounce?.announceLog?.subscribe((v) => (log = v))();
		return log.map((l) => l.text);
	});
const walker = (page) =>
	S(page, () => {
		let st;
		window.__tp.test.v1.charController.walkerState.subscribe((v) => (st = v))();
		return st ? { source: st.source, grounded: st.grounded, ground: st.ground } : null;
	});
const eye = (page) =>
	S(page, () => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((c) => (cam = c))();
		return cam.getWorldPosition(cam.position.clone()).toArray();
	});
/** put the player at a spot (the rig the walker carries) */
const stand = (page, p) =>
	S(page, (e) => {
		let cam;
		window.__tp.test.v1.globalCamera.subscribe((v) => (cam = v))();
		cam.position.set(e[0], e[1], e[2]);
		cam.updateMatrixWorld(true);
	}, p);
const walkInto = (page, uuid) => S(page, (u) => window.__tp.test.v1.flowRuntime.fireObjectEnter(u, 'player'), uuid);
const GEMS = ['Gem 1', 'Gem 2', 'Gem 3', 'Gem 4'];
const THINGS = ['Ground', 'Start pad', 'Fire pit', 'Sun', 'Workshop floor', 'Table', 'Crate', 'Ball', 'Door', 'Lamp', 'Lamp base', 'Lamp shade', 'Lamp light', 'Finish arch', 'Arch left', 'Arch right', 'Arch top', ...GEMS];

h.run(async () => {
	if (!TPSCENE || !fs.existsSync(TPSCENE)) h.fixtureMissing('templates/ai-starter/scene.tpscene in a sibling scenes checkout and no AI_STARTER_TPSCENE');
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const page = A.page;
	await h.answerRestore(A).catch(() => {});

	console.log('\n=== 1. the file ===');
	await S(page, async (arr) => {
		const s = window.__tp.test.v1;
		const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
		await s.sessions.applySession(payload, { backup: false });
	}, Array.from(fs.readFileSync(TPSCENE)));
	await h.eventually(() => objects(page), (o) => THINGS.every((n) => o[n]), '1. the plot, the workbench corner, the arch and four gems are in the scene (' + THINGS.length + ' named things)', 30000);
	const obj = await objects(page);
	h.check(GEMS.every((n) => obj[n]?.physics?.sensor === true), '1. the gems are sensors (walked into, not bumped)');
	const spawn = await S(page, async () => {
		const sp = await window.__tp.test.v1.scenePhysics;
		let v;
		sp.scenePhysicsState_.subscribe((x) => (v = x))();
		return v?.play?.spawn ?? null;
	});
	h.check(Array.isArray(spawn?.position) && spawn.position[2] === 12, '1. the file has a spawn on the start pad (' + JSON.stringify(spawn) + ')');
	const all = await graphs(page);
	const every = Object.values(all).flatMap((g) => g.nodes ?? []);
	const scene = all.scene?.nodes ?? [];
	h.check(every.filter((n) => n.type === 'charcontroller').map((n) => n.data?.mode).join() === 'walk', '1. one Character Controller in walk mode');
	const old = every.filter((n) => OLD_VALUE_OR_LOGIC.includes(n.type)).map((n) => n.type);
	h.check(old.length === 0, '1. no old value or logic node in any graph (' + JSON.stringify(old) + ')');
	const inst = scene.filter((n) => n.type === 'script');
	const uses = inst.map((n) => String(n.data?.use ?? '').replace(/@.*/, '')).sort();
	h.check(JSON.stringify(uses) === JSON.stringify(['std/pickup', 'std/pickup', 'std/pickup', 'std/pickup', 'std/tally']), '1. the gem count is five library instances: ' + uses.join(' '));
	const lib = await S(page, () => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	h.check(inst.length === 5 && inst.every((n) => !('code' in n.data) && lib[n.data.use]?.hash === n.data.hash), '1. each one is a pin on the file\'s own library (no code of its own)');
	h.check(Object.keys(lib).length === 2, '1. the file embeds the two modules it uses, once each (' + Object.keys(lib).join(' ') + ')');
	const tally = scene.find((n) => n.data?.label === 'Gems found')?.id;

	console.log('\n=== 2. Play ===');
	await S(page, () => window.__tp.test.v1.isLocked.set(true));
	await h.eventually(() => walker(page), (s) => !!s && s.source === 'rapier' && s.grounded && Math.abs(s.ground) < 0.2, '2. the walker stands on the ground (physics tier)', 60000);
	const e0 = await eye(page);
	h.check(Math.abs(e0[0]) < 0.5 && Math.abs(e0[2] - 12) < 0.5, '2. Play starts on the start pad (' + e0.map((v) => v.toFixed(2)).join(', ') + ')');
	await h.eventually(() => handles(page, tally), (v) => v?.count === 0 && v.left === 4, '2. the tally reads 0 gems, 4 left', 30000);
	await page.waitForTimeout(600); // the event pass reads "not taken" once before the first take

	console.log('\n=== 3. walk into Gem 1 ===');
	await S(page, () => window.__tp.test.v1.gameAnnounce?.clearAnnounceLog?.());
	await stand(page, [4, 1.75, 11]);
	await page.waitForTimeout(500);
	await page.keyboard.down('KeyW');
	const t0 = Date.now();
	let took = false;
	while (Date.now() - t0 < 30000 && !took) {
		await page.waitForTimeout(150);
		took = (await said(page)).includes('Gem 1 of 4');
	}
	await page.keyboard.up('KeyW');
	h.check(took, '3. held W: walking into Gem 1 is announced, "Gem 1 of 4" (' + JSON.stringify(await said(page)) + ')');
	await h.eventually(() => objects(page), (o) => o['Gem 1'].visible === false, '3. the gem is gone from the plot');
	await h.eventually(() => handles(page, tally), (v) => v?.count === 1, '3. the tally reads 1', 5000);

	console.log('\n=== 4. the other three: the goal ===');
	for (let i = 1; i < 4; i++) await walkInto(page, obj[GEMS[i]].uuid);
	await h.eventually(() => said(page), (l) => l.includes('All 4 gems found!'), '4. GOAL: "All 4 gems found!" is announced');
	await walkInto(page, obj[GEMS[1]].uuid);
	await page.waitForTimeout(600);
	const log = await said(page);
	h.check(log.filter((t) => /^Gem \d of 4$/.test(t)).length <= 4 && log.filter((t) => t === 'All 4 gems found!').length === 1, '4. a gem touched again is not counted again (' + JSON.stringify(log) + ')');
	await h.eventually(() => objects(page), (o) => GEMS.every((g) => o[g].visible === false), '4. every gem is gone');
	await h.leavePlay(A);

	console.log('\n=== 5. the AI builds on it ===');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, '5. the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await wait(1000);
		}
		h.check(st?.joined && !st.loading, '5. the agent joined the session');
		const listed = JSON.stringify(json(await call(B.client, 'list_scene', {})));
		h.check(['Table', 'Fire pit', 'Finish arch', 'Gem 1', 'Door'].every((n) => listed.includes('"' + n + '"')), '5. list_scene names the things the docs ask about (table, fire pit, arch, gem, door)');
		const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Cylinder', name: 'Vase', params: [0.08, 0.14, 0.4], position: [-7.4, 0, 6], snap: 'floor', color: '#c8553d' }] }));
		await h.eventually(() => objects(page), (o) => !!o['Vase'], '5. "put a vase on the table": create_objects made it (' + JSON.stringify(made).slice(0, 200) + ')');
		const vaseY = () =>
			S(page, () => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				const v = g.getObjectByName('Vase');
				if (!v) return null;
				v.updateWorldMatrix(true, false);
				const box = new window.__tp.test.v1.THREE.Box3().setFromObject(v);
				return { base: box.min.y, top: box.max.y };
			});
		h.check(made?.created?.[0]?.placed?.on === 'Table', '5. the answer says where it stands: on the Table (' + JSON.stringify(made?.created?.[0]?.placed).slice(0, 160) + ')');
		await h.eventually(vaseY, (v) => !!v && Math.abs(v.base - 0.85) < 0.03 && Math.abs(v.top - 1.25) < 0.03, '5. it stands ON the table (snap: floor; base at the table top 0.85, 0.4 m tall)', 10000);
		json(await call(B.client, 'history', { action: 'undo' }));
		await h.eventually(() => objects(page), (o) => !o['Vase'], '5. "undo that": the vase is gone again');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
