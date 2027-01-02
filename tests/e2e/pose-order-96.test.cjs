// 96 union — ONE POSE ORDER PER FRAME, with every party on one tree:
//   MIXER -> SCRIPT -> GAIT -> CONSTRAINTS.
// #766 (clip-layers) stages flow effects on PARTS of an animated model; #764 (bones-core) lets a Script on the MODEL
// pose its bones (api.bone / bones / ik); 65-walk (#702) lays its foot points at the top of the constraint pass. Suite
// clip-layers proves the part script; this suite proves the two joins neither lane could see alone, at EVERY render:
//   1. the knight walks and nods (a moving clip keys the head); a Script on the MODEL turns the head through
//      api.bone: the head is always the clip's pose with the script's turn on it, once (never the clip alone: the
//      mixer runs before the script), and a copy constraint on the hand always shows the head AFTER the script;
//   2. a 65-walk walker whose body a staged script moves: every planted foot is on the point the gait laid for it
//      THIS frame (the gait read the body where the script put it, and the IK solve ran after the gait).
// Counterfactual (the union before the fix in this lane): the model script ran in the flow tick, its own
// requestAnimationFrame loop, and the mixer overwrote it: the turn was in 0 of 540 renders.
const h = require('./helpers.cjs');
const { buildBug } = require('./gaitFixtures.cjs');
const { gaitLab } = require('./gaitLab.cjs');

const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
const worst = (xs) => (xs.length ? Math.max(...xs) : Infinity);
const TURN = 0.5;

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// ---------- 1. mixer -> a MODEL's bone script -> constraints ----------------------------------------------
	console.log('\n=== 1. the knight: mixer -> the model\'s bone script -> a constraint ===');
	const ids = await page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const knight = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		const a = await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight');
		const b = await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight twin');
		const clips = await (await fetch('/avatars/clips.glb')).arrayBuffer();
		const items = await s.explorer.importFiles([new File([clips], 'clips.glb')], null);
		const walk = items.find((i) => i.name.endsWith('Walking_A.tpanim'));
		s.clipAssets.assignClipAsset(a, { hash: walk.hash, name: 'Walking_A' }, { play: true });
		s.clipAssets.assignClipAsset(b, { hash: walk.hash, name: 'Walking_A' }, { play: true });
		return { a, b };
	});
	const bound = (u, n) => page.evaluate(({ u, n }) => window.__tp.test.v1.animatedImports.clipInfo(u).some((c) => c.name === n && c.asset), { u, n });
	await h.eventually(async () => (await bound(ids.a, 'Walking_A')) && (await bound(ids.b, 'Walking_A')), (x) => x, 'premise: both knights walk', 30000);
	const names = await page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const all = [];
		g.getObjectByProperty('uuid', uuid).traverse((o) => o.isBone && all.push(o.name));
		const pick = (re) => all.find((n) => re.test(n));
		return { head: pick(/^head$/i) ?? pick(/head/i), hand: pick(/hand\.?r|righthand|wrist.?r/i) ?? pick(/hand/i) };
	}, ids.a);
	h.check(!!names.head && !!names.hand, 'premise: the knight has a head and a hand bone (' + JSON.stringify(names) + ')');
	// the walk holds this rig's head still, so a NOD layer (one file, both knights) moves it
	const nod = await page.evaluate(({ uuid, head }) => window.__tp.test.v1.aiTools.executeAiTool('animate_parts', { object: uuid, clip: 'Nod', tracks: [{ part: head, keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 60, 0] }, { t: 2, rot: [0, 0, 0] }] }], layer: true }), { uuid: ids.a, head: names.head });
	h.check(nod?.ok, 'premise: a moving head layer is written');
	await page.evaluate(({ twin, hash }) => {
		const s = window.__tp?.test.v1;
		s.clipAssets.assignClipAsset(twin, { hash, name: 'Nod' });
		s.clipAssets.updateClipRef(twin, 'Nod', { layer: true });
	}, { twin: ids.b, hash: nod.hash });
	await h.eventually(async () => (await bound(ids.a, 'Nod')) && (await bound(ids.b, 'Nod')), (x) => x, 'premise: the nod binds on both knights', 30000);

	/** per render: knight 1's head (local, world), its hand (world), the twin's head and the twin's head with the turn */
	const sample = (ms) =>
		page.evaluate(
			({ a, b, head, hand, ms, turn }) =>
				new Promise((resolve) => {
					const s = window.__tp?.test.v1;
					let g;
					s.objectsGroup.subscribe((x) => (g = x))();
					const root = g.getObjectByProperty('uuid', a);
					const hb = root.getObjectByName(head);
					const nb = root.getObjectByName(hand);
					const tb = g.getObjectByProperty('uuid', b).getObjectByName(head);
					let scene = g;
					while (scene.parent) scene = scene.parent; // the rendered Scene (objectsGroup sits under it)
					const out = [];
					const prev = scene.onBeforeRender;
					const X = hb.quaternion.clone().set(Math.sin(turn / 2), 0, 0, Math.cos(turn / 2)); // rotateX(turn), the bone's own frame
					const E = hb.quaternion.clone();
					const W = hb.quaternion.clone();
					const N = hb.quaternion.clone();
					scene.onBeforeRender = function (...args) {
						root.updateMatrixWorld(true);
						hb.getWorldQuaternion(W);
						nb.getWorldQuaternion(N);
						E.copy(tb.quaternion).multiply(X);
						out.push({ q: hb.quaternion.toArray(), t: tb.quaternion.toArray(), e: E.toArray(), w: W.toArray(), n: N.toArray() });
						return prev.apply(this, args);
					};
					setTimeout(() => {
						scene.onBeforeRender = prev;
						resolve(out);
					}, ms);
				}),
			{ a: ids.a, b: ids.b, head: names.head, hand: names.hand, ms, turn: TURN }
		);
	const before = await sample(1500);
	h.check(before.length >= 20, `premise: renders were sampled (${before.length})`);
	h.check(worst(before.slice(1).map((x, i) => angle(x.t, before[i].t))) > 1e-5, 'premise: the clip MOVES the head between renders');
	h.check(worst(before.map((x) => angle(x.q, x.t))) < 1e-3, `premise: the two knights' heads agree at every render (worst ${worst(before.map((x) => angle(x.q, x.t))).toExponential(2)} rad)`);

	await page.evaluate(
		({ uuid, head, hand, turn }) => {
			const s = window.__tp?.test.v1;
			s.objectActions.deselectObject();
			const nodes = [
				{ id: 'u96script', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', label: 'Head turn', inputs: [], code: 'const b = api.bone(' + JSON.stringify(head) + '); if (b) b.rotateX(' + turn + ');' }, class: 'w-[150px]' },
				{ id: 'u96sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: uuid }, class: 'w-[150px]' }
			];
			s.flowNodes.update((n) => [...n, ...nodes]);
			s.flowEdges.update((e) => [...e, { id: 'e-u96script-u96sel', source: 'u96script', target: 'u96sel' }]);
			// the hand copies the head's WORLD rotation (after the script, if the order holds)
			s.constraintEdit.addConstraint(uuid, 'copy', { bone: hand, target: { uuid, bone: head }, position: [false, false, false], rotation: true });
		},
		{ uuid: ids.a, head: names.head, hand: names.hand, turn: TURN }
	);
	const staged = () => page.evaluate(() => window.__tp.test.v1.flowRuntime.poseStageDebug());
	// the first Script node boots the QuickJS guest: poll, never a fixed wait
	await h.eventually(staged, (x) => x.includes(ids.a), '1. the MODEL is in the pose stage for its bone script', 30000);
	await h.eventually(async () => (await sample(300)).filter((x) => angle(x.q, x.e) < 0.01).length, (n) => n > 3, 'premise: the script turns the head', 30000);
	const during = await sample(2500);
	const headOff = worst(during.map((x) => angle(x.q, x.e)));
	const handOff = worst(during.map((x) => angle(x.n, x.w)));
	const lost = during.filter((x) => angle(x.q, x.t) < 0.01).length;
	console.log(`  samples ${during.length}: worst head ${headOff.toFixed(4)} rad (${lost} renders showed the clip without the script), worst hand-vs-head ${handOff.toFixed(4)} rad`);
	h.check(during.length >= 20, `premise: renders were sampled (${during.length})`);
	h.check(headOff < 0.01, `1. MIXER -> SCRIPT: at EVERY render the head = the clip's pose + the model script's turn, once (worst ${headOff.toFixed(4)} rad, ${lost} of ${during.length} renders without it)`);
	h.check(handOff < 0.01, `1. SCRIPT -> CONSTRAINTS: at every render the constraint copies the head AFTER the script (worst ${handOff.toFixed(4)} rad)`);
	const errs = await page.evaluate(() => {
		let e;
		window.__tp.test.v1.scriptErrors?.subscribe?.((x) => (e = x))();
		return e ?? {};
	});
	h.check(!Object.keys(errs).length, '1. the script runs without an error (' + JSON.stringify(errs).slice(0, 160) + ')');

	// the script node goes: the head is the clip's again, nothing stays posed or staged
	await page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.flowEdges.update((e) => e.filter((x) => x.id !== 'e-u96script-u96sel'));
		s.flowNodes.update((n) => n.filter((x) => x.id !== 'u96script' && x.id !== 'u96sel'));
	});
	await h.eventually(staged, (x) => !x.includes(ids.a), '1. the script is gone: the model leaves the pose stage', 20000);
	await page.waitForTimeout(300);
	const after = await sample(1200);
	h.check(after.length >= 10 && worst(after.map((x) => angle(x.q, x.t))) < 1e-3, `1. and the head is the clip's again at every render (worst ${worst(after.map((x) => angle(x.q, x.t))).toExponential(2)} rad over ${after.length})`);
	h.check((await page.evaluate(() => window.__tp.test.v1.scriptBones.scriptBonesPosed())) === 0, '1. no bone is left posed by a script');

	// ---------- 2. script -> gait -> constraints ------------------------------------------------------------------
	console.log('\n=== 2. a 65-walk walker: a staged script moves the body -> the gait -> the IK solve ===');
	await page.evaluate(`window.__buildBug = ${buildBug.toString()}; (${gaitLab.toString()})()`);
	const saves = () => page.evaluate(() => { let s; window.__tp.test.v1.autosave.autosaveStatus.subscribe((v) => (s = v))(); return s.writes; });
	const bug = await page.evaluate(() => {
		const t = window.__tp.test.v1;
		window.__gaitLab.box(16, 0.2, 16, [6, -0.1, 0], 0x8a8f7a);
		const b = window.__buildBug(t.THREE, { legs: 6, name: 'Order bug' });
		b.position.set(6, b.position.y, 0);
		let g;
		t.objectsGroup.subscribe((x) => (g = x))();
		g.add(b);
		b.updateMatrixWorld(true);
		t.markConstraintsDirty?.();
		return b.uuid;
	});
	const gait = () => page.evaluate(() => window.__tp.test.v1.constraints.gaitDebug().find((x) => x.name === 'Order bug') ?? null);
	await h.eventually(gait, (d) => !!d && d.active && d.feet.length === 6 && d.feet.every((f) => f.ik), '2. premise: the gait found six legs with their IK', 30000);

	/** per render: the body's x and, for every foot the gait holds planted, how far the foot is from its point (m) */
	const feet = (ms) =>
		page.evaluate(
			({ uuid, ms }) =>
				new Promise((resolve) => {
					const t = window.__tp.test.v1;
					let g;
					t.objectsGroup.subscribe((x) => (g = x))();
					const root = g.getObjectByProperty('uuid', uuid);
					let scene = g;
					while (scene.parent) scene = scene.parent;
					// each foot's IK entry (the entry's own bone is the foot), to read this frame's solve
					const entries = [];
					root.traverse((o) => (o.userData?.constraints ?? []).forEach((c) => c.kind !== 'walk' && entries.push({ key: o.uuid + '|' + c.id, bone: c.bone })));
					const v = new t.THREE.Vector3();
					const out = [];
					const prev = scene.onBeforeRender;
					scene.onBeforeRender = function (...args) {
						const d = t.constraints.gaitDebug().find((x) => x.uuid === uuid);
						root.updateMatrixWorld(true);
						const row = { x: root.position.x, off: [], swinging: 0 };
						for (const f of d?.feet ?? []) {
							if (f.swinging) {
								row.swinging++;
								continue;
							}
							const res = t.constraints.lastResults.get(entries.find((e) => e.bone === f.foot)?.key);
							if (!res?.ok || !(res.miss < 0.001)) continue; // a leg at full stretch cannot be on its point
							root.getObjectByName(f.foot).getWorldPosition(v);
							row.off.push(Math.hypot(v.x - f.planted[0], v.y - f.planted[1], v.z - f.planted[2]));
						}
						out.push(row);
						return prev.apply(this, args);
					};
					setTimeout(() => {
						scene.onBeforeRender = prev;
						resolve(out);
					}, ms);
				}),
			{ uuid: bug, ms }
		);
	const rest = await feet(800);
	const restOff = worst(rest.flatMap((r) => r.off));
	h.check(rest.length >= 10 && rest.flatMap((r) => r.off).length >= rest.length * 4, `2. premise: standing, the planted feet were read at every render (${rest.flatMap((r) => r.off).length} readings over ${rest.length} renders)`);
	h.check(restOff < 0.002, `2. premise: standing, every planted foot is on its point (worst ${(restOff * 1000).toFixed(2)} mm)`);

	const stepsBefore = (await gait()).steps;
	const saves0 = await saves();
	await page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		const nodes = [
			// a script that uses the bones api runs in the pose stage; this one also carries the body to and fro
			{ id: 'u96walk', type: 'script', position: { x: 0, y: 200 }, data: { type: 'script', label: 'Carry', inputs: [], code: 'api.bones(); object.position.x = object.position.x + Math.sin(time * 2.2) * 0.3;' }, class: 'w-[150px]' },
			{ id: 'u96bug', type: 'objectselector', position: { x: 300, y: 200 }, data: { type: 'objectselector', selected: uuid }, class: 'w-[150px]' }
		];
		s.flowNodes.update((n) => [...n, ...nodes]);
		s.flowEdges.update((e) => [...e, { id: 'e-u96walk-u96bug', source: 'u96walk', target: 'u96bug' }]);
	}, bug);
	await h.eventually(staged, (x) => x.includes(bug), '2. the walker\'s script is in the pose stage', 20000);
	await h.eventually(async () => worst((await feet(300)).map((r) => Math.abs(r.x - 6))), (d) => d > 0.05, '2. premise: the script carries the body', 20000);
	// 2.3.0 (#1164): the bug is a NEW root, so the first change after it (the script above) asks for an autosave ~2 s later,
	// and an autosave parks animated objects at their base for the whole async export (frames go by): let that save
	// finish before the per-render samples (a wait, not a check)
	for (let i = 0; i < 40 && (await saves()) <= saves0; i++) await page.waitForTimeout(200);
	await page.waitForTimeout(500);
	console.log(`  autosaves before the samples: ${saves0} -> ${await saves()}`);
	const moving = await feet(4000);
	const stepX = worst(moving.slice(1).map((r, i) => Math.abs(r.x - moving[i].x)));
	// half the swing: a write that adds up frame on frame grows it; the centre is logged apart (2.3.1 card: an autosave
	// park re-bases a script-moved body where it stands, which shifts the centre once without adding up)
	const xs = moving.map((r) => r.x);
	const reach = (Math.max(...xs) - Math.min(...xs)) / 2;
	console.log(`  swing centre ${((Math.max(...xs) + Math.min(...xs)) / 2).toFixed(3)} (placed at 6)`);
	const offs = moving.flatMap((r) => r.off);
	const moveOff = worst(offs);
	console.log(`  renders ${moving.length}: the body moves up to ${(stepX * 1000).toFixed(1)} mm between renders, ${offs.length} planted-foot readings, worst ${(moveOff * 1000).toFixed(2)} mm off its point`);
	h.check(moving.length >= 30 && offs.length >= moving.length, `2. premise: renders and planted feet were sampled (${moving.length} renders, ${offs.length} readings)`);
	h.check(stepX > 0.004, `2. premise: a foot solved one frame late would show: the body moves up to ${(stepX * 1000).toFixed(1)} mm between renders`);
	h.check(reach < 0.32, `2. the script's own write to the body does not add up frame on frame (swings ${reach.toFixed(3)} m either way, 0.30 asked)`);
	h.check(moveOff < Math.min(0.002, stepX / 2), `2. SCRIPT -> GAIT -> CONSTRAINTS: at every render every planted foot is on the point the gait laid this frame (worst ${(moveOff * 1000).toFixed(2)} mm of ${offs.length} readings)`);
	h.check((await gait()).steps > stepsBefore + 4, `2. and it steps as the script carries it (${(await gait()).steps - stepsBefore} steps)`);

	await h.finish(browser);
});
