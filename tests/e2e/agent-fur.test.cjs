// FUR through the agent package: a REAL MCP stdio client (tools/agent/src/cli.js) gives a ball a coat and a ground grass with
// update_objects, and every result is read back on the HOST page.
// Run: e2e-slot --dev <tree> 7231 -- node tests/e2e/agent-fur.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		return { fur: g?.getObjectByProperty('uuid', u)?.userData?.fur ?? null, coats: (s.furRuntime?.furDebug?.().coats ?? []).filter((c) => c.uuid === u && c.strands > 0) };
	}, uuid);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-fur passed its 10 min cap');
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
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [0.5, 32, 24], name: 'Beast', position: [0, 1.5, 0] }, { kind: 'primitive', primitive: 'Box', params: [4, 0.1, 4], name: 'Ground', position: [0, 0, 0] }] }));
	const [beast, ground] = [made.created?.[0]?.uuid, made.created?.[1]?.uuid];
	h.check(!!beast && !!ground, 'premise: the agent made a ball and a ground: ' + short(made));
	const set = async (uuid, fields) => json(await call(B.client, 'update_objects', { updates: [{ uuid, set: Object.fromEntries(Object.entries(fields).map(([k, v]) => ['object.' + k, v])) }] }));
	await A.page.evaluate(() => window.__tp.test.v1.furRuntime.forceFurLevel('mid'));

	const coat = await set(beast, { fur: 'fox' });
	h.check(!coat.error, '1. update_objects takes a coat: ' + short(coat));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.kind === 'fur' && w.coats.length === 1, '1. the host grows it', 30000);
	const lawn = await set(ground, { fur: 'lawn' });
	h.check(!lawn.error, '1. and grass: ' + short(lawn));
	await h.eventually(() => onHost(A.page, ground), (w) => w.fur?.kind === 'grass' && w.coats.length === 1, '1. the host grows that too', 30000);

	const tuned = await set(beast, { furLength: 0.12, furColor: '#aa3311', furComb: 'down' });
	h.check(!tuned.error, '2. the fields tune it: ' + short(tuned));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.length === 0.12 && w.fur?.color === '#aa3311' && w.fur?.comb === 'down', '2. the host has them', 20000);
	const bad = await set(beast, { furLength: 40 });
	h.check((await onHost(A.page, beast)).fur?.length === 0.12, '2. a value out of range changes nothing: ' + short(bad));

	const undo = json(await call(B.client, 'history', { action: 'undo' }));
	h.check(!undo.error, '3. the agent takes one step back: ' + short(undo));
	await h.eventually(() => onHost(A.page, beast), (w) => w.fur?.length === 0.05 && w.fur?.color === null, '3. the coat is as it was', 20000);
	const none = await set(beast, { fur: 'none' });
	h.check(!none.error, '3. none takes it off: ' + short(none));
	await h.eventually(() => onHost(A.page, beast), (w) => !w.fur && !w.coats.length, '3. nothing is left on the host', 20000);

	h.check(shaderErrors.length === 0, `no shader error (${shaderErrors[0] ?? 'none'})`);
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
