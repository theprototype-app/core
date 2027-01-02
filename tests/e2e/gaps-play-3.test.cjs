// gaps-play-3 END TO END, BUILT THROUGH THE AGENT PACKAGE (a real MCP stdio client on tools/agent/src/cli.js) and
// played on the host page. The Play gaps template scenes hit, each with its fix:
//   1  a Latch starts each Play from its initial state (new ones: "reset each Play"); off keeps it between Plays.
//      A Light Intensity fed the latch's true / false is off at Play start, full once the switch is clicked
//   2  a click in one object's graph starts Particles on ANOTHER object (`target`)
//   3  animate_parts start "near": the door clip plays ONCE when the player walks up, and holds open
//   4  playtest walks to an object by name (stops short of it) and reports the Checkpoint pad and the dialogue line
//   5  Save scene as file with the browser storage stuck: "Scene not saved" + Try again, never silence
// Red on the base (origin/main): a latch stays on into the next Play; the light stays lit at Play start (a boolean
// level read as 1); the particle node drops `target` and emits on the button; animate_parts ignores `start`; playtest
// refuses an object walk point; the stuck save answers nothing (no fileSaveOrSay, an "Unexpected error" at most).
// Run: e2e-slot --dev <tree> 6341 -- node tests/e2e/gaps-play-3.test.cjs
const h = require('./helpers.cjs');

const { startBridge, call, json } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const short = (/** @type {any} */ v) => JSON.stringify(v ?? null).slice(0, 400);
const b64 = (/** @type {string} */ s) => Buffer.from(s).toString('base64');
/** a model with two named parts (the agent-subpart-anim-reload OBJ) */
const OBJ = 'o Lid\nv 0 0.5 0\nv 0.5 0.5 0\nv 0 1 0\nf 1 2 3\no Base\nv 0 0 0\nv 0.5 0 0\nv 0 0.5 0\nf 4 5 6\n';

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: gaps-play-3 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (/** @type {string} */ name, /** @type {any} */ args) => json(await call(B.client, name, args));
	const E = (/** @type {Function} */ fn, /** @type {any} */ arg) => A.page.evaluate(/** @type {any} */ (fn), arg);
	const wait = (/** @type {number} */ ms) => A.page.waitForTimeout(ms);
	const graph = (/** @type {string} */ id) =>
		E((/** @type {string} */ g) => {
			const doc = /** @type {any} */ (window).__tp.test.v1.graphOf(g);
			return { nodes: (doc?.nodes ?? []).map((/** @type {any} */ n) => ({ id: n.id, type: n.type, data: n.data })), edges: (doc?.edges ?? []).map((/** @type {any} */ e) => ({ source: e.source, target: e.target, targetHandle: e.targetHandle ?? null })) };
		}, id);
	const setPlay = (/** @type {boolean | null} */ v) => E((/** @type {any} */ s) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(s), v);
	const valueOf = (/** @type {string} */ nid) =>
		E((/** @type {string} */ id) => {
			/** @type {any} */
			let v;
			/** @type {any} */ (window).__tp.test.v1.flowValues.subscribe((/** @type {any} */ x) => (v = x))();
			return v?.[id] ?? null;
		}, nid);
	const click = (/** @type {string} */ u) => E((/** @type {string} */ id) => /** @type {any} */ (window).__tp.test.v1.flowRuntime.fireObjectClick(id), u);
	/** the lamp's Light Intensity level (lightNodesDebug) and its light's intensity */
	const lamp = (/** @type {string} */ u) =>
		E(async (/** @type {string} */ id) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			const dbg = s.lightNodes.lightNodesDebug();
			const row = Object.entries(dbg.reads).find(([k]) => k.endsWith('|' + id));
			/** @type {any} */
			let g;
			s.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			/** @type {any} */
			let light = null;
			g?.getObjectByProperty('uuid', id)?.traverse((/** @type {any} */ o) => !light && o.isLight && (light = o));
			return { level: row ? /** @type {any} */ (row[1]).level : null, intensity: light ? Math.round(light.intensity * 1000) / 1000 : null };
		}, u);
	/** keep the player's eye over a spot until moved again */
	const stand = (/** @type {number[]} */ at) =>
		E((/** @type {number[]} */ a) => {
			const w = /** @type {any} */ (window);
			clearInterval(w.__gp3Stand);
			/** @type {any} */
			let cam;
			w.__tp.test.v1.globalCamera.subscribe((/** @type {any} */ c) => (cam = c))();
			const put = () => {
				cam.position.set(a[0], a[1] + 1.6, a[2]);
				cam.updateMatrixWorld(true);
			};
			put();
			w.__gp3Stand = setInterval(put, 50);
		}, at);
	const unstand = () => E(() => clearInterval(/** @type {any} */ (window).__gp3Stand));
	/** the Lid's turn away from its rest pose (radians, from quaternions) and its Euler, for the log */
	const partRot = (/** @type {string} */ model, /** @type {string} */ part) =>
		E(([m, p]) => {
			const w = /** @type {any} */ (window);
			/** @type {any} */
			let g;
			w.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			/** @type {any} */
			let root = null;
			g?.traverse((/** @type {any} */ o) => !root && o.uuid === m && (root = o));
			/** @type {any} */
			let node = null;
			root?.traverse((/** @type {any} */ o) => !node && o !== root && o.name === p && (node = o));
			if (!node) return null;
			const q = node.quaternion;
			w.__gp3Rest ??= q.clone();
			const turn = 2 * Math.acos(Math.min(1, Math.abs(q.dot(w.__gp3Rest))));
			return { turn: Math.round(turn * 1000) / 1000, euler: [node.rotation.x, node.rotation.y, node.rotation.z].map((v) => Math.round(v * 1000) / 1000) };
		}, [model, part]);

	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		await h.eventually(
			() => E(() => { const s = /** @type {any} */ (window).__tp.test.v1; return ['lightNodes', 'particleRuntime', 'idb', 'fileHandler'].map((k) => typeof s[k] === 'object' && !!s[k]); }),
			(r) => r.every(Boolean),
			'premise: the lazy test hooks loaded',
			30000
		);
		const prim = (/** @type {string} */ name, /** @type {number[]} */ position, primitive = 'Box', params = [1, 1, 1]) => ({ kind: 'primitive', primitive, params, name, position });
		const made = await ask('create_objects', {
			objects: [
				prim('SwitchGP3', [-6, 0.5, -4]),
				{ kind: 'light', light: 'point', name: 'LampGP3', position: [-6, 3, -6], intensity: 5 },
				prim('ButtonGP3', [6, 0.5, -4]),
				prim('SmokeGP3', [9, 0.5, -6]),
				prim('GuideGP3', [-14, 0.9, 14], 'Cylinder', [0.35, 0.35, 1.8])
			]
		});
		/** @type {Record<string, string>} */
		const id = {};
		for (const c of made.created ?? []) id[String(c.name).replace(/GP3$/, '')] = c.uuid;
		h.check(Object.keys(id).length === 5, 'premise: five objects made by the agent: ' + short(Object.keys(id)));

		console.log('\n=== 1. a Latch starts each Play fresh; Light Intensity takes its true / false ===');
		const sw = await ask('create_flow_nodes', {
			graph: id.Switch,
			text: `c = onclick\nl = latch\ni = lightintensity {fade: 0, target: "${id.Lamp}"}\nc -> l.toggle\nl -> i.level`
		});
		h.check(!sw.error && (sw.errors ?? []).length === 0, 'the switch takes On Click -> Latch -> Light Intensity (target: the lamp): ' + short(sw));
		const latchId = await h.eventually(
			async () => (await graph(id.Switch)).nodes.find((/** @type {any} */ n) => n.type === 'latch'),
			(n) => !!n,
			'premise: the latch reached the host',
			20000
		).then(async () => (await graph(id.Switch)).nodes.find((/** @type {any} */ n) => n.type === 'latch'));
		h.check(latchId?.data?.perPlay === true, '1. a new Latch is "reset each Play" by default: ' + short(latchId?.data));
		await stand([-30, 0, -30]);
		await setPlay(true);
		await h.eventually(() => lamp(id.Lamp), (l) => l.level === 0 && l.intensity === 0, '1. Play 1 starts with the latch off: the Light Intensity level is 0 and the lamp is dark (a false level was read as 1)', 15000);
		await click(id.Switch);
		await h.eventually(() => valueOf(latchId.id), (v) => v === true, 'premise: a click turns the latch on', 10000);
		await h.eventually(() => lamp(id.Lamp), (l) => l.level === 1 && l.intensity === 5, '1. the latch on: the lamp at its own intensity (5)', 10000);
		await setPlay(null);
		await wait(1500);
		h.check((await valueOf(latchId.id)) === true, '1. leaving Play keeps the last state in the editor (no surprise while editing)');
		await setPlay(true);
		await h.eventually(() => valueOf(latchId.id), (v) => v === false, '1. Play 2 starts with the latch OFF again (it stayed on before)', 10000);
		await h.eventually(() => lamp(id.Lamp), (l) => l.level === 0, '1. and the lamp dark again', 10000);
		// the counterfactual: "reset each Play" off keeps the state between Plays
		const keep = await ask('update_flow_nodes', { graph: id.Switch, updates: [{ id: latchId.id, data: { perPlay: false } }] });
		h.check(!keep.error, 'premise: the agent turns "reset each Play" off: ' + short(keep));
		await h.eventually(async () => (await graph(id.Switch)).nodes.find((/** @type {any} */ n) => n.id === latchId.id)?.data?.perPlay, (v) => v === false, 'premise: perPlay false on the host', 15000);
		await h.eventually(() => valueOf(latchId.id), (v) => v === true, '1. turning "reset each Play" off brings back the state kept from Play 1 (no click)', 10000);
		await setPlay(null);
		await wait(1500);
		await setPlay(true);
		await wait(1500);
		h.check((await valueOf(latchId.id)) === true, '1. with "reset each Play" off the latch keeps its state into Play 3');
		await setPlay(null);
		await wait(800);

		console.log('\n=== 2. a click in one graph starts Particles on another object ===');
		const fx = await ask('create_flow_nodes', { graph: id.Button, text: `c = onclick\np = particle {mode: "burst", count: 40, target: "${id.Smoke}"}\nc -> p.trigger` });
		h.check(!fx.error && (fx.errors ?? []).length === 0, 'the button takes On Click -> Particles with target: the smoke pot: ' + short(fx));
		const entries = () => E(() => /** @type {any} */ (window).__tp.test.v1.particleRuntime.particleEntries().map((/** @type {any} */ e) => ({ uuid: e.uuid, burstT: e.burstT })));
		await h.eventually(entries, (e) => e.some((/** @type {any} */ x) => x.uuid === id.Smoke), '2. the emitter lives on the SMOKE object (not on the button whose graph holds the node)', 20000);
		h.check(!(await entries()).some((/** @type {any} */ x) => x.uuid === id.Button), '2. and none on the button');
		const before = (await entries()).find((/** @type {any} */ x) => x.uuid === id.Smoke)?.burstT ?? null;
		await setPlay(true);
		await wait(500);
		await click(id.Button);
		await h.eventually(entries, (e) => { const s = e.find((/** @type {any} */ x) => x.uuid === id.Smoke); return !!s && s.burstT !== before && Number.isFinite(s.burstT); }, '2. a click on the button bursts the smoke (its burst time moved)', 10000);
		await setPlay(null);
		await wait(800);

		console.log('\n=== 3. animate_parts start "near": the door opens once as the player walks up ===');
		const door = await ask('import_asset', { data: b64(OBJ), name: 'DoorGP3', position: [14, 0, 14] });
		h.check(!!door.uuid && (door.parts ?? []).some((/** @type {any} */ p) => p.name === 'Lid'), 'premise: a model with a part named Lid: ' + short(door.error ?? door.parts));
		const badStart = await ask('animate_parts', { object: door.uuid, clip: 'Open', tracks: [{ part: 'Lid', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 0.5, rot: [0, 0, 90] }] }], start: 'sometimes' });
		h.check(/start: "click" or "near"/.test(String(badStart.error)), '3. an unknown start is refused and names the two: ' + short(badStart));
		const open = await ask('animate_parts', { object: door.uuid, clip: 'Open', tracks: [{ part: 'Lid', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 0.5, rot: [0, 0, 90] }] }], start: 'near', radius: 2 });
		h.check(open.ok === true && /once/.test(String(open.start)), '3. animate_parts {start: "near"} writes the clip and says it plays once: ' + short(open));
		await h.eventually(
			() => graph(door.uuid),
			(g) => {
				const area = g.nodes.find((/** @type {any} */ n) => n.type === 'onarea');
				const play = g.nodes.find((/** @type {any} */ n) => n.type === 'playanim');
				return area?.data?.once === true && area?.data?.radius === 2 && play?.data?.clip === 'Open' && play?.data?.action === 'play' && g.edges.some((/** @type {any} */ e) => e.source === area.id && e.target === play.id && e.targetHandle === 'trigger');
			},
			'3. the door\'s own graph: On Enter Area {once, radius 2} -> Play Animation {Open, play}',
			20000
		);
		const refs = await E((/** @type {string} */ u) => {
			/** @type {any} */
			let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
			return (g?.getObjectByProperty('uuid', u)?.userData?.clipRefs ?? []).map((/** @type {any} */ r) => ({ name: r.name, loop: r.loop ?? null }));
		}, door.uuid);
		h.check(refs.some((/** @type {any} */ r) => r.name === 'Open' && r.loop === false), '3. the clip is a play-once clip: ' + short(refs));
		await stand([30, 0, 30]);
		await setPlay(true);
		await wait(2000);
		const shut = await partRot(door.uuid, 'Lid');
		h.check(shut?.turn === 0, '3. far away in Play: the door stays shut (not started on its own): ' + short(shut));
		await stand([14, 0, 15]);
		await h.eventually(() => partRot(door.uuid, 'Lid'), (r) => r !== null && Math.abs(r.turn - Math.PI / 2) < 0.08, '3. walking up opens it (the Lid turned 90 degrees from rest)', 15000);
		await stand([30, 0, 30]);
		const held = [];
		for (let i = 0; i < 5; i++) {
			await wait(600);
			held.push((await partRot(door.uuid, 'Lid'))?.turn ?? null);
		}
		h.check(held.every((t) => t !== null && Math.abs(t - Math.PI / 2) < 0.08), '3. and it holds open after the player walks away (played once, no loop back): ' + short(held));
		await setPlay(null);
		await unstand();
		await wait(800);

		console.log('\n=== 4. playtest walks to an object and reports the checkpoint and the talk ===');
		// setup only: the pad is placed by the host page's own tool (the agent bridge's list has no game_setup)
		const pad = await E((/** @type {any} */ a) => /** @type {any} */ (window).__tp.test.v1.aiTools.executeAiTool('set_checkpoint', a), { position: [-14, 0, 4], name: 'PadGP3', label: 'Halfway' });
		h.check(!pad.error, 'premise: a Checkpoint pad placed by the agent: ' + short(pad));
		const talk = await ask('set_dialogue', { object: id.Guide, lines: [{ text: 'Welcome to the lab.' }], radius: 2 });
		h.check(!talk.error && talk.dialogue?.start === 'near', 'premise: the guide talks when the player comes near: ' + short(talk));
		await wait(1500);
		const bad = await ask('playtest', { steps: [{ walk: 'NoSuchThingGP3' }] });
		h.check(!!bad.error && /NoSuchThingGP3|no object|nothing/i.test(String(bad.error)), '4. a walk to an unknown object is refused with the usual sentence: ' + short(bad));
		const pt = await ask('playtest', { steps: [{ walk: [-14, -6] }, { walk: 'PadGP3', stop: 0 }, { wait: 0.6 }, { walk: 'GuideGP3', stop: 1 }, { wait: 1.5 }] });
		h.check(!pt.error, '4. playtest ran: ' + short(pt.error ?? pt.steps));
		const walked = (pt.steps ?? []).filter((/** @type {any} */ s) => s.did === 'walked to');
		h.check(walked[1]?.near === 'PadGP3' && walked[2]?.near === 'GuideGP3', '4. the steps name the objects walked to: ' + short(walked));
		const end = walked[2]?.at ?? [];
		const gap = Math.hypot(end[0] - -14, end[2] - 14);
		h.check(gap > 0.7 && gap < 1.3, '4. the walk to the guide stopped about 1 m short of it (' + gap.toFixed(2) + ' m)');
		h.check((pt.checkpoints ?? []).includes('PadGP3'), '4. the report lists the Checkpoint pad reached: ' + short(pt.checkpoints ?? pt));
		h.check((pt.dialogue ?? []).some((/** @type {any} */ d) => /Welcome to the lab/.test(d.text)), '4. the report lists the line the guide said: ' + short(pt.dialogue ?? null));

		console.log('\n=== 5. Save scene as file with the storage stuck: "not saved" + Try again ===');
		const saved = await E(async () => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			const idb = s.idb;
			const fh = s.fileHandler;
			idb.debugTimeoutMs(700);
			const force = setInterval(() => idb.debugForceNextTx('stall'), 5);
			/** @type {any} */
			let ok;
			try {
				ok = await fh.save('tpscene');
			} finally {
				clearInterval(force);
				idb.debugForceNextTx(null);
				idb.debugTimeoutMs(null);
			}
			/** @type {any[]} */
			let list = [];
			s.toastStore?.subscribe((/** @type {any} */ v) => (list = v))();
			const t = (list ?? []).find((/** @type {any} */ x) => /not saved/.test(String(x?.text ?? x)));
			return { ok, text: t ? String(t.text ?? t) : null, buttons: (t?.actions ?? []).map((/** @type {any} */ a) => a.label) };
		});
		h.check(saved.ok === false, '5. the stuck save answers false (no download): ' + short(saved));
		const shown = saved.text ?? (await A.page.locator('text=/Scene not saved/').first().textContent({ timeout: 5000 }).catch(() => null));
		h.check(/Scene not saved: .*did not answer in time/.test(String(shown)), '5. a toast says the scene was not saved and why: ' + short(shown));
		const retry = A.page.getByRole('button', { name: 'Try again' }).first();
		h.check((await retry.count()) > 0 || saved.buttons.includes('Try again'), '5. with a Try again button');
		const dl = A.page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
		await retry.click({ timeout: 10000 });
		const file = await dl;
		h.check(!!file && /\.tpscene$/.test(file.suggestedFilename()), '5. Try again (storage answering again) downloads the scene: ' + short(file?.suggestedFilename() ?? null));
	} finally {
		await B.close?.();
	}
	await h.finish(browser);
});
