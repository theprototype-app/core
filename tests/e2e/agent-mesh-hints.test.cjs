// edit-mesh-hints: edit_mesh's near-miss shapes, end to end. The tool-map sequences (7 Dec) refused edit_mesh 64
// times: select as a word or a list, ops in the wrong shape, the object by name; repairing an extrude that was already
// there was the hardest mesh sequence.
// Part A through a REAL connector tab (the person's tab, fake relay, the connector's own schema check):
//   A1 select: "top" with ops as ONE op object: the extrude runs and the answer's `read` says how each was read
//   A2 a list of direction words previews their union
//   A3 the object by its NAME: the refusal names the uuid
//   A4 ops: ["extrude"] reaches the tool, whose refusal shows the op object (not "Invalid arguments")
// Part B through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>), read on the HOST:
//   B0 the listed schema takes a word for select
//   B1 select: "top" lands on the host
//   B2 a name is refused with the uuid, and that uuid then works
//   B3 a "select" op and an op at the top level are refused with the caller's own op in the right shape; nothing changed
//   B4 describe_node_types {recipe: "undo-extrude"}, replayed: a bottom pulled 1 m down is flat again, then the top goes up
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-hints.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-mesh-hints passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** a mesh's triangles and bounds as the page holds it @param {any} page @param {string} uuid */
const mesh = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o?.geometry) return null;
		o.geometry.computeBoundingBox();
		const b = o.geometry.boundingBox;
		const r = (n) => Math.round(n * 1000) / 1000 || 0;
		const count = o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count;
		return { triangles: count / 3, min: b.min.toArray().map(r), max: b.max.toArray().map(r) };
	}, uuid);

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const mcpCall = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'person');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'premise: the connector is connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 90000) => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, timeout);
		if (a?.type === 'error') return { error: String(a.error?.message ?? ''), refused: a.error?.code === 'refused', code: a.error?.code };
		return a?.result ?? a;
	};
	await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		await s.faceEdit?.loadKernelOps?.();
		void s.meshEdit?.editingObject;
	});


	console.log('\n=== A. the connector tab ===');
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [2, 2, 2], name: 'Block', position: [0, 1, 0] }] });
	const block = made?.created?.find((c) => c.name === 'Block')?.uuid;
	h.check(!!block, 'premise: a 2 m block (' + short(made).slice(0, 120) + ')');
	const a1 = await call('edit_mesh', { object: block, select: 'top', ops: { op: 'extrude', distance: 1 } });
	const m1 = await mesh(page, block);
	h.check(!a1?.error && a1?.updated?.[0]?.ok === true && m1?.max?.[1] === 2 && m1?.min?.[1] === -1, 'A1. select "top" + ops as one object: the top went up 1 m (' + short(a1?.error ?? m1) + ')');
	h.check(Array.isArray(a1?.read) && a1.read.length === 2 && a1.read.some((l) => l === 'select: "top" read as {"normal":"top"}') && a1.read.some((l) => /^ops: one op read as a list of one/.test(l)), 'A1. the answer says how both were read (' + short(a1?.read) + ')');
	const a2 = await call('edit_mesh', { object: block, select: ['top', 'bottom'], ops: [] });
	h.check(a2?.picked?.count === 2 && /read as \[\{"normal":"top"\},\{"normal":"bottom"\}\]/.test(String(a2?.read?.[0])), 'A2. a list of words previews the union: 2 faces (' + short(a2?.error ?? { n: a2?.picked?.count, read: a2?.read }) + ')');
	// the name in another case is not the exact name: refused with the uuid to pass, nothing changed
	const a3c = await call('edit_mesh', { object: 'block', select: 'top', ops: [{ op: 'extrude', distance: 1 }] });
	h.check(/is the object's name; pass its uuid/.test(String(a3c?.error)) && String(a3c?.error).includes(block), 'A3. the name in another case is refused and names the uuid (' + short(a3c?.error ?? 'ran') + ')');
	const a3 = await call('edit_mesh', { object: 'Block', select: 'top', ops: [{ op: 'extrude', distance: 1 }] });
	// AGEN-05: an object field takes the object's uuid or its exact name (one object has it), so the call runs
	h.check(a3?.updated?.[0]?.ok === true, 'A3. the object by name runs: the name is read as its uuid (' + short(a3?.error ?? 'ok') + ')');
	const m3 = await mesh(page, block);
	h.check(m3?.max?.[1] === 3, 'A3. and its extrude landed (top ' + m3?.max?.[1] + ' m)');
	const a4 = await call('edit_mesh', { object: block, select: { normal: 'top' }, ops: ['extrude'] });
	h.check(a4?.error === 'ops[0]: "extrude" is text; an op is an object: {"op":"extrude","distance":0.5}', 'A4. a bare word reaches the tool and is refused with the op object (' + short(a4?.error ?? a4) + ')');
	h.check((await mesh(page, block))?.max?.[1] === m3?.max?.[1] && (await mesh(page, block))?.triangles === m3?.triangles, 'A4. the refusal changed nothing');

	console.log('\n=== B. the agent package ===');
	const C = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + C.id], () => changed++);
	try {
		await h.approveButton(C.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const em = tools.find((t) => t.name === 'edit_mesh');
		const selType = em?.inputSchema?.properties?.select?.type ?? [];
		const opsType = em?.inputSchema?.properties?.ops?.type ?? [];
		h.check(selType.includes('string') && selType.includes('object') && opsType.includes('object') && opsType.includes('array'), 'B0. the listed edit_mesh takes a word for select and one object for ops (' + short({ selType, opsType }) + ')');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await mcpCall(B.client, 'status'));
			if (!(st.joined && !st.loading)) await sleep(1000);
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const ag = async (name, args) => json(await mcpCall(B.client, name, args));
		const mk = await ag('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [2, 2, 2], name: 'Tower', position: [0, 1, 0] }, { kind: 'primitive', primitive: 'Box', params: [2, 2, 2], name: 'Pulled', position: [5, 1, 0] }] });
		const tower = mk.created?.find((c) => c.name === 'Tower')?.uuid;
		const pulled = mk.created?.find((c) => c.name === 'Pulled')?.uuid;
		await h.eventually(() => mesh(C.page, pulled), (m) => m?.triangles === 12, 'premise: the host has both boxes', 20000);

		const b1 = await ag('edit_mesh', { object: tower, select: 'the top face', ops: [{ type: 'extrude', distance: 1 }] });
		h.check(!b1?.error && b1?.read?.length === 2, 'B1. select "the top face" + {type: "extrude"} ran, with two read lines (' + short(b1?.error ?? b1?.read) + ')');
		await h.eventually(() => mesh(C.page, tower), (m) => m?.max?.[1] === 2 && m?.min?.[1] === -1, 'B1. the extrude landed on the host (local top 2 m)', 20000);

		const b2 = await ag('edit_mesh', { object: 'Tower', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		h.check(b2?.updated?.[0]?.ok === true && b2.read === undefined, 'B2. the tower by name runs, with nothing to read (' + short(b2?.error ?? b2?.read ?? 'ok') + ')');
		await h.eventually(() => mesh(C.page, tower), (m) => m?.max?.[1] === 2.5, 'B2. and lands on the host (top 2.5 m)', 20000);

		// AGEN-05 through the agent package: every object field takes the uuid or the exact name, and one sentence refuses
		const nameHit = await ag('update_objects', { updates: [{ uuid: 'Tower', color: '#336699' }] });
		h.check(nameHit?.updated?.[0]?.ok === true && nameHit.updated[0].uuid === tower, 'B2c. update_objects {uuid: "Tower"} updates the tower (' + short(nameHit?.error ?? nameHit?.updated) + ')');
		const nameMiss = await ag('update_objects', { updates: [{ uuid: 'Towr', color: '#336699' }] });
		const nameMissText = String(nameMiss?.updated?.[0]?.error ?? nameMiss?.error ?? '');
		h.check(/no object "Towr" has that uuid or name \(.* lists them; near names: .*"Tower"/.test(nameMissText), 'B2d. a near miss is refused in the one sentence, with the near name (' + short(nameMissText) + ')');
		const nameMesh = await ag('edit_mesh', { object: 'Towr', select: { normal: 'top' }, ops: [] });
		h.check(/no object .*has that uuid or name/.test(String(nameMesh?.error)), 'B2e. edit_mesh refuses it in the same sentence (' + short(nameMesh?.error ?? nameMesh) + ')');

		const before3 = await mesh(C.page, tower);
		const b3 = await ag('edit_mesh', { object: tower, ops: [{ op: 'select', faces: 'top' }, { op: 'inset', distance: 0.2 }] });
		h.check(/^ops\[0\]: "select" is not an op/.test(String(b3?.error)) && String(b3?.error).includes('{"op":"inset","distance":0.2,"select":{"normal":"top"}}'), 'B3. a "select" op: refused with the caller\'s own inset carrying the select (' + short(b3?.error ?? b3) + ')');
		const b3b = await ag('edit_mesh', { object: tower, select: { normal: 'top' }, op: 'extrude', distance: 1 });
		h.check(b3b?.error === 'ops: the edits go in a list named ops, write ops: [{"op":"extrude","distance":1}]', 'B3. an op at the top level: refused with ops as a list (before: a preview, "nothing changed") (' + short(b3b?.error ?? b3b?.note ?? b3b) + ')');
		const b3c = await ag('edit_mesh', { object: tower, select: { faces: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		h.check(/^select\.faces is not a select field: write select: \{"normal":"top"\}/.test(String(b3c?.error)), 'B3. select {faces: "top"}: refused with {normal: "top"} (' + short(b3c?.error ?? b3c) + ')');
		await sleep(1500);
		const after3 = await mesh(C.page, tower);
		h.check(after3?.triangles === before3.triangles && after3?.max?.[1] === 2.5, 'B3. the three refusals changed nothing on the host');

		const rec = await ag('describe_node_types', { recipe: 'undo-extrude' });
		h.check(Array.isArray(rec?.steps) && rec.steps.length >= 4 && /\{op: "move", distance: -1\}, \{op: "repair"\}/.test(rec.steps.join(' ')), 'B4. describe_node_types {recipe: "undo-extrude"} gives the steps (' + short(rec?.error ?? rec?.steps?.length) + ')');
		const list = await ag('describe_node_types', { recipe: '' });
		h.check((list?.recipes ?? []).some((r) => r.name === 'undo-extrude'), 'B4. and the list of recipes names it');
		const wrong = await ag('edit_mesh', { object: pulled, select: { normal: 'bottom' }, ops: [{ op: 'extrude', distance: 1 }] });
		await h.eventually(() => mesh(C.page, pulled), (m) => m?.min?.[1] === -2 && m?.triangles === 20, 'premise: the wrong extrude is on the host (bottom 1 m down, 20 triangles) (' + short(wrong?.error ?? 'ok') + ')', 20000);
		const facts = await ag('edit_mesh', { object: pulled, summary: true });
		h.check(/3/.test(JSON.stringify(facts?.summary?.size ?? facts?.summary ?? null)), 'B4. step 2: summary shows the block is 3 m tall (' + short(facts?.summary?.size ?? facts?.error).slice(0, 120) + ')');
		const fix = await ag('edit_mesh', { object: pulled, select: { normal: 'bottom' }, ops: [{ op: 'move', distance: -1 }, { op: 'repair' }] });
		h.check(!fix?.error && /shorter by 1 m/.test(String(fix?.changed?.say)), 'B4. step 3: move back + repair; changed says shorter by 1 m (' + short(fix?.error ?? fix?.changed?.say) + ')');
		await h.eventually(() => mesh(C.page, pulled), (m) => m?.min?.[1] === -1 && m?.max?.[1] === 1 && m?.triangles === 12, 'B4. on the host the bottom is flat again: 2 m, 12 triangles', 20000);
		const meant = await ag('edit_mesh', { object: pulled, select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		await h.eventually(() => mesh(C.page, pulled), (m) => m?.min?.[1] === -1 && m?.max?.[1] === 2 && m?.triangles === 20, 'B4. step 4: the extrude that was meant: top 1 m up (' + short(meant?.error ?? 'ok') + ')', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
