// 96 R1 + R2 (lane mac-96-bones-core) — BONES FOR A MESH YOU BUILT, through the Claude connector (fake relay, two
// apps connected so every call carries its own owner / caller, the 1.88.1 identity model).
//   1. THE FOX is built from vertices: seven create_mesh calls + set_pivot {group: true} on the ground (7 shapes);
//   2. edit_shape {action: 'bones'} is listed and answers what_can_you_do; create_bones gives it 21 bones (hips,
//      spine, chest, neck, head, four legs of three, a tail of four): same uuid, seven skinned parts, the saved
//      `builtBones` row; refusals (a second skeleton, a bad parent) change nothing;
//   3. ONE UNDO STEP, each app's own: the other app's history leaves the bones, the caller's takes all 21 back in
//      one step; the person's Redo brings them again;
//   4. (R2) one Script node walks the fox along a Follow Path with api.bone / api.bones / api.ik / api.ground /
//      api.motion; the feet are graded by the suite: slide per metre walked;
//   5. (risk 2) a stopped script and a deleted script each return every bone to rest;
//   6. saved and reloaded in a fresh tab it comes back rigged and walking; an older scene (no bones) loads as before
//      and a row from a newer app is kept and said once;
//   7. a late joiner gets the rigged fox and walks it from the SAME phase (risk 1: one shared phase source), with 0
//      bone messages in 5 s; exported as GLB it carries the skin and its 21 joints;
//   8. (two builds) a v1.88.1 build opens the fox and saves it; this build reopens that save: the skin and the
//      builtBones row survive (BONES_OLD_URL = the older build served beside this tree; unset = the section is not run).
// Counterfactual: on v1.88.1 `create_bones` is an unknown tool and api.bone is not a function.
// Run: APP_URL='https://localhost:7910/' node tests/e2e/agent-bones.test.cjs   (BONES_ONLY=1,2,3 runs some sections)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { foxParts, foxBones, WALK, WALK_SPEED, walkLoop } = require('./lib/foxFixture.cjs');

const ONLY = (process.env.BONES_ONLY || '1,2,3,4,5,6,7,8').split(',');
const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
/** the words of a refusal, whichever way the answer carries them */
const said = (r) => String(r?.error?.message ?? r?.error ?? '');

/** bones / skinned parts / rows of the object at `uuid` on one page */
const rigFacts = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', u);
					if (!o) return r(null);
					const bones = [];
					const skinned = [];
					o.traverse((n) => (n.isBone && bones.push(n.name), n.isSkinnedMesh && skinned.push(n.name)));
					const row = o.userData?.builtBones;
					r({
						name: o.name,
						type: o.type,
						children: o.children.length,
						bones: bones.length,
						boneNames: bones.sort(),
						skinned: skinned.sort(),
						animated: window.__tp.test.v1.animatedImports.hasAnimatedImport(u),
						row: row ? { v: row.v, bones: row.bones?.length, blend: row.blend } : null,
						provenance: (o.userData?.provenance ?? []).map((p) => p.tool)
					});
				})()
			),
		uuid
	);

const FEET = ['legFL3', 'legFR3', 'legHL3', 'legHR3'];
const KNEES = ['legFL2', 'legFR2', 'legHL2', 'legHR2'];

/**
 * GRADE A WALK the way the 96 prototype's measure_motion did, from the page's own frames: a foot is in contact
 * while it is within `contact` m of the ground straight below it (a ray past the fox itself); slide = how far it
 * moved over the ground WHILE in contact, summed. slidePerMetre = slide per metre walked, per foot.
 * 96 union: every sampler here reads the frame AS DRAWN (DRAWN below: the scene's own render, once a frame). On the
 * union one frame's pose is composed in two callbacks (the flow tick moves the body, Scene's task then runs mixer ->
 * script -> gait -> constraints, and draws); a read from a callback of its own falls between frames and sees the
 * body already moved for the next frame while the legs hold this one's pose, which is never on screen. Before the
 * union (#764 alone) the script wrote body and bones in one callback, so the two reads were the same thing.
 */
/** page-side source: `drawn(fn)` runs fn at the next frame's first render of the scene `group` sits in */
const DRAWN = `(group) => {
	let scene = group;
	while (scene.parent) scene = scene.parent;
	return (fn) => {
		const prev = scene.onBeforeRender;
		scene.onBeforeRender = function (...args) {
			const now = document.timeline.currentTime;
			if (now === scene.__drawnAt) return prev.apply(this, args);
			scene.__drawnAt = now;
			scene.onBeforeRender = prev;
			fn();
			return prev.apply(this, args);
		};
	};
}`;
const grade = (page, uuid, feet, seconds, contact) =>
	page.evaluate(
		({ uuid, feet, seconds, contact, drawnSrc }) =>
			new Promise((resolve) =>
				window.__tp.test.v1.objectsGroup.subscribe((group) => {
					const drawn = (0, eval)('(' + drawnSrc + ')')(group);
					const THREE = window.__tp.test.v1.THREE;
					const root = group.getObjectByProperty('uuid', uuid);
					const bones = feet.map((n) => root.getObjectByName(n));
					const ray = new THREE.Raycaster();
					const down = new THREE.Vector3(0, -1, 0);
					const groundAt = (p) => {
						ray.set(new THREE.Vector3(p.x, p.y + 1, p.z), down);
						ray.far = 20;
						const hit = ray.intersectObjects(group.children.filter((c) => c !== root && c.visible), true).find((x) => x.object.visible && !x.object.userData?.helper);
						return hit ? hit.point.y : 0;
					};
					const per = bones.map(() => ({ slide: 0, steps: 0, contactFrames: 0, inContact: false, last: null, low: Infinity, high: -Infinity }));
					let frames = 0;
					let dist = 0;
					const last = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
					const t0 = performance.now();
					const p = new THREE.Vector3();
					const tick = () => {
						frames++;
						root.updateMatrixWorld(true);
						const rp = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
						dist += Math.hypot(rp.x - last.x, rp.z - last.z);
						last.copy(rp);
						bones.forEach((b, i) => {
							const f = per[i];
							b.getWorldPosition(p);
							const hgt = p.y - groundAt(p);
							f.low = Math.min(f.low, hgt);
							f.high = Math.max(f.high, hgt);
							const touching = hgt < contact;
							if (touching && f.inContact && f.last) f.slide += Math.hypot(p.x - f.last.x, p.z - f.last.z);
							if (touching && !f.inContact) f.steps++;
							if (touching) f.contactFrames++;
							f.inContact = touching;
							f.last = p.clone();
						});
						if (performance.now() - t0 >= seconds * 1000) {
							const r3 = (n) => Math.round(n * 1000) / 1000;
							const total = per.reduce((a, f) => a + f.slide, 0);
							resolve({
								seconds: r3((performance.now() - t0) / 1000),
								fps: Math.round(frames / ((performance.now() - t0) / 1000)),
								distance: r3(dist),
								feet: per.map((f, i) => ({ bone: feet[i], steps: f.steps, contact: r3(f.contactFrames / Math.max(1, frames)), slide: r3(f.slide), low: r3(f.low), high: r3(f.high) })),
								slidePerMetre: r3(total / Math.max(1e-3, dist) / feet.length)
							});
						} else drawn(tick);
					};
					drawn(tick);
				})()
			),
		{ uuid, feet, seconds, contact, drawnSrc: DRAWN }
	);

/** how far the bones are from rest right now: the largest turn (degrees) and offset (m), and how many a script holds */
const restFacts = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', u);
					if (!o) return r(null);
					let turn = 0;
					let n = 0;
					o.traverse((b) => {
						if (!b.isBone) return;
						n++;
						turn = Math.max(turn, (2 * Math.acos(Math.min(1, Math.abs(b.quaternion.w))) * 180) / Math.PI);
					});
					r({ bones: n, turn: Math.round(turn * 1000) / 1000, posed: window.__tp.test.v1.scriptBones.scriptBonesPosed(), root: o.position.toArray().map((v) => Math.round(v * 1000) / 1000) });
				})()
			),
		uuid
	);

/** samples of [shared effect clock, knee turns (degrees about their own x), root x, z, published distance] for `ms` */
const sampleGait = (page, uuid, ms) =>
	page.evaluate(
		({ uuid, ms, knees, drawnSrc }) =>
			new Promise((resolve) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const drawn = (0, eval)('(' + drawnSrc + ')')(g);
					const s = window.__tp.test.v1;
					const o = g.getObjectByProperty('uuid', uuid);
					const bones = knees.map((n) => o.getObjectByName(n));
					const out = [];
					const t0 = performance.now();
					const tick = () => {
						const t = s.flowRuntime.effectClockNow();
						out.push([t, ...bones.map((b) => (2 * Math.atan2(b.quaternion.x, b.quaternion.w) * 180) / Math.PI), o.position.x, o.position.z]);
						if (performance.now() - t0 < ms) drawn(tick);
						else resolve(out);
					};
					drawn(tick);
				})()
			),
		{ uuid, ms, knees: KNEES, drawnSrc: DRAWN }
	);

const scriptErrorsOf = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((e) => r(e))()));

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	page.on('console', (m) => /create_bones|\[96\]/.test(m.text()) && console.log('[A]', m.text().slice(0, 300)));
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	// two apps on one tab: every call names its own connection, so its owner / caller is its own (1.88.1)
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [
			{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] },
			{ id: 'g_2', client: 'ChatGPT', app: 'ChatGPT', scopes: ['session:read', 'session:edit'] }
		]
	});
	await installProvider(page, [
		{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() },
		{ id: 'g_2', client: 'ChatGPT', app: 'ChatGPT', scopes: ['session:read', 'session:edit'], lastUsed: Date.now() }
	]);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	/** one connector call as `grant` (g_1 = Claude, g_2 = ChatGPT) */
	const ex = async (tool, args = {}, grant = 'g_1') => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', grant);
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	/** @type {any} */
	const facts = {};
	let fox = '';

	// ---- 1. the fox, from vertices --------------------------------------------------------------------------
	console.log('\n=== 1. the fox is built from vertices (7 shapes) ===');
	const ground = await ex('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.1, 0], scale: [8, 0.2, 9], color: '#6b8f4e' },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Hill', position: [1.5, -0.05, 0], scale: [1.6, 0.4, 1.6], color: '#7a9a55' },
			{ kind: 'primitive', primitive: 'Box', name: 'CrossSlope', position: [0, 0.02, 2.4], rotation: [0, 0, 0.17], scale: [2.4, 0.1, 1.2], color: '#8a7a5a' },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Rock', position: [-1.5, -0.02, 0.6], scale: [0.35, 0.16, 0.4], color: '#8d8d8d' }
		]
	});
	h.check(ground?.created?.length === 4, '1. uneven ground (a hill, a cross-slope, a rock): ' + short(ground, 120));
	const made = [];
	for (const p of foxParts()) {
		const r = await ex('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color });
		if (!r?.created?.[0]?.uuid) console.log('create_mesh', p.name, short(r));
		made.push(r?.created?.[0]?.uuid);
	}
	h.check(made.length === 7 && made.every(Boolean), '1. seven parts made from vertices (create_mesh)');
	// the walk stands its feet by the group's own height, so the pivot is on the ground (group_objects puts it in the middle since 2.8.0)
	const grouped = await ex('set_pivot', { group: true, objects: made, at: [0, 0, 0], name: 'Fox' });
	fox = grouped?.groupUuid ?? '';
	h.check(!!fox, '1. grouped as Fox: ' + short(grouped, 160));
	await page.waitForTimeout(600);
	const built = await rigFacts(page, fox);
	h.check(built?.children === 7 && built.bones === 0 && !built.animated, '1. a plain group of 7 meshes, no bones: ' + short(built));
	// the scene as it saves BEFORE bones exist: section 6 loads it as "an older scene"
	facts.plainPayload = await page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('fox-plain', { thumbnail: false }));

	// ---- 2. bones by tool -----------------------------------------------------------------------------------
	if (ONLY.includes('2')) {
		console.log('\n=== 2. edit_shape {action: "bones"}: 21 bones, automatic weights ===');
		const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
		h.check(hello?.tools?.includes('create_bones'), `2. the connector tab offers create_bones (${hello?.tools?.length} tools)`);
		const help = await ex('what_can_you_do', { tool: 'edit_shape', action: 'bones' });
		h.check(/chains/.test(short(help, 4000)) && /undo/i.test(short(help, 4000)), '2. what_can_you_do {tool: "edit_shape", action: "bones"} answers the call: ' + short(help, 200));
		const bad = await ex('create_bones', { object: fox, bones: [{ name: 'a', parent: 'nope', head: [0, 0, 0] }] });
		h.check(/no parent "nope"/.test(said(bad)), '2. a bone with an unknown parent is refused: ' + short(bad, 160));
		h.check((await rigFacts(page, fox))?.bones === 0, '2. and nothing changed');
		const t0 = Date.now();
		const rig = await ex('create_bones', { object: fox, space: 'world', ...foxBones() }, 'g_2');
		facts.rig = rig;
		h.check(rig?.ok === true && rig.bones?.length === 21 && rig.parts?.length === 7, '2. create_bones (asked by ChatGPT) ok in ' + (Date.now() - t0) + ' ms: ' + short(rig, 300));
		const legFL = rig?.parts?.find((p) => p.part === 'legFL');
		h.check(!!legFL && legFL.bones.every((b) => /^legFL\d$/.test(b)), '2. a part follows only the bones that run through it (legFL: ' + short(legFL?.bones) + ')');
		const headPart = rig?.parts?.map((p) => p.part) ?? [];
		h.check(headPart.includes('headMesh') && !headPart.includes('head'), '2. the part named like a bone is renamed (head -> headMesh): ' + short(headPart));
		await page.waitForTimeout(800);
		const after = await rigFacts(page, fox);
		facts.after = after;
		h.check(after?.name === 'Fox' && after.bones === 21 && after.skinned.length === 7 && after.animated, '2. same uuid and name, 21 bones, 7 skinned parts, travels as its file: ' + short(after, 400));
		h.check(after?.row?.v === 1 && after.row.bones === 21 && after.provenance.includes('bones'), '2. the saved row says what was built: ' + short(after?.row) + ' ' + short(after?.provenance));
		const twice = await ex('create_bones', { object: fox, bones: [{ name: 'x', head: [0, 0, 0] }] });
		h.check(/already has a skeleton/.test(said(twice)), '2. a second skeleton is refused: ' + short(twice, 160));
		// the skin really follows: turn a knee, the paw vertex moves
		const bend = await page.evaluate(
			(u) =>
				new Promise((r) =>
					window.__tp.test.v1.objectsGroup.subscribe((g) => {
						const THREE = window.__tp.test.v1.THREE;
						const o = g.getObjectByProperty('uuid', u);
						const leg = o.getObjectByName('legFL');
						const knee = o.getObjectByName('legFL2');
						const lowest = () => {
							o.updateMatrixWorld(true);
							const v = new THREE.Vector3();
							let best = null;
							for (let i = 0; i < leg.geometry.attributes.position.count; i++) {
								leg.getVertexPosition(i, v);
								if (!best || v.y < best.y) best = v.clone();
							}
							return best.toArray();
						};
						const before = lowest();
						knee.rotation.x = 1.0;
						const bent = lowest();
						knee.rotation.x = 0;
						r({ before, bent });
					})()
				),
			fox
		);
		const moved = Math.hypot(bend.bent[0] - bend.before[0], bend.bent[1] - bend.before[1], bend.bent[2] - bend.before[2]);
		h.check(moved > 0.05, '2. bending the knee bone moves the paw (' + moved.toFixed(3) + ' m): the skin follows');
	}

	// ---- 3. one undo step, each app's own -------------------------------------------------------------------
	if (ONLY.includes('3')) {
		console.log('\n=== 3. one undo step, the caller\'s own ===');
		const other = await ex('history', { action: 'undo' }, 'g_1');
		await page.waitForTimeout(500);
		h.check((await rigFacts(page, fox))?.bones === 21, '3. Claude\'s history does not take ChatGPT\'s bones: ' + short(other, 160));
		const own = await ex('history', { action: 'undo' }, 'g_2');
		await h.eventually(() => rigFacts(page, fox).then((f) => f?.bones), (n) => n === 0, '3. ChatGPT\'s history takes the bones back', 8000);
		const back = await rigFacts(page, fox);
		h.check(Array.isArray(own?.undone) && own.undone.length === 1 && back?.children === 7 && !back.animated && back.row === null, '3. in ONE step: 7 plain parts again, no row: ' + short(own, 160) + ' ' + short(back, 200));
		await page.evaluate(() => window.__tp.test.v1.history.redo());
		await h.eventually(() => rigFacts(page, fox).then((f) => f?.bones), (n) => n === 21, '3. Redo brings the 21 bones back', 8000);
		const again = await rigFacts(page, fox);
		h.check(again?.skinned.length === 7 && again.animated && again.row?.bones === 21, '3. rigged again, with its row: ' + short(again, 200));
		// what 102 / 107b shipped works on the new bones as on any rigged model: a two-bone IK constraint by tool
		const tgt = (await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Paw target', position: [-0.08, 0.16, 0.34], scale: [0.03, 0.03, 0.03] }] }))?.created?.[0]?.uuid;
		const set = await ex('rig', { action: 'set', constraints: [{ object: fox, part: 'legFR3', kind: 'two_bone_ik', target: tgt }] });
		const pawAt = () =>
			page.evaluate(
				(u) =>
					new Promise((r) =>
						window.__tp.test.v1.objectsGroup.subscribe((g) => {
							const b = g.getObjectByProperty('uuid', u)?.getObjectByName('legFR3');
							if (!b) return r(null);
							b.updateWorldMatrix(true, false);
							r([b.matrixWorld.elements[12], b.matrixWorld.elements[13], b.matrixWorld.elements[14]]);
						})()
					),
				fox
			);
		await h.eventually(pawAt, (p) => !!p && Math.hypot(p[0] + 0.08, p[1] - 0.16, p[2] - 0.34) < 0.01, '3. rig {two_bone_ik} on a bone create_bones made: the paw reaches the target', 10000);
		h.check(!set?.error, '3. (the shipped constraint, addressed by bone name: ' + short(set, 200) + ')');
		const off = await ex('rig', { action: 'remove', object: fox, all: true });
		await ex('delete_objects', { uuids: [tgt] });
		await h.eventually(pawAt, (p) => !!p && Math.abs(p[1] - 0.03) < 0.005, '3. the constraint removed, the paw is back at rest: ' + short(off, 100), 10000);
		// and the bones are parts by name to what already keys parts (57 M12 animate_parts): a wag clip on the tail
		const keys = (amp) => [0, 0.25, 0.5, 0.75, 1].map((t, i) => ({ t, rot: [0, [0, amp, 0, -amp, 0][i], 0] }));
		const wag = await ex('animate_parts', { object: fox, clip: 'Wag', loop: true, tracks: [1, 2, 3, 4].map((i) => ({ part: 'tail' + i, keys: keys(15 + i * 5) })) });
		h.check(wag?.ok === true && (wag.missing ?? []).length === 0, '3. animate_parts keys the tail bones by name: ' + short(wag, 200));
		const tailTurn = () =>
			page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(Math.abs(g.getObjectByProperty('uuid', u)?.getObjectByName('tail3')?.quaternion.y ?? 0)))()), fox);
		await h.eventually(tailTurn, (v) => v > 0.05, '3. the Wag clip turns the tail bones', 10000);
		await page.evaluate((u) => window.__tp.test.v1.animatedImports.setAnimationState(u, { clip: 'Wag', playing: false }), fox);
		facts.wag = true;
		// 96 union-2 (the GAP): the clip tools row's layer / additive / weight / bones on an EXISTING clip ref, by the AI too
		const wagRef = () =>
			page.evaluate((u) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return (g.getObjectByProperty('uuid', u)?.userData?.clipRefs ?? []).find((r) => r.name === 'Wag') ?? null;
			}, fox);
		const lay = await ex('edit_clip', { op: 'set', object: fox, clip: 'Wag', layer: true, additive: true, weight: 0.4, bones: ['tail1', 'tail2'] });
		h.check(!lay?.error && lay?.set?.layer === true && lay.set.mask?.join() === 'tail1,tail2', '3. edit_clip {op: set} (the connector family: timeline {clip_file}) sets layer / additive / weight / bones on a clip ref: ' + short(lay, 200));
		await h.eventually(wagRef, (r) => r?.layer === true && r.additive === true && r.weight === 0.4 && r.mask?.join() === 'tail1,tail2', '3. the Wag ref holds it, as the clip tools row writes it (mask = the bones)', 8000);
		const badW = await ex('edit_clip', { op: 'set', object: fox, clip: 'Wag', weight: 2 });
		h.check(/weight: 0 to 1/.test(said(badW)) && (await wagRef())?.weight === 0.4, '3. a weight past 1 is refused and nothing changes: ' + short(badW, 120));
		const plain = await ex('edit_clip', { op: 'set', object: fox, clip: 'Wag', layer: false, additive: false, weight: 1, bones: [] });
		h.check(!plain?.error, '3. ...and cleared the same way (layer false, bones []): ' + short(plain, 160));
		await h.eventually(wagRef, (r) => !!r && !('layer' in r) && !('additive' in r) && !('weight' in r) && !('mask' in r), '3. the Wag ref is a plain clip again (a cleared field leaves no key)', 8000);
	}

	// ---- 4. the walk ----------------------------------------------------------------------------------------
	let walkId = '';
	if (ONLY.includes('4')) {
		console.log('\n=== 4. one Script node walks it: api.bone / bones / ik / ground / motion ===');
		const flow = await ex('create_flow_nodes', {
			graph: fox,
			text: `path = followpath {points: ${JSON.stringify(walkLoop())}, speed: ${JSON.stringify(WALK_SPEED)}, closed: true, smooth: true, align: true, pitch: false, bank: 0}\nwalk = script {label: "Fox walk", inputs: [], code: ${JSON.stringify(WALK)}}`
		});
		walkId = flow?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
		h.check(!flow?.error && !flow?.partial && !!walkId, '4. Follow Path + the walk Script are created: ' + short(flow, 200));
		await page.waitForTimeout(2500);
		const errs = await scriptErrorsOf(page);
		h.check(!errs || !Object.keys(errs).length, '4. the walk runs without an error badge: ' + short(errs, 300));
		const moving = await restFacts(page, fox);
		h.check(moving?.turn > 5 && moving.posed >= 12, '4. the script holds the bones posed (' + short(moving) + ')');
		const api = await page.evaluate(async (u) => {
			const s = window.__tp.test.v1;
			const g = await new Promise((r) => s.objectsGroup.subscribe((x) => r(x))());
			const o = g.getObjectByProperty('uuid', u);
			const t = s.flowRuntime.effectClockNow();
			const m = s.motionNodes.motionOf('suite-probe', o, t);
			return { shared: m.shared, distance: m.distance, clock: t };
		}, fox);
		h.check(api.shared === true && Math.abs(api.distance - WALK_SPEED * api.clock) < 0.05, '4. api.motion().distance is the Follow Path\'s shared travel (speed x the shared clock): ' + short(api));
		const g1 = await grade(page, fox, FEET, 10, 0.045);
		facts.grade = g1;
		console.log('grade ' + JSON.stringify(g1));
		h.check(g1.distance > 1.5 && g1.feet.every((f) => f.steps >= 3 && f.contact > 0.3 && f.contact < 0.9), '4. it walks: ' + g1.distance + ' m in ' + g1.seconds + ' s at ' + g1.fps + ' fps, every foot steps and lifts');
		h.check(g1.slidePerMetre <= 0.03, '4. FOOT SLIDE ' + g1.slidePerMetre + ' m per metre walked (<= 0.03)');
	}

	// ---- 5. a stopped / deleted script returns its bones to rest (risk 2) ------------------------------------
	if (ONLY.includes('5') && walkId) {
		console.log('\n=== 5. a stopped or deleted script returns its bones to rest ===');
		const mute = await ex('update_flow_nodes', { graph: fox, updates: [{ id: walkId, data: { muted: true } }] });
		h.check(!mute?.error, '5. the walk Script is bypassed (muted): ' + short(mute, 120));
		await h.eventually(() => restFacts(page, fox).then((f) => f?.posed), (n) => n === 0, '5. stopped: no bone is held by a script', 8000);
		const stopped = await restFacts(page, fox);
		h.check(stopped?.bones === 21 && stopped.turn === 0, '5. stopped: all 21 bones are back at rest (largest turn ' + stopped?.turn + ' degrees)');
		const p0 = stopped.root;
		await page.waitForTimeout(700);
		const p1 = (await restFacts(page, fox)).root;
		h.check(Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 0.05, '5. the Follow Path still carries the fox (only the script stopped)');
		await ex('update_flow_nodes', { graph: fox, updates: [{ id: walkId, data: { muted: false } }] });
		await h.eventually(() => restFacts(page, fox).then((f) => f?.turn), (t) => t > 5, '5. un-bypassed, it walks again', 8000);
		const gone = await ex('update_flow_nodes', { graph: fox, remove: [walkId] });
		h.check(!gone?.error, '5. the walk Script is deleted: ' + short(gone, 120));
		await h.eventually(() => restFacts(page, fox).then((f) => f?.posed), (n) => n === 0, '5. deleted: no bone is held by a script', 8000);
		const deleted = await restFacts(page, fox);
		h.check(deleted?.turn === 0, '5. deleted: all 21 bones are back at rest (largest turn ' + deleted?.turn + ' degrees)');
		// a script that throws lets go too, and says why
		const bad = await ex('create_flow_nodes', { graph: fox, text: 'bad = script {label: "Bad", inputs: [], code: "api.bone(\'tail1\').rotateY(1); api.bone(\'nope\').rotateY(1);"}' });
		const badId = bad?.created?.find?.((c) => c.ref === 'bad')?.id ?? '';
		await h.eventually(() => scriptErrorsOf(page).then((e) => Object.keys(e ?? {}).length), (n) => n > 0, '5. a script that throws shows its error', 8000);
		const thrown = await restFacts(page, fox);
		h.check(thrown?.turn === 0 && thrown.posed === 0, '5. and keeps none of its pose: ' + short(thrown));
		await ex('update_flow_nodes', { graph: fox, remove: [badId] });
		// the walk comes back for 6 and 7 (ONE undo step each way would do too; a fresh node is the plain way)
		const again = await ex('create_flow_nodes', { graph: fox, text: `walk = script {label: "Fox walk", inputs: [], code: ${JSON.stringify(WALK)}}` });
		walkId = again?.created?.find?.((c) => c.ref === 'walk')?.id ?? '';
		await h.eventually(() => restFacts(page, fox).then((f) => f?.turn), (t) => t > 5, '5. the walk Script is back', 8000);
	}

	// ---- 6. saved and reloaded; an old scene; a newer row ------------------------------------------------------
	if (ONLY.includes('6')) {
		console.log('\n=== 6. saved, reloaded; an older scene; a row from a newer version ===');
		const payload = await page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('fox-bones', { thumbnail: false }));
		const json = JSON.stringify(payload);
		facts.savedBytes = json.length;
		h.check(/"builtBones"/.test(json), '6. the save carries the builtBones row (' + json.length + ' chars)');
		const walks = async (pg) => {
			const a = await sampleGait(pg, fox, 900);
			const span = (i) => Math.max(...a.map((r) => r[i])) - Math.min(...a.map((r) => r[i]));
			return { knee: Math.round(span(1) * 10) / 10, root: Math.round(Math.hypot(span(5), span(6)) * 1000) / 1000 };
		};
		const L = await h.setupPage(browser, 'L');
		await L.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
		await h.eventually(() => rigFacts(L.page, fox).then((f) => f?.bones), (n) => n === 21, '6. reloaded in a fresh tab: 21 bones', 20000);
		const loaded = await rigFacts(L.page, fox);
		h.check(loaded?.skinned.length === 7 && loaded.animated && loaded.row?.v === 1 && loaded.row.bones === 21, '6. rigged, 7 skinned parts, its row: ' + short(loaded, 300));
		if (walkId) {
			await L.page.waitForTimeout(2500);
			const w = await walks(L.page);
			const e = await scriptErrorsOf(L.page);
			h.check(w.knee > 5 && w.root > 0.05 && !Object.keys(e ?? {}).length, '6. and it walks there (knee swings ' + w.knee + ' degrees, root moves ' + w.root + ' m), no script error');
		}
		const toastsL = await L.page.evaluate(() => [...document.querySelectorAll('[role="status"], .toast')].map((t) => t.textContent ?? '').join(' | '));
		h.check(!/newer version/.test(toastsL), '6. a row of this version says nothing');
		await L.ctx.close();

		// an OLDER scene: the fox before it had bones (the save taken in section 1) loads as it always did
		const O = await h.setupPage(browser, 'O');
		await O.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), facts.plainPayload);
		await h.eventually(() => rigFacts(O.page, fox).then((f) => f?.children), (n) => n === 7, '6. an older scene (no bones) loads: 7 plain parts', 20000);
		const old = await rigFacts(O.page, fox);
		h.check(old?.bones === 0 && !old.animated && old.row === null, '6. no skeleton, no row, not a file: ' + short(old, 200));
		await O.ctx.close();

		// a row a NEWER app wrote: kept verbatim, said once, the rig still works
		const newer = JSON.parse(json.replace(/"builtBones":\{"v":1,/g, '"builtBones":{"v":2,"future":{"kept":true},'));
		h.check(JSON.stringify(newer).includes('"builtBones":{"v":2,"future"'), '6. (setup) the saved row is rewritten as a newer version\'s');
		const N = await h.setupPage(browser, 'N');
		await N.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), newer);
		await h.eventually(() => rigFacts(N.page, fox).then((f) => f?.bones), (n) => n === 21, '6. a newer row: the fox still loads rigged', 20000);
		await h.eventually(
			() => N.page.evaluate(() => document.body.innerText.includes('A skeleton in this scene was made with a newer version')),
			(v) => v === true,
			'6. and the notice says so ("made with a newer version")',
			8000
		);
		const kept = await N.page.evaluate(
			(u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.getObjectByProperty('uuid', u)?.userData?.builtBones))()),
			fox
		);
		h.check(kept?.v === 2 && kept.future?.kept === true && kept.bones?.length === 21, '6. the newer row is kept as it was: ' + short({ v: kept?.v, future: kept?.future, bones: kept?.bones?.length }));
		const resaved = await N.page.evaluate(() => JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('fox-bones-2', { thumbnail: false })));
		h.check(resaved.includes('"future":{"kept":true}') && /"builtBones":\{[^}]*"v":2/.test(resaved), '6. and saving it here writes it back unchanged');
		await N.ctx.close();
	}

	// ---- 7. a late joiner, the same gait, no bone traffic; GLB ----------------------------------------------------
	if (ONLY.includes('7')) {
		console.log('\n=== 7. a late joiner walks it on the same legs; 0 bone messages; GLB ===');
		const C = await h.setupPage(browser, 'C');
		await h.connect(C, A);
		await h.eventually(() => rigFacts(C.page, fox).then((f) => f?.bones), (n) => n === 21, '7. the late joiner has the fox with 21 bones', 30000);
		const joined = await rigFacts(C.page, fox);
		h.check(joined?.skinned.length === 7 && joined.animated && joined.row?.bones === 21, '7. rigged there from the file it was sent: ' + short(joined, 300));
		if (walkId) {
			await C.page.waitForTimeout(4000);
			h.check(!Object.keys((await scriptErrorsOf(C.page)) ?? {}).length, '7. the walk runs on the joiner without an error');
			// what each tab sends while the fox walks
			const tap = (pg) =>
				pg.evaluate(
					(u) =>
						new Promise((r) =>
							window.__tp.test.v1.peers.subscribe((p) => {
								const counts = (window.__sent96 = { total: 0, fox: 0, types: {} });
								const orig = p.send.bind(p);
								p.send = (data, opts) => {
									const t = data?.type ?? '?';
									counts.total++;
									counts.types[t] = (counts.types[t] ?? 0) + 1;
									let text = '';
									try {
										text = JSON.stringify(data);
									} catch {
										text = '';
									}
									if (text.includes(u) || /bone|skeleton|pose/i.test(t)) counts.fox++;
									return orig(data, opts);
								};
								r(true);
							})()
						),
					fox
				);
			await tap(page);
			await tap(C.page);
			const [ga, gc] = await Promise.all([sampleGait(page, fox, 5000), sampleGait(C.page, fox, 5000)]);
			const sentA = await page.evaluate(() => window.__sent96);
			const sentC = await C.page.evaluate(() => window.__sent96);
			facts.sent = { host: sentA, joiner: sentC };
			console.log('sent in 5 s ' + JSON.stringify(facts.sent));
			h.check(sentA.fox === 0 && sentC.fox === 0, '7. 0 BONE MESSAGES in 5 s of walking (nothing either tab sent names the fox or a bone); host sent ' + sentA.total + ', joiner ' + sentC.total + ' in all');
			// risk 1: the same legs at the same shared time. Each joiner sample is matched to the host's nearest in the
			// shared clock; the knees must agree, and they must be far from agreeing half a cycle apart
			const nearest = (rows, t) => rows.reduce((b, r) => (Math.abs(r[0] - t) < Math.abs(b[0] - t) ? r : b), rows[0]);
			const diffAt = (shift) => {
				const d = [];
				for (const r of gc) {
					const o = nearest(ga, r[0] + shift);
					if (Math.abs(o[0] - (r[0] + shift)) > 0.03) continue;
					for (let i = 1; i <= 4; i++) d.push(Math.abs(r[i] - o[i]));
				}
				d.sort((x, y) => x - y);
				return { n: d.length, median: Math.round((d[Math.floor(d.length / 2)] ?? NaN) * 10) / 10, p90: Math.round((d[Math.floor(d.length * 0.9)] ?? NaN) * 10) / 10 };
			};
			const cycle = 0.3 / WALK_SPEED; // seconds per gait cycle
			const same = diffAt(0);
			const half = diffAt(cycle / 2);
			const swing = Math.max(...ga.map((r) => r[1])) - Math.min(...ga.map((r) => r[1]));
			facts.gait = { same, half, swing: Math.round(swing * 10) / 10, hostFrames: ga.length, joinerFrames: gc.length };
			console.log('gait ' + JSON.stringify(facts.gait));
			h.check(same.n > 40 && swing > 15, '7. both tabs sampled the walk on the shared clock (' + same.n + ' matched knee readings, a knee swings ' + facts.gait.swing + ' degrees)');
			h.check(same.median <= 3 && same.p90 <= 12, '7. ONE SHARED PHASE: at the same shared time the joiner\'s knees are where the host\'s are (median ' + same.median + ', p90 ' + same.p90 + ' degrees)');
			h.check(half.median > same.median * 3 && half.median > 6, '7. and half a cycle apart they are not (median ' + half.median + ' degrees): the check can tell');
		}
		// exported as GLB: the skin and its 21 joints are in the file
		const glb = await page.evaluate(async (u) => {
			const s = window.__tp.test.v1;
			const g = await new Promise((r) => s.objectsGroup.subscribe((x) => r(x))());
			const bytes = await s.fileHandler.gltfBytesFor([g.getObjectByProperty('uuid', u)], { binary: true });
			return bytes ? Array.from(new Uint8Array(bytes)) : null;
		}, fox);
		if (glb) {
			const buf = Buffer.from(glb);
			const len = buf.readUInt32LE(12);
			const doc = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
			const names = (doc.skins?.[0]?.joints ?? []).map((j) => doc.nodes[j]?.name);
			facts.glb = { bytes: buf.length, skins: doc.skins?.length ?? 0, joints: names.length, meshes: doc.meshes?.length ?? 0, skinnedNodes: (doc.nodes ?? []).filter((n) => n.skin !== undefined).length, hasLeg: names.includes('legFL2'), rest: (doc.nodes ?? []).filter((n) => /^leg|^tail|^head$|^neck$/.test(n.name ?? '')).every((n) => !n.rotation || n.rotation.every((v, i) => Math.abs(v - (i === 3 ? 1 : 0)) < 1e-6)) };
		}
		h.check(!!facts.glb && facts.glb.skins >= 1 && facts.glb.joints === 21 && facts.glb.hasLeg && facts.glb.skinnedNodes === 7, '7. EXPORTED AS GLB: the skin, its 21 joints and 7 skinned parts are in the file: ' + short(facts.glb));
		if (walkId) h.check(facts.glb?.rest === true, '7. exported at rest, not mid-step (the script pose is parked for the export)');
		await C.ctx.close();
	}

	// ---- 8. the OLDER BUILD's round trip (claude:9 condition i) ----------------------------------------------------
	// A real v1.88.1 build (BONES_OLD_URL, served beside this tree) opens the rigged fox, the person saves there,
	// and this build opens that save again: the saved row and the skin must both come back, or the old build must
	// have said before the save that it would drop them. Absent BONES_OLD_URL the section says so and checks nothing.
	if (ONLY.includes('8')) {
		console.log('\n=== 8. an older build opens the fox, saves it; this build reopens that save ===');
		const OLD = process.env.BONES_OLD_URL || '';
		if (!OLD) console.log('8. not run: BONES_OLD_URL is not set (a v1.88.1 build served beside this tree)');
		else {
			const payload = await page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('fox-bones-old', { thumbnail: false }));
			const O = await h.setupPage(browser, 'OLD', { url: OLD });
			const oldVersion = await O.page.evaluate(() => window.__tp.test.v1.version?.APP_VERSION ?? null);
			h.check(oldVersion === '1.88.1', '8. (setup) the older page is a v1.88.1 build: ' + oldVersion + ' at ' + OLD);
			await O.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), payload);
			await h.eventually(() => rigFacts(O.page, fox).then((f) => f?.bones), (n) => n === 21, '8. the older build opens the fox rigged: 21 bones', 30000);
			const there = await rigFacts(O.page, fox);
			h.check(there?.skinned.length === 7 && there.row?.v === 1 && there.row.bones === 21, '8. there: 7 skinned parts, and the row it does not know is still on the object: ' + short(there, 300));
			// what the older build SAID before the person saves (every toast and notice on the page, verbatim)
			await O.page.waitForTimeout(1500);
			const said8 = await O.page.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"], .toast, .tp-toast')].map((t) => (t.textContent ?? '').trim()).filter(Boolean));
			facts.oldBuildNotices = said8;
			console.log('8. what the older build shows before the save: ' + short(said8, 1200));
			const resaved = await O.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('fox-bones-old-saved', { thumbnail: false }));
			const json8 = JSON.stringify(resaved);
			const rowOut = /"builtBones":\{"v":1,/.test(json8);
			h.check(rowOut || said8.some((t) => /newer version/i.test(t)), '8. the older build\'s save keeps the builtBones row (' + rowOut + '), or it said before the save that it would not');
			facts.oldSave = { chars: json8.length, row: rowOut, version: resaved?.appVersion };
			await O.ctx.close();
			// and THIS build opens what the older one saved
			const R = await h.setupPage(browser, 'R');
			await R.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), resaved);
			await h.eventually(() => rigFacts(R.page, fox).then((f) => f?.bones), (n) => n === 21, '8. reopened here from the older build\'s save: 21 bones', 30000);
			const back = await rigFacts(R.page, fox);
			h.check(back?.skinned.length === 7 && back.animated && back.row?.v === 1 && back.row.bones === 21 && back.provenance.includes('bones'), '8. the skin, the file and the builtBones row all survive the trip: ' + short(back, 300));
			if (walkId) {
				await R.page.waitForTimeout(2500);
				const a = await sampleGait(R.page, fox, 900);
				const span = (i) => Math.max(...a.map((r) => r[i])) - Math.min(...a.map((r) => r[i]));
				const e = await scriptErrorsOf(R.page);
				h.check(span(1) > 5 && !Object.keys(e ?? {}).length, '8. and the walk script moves its bones again (knee swings ' + Math.round(span(1) * 10) / 10 + ' degrees), no script error');
			}
			await R.ctx.close();
		}
	}

	console.log('facts ' + short({ ...facts, plainPayload: undefined, rig: undefined, after: undefined }, 3000));
	await h.finish(browser);
});
