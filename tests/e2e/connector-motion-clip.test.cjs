// card motion clip — A CHARACTER MOTION BY JOINT NAME through the Claude connector (fake relay), two tabs.
//   1. animate_parts {action: "motion"} writes a wave on a Mixamo rig: the right arm up at every key (key 0 holds), the
//      forearm swinging between the keys; tab B plays the same clip (one clip file + one clipRefs message);
//   2. EDIT: a second motion call on the same clip changes the key at its time and adds a key at a new time, the
//      others stay (provenance key times);
//   3. one unknown joint in one key refuses the whole call: nothing is written (the clip file stays);
//   4. a pose call on the motion clip and a motion call on the pose clip are refused with the reason;
//   5. Claude's own undo takes back one call on both tabs.
// Counterfactual: before this card, action "motion" answers "action: parts ..., pose, joints, ..." and nothing moves.
// Run: APP_URL='https://localhost:7920/' node tests/e2e/connector-motion-clip.test.cjs   (MOTION_ONE_TAB=1: tab A only)
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');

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
	// MOTION_ONE_TAB=1: a host without the two-peer hosts mapping (the Mac) runs tab A only
	const B = process.env.MOTION_ONE_TAB === '1' ? null : await h.setupPage(browser, 'B');
	if (B) await h.connect(B, A);
	else h.sectionNotRun('the tab B rows', 'dev', 'MOTION_ONE_TAB=1 (no two-peer hosts mapping here)');
	const peers = [[A.page, 'A'], ...(B ? [[B.page, 'B']] : [])];

	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 'm' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 120000);
		const r = a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
		if (r && r.error !== undefined && typeof r.error !== 'string') return { ...(typeof r.error === 'object' ? r.error : {}), error: String(r.error?.message ?? r.error?.error ?? JSON.stringify(r.error)) };
		return r;
	};

	await importRig(A.page, 'Ana', 0);
	for (const [P, who] of peers) await h.eventually(() => facts(P, 'Ana'), (f) => f?.rig, `${who}: holds Ana's rig`, 60000);
	// nothing below asserts a frame: stop the drawing, the mixers keep ticking
	for (const [P] of peers) await P.evaluate(() => window.__tp.test.v1.overloadGuard?.pauseRendering('e2e: a data-only suite'));
	const hashOf = (P, name) => P.evaluate(({ name }) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.find((c) => c.name === 'Ana')?.userData.clipRefs?.find((x) => x.name === name)?.hash ?? null))()), { name });

	// ---- 1. a wave ---------------------------------------------------------------------------------------------------
	const WAVE = [
		{ t: 0, joints: { rightUpperArm: 'up' } },
		{ t: 0.6, joints: { rightLowerArm: [0, 0, 50] } },
		{ t: 1.2, joints: { rightLowerArm: [0, 0, -50] } },
		{ t: 1.8, joints: { rightLowerArm: [0, 0, 50] } }
	];
	const wave = await ex('animate_parts', { action: 'motion', object: 'Ana', clip: 'Wave', keys: WAVE });
	h.check(wave?.ok === true && wave.clip === 'Wave' && Math.abs(wave.seconds - 1.8) < 1e-3 && wave.keys?.length === 4 && wave.posed?.includes('rightLowerArm'), `a wave by joint name over time (${JSON.stringify(wave).slice(0, 300)})`);
	for (const [P, who] of peers) {
		await h.eventually(() => facts(P, 'Ana'), (f) => f?.clips.includes('Wave') && f.clip === 'Wave' && f.playing, `${who}: Ana plays Wave`, 60000);
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), up, `${who}: her right arm is up`, 30000);
		// the forearm swings: seen leaning both ways while it plays (the keys hold the upper arm)
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightForeArm', 'mixamorigRightHand'), (d) => !!d && d[0] > 0.3, `${who}: the forearm swings one way`, 20000, 50);
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightForeArm', 'mixamorigRightHand'), (d) => !!d && d[0] < -0.3, `${who}: and the other`, 20000, 50);
		h.check(along(await boneDir(P, 'Ana', 'mixamorigLeftArm', 'mixamorigLeftForeArm'), [1, 0, 0]), `${who}: her left arm stays at rest`);
	}

	// ---- 2. edit the keys ----------------------------------------------------------------------------------------------
	const before = await hashOf(A.page, 'Wave');
	const edit = await ex('animate_parts', { action: 'motion', object: 'Ana', clip: 'Wave', keys: [{ t: 1.2, joints: { head: [0, 30, 0] } }, { t: 2.4, joints: { rightUpperArm: 'down' } }], loop: false });
	h.check(edit?.ok === true && JSON.stringify(edit.allKeys) === JSON.stringify([0, 0.6, 1.2, 1.8, 2.4]) && Math.abs(edit.seconds - 2.4) < 1e-3, `a second call edits the keys by time (${JSON.stringify(edit).slice(0, 300)})`);
	for (const [P, who] of peers) {
		await h.eventually(() => hashOf(P, 'Wave'), (x) => !!x && x !== before, `${who}: the new clip file`, 30000);
		await h.eventually(() => boneDir(P, 'Ana', 'mixamorigRightArm', 'mixamorigRightForeArm'), (d) => !!d && d[1] < -0.9, `${who}: played once, it holds the new last key: the arm down`, 20000, 50);
	}

	// ---- 3. one bad key refuses the whole call --------------------------------------------------------------------------
	const kept = await hashOf(A.page, 'Wave');
	const bad = await ex('animate_parts', { action: 'motion', object: 'Ana', clip: 'Wave', keys: [{ t: 0, joints: { head: [10, 0, 0] } }, { t: 1, joints: { tail: 'up' } }] });
	h.check(/nothing was written/.test(bad?.error ?? '') && /keys\[1\]/.test(bad.error) && /tail/.test(bad.error), `one unknown joint in one key refuses the whole call (${bad?.error?.slice(0, 160)})`);
	h.check((await hashOf(A.page, 'Wave')) === kept, 'and the clip file did not change');

	// ---- 4. pose and motion keep to their own clips ---------------------------------------------------------------------
	const poseOnMotion = await ex('animate_parts', { action: 'pose', object: 'Ana', clip: 'Wave', joints: { head: 'left' } });
	h.check(/motion clip, not a pose/.test(poseOnMotion?.error ?? ''), `a pose on the motion clip is refused (${poseOnMotion?.error?.slice(0, 160)})`);
	const pose = await ex('animate_parts', { action: 'pose', object: 'Ana', joints: { leftUpperArm: 'down' } });
	h.check(pose?.ok === true && pose.clip === 'Pose', 'a pose of its own name');
	const motionOnPose = await ex('animate_parts', { action: 'motion', object: 'Ana', clip: 'Pose', keys: WAVE });
	h.check(/not a motion made by this action/.test(motionOnPose?.error ?? ''), `a motion on the pose clip is refused (${motionOnPose?.error?.slice(0, 160)})`);

	// ---- 5. Claude's undo takes back one call ---------------------------------------------------------------------------
	const undo = await ex('history', { action: 'undo' });
	h.check(!undo?.error, `Claude's undo takes back the pose call (${JSON.stringify(undo).slice(0, 160)})`);
	for (const [P, who] of peers) await h.eventually(() => facts(P, 'Ana'), (f) => !!f && !f.refs.includes('Pose') && f.refs.includes('Wave'), `${who}: the Pose ref is gone, Wave stays`, 30000);

	await h.finish(browser);
});
