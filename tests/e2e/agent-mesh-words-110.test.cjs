// Roadmap 110 (110-mesh-words): edit_mesh's edges mode, selection by words, the transform op and the loop cut around an
// axis, END TO END through the agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the
// host approves, and every result is read back on the HOST page (a second peer), where it has to be true.
// The three requests are the parity scout's own (mac-ai-parity-scout, requests 1, 6 and 7): one edit_mesh call each,
// done in one try, no workaround.
//   1  edit_mesh is listed with the edges mode and the new ops, schema verbatim from the host's registry
//   2  request 1, "bevel the top edges of this box": the scout's first call word for word. On the host the box keeps
//      its size (the face bevel made it 10 cm taller) and has the strips; `changed` says so without a picture
//   3  request 6, "select the top ring of edges on this cylinder and bevel it 2 cm": the pick read back as data (16
//      edges, one closed loop), then the scout's call; on the host the wall's top is 2 cm lower
//   4  request 7, "add three loop cuts around the arm and pull the middle one out": one call, two ops; on the host
//      three closed rings and the middle one 1.5 times as wide
//   5  one call = one undo step on the host (undo_last), and a wrong mode changes nothing
// Run: e2e-slot --dev <tree> 8052 -- node tests/e2e/agent-mesh-words-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one mesh: its welded points, triangles, bounds, and whether it is closed
 * @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o?.geometry) return null;
		const pos = o.geometry.attributes.position;
		const index = o.geometry.index;
		const count = index ? index.count : pos.count;
		const at = (/** @type {number} */ i) => (index ? index.getX(i) : i);
		const key = (/** @type {number} */ i) => Math.round(pos.getX(i) * 1e4) + ',' + Math.round(pos.getY(i) * 1e4) + ',' + Math.round(pos.getZ(i) * 1e4);
		/** @type {Map<string, number[]>} */
		const points = new Map();
		/** @type {Map<string, number>} */
		const use = new Map();
		const min = [Infinity, Infinity, Infinity];
		const max = [-Infinity, -Infinity, -Infinity];
		for (let t = 0; t < count; t += 3) {
			const k = [key(at(t)), key(at(t + 1)), key(at(t + 2))];
			for (let c = 0; c < 3; c++) {
				const i = at(t + c);
				const p = [pos.getX(i), pos.getY(i), pos.getZ(i)];
				points.set(k[c], p);
				for (let a = 0; a < 3; a++) {
					min[a] = Math.min(min[a], p[a]);
					max[a] = Math.max(max[a], p[a]);
				}
				const e = k[c] < k[(c + 1) % 3] ? k[c] + '|' + k[(c + 1) % 3] : k[(c + 1) % 3] + '|' + k[c];
				use.set(e, (use.get(e) ?? 0) + 1);
			}
		}
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		return { triangles: count / 3, points: [...points.values()].map((p) => p.map(r)), min: min.map(r), max: max.map(r), open: [...use.values()].filter((n) => n !== 2).length };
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
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-mesh-words-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const tool = tools.find((t) => t.name === 'edit_mesh');
		const hostSchema = await A.page.evaluate(() => {
			const t = window.__tp.test.v1.aiTools.getAiTools().find((x) => (x.function || x).name === 'edit_mesh');
			return JSON.stringify((t.function || t).parameters);
		});
		h.check(JSON.stringify(tool?.inputSchema) === hostSchema, '1. edit_mesh schema = the host registry, verbatim');
		h.check(same(tool?.inputSchema?.properties?.select?.properties?.mode?.enum, ['faces', 'vertices', 'edges']), '1. select.mode lists edges');
		const opEnum = tool?.inputSchema?.properties?.ops?.items?.properties?.op?.enum ?? [];
		h.check(['transform', 'slide', 'fill', 'dissolve', 'bevel', 'loop_cut'].every((o) => opEnum.includes(o)), '1. the ops list transform, slide, fill beside the old ones');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		const made = json(
			await call(B.client, 'create_objects', {
				objects: [
					{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Box', position: [0, 0.5, 0] },
					{ kind: 'primitive', primitive: 'Cylinder', params: [0.5, 0.5, 1, 16], name: 'Cylinder', position: [3, 0.5, 0] },
					{ kind: 'primitive', primitive: 'Box', params: [1, 0.2, 0.2], name: 'Arm', position: [-3, 1, 0] }
				]
			})
		);
		const [boxId, cylId, armId] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!boxId && !!cylId && !!armId, 'premise: a 1 m box, a 16-sided cylinder and an arm 1 x 0.2 x 0.2 were made: ' + short(made).slice(0, 120));
		await h.eventually(() => onHost(A.page, armId), (o) => o?.triangles === 12 && same(o.max, [0.5, 0.1, 0.1]), 'premise: the host has the arm, 12 triangles, long in x', 20000);
		await h.eventually(() => onHost(A.page, cylId), (o) => o?.triangles === 64 && o.open === 0, 'premise: the host has the cylinder, 64 triangles, closed', 20000);

		console.log('\n=== 2. request 1: "bevel the top edges of this box" ===');
		const r1 = json(await call(B.client, 'edit_mesh', { object: boxId, select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'bevel', width: 0.1, segments: 2 }], verbose: true }));
		const op1 = r1.updated?.[0]?.ops?.[0];
		h.check(op1?.op === 'bevel' && op1.edges === 4 && op1.note === 'bevelled 4 edges in 2 segments', '2. one call, in one try: 4 EDGES bevelled in 2 segments (it used to answer "faces": 1): ' + short(r1.error ?? op1));
		h.check(same(r1.changed?.counts, { before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } }), '2. changed.counts: 6 faces / 8 vertices / 12 triangles before, 14 / 16 / 28 after: ' + short(r1.changed?.counts));
		h.check(same(r1.changed?.bounds?.before, r1.changed?.bounds?.after) && same(r1.changed?.bounds?.after, { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }), '2. changed.bounds (world): the box kept its size, 1 m tall on the ground: ' + short(r1.changed?.bounds?.after));
		await h.eventually(() => onHost(A.page, boxId), (o) => o?.triangles === 28, '2. the host has the bevelled box (28 triangles)', 20000);
		const box = await onHost(A.page, boxId);
		h.check(box && box.open === 0 && same(box.min, [-0.5, -0.5, -0.5]) && same(box.max, [0.5, 0.5, 0.5]), '2. on the host: closed, and not a millimetre taller: ' + short(box && { open: box.open, min: box.min, max: box.max }));
		const topRim = box ? Math.max(...box.points.filter((/** @type {number[]} */ p) => p[1] === 0.5).map((/** @type {number[]} */ p) => Math.abs(p[0]))) : 0;
		const wallTop = box ? Math.max(...box.points.filter((/** @type {number[]} */ p) => Math.abs(p[0]) === 0.5).map((/** @type {number[]} */ p) => p[1])) : 0;
		h.check(topRim === 0.4 && wallTop === 0.4, '2. on the host: the top face is 10 cm in from every side and the walls end 10 cm lower (top rim ' + topRim + ', wall top ' + wallTop + ')');

		console.log('\n=== 3. request 6: "select the top ring of edges on this cylinder and bevel it 2 cm" ===');
		const pick = json(await call(B.client, 'edit_mesh', { object: cylId, select: { mode: 'edges', ring: 'top' }, ops: [] }));
		h.check(pick.picked?.mode === 'edges' && pick.picked.count === 16 && pick.picked.items?.length === 16 && pick.picked.more === 0, '3. the pick as data: 16 edges, listed (it used to be refused: "give indices, normal, box, slot or all"): ' + short(pick.error ?? pick.picked?.summary));
		h.check(pick.picked?.loops?.length === 1 && pick.picked.loops[0].closed === true && pick.picked.loops[0].edges === 16 && same(pick.picked.loops[0].center, [0, 0.5, 0]), '3. the pick holds ONE closed loop of 16 edges, centred on the top: ' + short(pick.picked?.loops));
		h.check(same(pick.picked?.worldBounds, { min: [2.5, 1, -0.5], max: [3.5, 1, 0.5] }), '3. its world bounds: the rim at 1 m, around x = 3: ' + short(pick.picked?.worldBounds));
		const r6 = json(await call(B.client, 'edit_mesh', { verbose: true, object: cylId, select: { mode: 'edges', ring: 'top' }, ops: [{ op: 'bevel', width: 0.02 }] }));
		const op6 = r6.updated?.[0]?.ops?.[0];
		h.check(op6?.op === 'bevel' && op6.edges === 16 && op6.note === 'bevelled 16 edges in 1 segment', '3. one call, in one try: the 16 rim edges bevelled: ' + short(r6.error ?? op6));
		h.check(same(r6.changed?.bounds?.before, r6.changed?.bounds?.after), '3. changed.bounds: the cylinder kept its size');
		await h.eventually(() => onHost(A.page, cylId), (o) => o && o.triangles > 64, '3. the host has the bevelled cylinder', 20000);
		const cyl = await onHost(A.page, cylId);
		const wall = cyl ? Math.max(...cyl.points.filter((/** @type {number[]} */ p) => Math.hypot(p[0], p[2]) > 0.4995).map((/** @type {number[]} */ p) => p[1])) : 0;
		const cap = cyl ? Math.max(...cyl.points.filter((/** @type {number[]} */ p) => p[1] === 0.5).map((/** @type {number[]} */ p) => Math.hypot(p[0], p[2]))) : 0;
		h.check(cyl && cyl.open === 0 && wall === 0.48 && cap > 0.47 && cap < 0.485, '3. on the host: closed, the wall\'s top 2 cm lower (' + wall + '), the cap\'s rim about 2 cm in (' + Math.round(cap * 1000) / 1000 + ')');

		console.log('\n=== 4. request 7: "add three loop cuts around the arm and pull the middle one out" ===');
		const r7 = json(await call(B.client, 'edit_mesh', { verbose: true, object: armId, ops: [{ op: 'loop_cut', around: 'x', cuts: 3 }, { op: 'transform', select: { mode: 'edges', newLoop: 1 }, scale: [1, 1.5, 1.5] }] }));
		const ops7 = r7.updated?.[0]?.ops ?? [];
		h.check(ops7[0]?.op === 'loop_cut' && ops7[0].newLoops === 3 && ops7[0].note === '3 loops around x through 4 quads', '4. one call, in one try: 3 loops around x through the four long faces: ' + short(r7.error ?? ops7[0]));
		h.check(ops7[1]?.op === 'transform' && ops7[1].edges === 4 && same(ops7[1].pivot, [0, 0, 0]), '4. the middle loop (4 edges) scaled about its own centre: ' + short(ops7[1]));
		h.check(same(r7.changed?.bounds, { before: { min: [-3.5, 0.9, -0.1], max: [-2.5, 1.1, 0.1] }, after: { min: [-3.5, 0.85, -0.15], max: [-2.5, 1.15, 0.15] } }), '4. changed.bounds (world): 5 cm wider each way in y and z, as long as before: ' + short(r7.changed?.bounds));
		await h.eventually(() => onHost(A.page, armId), (o) => o?.triangles === 36, '4. the host has the cut arm (36 triangles)', 20000);
		const arm = await onHost(A.page, armId);
		const ringAt = (/** @type {number} */ x) => (arm ? arm.points.filter((/** @type {number[]} */ p) => p[0] === x).map((/** @type {number[]} */ p) => [Math.abs(p[1]), Math.abs(p[2])]) : []);
		h.check(arm && arm.open === 0 && [-0.25, 0, 0.25].every((x) => ringAt(x).length === 4), '4. on the host: closed (no loose vertices), three rings of four corners at x = -0.25, 0, 0.25');
		h.check(same(ringAt(0), [[0.15, 0.15], [0.15, 0.15], [0.15, 0.15], [0.15, 0.15]]) && same(ringAt(0.25), [[0.1, 0.1], [0.1, 0.1], [0.1, 0.1], [0.1, 0.1]]) && same(ringAt(-0.5), [[0.1, 0.1], [0.1, 0.1], [0.1, 0.1], [0.1, 0.1]]), '4. on the host: the middle ring is 1.5 times as wide, its neighbours and the ends as they were');

		console.log('\n=== 5. one undo step per call; a wrong mode changes nothing ===');
		const undone = json(await call(B.client, 'undo_last'));
		await h.eventually(() => onHost(A.page, armId), (o) => o?.triangles === 12 && same(o.max, [0.5, 0.1, 0.1]), '5. undo_last takes request 7 back whole on the host (both ops, one step): ' + short(undone).slice(0, 100), 20000);
		const bad = json(await call(B.client, 'edit_mesh', { object: armId, select: { mode: 'edge', normal: 'top' }, ops: [{ op: 'bevel', width: 0.05 }] }));
		h.check(/select\.mode: "faces" \(the default\), "vertices" or "edges", got "edge"/.test(String(bad.error)), '5. a mode that does not exist is said, not read as faces: ' + short(bad.error));
		await new Promise((r) => setTimeout(r, 1000));
		const still = await onHost(A.page, armId);
		h.check(still?.triangles === 12, '5. and the arm on the host is untouched (12 triangles)');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2); // finish exits; reaching here means it hung
});
