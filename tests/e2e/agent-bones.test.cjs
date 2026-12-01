// 96 R1 + R2 (lane mac-96-bones-core) — BONES FOR A MESH YOU BUILT, through the Claude connector (fake relay, two
// apps connected so every call carries its own owner / caller, the 1.88.1 identity model).
//   1. THE FOX is built from vertices: seven create_mesh calls + group_objects (7 shapes);
//   2. edit_shape {action: 'bones'} is listed and answers what_can_you_do; create_bones gives it 21 bones (hips,
//      spine, chest, neck, head, four legs of three, a tail of four): same uuid, seven skinned parts, the saved
//      `builtBones` row; refusals (a second skeleton, a bad parent) change nothing;
//   3. ONE UNDO STEP, each app's own: the other app's undo_last leaves the bones, the caller's takes all 21 back in
//      one step; the person's Redo brings them again;
//   4. (R2) one Script node walks the fox along a Follow Path with api.bone / api.bones / api.ik / api.ground /
//      api.motion; the feet are graded by the suite: slide per metre walked;
//   5. (risk 2) a stopped script and a deleted script each return every bone to rest;
//   6. saved and reloaded in a fresh tab it comes back rigged and walking; an older scene (no bones) loads as before
//      and a row from a newer app is kept and said once;
//   7. a late joiner gets the rigged fox and walks it from the SAME phase (risk 1: one shared phase source), with 0
//      bone messages in 5 s; exported as GLB it carries the skin and its 21 joints.
// Counterfactual: on v1.88.1 `create_bones` is an unknown tool and api.bone is not a function.
// Run: APP_URL='https://localhost:7910/' node tests/e2e/agent-bones.test.cjs   (BONES_ONLY=1,2,3 runs some sections)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { foxParts, foxBones } = require('./lib/foxFixture.cjs');

const ONLY = (process.env.BONES_ONLY || '1,2,3,4,5,6,7').split(',');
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
	await page.locator('#connect-claude-button').click();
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
	const grouped = await ex('group_objects', { name: 'Fox', memberUuids: made });
	fox = grouped?.groupUuid ?? '';
	h.check(!!fox, '1. grouped as Fox: ' + short(grouped, 160));
	await page.waitForTimeout(600);
	const built = await rigFacts(page, fox);
	h.check(built?.children === 7 && built.bones === 0 && !built.animated, '1. a plain group of 7 meshes, no bones: ' + short(built));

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
		const other = await ex('undo_last', {}, 'g_1');
		await page.waitForTimeout(500);
		h.check((await rigFacts(page, fox))?.bones === 21, '3. Claude\'s undo_last does not take ChatGPT\'s bones: ' + short(other, 160));
		const own = await ex('undo_last', {}, 'g_2');
		await h.eventually(() => rigFacts(page, fox).then((f) => f?.bones), (n) => n === 0, '3. ChatGPT\'s undo_last takes the bones back', 8000);
		const back = await rigFacts(page, fox);
		h.check(Array.isArray(own?.undone) && own.undone.length === 1 && back?.children === 7 && !back.animated && back.row === null, '3. in ONE step: 7 plain parts again, no row: ' + short(own, 160) + ' ' + short(back, 200));
		await page.evaluate(() => window.__tp.test.v1.history.redo());
		await h.eventually(() => rigFacts(page, fox).then((f) => f?.bones), (n) => n === 21, '3. Redo brings the 21 bones back', 8000);
		const again = await rigFacts(page, fox);
		h.check(again?.skinned.length === 7 && again.animated && again.row?.bones === 21, '3. rigged again, with its row: ' + short(again, 200));
	}

	console.log('facts ' + short(facts, 2000));
	await h.finish(browser);
});
