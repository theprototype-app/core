// Roadmap 110 (lane 110-arrange) — rows 7, 13 and 14 and the live array END TO END through the agent package: a REAL
// MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and each answer is read back on the
// HOST page (a second peer), where it has to be true. Each row is the scout's request done in ONE call, no workaround.
//   1  the tools are listed with the new fields; no tool says "screenshot after each change" (13f)
//   2  request 4: "align these five lamps along that wall" — a 6 m wall turned 30 degrees, five lamps scattered in
//      front: ONE align_objects {along: wall}; on the host the five stand at one distance in front of the wall,
//      1.2 m apart, in order; drop: true rests lifted ones on the ground (row 7)
//   3  architecture by name: StairsL, WallDoor with a length, DoubleDoor (row 14)
//   4  a live array: duplicate {array: {shape: circle, count: 6}} reaches the host; undo_last takes it back
//   5  the paper cuts: (a) select.mode edges refused, host unchanged; (b) rotation [0, 90, 0] refused with rotationDeg,
//      rotationDeg [0, 90, 0] turns it a quarter; (c) edges-only create_flow_nodes wires existing nodes on the host;
//      (d) describe_node_types toggleanim says what poses hold; (e) inset {distance: 0.25} on a 2 m top = 1.5 m inside
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-arrange-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		o.updateMatrixWorld(true);
		const pos = o.geometry?.attributes?.position;
		let topX = null;
		if (pos) {
			let maxY = -Infinity;
			for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
			const xs = [];
			for (let i = 0; i < pos.count; i++) if (pos.getY(i) > maxY - 1e-4) xs.push(pos.getX(i));
			topX = Math.max(...xs) - Math.min(...xs);
		}
		return {
			name: o.name,
			p: o.position.toArray(),
			r: [o.rotation.x, o.rotation.y, o.rotation.z],
			gp: JSON.parse(JSON.stringify(o.userData.geometryParams ?? null)),
			array: JSON.parse(JSON.stringify(o.userData.array ?? null)),
			tris: pos ? pos.count / 3 : 0,
			topX
		};
	}, uuid);
/** the host's scene flow edges @param {any} page */
const hostEdges = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let gs;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (gs = x))();
		return JSON.parse(JSON.stringify((gs?.scene?.edges ?? []).map((e) => ({ s: e.source, t: e.target, h: e.targetHandle }))));
	});

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'],
		env: { ...process.env },
		stderr: 'pipe'
	});
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 200);
const near = (a, b, eps = 0.01) => Math.abs(a - b) < eps;

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-arrange-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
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
		const byName = (n) => tools.find((t) => t.name === n);
		console.log('\n=== 1. the listing ===');
		h.check(['along', 'side', 'gap', 'spread', 'drop'].every((k) => byName('align_objects')?.inputSchema?.properties?.[k]), '1. align_objects takes along / side / gap / spread / drop');
		h.check(JSON.stringify(byName('create_objects')?.inputSchema ?? {}).includes('StairsSpiral'), '1. create_objects offers the architecture kinds');
		h.check(!!byName('duplicate')?.inputSchema?.properties?.array, '1. duplicate takes array');
		h.check(tools.every((t) => !/screenshot after each change/i.test(t.description ?? '')), '1. (13f) no tool says to take a screenshot after each change');
		// the replacement line is the connector catalog's guide line (tools/agent catalog.test.mjs checks it there)
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		console.log('\n=== 2. request 4: five lamps along a turned wall ===');
		const spots = [[2, 0.3, 1], [-1, 0.3, 0.5], [0.5, 0.3, 2], [3, 0.3, 0], [-2, 0.3, 1.5]];
		const made = json(await call(B.client, 'create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [6, 2.5, 0.2], name: 'Wall', position: [1, 1.25, -2], rotation: [0, 0.524, 0] },
				...spots.map((p, i) => ({ kind: 'primitive', primitive: 'Box', params: [0.3, 0.6, 0.3], name: 'Lamp ' + (i + 1), position: p }))
			]
		}));
		const ids = (made.created ?? []).map((c) => c.uuid);
		h.check(ids.length === 6 && ids.every(Boolean), 'premise: a wall and five lamps made: ' + short(made));
		const [wall, ...lamps] = ids;
		await h.eventually(() => onHost(A.page, lamps[4]), (o) => !!o, 'premise: the host has the lamps', 20000);
		// THE request, in one call
		const al = json(await call(B.client, 'align_objects', { verbose: true, objects: lamps, along: wall, side: 'front', spread: 'even' }));
		h.check(al.moved === 5 && al.side === 'front', '2. one align_objects call moved the five, in front: ' + short(al));
		h.check(JSON.stringify(al.row?.steps) === '[1.2,1.2,1.2,1.2]' && al.row?.out?.length === 1, '2. the answer says the row: one distance out, 1.2 m steps: ' + short(al.row));
		h.check(!!al.changed?.bounds?.before && !!al.changed?.bounds?.after, '2. the answer carries changed {bounds before, after}');
		const d = [Math.cos(0.524), -Math.sin(0.524)];
		const n = [Math.sin(0.524), Math.cos(0.524)];
		const rowOnHost = async () => {
			const rows = await Promise.all(lamps.map((u) => onHost(A.page, u)));
			return rows.map((o) => o && { t: (o.p[0] - 1) * d[0] + (o.p[2] + 2) * d[1], u: (o.p[0] - 1) * n[0] + (o.p[2] + 2) * n[1], y: o.p[1] });
		};
		await h.eventually(rowOnHost, (rs) => rs.every((r) => r && near(r.u, rs[0].u, 0.005)), '2. on the host the five stand at one distance from the wall (straight)', 20000);
		const row = await rowOnHost(); // h.eventually returns nothing
		const ts = (row ?? []).map((r) => r.t).sort((a, b) => a - b);
		h.check(ts.length === 5 && ts.slice(1).every((t, i) => near(t - ts[i], 1.2)), '2. on the host they are 1.2 m apart (even): ' + ts.map((t) => t.toFixed(2)).join(' '));
		h.check(!!row && row[0].u > 0.3, '2. on the host they stand in FRONT of the wall, clear of it (u = ' + row?.[0]?.u?.toFixed(3) + ')');
		h.check(!!row && row.every((r) => near(r.y, 0.3)), '2. their heights are their own');
		// drop: lift two, ask again with drop
		await call(B.client, 'update_objects', { updates: [{ uuid: lamps[0], position: [0, 2, 3] }, { uuid: lamps[1], position: [1, 3, 3] }] });
		const dr = json(await call(B.client, 'align_objects', { objects: lamps, along: wall, side: 'front', drop: true }));
		h.check(dr.moved >= 2, '2. along + drop moved them back: ' + short(dr));
		await h.eventually(rowOnHost, (rs) => rs.every((r) => r && near(r.y, 0.3) && near(r.u, rs[0].u, 0.005)), '2. with drop: true every lamp rests on the ground in the row on the host', 20000);

		console.log('\n=== 3. architecture by name ===');
		const arch = json(await call(B.client, 'create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'StairsL', name: 'Stairs', position: [8, 0, 0] },
				{ kind: 'primitive', primitive: 'WallDoor', params: [6], name: 'Front wall', position: [8, 0, -6] },
				{ kind: 'primitive', primitive: 'DoubleDoor', name: 'Doors', position: [12, 0, 0] }
			]
		}));
		const [stairs, fwall, doors] = (arch.created ?? []).map((c) => c.uuid);
		h.check(!!stairs && !!fwall && !!doors, '3. three architecture parts made in one call: ' + short(arch));
		await h.eventually(() => onHost(A.page, stairs), (o) => o?.gp?.gtype === 'Staircase' && o.gp.params?.shape === 'L', '3. the host has an L staircase', 20000);
		await h.eventually(() => onHost(A.page, fwall), (o) => o?.gp?.gtype === 'Wall' && o.gp.params?.length === 6 && o.gp.params?.doors === 1, '3. the host has a 6 m wall with a door', 20000);
		await h.eventually(() => onHost(A.page, doors), (o) => o?.gp?.gtype === 'Door' && o.gp.params?.leaves === 'double', '3. the host has a double door', 20000);

		console.log('\n=== 4. a live array ===');
		const post = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Cylinder', params: [0.1, 0.1, 1], name: 'Post', position: [0, 0.5, 8] }] })).created?.[0]?.uuid;
		const ar = json(await call(B.client, 'duplicate', { uuid: post, array: { shape: 'circle', count: 6, radius: 2 } }));
		h.check(ar.summary === '6 in a circle' && ar.changed?.copiesDrawn === 5, '4. duplicate {array} answers the array: ' + short(ar));
		await h.eventually(() => onHost(A.page, post), (o) => o?.array?.mode === 'circle' && o.array.count === 6 && o.array.radius === 2, '4. the host draws the live array (circle of 6)', 20000);
		const un = json(await call(B.client, 'undo_last', {}));
		h.check(!un.error, '4. undo_last: ' + short(un));
		await h.eventually(() => onHost(A.page, post), (o) => o && o.array === null, '4. undo_last takes the array back on the host', 20000);

		console.log('\n=== 5. the paper cuts ===');
		const cube = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [2, 1, 2], name: 'Block', position: [-6, 0.5, 0] }] })).created?.[0]?.uuid;
		await h.eventually(() => onHost(A.page, cube), (o) => !!o, 'premise: the host has the block', 20000);
		const tris0 = (await onHost(A.page, cube)).tris;
		const a = json(await call(B.client, 'edit_mesh', { object: cube, select: { mode: 'edges', normal: 'up' }, ops: [{ op: 'extrude', distance: 0.5 }] }));
		// 1.92 #783: "edges" is a real select mode now; an edge extrude on a closed cube is refused for its own reason
		h.check(/select\.mode|an edge extrudes from a BORDER/.test(a.error ?? ''), '5a. an edges extrude on a closed cube is refused: ' + short(a.error));
		await new Promise((r) => setTimeout(r, 1000));
		h.check((await onHost(A.page, cube)).tris === tris0, '5a. the host block is unchanged');
		const b1 = json(await call(B.client, 'update_objects', { updates: [{ uuid: cube, rotation: [0, 90, 0] }] }));
		h.check(/rotationDeg/.test(JSON.stringify(b1)), '5b. rotation [0, 90, 0] is refused with rotationDeg: ' + short(b1));
		const b2 = json(await call(B.client, 'update_objects', { updates: [{ uuid: cube, rotationDeg: [0, 90, 0] }] }));
		h.check(!/error/.test(JSON.stringify(b2)), '5b. rotationDeg [0, 90, 0] is taken: ' + short(b2));
		await h.eventually(() => onHost(A.page, cube), (o) => near(o?.r?.[1], Math.PI / 2, 1e-3), '5b. the host block is turned a quarter', 20000);
		const fl = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ ref: 'k', type: 'keypress' }, { ref: 'c', type: 'counter' }] }));
		const [k, c] = (fl.created ?? []).map((x) => x.id);
		h.check(!!k && !!c, 'premise: two flow nodes made: ' + short(fl));
		const ce = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', edges: [{ from: k, to: c, toHandle: 'pulse' }] }));
		h.check(!ce.error, '5c. an edges-only create_flow_nodes is taken: ' + short(ce));
		await h.eventually(() => hostEdges(A.page), (es) => es.some((e) => e.s === k && e.t === c), '5c. the host has the new wire', 20000);
		const dn = json(await call(B.client, 'describe_node_types', { types: ['toggleanim'] }));
		h.check(/RADIANS/.test(JSON.stringify(dn)) && /rotateto|Rotate To/.test(JSON.stringify(dn)), '5d. describe_node_types says what toggleanim poses hold and points a lid at rotateto');
		const ins = json(await call(B.client, 'edit_mesh', { object: cube, select: { normal: 'up' }, ops: [{ op: 'inset', distance: 0.25 }, { op: 'move', distance: 0.1 }] }));
		h.check(!ins.error, '5e. inset {distance: 0.25} runs: ' + short(ins));
		await h.eventually(() => onHost(A.page, cube), (o) => near(o?.topX, 1.5, 0.02), '5e. on the host the inset top is 1.5 m across (0.25 m in from a 2 m top)', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2);
});
