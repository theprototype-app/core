// mesh-tools-tail (6 Dec): the Edit Mesh tools the AI was owed, end to end: duplicate, separate, knife, redo.
// Part A through a REAL connector tab (the person's tab, fake relay): knife / duplicate while their Edit Mesh is open,
//   their own Undo / Redo over each; separate, then undo_last and undo_last {redo: true}; their one Ctrl+Z.
// Part B through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>): the host is the
//   peer that sees each edit, each undo_last and each redo.
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-tools-tail.test.cjs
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
	console.error('SCRIPT FAILED: agent-mesh-tools-tail passed its ' + CAP_MS / 60000 + ' min cap');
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
/** is the object in the page's scene @param {any} page @param {string} uuid */
const has = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return !!g?.getObjectByProperty('uuid', u);
	}, uuid);
const TOP_LINE = [[-0.2, 0.5, -0.8], [0.2, 0.5, 0.8]];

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

	console.log('\n=== A1. the connector cuts with the knife while the person\'s Edit Mesh is open; their Undo / Redo step over it ===');
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [0, 0.5, 0] }] });
	const crate = made?.created?.[0]?.uuid;
	h.check(!!crate, 'premise: a crate (' + short(made).slice(0, 120) + ')');
	const open = await call('edit_mesh', { object: crate, session: 'open', select: { normal: 'top' }, ops: [] });
	h.check(open?.session?.open === true && (await tab(page)).face === crate, 'premise: the person\'s Edit Mesh is open on the crate (' + short(open?.session && { open: open.session.open, mode: open.session.mode }) + ')');
	const k = await call('edit_mesh', { object: crate, session: 'keep', ops: [{ op: 'knife', points: TOP_LINE }] });
	const mk = await mesh(page, crate);
	h.check(k?.updated?.[0]?.ok === true && mk?.triangles > 12 && mk.max[1] === 0.5 && mk.min[1] === -0.5, 'A1. the knife cut new edges, nothing removed (' + short(k?.error ?? k?.updated?.[0]?.ops) + ' ' + short(mk) + ')');
	h.check((await tab(page)).face === crate, 'A1. their Edit Mesh is still open on the crate');
	await page.locator('#mesh-undo').click();
	await h.eventually(() => mesh(page, crate), (m) => m?.triangles === 12, 'A1. the person\'s Undo (#mesh-undo) takes the cut back: 12 triangles', 15000);
	await page.locator('#mesh-redo').click();
	await h.eventually(() => mesh(page, crate), (m) => m?.triangles === mk.triangles, 'A1. their Redo (#mesh-redo) brings it back: ' + mk.triangles + ' triangles', 15000);

	console.log('\n=== A2. duplicate {distance}: the copy stands off its source; Undo / Redo over it ===');
	const d = await call('edit_mesh', { object: crate, session: 'keep', select: { normal: 'right' }, ops: [{ op: 'duplicate', distance: 0.5 }] });
	const md = await mesh(page, crate);
	h.check(d?.updated?.[0]?.ok === true && md?.triangles === mk.triangles + 2 && md.max[0] === 1, 'A2. two more triangles, 0.5 m out to the right (' + short(d?.error ?? md) + ')');
	await page.locator('#mesh-undo').click();
	await h.eventually(() => mesh(page, crate), (m) => m?.triangles === mk.triangles && m.max[0] === 0.5, 'A2. Undo takes the copy back', 15000);
	await page.locator('#mesh-redo').click();
	await h.eventually(() => mesh(page, crate), (m) => m?.triangles === md.triangles && m.max[0] === 1, 'A2. Redo brings the copy back', 15000);

	console.log('\n=== A3. separate: a new object; the connector\'s undo_last takes both halves back, {redo: true} brings both again ===');
	const s = await call('edit_mesh', { object: crate, session: 'close', select: { normal: 'bottom' }, ops: [{ op: 'separate' }] });
	const piece = s?.updated?.[0]?.ops?.[0]?.created?.uuid;
	const ms = await mesh(page, crate);
	const mp = piece ? await mesh(page, piece) : null;
	h.check(!!piece && mp?.triangles > 0 && ms?.triangles === md.triangles - mp.triangles, 'A3. the bottom is a new object, the crate lost those triangles (' + short(s?.error ?? { piece: mp, crate: ms }) + ')');
	h.check((s?.changed?.objects ?? []).some((o) => o.uuid === piece), 'A3. changed names the new object');
	const u = await call('undo_last', {});
	// Done sealed their Edit Mesh session into this call's step: one undo is the whole session (the knife and the copy too)
	h.check(u?.count === 1 && !(await has(page, piece)) && (await mesh(page, crate))?.triangles === 12, 'A3. ONE undo_last: the piece is gone and the crate is as it was before the session, 12 triangles (' + short(u?.error ?? u?.undone) + ' ' + short(await mesh(page, crate)) + ')');
	const r = await call('undo_last', { redo: true });
	h.check(r?.count === 1 && r.redone?.[0]?.tool === 'edit_mesh', 'A3. undo_last {redo: true} answers what it brought back (' + short(r?.error ?? r?.redone ?? r) + ')');
	// the piece comes back through the object loader: a beat after the answer
	await h.eventually(async () => ({ piece: await has(page, piece), m: await mesh(page, crate) }), (x) => x.piece === true && x.m?.triangles === ms.triangles && x.m.max[0] === 1, 'A3. the piece is back and the crate is as the call left it: ' + ms.triangles + ' triangles, the copy 0.5 m out (was: the redo left the separated faces on it)', 15000);
	const none = await call('undo_last', { redo: true });
	h.check(Array.isArray(none?.redone) && none.redone.length === 0 && !none.error, 'A3. a second redo has nothing to bring back and says so (' + short(none?.note ?? none) + ')');
	await page.keyboard.press('Escape');
	await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
	await page.keyboard.press('ControlOrMeta+z');
	await h.eventually(async () => ({ piece: await has(page, piece), m: await mesh(page, crate) }), (x) => x.piece === false && x.m?.triangles === 12, 'A3. the person\'s ONE Ctrl+Z takes the redone step back, both halves', 15000);

	console.log('\n=== B. the agent package: the host is the peer that sees each edit ===');
	const C = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + C.id], () => changed++);
	try {
		await h.approveButton(C.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const em = tools.find((t) => t.name === 'edit_mesh');
		const ul = tools.find((t) => t.name === 'undo_last');
		const opProps = em?.inputSchema?.properties?.ops?.items?.properties;
		h.check(!!opProps?.points && ['duplicate', 'separate', 'knife'].every((n) => (opProps?.op?.enum ?? []).includes(n)), 'B0. the agent package lists edit_mesh with duplicate / separate / knife and points (' + short(Object.keys(opProps ?? {})).slice(0, 80) + ')');
		h.check(ul?.inputSchema?.properties?.redo?.type === 'boolean', 'B0. and undo_last with redo');
		h.check(opProps?.only_selected?.type === 'boolean', 'B0. and the knife\'s only_selected (mesh-knife-picked)');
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

		const b1 = await ag('edit_mesh', { object: box, select: { normal: 'top' }, ops: [{ op: 'duplicate', distance: 0.25 }, { op: 'move', distance: 0.25 }] });
		h.check(b1?.updated?.[0]?.ok === true && b1.changed?.counts?.after?.triangles === 14, 'B1. duplicate then move: 14 triangles in the answer (' + short(b1?.error ?? b1?.changed?.counts?.after) + ')');
		await h.eventually(() => mesh(C.page, box), (m) => m?.triangles === 14 && m.max[1] === 1, 'B1. the host sees the copy 0.5 m above the top (the move took only the copy)', 20000);
		const u1 = await ag('undo_last', {});
		h.check(u1?.count === 1, 'B1. undo_last took the call back (' + short(u1?.error ?? u1?.undone) + ')');
		await h.eventually(() => mesh(C.page, box), (m) => m?.triangles === 12 && m.max[1] === 0.5, 'B1. the host has the plain box again', 20000);
		const r1 = await ag('undo_last', { redo: true });
		h.check(r1?.count === 1 && r1.redone?.[0]?.tool === 'edit_mesh', 'B1. undo_last {redo: true} brought it back (' + short(r1?.error ?? r1?.redone ?? r1) + ')');
		await h.eventually(() => mesh(C.page, box), (m) => m?.triangles === 14 && m.max[1] === 1, 'B1. the host sees the copy again after the redo', 20000);

		const b2 = await ag('edit_mesh', { object: box, select: { normal: 'bottom' }, ops: [{ op: 'separate' }] });
		const part = b2?.updated?.[0]?.ops?.[0]?.created?.uuid;
		h.check(!!part && /a new object/.test(String(b2?.updated?.[0]?.ops?.[0]?.note)), 'B2. separate answers created {uuid, name} (' + short(b2?.error ?? b2?.updated?.[0]?.ops?.[0]) + ')');
		await h.eventually(async () => ({ p: part ? await mesh(C.page, part) : null, b: await mesh(C.page, box) }), (x) => x.p?.triangles === 2 && x.b?.triangles === 12, 'B2. the host has the piece (2 triangles) and the box without them (12)', 20000);
		const u2 = await ag('undo_last', {});
		h.check(u2?.count === 1, 'B2. ONE undo_last (' + short(u2?.error ?? u2?.undone) + ')');
		await h.eventually(async () => ({ p: await has(C.page, part), b: await mesh(C.page, box) }), (x) => x.p === false && x.b?.triangles === 14, 'B2. on the host the piece is gone and the box has its faces', 20000);
		const r2 = await ag('undo_last', { redo: true });
		h.check(r2?.count === 1, 'B2. undo_last {redo: true} (' + short(r2?.error ?? r2?.redone ?? r2) + ')');
		await h.eventually(async () => ({ p: await has(C.page, part), b: await mesh(C.page, box) }), (x) => x.p === true && x.b?.triangles === 12, 'B2. on the host both halves are back', 20000);

		const mk3 = await ag('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Slab', position: [3, 0.5, 0] }] });
		const slab = mk3.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, slab), (m) => m?.triangles === 12, 'premise: the host has the slab', 20000);
		const bad = await ag('edit_mesh', { object: slab, ops: [{ op: 'knife', points: [[0, 0, 0], [1, 0, 0]] }] });
		h.check(/knife: give along/.test(String(bad?.error)), 'B3. a line that does not say its direction is refused, asking for along (' + String(bad?.error).slice(0, 120) + ')');
		const b3 = await ag('edit_mesh', { object: slab, ops: [{ op: 'knife', points: TOP_LINE }] });
		const n3 = b3?.changed?.counts?.after?.triangles;
		h.check(b3?.updated?.[0]?.ok === true && n3 > 12, 'B3. knife along a line on the top (no select, no along): ' + n3 + ' triangles (' + short(b3?.error ?? b3?.updated?.[0]?.ops?.[0]?.note) + ')');
		await h.eventually(() => mesh(C.page, slab), (m) => m?.triangles === n3 && m.max[1] === 0.5 && m.min[1] === -0.5, 'B3. the host has the same ' + n3 + ' triangles, the same box', 20000);
		// mesh-knife-picked: the same line on the same box, limited to the top: fewer triangles than B3's cut through
		// (B3 = the counterfactual), and the answer says so
		const mk4 = await ag('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Lid', position: [5, 0.5, 0] }] });
		const lid = mk4.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, lid), (m) => m?.triangles === 12, 'premise: the host has the lid', 20000);
		const b4 = await ag('edit_mesh', { object: lid, ops: [{ op: 'knife', select: { normal: 'top' }, points: TOP_LINE }] });
		const n4 = b4?.changed?.counts?.after?.triangles;
		const note4 = b4?.updated?.[0]?.ops?.[0]?.note;
		h.check(b4?.updated?.[0]?.ok === true && /picked faces only/.test(String(note4)) && n4 > 12 && n4 < n3, 'B4. knife with its own select cuts the top alone: ' + n4 + ' triangles, under the ' + n3 + ' of the cut through (' + short(b4?.error ?? note4) + ')');
		await h.eventually(() => mesh(C.page, lid), (m) => m?.triangles === n4 && m.max[1] === 0.5 && m.min[1] === -0.5, 'B4. the host has the same ' + n4 + ' triangles, the same box', 20000);
		const b5 = await ag('edit_mesh', { object: lid, ops: [{ op: 'knife', select: { normal: 'bottom' }, only_selected: false, points: [[-0.3, -0.5, -0.8], [0.3, -0.5, 0.8]] }] });
		const n5 = b5?.changed?.counts?.after?.triangles;
		h.check(b5?.updated?.[0]?.ok === true && !/picked faces only/.test(String(b5?.updated?.[0]?.ops?.[0]?.note)) && n5 > n4, 'B5. only_selected: false cuts all the line crosses, select or not: ' + n4 + ' -> ' + n5 + ' triangles (' + short(b5?.error ?? b5?.updated?.[0]?.ops?.[0]?.note) + ')');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
