// Roadmap 110 (110-mesh-session): edit_mesh {session} = the AI edits in the PERSON'S OWN Edit Mesh, and they watch.
// Part 1 runs through a REAL connector tab (the person's tab, against the fake relay, connectorFake.cjs): the scout's
// request for row 8 is one call, and while it runs the person's tab shows Edit Mesh open on the object, in Edges, with
// the ring lit and counted in the toolbox, BEFORE the bevel lands. Part 2 runs through the AGENT PACKAGE (a real MCP
// stdio client spawns tools/agent/src/cli.js mcp <link>): the local agent has no person at its tab, so session is a
// note there and the edit is made as before, on the host too.
//   1  the scout's call: edit_mesh {object, session: "keep", select: {mode: "edges", ring: "top"}, ops: [bevel 2 cm]}
//      on a 16-sided cylinder; seen in the tab mid-call (session, Edges tab, 16 edges lit) and after (the bevel, the
//      session still open, its counts = the mesh now)
//   2  the person's own pick: they pick a face in their tab; "keep" with no select extrudes THEIR face; select
//      {picked: true, grow: 1} reads it grown
//   3  vertices: the vertex session opens on the box (the toolbox's Vertices tab), the transform runs
//   4  close = Done: Edit Mesh leaves the tab; undo_last then takes the session back
//   5  refusals change nothing: Play, and Edit Mesh open on another object
//   6  the agent package: session is a note, the person's tab opens nothing, the edit lands on the host
//   8  (Q10 part 2) the agent's edit_mesh crosses the person's commits: both end on the person's mesh, the agent log has
//      one "lost its edit" line, undo_last is refused with words, the next edit_mesh answer carries `replaced` once
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-session-110.test.cjs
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
	console.error('SCRIPT FAILED: agent-mesh-session-110 passed its ' + CAP_MS / 60000 + ' min cap');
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
	const send = (tool, args = {}) => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		return id;
	};
	const call = async (tool, args = {}, timeout = 90000) => {
		const a = await relay.answer(send(tool, args), timeout);
		// a refused or failed call comes back as an error frame: read it as the tool's own {error, refused}
		if (a?.type === 'error') return { error: String(a.error?.message ?? ''), refused: a.error?.code === 'refused', code: a.error?.code };
		return a?.result ?? a;
	};
	// the debug hooks load faceEdit / meshEdit lazily: touch both once
	await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		await s.faceEdit?.loadKernelOps?.();
		void s.meshEdit?.editingObject;
	});

	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Cylinder', params: [0.5, 0.5, 1, 16], name: 'Can', position: [2, 0.5, 0] },
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [-1, 0.5, 0] }
		]
	});
	const [canId, boxId] = (made?.created ?? []).map((c) => c.uuid);
	h.check(!!canId && !!boxId, 'premise: a 16-sided cylinder and a 1 m box: ' + short(made).slice(0, 120));
	const can0 = await mesh(page, canId);
	h.check(can0?.triangles === 64 && can0.max[1] === 0.5, 'premise: the cylinder has 64 triangles, top at 0.5 (' + short(can0) + ')');

	console.log('\n=== 1. the scout\'s call, row 8: "edit the top ring of this cylinder in my Edit Mesh while I watch" ===');
	const id1 = send('edit_mesh', { verbose: true, object: canId, session: 'keep', select: { mode: 'edges', ring: 'top' }, ops: [{ op: 'bevel', width: 0.02 }] });
	// mid-call: the person's tab, before the bevel lands
	let seen = null;
	for (let i = 0; i < 60 && !seen; i++) {
		const t = await tab(page);
		const m = await mesh(page, canId);
		if (t.face === canId && t.edges === 16 && m?.triangles === 64) seen = { ...t, triangles: m.triangles };
		else await sleep(25);
	}
	h.check(!!seen, '1. mid-call, before the bevel: Edit Mesh is open on the cylinder in the person\'s tab with 16 edges lit (' + short(seen ?? (await tab(page))) + ')');
	h.check(seen?.submode === 'edges' && seen.tabs.edges === true && seen.tabs.faces === false, '1. ...the toolbox shows the Edges tab, as if they had pressed it');
	h.check(seen?.edgeCount === '16 edges', '1. ...and counts the ring the way it counts their own pick: ' + short(seen?.edgeCount));
	const r1 = (await relay.answer(id1, 90000))?.result;
	h.check(r1?.updated?.[0]?.ok === true && r1.updated[0].ops?.[0]?.edges === 16, '1. one call, done: the bevel ran on the 16 edges (' + short(r1?.updated ?? r1).slice(0, 160) + ')');
	const can1 = await mesh(page, canId);
	h.check(can1?.triangles > 64 && can1.max[1] === 0.5, '1. the mesh in the tab is bevelled and keeps its height (' + short(can1) + ')');
	h.check(r1?.session?.open === true && r1.session.object === canId && r1.session.mode === 'edges', '1. the answer says the session is open, on the cylinder, in edges (' + short(r1?.session && { open: r1.session.open, mode: r1.session.mode }) + ')');
	h.check(!!r1?.changed?.counts && r1.session?.counts?.faces === r1.changed.counts.after.faces, '1. its counts are the mesh as it is now (session.counts.faces = changed.counts.after.faces = ' + r1?.changed?.counts?.after?.faces + ')');
	const after1 = await tab(page);
	h.check(after1.face === canId, '1. Edit Mesh stays open in the tab after the call (keep)');
	const ui1 = await call('ui_state', {});
	h.check(ui1?.editing?.object?.uuid === canId && ui1.editing.mode === 'edges', '1. ui_state.editing reads the same session back: ' + short(ui1?.editing && { mode: ui1.editing.mode, count: ui1.editing.picked?.count }));

	console.log('\n=== 2. the person\'s own pick ===');
	// the person leaves the cylinder (Done) and picks the box's top face in THEIR tab
	await call('edit_mesh', { object: canId, session: 'close' });
	const box0 = await mesh(page, boxId);
	await page.evaluate((u) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.enterFaceEdit(u);
		fe.setFaceSubmode('faces'); // the person presses Faces (the last session was left in Edges)
	}, boxId);
	const topTri = await page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByProperty('uuid', u);
		const t = s.faceEdit.readTriangles(o.geometry);
		return t.findIndex((tri) => tri.every((v) => v.y > 0.49));
	}, boxId);
	await page.evaluate((ti) => window.__tp.test.v1.faceEdit.pickFaceUnit(ti), topTri);
	const picked = await tab(page);
	h.check(picked.face === boxId && picked.tris === 2, 'premise: the person has Edit Mesh open on the box with its top face picked (' + short(picked) + ')');
	const r2 = await call('edit_mesh', { object: boxId, session: 'keep', ops: [{ op: 'extrude', distance: 0.5 }] });
	const box2 = await mesh(page, boxId);
	h.check(r2?.updated?.[0]?.ops?.[0]?.faces === 1 && box2?.max[1] === Math.round((box0.max[1] + 0.5) * 1000) / 1000, '2. "keep" with no select extrudes THEIR face: the box is 0.5 m taller (' + short(box2) + ', ' + short(r2?.updated?.[0]?.ops ?? r2) + ')');
	const g2 = await call('edit_mesh', { object: boxId, session: 'keep', select: { picked: true, grow: 1 }, ops: [] });
	h.check(g2?.picked?.count === 5 && (await tab(page)).tris === 10, '2. select {picked: true, grow: 1}: the extruded cap and the four walls, lit in the tab (' + short(g2?.picked?.summary ?? g2) + ')');

	console.log('\n=== 3. vertices ===');
	// owner Q26 (6 Dec): keepMode is on by default; this row checks the switch to the vertex session, so it opts out
	const r3 = await call('edit_mesh', { object: boxId, session: 'open', keepMode: false, select: { mode: 'vertices', box: { min: [-1, 0.9, -1], max: [1, 1.1, 1] } }, ops: [{ op: 'transform', scale: 0.5 }] });
	const t3 = await tab(page);
	h.check(t3.vertex === boxId && t3.face === null && t3.tabs.vertices === true, '3. the vertex session is open on the box, the toolbox on its Vertices tab (' + short(t3) + ')');
	h.check(r3?.updated?.[0]?.ok === true && r3.updated[0].ops?.[0]?.vertices === 4 && r3.session?.mode === 'vertices', '3. the transform ran on the cap\'s 4 corners and the answer says vertices (' + short(r3?.session ? { mode: r3.session.mode, count: r3.session.picked?.count } : r3) + ')');

	console.log('\n=== 4. close = Done; undo_last ===');
	const r4 = await call('edit_mesh', { object: boxId, session: 'close' });
	const t4 = await tab(page);
	h.check(r4?.session?.open === false && t4.face === null && t4.vertex === null, '4. close: Edit Mesh has left the person\'s tab (' + short(t4) + ')');
	h.check(!(await page.evaluate(() => !!document.querySelector('#mesh-mode-faces'))), '4. ...and the toolbox with it');
	const u4 = await call('undo_last', {});
	const box4 = await mesh(page, boxId);
	h.check(box4?.triangles === box0.triangles && box4.max[1] === box0.max[1], '4. undo_last takes the session back whole: the box as it was (' + short(box4) + ', ' + short(u4).slice(0, 100) + ')');

	console.log('\n=== 5. refusals change nothing ===');
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	const r5 = await call('edit_mesh', { object: boxId, session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
	const box5 = await mesh(page, boxId);
	h.check(r5?.refused === true && /playing/.test(String(r5.error)) && box5.max[1] === box0.max[1] && (await tab(page)).face === null, '5. in Play: refused, nothing opened, nothing changed (' + short(r5?.error) + ')');
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(null));
	await page.evaluate((u) => window.__tp.test.v1.faceEdit.enterFaceEdit(u), canId); // the person works on the cylinder
	const r5b = await call('edit_mesh', { object: boxId, session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
	const t5 = await tab(page);
	h.check(r5b?.refused === true && /another object \(Can\)/.test(String(r5b.error)) && t5.face === canId && (await mesh(page, boxId)).max[1] === box0.max[1], '5. their Edit Mesh on another object is left alone, nothing changed (' + short(r5b?.error) + ')');
	await page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());

	console.log('\n=== 6. the agent package: no person at the agent\'s tab ===');
	const C = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + C.id], () => changed++);
	try {
		await h.approveButton(C.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		const tool = (await B.client.listTools()).tools.find((t) => t.name === 'edit_mesh');
		h.check(JSON.stringify(tool?.inputSchema?.properties?.session?.enum) === JSON.stringify(['open', 'keep', 'close']), '6. the agent package lists edit_mesh with session');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await mcpCall(B.client, 'status'));
			if (!(st.joined && !st.loading)) await sleep(1000);
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const madeC = json(await mcpCall(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Box', position: [0, 0.5, 0] }] }));
		const cId = madeC.created?.[0]?.uuid;
		await h.eventually(() => mesh(C.page, cId), (m) => m?.triangles === 12, 'premise: the host has the box', 20000);
		const r6 = json(await mcpCall(B.client, 'edit_mesh', { object: cId, session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.5 }] }));
		h.check(r6?.updated?.[0]?.ok === true && /only in the person's own tab/.test(String(r6.note)) && r6.session === undefined, '6. one call: the edit is made and the answer says session works only in the person\'s tab (' + short(r6?.note) + ')');
		await h.eventually(() => mesh(C.page, cId), (m) => m?.max?.[1] === 1, '6. the extrude landed on the host (top at 1 m)', 20000);
		const tC = await C.page.evaluate(() => {
			let v;
			window.__tp.test.v1.faceEdit?.faceEditObject?.subscribe((x) => (v = x))();
			return v ?? null;
		});
		h.check(tC === null, '6. and nobody\'s Edit Mesh was opened by it (the host\'s tab: none)');

		console.log('\n=== 7. the person changed the mesh after the agent\'s step: undo_last is refused with words ===');
		// the person at the host moves the whole box 1 m along x (a snapshot commit: one meshgeo to the agent's page)
		await C.page.evaluate((u) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const before = Array.from(g.getObjectByProperty('uuid', u).geometry.attributes.position.array);
			const after = before.slice();
			for (let i = 0; i < after.length; i += 3) after[i] += 1;
			s.faceEdit.commitMeshGeoSnapshot(u, before, after);
		}, cId);
		const moved = await mesh(C.page, cId);
		h.check(moved?.min?.[0] === 0.5 && moved.max[1] === 1, 'premise: the person moved the extruded box (' + short(moved) + ')');
		await sleep(3000); // the agent's page has no read hook here: give the meshgeo time to land
		const u7 = json(await mcpCall(B.client, 'undo_last', {}));
		// a connected AI's own steps are guarded one level up (the "someone changed these since" check names who and
		// what); the Q10 words are what a step gets when that guard does not see it (undo_last press, unit-tested)
		h.check(/not undone: someone changed these since|skipped: someone else changed this mesh/.test(String(u7?.error)) && !u7.undone?.length, '7. undo_last is refused with words, nothing undone (' + short(u7) + ')');
		await sleep(1500);
		const kept = await mesh(C.page, cId);
		h.check(kept?.min?.[0] === 0.5 && kept.max[1] === 1, '7. ...and the person\'s edit (and the extrude under it) is still there (' + short(kept) + ')');

		console.log('\n=== 8. Q10 part 2: the agent\'s edit_mesh and the person\'s commits at the same moment ===');
		// the person's commits are held on the wire until the agent's own commit has reached the host (and was dropped
		// there as the older one): the agent's page then gets them late, as in a real crossing. Two of them, so the
		// agent's edit is the replaced one whichever peer id is lower.
		const pre8 = await mesh(C.page, cId);
		await C.page.evaluate(async (u) => {
			const s = window.__tp.test.v1;
			const rv = await import('/src/lib/meshGeoApply.js');
			let p;
			s.peers.subscribe((v) => (p = v))();
			const q = (window.__q10 = { held: [], stale0: rv.meshRevStats().stale, freed: 0 });
			const raw = p.sendTo;
			p.sendTo = function (peerId, conn, payload) {
				if (!q.freed && payload?.type === 'meshgeo' && payload.uuid === u) return void q.held.push([peerId, conn, payload]);
				return raw.call(this, peerId, conn, payload);
			};
			const timer = setInterval(() => {
				if (rv.meshRevStats().stale === q.stale0) return;
				clearInterval(timer);
				q.freed = q.held.length;
				p.sendTo = raw;
				for (const a of q.held.splice(0)) raw.call(p, ...a);
			}, 20);
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			for (let k = 0; k < 2; k++) {
				const before = Array.from(g.getObjectByProperty('uuid', u).geometry.attributes.position.array);
				const after = before.slice();
				for (let i = 0; i < after.length; i += 3) after[i] += 1;
				s.faceEdit.commitMeshGeoSnapshot(u, before, after);
			}
		}, cId);
		const person8 = await mesh(C.page, cId);
		h.check(person8?.min?.[0] === pre8.min[0] + 2 && person8.triangles === pre8.triangles, 'premise: the person moved the box twice, both commits held from the agent (' + short(person8?.min) + ')');
		const r8 = json(await mcpCall(B.client, 'edit_mesh', { object: cId, select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.25 }] }));
		h.check(r8?.updated?.[0]?.ok === true && r8.updated[0].trianglesBefore === pre8.triangles && r8.replaced === undefined, '8. the agent\'s edit_mesh was made on the mesh it held (' + short(r8?.updated?.[0]?.triangles) + ' triangles), nothing to report yet');
		await h.eventually(() => C.page.evaluate(() => window.__q10.freed), (n) => n === 2, '8. the host dropped the agent\'s older commit and its two held commits went out (premise)', 30000);
		const lineOf = () =>
			C.page.evaluate(async () => {
				const { agentLog } = await import('/src/lib/agentLog.js');
				let log;
				agentLog.subscribe((v) => (log = v))();
				return (log ?? []).filter((e) => /^lost its edit of the mesh/.test(String(e.text))).map((e) => ({ text: e.text, ok: e.ok, undoable: e.undoable, tool: e.tool }));
			});
		await h.eventually(lineOf, (rows) => rows.length === 1, '8. the agent log has ONE line saying its edit was replaced', 30000);
		const line8 = (await lineOf())[0];
		h.check(/^lost its edit of the mesh of Box: .+ changed it at the same moment, and that edit is kept$/.test(String(line8?.text)) && line8.ok === false && line8.undoable === false && line8.tool === 'edit_mesh', '8. ...with the words, not undoable (' + short(line8) + ')');
		const host8 = await mesh(C.page, cId);
		h.check(host8?.min?.[0] === person8.min[0] && host8.max[1] === person8.max[1] && host8.triangles === person8.triangles, '8. the host keeps the person\'s mesh (' + short(host8) + ')');
		const u8 = json(await mcpCall(B.client, 'undo_last', {}));
		h.check(/not undone: someone changed these since|skipped: someone else changed this mesh/.test(String(u8?.error)) && !u8.undone?.length, '8. undo_last of the replaced edit is refused with words, nothing undone (' + short(u8) + ')');
		const r8b = json(await mcpCall(B.client, 'edit_mesh', { object: cId, select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.25 }] }));
		h.check(r8b?.updated?.[0]?.ok === true && r8b.updated[0].trianglesBefore === person8.triangles, '8. the agent\'s next edit_mesh works on the person\'s mesh: both ended the same (' + short(r8b?.updated?.[0]?.trianglesBefore) + ' triangles before)');
		h.check(/changed this mesh at the same moment: their edit is kept, yours was replaced\. That was the edit before this one/.test(String(r8b?.replaced)), '8. ...and its answer says the edit before it was replaced (' + short(r8b?.replaced) + ')');
		await h.eventually(() => mesh(C.page, cId), (m) => m?.max?.[1] === person8.max[1] + 0.25 && m.min[0] === person8.min[0], '8. ...that edit lands on the host, on the person\'s moved box', 20000);
		const r8c = json(await mcpCall(B.client, 'edit_mesh', { object: cId, select: { normal: 'top' }, ops: [{ op: 'inset', amount: 0.1 }] }));
		h.check(r8c?.updated?.[0]?.ok === true && r8c.replaced === undefined, '8. the note is said once: the call after has none (' + short(r8c?.replaced) + ')');
		h.check((await lineOf()).length === 1, '8. ...and the log still has the one line');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
