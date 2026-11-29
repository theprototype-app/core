// 107b K1 (lane 107b-rig) — RIG MOTION BY TOOL through the Claude connector (fake relay, the agent-probe-float pattern),
// two peers. Both worked builds of `rig`'s help are replayed call by call, and every check is made on BOTH tabs (each
// peer solves the replicated stack itself; no pose travels):
//   1. the connector lists rig, and what_can_you_do {tool: "rig"} answers both recipes;
//   2. HYDRAULIC ARM from plain parts (create_objects + create_pivot + one rig set of three): a call is ONE undo step
//      (undo_last takes all three off on both tabs); turned past its stop the shoulder holds at 60 degrees, and the
//      barrel and the rod stay on the line between their mounts;
//   3. LEG REACHES A POINT: Hip > Knee > Ankle pivot groups, two-bone IK to a target with a pole: the ankle is on the
//      target on both tabs, follows a moved target, and rig list says "out of reach by …" when it cannot;
//   4. A RIGGED IMPORT (a Mixamo-named GLB): the hand bone, named as a part or on its own, is stored on the MODEL by
//      bone name (its inner uuids are each peer's own), and the hand reaches the ball on B's own parse too;
//   5. a read-scoped grant may rig {list} and is refused rig {set}.
// Counterfactual: on v1.86.0 `rig` is an unknown tool (no tool reached constraints at all).
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { mixamoGlb } = require('./characterFixtures.cjs');

/** world position / a local axis in world, of the node named `name` (inside `inName` when given) */
const read = (page, name, axis, inName) =>
	page.evaluate(
		({ name, axis, inName }) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const THREE = window.__tp.test.v1.THREE;
					const host = inName ? g?.getObjectByName(inName) : g;
					const o = host?.getObjectByName(name);
					if (!o) return r(null);
					o.updateWorldMatrix(true, false);
					const p = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).toArray();
					const q = new THREE.Quaternion();
					o.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3());
					const a = axis ? new THREE.Vector3(...axis).applyQuaternion(q).normalize().toArray() : null;
					const ez = THREE.MathUtils.radToDeg(new THREE.Euler().setFromQuaternion(o.quaternion, 'XYZ').z);
					r({ p, a, ez, constraints: (o.userData.constraints ?? []).length });
				})()
			),
		{ name, axis, inName }
	);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a, b) => {
	const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	const l = Math.hypot(...d);
	return d.map((v) => v / l);
};

h.run(async () => {
	// two headless pages on one Mac only reach each other over host candidates: no mDNS hiding (harmless elsewhere)
	const browser = await h.launch({ args: [...h.GPU_ARGS, '--disable-features=WebRtcHideLocalIpsWithMdns'] });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const B = await h.setupPage(browser, 'B');
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await h.connect(B, A);
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-button').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const ex = async (tool, args = {}, scope = 'edit') => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, scope);
		const a = await relay.answer(id, 120000);
		return a ? (a.type === 'result' ? a.result : { error: a.error }) : { error: 'no answer' };
	};
	const one = async (spec) => (await ex('create_objects', { objects: [spec] }))?.created?.[0]?.uuid;
	const pivot = async (objects, at, name) => (await ex('create_pivot', { objects, at, name }))?.groupUuid;

	// ---- 1. listed, and the help carries both recipes -------------------------------------------------------
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('rig'), `the connector offers rig (${hello?.tools?.length} tools)`);
	const help = await ex('what_can_you_do', { tool: 'rig' }, 'read');
	h.check(/HYDRAULIC ARM/.test(help?.help ?? '') && /LEG REACHES A POINT/.test(help?.help ?? ''), 'what_can_you_do {tool: "rig"} answers both worked recipes');

	// ---- 2. the hydraulic arm, by the recipe ------------------------------------------------------------------
	const base = await one({ kind: 'primitive', primitive: 'Box', name: 'Base', position: [0.8, 0.25, 0], scale: [1, 0.25, 0.5] });
	const armBox = await one({ kind: 'primitive', primitive: 'Box', name: 'Arm', position: [1, 1, 0], scale: [1, 0.1, 0.1] });
	const shoulder = await pivot([armBox], [0, 1, 0], 'Shoulder');
	const barrel = await one({ kind: 'primitive', primitive: 'Cylinder', name: 'Barrel', position: [1, 0.9, 0], scale: [0.08, 0.4, 0.08] });
	const barrelMount = await pivot([barrel], [1, 0.5, 0], 'Barrel mount');
	const rod = await one({ kind: 'primitive', primitive: 'Cylinder', name: 'Rod', position: [1.6, 0.65, 0], scale: [0.04, 0.35, 0.04] });
	const rodMount = await pivot([rod], [1.6, 1, 0], 'Rod mount');
	await ex('update_objects', { updates: [{ uuid: rodMount, parentUuid: shoulder }] });
	h.check(!!base && !!shoulder && !!barrelMount && !!rodMount, 'the arm\'s parts and pivot groups are made by tool');
	const names = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => { const out = []; g?.traverse((o) => o.name && out.push(o.name)); r(out); })()));
	await h.eventually(() => names(B.page), (n) => n.includes('Rod mount') && n.includes('Shoulder'), 'B holds the arm\'s parts', 20000);
	const arm = [
		{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount', aim: '+y' },
		{ object: 'Rod mount', kind: 'look_at', target: 'Barrel mount', aim: '-y' },
		{ object: 'Shoulder', kind: 'limit', z: [0, 60] }
	];
	let set = await ex('rig', { action: 'set', constraints: arm });
	h.check(set?.ok === true && set.set?.length === 3, `rig set: three constraints in one call (${JSON.stringify(set).slice(0, 300)})`);
	h.check(set.set?.every((s) => s.status === 'on target' || s.status === 'active'), `each answers its status this frame (${set.set?.map((s) => s.status)})`);
	await h.eventually(() => read(B.page, 'Shoulder'), (r) => r?.constraints === 1, 'B holds the shoulder\'s limit');
	const undone = await ex('undo_last', {});
	h.check(!undone?.error, `undo_last (${JSON.stringify(undone).slice(0, 160)})`);
	const gone = async (page) => [await read(page, 'Barrel mount'), await read(page, 'Rod mount'), await read(page, 'Shoulder')].every((r) => r?.constraints === 0);
	h.check(await gone(A.page), 'ONE undo step takes all three constraints off (A)');
	await h.eventually(() => gone(B.page), (x) => x === true, 'and off B');
	set = await ex('rig', { action: 'set', constraints: arm });
	h.check(set?.ok === true, 'set again');
	await ex('update_objects', { updates: [{ uuid: shoulder, rotation: [0, 0, (80 * Math.PI) / 180] }] });
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) {
		await h.eventually(() => read(P, 'Shoulder'), (r) => r && Math.abs(r.ez - 60) < 0.5, `${who}: the shoulder turned to 80 holds at its 60 degree stop`);
		const s = await read(P, 'Shoulder');
		const bm = await read(P, 'Barrel mount', [0, 1, 0]);
		const rm = await read(P, 'Rod mount', [0, -1, 0]);
		const line = unit(bm.p, rm.p);
		h.check(dot(bm.a, line) > 0.9995 && dot(rm.a, line.map((v) => -v)) > 0.9995, `${who}: barrel and rod stay on the line between their mounts (${dot(bm.a, line).toFixed(5)}, ${dot(rm.a, line.map((v) => -v)).toFixed(5)}; shoulder ${s?.ez?.toFixed(2)})`);
	}
	const listed = await ex('rig', { action: 'list', object: 'Shoulder' }, 'read');
	const kinds = (listed?.constraints ?? []).map((c) => (c.on ?? 'Shoulder') + ':' + c.kind + ':' + c.status).sort();
	h.check(JSON.stringify(kinds) === JSON.stringify(['Rod mount:look_at:on target', 'Shoulder:limit:active']), `a read-scoped rig list reads the object's and its parts' constraints (${kinds})`);
	const refused = await ex('rig', { action: 'set', constraints: [{ object: 'Shoulder', kind: 'limit', x: [0, 1] }] }, 'read');
	h.check(!!refused?.error, `a read-scoped rig set is refused (${JSON.stringify(refused?.error).slice(0, 160)})`);

	// ---- 3. a leg reaches a point ----------------------------------------------------------------------------
	const body = await one({ kind: 'primitive', primitive: 'Box', name: 'Body', position: [-3, 2.2, 0], scale: [0.2, 0.2, 0.2] });
	const thigh = await one({ kind: 'primitive', primitive: 'Cylinder', name: 'Thigh', position: [-3, 1.75, 0], scale: [0.06, 0.25, 0.06] });
	const shin = await one({ kind: 'primitive', primitive: 'Cylinder', name: 'Shin', position: [-3, 1.25, 0], scale: [0.05, 0.25, 0.05] });
	const foot = await one({ kind: 'primitive', primitive: 'Box', name: 'Foot', position: [-3, 0.97, 0.05], scale: [0.05, 0.03, 0.1] });
	const ankle = await pivot([foot], [-3, 1, 0], 'Ankle');
	const knee = await pivot([shin, ankle], [-3, 1.5, 0], 'Knee');
	const hip = await pivot([thigh, knee], [-3, 2, 0], 'Hip');
	await ex('update_objects', { updates: [{ uuid: hip, parentUuid: body }] });
	const target = await one({ kind: 'primitive', primitive: 'Sphere', name: 'Foot target', position: [-2.7, 1.3, 0.3], scale: [0.03, 0.03, 0.03] });
	await one({ kind: 'primitive', primitive: 'Sphere', name: 'Knee pole', position: [-3, 1.5, 2], scale: [0.03, 0.03, 0.03] });
	h.check(!!body && !!hip && !!knee && !!ankle && !!target, 'the leg\'s parts and joints are made by tool');
	const ik = await ex('rig', { action: 'set', constraints: [{ object: 'Ankle', kind: 'two_bone_ik', target: 'Foot target', pole: 'Knee pole' }] });
	h.check(ik?.ok === true && ik.set?.[0]?.status === 'on target', `two_bone_ik on the ankle: on target (${JSON.stringify(ik).slice(0, 240)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']]) {
		await h.eventually(async () => dist((await read(P, 'Ankle')).p, (await read(P, 'Foot target')).p), (d) => d < 0.01, `${who}: the ankle is on the target`);
		const k = await read(P, 'Knee');
		h.check(k.p[2] > 0.02, `${who}: the knee bends toward the pole (z ${k.p[2].toFixed(3)})`);
	}
	await ex('update_objects', { updates: [{ uuid: target, position: [-3.3, 1.2, -0.2] }] });
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']])
		await h.eventually(async () => dist((await read(P, 'Ankle')).p, (await read(P, 'Foot target')).p), (d) => d < 0.01, `${who}: the ankle follows the moved target`);
	await ex('update_objects', { updates: [{ uuid: target, position: [-3, -1, 0] }] });
	await h.eventually(() => ex('rig', { action: 'list', object: 'Ankle' }, 'read'), (r) => /^out of reach by 2\.0\d m$/.test(r?.constraints?.[0]?.status ?? ''), 'rig list says how far out of reach in words (3 m below the hip, a 1 m leg)');

	// ---- 4. a rigged import: the hand bone, stored on the model by name ----------------------------------------
	const glb = await mixamoGlb(A.page);
	await A.page.evaluate(async (bytes) => {
		await window.__tp.test.v1.fileHandler.importFile(new File([new Uint8Array(bytes)], 'rig.glb'), 'Rigged', undefined, [4, 0, 0]);
	}, glb);
	const ridOf = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.find((c) => c.name === 'Rigged')?.uuid ?? null))()));
	await h.eventually(() => ridOf(A.page), (u) => !!u, 'the rig is placed', 30000);
	const rid = await ridOf(A.page);
	await h.eventually(() => ridOf(B.page), (u) => u === rid, 'B holds the rig', 60000);
	const hand0 = await read(A.page, 'mixamorigLeftHand', null, 'Rigged');
	const ball = await one({ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [hand0.p[0] - 0.1, hand0.p[1] - 0.25, hand0.p[2] + 0.15], scale: [0.03, 0.03, 0.03] });
	const hand = await ex('rig', { action: 'set', constraints: [{ object: 'Rigged', part: 'mixamorigLeftHand', kind: 'two_bone_ik', target: 'Ball' }] });
	h.check(hand?.ok === true && hand.set?.[0]?.uuid === rid && hand.set[0].part === 'mixamorigLeftHand', `the hand bone's IK is stored on the model by bone name (${JSON.stringify(hand?.set?.[0]).slice(0, 240)})`);
	for (const [P, who] of [[A.page, 'A'], [B.page, 'B']])
		await h.eventually(async () => dist((await read(P, 'mixamorigLeftHand', null, 'Rigged')).p, (await read(P, 'Ball')).p), (d) => d < 0.01, `${who}: the hand reaches the ball (${who === 'B' ? 'from B\'s own parse' : 'A'})`);
	const look = await ex('rig', { action: 'set', constraints: [{ object: 'mixamorigHead', kind: 'look_at', target: 'Ball' }] });
	h.check(look?.ok === true && look.set?.[0]?.uuid === rid && look.set[0].part === 'mixamorigHead' && look.set[0].stored, `a bone named on its own goes on the model too (${JSON.stringify(look?.set?.[0]).slice(0, 200)})`);
	const bones = await ex('rig', { action: 'list', object: 'Rigged' }, 'read');
	h.check(bones?.bones?.includes('mixamorigLeftHand') && bones.constraints?.length === 2, `rig list {object} names the model's bones and its two constraints (${bones?.bones?.length} bones)`);
	const rm = await ex('rig', { action: 'remove', object: 'Rigged', part: 'mixamorigHead' });
	h.check(rm?.removed?.length === 1 && rm.removed[0].kind === 'look_at', 'remove by part takes the head\'s look-at off');
	h.check(!!ball, 'the ball is made by tool');

	await browser.close();
});
