// 108 C1 (lane 108-characters) — CHARACTERS BY TOOL through the Claude connector (fake relay), two tabs and (OLD_APP_URL)
// a peer on an older release. Drawing is paused on every page once the rigs are in (nothing here asserts a frame: bone
// poses are read from the scene graph, which the mixers still pose every tick).
//   1. animate_parts {action: "joints"} reads a Mixamo rig: its humanoid joints and that it rests in a T-pose;
//   2. POSE BY JOINT NAME: a wave (rightUpperArm "up", rightLowerArm "up in") puts the arm up on A, on B and on the
//      older peer (a pose travels as a clip file + one clipRefs message, which that release binds itself); a second
//      pose call changes only the joint it names; Claude's own undo takes back exactly one call, on both tabs;
//   3. a PLAIN MOVE on a bone (update_objects on the forearm's uuid) answers what it is and which action poses it, and
//      nothing moves;
//   4. APPLY a clip from another character (the Knight's Kick on Ana): retargeted by every peer;
//   5. LOCOMOTION: the preset lands as ONE undo step (its states graph replicated);
//   6. a CHARACTER PREFAB keeps the rig and its clips: placed, the copy is an animated import holding the Pose clip,
//      posed on A, B and the older peer (which receives the ordinary objectfile: the character, never an error);
//   7. a rig over the size a scene saves a model with is refused with the reason and nothing is written;
//   8. AFTER A RELOAD the posed character comes back posed (autosave restore).
// Counterfactual: on 9c09dd83 animate_parts has no action (pose is "tracks is empty"), a bone move is a silent no-op, and
// a placed character prefab is a still object with no mixer. Row 8 failed before setRuntimeClips kept the transport on a
// clip asset still binding (a restore rebuilt the applied Kick first and the character came back kicking).
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');

const OLD_URL = process.env.OLD_APP_URL;

/** the world direction from bone a to bone b of the top-level model `model` on a page (null = not there yet) */
const boneDir = (page, model, a, b) =>
	page.evaluate(
		({ model, a, b }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const THREE = window.__tp.test.v1.THREE;
					const root = g?.children.find((c) => c.name === model || c.uuid === model);
					const A = root?.getObjectByName(a);
					const B = root?.getObjectByName(b);
					if (!A || !B) return r(null);
					root.updateMatrixWorld(true);
					const d = new THREE.Vector3().setFromMatrixPosition(B.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(A.matrixWorld)).normalize();
					r(d.toArray());
				})()
			),
		{ model, a, b }
	);
/** facts about a top-level model on a page */
const facts = (page, model) =>
	page.evaluate(
		(model) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const s = window.__tp.test.v1;
					const root = g?.children.find((c) => c.name === model || c.uuid === model);
					if (!root) return r(null);
					let skinned = 0;
					root.traverse((o) => (skinned += o.isSkinnedMesh ? 1 : 0));
					const st = (() => {
						let v;
						s.animatedImports.animatedObjects.subscribe((m) => (v = m[root.uuid]))();
						return v;
					})();
					r({
						uuid: root.uuid,
						rig: s.animatedImports.hasAnimatedImport(root.uuid),
						refs: (root.userData.clipRefs ?? []).map((x) => x.name),
						graph: !!root.userData.animGraph,
						clips: st?.clips ?? [],
						clip: st?.clip ?? null,
						playing: !!st?.playing,
						skinned
					});
				})()
			),
		model
	);
const up = (d) => !!d && d[1] > 0.99;
const down = (d) => !!d && d[1] < -0.99;
const along = (d, v) => !!d && d[0] * v[0] + d[1] * v[1] + d[2] * v[2] > 0.99;

/** import the Mixamo test rig on a page as `name` at x */
async function importRig(page, name, x, opts = {}) {
	const glb = await mixamoGlb(page, opts);
	await page.evaluate(
		async ({ bytes, name, x }) => {
			await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], name + '.glb'), name, undefined, [x, 0, 0]);
		},
		{ bytes: glb, name, x }
	);
	return glb;
}

h.run(async () => {
	// on the Mac host, E2E_CHROMIUM_EXTRA_ARGS (its lane env) carries the mDNS switch two headless pages need there
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A connected', 30000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const O = OLD_URL ? await h.setupPage(browser, 'O', { url: OLD_URL }) : null;
	if (O) await h.connect(O, A);
	else h.sectionNotRun('the older-release peer rows', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	const peers = [[A.page, 'A'], [B.page, 'B'], ...(O ? [[O.page, 'O (older release)']] : [])];

	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 'k' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 120000);
		const r = a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
		// a refused call may come back as {error: {message, …}} or with its fields beside a text error
		if (r && r.error !== undefined && typeof r.error !== 'string') return { ...(typeof r.error === 'object' ? r.error : {}), error: String(r.error?.message ?? r.error?.error ?? JSON.stringify(r.error)) };
		return r;
	};

	await importRig(A.page, 'Ana', 0);
	await importRig(A.page, 'Knight', 2, { clip: true });
	for (const [P, who] of peers) {
		await h.eventually(() => facts(P, 'Ana'), (f) => f?.rig, `${who}: holds Ana's rig`, 60000);
		await h.eventually(() => facts(P, 'Knight'), (f) => f?.rig && f.clips.includes('Kick'), `${who}: holds the Knight and its Kick clip`, 60000);
	}
	// nothing below asserts a frame: stop the drawing (the overload guard's own pause), the mixers keep ticking
	for (const [P] of peers) await P.evaluate(() => window.__tp.test.v1.overloadGuard?.pauseRendering('e2e: a data-only suite'));

	// ---- 1. joints ----------------------------------------------------------------------------------------------
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('animate_parts'), 'the connector offers animate_parts');
	const joints = await ex('animate_parts', { action: 'joints', object: 'Ana' }, 'read');
	h.check(joints?.joints?.some((j) => /^rightUpperArm/.test(j)) && /T-pose/.test(joints?.restPose ?? ''), `joints is a read-scope call naming the humanoid joints and a T-pose rest (${JSON.stringify(joints).slice(0, 200)})`);

	// ---- 2. pose by joint name -------------------------------------------------------------------------------------
	const wave = await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { rightUpperArm: 'up', rightLowerArm: 'up in' } });
	h.check(wave?.ok === true && wave.clip === 'Pose' && wave.joints?.find((j) => j.joint === 'rightUpperArm')?.points === 'up', `a wave by joint name (${JSON.stringify(wave).slice(0, 260)})`);
	for (const [P, who] of peers) {
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: Ana's right arm points up`, 60000);
		const f = await boneDir(P, 'Ana', 'mixamorigRightForeArm', 'mixamorigRightHand');
		h.check(!!f && f[1] > 0.6 && f[0] > 0.6, `${who}: her forearm bends up and in (${f?.map((v) => v.toFixed(2))})`);
		h.check(along(await boneDir(P, 'Ana', 'mixamorigLeftArm', 'mixamorigLeftForeArm'), [1, 0, 0]), `${who}: her left arm stays at rest`);
	}
	const step = await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { leftUpperArm: 'down' } });
	h.check(step?.ok === true, 'a second pose call on the same clip');
	for (const [P, who] of peers) {
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigLeftArm', 'mixamorigLeftForeArm'), down, `${who}: the left arm comes down`, 60000);
		h.check(up(await boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm')), `${who}: the wave the first call made is kept`);
	}
	const undo = await ex('history', { action: 'undo' });
	h.check(!undo?.error, `Claude's undo takes one call back (${JSON.stringify(undo).slice(0, 160)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) {
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigLeftArm', 'mixamorigLeftForeArm'), (d) => along(d, [1, 0, 0]), `${who}: the undo puts the left arm back level`, 30000);
		h.check(up(await boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm')), `${who}: and leaves the first call's wave`);
	}
	const bad = await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { rightUpperArm: 'down', tail: 'up' } });
	h.check(/nothing was posed/.test(bad?.error ?? '') && /tail/.test(bad.error), `one unknown joint refuses the whole call (${bad?.error?.slice(0, 120)})`);
	h.check(up(await boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm')), 'and the arm did not move');

	// ---- 3. a plain move on a bone -----------------------------------------------------------------------------------
	const fore = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.find((c) => c.name === 'Ana').getObjectByName('mixamorigRightForeArm').uuid))()));
	const before = await boneDir(A.page, 'Ana', 'mixamorigRightForeArm', 'mixamorigRightHand');
	const move = await ex('update_objects', { updates: [{ uuid: fore, rotation: [0, 0, 1.5] }] });
	// 2.3.2 (#1192): an update that changed nothing answers as an error ({type: 'error', error: {message}}); the
	// refusal's words still name the joint in the pose call it gives
	const env = move?.updated ? null : (typeof move?.error === 'string' ? move.error : move?.error?.message ?? (move?.code && move?.message) ?? null);
	const row = env !== null ? { refused: true, error: env, joint: /joints: \{(\w+):/.exec(env)?.[1] ?? null } : (move?.updated?.[0] ?? move?.results?.[0] ?? move?.[0] ?? move);
	h.check(row?.refused === true && row.joint === 'rightLowerArm' && /is a bone of the rigged character "Ana"/.test(row.error ?? '') && /animate_parts \{action: "pose"/.test(row.error ?? ''), `a plain move on a bone answers what it is and which action poses it (${JSON.stringify(row).slice(0, 300)})`);
	const after = await boneDir(A.page, 'Ana', 'mixamorigRightForeArm', 'mixamorigRightHand');
	h.check(along(after, before), 'and the bone did not move');

	// ---- 4. a clip from another character ---------------------------------------------------------------------------
	const kick = await ex('animate_parts', { action: 'apply', object: 'Ana', from: 'Knight', clip: 'kick' });
	h.check(kick?.ok === true && kick.clip && kick.from === 'Knight', `the Knight's Kick on Ana (${JSON.stringify(kick).slice(0, 200)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Ana'), (f) => f?.clips.includes(kick.clip) && f.clip === kick.clip, `${who}: Ana has and plays ${kick.clip}`, 60000);
	const self = await ex('animate_parts', { action: 'apply', object: 'Knight', from: 'Knight', clip: 'Kick' });
	h.check(/same character/.test(self?.error ?? ''), 'a clip from the character itself is refused with the reason');
	await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { rightUpperArm: 'up' } }); // back to the pose for 6 and 7

	// ---- 5. locomotion ------------------------------------------------------------------------------------------
	const loco = await ex('animate_parts', { action: 'locomotion', object: 'Knight' });
	h.check(loco?.ok === true && loco.states?.includes('Move'), `the Locomotion preset (${JSON.stringify(loco).slice(0, 240)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Knight'), (f) => f?.graph, `${who}: the Knight has the states graph`, 30000);
	await ex('history', { action: 'undo' });
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, 'Knight'), (f) => f && !f.graph, `${who}: one undo takes the whole preset back`, 30000);

	// ---- 6. a character prefab ----------------------------------------------------------------------------------
	const anaUuid = (await facts(A.page, 'Ana')).uuid;
	const saved = await ex('prefab', { mode: 'save', objects: [anaUuid], name: 'Ana prefab' });
	h.check(!!saved?.saved?.id && /kept/.test(saved.saved.rig ?? ''), `a prefab of one rigged character keeps its rig (${JSON.stringify(saved).slice(0, 220)})`);
	const placed = await ex('prefab', { mode: 'place', prefab: saved?.saved?.id, position: [-2, 0, 0] });
	const copy = placed?.created?.[0]?.uuid;
	h.check(!!copy, `placed (${JSON.stringify(placed).slice(0, 200)})`);
	for (const [P, who] of peers) {
		await h.eventually(() => facts(P, copy), (f) => f?.rig && f.skinned > 0, `${who}: the copy is the rigged character, not a still object`, 60000);
		await h.eventually(() => boneDir(P, copy, 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: the copy holds the pose`, 60000);
	}
	const cf = await facts(A.page, copy);
	h.check(cf.refs.includes('Pose') && cf.clips.includes(kick.clip), `the copy keeps its clips (${cf.refs.join(', ')} | ${cf.clips.join(', ')})`);
	await ex('history', { action: 'undo' });
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) await h.eventually(() => facts(P, copy), (f) => !f, `${who}: one undo takes the placed copy away`, 30000);
	if (O) {
		const errs = h.pageErrors(O).filter((e) => !/WebGL|GPU|ResizeObserver/i.test(e));
		h.check(!errs.length, `the older peer threw nothing (${errs.slice(0, 3).join(' | ')})`);
	}

	await h.closePeer(B);
	if (O) await h.closePeer(O);
	// ---- 7. a rig over the save size (A alone from here) --------------------------------------------------------------------------
	const big = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const ana = (await new Promise((r) => s.objectsGroup.subscribe((g) => r(g.children.find((c) => c.name === 'Ana')))()));
		const bytes = s.animatedImports.animatedImportPayload(ana.uuid);
		// the same rig with its file padded past the save cap: a GLB may carry bytes no accessor reads
		const pad = s.animatedImports.MAX_SAVED_BYTES + 1024 * 1024;
		const src = new Uint8Array(bytes);
		const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
		const jsonLen = view.getUint32(12, true);
		const json = JSON.parse(new TextDecoder().decode(src.subarray(20, 20 + jsonLen)));
		const binStart = 20 + jsonLen;
		const binLen = view.getUint32(binStart, true);
		const bin = src.subarray(binStart + 8, binStart + 8 + binLen);
		json.buffers[0].byteLength = binLen + pad;
		let jtext = new TextEncoder().encode(JSON.stringify(json));
		const jpad = (4 - (jtext.length % 4)) % 4;
		const jbuf = new Uint8Array(jtext.length + jpad).fill(0x20);
		jbuf.set(jtext);
		const total = 12 + 8 + jbuf.length + 8 + binLen + pad;
		const out = new Uint8Array(total);
		const dv = new DataView(out.buffer);
		dv.setUint32(0, 0x46546c67, true);
		dv.setUint32(4, 2, true);
		dv.setUint32(8, total, true);
		dv.setUint32(12, jbuf.length, true);
		dv.setUint32(16, 0x4e4f534a, true);
		out.set(jbuf, 20);
		dv.setUint32(20 + jbuf.length, binLen + pad, true);
		dv.setUint32(24 + jbuf.length, 0x004e4942, true);
		out.set(bin, 28 + jbuf.length);
		await s.fileHandler.importFile(new File([out], 'Giant.glb'), 'Giant', undefined, [4, 0, 0]);
		return out.length;
	});
	await h.eventually(() => facts(A.page, 'Giant'), (f) => f?.rig, `the padded rig (${(big / 1048576).toFixed(1)} MB) is placed`, 60000);
	const anims = () => A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.explorer.explorerItems.subscribe((l) => r(l.filter((i) => i.kind === 'anim').length))()));
	const n0 = await anims();
	const posed = await ex('animate_parts', { action: 'pose', object: 'Giant', joints: { head: 'left' } });
	h.check(!posed.error, `a rig over the save size can be posed: a scene saves it too (${posed?.error?.slice(0, 160) ?? 'ok'})`);
	h.check((await facts(A.page, 'Giant')).refs.includes('Pose') && (await anims()) === n0 + 1, 'with its clip ref and clip file');

	// ---- 8. after a reload (the connector pairing does not survive it: nothing below calls a tool) -------------------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	await h.eventually(() => A.page.evaluate(() => window.__tp.test.v1.autosave.isDirty()), (d) => d === false, 'the autosave is written', 30000);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, 'Ana'), (f) => f?.rig && f.refs.includes('Pose'), 'after a reload Ana is back with her Pose clip', 60000);
	await h.eventually(() => boneDir(A.page, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, 'and still waves', 60000);
	await h.eventually(() => facts(A.page, 'Giant'), (f) => f?.rig && f.refs.includes('Pose'), 'and so is the rig over the save size, with its pose', 60000);

	await h.finish(browser);
});
