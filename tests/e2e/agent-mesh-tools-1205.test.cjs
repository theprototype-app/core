// fw-mesh-tools (5 Dec, owner's MCP feedback + DESIGN 8.3 step 1): the agent's mesh options, end to end.
// Part A through a REAL connector tab (the person's tab, fake relay): keepMode leaves the person's Faces tab as
// they set it while an edge op runs; boolean_objects on the object their Edit Mesh is open on presses Done first.
// Part B through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>):
//   B1 onError "skip": the failing op alone is taken back, the rest land on the host
//   B2 a list of selects previews the union; select {outer: true} picks the top only
//   B3 summary names bad faces: a flipped face by index (faults.flipped)
//   B4 create_mesh {subdivide: 1} on an open quad: 9 vertices / 4 faces (BUG-B3: the estimate was 7)
//   B5 subdivide_smooth over the sync budget is refused with the numbers, nothing changed
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-tools-1205.test.cjs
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
	console.error('SCRIPT FAILED: agent-mesh-tools-1205 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** what the person's tab shows of Edit Mesh right now @param {any} page */
const tab = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const val = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		const on = (id) => document.querySelector('#' + id)?.getAttribute('aria-selected') === 'true';
		return {
			face: val(s.faceEdit.faceEditObject),
			vertex: val(s.meshEdit.editingObject),
			submode: val(s.faceEdit.faceEditSubmode),
			edges: val(s.faceEdit.edgeEditSelected).length,
			tris: val(s.faceEdit.faceEditSelectedTris).length,
			tabs: { vertices: on('mesh-mode-vertices'), edges: on('mesh-mode-edges'), faces: on('mesh-mode-faces') },
			edgeCount: document.querySelector('#edge-sel-count')?.textContent?.trim() ?? null
		};
	});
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

	console.log('\n=== A1. keepMode: an edge op runs, the person\'s tab stays on Faces ===');
	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [0, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', params: [0.4, 0.4, 3], name: 'Drill', position: [0, 0.5, 0] }
		]
	});
	const crate = made?.created?.find((c) => c.name === 'Crate')?.uuid;
	const drill = made?.created?.find((c) => c.name === 'Drill')?.uuid;
	h.check(!!crate && !!drill, 'premise: a crate and a drill (' + short(made).slice(0, 120) + ')');
	const open = await call('edit_mesh', { object: crate, session: 'open', select: { normal: 'top' }, ops: [] });
	h.check(open?.session?.open === true && (await tab(page)).tabs.faces === true, 'premise: the person\'s Edit Mesh is open on the crate in Faces (' + short(open?.session && { open: open.session.open, mode: open.session.mode }) + ')');
	const k = await call('edit_mesh', { object: crate, session: 'keep', keepMode: true, select: { mode: 'edges', border: 'top' }, ops: [{ op: 'bevel', width: 0.05 }] });
	const tk = await tab(page);
	const mk = await mesh(page, crate);
	h.check(k?.updated?.[0]?.ok === true && mk?.triangles > 12, 'A1. the edge bevel ran (' + short(mk) + ')');
	h.check(tk.face === crate && tk.submode === 'faces' && tk.tabs.faces === true && tk.edges === 0, 'A1. their tab is still on Faces with no edge pick lit (' + short(tk) + ')');

	console.log('\n=== A2. boolean on the object their Edit Mesh is open on: Done first, then the cut ===');
	const b = await call('boolean_objects', { object: crate, cutter: drill, op: 'subtract' });
	const tb = await tab(page);
	h.check(!b?.error && /pressed Done first/.test(String(b?.note)), 'A2. the answer says it pressed Done first (' + short(b?.note ?? b?.error) + ')');
	h.check(tb.face === null && typeof b?.updated?.[0]?.closed === 'boolean', 'A2. Edit Mesh has left their tab; the answer says closed: ' + short(b?.updated?.[0]?.closed));

	console.log('\n=== B. the agent package ===');
	const C = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + C.id], () => changed++);
	try {
		await h.approveButton(C.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const em = tools.find((t) => t.name === 'edit_mesh');
		h.check(!!em?.inputSchema?.properties?.onError && !!em.inputSchema.properties.keepMode, 'B0. the agent package lists edit_mesh with onError and keepMode');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await mcpCall(B.client, 'status'));
			if (!(st.joined && !st.loading)) await sleep(1000);
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const ag = async (name, args) => json(await mcpCall(B.client, name, args));
		const mk2 = await ag('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Box', position: [0, 0.5, 0] }] });
		const box = mk2.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, box), (m) => m?.triangles === 12, 'premise: the host has the box', 20000);

		const r1 = await ag('edit_mesh', {
			object: box,
			onError: 'skip',
			ops: [
				{ op: 'extrude', select: { normal: 'top' }, distance: 0.5 },
				{ op: 'connect', select: { mode: 'vertices', indices: [0, 1, 2] } },
				{ op: 'extrude', select: { normal: 'bottom' }, distance: 0.25 }
			]
		});
		h.check(r1?.updated?.[0]?.ok === true && r1.skipped?.length === 1 && r1.skipped[0].op === 1, 'B1. onError "skip": op 1 skipped and named (' + short(r1?.skipped ?? r1) + ')');
		await h.eventually(() => mesh(C.page, box), (m) => m?.max?.[1] === 1 && m?.min?.[1] === -0.75, 'B1. both extrudes landed on the host (local top 1 m, bottom -0.75 m)', 20000);

		const p2 = await ag('edit_mesh', { object: box, select: [{ normal: 'top' }, { normal: 'bottom' }], ops: [] });
		h.check(p2?.picked?.count === 2, 'B2. a list of selects previews the union: top + bottom = 2 faces (' + short(p2?.picked?.count ?? p2) + ')');
		const p2o = await ag('edit_mesh', { object: box, select: { normal: 'top', outer: true }, ops: [] });
		h.check(p2o?.picked?.count === 1, 'B2. select {outer: true}: the one top face (' + short(p2o?.picked?.count ?? p2o) + ')');

		const mk3 = await ag('create_mesh', {
			name: 'Bent',
			position: [3, 0.5, 0],
			vertices: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
			faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]]
		});
		const bent = mk3?.created?.[0]?.uuid;
		// create_mesh orients every face outward, so the bad face is made the way a person makes one: flip it
		const flip = await ag('edit_mesh', { object: bent, select: { normal: 'right' }, ops: [{ op: 'flip' }] });
		h.check(flip?.updated?.[0]?.ok === true, 'premise: one face of the cube flipped (' + short(flip?.error ?? flip?.updated?.[0]?.ops) + ')');
		const f3 = await ag('edit_mesh', { object: bent, summary: true });
		const fl = f3?.summary?.faults?.flipped;
		h.check(fl?.count === 1 && fl.faces.length === 1 && /BAD FACES: 1 flipped/.test(String(f3?.summary?.say)), 'B3. summary names the one flipped face by index (' + short(f3?.summary?.faults ?? f3).slice(0, 160) + ')');
		const fix = await ag('edit_mesh', { object: bent, ops: [{ op: 'recalc_normals' }], summary: true });
		h.check(fix?.summary && !fix.summary.faults, 'B3. recalc_normals, then no faults (' + short(fix?.summary?.faults ?? fix?.error) + ')');

		const mk4 = await ag('create_mesh', { name: 'Sheet', position: [-3, 0.5, 0], vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]], subdivide: 1 });
		const sheet = mk4?.created?.[0]?.uuid;
		const f4 = sheet ? await ag('edit_mesh', { object: sheet, summary: true }) : null;
		h.check(f4?.summary?.counts?.vertices === 9 && f4.summary.counts.faces === 4, 'B4. an open quad subdivided once: 9 vertices, 4 faces (' + short(f4?.summary?.counts ?? mk4) + ')');

		const mk5 = await ag('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', params: [1, 64, 48], name: 'Ball', position: [0, 2, 3] }] });
		const ball = mk5.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, ball), (m) => m?.triangles > 5000, 'premise: the host has the dense ball', 20000);
		const before5 = await mesh(C.page, ball);
		const r5 = await ag('edit_mesh', { object: ball, ops: [{ op: 'subdivide_smooth', levels: 3 }], select: { all: true } });
		const err5 = String(r5?.error ?? r5?.updated?.[0]?.error ?? '');
		h.check(/would make about \d+ triangles; an edit syncs at most \d+/.test(err5), 'B5. subdivide_smooth over the budget is refused with the numbers (' + err5.slice(0, 160) + ')');
		await sleep(1500);
		h.check((await mesh(C.page, ball))?.triangles === before5.triangles, 'B5. and the ball is unchanged on the host');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
