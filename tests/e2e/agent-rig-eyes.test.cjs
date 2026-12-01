// Roadmap 96 R4 (lane mac-96-rig-eyes) — THE AGENT SEES A RIG. A person imports a Mixamo-named rigged GLB
// with a clip (characterFixtures.mixamoGlb {clip}: the left thigh kicks, the hips travel 0.5 m per loop); on the
// agent's page (B, joined):
//   1. screenshot {bones: true} draws its skeleton into that picture (the answer counts the bones), and the next plain
//      shot is the plain picture again: nothing stays in the scene, the body keeps its own material;
//   2. screenshot {weights: "LeftUpLeg"} paints the vertices that follow the thigh (the fixture skins the lower left
//      quarter to it), and the answer counts them; an unknown bone refuses with the bones there are;
//   3. inspect_runtime {motion} while the clip plays: per foot steps and slide — the kicking left foot lifts, the
//      planted right foot slides with the hips (the clip has no foot pinning), and a still model says nothing moved.
//   4. (96 union, the row #763 owed) the same three on a rig BUILT in the app: the agent makes the agent-bones fox
//      (7 meshes from vertices, create_bones: 21 bones) and starts its walk (#764's bone Script on a Follow Path);
//      bones: true draws the 21 bones, weights paints one leg bone's own part, and inspect {motion} on the walk
//      finds the four paws stepping without sliding (the script plants them), at the path's speed.
//
// Run: APP_URL='https://localhost:5173/' node tests/e2e/agent-rig-eyes.test.cjs
const h = require('./helpers.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');
const { foxParts, foxBones, WALK, WALK_SPEED, walkLoop } = require('./lib/foxFixture.cjs');

h.run(async () => {
	const browser = await h.launch();
	// A = the person's page (an agent's edits need a session: play_clip), B = the agent's
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => window.tpAgent.status()), (x) => x?.joined === true && x.loading === false, 'the agent joined the person', 30000);

	const glb = await mixamoGlb(A.page, { clip: true });
	h.check(Array.isArray(glb) && glb.length > 1000, `a rigged GLB with a clip is made (${glb?.length} bytes)`);
	await A.page.evaluate(async (bytes) => {
		await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], 'rig.glb'), 'Rigged', undefined, [0, 0, 0]);
	}, glb);
	const ridOf = (P) => P.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.find((c) => c.name === 'Rigged')?.uuid ?? null))()));
	await h.eventually(() => ridOf(A.page), (u) => !!u, 'the person imports a rigged model', 30000);
	const rid = await ridOf(A.page);
	await h.eventually(() => ridOf(B.page), (u) => u === rid, 'the agent holds it (its own parse of the bytes)', 60000);
	// the person lets go of it (an import lands selected = locked, and the agent's play_clip would be refused)
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));

	/** a shot, its answer, and how many of its pixels pass `kind` ('red' = red well above green and blue) */
	const shoot = (opts) =>
		B.page.evaluate(async (o) => {
			const url = await window.tpAgent.screenshot(o);
			const last = window.tpAgent.lastShot();
			if (typeof url !== 'string') return { url: null, last };
			const img = new Image();
			img.src = url;
			await img.decode();
			const c = document.createElement('canvas');
			c.width = img.width;
			c.height = img.height;
			const ctx = c.getContext('2d');
			ctx.drawImage(img, 0, 0);
			const d = ctx.getImageData(0, 0, c.width, c.height).data;
			let red = 0;
			const sig = [];
			for (let i = 0; i < d.length; i += 4) {
				if (d[i] > d[i + 1] + 60 && d[i] > d[i + 2] + 60) red++;
				sig.push(d[i] >> 4, d[i + 1] >> 4, d[i + 2] >> 4);
			}
			return { url: url.length, last, red, w: c.width, h: c.height, sig: sig.join('') };
		}, opts);
	const differ = (a, b) => {
		let n = 0;
		for (let i = 0; i < Math.min(a.length, b.length); i += 3) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
		return n;
	};
	const sceneState = () =>
		B.page.evaluate((uuid) => {
			const v = window.__tp.test.v1;
			let overlay = false;
			v.globalScene?.subscribe?.((s) => (overlay = !!s?.getObjectByName?.('agent-rig-overlay')))?.();
			let mat = '';
			v.objectsGroup.subscribe((g) => g.getObjectByProperty('uuid', uuid)?.traverse((n) => n.isSkinnedMesh && (mat = n.material?.type)))();
			return { overlay, mat };
		}, rid);

	// ---- 1. bones ---------------------------------------------------------------------------------------------
	const plain = await shoot({ view: 'focus', uuid: rid, from: 'front', size: 384 });
	h.check(!!plain.url && !plain.last?.rig, 'a plain shot of the model, with no rig in its answer');
	const bones = await shoot({ view: 'focus', uuid: rid, from: 'front', size: 384, bones: true });
	h.check(!!bones.url && bones.last?.rig?.bones?.models === 1 && bones.last.rig.bones.bones === 22, `bones: true draws the 22 bones of one model (${JSON.stringify(bones.last?.rig)})`);
	const drawn = differ(plain.sig, bones.sig);
	h.check(drawn > 300, `the skeleton is in the picture (${drawn} pixels differ from the plain shot)`);
	const after = await shoot({ view: 'focus', uuid: rid, from: 'front', size: 384 });
	const left = differ(plain.sig, after.sig);
	h.check(left < 40, `the next plain shot is the plain picture again: drawn into that shot only (${left} pixels differ)`);
	const st = await sceneState();
	h.check(!st.overlay && st.mat === 'MeshStandardMaterial', `nothing stays in the scene and the body keeps its own material (${JSON.stringify(st)})`);

	// ---- 2. weights -------------------------------------------------------------------------------------------
	const w = await shoot({ view: 'focus', uuid: rid, from: 'front', size: 384, weights: 'LeftUpLeg' });
	const wr = w.last?.rig?.weights;
	h.check(!!w.url && wr?.bone === 'mixamorigLeftUpLeg' && wr.meshes?.[0]?.mesh === 'Body' && wr.meshes[0].weighted > 0 && wr.meshes[0].weighted < wr.meshes[0].of, `weights: "LeftUpLeg" finds mixamorigLeftUpLeg and counts the vertices that follow it (${JSON.stringify(wr)})`);
	h.check(w.red > 200 && w.red > plain.red * 4, `the thigh's quarter is painted red (${w.red} red pixels, plain ${plain.red})`);
	h.check((await sceneState()).mat === 'MeshStandardMaterial', 'the body has its own material back after the weights shot');
	const miss = await shoot({ view: 'focus', uuid: rid, weights: 'Tail' });
	h.check(miss.url === null && /no bone "Tail"/.test(miss.last?.error ?? '') && /mixamorigLeftFoot/.test(miss.last?.error ?? ''), `an unknown bone refuses with the bones there are (${String(miss.last?.error).slice(0, 120)})`);

	// ---- 3. motion --------------------------------------------------------------------------------------------
	const still = await B.page.evaluate((uuid) => window.tpAgent.exec('inspect_runtime', { motion: { object: uuid, seconds: 1 } }), rid);
	h.check(/Nothing moved/.test(still?.motion?.say ?? ''), `a still model: nothing moved (${JSON.stringify(still).slice(0, 200)})`);
	let played = null;
	for (let i = 0; i < 20; i++) {
		played = await B.page.evaluate((uuid) => window.tpAgent.exec('play_clip', { object: uuid, clip: 'Kick' }), rid);
		if (!/being edited/.test(played?.error ?? '')) break;
		await new Promise((r) => setTimeout(r, 500)); // the lock release reaches the agent over the link
	}
	h.check(!played?.error, `play_clip Kick (${JSON.stringify(played).slice(0, 160)})`);
	const m = await B.page.evaluate((uuid) => window.tpAgent.exec('inspect_runtime', { motion: { object: uuid, seconds: 2.5 } }), rid);
	const feet = m?.motion?.feet ?? [];
	const L = feet.find((f) => f.side === 'left');
	const R = feet.find((f) => f.side === 'right');
	h.check(L?.foot === 'mixamorigLeftFoot' && R?.foot === 'mixamorigRightFoot', `the feet are found by name (${feet.map((f) => f.foot)})`);
	h.check(m?.motion?.frames > 20, `it watched drawn frames (${m?.motion?.frames} in ${m?.motion?.seconds} s)`);
	h.check(L?.lift > 0.05 && L.steps >= 1, `the kicking left foot lifts and comes down (lift ${L?.lift} m, ${L?.steps} steps)`);
	// the hips travel 0.5 m per 1 s loop and jump back at the wrap: ~0.5 m/s of slide, the jumps left out
	const rate = R?.slide / (m?.motion?.seconds || 1);
	h.check(R?.sliding === true && rate > 0.35 && rate < 0.65, `the planted right foot slides with the hips, the loop's jump back left out (${R?.slide} m in ${m?.motion?.seconds} s, ${R?.jumps ?? 0} jumps)`);
	h.check(m?.motion?.body?.by === 'mixamorigHips' && m.motion.body.speed > 0.35 && m.motion.body.speed < 0.65, `the body's travel is its hips' (${JSON.stringify(m?.motion?.body)})`);
	h.check(/Sliding: .*right/.test(m?.motion?.say ?? ''), `the answer says which foot slides (${m?.motion?.say})`);
	const bad = await B.page.evaluate(() => window.tpAgent.exec('inspect_runtime', { motion: { object: 'Nobody' } }));
	h.check(/no object "Nobody"/.test(bad?.error ?? ''), `an unknown character is an error (${bad?.error})`);
	await B.page.evaluate((uuid) => window.tpAgent.exec('play_clip', { object: uuid, state: 'stop' }), rid);

	// ---- 4. a rig BUILT in the app: the fox of agent-bones ------------------------------------------------------
	console.log('\n=== 4. a built rig: the fox (create_bones), its bones, its weights, its walk ===');
	const ex = (tool, args) => B.page.evaluate(({ tool, args }) => window.tpAgent.exec(tool, args), { tool, args });
	const short = (v, n = 200) => JSON.stringify(v ?? null).slice(0, n);
	// the first model leaves, so the fox is the only rig in the frame
	const gone = await ex('delete_objects', { uuids: [rid] });
	h.check(!gone?.error, '4. the imported model is deleted: ' + short(gone, 120));
	const ground = await ex('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.1, 0], scale: [8, 0.2, 9], color: '#6b8f4e' }] });
	const made = [];
	for (const p of foxParts()) made.push((await ex('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color }))?.created?.[0]?.uuid);
	const fox = (await ex('group_objects', { name: 'Fox', memberUuids: made }))?.groupUuid ?? '';
	h.check(ground?.created?.length === 1 && made.length === 7 && made.every(Boolean) && !!fox, '4. the agent builds the fox: 7 meshes from vertices, grouped (' + short(fox) + ')');
	const rig = await ex('create_bones', { object: fox, space: 'world', ...foxBones() });
	h.check(rig?.ok === true && rig.bones?.length === 21 && rig.parts?.length === 7, '4. create_bones: 21 bones, 7 skinned parts: ' + short(rig, 160));
	const skinned = () =>
		B.page.evaluate((uuid) => {
			let n = 0;
			window.__tp.test.v1.objectsGroup.subscribe((g) => g?.getObjectByProperty('uuid', uuid)?.traverse((o) => o.isSkinnedMesh && n++))();
			return n;
		}, fox);
	await h.eventually(skinned, (n) => n === 7, '4. the rigged fox is in the agent\'s scene (7 skinned parts)', 30000);
	const shot = { view: 'focus', uuid: fox, from: 'right', size: 384 };
	const fPlain = await shoot(shot);
	const fBones = await shoot({ ...shot, bones: true });
	h.check(!!fBones.url && fBones.last?.rig?.bones?.models === 1 && fBones.last.rig.bones.bones === 21, `4. bones: true draws the fox's 21 bones (${short(fBones.last?.rig)})`);
	h.check(differ(fPlain.sig, fBones.sig) > 150, `4. the built skeleton is in the picture (${differ(fPlain.sig, fBones.sig)} pixels differ from the plain shot)`);
	// from the left: the front left leg is on that side of the fox
	const fLeft = await shoot({ ...shot, from: 'left' });
	const fW = await shoot({ ...shot, from: 'left', weights: 'legFL2' });
	const fwr = fW.last?.rig?.weights;
	const legMesh = (fwr?.meshes ?? []).find((m) => /legFL/.test(m.mesh));
	h.check(!!fW.url && fwr?.bone === 'legFL2' && legMesh?.weighted > 0, `4. weights: "legFL2" counts the vertices of the front left leg that follow it (${short(fwr, 260)})`);
	h.check((fwr?.meshes ?? []).filter((m) => m.weighted > 0).every((m) => /legFL/.test(m.mesh)), '4. and no other part follows that bone (a part follows only the bones that run through it)');
	// the fox is orange (red by this count) in a plain shot; painted by weight it is blue but for that one leg
	h.check(fW.red >= 8 && fW.red < fLeft.red / 4 && differ(fLeft.sig, fW.sig) > 150, `4. only the leg's middle is painted red (a thin leg in a shot of the whole fox), the rest of the fox blue (${fW.red} red pixels; the plain orange fox ${fLeft.red}; ${differ(fLeft.sig, fW.sig)} pixels differ)`);
	const flow = await ex('create_flow_nodes', {
		graph: fox,
		nodes: [
			{ ref: 'path', type: 'followpath', data: { points: walkLoop(), speed: WALK_SPEED, closed: true, smooth: true, align: true, pitch: false, bank: 0 } },
			{ ref: 'walk', type: 'script', data: { label: 'Fox walk', inputs: [], code: WALK } }
		]
	});
	h.check(!flow?.error && !flow?.partial, '4. Follow Path + the walk Script are created: ' + short(flow, 160));
	const FEET = ['legFL3', 'legFR3', 'legHL3', 'legHR3'];
	await h.eventually(() => ex('inspect_runtime', { motion: { object: fox, seconds: 1, feet: FEET } }), (x) => (x?.motion?.body?.speed ?? 0) > WALK_SPEED * 0.5, '4. the fox walks on the agent\'s page', 40000);
	const fm = await ex('inspect_runtime', { motion: { object: fox, seconds: 5, feet: FEET } });
	console.log('  fox motion ' + short(fm?.motion, 900));
	const paws = fm?.motion?.feet ?? [];
	h.check(paws.length === 4 && FEET.every((f) => paws.some((p) => p.foot === f)), `4. inspect {motion, feet} watches the four paws (${paws.map((p) => p.foot)})`);
	h.check(paws.every((p) => p.steps >= 2 && p.lift > 0.005), `4. every paw steps and lifts (${paws.map((p) => p.steps + ' steps, lift ' + p.lift)})`);
	h.check(paws.every((p) => p.sliding !== true), `4. no paw slides: the script plants them (${paws.map((p) => p.foot + ' worst ' + p.worstSlide + ' m')})`);
	h.check(Math.abs((fm?.motion?.body?.speed ?? 0) - WALK_SPEED) < WALK_SPEED * 0.25, `4. the body travels at the path's speed (${fm?.motion?.body?.speed} m/s, ${WALK_SPEED} asked)`);
	h.check(!/Sliding:/.test(fm?.motion?.say ?? ''), `4. and the answer says so (${fm?.motion?.say})`);
	h.check((await h.pageErrors(A)).length === 0 && (await h.pageErrors(B)).length === 0, `no page errors (${JSON.stringify([...h.pageErrors(A), ...h.pageErrors(B)])})`);
	await h.finish(browser);
});
