// RAIN AND WETNESS through the agent package: a REAL MCP stdio client (tools/agent/src/cli.js) sets the scene's rain,
// one object's own wetness and the three rain nodes, and every result is read back on the HOST page. No pixels here
// (rain-wetness.test.cjs measures those); a shader error on the host still fails it.
// Run: e2e-slot --dev <tree> 7204 -- node tests/e2e/agent-rain.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

/** the host's rain record, what its wet runtime does, and one object's own wetness */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const o = u ? read(s.objectsGroup)?.getObjectByProperty('uuid', u) : null;
		return { rain: read(s.environment.environment).rain ?? null, own: o?.userData?.wet ?? null, drawn: s.wetRuntime?.wetDebug?.() ?? { running: false, materials: 0 } };
	}, uuid);

/** the scene's look asks the HOST first: press its real Allow, then call again with the answer's id @param {any} page @param {any} client @param {any} args */
async function sky(page, client, args) {
	const ask = json(await call(client, 'set_sky', args));
	if (!ask.needsConfirm) return ask;
	const toast = page.locator('.tp-toast').filter({ hasText: /the sky/i }).last();
	await toast.getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 30000 });
	return json(await call(client, 'set_sky', { confirmId: ask.confirmId }));
}

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-rain passed its 10 min cap');
	process.exit(2);
}, 600000).unref();

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'host');
	/** @type {string[]} */
	const shaderErrors = [];
	A.page.on('console', (m) => /THREE.*(Shader|Program)|shader error/i.test(m.text()) && shaderErrors.push(m.text().slice(0, 600)));
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
	}
	h.check(st?.joined === true, 'premise: the agent joined');
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [8, 0.2, 8], name: 'Yard', position: [0, 0.1, 0] }] }));
	const yard = made.created?.[0]?.uuid;
	h.check(!!yard, 'premise: the agent made the yard: ' + short(made));

	// ---- 1. the scene's rain
	const asked = json(await call(B.client, 'set_sky', { rain: { level: 0.3 } }));
	h.check(asked.needsConfirm === true && (await onHost(A.page)).rain === null, '1. rain asks the host first and changes nothing yet');
	await A.page.locator('.tp-toast').filter({ hasText: /the sky/i }).last().getByRole('button', { name: 'Deny', exact: true }).click({ timeout: 30000 });
	const on = await sky(A.page, B.client, { rain: { level: 0.8, puddles: 0.6, dry: 5 } });
	h.check(!on.error && !on.needsConfirm, '1. set_sky (set_look sky) takes rain: ' + short(on));
	await h.eventually(() => onHost(A.page), (w) => w.rain?.level === 0.8 && w.rain?.puddles === 0.6 && w.drawn.running && w.drawn.materials > 0, '1. the host draws that rain', 30000);
	const over = await sky(A.page, B.client, { rain: { level: 40 } });
	const after = await onHost(A.page);
	h.check(after.rain?.level >= 0 && after.rain.level <= 1, `1. a level out of range never lands (level ${after.rain?.level}, ${short(over)})`);
	const off = await sky(A.page, B.client, { rain: null });
	h.check(!off.error && !off.needsConfirm, '1. null takes the rain away: ' + short(off));
	await h.eventually(() => onHost(A.page), (w) => w.rain === null && !w.drawn.running, '1. the host is dry and lets go', 30000);

	// ---- 2. one object of its own
	const wet = json(await call(B.client, 'update_objects', { updates: [{ uuid: yard, set: { 'object.wetness': 0.7, 'object.rainReaches': false } }] }));
	h.check(!wet.error, '2. update_objects takes wetness: ' + short(wet));
	await h.eventually(() => onHost(A.page, yard), (w) => w.own?.amount === 0.7 && w.own?.rain === false && w.drawn.running, '2. the yard is wet on the host', 20000);
	const undo = json(await call(B.client, 'history', { action: 'undo' }));
	h.check(!undo.error, '2. the agent takes it back: ' + short(undo));
	await h.eventually(() => onHost(A.page, yard), (w) => !w.own, '2. the yard is dry again', 20000);

	// ---- 3. the nodes
	const nodes = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', text: 'r = setrain\nw = wetness\nz = wetzone' }));
	h.check(!nodes.error, '3. the three rain nodes are made: ' + short(nodes));
	await h.eventually(
		() =>
			A.page.evaluate(() => {
				let g;
				window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
				return Object.values(g ?? {}).flatMap((x) => (x?.nodes ?? []).map((n) => n.type));
			}),
		(t) => ['setrain', 'wetness', 'wetzone'].every((k) => t.includes(k)),
		'3. the host has them',
		20000
	);

	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
