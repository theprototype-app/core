// Roadmap 107 part 2, I1 (107b-scene) — SCENE / CAMERAS / JOINTS BY PATH through a real connector tab (fake relay),
// with a second tab in the session. For each area (one table row each): read, write, undo, and the second tab sees it.
//   1. scene world (Configure Scene ▸ Physics): describe "scene"; an all-wrong set asks nobody and says the range;
//      a good set asks the person first (Allow / Deny, set_sky's question) and applies only on the re-call after
//      Allow; B gets the same scenephysics message; history puts it back on both; Deny changes nothing.
//   2. scene play (Configure Scene ▸ Play): reach, flying (the Inspector's locomotion), the banner, moments refused
//      (read-only), one undo step for the whole set.
//   3. camera objects: create_objects kind camera (the Add menu's command, B builds it), describe lists camera.*,
//      fov / aspect / orthoSize written through setCameraFor (B sees it), near >= far refused, undo.
//   4. joints: create a hinge, list_scene's id, describe "joint:<id>", limits + motor + axis by path (B sees the def),
//      the object's joints area points at it, undo; a spring's stiffness; delete_objects "joint:<id>" removes it on
//      both and undo brings it back.
//   5. (OLD_APP_URL set) a peer on an older release (1.84) joins: the camera and joint edits and the scene's gravity
//      reach it, because every write is the message the Inspector sends.
// Run: APP_URL='https://localhost:7295/' npm run e2e -- connector-props-scene
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const OLD_URL = process.env.OLD_APP_URL;

/** scene physics on a page */
const phys = (peer) => peer.page.evaluate(() => window.__tp.test.v1.scenePhysics.scenePhysicsDebug());
/** the joints on a page */
const joints = (peer) => peer.page.evaluate(() => { let j; window.__tp.test.v1.joints.sceneJoints.subscribe((v) => (j = v))(); return JSON.parse(JSON.stringify(j)); });
/** an object's userData.camera on a page */
const camOf = (peer, id) =>
	peer.page.evaluate((id) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', id);
		return o ? JSON.parse(JSON.stringify(o.userData.camera ?? null)) : undefined;
	}, id);

/** the person's own prompt in their tab, a real click @param {any} page @param {RegExp} text @param {'Allow'|'Deny'} word */
async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 30000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, timeout);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const short = (x) => JSON.stringify(x).slice(0, 700);
	// 2.3.2 (#1192): an update that changed nothing answers as an error ({type: 'error', error: {message}}); read its words
	const errWords = (r) => (typeof r?.error === 'string' ? r.error : r?.error?.message ?? (r?.code && r?.message) ?? null);
	const row = (res) => res?.updated?.[0] ?? (!res?.confirmId && errWords(res) !== null ? { error: errWords(res), refused: true } : res);
	const field = (desc, path) => desc?.areas?.flatMap((a) => a.fields).find((f) => f.path === path);
	const undo = () => call('history', { action: 'undo' });

	// ---- 1: the scene's physics world ----------------------------------------------------------------------------
	console.log('\n=== 1. scene world ===');
	const scene = await call('list_scene', { describe: 'scene' });
	const areas = scene?.areas?.map((a) => a.area) ?? [];
	h.check(areas.includes('world') && areas.includes('play'), '1. describe "scene" lists world and play: ' + short(areas));
	const g0 = field(scene, 'world.gravity');
	h.check(g0?.value === -9.81 && g0.min === -20 && g0.max === 5 && g0.unit === 'm/s²', '1. world.gravity with its value and the Inspector range: ' + short(g0));
	h.check(field(scene, 'world.bounds.action')?.options?.join() === 'respawn,freeze,delete', '1. an enum lists its choices: ' + short(field(scene, 'world.bounds.action')));

	const toasts0 = await A.page.locator('.tp-toast').count();
	const wrong = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'world.gravity': -30, 'world.nope': 1 } }] }));
	h.check(wrong?.ok === false && wrong.errors?.some((e) => /world\.gravity: -20 to 5/.test(e)) && wrong.errors?.some((e) => /world\.nope/.test(e)) && !wrong.needsConfirm, '1. an all-wrong set is refused with the range and asks nobody: ' + short(wrong));
	h.check((await A.page.locator('.tp-toast').count()) === toasts0, '1. ... no prompt was shown');

	const asked = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'world.gravity': -3, 'world.ground.height': 0.5, 'world.knock.enabled': true } }] }));
	h.check(asked?.needsConfirm === true && typeof asked.confirmId === 'string' && /"uuid": "scene", "confirmId"/.test(asked.note ?? ''), '1. a good set asks first, with the re-call in its note: ' + short(asked));
	h.check((await phys(A)).gravity === -9.81, '1. nothing has changed while the person is asked');
	await answer(A.page, /scene settings: world\.gravity -3/, 'Allow');
	const applied = row(await call('update_objects', { updates: [{ uuid: 'scene', confirmId: asked.confirmId, wait: 30 }] }));
	h.check(applied?.ok === true && applied.status === 'allowed' && applied.set?.['world.gravity'] === -3 && applied.set?.['world.ground.height'] === 0.5, '1. Allow, re-call: applied, the answer says what it holds now: ' + short(applied));
	let a1 = await phys(A);
	h.check(a1.gravity === -3 && a1.ground.height === 0.5 && a1.knock.enabled === true, '1. A holds it');
	await h.eventually(() => phys(B), (s) => s.gravity === -3 && s.ground.height === 0.5 && s.knock.enabled === true, '1. B gets it (the Inspector\'s scenephysics message)', 10000);
	const u1 = await undo();
	h.check(!u1?.error, '1. history: ' + short(u1));
	a1 = await phys(A);
	h.check(a1.gravity === -9.81 && a1.ground.height === 0 && a1.knock.enabled === false, '1. undo puts every touched key back in ONE step: ' + short({ g: a1.gravity, h: a1.ground.height, k: a1.knock.enabled }));
	await h.eventually(() => phys(B), (s) => s.gravity === -9.81 && s.ground.height === 0, '1. ... on B too', 10000);

	const asked2 = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'world.timeScale': 0.5 } }] }));
	await answer(A.page, /world\.timeScale 0\.5/, 'Deny');
	const denied = row(await call('update_objects', { updates: [{ uuid: 'scene', confirmId: asked2.confirmId, wait: 10 }] }));
	h.check((denied?.denied === true || denied?.refused === true) && /nothing changed/.test(denied.error ?? ''), '1. Deny: nothing changes, and the answer says so: ' + short(denied));
	h.check((await phys(A)).timeScale === 1, '1. ... time scale still 1');

	// a material preset writes both numbers (Allow on the way)
	const askedM = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { world: { material: { preset: 'ice' } } } }] }));
	await answer(A.page, /world\.material\.preset/, 'Allow');
	const mat = row(await call('update_objects', { updates: [{ uuid: 'scene', confirmId: askedM.confirmId, wait: 30 }] }));
	h.check(mat?.set?.['world.material.preset'] === 'ice', '1. nested set {world: {material: {preset}}} = the dotted path: ' + short(mat));
	h.check((await phys(A)).material.friction === 0.02, '1. ... ice friction 0.02 for objects that set none');

	// ---- 2: the Play block -------------------------------------------------------------------------------------
	console.log('\n=== 2. scene play ===');
	const askedP = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'play.reach': 2, 'play.flying': 'allowed', 'play.banner.text': 'Find the three keys', 'play.moments': true } }] }));
	h.check(askedP?.needsConfirm === true, '2. a Play set asks first too: ' + short(askedP));
	await answer(A.page, /play\.reach 2/, 'Allow');
	const play = row(await call('update_objects', { updates: [{ uuid: 'scene', confirmId: askedP.confirmId, wait: 30 }] }));
	h.check(play?.errors?.some((e) => /play\.moments: read-only/.test(e)), '2. moments (about the published game) is read-only: ' + short(play?.errors));
	h.check(play?.set?.['play.reach'] === 2 && play.set['play.flying'] === 'allowed' && play.set['play.banner.text'] === 'Find the three keys', '2. the rest applied: ' + short(play?.set));
	const p2 = (await phys(A)).play;
	h.check(p2.reach === 2 && p2.locomotion?.fly === true && p2.banner?.mode === 'custom' && p2.moments !== true, '2. stored the Inspector way (locomotion.fly, banner custom): ' + short(p2));
	await h.eventually(() => phys(B), (s) => s.play.reach === 2 && s.play.locomotion?.fly === true, '2. B gets it', 10000);
	await undo();
	const p3 = (await phys(A)).play;
	h.check(!('reach' in p3) && !p3.locomotion?.fly && !p3.banner, '2. one undo step takes the whole Play set back: ' + short(p3));
	const sceneNow = await call('list_scene', { describe: 'scene', paths: ['play'] });
	h.check(sceneNow?.areas?.length === 1 && field(sceneNow, 'play.flying')?.value === 'off' && field(sceneNow, 'play.spawn')?.readOnly === true, '2. paths narrows the describe; spawn is read-only: ' + short(sceneNow));

	// ---- 3: camera objects ---------------------------------------------------------------------------------------
	console.log('\n=== 3. cameras ===');
	const made = await call('create_objects', { objects: [{ kind: 'camera', name: 'Hero cam', position: [0, 2, 6] }] });
	const cam = made?.created?.[0]?.uuid;
	h.check(!!cam, '3. create_objects kind camera: ' + short(made));
	h.check((await camOf(A, cam))?.fov === 50, '3. it is a camera marker with the default lens');
	await h.eventually(() => camOf(B, cam), (c) => c?.fov === 50, '3. B built the same marker (the Add menu\'s command)', 10000);
	const dCam = await call('list_scene', { describe: cam });
	const fov = field(dCam, 'camera.fov');
	h.check(fov?.value === 50 && fov.min === 10 && fov.max === 140 && fov.unit === 'deg', '3. describe lists camera.fov with the Inspector range: ' + short(fov));
	h.check(field(dCam, 'camera.fromView')?.writeOnly === true && !('value' in field(dCam, 'camera.fromView')), '3. fromView is an action (write-only)');
	const set3 = row(await call('update_objects', { updates: [{ uuid: cam, set: { 'camera.fov': 35, 'camera.aspect': '2.39:1', 'camera.near': 3, 'camera.far': 2 } }] }));
	h.check(set3?.set?.['camera.fov'] === 35 && set3.set['camera.aspect'] === '2.39:1', '3. fov and framing written: ' + short(set3));
	h.check(set3?.errors?.some((e) => /near \(3\) must be less than far \(2\)/.test(e)), '3. near >= far refused: ' + short(set3?.errors));
	const c3 = await camOf(A, cam);
	h.check(c3.fov === 35 && c3.aspect === '2.39:1' && c3.near === 0.1 && c3.far === 1000, '3. A holds fov 35, 2.39:1, near/far untouched: ' + short(c3));
	await h.eventually(() => camOf(B, cam), (c) => c?.fov === 35 && c.aspect === '2.39:1', '3. B gets it (objectparams camera)', 10000);
	const out3 = row(await call('update_objects', { updates: [{ uuid: cam, set: { 'camera.fov': 200 } }] }));
	h.check(out3?.errors?.some((e) => /camera\.fov: 10 to 140 deg/.test(e)), '3. fov 200 refused with the range: ' + short(out3));
	await undo(); // the fov 200 call changed nothing, so this undoes the fov 35 + framing call
	h.check((await camOf(A, cam)).fov === 50, '3. undo: fov back to 50');
	await h.eventually(() => camOf(B, cam), (c) => c?.fov === 50 && c.aspect === '16:9', '3. ... on B too', 10000);
	const ortho = await call('create_objects', { objects: [{ kind: 'camera', orthographic: true, position: [0, 10, 0] }] });
	const oc = ortho?.created?.[0]?.uuid;
	h.check((await camOf(A, oc))?.kind === 'orthographic', '3. orthographic: true makes a flat camera');
	const box = (await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Not a camera', position: [3, 0.5, 0] }] }))?.created?.[0]?.uuid;
	const notCam = row(await call('update_objects', { updates: [{ uuid: box, set: { 'camera.fov': 40 } }] }));
	h.check(notCam?.errors?.some((e) => /not a camera/.test(e)), '3. camera.* on a box says it is not a camera: ' + short(notCam?.errors));

	// ---- 4: joints after creation ------------------------------------------------------------------------------------
	console.log('\n=== 4. joints ===');
	const parts = await call('create_objects', { objects: [
		{ kind: 'primitive', primitive: 'Box', name: 'Frame', position: [0, 1, -3], params: [0.2, 2, 0.2] },
		{ kind: 'primitive', primitive: 'Box', name: 'Door', position: [0.5, 1, -3], params: [1, 2, 0.1] }
	] });
	const [frame, door] = (parts?.created ?? []).map((c) => c.uuid);
	const cj = await call('create_joints', { joints: [{ kind: 'revolute', a: frame, b: door, anchor: [0, 1, -3] }] });
	h.check(!cj?.error, '4. a hinge: ' + short(cj));
	const listed = await call('list_scene', {});
	const jid = (listed?.joints ?? []).find((j) => j.a === frame && j.b === door)?.id;
	h.check(!!jid, '4. list_scene gives its id: ' + short(listed?.joints));
	const dJ = await call('list_scene', { describe: 'joint:' + jid });
	h.check(field(dJ, 'joint.kind')?.value === 'revolute' && field(dJ, 'joint.limits.on')?.value === false && field(dJ, 'joint.motor.vel') && /Door/.test(field(dJ, 'joint.b')?.label ?? ''), '4. describe "joint:<id>": a hinge\'s fields: ' + short(dJ));
	const dDoor = await call('list_scene', { describe: door, paths: ['joints'] });
	h.check(field(dDoor, 'joints.' + jid)?.value === 'joint:' + jid, '4. the door\'s joints area points at the joint: ' + short(dDoor));
	const setJ = row(await call('update_objects', { updates: [{ uuid: 'joint:' + jid, set: { 'joint.limits.on': true, 'joint.limits.max': 1.5, 'joint.motor.vel': 2, 'joint.axis': 'z' } }] }));
	h.check(setJ?.ok === true && setJ.set?.['joint.limits.max'] === 1.5 && setJ.set['joint.motor.vel'] === 2 && setJ.set['joint.axis'] === 'z', '4. limits, motor and axis by path, no question (it is two objects, not the scene): ' + short(setJ));
	const j4 = (await joints(A)).find((j) => j.id === jid);
	h.check(Math.abs(j4.limits[0] + Math.PI / 4) < 1e-9 && j4.limits[1] === 1.5 && j4.motor?.vel === 2 && j4.axisA.join() === '0,0,1', '4. A holds the def the Inspector would write: ' + short(j4));
	await h.eventually(async () => (await joints(B)).find((j) => j.id === jid), (j) => j?.limits?.[1] === 1.5 && j.motor?.vel === 2, '4. B gets it (jointcreate, same id)', 10000);
	await undo();
	const j5 = (await joints(A)).find((j) => j.id === jid);
	h.check(!j5.limits && !j5.motor && j5.axisA.join() === '0,1,0', '4. undo: one step back to the plain hinge: ' + short(j5));
	await h.eventually(async () => (await joints(B)).find((j) => j.id === jid), (j) => j && !j.limits && !j.motor, '4. ... on B too', 10000);
	const badJ = row(await call('update_objects', { updates: [{ uuid: 'joint:' + jid, set: { 'joint.stiffness': 10, 'joint.limits.min': 9 } }] }));
	h.check(badJ?.errors?.some((e) => /joint\.stiffness: no such field/.test(e)) && badJ.errors.some((e) => /joint\.limits\.min: -6\.28/.test(e)), '4. a hinge has no stiffness; a limit out of range says the range: ' + short(badJ?.errors));
	const nope = row(await call('update_objects', { updates: [{ uuid: 'joint:nothere', set: { 'joint.contacts': false } }] }));
	h.check(nope?.ok === false && /no joint "nothere"/.test(nope.errors?.[0] ?? ''), '4. an unknown joint id: ' + short(nope));

	// a spring's own fields
	const ball = (await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Bob', position: [4, 1, 0] }] }))?.created?.[0]?.uuid;
	await call('create_joints', { joints: [{ kind: 'spring', a: box, b: ball }] });
	const sid = (await joints(A)).find((j) => j.kind === 'spring')?.id;
	const setS = row(await call('update_objects', { updates: [{ uuid: 'joint:' + sid, set: { 'joint.stiffness': 400, 'joint.contacts': false } }] }));
	h.check(setS?.set?.['joint.stiffness'] === 400 && setS.set['joint.contacts'] === false, '4. a spring\'s stiffness and contacts: ' + short(setS));
	await h.eventually(async () => (await joints(B)).find((j) => j.id === sid), (j) => j?.stiffness === 400 && j.contacts === false, '4. B gets the spring edit', 10000);

	// removing a joint
	const del = await call('delete_objects', { uuids: ['joint:' + jid] });
	h.check(del?.jointsDeleted?.[0] === 'joint:' + jid && del.deleted === 0, '4. delete_objects "joint:<id>" removes only the joint: ' + short(del));
	h.check(!(await joints(A)).some((j) => j.id === jid), '4. gone on A');
	await h.eventually(async () => (await joints(B)).some((j) => j.id === jid), (v) => v === false, '4. gone on B', 10000);
	await undo();
	h.check((await joints(A)).some((j) => j.id === jid), '4. undo brings it back');
	await h.eventually(async () => (await joints(B)).some((j) => j.id === jid), (v) => v === true, '4. ... on B too', 10000);

	// ---- 5: an older release in the session -----------------------------------------------------------------------
	if (!OLD_URL) h.sectionNotRun('5 an older peer', 'compat', 'OLD_APP_URL is not set (the previous release, served by the compat pass)');
	else {
		console.log('\n=== 5. a 1.84 peer ===');
		const O = await h.setupPage(browser, 'O', { url: OLD_URL });
		await h.connect(O, A);
		await h.eventually(() => camOf(O, cam), (c) => c?.fov === 50, '5. the old peer has the camera', 20000);
		await call('update_objects', { updates: [{ uuid: cam, set: { 'camera.fov': 28, 'camera.kind': 'orthographic', 'camera.orthoSize': 12 } }] });
		await h.eventually(() => camOf(O, cam), (c) => c?.fov === 28 && c.kind === 'orthographic' && c.orthoSize === 12, '5. the old peer applies the camera edit', 10000);
		await call('update_objects', { updates: [{ uuid: 'joint:' + jid, set: { 'joint.limits.on': true, 'joint.motor.vel': 3, 'joint.motor.maxForce': 80 } }] });
		await h.eventually(async () => (await joints(O)).find((j) => j.id === jid), (j) => j?.limits?.length === 2 && j.motor?.vel === 3 && j.motor.maxForce === 80, '5. the old peer applies the joint edit (limits + motor)', 10000);
		await call('update_objects', { updates: [{ uuid: 'joint:' + sid, set: { 'joint.rest': 0.8 } }] });
		await h.eventually(async () => (await joints(O)).find((j) => j.id === sid), (j) => j?.rest === 0.8, '5. ... and the spring edit', 10000);
		const askedO = row(await call('update_objects', { updates: [{ uuid: 'scene', set: { 'world.gravity': -1.62 } }] }));
		await answer(A.page, /world\.gravity -1\.62/, 'Allow');
		await call('update_objects', { updates: [{ uuid: 'scene', confirmId: askedO.confirmId, wait: 30 }] });
		await h.eventually(() => phys(O), (s) => s.gravity === -1.62, '5. the old peer applies the scene gravity', 10000);
		await call('delete_objects', { uuids: ['joint:' + sid] });
		await h.eventually(async () => (await joints(O)).some((j) => j.id === sid), (v) => v === false, '5. the old peer drops the deleted joint', 10000);
	}

	await h.finish(browser);
});
