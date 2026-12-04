// Edit Mesh SHEAR for a connected app (lane mac-edit-mesh-shear; "AI can use it too", tier Free).
// A person picks vertices / edges / faces, chooses Shear in the toolbox and leans them in the gizmo's frame. An app
// does the same with edit_mesh op "shear" {axis, along, amount, pivot, orientation}.
//
// END TO END THROUGH THE AGENT PACKAGE: a real MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the
// host approves, and every result is read back on the HOST page (a second peer), where it has to be true:
//   1  the op and its fields are in the listed schema
//   2  vertices in the object's frame: x += k * (y - y0), only the picked corners move
//   3  faces = their corners; each moves by its OWN distance (what no move can do)
//   4  pivot "center" = the middle of the pick
//   5  orientation "world" on a turned object: the world's axes, not the object's
//   6  one undo step per shear
//   7  refusals by name, the mesh unchanged
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-shear.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const SCALE_NOTE = 'Scale along this direction needs Deform or Edit Mesh';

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
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-shear passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** the mesh on the HOST, in its own space and in the world: every distinct vertex position */
const meshOnHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		const p = o?.geometry?.attributes?.position;
		if (!p) return null;
		o.updateMatrixWorld(true);
		const local = [];
		const world = [];
		// triangle-corner order (an indexed primitive expanded), the order the first edit's soup keeps
		const idx = o.geometry.index;
		const n = idx ? idx.count : p.count;
		for (let c = 0; c < n; c++) {
			const v = new T.Vector3().fromBufferAttribute(p, idx ? idx.getX(c) : c);
			local.push(v.toArray());
			world.push(v.clone().applyMatrix4(o.matrixWorld).toArray());
		}
		const q = o.getWorldQuaternion(new T.Quaternion());
		return { local, world, count: n, x: new T.Vector3(1, 0, 0).applyQuaternion(q).toArray(), y: new T.Vector3(0, 1, 0).applyQuaternion(q).toArray() };
	}, uuid);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addS = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** the largest distance, vertex by vertex (Infinity when the two do not even have the same corners) */
const worst = (got, want) => (got.length !== want.length ? Infinity : got.reduce((m, v, i) => Math.max(m, dist(v, want[i])), 0));
const same = (a, b) => worst(a, b) < 1e-9;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const meshOp = tools.find((t) => t.name === 'edit_mesh')?.inputSchema?.properties?.ops?.items?.properties ?? {};
		const opsEnum = meshOp.op?.enum ?? [];
		h.check(opsEnum.includes('shear') && ['axis', 'along', 'amount', 'pivot', 'orientation'].every((k) => k in meshOp), `1. edit_mesh lists op "shear" and its fields axis / along / amount / pivot / orientation (${['axis', 'along', 'amount', 'pivot', 'orientation'].filter((k) => k in meshOp)})`);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		// S: an unturned Box (2 x 2 x 2 in its own space); T: a turned, moved Box for the world frame
		const made = json(await call(B.client, 'create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', name: 'S', position: [0, 1, 0] },
				{ kind: 'primitive', primitive: 'Box', name: 'T', position: [4, 1.5, -1], rotation: [0.4, 0.6, -0.3] }
			]
		}));
		const sId = made.created?.[0]?.uuid;
		const tId = made.created?.[1]?.uuid;
		h.check(!!sId && !!tId, 'premise: two boxes made: ' + short(made.created?.map((c) => c.uuid)));
		await h.eventually(() => meshOnHost(A.page, tId), (o) => !!o, 'premise: the host has both boxes', 20000);
		const edit = async (uuid, args) => json(await call(B.client, 'edit_mesh', { object: uuid, ...args }));
		const changedOnHost = (uuid, before, what) => h.eventually(() => meshOnHost(A.page, uuid), (o) => !!o && !same(o.local, before.local), what, 20000);

		console.log('\n=== 2. vertices, object frame (the default): x += 0.5 * (y - 0) on the top four ===');
		let before = await meshOnHost(A.page, sId);
		let e = await edit(sId, { select: { mode: 'vertices', box: { min: [-2, 0.9, -2], max: [2, 1.1, 2] } }, ops: [{ op: 'shear', axis: 'x', along: 'y', amount: 0.5, pivot: [0, 0, 0] }] });
		await changedOnHost(sId, before, '2. premise: the shear reached the host');
		let after = await meshOnHost(A.page, sId);
		let want = before.local.map((v) => (v[1] > 0.9 ? [v[0] + 0.5 * v[1], v[1], v[2]] : v));
		h.check(worst(after.local, want) < 1e-5, `2. the top corners move +0.5 along X (0.5 x their height 1 above the pivot), Y / Z and the bottom stay (worst ${worst(after.local, want).toExponential(2)}): ${short(e.error ?? e.updated?.[0]?.ops)}`);
		// counterfactual of the same row: a MOVE by [0.5, 0, 0] would also give this; the next row tells a shear from a move
		h.check(e.updated?.[0]?.ops?.[0]?.vertices === 4, `2. it says it picked 4 vertices (${short(e.updated?.[0]?.ops)})`);

		console.log('\n=== 3. faces (their corners), every vertex: z += 1 * (x - 0) -- a move cannot do this ===');
		before = after;
		e = await edit(sId, { select: { mode: 'faces', all: true }, ops: [{ op: 'shear', axis: 'z', along: 'x', amount: 1, pivot: [0, 0, 0] }] });
		await changedOnHost(sId, before, '3. premise: the face shear reached the host');
		after = await meshOnHost(A.page, sId);
		want = before.local.map((v) => [v[0], v[1], v[2] + v[0]]);
		const spread = new Set(after.local.map((v, i) => (v[2] - before.local[i][2]).toFixed(3))).size;
		h.check(worst(after.local, want) < 1e-5 && spread > 2, `3. each corner moves along Z by its own X (${spread} different distances, worst ${worst(after.local, want).toExponential(2)}): ${short(e.error ?? e.updated?.[0]?.ops)}`);

		console.log('\n=== 4. pivot "center" (the default): the middle of the pick stays ===');
		before = after;
		e = await edit(sId, { select: { mode: 'vertices', all: true }, ops: [{ op: 'shear', axis: 'y', along: 'z', amount: -0.25 }] });
		await changedOnHost(sId, before, '4. premise: the centred shear reached the host');
		after = await meshOnHost(A.page, sId);
		const zs = before.local.map((v) => v[2]);
		const z0 = (Math.min(...zs) + Math.max(...zs)) / 2;
		want = before.local.map((v) => [v[0], v[1] - 0.25 * (v[2] - z0), v[2]]);
		h.check(worst(after.local, want) < 1e-5 && Math.abs(z0) > 0.05, `4. about the pick's middle (z0 = ${z0.toFixed(3)}, not the origin; worst ${worst(after.local, want).toExponential(2)})`);

		console.log('\n=== 5. orientation "world" on a turned box: X moves with WORLD height ===');
		before = await meshOnHost(A.page, tId);
		e = await edit(tId, { select: { mode: 'vertices', all: true }, ops: [{ op: 'shear', axis: 'x', along: 'y', amount: 0.4, orientation: 'world', pivot: [0, 0, 0] }] });
		await changedOnHost(tId, before, '5. premise: the world shear reached the host');
		after = await meshOnHost(A.page, tId);
		const pivotW = [4, 1.5, -1]; // the box's own origin, in the world
		want = before.world.map((p) => addS(p, [1, 0, 0], 0.4 * (p[1] - pivotW[1])));
		const wantLocalFrame = before.world.map((p) => addS(p, before.x, 0.4 * dot(sub(p, pivotW), before.y)));
		h.check(worst(after.world, want) < 1e-4 && worst(after.world, wantLocalFrame) > 0.05, `5. the world frame, not the object's (world ${worst(after.world, want).toExponential(2)}, object-frame answer off by ${worst(after.world, wantLocalFrame).toFixed(3)}): ${short(e.error ?? e.updated?.[0]?.ops)}`);

		console.log('\n=== 6. one undo step per shear ===');
		const u = json(await call(B.client, 'undo_last', {}));
		await h.eventually(() => meshOnHost(A.page, tId), (o) => !!o && worst(o.local, before.local) < 1e-6, '6. premise: the undo reached the host', 20000);
		after = await meshOnHost(A.page, tId);
		h.check(u.undone?.length === 1 && worst(after.local, before.local) < 1e-6, `6. undo_last takes the shear back in one step, the mesh is as it was (${short(u.undone)})`);

		console.log('\n=== 7. refusals change nothing ===');
		before = await meshOnHost(A.page, tId);
		for (const [op, re, what] of [
			[{ op: 'shear', axis: 'x', along: 'x', amount: 1 }, /must differ/, 'axis = along'],
			[{ op: 'shear', axis: 'x', along: 'y', amount: 0 }, /changes nothing/, 'amount 0'],
			[{ op: 'shear', axis: 'x', along: 'y', amount: 99 }, /at most/, 'amount past the limit'],
			[{ op: 'shear', axis: 'x', along: 'y', amount: 1, pivot: 'somewhere' }, /pivot/, 'a pivot it does not know'],
			[{ op: 'shear', axis: 'x', along: 'y', amount: 1, orientation: 'sideways' }, /orientation/, 'an orientation it does not know']
		]) {
			e = await edit(tId, { select: { mode: 'vertices', all: true }, ops: [op] });
			h.check(re.test(JSON.stringify(e)), `7. refused: ${what} (${short(e.error ?? e)})`);
		}
		// a flat pick on the pivot: nothing would move, so it says so instead of recording an empty step
		e = await edit(tId, { select: { mode: 'vertices', box: { min: [-5, 0.9, -5], max: [5, 1.1, 5] } }, ops: [{ op: 'shear', axis: 'x', along: 'y', amount: 1 }] });
		h.check(/nothing moved/.test(JSON.stringify(e)), `7. a pick level with its own centre is refused by name (${short(e.error ?? e)})`);
		await A.page.waitForTimeout(800);
		after = await meshOnHost(A.page, tId);
		h.check(worst(after.local, before.local) < 1e-9, '7. after every refusal the host mesh is unchanged');
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await h.finish(browser);
});
