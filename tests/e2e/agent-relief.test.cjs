// DEEP RELIEF through the agent package: a REAL MCP stdio client (tools/agent/src/cli.js) puts a ready surface on, changes
// its depth, takes it off, undoes, and makes the Relief Depth node; every result is read back on the HOST page.
// Run: e2e-slot --dev <tree> 7208 -- node tests/e2e/agent-relief.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const m = g.getObjectByProperty('uuid', u)?.material;
		return { relief: m?.userData?.relief ?? null, depth: m?.bumpScale, maps: ['map', 'bumpMap', 'roughnessMap'].filter((k) => m?.[k]?.image), repeat: m?.userData?.texTransform?.repeat ?? null, drawn: 'TP_RELIEF' in (m?.defines ?? {}) };
	}, uuid);

setTimeout(() => {
	console.error('SCRIPT FAILED: agent-relief passed its 6 min cap');
	process.exit(2);
}, 360000).unref();

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'host');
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
	const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [6, 3, 0.3], name: 'Wall', position: [0, 1.5, 0] }] }));
	const wall = made.created?.[0]?.uuid;
	h.check(!!wall, 'premise: the agent made a wall: ' + short(made));

	const on = json(await call(B.client, 'set_material', { objects: [wall], params: { relief: 'blocks' } }));
	h.check(!on.error && on.relief?.length === 1, '1. set_material params.relief takes a name: ' + short(on));
	await h.eventually(() => onHost(A.page, wall), (w) => w.maps.length === 3 && w.relief?.shadow === true && w.drawn, '1. the host draws the stones', 30000);
	const first = await onHost(A.page, wall);
	h.check(first.repeat?.[0] >= 2 && first.repeat[0] >= first.repeat[1], `1. laid out in metres: more stones along than up (${first.repeat})`);
	const deeper = json(await call(B.client, 'update_objects', { updates: [{ uuid: wall, materialParams: { relief: { depth: 0.09, cut: true } } }] }));
	h.check(!deeper.error, '2. update_objects changes it: ' + short(deeper));
	await h.eventually(() => onHost(A.page, wall), (w) => Math.abs(w.depth - 0.09) < 1e-6 && w.relief?.cut === true, '2. deeper, with cut edges, on the host', 15000);
	const undo = json(await call(B.client, 'history', { action: 'undo' }));
	h.check(!undo.error, '2. the agent takes that back: ' + short(undo));
	await h.eventually(() => onHost(A.page, wall), (w) => Math.abs(w.depth - 0.05) < 1e-3 && w.relief?.cut === false, '2. one step: depth and edges together', 15000);
	const wrong = json(await call(B.client, 'set_material', { objects: [wall], params: { relief: { surface: 'lava' } } }));
	h.check(/one of cobbles/.test(short(wrong)), '3. a wrong name is told the right ones: ' + short(wrong));
	const rows = json(await call(B.client, 'update_objects', { updates: Array.from({ length: 6 }, () => ({ uuid: wall, materialParams: { relief: 'bricks' } })) }));
	h.check(/at most 4 rows/.test(short(rows)), '3. many rows are sent to the tool that draws once: ' + short(rows));
	const busy = json(await call(B.client, 'update_objects', { busy: { label: 'stones' }, updates: Array.from({ length: 6 }, () => ({ uuid: wall, materialParams: { relief: 'bricks' } })) }));
	h.check(/at most 4 rows/.test(short(busy)) && !busy.marked, '3. also with a busy marker: ' + short(busy));
	const five = await call(B.client, 'create_objects', { objects: Array.from({ length: 5 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Stone ' + i, position: [i * 2, 0.5, 6], material: { params: { relief: { surface: 'stone', seed: i } } } })) });
	h.check(/at most 4 different relief surfaces/.test(JSON.stringify(five)), '3. new objects take 4 different surfaces a call, the fifth is told');
	const off = json(await call(B.client, 'set_material', { objects: [wall], params: { relief: false } }));
	h.check(!off.error, '4. false takes it off: ' + short(off));
	await h.eventually(() => onHost(A.page, wall), (w) => !w.relief && !w.drawn && w.maps.length === 3, '4. flat again, its pictures stay', 15000);
	const node = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', text: 'd = reliefdepth' }));
	h.check(!node.error, '5. the Relief Depth node is made: ' + short(node));
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
