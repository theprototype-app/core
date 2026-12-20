// gaps-tool-fixes END TO END THROUGH THE AGENT PACKAGE: the small snags found while building the template scenes, each
// driven by a REAL MCP stdio client (`tools/agent/src/cli.js mcp <link>`), the host approves:
//   1  create_objects answers one name -> uuid map (`ids`), with and without groups; every uuid is on the host
//   2  update_objects naming no object (or an unknown one) is an error at the top, not a silent ok
//   3  a light takes the scene's shadow word ("soft") and a rectarea light turns with lookAt
//   4  set_material pattern on a coloured object turns the base colour white (else the pattern draws near black)
//   5  the pickup recipe's HUD step runs as sent (it names create_hud); its steps need no set_physics sensor
//   6  terrain: flatten pads at one world height (a number, or "first"); a bowl rim rises above its floor
//   7  create_objects groups[].snap "floor": the group stands as one, raised parts keep their height
//   8  a group made away from its parts turns (lookAt) about their bottom-centre, not round world 0
//   9  create_flow_nodes on a library node answers its params, values and inputs
// Run: e2e-slot --dev <tree> 6310 -- node tests/e2e/agent-gaps-tool-fixes.test.cjs
const h = require('./helpers.cjs');

const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-gaps-tool-fixes passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id, '--tools', 'full'], () => listChanged++);
	const ask = async (name, args) => json(await call(B.client, name, args));
	const onHost = (fn, arg) =>
		A.page.evaluate(
			([src, a]) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return new Function('g', 'a', 'return (' + src + ')(g, a)')(g, a);
			},
			[fn.toString(), arg]
		);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 1. one name -> uuid map ===');
		const plain = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'gapBox', color: '#553311' }] });
		h.check(!!plain.ids?.gapBox && plain.ids.gapBox === plain.created?.[0]?.uuid, '1. plain call: ids names the box: ' + short(plain));
		const grouped = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'gapA' }], groups: [{ name: 'gapGroup', members: ['gapA'] }] });
		h.check(!!grouped.ids?.gapA && !!grouped.ids?.gapGroup, '1. grouped call: ids names the object and the group: ' + short(grouped));
		await h.eventually(() => onHost((g, u) => !!g.getObjectByProperty('uuid', u), grouped.ids?.gapGroup), (v) => v === true, '1. the host has the group', 20000);

		console.log('\n=== 2. a missing target is an error ===');
		const none = await ask('update_objects', { updates: [{ position: [1, 1, 1] }] });
		h.check(/names no object/.test(none.error ?? ''), '2. a row with no uuid: ' + short(none));
		const unknown = await ask('update_objects', { updates: [{ uuid: 'no-such-object-here', position: [1, 1, 1] }] });
		h.check(!!unknown.error && /nothing was updated/.test(unknown.error), '2. an unknown name: ' + short(unknown));

		console.log('\n=== 3. lights ===');
		const lights = await ask('create_objects', { objects: [{ kind: 'light', light: 'directional', name: 'gapSun', shadowQuality: 'soft' }, { kind: 'light', light: 'rectarea', name: 'gapSoftbox', position: [0, 2, 0] }] });
		h.check(!!lights.ids?.gapSun && !lights.created?.some((c) => c.error || c.warnings?.some((w) => /shadowQuality/.test(w))), '3. "soft" is taken: ' + short(lights));
		const turned = await ask('update_objects', { updates: [{ uuid: 'gapSoftbox', lookAt: [3, 2, 0] }] });
		h.check(!turned.error && turned.updated?.[0]?.ok === true, '3. a rectarea light takes lookAt: ' + short(turned));
		await h.eventually(
			() => onHost((g, u) => { const o = g.getObjectByProperty('uuid', u); if (!o) return null; o.updateMatrixWorld(true); const e = o.matrixWorld.elements; return [-e[8], -e[9], -e[10]]; }, lights.ids?.gapSoftbox),
			(d) => !!d && d[0] > 0.9,
			'3. its front (-Z) faces +X on the host',
			20000
		);

		console.log('\n=== 4. pattern on a coloured object ===');
		const look = await ask('set_material', { objects: ['gapBox'], pattern: 'wood' });
		h.check(!look.error && /set to white/.test(look.note ?? ''), '4. the answer says it: ' + short(look));
		await h.eventually(() => onHost((g, u) => g.getObjectByProperty('uuid', u)?.material?.color?.getHexString?.() ?? null, plain.ids?.gapBox), (c) => c === 'ffffff', '4. the base colour is white on the host', 20000);

		console.log('\n=== 5. the pickup recipe HUD step ===');
		const recipe = await ask('what_can_you_do', { recipe: 'pickup' });
		const step = (recipe.steps ?? []).find((s) => s.call === 'create_hud');
		h.check(!!step, '5. the recipe names create_hud: ' + short(recipe.steps?.map((s) => s.call)));
		const hud = step ? await ask(step.call, step.args) : null;
		h.check(!!hud && !hud.error, '5. the step runs as sent: ' + short(hud));
		h.check(!(recipe.steps ?? []).some((s) => s.call === 'set_physics'), '5. the pickup recipe needs no set_physics step: ' + short(recipe.steps?.map((s) => s.call)));

		console.log('\n=== 6. terrain: one pad height, a rising bowl rim ===');
		const ter = await ask('terrain', { size: 40, height: 6, seed: 7, position: [80, 2, 0] });
		const T = ter.created?.[0]?.uuid;
		h.check(!!T, '6. premise: a terrain: ' + short(ter));
		const at = [[-12, 0], [-4, 3], [5, -2], [12, 4]];
		const first = await ask('terrain', { uuid: T, ops: at.map((p, i) => ({ op: 'flatten', at: p, radius: 2, ...(i ? { level: 'first' } : {}) })) });
		const fy = (first.updated?.[0]?.pads ?? []).map((p) => p.y);
		h.check(fy.length === 4 && fy.every((y) => Math.abs(y - fy[0]) < 0.02), '6. level "first": every pad at the first one\'s height: ' + short(fy));
		const num = await ask('terrain', { uuid: T, ops: at.map((p) => ({ op: 'flatten', at: p, radius: 2, level: 9.5 })) });
		h.check((num.updated?.[0]?.pads ?? []).length === 4 && num.updated[0].pads.every((p) => Math.abs(p.y - 9.5) < 0.02), '6. level 9.5: ' + short(num.updated?.[0]?.pads));
		const bowl = await ask('terrain', { size: 24, height: 0, edges: 'bowl', position: [80, 0, 60] });
		const Bw = bowl.created?.[0]?.uuid;
		const rim = await ask('terrain', { uuid: Bw, rim: 6 });
		h.check(rim.updated?.[0]?.ok === true, '6. a bowl takes rim 6: ' + short(rim));
		await h.eventually(
			() => onHost((g, u) => { const o = g.getObjectByProperty('uuid', u); if (!o?.geometry) return null; o.geometry.computeBoundingBox(); return [o.geometry.boundingBox.min.y, o.geometry.boundingBox.max.y]; }, Bw),
			(v) => !!v && Math.abs(v[0]) < 0.05 && Math.abs(v[1] - 6) < 0.05,
			'6. the bowl rim stands 6 m above its floor on the host',
			20000
		);
		const neg = await ask('terrain', { uuid: Bw, rim: -2 });
		h.check(/rim rises/.test(neg.error ?? ''), '6. a negative bowl rim is refused: ' + short(neg));

		console.log('\n=== 7. a group stands on the floor as one ===');
		const gate = await ask('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', name: 'gtPillar', position: [-40, 3, 0] },
				{ kind: 'primitive', primitive: 'Box', name: 'gtBanner', position: [-40, 4.2, 0] }
			],
			groups: [{ name: 'gtGate', members: ['gtPillar', 'gtBanner'], snap: 'floor' }]
		});
		h.check(!gate.error && !!gate.ids?.gtGate, '7. the call: ' + short(gate));
		const ys = () => onHost((g, ids) => ids.map((u) => { const o = g.getObjectByProperty('uuid', u); if (!o) return null; o.updateMatrixWorld(true); return o.getWorldPosition(o.position.clone()).y; }), [gate.ids?.gtPillar, gate.ids?.gtBanner]);
		await h.eventually(ys, (v) => !!v && v[0] != null && v[0] < 2.9 && Math.abs(v[1] - v[0] - 1.2) < 0.02, '7. it came down, the banner still 1.2 m above the pillar', 20000);

		console.log('\n=== 8. a group turns about its parts ===');
		const far = await ask('create_objects', {
			objects: [{ kind: 'primitive', primitive: 'Box', name: 'fDeck', position: [5, 0.5, -40] }, { kind: 'primitive', primitive: 'Box', name: 'fChief', position: [5, 1.5, -40] }],
			groups: [{ name: 'fShip', members: ['fDeck', 'fChief'] }]
		});
		const centre = () => onHost((g, u) => { const o = g.getObjectByProperty('uuid', u); if (!o) return null; o.updateMatrixWorld(true); const b = new o.position.constructor(); const box = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }; o.traverse((m) => { if (!m.isMesh) return; m.getWorldPosition(b); const a = b.toArray(); for (let i = 0; i < 3; i++) { box.min[i] = Math.min(box.min[i], a[i]); box.max[i] = Math.max(box.max[i], a[i]); } }); return [(box.min[0] + box.max[0]) / 2, (box.min[2] + box.max[2]) / 2]; }, far.ids?.fShip);
		await h.eventually(centre, (c) => !!c && Math.abs(c[0] - 5) < 0.05 && Math.abs(c[1] + 40) < 0.05, '8. premise: the parts stand at (5, -40)', 20000);
		const look2 = await ask('update_objects', { updates: [{ uuid: 'fShip', lookAt: [30, 0, -40] }] });
		h.check(!look2.error && look2.updated?.[0]?.ok === true, '8. the turn: ' + short(look2));
		await h.eventually(centre, (c) => !!c && Math.abs(c[0] - 5) < 0.05 && Math.abs(c[1] + 40) < 0.05, '8. the parts stayed where they stood (no swing round world 0)', 20000);

		console.log('\n=== 9. a library node says what it took ===');
		const lib = await ask('create_flow_nodes', { graph: 'scene', text: 'gtc = std/compare {params: {op: "gte"}, values: {b: 5}}' });
		const row = lib.created?.[0] ?? {};
		h.check(/^std\/compare@/.test(row.library ?? '') && row.params?.op === 'gte' && row.values?.b === 5 && Array.isArray(row.inputs) && row.inputs.includes('a'), '9. params, values, inputs: ' + short(row));

		h.check(A.page.__errors.length === 0, "no page errors on the host: " + short(A.page.__errors));
	} finally {
		await bounded(B.client.close(), 5000);
	}
	await h.finish(browser);
});
