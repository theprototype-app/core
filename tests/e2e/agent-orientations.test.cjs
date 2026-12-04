// The gizmo's frames for a connected app (lane mac-gizmo-orientations; "AI can use it too", tier Free).
// A person turns the gizmo to World / Local / a Face and drags a handle. An app needs no gizmo, it needs the
// same frames: update_objects takes move / turn / resize (relative, like a drag) with
// orientation: "world" | "local" | {face: {object, normal, point}}, and edit_mesh's vertex move takes the same.
//
// END TO END THROUGH THE AGENT PACKAGE: a real MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the
// host approves, and every result is read back on the HOST page (a second peer), where it has to be true:
//   1  the fields are in the listed schema
//   2  move: world axes by default; "local" = the object's own axes; a face of ANOTHER object = along that
//      face's normal
//   3  turn about a face's normal: the object turns about that axis, in place
//   4  resize: per axis on the object's own axes; along a frame that is not its own it is REFUSED with the
//      sentence the Inspector shows and nothing changes; an even resize works in any orientation
//   5  edit_mesh: a vertex move in "world" and in "normal" (the pick's own frame)
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-orientations.test.cjs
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
	console.error('SCRIPT FAILED: agent-orientations passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** what the HOST holds for one object, world side */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		const T = s.THREE;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		o.updateMatrixWorld(true);
		const q = o.getWorldQuaternion(new T.Quaternion());
		const axis = (v) => new T.Vector3(...v).applyQuaternion(q).toArray();
		const out = { pos: o.getWorldPosition(new T.Vector3()).toArray(), quat: q.toArray(), scale: o.scale.toArray(), x: axis([1, 0, 0]), y: axis([0, 1, 0]), z: axis([0, 0, 1]) };
		const p = o.geometry?.attributes?.position;
		if (p) {
			// the top corners (local y at its maximum), in the world
			let top = -Infinity;
			for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
			const pts = [];
			for (let i = 0; i < p.count; i++) if (p.getY(i) > top - 1e-4) pts.push(o.localToWorld(new T.Vector3().fromBufferAttribute(p, i)).toArray());
			const mean = [0, 1, 2].map((k) => pts.reduce((a, v) => a + v[k], 0) / pts.length);
			out.topMean = mean;
			out.topLocalY = top;
		}
		return out;
	}, uuid);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lineDeg = (a, b) => (Math.acos(Math.min(1, Math.abs(dot(a, b) / (len(a) * len(b) || 1)))) * 180) / Math.PI;
/** the world rotation from quaternion a to b as {axis, degrees} */
function turnBetween(a, b) {
	const inv = [-a[0], -a[1], -a[2], a[3]];
	const q = [
		b[3] * inv[0] + b[0] * inv[3] + b[1] * inv[2] - b[2] * inv[1],
		b[3] * inv[1] - b[0] * inv[2] + b[1] * inv[3] + b[2] * inv[0],
		b[3] * inv[2] + b[0] * inv[1] - b[1] * inv[0] + b[2] * inv[3],
		b[3] * inv[3] - b[0] * inv[0] - b[1] * inv[1] - b[2] * inv[2]
	];
	const s = Math.hypot(q[0], q[1], q[2]);
	return { axis: s > 1e-9 ? [q[0] / s, q[1] / s, q[2] / s] : [0, 0, 0], degrees: (2 * Math.atan2(s, Math.abs(q[3])) * 180) / Math.PI };
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		const tools = (await B.client.listTools()).tools;
		const row = tools.find((t) => t.name === 'update_objects')?.inputSchema?.properties?.updates?.items?.properties ?? {};
		const meshOp = tools.find((t) => t.name === 'edit_mesh')?.inputSchema?.properties?.ops?.items?.properties ?? {};
		h.check(['move', 'turn', 'resize', 'orientation'].every((k) => k in row) && 'orientation' in meshOp, `1. update_objects lists move / turn / resize / orientation, edit_mesh's ops list orientation (${['move', 'turn', 'resize', 'orientation'].filter((k) => k in row)})`);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		// two boxes, turned differently: P is moved, W lends a face
		const made = json(await call(B.client, 'create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', name: 'P', position: [0, 1, 0], rotation: [0.4, 0.2, 0.1] },
				{ kind: 'primitive', primitive: 'Box', name: 'W', position: [3, 1, 0], rotation: [0.3, 0.7, -0.2] }
			]
		}));
		const pId = made.created?.[0]?.uuid;
		const wId = made.created?.[1]?.uuid;
		h.check(!!pId && !!wId, 'premise: two boxes made: ' + short(made.created?.map((c) => c.uuid)));
		await h.eventually(() => onHost(A.page, wId), (o) => !!o, 'premise: the host has both boxes', 20000);
		const w = await onHost(A.page, wId);
		const upd = async (u) => json(await call(B.client, 'update_objects', { updates: [{ uuid: pId, ...u }] }));
		const settle = () => A.page.waitForTimeout(700);

		console.log('\n=== 2. move ===');
		let before = await onHost(A.page, pId);
		let r = await upd({ move: [0, 0, 0.5] });
		await settle();
		let after = await onHost(A.page, pId);
		let moved = sub(after.pos, before.pos);
		h.check(Math.abs(len(moved) - 0.5) < 1e-4 && lineDeg(moved, [0, 0, 1]) < 0.05, `2. move with no orientation slides along the WORLD axes (${moved.map((v) => v.toFixed(3))}): ${short(r.updated?.[0]?.errors)}`);
		before = after;
		r = await upd({ move: [0.5, 0, 0], orientation: 'local' });
		await settle();
		after = await onHost(A.page, pId);
		moved = sub(after.pos, before.pos);
		h.check(Math.abs(len(moved) - 0.5) < 1e-4 && lineDeg(moved, before.x) < 0.05 && dot(moved, before.x) > 0, `2. orientation "local": along the object's own X (${lineDeg(moved, before.x).toFixed(3)} deg off)`);
		before = after;
		r = await upd({ move: [0, 0, 0.4], orientation: { face: { object: wId, normal: 'up' } } });
		await settle();
		after = await onHost(A.page, pId);
		moved = sub(after.pos, before.pos);
		h.check(Math.abs(len(moved) - 0.4) < 1e-4 && lineDeg(moved, w.y) < 0.05 && dot(moved, w.y) > 0, `2. a face of ANOTHER object: Z of the frame is that face's normal, the object slides along it (${lineDeg(moved, w.y).toFixed(3)} deg off): ${short(r.updated?.[0]?.errors)}`);

		console.log('\n=== 3. turn ===');
		before = after;
		r = await upd({ turn: [0, 0, Math.PI / 2], orientation: { face: { object: wId, normal: 'up' } } });
		await settle();
		after = await onHost(A.page, pId);
		const turn = turnBetween(before.quat, after.quat);
		h.check(Math.abs(turn.degrees - 90) < 0.01 && lineDeg(turn.axis, w.y) < 0.05 && len(sub(after.pos, before.pos)) < 1e-5, `3. turn about that face's normal: 90 degrees about it, in place (${turn.degrees.toFixed(2)} deg, axis ${lineDeg(turn.axis, w.y).toFixed(3)} deg off)`);

		console.log('\n=== 4. resize ===');
		before = after;
		r = await upd({ resize: [2, 1, 1], orientation: 'local' });
		await settle();
		after = await onHost(A.page, pId);
		h.check(Math.abs(after.scale[0] - before.scale[0] * 2) < 1e-6 && Math.abs(after.scale[1] - before.scale[1]) < 1e-6 && Math.abs(after.scale[2] - before.scale[2]) < 1e-6, `4. resize [2,1,1] on its own axes: X doubles (${after.scale.map((v) => v.toFixed(2))})`);
		before = after;
		r = await upd({ resize: [2, 1, 1], orientation: { face: { object: wId, normal: 'up' } } });
		await settle();
		after = await onHost(A.page, pId);
		const said = JSON.stringify(r.updated?.[0]?.errors ?? r);
		h.check(said.includes(SCALE_NOTE) && after.scale.every((v, i) => Math.abs(v - before.scale[i]) < 1e-9), `4. resize [2,1,1] along another object's face is REFUSED with the Inspector's sentence, nothing changes (${said.slice(0, 120)})`);
		r = await upd({ resize: 1.5, orientation: { face: { object: wId, normal: 'up' } } });
		await settle();
		after = await onHost(A.page, pId);
		h.check(after.scale.every((v, i) => Math.abs(v - before.scale[i] * 1.5) < 1e-6), `4. an even resize works in any orientation (${after.scale.map((v) => v.toFixed(2))})`);
		r = await upd({ move: [1, 0, 0], orientation: { face: { object: wId, normal: [0, 0, 0] } } });
		h.check(JSON.stringify(r).includes('orientation.face'), `4. a face that cannot be found says so (${short(r.updated?.[0]?.errors ?? r)})`);

		console.log('\n=== 5. edit_mesh: a vertex move in a frame ===');
		// W is the Box primitive (2 x 2 x 2 in its own space) turned in the world; its top corners are at local y = 1
		before = await onHost(A.page, wId);
		let e = json(await call(B.client, 'edit_mesh', { object: wId, select: { mode: 'vertices', box: { min: [-2, 0.9, -2], max: [2, 1.1, 2] } }, ops: [{ op: 'move', offset: [0, 0, 0.2], orientation: 'normal' }] }));
		await h.eventually(() => onHost(A.page, wId), (o) => !!o && len(sub(o.topMean, before.topMean)) > 0.15, '5. premise: the first vertex move reached the host', 20000);
		after = await onHost(A.page, wId);
		moved = sub(after.topMean, before.topMean);
		h.check(Math.abs(len(moved) - 0.2) < 1e-3 && lineDeg(moved, w.y) < 0.1 && dot(moved, w.y) > 0, `5. orientation "normal": Z of the offset is the pick's own normal, the four top corners rise 0.2 along the top face's normal (${len(moved).toFixed(3)} m, ${lineDeg(moved, w.y).toFixed(2)} deg off): ${short(e.error ?? e.errors)}`);
		before = after;
		e = json(await call(B.client, 'edit_mesh', { object: wId, select: { mode: 'vertices', box: { min: [-2, 1.1, -2], max: [2, 1.3, 2] } }, ops: [{ op: 'move', offset: [0, 0.3, 0], orientation: 'world' }] }));
		await h.eventually(() => onHost(A.page, wId), (o) => !!o && len(sub(o.topMean, before.topMean)) > 0.25, '5. premise: the second vertex move reached the host', 20000);
		after = await onHost(A.page, wId);
		moved = sub(after.topMean, before.topMean);
		h.check(Math.abs(len(moved) - 0.3) < 1e-3 && lineDeg(moved, [0, 1, 0]) < 0.1 && dot(moved, [0, 1, 0]) > 0, `5. orientation "world": the same corners rise 0.3 along WORLD Y on the turned mesh (${moved.map((v) => v.toFixed(3))}): ${short(e.error ?? e.errors)}`);
		e = json(await call(B.client, 'edit_mesh', { object: wId, select: { mode: 'vertices', all: true }, ops: [{ op: 'move', offset: [0, 0.1, 0], orientation: 'sideways' }] }));
		h.check(JSON.stringify(e).includes('orientation'), `5. an orientation it does not know is refused by name (${short(e.error ?? e.errors ?? e)})`);
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await h.finish(browser);
});
