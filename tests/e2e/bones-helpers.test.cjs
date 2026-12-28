// 205 BONES (lane/bones-half): THE HELPER BONES OF A WHOLE-BODY SKIN, in the app. `create_bones` with landmarks weighs all
// parts as one skin and puts a helper beside each elbow, wrist, knee and hock (none in the neck) that turns half as far.
//   1. the fox of agent-bones gets the four-leg skeleton; a person who was already here gets it too;
//   2. helpers sit in the skeleton and are in no list of bones; bent joints pull no triangle over 3x;
//   3. undo takes bones and helpers back in one step, for both people; redo brings them again;
//   4. a clip bends the elbow: the helper turns half as far, on both screens;
//   5. saved and reloaded in a fresh tab; 6. a late joiner; 7. the downloaded .glb, opened again as a new object.
// Counterfactual: on 2.9.0 there is no helper, sections 2 and 4 to 7 are red.
// BONES_MODEL=<file.glb> BONES_MARKS=<json> runs the same rows on an animal from disk (no skeleton in it).
// Run: APP_URL='https://localhost:7910/' node tests/e2e/bones-helpers.test.cjs
const fs = require('fs');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { foxParts } = require('./lib/foxFixture.cjs');

const short = (v, n = 260) => JSON.stringify(v ?? null).slice(0, n);
const MODEL = process.env.BONES_MODEL || '';
const MARKS = process.env.BONES_MARKS
	? JSON.parse(process.env.BONES_MARKS)
	: {
			nose: [0, 0.5, 0.6], skull: [0, 0.52, 0.36], earBase: [0.05, 0.58, 0.38], earTip: [0.055, 0.68, 0.37], neckBase: [0, 0.45, 0.28],
			shoulder: [0.08, 0.36, 0.2], elbow: [0.08, 0.26, 0.2], wrist: [0.08, 0.1, 0.2], frontPaw: [0.08, 0.03, 0.21], frontToe: [0.08, 0, 0.25],
			hip: [0.08, 0.36, -0.22], knee: [0.08, 0.26, -0.22], hock: [0.08, 0.1, -0.22], hindPaw: [0.08, 0.03, -0.21], hindToe: [0.08, 0, -0.17],
			tail: [[0, 0.42, -0.3], [0, 0.44, -0.42], [0, 0.42, -0.54], [0, 0.37, -0.66]]
		};

/** what one page holds of the object (uuid, or name): its bones, its helpers, how far a joint and its helper are turned */
const facts = (page, ref) =>
	page.evaluate((ref) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', ref) ?? g?.children.find((c) => c.name === ref);
		if (!o) return null;
		const bones = [], helpers = new Set();
		let skinned = 0;
		o.traverse((n) => {
			if (n.isBone) bones.push(n.name);
			if (!n.isSkinnedMesh) return;
			skinned++;
			for (const b of n.skeleton.bones) if (b.userData?.tpHalf) helpers.add(b);
		});
		const deg = (q) => (2 * Math.acos(Math.min(1, Math.abs(q.w))) * 180) / Math.PI;
		const elbow = o.getObjectByName('FLowerL'), half = [...helpers].find((b) => b.userData.tpHalf === 'FLowerL');
		return { bones: bones.length, skinned, helpers: helpers.size, listed: bones.filter((n) => /_half/.test(n)).length, elbow: elbow ? +deg(elbow.quaternion).toFixed(1) : null, half: half ? +deg(half.quaternion).toFixed(1) : null };
	}, ref);

/** bend joints by hand on one page and put them back: triangles pulled over 3x, the largest pull, the helper's turn */
const bend = (page, ref) =>
	page.evaluate((ref) => {
		const THREE = window.__tp.test.v1.THREE;
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', ref) ?? g.children.find((c) => c.name === ref);
		o.updateMatrixWorld(true);
		const skins = [];
		o.traverse((n) => n.isSkinnedMesh && skins.push(n));
		const at = (m) => {
			const n = m.geometry.attributes.position.count, out = new Float32Array(n * 3), v = new THREE.Vector3();
			for (let i = 0; i < n; i++) m.getVertexPosition(i, v).toArray(out, i * 3);
			return out;
		};
		const rest = skins.map(at);
		const size = new THREE.Box3().setFromArray(rest.reduce((a, b) => (a.length > b.length ? a : b))).getSize(new THREE.Vector3()).length();
		const out = {};
		const side = new THREE.Vector3(1, 0, 0); // the animal looks along z
		for (const [name, turns] of Object.entries({ elbow: { FLowerL: 80 }, wrist: { FFootL: -70 }, knee: { HLowerR: 70 }, walk: { FUpperL: 30, FLowerL: 50, HUpperR: -30, HLowerR: 45, Neck: 20 } })) {
			const kept = [];
			for (const [b, d] of Object.entries(turns)) {
				const bone = o.getObjectByName(b);
				kept.push([bone, bone.quaternion.clone()]);
				bone.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(side, (d * Math.PI) / 180));
			}
			o.updateMatrixWorld(true);
			let torn = 0, worst = 0, moved = 0;
			skins.forEach((m, k) => {
				const P = at(m), R = rest[k], I = m.geometry.index?.array ?? Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
				const d = (X, a, b) => Math.hypot(X[a * 3] - X[b * 3], X[a * 3 + 1] - X[b * 3 + 1], X[a * 3 + 2] - X[b * 3 + 2]);
				for (let i = 0; i < P.length; i++) moved = Math.max(moved, Math.abs(P[i] - R[i]));
				for (let t = 0; t < I.length; t += 3) {
					let pull = 0;
					for (const [a, b] of [[I[t], I[t + 1]], [I[t + 1], I[t + 2]], [I[t + 2], I[t]]]) if (d(P, a, b) > size * 0.004) pull = Math.max(pull, d(P, a, b) / Math.max(d(R, a, b), size * 1e-4));
					if (pull > 3) torn++;
					worst = Math.max(worst, pull);
				}
			});
			for (const [b, q] of kept) b.quaternion.copy(q);
			o.updateMatrixWorld(true);
			out[name] = { torn, worst: +worst.toFixed(2), moved: +(moved / size).toFixed(3) };
		}
		return out;
	}, ref);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const app = { id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] };
	const relay = await fakeRelay(page, undefined, { connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' }, connections: [app] });
	await installProvider(page, [{ ...app, lastUsed: Date.now() }]);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, 150000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};

	console.log('\n=== 1. the animal and its skeleton, with a second person here ===');
	let pet = '';
	if (MODEL) {
		const b64 = fs.readFileSync(MODEL).toString('base64');
		await page.evaluate(async (b64) => {
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			await window.__tp.test.v1.fileHandler.importFile(new File([bytes], 'Pet.glb'), 'Pet', undefined, [0, 0, 0]);
		}, b64);
		await page.waitForTimeout(1500);
		pet = await page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.at(-1)?.uuid ?? ''; });
	} else {
		const made = [];
		for (const p of foxParts()) made.push((await ex('create_mesh', { name: p.name, vertices: p.vertices, faces: p.faces, color: p.color }))?.created?.[0]?.uuid);
		pet = (await ex('set_pivot', { group: true, objects: made, at: [0, 0, 0], name: 'Pet' }))?.groupUuid ?? '';
	}
	h.check(!!pet && (await facts(page, pet))?.bones === 0, '1. (setup) the animal is here, no bones: ' + short(await facts(page, pet)));
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => facts(B.page, pet), (f) => !!f, '1. (setup) the second person has it', 60000);
	const t0 = Date.now();
	const rig = await ex('create_bones', { object: pet, space: MODEL ? 'local' : 'world', landmarks: MARKS });
	h.check(rig?.ok === true, '1. create_bones with landmarks, ' + (Date.now() - t0) + ' ms: ' + short(rig, 400));
	if (!rig?.ok) return h.finish(browser);
	const N = rig.bones.length;
	const own = await facts(page, pet), H = own?.helpers ?? 0;
	h.check(own?.bones === N && own.skinned > 0, `1. ${N} bones on the skin: ` + short(own));
	const same = (f) => f?.bones === N && f.helpers === H && H > 0;
	await h.eventually(() => facts(B.page, pet), same, '1. the second person gets the same bones and helpers', 60000);

	console.log('\n=== 2. helpers, and how the skin bends ===');
	h.check(H === 8 && own.listed === 0 && !rig.bones.some((b) => /_half/.test(b)), `2. ${H} helpers in the skeleton, none in a list of bones`);
	const bentA = await bend(page, pet);
	h.check(Object.values(bentA).every((p) => p.moved > 0.01), '2. every bend moves the skin: ' + short(bentA, 400));
	h.check(Object.values(bentA).every((p) => p.torn === 0), '2. no triangle is pulled over 3x: ' + short(bentA, 400));
	h.check(short(await bend(B.page, pet), 900) === short(bentA, 900), '2. it bends the same for the second person');

	console.log('\n=== 3. undo and redo ===');
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	const none = (f) => !!f && f.bones === 0 && f.helpers === 0 && f.skinned === 0;
	await h.eventually(() => facts(page, pet), none, '3. one undo takes bones and helpers', 15000);
	await h.eventually(() => facts(B.page, pet), none, '3. for the second person too', 30000);
	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => facts(page, pet), same, '3. redo brings them again', 15000);
	await h.eventually(() => facts(B.page, pet), same, '3. for the second person too (redo)', 60000);

	console.log('\n=== 4. a clip bends the elbow ===');
	const clip = await ex('animate_parts', { object: pet, clip: 'Bend', loop: true, tracks: [{ part: 'FLowerL', keys: [0, 0.5, 1].map((t) => ({ t, rot: [60, 0, 0] })) }] });
	h.check(clip?.ok === true && !(clip.missing ?? []).length, '4. animate_parts keys the elbow: ' + short(clip, 200));
	const halfway = (f) => !!f && f.elbow > 20 && Math.abs(f.half - f.elbow / 2) < 0.5;
	await h.eventually(() => facts(page, pet), halfway, '4. the helper turns half as far', 15000);
	await h.eventually(() => facts(B.page, pet), halfway, '4. on the second screen too', 30000);
	console.log('turns ' + short(await facts(page, pet)) + ' ' + short(await facts(B.page, pet)));

	console.log('\n=== 5. saved and reloaded ===');
	// as a scene FILE: the clip is a file of its own beside the model, the scene's data alone does not carry it
	const file = await page.evaluate(async () => {
		const S = window.__tp.test.v1.sessions, zip = await S.exportSessionZip(S.buildSessionPayload('bones-helpers', { thumbnail: false }), { assets: true, packs: false, flow: true });
		return Array.from(new Uint8Array(zip.buffer ?? zip));
	});
	const L = await h.setupPage(browser, 'L');
	await L.page.evaluate(async (arr) => {
		const S = window.__tp.test.v1.sessions;
		await S.applySession(await S.importSessionZip(new Uint8Array(arr).buffer));
	}, file);
	await h.eventually(() => facts(L.page, pet), same, '5. a fresh tab has the bones and the helpers', 60000);
	await h.eventually(() => facts(L.page, pet), halfway, '5. and the clip bends them there', 20000);
	await L.ctx.close();

	console.log('\n=== 6. a late joiner ===');
	const C = await h.setupPage(browser, 'C');
	await h.connect(C, A);
	await h.eventually(() => facts(C.page, pet), same, '6. the late joiner has the bones and the helpers', 60000);
	await h.eventually(() => facts(C.page, pet), halfway, '6. and sees the elbow bent', 20000);
	await C.ctx.close();

	console.log('\n=== 7. downloaded and opened again ===');
	const glb = await page.evaluate(async (u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const bytes = new Uint8Array(await s.fileHandler.gltfBytesFor([g.getObjectByProperty('uuid', u)], { binary: true }));
		const J = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true))));
		await s.fileHandler.importFile(new File([bytes], 'Again.glb'), 'Again', undefined, [2, 0, 0]);
		return { bytes: bytes.length, joints: new Set((J.skins ?? []).flatMap((k) => k.joints)).size, clips: (J.animations ?? []).map((a) => a.name) };
	}, pet);
	h.check(glb.joints >= N - 1 + H && glb.joints <= N + H, `7. the file holds the bones and the helpers (${N} + ${H}): ` + short(glb));
	const againId = await page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.at(-1)?.uuid ?? ''; });
	h.check(againId !== pet, '7. (setup) the file opened as a new object');
	await h.eventually(() => facts(page, againId), same, '7. opened again it has the bones and the helpers', 30000);
	const bentAgain = await bend(page, againId);
	h.check(Object.values(bentAgain).every((p) => p.torn === 0 && p.moved > 0.01), '7. and bends without a tear: ' + short(bentAgain, 400));

	await h.finish(browser);
});
