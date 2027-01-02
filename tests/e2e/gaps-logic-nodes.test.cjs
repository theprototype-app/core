// gaps-logic-nodes END TO END, BUILT THROUGH THE AGENT PACKAGE (a real MCP stdio client on tools/agent/src/cli.js) and
// played on the host page. The gaps ten template scenes hit, each with its fix:
//   1  create_flow_nodes takes "e.out" / "e.event" for the main output of a node with named outputs (On Enter)
//   2  On Enter Area: fires when the player walks within the radius; once: true holds for the rest of the Play
//   3  radius rings: selecting the object shows one ring per Proximity / On Enter Area / walk-up talk; none in Play
//   4  Objectives: three steps in any order, `done` pulses at the last one, not before, and a shared "add" behind it
//      counts ONCE with a second peer connected (the agent): the event takes the stamp of the pulse that caused it
//   5  Turntable: the object turns in Play
//   6  a goal pickup pulses "goal collected", not "collected", and is not counted among the coins ("all taken")
//   7  set_dialogue lines take `if`: the line shown follows a variable
// Red on the base (origin/main): onarea, turntable and std/objectives are unknown node types; "e.out" is refused.
// Run: e2e-slot --dev <tree> 6341 -- node tests/e2e/gaps-logic-nodes.test.cjs
const h = require('./helpers.cjs');

const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const short = (/** @type {any} */ v) => JSON.stringify(v ?? null).slice(0, 400);

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: gaps-logic-nodes passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (/** @type {string} */ name, /** @type {any} */ args) => json(await call(B.client, name, args));
	const E = (/** @type {Function} */ fn, /** @type {any} */ arg) => A.page.evaluate(/** @type {any} */ (fn), arg);
	const vars = () =>
		E(() => {
			/** @type {any} */
			let g;
			/** @type {any} */ (window).__tp.test.v1.gameState.gameState.subscribe((/** @type {any} */ v) => (g = v))();
			return { ...(g?.vars ?? {}) };
		});
	const graph = (/** @type {string} */ id) =>
		E((/** @type {string} */ g) => {
			const doc = /** @type {any} */ (window).__tp.test.v1.graphOf(g);
			return { nodes: (doc?.nodes ?? []).map((/** @type {any} */ n) => ({ id: n.id, type: n.type, data: n.data })), edges: (doc?.edges ?? []).map((/** @type {any} */ e) => ({ source: e.source, target: e.target, sourceHandle: e.sourceHandle ?? null, targetHandle: e.targetHandle ?? null })) };
		}, id);
	const playing = () =>
		E(() => {
			/** @type {any} */
			let v;
			/** @type {any} */ (window).__tp.test.v1.isLocked.subscribe((/** @type {any} */ x) => (v = x))();
			return v === true;
		});
	/** keep the player's eye over a spot until moved again */
	const stand = (/** @type {number[]} */ at) =>
		E((/** @type {number[]} */ a) => {
			const w = /** @type {any} */ (window);
			clearInterval(w.__glnStand);
			/** @type {any} */
			let cam;
			w.__tp.test.v1.globalCamera.subscribe((/** @type {any} */ c) => (cam = c))();
			const put = () => {
				cam.position.set(a[0], a[1] + 1.6, a[2]);
				cam.updateMatrixWorld(true);
			};
			put();
			w.__glnStand = setInterval(put, 50);
		}, at);
	const box = () => E(() => document.querySelector('#dialogue-box .dialogue-text')?.getAttribute('data-full') ?? null);
	const rings = () => E(() => /** @type {any} */ (window).__tp.test.v1.areaRingHelpers.areaRingHelpersDebug());
	const rotY = (/** @type {string} */ u) =>
		E((/** @type {string} */ id) => {
			/** @type {any} */
			let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			return g?.getObjectByProperty('uuid', id)?.rotation.y ?? null;
		}, u);
	const wait = (/** @type {number} */ ms) => A.page.waitForTimeout(ms);
	/** walk away and press E until the box is gone (the first press may only finish the typing) */
	const closeTalk = async () => {
		await stand(FAR);
		for (let i = 0; i < 10 && (await box()) !== null; i++) {
			await A.page.keyboard.press('KeyE');
			await wait(500);
		}
		h.check((await box()) === null, 'premise: the talk closed');
	};
	const FAR = [40, 0, 40];

	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		const prim = (/** @type {string} */ name, /** @type {number[]} */ position, primitive = 'Box', params = [1, 1, 1]) => ({ kind: 'primitive', primitive, params, name, position });
		const made = await ask('create_objects', {
			objects: [
				prim('DoorGLN', [0, 1, -6], 'Box', [1, 2, 0.2]),
				prim('PadOneGLN', [10, 0.1, 0], 'Box', [1, 0.2, 1]),
				prim('PadTwoGLN', [16, 0.1, 0], 'Box', [1, 0.2, 1]),
				prim('PadThreeGLN', [22, 0.1, 0], 'Box', [1, 0.2, 1]),
				prim('SpinnerGLN', [-10, 1, 0]),
				prim('CoinGLN', [4, 0.5, 20], 'Box', [0.3, 0.3, 0.3]),
				prim('FlagGLN', [-4, 0.5, 20], 'Box', [0.3, 1, 0.3]),
				prim('BakerGLN', [-12, 0.9, -12], 'Cylinder', [0.35, 0.35, 1.8])
			]
		});
		/** @type {Record<string, string>} */
		const id = {};
		for (const c of made.created ?? []) id[String(c.name).replace(/GLN$/, '')] = c.uuid;
		h.check(Object.keys(id).length === 8, 'premise: eight objects made by the agent: ' + short(Object.keys(id)));

		console.log('\n=== 1. ".out" names the main output of a node with named outputs ===');
		const alias = await ask('create_flow_nodes', {
			graph: id.PadOne,
			text: 'e = onenter {who: "player"}\nv = setvariable {name: "stepped", op: "add", value: 1}\nw = setvariable {name: "stepped2", op: "add", value: 1}\ne.out -> v.trigger\ne.event -> w.trigger'
		});
		h.check(!alias.error && (alias.errors ?? []).length === 0, '1. "e.out" and "e.event" on an On Enter are accepted: ' + short(alias));
		await h.eventually(
			() => graph(id.PadOne),
			(g) => {
				const enter = g.nodes.find((/** @type {any} */ n) => n.type === 'onenter');
				const out = g.edges.filter((/** @type {any} */ e) => e.source === enter?.id);
				return out.length === 2 && out.every((/** @type {any} */ e) => !e.sourceHandle && e.targetHandle === 'trigger');
			},
			'1. the host holds both edges on the main output (no source handle)',
			20000
		);
		const bad = await ask('create_flow_nodes', { graph: id.PadOne, text: 'e2 = onenter {who: "player"}\nv2 = setvariable {name: "x", op: "add", value: 1}\ne2.nosuch -> v2.trigger' });
		h.check(/out \(the main event output\)/.test(JSON.stringify(bad)), '1. an unknown output name is refused and the refusal lists "out (the main event output)": ' + short(bad));

		console.log('\n=== build: area, objectives, turntable, pickups, talk ===');
		const door = await ask('create_flow_nodes', {
			graph: id.Door,
			text: 'a = onarea {radius: 2.5, once: true}\nv = setvariable {name: "door", op: "add", value: 1}\na -> v.trigger\nb = onarea {radius: 2.5}\nu = setvariable {name: "visits", op: "add", value: 1}\nb.out -> u.trigger'
		});
		h.check(!door.error && (door.errors ?? []).length === 0, 'the door takes two On Enter Area nodes (one once: true): ' + short(door));
		const quest = await ask('create_flow_nodes', {
			graph: 'scene',
			text: [
				`s1 = objectselector {selected: "${id.PadOne}"}`,
				`s2 = objectselector {selected: "${id.PadTwo}"}`,
				`s3 = objectselector {selected: "${id.PadThree}"}`,
				'a1 = onarea {radius: 1.5}',
				'a2 = onarea {radius: 1.5}',
				'a3 = onarea {radius: 1.5}',
				'p = onplaystart',
				'q = std/objectives',
				'd = setvariable {name: "quest", op: "add", value: 1}',
				's1 -> a1.a',
				's2 -> a2.a',
				's3 -> a3.a',
				'a1 -> q.step1',
				'a2 -> q.step2',
				'a3 -> q.step3',
				'p -> q.reset',
				'q.done -> d.trigger',
				'g = kit-pickups-goalCollected',
				'gw = setvariable {name: "won", op: "add", value: 1}',
				'g -> gw.trigger',
				'c = kit-pickups-allCollected',
				'cw = setvariable {name: "allcoins", op: "add", value: 1}',
				'c -> cw.trigger'
			].join('\n')
		});
		h.check(!quest.error && (quest.errors ?? []).length === 0, 'the scene flow takes Objectives over three areas and the two pickup events: ' + short(quest));
		const spin = await ask('create_flow_nodes', { graph: id.Spinner, text: 't = turntable {seconds: 2, ease: 0}' });
		h.check(!spin.error && (spin.errors ?? []).length === 0, 'the spinner takes a Turntable: ' + short(spin));
		const coin = await ask('create_flow_nodes', { graph: id.Coin, text: 'c = kit-pickups-collect {score: 1}' });
		const flag = await ask('create_flow_nodes', { graph: id.Flag, text: 'c = kit-pickups-collect {goal: true}' });
		h.check(!coin.error && !flag.error && (flag.errors ?? []).length === 0, 'a coin and a goal pickup: ' + short(flag));
		const talk = await ask('set_dialogue', {
			object: id.Baker,
			lines: [
				{ text: 'The door is still shut.', if: 'door != 1' },
				{ text: 'You opened the door!', if: 'door = 1' }
			],
			radius: 1.3
		});
		h.check(!talk.error && talk.dialogue?.start === 'near' && !talk.warnings, 'set_dialogue takes `if` on its lines: ' + short(talk));
		await h.eventually(() => graph(id.Baker), (g) => /\[if door != 1\]/.test(g.nodes.find((/** @type {any} */ n) => n.type === 'dialogue')?.data?.script ?? ''), 'the script on the host carries [if door != 1]', 20000);
		await h.eventually(() => graph(id.Flag), (g) => g.nodes.some((/** @type {any} */ n) => n.type === 'kit-pickups-collect' && n.data?.goal === true), 'premise: the flag\'s pickup node reached the host', 20000);

		console.log('\n=== 3. radius rings on the selected object ===');
		await E((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.selectObject(u, true), id.Door);
		await h.eventually(rings, (r) => r.visible && r.drawn === 2 && r.rings.every((/** @type {any} */ x) => x.kind === 'area' && x.radius === 2.5), '3. the door selected: two area rings of 2.5 m are drawn', 15000);
		await E((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.selectObject(u, true), id.Baker);
		await h.eventually(rings, (r) => r.visible && r.drawn === 1 && r.rings[0]?.kind === 'talk' && r.rings[0]?.radius === 1.3, '3. the baker selected: one talk ring of 1.3 m', 15000);
		await E((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.selectObject(u, true), id.PadTwo);
		await h.eventually(rings, (r) => r.visible && r.drawn === 1 && r.rings[0]?.kind === 'area' && r.rings[0]?.radius === 1.5, '3. a pad selected: the scene flow\'s area around it (1.5 m)', 15000);
		await E((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.selectObject(u, true), id.Spinner);
		await h.eventually(rings, (r) => !r.visible && r.drawn === 0, '3. an object with no radius node: no ring', 15000);
		await E((/** @type {string} */ u) => /** @type {any} */ (window).__tp.test.v1.objectActions.selectObject(u, true), id.Door);
		await h.eventually(rings, (r) => r.visible, 'premise: the door\'s rings show before Play', 15000);

		console.log('\n=== Play ===');
		const spin0 = await rotY(id.Spinner);
		await stand(FAR);
		await E(() => /** @type {any} */ (window).__tp.test.v1.playMode.requestPlay({ flat: true }));
		await h.eventually(playing, (v) => v === true, 'the host is in Play', 30000);
		await wait(1500);
		h.check((await rings()).visible === false, '3. in Play no ring is drawn');
		let v = await vars();
		h.check(!v.door && !v.visits && !v.quest && !v.won && !v.allcoins, '2. far from everything, nothing has fired: ' + short(v));

		console.log('\n=== 5. turntable ===');
		const spin1 = await rotY(id.Spinner);
		await wait(700);
		const spin2 = await rotY(id.Spinner);
		h.check(spin0 !== null && spin1 !== spin0 && spin2 !== spin1, `5. the spinner turns in Play (y ${spin0?.toFixed(2)} -> ${spin1?.toFixed(2)} -> ${spin2?.toFixed(2)})`);

		console.log('\n=== 7. the talk follows a variable (door not opened yet) ===');
		await stand([-12, 0, -11]);
		await h.eventually(box, (t) => t === 'The door is still shut.', '7. with door unset the [if door != 1] line shows', 20000);
		await closeTalk();

		console.log('\n=== 2. On Enter Area ===');
		await stand([0, 0, -5]);
		await h.eventually(vars, (x) => x.door === 1 && x.visits === 1, '2. walking within 2.5 m of the door fires both areas once', 20000);
		await wait(1200);
		v = await vars();
		h.check(v.door === 1 && v.visits === 1, '2. standing inside does not fire again: ' + short(v));
		await stand(FAR);
		await wait(1200);
		await stand([0, 0, -5]);
		await h.eventually(vars, (x) => x.visits === 2, '2. leaving and coming back fires the plain area again', 20000);
		await wait(800);
		v = await vars();
		h.check(v.door === 1, '2. once: true held: the door fired only the first time: ' + short(v));

		console.log('\n=== 7. the talk follows a variable (door opened) ===');
		await stand([-12, 0, -11]);
		await h.eventually(box, (t) => t === 'You opened the door!', '7. with door = 1 the [if door = 1] line shows', 20000);
		await closeTalk();

		console.log('\n=== 4. Objectives in any order ===');
		await stand([22, 0, 0]);
		await wait(1200);
		await stand([10, 0, 0]);
		await wait(1200);
		v = await vars();
		h.check(!v.quest, '4. two of three steps (3, then 1): done has not pulsed: ' + short(v));
		await stand([16, 0, 0]);
		await h.eventually(vars, (x) => x.quest === 1, '4. the last step (2) pulses done, counted once with the agent peer connected', 20000);
		await stand([22, 0, 0]);
		await wait(1500);
		v = await vars();
		h.check(v.quest === 1, '4. a step taken again does not pulse done again: ' + short(v));

		console.log('\n=== 6. goal pickup ===');
		await stand([4, 0, 20]);
		await h.eventually(vars, (x) => x.allcoins === 1, '6. the one coin taken = all taken (the goal is not counted)', 20000);
		v = await vars();
		h.check(!v.won, '6. the coin did not pulse goal collected: ' + short(v));
		await stand([-4, 0, 20]);
		await h.eventually(vars, (x) => x.won === 1, '6. touching the goal pickup pulses goal collected', 20000);
		await wait(800);
		v = await vars();
		h.check(v.allcoins === 1, '6. the goal did not count as a coin: ' + short(v));
	} finally {
		await A.page.evaluate(() => clearInterval(/** @type {any} */ (window).__glnStand)).catch(() => {});
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors (' + h.pageErrors(A).slice(0, 3).join(' / ') + ')');
	await bounded(h.finish(browser), 30000);
});
