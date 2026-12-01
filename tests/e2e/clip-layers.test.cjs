// 96 R5 — CLIP LAYERS on an imported rig, and ONE FIXED POSE ORDER: mixer -> script -> constraints.
// The knight (a real imported glTF rig) walks; animate_parts keys its HEAD BONE by name into a
// layer that plays over the walk (the leg keeps walking); weight and the additive flag change what
// shows; the layer fields replicate with the clip ref. Then a Script node on the head bone and a
// copy-rotation constraint on a hand bone are sampled at EVERY render: the head must always be the
// clip pose plus the script's offset (never the clip alone, never an accumulated offset), and the
// hand must always copy the head AFTER the script.
// Counterfactual (v1.88.1): the flow tick is its own requestAnimationFrame loop, so the script
// lands before the mixer (lost) or on a stale base, and the constraint copies the pre-script head.
const h = require('./helpers.cjs');

/** the knight's bones we use, and a pinned walk (a LOCAL pose driver: the base pose is constant) */
const setup = (page) =>
	page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const knight = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		const id = await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight');
		const clips = await (await fetch('/avatars/clips.glb')).arrayBuffer();
		const items = await s.explorer.importFiles([new File([clips], 'clips.glb')], null);
		const walk = items.find((i) => i.name.endsWith('Walking_A.tpanim'));
		s.clipAssets.assignClipAsset(id, { hash: walk.hash, name: 'Walking_A' });
		return id;
	});

/** read named bones' local + world quaternions of the model on this page */
const bones = (page, uuid, names) =>
	page.evaluate(
		({ uuid, names }) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const root = g.getObjectByProperty('uuid', uuid);
			root.updateMatrixWorld(true);
			const out = {};
			for (const n of names) {
				const b = root.getObjectByName(n);
				if (!b) continue;
				const w = b.getWorldQuaternion(new b.quaternion.constructor());
				out[n] = { q: b.quaternion.toArray(), w: w.toArray(), uuid: b.uuid };
			}
			return out;
		},
		{ uuid, names }
	);

const angle = (a, b) => {
	const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
	return 2 * Math.acos(Math.min(1, d));
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);

	const uuid = await setup(A.page);
	const bound = (page, n) => page.evaluate(({ uuid, n }) => window.__tp.test.v1.animatedImports.clipInfo(uuid).some((c) => c.name === n && c.asset), { uuid, n });
	await h.eventually(() => bound(A.page, 'Walking_A'), (x) => x, 'premise: the walk binds on A', 20000);
	await h.eventually(() => bound(B.page, 'Walking_A'), (x) => x, 'premise: ...and on B', 30000);

	// the bones: the head, a leg and a hand, by name (the rig's own names)
	const names = await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const all = [];
		g.getObjectByProperty('uuid', uuid).traverse((o) => o.isBone && all.push(o.name));
		const pick = (re) => all.find((n) => re.test(n));
		return { head: pick(/^head$/i) ?? pick(/head/i), leg: pick(/upperleg\.?l|leftupleg|thigh.?l|upperleg/i) ?? pick(/leg/i), hand: pick(/hand\.?r|righthand|wrist.?r/i) ?? pick(/hand/i), all: all.length };
	}, uuid);
	console.log('  bones:', JSON.stringify(names));
	h.check(!!names.head && !!names.leg && !!names.hand, 'premise: the knight has a head, a leg and a hand bone');

	// pin the walk at 0.5 s on A (a LOCAL driver with times + hold: the base pose is constant)
	await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		s.animatedImports.setAnimationState(uuid, { clip: 'Walking_A', playing: true });
		s.animatedImports.setPoseDriver(uuid, { Walking_A: 1 }, {}, { times: { Walking_A: 0.5 }, hold: true });
	}, uuid);
	await A.page.waitForTimeout(400);
	const P0 = await bones(A.page, uuid, [names.head, names.leg, names.hand]);

	// ---------- animate_parts on the head BONE by name, as a LAYER over the walk ----------
	const res = await A.page.evaluate(
		({ uuid, head }) =>
			window.__tp.test.v1.aiTools.executeAiTool('animate_parts', {
				object: uuid,
				clip: 'Look',
				tracks: [{ part: head, keys: [{ t: 0, rot: [0, 70, 0] }, { t: 1, rot: [0, 70, 0] }] }],
				layer: true
			}),
		{ uuid, head: names.head }
	);
	h.check(res?.ok && res.parts?.[0] === names.head, `R5.1: animate_parts keys the head bone by its name (${JSON.stringify(res).slice(0, 140)})`);
	await h.eventually(() => bound(A.page, 'Look'), (x) => x, 'R5.1: the layer clip binds', 20000);
	const st = await A.page.evaluate((uuid) => window.__tp.test.v1.animatedImports.animationState(uuid), uuid);
	h.check(st?.clip === 'Walking_A', `R5.1: a layer never takes the transport over (clip ${st?.clip})`);
	// the target: the head's rest pose turned 70 degrees about its own Y
	const T = await A.page.evaluate(
		({ uuid, head }) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const b = g.getObjectByProperty('uuid', uuid).getObjectByName(head);
			const rest = s.animatedImports.restPoseOf(uuid)(b);
			const Q = b.quaternion.constructor;
			const r = new Q().fromArray(rest.q);
			const turn = new Q().setFromAxisAngle(b.position.clone().set(0, 1, 0), (70 * Math.PI) / 180);
			return r.multiply(turn).toArray();
		},
		{ uuid, head: names.head }
	);
	await A.page.waitForTimeout(300);
	const P1 = await bones(A.page, uuid, [names.head, names.leg]);
	h.check(angle(P1[names.head].q, T) < 0.01, `R5.2: the head shows the layer (off target ${angle(P1[names.head].q, T).toFixed(4)} rad)`);
	h.check(angle(P1[names.leg].q, P0[names.leg].q) < 1e-4, `R5.2: the leg keeps the walk (moved ${angle(P1[names.leg].q, P0[names.leg].q).toExponential(2)} rad)`);
	h.check(angle(P0[names.head].q, T) > 0.3, 'premise: the layer pose is far from the walk pose');

	// ---------- weight 0.5: halfway on the head ----------
	await A.page.evaluate((uuid) => window.__tp.test.v1.clipAssets.updateClipRef(uuid, 'Look', { weight: 0.5 }), uuid);
	await A.page.waitForTimeout(300);
	const P2 = await bones(A.page, uuid, [names.head]);
	const full = angle(P0[names.head].q, T);
	const half = angle(P0[names.head].q, P2[names.head].q);
	h.check(Math.abs(half - full / 2) < 0.02, `R5.3: weight 0.5 shows half the layer (${half.toFixed(3)} of ${full.toFixed(3)} rad)`);

	// ---------- additive: a constant layer is a zero delta, so the walk shows ----------
	await A.page.evaluate((uuid) => window.__tp.test.v1.clipAssets.updateClipRef(uuid, 'Look', { weight: 1, additive: true }), uuid);
	await h.eventually(
		async () => angle((await bones(A.page, uuid, [names.head]))[names.head].q, P0[names.head].q),
		(a) => a < 1e-3,
		'R5.4: an additive layer adds its DELTA (a held pose adds nothing)',
		10000
	);
	await A.page.evaluate((uuid) => window.__tp.test.v1.clipAssets.updateClipRef(uuid, 'Look', { additive: false }), uuid);
	await h.eventually(async () => angle((await bones(A.page, uuid, [names.head]))[names.head].q, T), (a) => a < 0.01, 'R5.4: ...and back to an override', 10000);

	// ---------- the layer replicates with the ref; B's head shows it whatever B's walk phase ----------
	await h.eventually(
		() => B.page.evaluate((uuid) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			return (g.getObjectByProperty('uuid', uuid)?.userData?.clipRefs ?? []).find((r) => r.name === 'Look') ?? null;
		}, uuid),
		(r) => r?.layer === true && !('additive' in r) && !('weight' in r),
		'R5.5: B holds the Look ref as a layer (no stale additive / weight)',
		20000
	);
	await B.page.evaluate((uuid) => window.__tp.test.v1.animatedImports.setAnimationState(uuid, { clip: 'Walking_A', playing: true }, false), uuid);
	await h.eventually(async () => angle((await bones(B.page, uuid, [names.head]))[names.head].q, T), (a) => a < 0.01, "R5.5: B's head shows the layer over its own walk", 20000);

	// ---------- THE ORDER: mixer -> script -> constraints, at every render ----------
	// A MOVING clip is the only honest test: three's PropertyMixer writes a bone only when the mixed
	// value CHANGED since the last frame, so over a held pose a write in the wrong order survives
	// anyway. Two identical knights walk and nod on the same synced clock (same phase, no driver,
	// the Look layer off); the script turns knight 1's head only, so at every render knight 1's head must be
	// knight 2's head plus the script's offset, applied once.
	await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		s.animatedImports.clearPoseDriver(uuid);
		s.clipAssets.updateClipRef(uuid, 'Look', { weight: 0 });
	}, uuid);
	const twin = await A.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const knight = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		return { id: await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight twin') };
	});
	await A.page.evaluate(({ uuid, twin }) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const ref = (g.getObjectByProperty('uuid', uuid).userData.clipRefs ?? []).find((r) => r.name === 'Walking_A');
		s.clipAssets.assignClipAsset(twin, { hash: ref.hash, name: 'Walking_A' }, { play: true });
		s.animatedImports.setAnimationState(uuid, { clip: 'Walking_A', playing: true });
	}, { uuid, twin: twin.id });
	await h.eventually(() => A.page.evaluate((t) => window.__tp.test.v1.animatedImports.clipInfo(t).some((c) => c.name === 'Walking_A' && c.asset), twin.id), (x) => x, 'premise: the twin walks', 20000);
	// the walk holds this rig's head still, so a NOD layer (one file, both knights) moves it
	const nod = await A.page.evaluate(
		({ uuid, head }) =>
			window.__tp.test.v1.aiTools.executeAiTool('animate_parts', {
				object: uuid,
				clip: 'Nod',
				tracks: [{ part: head, keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [0, 60, 0] }, { t: 2, rot: [0, 0, 0] }] }],
				layer: true
			}),
		{ uuid, head: names.head }
	);
	h.check(nod?.ok, 'premise: a moving head layer is written');
	await A.page.evaluate(({ twin, hash }) => {
		const s = window.__tp?.test.v1;
		s.clipAssets.assignClipAsset(twin, { hash, name: 'Nod' });
		s.clipAssets.updateClipRef(twin, 'Nod', { layer: true });
	}, { twin: twin.id, hash: nod.hash });
	await h.eventually(() => A.page.evaluate(({ uuid, twin }) => [uuid, twin].every((u) => window.__tp.test.v1.animatedImports.clipInfo(u).some((c) => c.name === 'Nod' && c.asset)), { uuid, twin: twin.id }), (x) => x, 'premise: the nod binds on both knights', 20000);

	/** per render: knight 1's head (local, world), its hand (world) and the twin's head (local) */
	const sample = (ms) =>
		A.page.evaluate(
			({ uuid, twin, head, hand, ms }) =>
				new Promise((resolve) => {
					const s = window.__tp?.test.v1;
					let g;
					s.objectsGroup.subscribe((x) => (g = x))();
					const root = g.getObjectByProperty('uuid', uuid);
					const root2 = g.getObjectByProperty('uuid', twin);
					const hb = root.getObjectByName(head);
					const nb = root.getObjectByName(hand);
					const tb = root2.getObjectByName(head);
					let scene = g;
					while (scene.parent) scene = scene.parent; // the rendered Scene (objectsGroup sits under it)
					const out = [];
					const prev = scene.onBeforeRender;
					const W = hb.quaternion.clone();
					const N = hb.quaternion.clone();
					const E = hb.quaternion.clone();
					const eul = hb.rotation.clone();
					scene.onBeforeRender = function (...args) {
						root.updateMatrixWorld(true);
						hb.getWorldQuaternion(W);
						nb.getWorldQuaternion(N);
						// the twin's head with the script's offset (Euler X + 0.5, the object's own order)
						eul.setFromQuaternion(tb.quaternion);
						eul.x += 0.5;
						E.setFromEuler(eul);
						out.push({ q: hb.quaternion.toArray(), t: tb.quaternion.toArray(), e: E.toArray(), w: W.toArray(), n: N.toArray() });
						return prev.apply(this, args);
					};
					setTimeout(() => {
						scene.onBeforeRender = prev;
						resolve(out);
					}, ms);
				}),
			{ uuid, twin: twin.id, head: names.head, hand: names.hand, ms }
		);
	const worst = (xs) => (xs.length ? Math.max(...xs) : Infinity);

	const before = await sample(1500);
	const moved = worst(before.slice(1).map((x, i) => angle(x.t, before[i].t)));
	h.check(before.length >= 20, `premise: renders were sampled (${before.length})`);
	h.check(moved > 1e-5, `premise: the walk MOVES the head between renders (largest step ${moved.toExponential(2)} rad)`);
	h.check(worst(before.map((x) => angle(x.q, x.t))) < 1e-3, `premise: the two knights' heads agree at every render (worst ${worst(before.map((x) => angle(x.q, x.t))).toExponential(2)} rad)`);

	const headUuid = P1[names.head].uuid;
	await A.page.evaluate(
		({ uuid, headUuid, hand, head }) => {
			const s = window.__tp?.test.v1;
			s.objectActions.deselectObject();
			const nodes = [
				{ id: 'r5script', type: 'script', position: { x: 0, y: 0 }, data: { type: 'script', code: 'object.rotation.x = object.rotation.x + 0.5;' }, class: 'w-[150px]' },
				{ id: 'r5sel', type: 'objectselector', position: { x: 300, y: 0 }, data: { type: 'objectselector', selected: headUuid }, class: 'w-[150px]' }
			];
			s.flowNodes.update((n) => [...n, ...nodes]);
			s.flowEdges.update((e) => [...e, { id: 'e-r5script-r5sel', source: 'r5script', target: 'r5sel' }]);
			// the hand copies the head's WORLD rotation (after the script, if the order holds)
			s.constraintEdit.addConstraint(uuid, 'copy', { bone: hand, target: { uuid, bone: head }, position: [false, false, false], rotation: true });
		},
		{ uuid, headUuid, hand: names.hand, head: names.head }
	);
	// the first Script node boots the QuickJS guest: poll, never a fixed wait
	const staged = () => A.page.evaluate(() => window.__tp.test.v1.flowRuntime.poseStageDebug());
	await h.eventually(staged, (x) => x.includes(headUuid), 'R5.6: the head bone is in the pose stage', 20000);
	await h.eventually(async () => (await sample(300)).filter((x) => angle(x.q, x.e) < 0.01).length, (n) => n > 3, 'premise: the script turns the head', 20000);
	const during = await sample(2500);
	const headOff = worst(during.map((x) => angle(x.q, x.e)));
	const handOff = worst(during.map((x) => angle(x.n, x.w)));
	const lost = during.filter((x) => angle(x.q, x.t) < 0.01).length;
	console.log(`  samples ${during.length}: worst head ${headOff.toFixed(4)} rad (${lost} renders showed the clip without the script), worst hand-vs-head ${handOff.toFixed(4)} rad`);
	h.check(during.length >= 20, `premise: renders were sampled (${during.length})`);
	h.check(headOff < 0.01, `R5.6: at EVERY render the head = the clip's pose + the script's offset, once (worst ${headOff.toFixed(4)} rad, ${lost} renders without it)`);
	h.check(handOff < 0.01, `R5.6: at every render the constraint copies the head AFTER the script (worst ${handOff.toFixed(4)} rad)`);

	// ---------- the script node goes: the head is the clip's again (no offset left behind) ----------
	await A.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.flowEdges.update((e) => e.filter((x) => x.id !== 'e-r5script-r5sel'));
		s.flowNodes.update((n) => n.filter((x) => x.id !== 'r5script' && x.id !== 'r5sel'));
	});
	await h.eventually(async () => worst((await sample(500)).map((x) => angle(x.q, x.t))), (a) => a < 1e-3, 'R5.7: unwired, the head is the clip pose again', 10000);

	// ---------- the person's way in: the Animation window's clip tools write the same ref fields ----------
	await A.page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		s.animatedImports.setAnimationState(uuid, { clip: 'Look', playing: true });
		s.objectActions.selectObject(uuid);
		s.animationClose.set(false);
	}, uuid);
	await A.page.locator('#clip-layer').waitFor({ timeout: 15000 });
	h.check(await A.page.locator('#clip-layer').isChecked(), 'R5.8: the clip tools show the Look ref as a layer');
	await A.page.locator('#clip-mask').fill(names.head);
	await A.page.locator('#clip-mask').blur();
	await A.page.locator('#clip-weight').fill('0.25');
	await A.page.locator('#clip-weight').blur();
	const lookRef = (page) =>
		page.evaluate((uuid) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			return (g.getObjectByProperty('uuid', uuid)?.userData?.clipRefs ?? []).find((r) => r.name === 'Look') ?? null;
		}, uuid);
	await h.eventually(() => lookRef(A.page), (r) => r?.mask?.join() === names.head && r.weight === 0.25 && r.layer === true, 'R5.8: the bones field and weight write the ref (mask = the head, weight 0.25)', 10000);
	await h.eventually(() => lookRef(B.page), (r) => r?.mask?.join() === names.head && r.weight === 0.25, '...and B holds the same ref', 20000);

	await h.finish(browser);
});
