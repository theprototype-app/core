// gaps-tool-fixes END TO END THROUGH THE AGENT PACKAGE: the small snags found while building the template scenes, each
// driven by a REAL MCP stdio client (`tools/agent/src/cli.js mcp <link>`), the host approves:
//   1  create_objects answers one name -> uuid map (`ids`), with and without groups; every uuid is on the host
//   2  update_objects naming no object (or an unknown one) is an error at the top, not a silent ok
//   3  a light takes the scene's shadow word ("soft") and a rectarea light turns with lookAt
//   4  set_material pattern on a coloured object turns the base colour white (else the pattern draws near black)
//   5  the pickup recipe's HUD step runs as sent (it names create_hud)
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

		h.check(A.page.__errors.length === 0, "no page errors on the host: " + short(A.page.__errors));
	} finally {
		await bounded(B.client.close(), 5000);
	}
	await h.finish(browser);
});
