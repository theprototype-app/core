// Roadmap 110 (110-data-eyes-2): the follow-up rows of core #781, END TO END through the agent package: a REAL MCP stdio
// client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and each answer is checked against what the HOST
// page (a second peer) holds. One call per request, the scout's way:
//   1  the listing: list_scene near {object}, screenshot {compare, words}, edit_mesh {from, limit}; the bridge's
//      instructions say to check an edit by its answer (no "use screenshot to look at the result")
//   2  "what is around the table?": ONE list_scene {near: {object, radius}}: the chair, with its gap, not the far box
//   3  "did my move land?": ONE screenshot {compare: "undo"}: a picture and, per moved object, its box before and now
//   4  "what does the view show?": ONE screenshot {words: true}: rows (name, uuid, share, where, distance), no picture
//   5  edit_mesh ops: [] previews go narrow: count, summary, rows, from / limit paging
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-data-eyes-2-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object: its position, its world box, its triangles, a measurement's points
 * @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		o.updateWorldMatrix(true, true);
		const min = [Infinity, Infinity, Infinity];
		const max = [-Infinity, -Infinity, -Infinity];
		let triangles = 0;
		o.traverse((/** @type {any} */ m) => {
			const pos = m.isMesh ? m.geometry?.attributes?.position : null;
			if (!pos) return;
			triangles += (m.geometry.index ? m.geometry.index.count : pos.count) / 3;
			for (let i = 0; i < pos.count; i++) {
				const e = m.matrixWorld.elements;
				const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
				const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
				for (let a = 0; a < 3; a++) {
					min[a] = Math.min(min[a], p[a]);
					max[a] = Math.max(max[a], p[a]);
				}
			}
		});
		return { name: o.name, position: o.position.toArray().map(r), min: min.map(r), max: max.map(r), triangles, measure: o.userData?.measure?.points ?? null };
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
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 0.002) => typeof a === 'number' && Math.abs(a - b) <= eps;

// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-data-eyes-2-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (/** @type {string} */ name, /** @type {any} */ args) => json(await call(B.client, name, args));
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);

		console.log('\n=== 1. the listing ===');
		const tools = (await B.client.listTools()).tools;
		const tool = (/** @type {string} */ n) => tools.find((t) => t.name === n);
		h.check(tool('list_scene')?.inputSchema?.properties?.near?.properties?.object?.type === 'string', '1. list_scene lists near.object');
		h.check(['compare', 'words'].every((k) => tool('screenshot')?.inputSchema?.properties?.[k]) && /compare: "undo"/.test(tool('screenshot')?.description ?? '') && /words: true/.test(tool('screenshot')?.description ?? ''), '1. screenshot lists compare and words, and its text says each');
		h.check(['from', 'limit'].every((k) => tool('edit_mesh')?.inputSchema?.properties?.[k]?.type === 'integer'), '1. edit_mesh lists from and limit (a preview\'s page)');
		const instructions = String(B.client.getInstructions?.() ?? '');
		h.check(instructions.length > 100 && !/use screenshot to look at the result/.test(instructions) && /changed block/.test(instructions) && /when the look matters/.test(instructions), '1. the bridge\'s instructions: check an edit by its changed block, a picture when the look matters: ' + short(instructions.slice(instructions.indexOf('call list_scene'), instructions.indexOf('call list_scene') + 220)));

		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const made = await ask('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [2, 1, 1], name: 'Table', position: [0, 0.5, 0] },
				{ kind: 'primitive', primitive: 'Box', params: [0.5, 1, 0.5], name: 'Chair', position: [1.3, 0.5, 0] },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Far', position: [8, 0.5, 0] }
			]
		});
		const [tableId, chairId, farId] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!tableId && !!chairId && !!farId, 'premise: a table, a chair beside it and a box far off: ' + short(made.created));
		await h.eventually(() => onHost(A.page, farId), (o) => !!o, 'premise: the host has them', 20000);

		console.log('\n=== 2. list_scene near {object} ===');
		const around = await ask('list_scene', { near: { object: tableId, radius: 0.3 } });
		const names = (around.objects ?? []).map((/** @type {any} */ o) => o.name);
		const t = await onHost(A.page, tableId);
		const c = await onHost(A.page, chairId);
		const hostGap = Math.max(0, c.min[0] - t.max[0]);
		h.check(same(names, ['Chair']), '2. ONE list_scene {near: {object: table, radius: 0.3}} answers the chair only (not the table, not the far box): ' + short(names));
		h.check(near(around.objects?.[0]?.gap, hostGap), '2. … with its gap, as the host boxes say (' + hostGap + ' m): ' + short(around.objects?.[0]?.gap));
		const byName = await ask('list_scene', { near: { object: 'Table', radius: 7, by: 'origin' }, brief: true });
		h.check(same((byName.objects ?? []).map((/** @type {any} */ o) => o.name).sort(), ['Chair', 'Far']) && (byName.objects ?? []).every((/** @type {any} */ o) => typeof o.gap === 'number'), '2. by exact name and by origin, brief rows carry gap too: ' + short(byName.objects));
		const missing = await ask('list_scene', { near: { object: 'Nowhere', radius: 1 } });
		h.check(/near\.object: no object "Nowhere"/.test(String(missing.error)), '2. an unknown object is refused with what to send: ' + short(missing.error));

		console.log('\n=== 3. screenshot {compare: "undo"} ===');
		const before = await onHost(A.page, chairId);
		const moved = await ask('update_objects', { verbose: true, updates: [{ uuid: chairId, position: [3, 0.5, 1] }] });
		h.check(moved.changed?.objects?.some((/** @type {any} */ o) => o.uuid === chairId), 'premise: the move answered changed');
		await h.eventually(() => onHost(A.page, chairId), (o) => near(o?.position?.[0], 3), 'premise: the host has the chair at x 3', 20000);
		const after = await onHost(A.page, chairId);
		const cmpCall = await call(B.client, 'screenshot', { compare: 'undo', size: 480 });
		const image = cmpCall.content.find((/** @type {any} */ x) => x.type === 'image');
		const facts = cmpCall.content.filter((/** @type {any} */ x) => x.type === 'text').map((/** @type {any} */ x) => { try { return JSON.parse(x.text); } catch { return null; } }).find((/** @type {any} */ v) => v?.camera) ?? {};
		const row = facts.camera?.compare?.objects?.find((/** @type {any} */ o) => o.uuid === chairId);
		h.check(!!image && image.data.length > 2000, '3. ONE screenshot {compare: "undo"} answers a picture (' + (image?.data?.length ?? 0) + ' base64 characters)');
		h.check(facts.camera?.compare?.tool === 'update_objects' && !!row && same(row.before?.min, before.min) && same(row.after?.min, after.min) && same(row.after?.max, after.max), '3. … and the chair\'s box before and now, as the host had them: ' + short(row));
		h.check(facts.camera?.view === 'focus' && /dashed amber/.test(facts.camera?.compare?.drawn ?? ''), '3. … framed on what changed, and says how it is drawn: ' + short({ view: facts.camera?.view, drawn: facts.camera?.compare?.drawn }));

		console.log('\n=== 4. screenshot {words: true} ===');
		const wordsCall = await call(B.client, 'screenshot', { view: 'iso', words: true });
		const wordsAnswer = json(wordsCall);
		const rows = wordsAnswer.words?.rows ?? [];
		h.check(!wordsCall.content.some((/** @type {any} */ x) => x.type === 'image'), '4. ONE screenshot {words: true} sends no picture');
		h.check(['Table', 'Chair', 'Far'].every((n) => rows.some((/** @type {any} */ r) => r.name === n)) && rows.every((/** @type {any} */ r) => typeof r.uuid === 'string' && r.share > 0 && typeof r.at === 'string' && r.distance > 0), '4. … the frame as rows (name, uuid, share, where, distance): ' + short(rows));
		h.check(rows.find((/** @type {any} */ r) => r.name === 'Table')?.uuid === tableId && typeof wordsAnswer.frame === 'string' && Array.isArray(wordsAnswer.camera?.position), '4. … the uuids are the scene\'s, with the camera and the frame in words');

		console.log('\n=== 5. edit_mesh previews go narrow ===');
		const prev = await ask('edit_mesh', { object: farId, ops: [] });
		h.check(prev.faceCount === 6 && prev.faces?.count === 6 && prev.faces?.items?.length === 6 && prev.faces?.summary?.facing?.['+y'] === 1 && prev.vertices?.count === 8 && !!prev.vertices?.summary?.box, '5. edit_mesh ops: [] answers faces and vertices as count + summary + rows: ' + short({ faces: { count: prev.faces?.count, summary: prev.faces?.summary }, vertices: prev.vertices?.count }));
		const page = await ask('edit_mesh', { object: farId, ops: [], from: 2, limit: 2 });
		h.check(same(page.faces?.items?.map((/** @type {any} */ f) => f.index), [2, 3]) && page.faces?.next === 4 && page.faces?.more === 2, '5. from / limit page the rows: ' + short({ items: page.faces?.items?.map((/** @type {any} */ f) => f.index), next: page.faces?.next, more: page.faces?.more }));
		const picked = await ask('edit_mesh', { object: farId, select: { normal: 'up' }, ops: [] });
		h.check(picked.selected?.faces?.count === 1 && picked.selected?.faces?.items?.[0]?.normal?.[1] === 1 && picked.faceCount === 6, '5. a selected preview is narrow too: ' + short(picked.selected?.faces));
		const host = await onHost(A.page, farId);
		h.check(host?.triangles === 12, '5. … and changed nothing on the host (12 triangles)');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
