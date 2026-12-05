// fw-mcp-enhance (owner's MCP token-cost feedback, 5 Dec): the answers got shorter and a few calls got cheaper, with no
// new tool. END TO END through the agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`,
// the host approves, and each answer is checked against what the HOST page (a second peer) holds.
//   1  an edit's `changed` block is short by default (the sentence, no bounds / sizes); verbose: true gives the full one
//   2  what_can_you_do reads the tool name as `name` / "family.action" the way it reads `tool`
//   3  status: toolCount (not every tool's name), simulating, agents [{kind, calls, lastCallAgo}] with no client name
//   4  check_shapes {uuid} checks that one object; an unknown uuid is refused (it used to answer the whole scene)
//   5  align_objects says what it did (`say`) and names a field it does not know (`ignored`)
//   6  create_tube {ring}: a closed ring from a few numbers, on the host under 2,500 triangles
//   7  convert_to_mesh {name}: the new mesh carries the asked name on the host
//   8  create_objects with four specs that fail the same way: the reason once, then "same as item 0"
//   9  screenshot: the camera's numbers carry at most 3 decimals
// Run: e2e-slot --dev <tree> 7301 -- node tests/e2e/agent-mcp-enhance.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object (null when it has none) @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		let triangles = 0;
		// the middle of what is drawn, in the world (a tube may carry its place in its points, not its position)
		const lo = [Infinity, Infinity, Infinity];
		const hi = [-Infinity, -Infinity, -Infinity];
		o.updateWorldMatrix(true, true);
		o.traverse((/** @type {any} */ m) => {
			const geo = m.isMesh ? m.geometry : null;
			if (!geo) return;
			triangles += (geo.index ? geo.index.count : (geo.attributes.position?.count ?? 0)) / 3;
			const p = geo.attributes.position;
			const e = m.matrixWorld.elements;
			for (let i = 0; p && i < p.count; i++) {
				const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
				const w = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
				for (let k = 0; k < 3; k++) {
					lo[k] = Math.min(lo[k], w[k]);
					hi[k] = Math.max(hi[k], w[k]);
				}
			}
		});
		return { name: o.name, position: o.position.toArray().map(r), middle: lo.map((v, k) => r((v + hi[k]) / 2)), triangles, parametric: !!o.userData?.geometryParams };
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
const textOf = (r) => r.content.find((c) => c.type === 'text')?.text ?? '';
const json = (r) => JSON.parse(textOf(r));
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const bytes = (v) => JSON.stringify(v ?? null).length;

// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-mcp-enhance passed its ' + CAP_MS / 60000 + ' min cap');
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
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 1. the short changed block, and verbose ===');
		const made = await ask('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'EnhA', position: [2, 0.5, 0] },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'EnhB', position: [-2, 0.5, 0.7] },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'EnhC', position: [0, 0.5, 1.9] }
			]
		});
		const [aId, bId, cId] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!aId && !!bId && !!cId, 'premise: three boxes made: ' + short(made.created));
		await h.eventually(() => onHost(A.page, cId), (o) => !!o, 'premise: the host has them', 20000);
		const terse = await ask('update_objects', { updates: [{ uuid: aId, position: [3, 0.5, 0] }] });
		h.check(typeof terse.changed?.say === 'string' && terse.changed.say.length > 0, '1. a move answers changed.say: ' + short(terse.changed));
		h.check(!/"bounds"|"size"|"before"/.test(JSON.stringify(terse.changed ?? {})), '1. the default changed block carries no bounds, sizes or before/after: ' + short(terse.changed));
		h.check(!(terse.changed?.objects ?? []).some((/** @type {any} */ o) => o.uuid === aId), '1. … and does not name again the object the tool\'s own row names');
		const full = await ask('update_objects', { updates: [{ uuid: aId, position: [4, 0.5, 0] }], verbose: true });
		const row = (full.changed?.objects ?? []).find((/** @type {any} */ o) => o.uuid === aId);
		h.check(!!row && /"bounds"/.test(JSON.stringify(row)), '1. verbose: true answers the full block (the object with its bounds): ' + short(row));
		h.check(bytes(terse.changed) * 2 < bytes(full.changed), '1. the short block is under half the full one: ' + bytes(terse.changed) + ' B against ' + bytes(full.changed) + ' B');
		await h.eventually(() => onHost(A.page, aId), (o) => o?.position?.[0] === 4, 'premise: the host has EnhA at x 4', 20000);
		const hostA = await onHost(A.page, aId);
		h.check(hostA?.position?.[0] === 4, '1. both moves reached the host (EnhA at x ' + hostA?.position?.[0] + ')');

		console.log('\n=== 2. what_can_you_do, however the tool is named ===');
		const byTool = textOf(await call(B.client, 'what_can_you_do', { tool: 'create_tube' }));
		const byName = textOf(await call(B.client, 'what_can_you_do', { name: 'create_tube' }));
		const byToolName = textOf(await call(B.client, 'what_can_you_do', { tool_name: 'create_tube' }));
		const summary = textOf(await call(B.client, 'what_can_you_do', {}));
		h.check(/ring/.test(byTool) && byTool !== summary, '2. {tool: "create_tube"} answers that tool (it names ring): ' + byTool.slice(0, 120));
		h.check(byName === byTool, '2. {name: "create_tube"} answers the same as {tool} (' + byName.length + ' B against ' + byTool.length + ' B)');
		h.check(byToolName === byTool, '2. {tool_name: "create_tube"} answers the same as {tool}');

		console.log('\n=== 3. status ===');
		const s = json(await call(B.client, 'status'));
		const sess = s.session ?? s;
		h.check(typeof s.toolCount === 'number' && s.toolCount > 50 && !Array.isArray(s.tools), '3. status answers toolCount (' + s.toolCount + '), not every tool name');
		h.check(sess.simulating === false, '3. status says simulating: false in an editing scene: ' + short(sess.simulating));
		const who = Array.isArray(sess.agents) ? sess.agents : [];
		h.check(who.length > 0 && who.every((/** @type {any} */ r) => typeof r.kind === 'string' && r.calls > 0 && typeof r.lastCallAgo === 'number'), '3. status.agents says who called and how long ago: ' + short(who));
		h.check(!/claude-code/.test(JSON.stringify(who)), '3. … by kind only (no client name)');
		h.check(bytes(s) < 2600, '3. status is ' + bytes(s) + ' B (3,347 B before)');

		console.log('\n=== 4. check_shapes on one object ===');
		const one = await ask('check_shapes', { uuid: aId });
		const whole = await ask('check_shapes', {});
		h.check(!one.error && bytes(one) <= bytes(whole), '4. check_shapes {uuid} answers for that object (' + bytes(one) + ' B, the whole scene ' + bytes(whole) + ' B): ' + short(one));
		const none = await ask('check_shapes', { uuid: '00000000-0000-4000-8000-000000000000' });
		h.check(/no object with uuid/.test(String(none.error)), '4. an unknown uuid is refused, not answered with the whole scene: ' + short(none));

		console.log('\n=== 5. align says what it did ===');
		const al = await ask('align_objects', { objects: [aId, bId, cId], axis: 'z', spacing: 1 });
		h.check(/same z/.test(String(al.say)) && /NOT spread/.test(String(al.say)), '5. align answers say (same z, not spread): ' + short(al.say));
		h.check(Array.isArray(al.ignored) && al.ignored.includes('spacing') && /distribute/.test(String(al.ignoredNote)), '5. … and names the field it did not know, with the one that does it: ' + short({ ignored: al.ignored, note: al.ignoredNote }));
		const three = async () => [await onHost(A.page, aId), await onHost(A.page, bId), await onHost(A.page, cId)];
		await h.eventually(three, (r) => r.every((o) => o && o.position[2] === r[0]?.position[2]), 'premise: the host has the three on one z', 20000);
		const z = await three();
		h.check(z.every((o) => o.position[2] === z[0].position[2]), '5. on the host the three share one z (' + z.map((o) => o.position[2]).join(', ') + ')');

		console.log('\n=== 6. a tube ring from a few numbers ===');
		const ringArgs = { ring: { shape: 'ellipse', size: [0.6, 0.5], at: [0, 1.6, 3] }, radius: 0.03, name: 'EnhRing' };
		const ring = await ask('create_tube', ringArgs);
		const ringId = ring.uuid ?? ring.created?.[0]?.uuid ?? ring.object;
		h.check(typeof ringId === 'string' && !ring.error, '6. create_tube {ring} makes the tube (' + bytes(ringArgs) + ' B of arguments): ' + short(ring));
		await h.eventually(() => onHost(A.page, ringId), (o) => !!o && o.triangles > 0 && Math.abs(o.middle[1] - 1.6) < 0.02, 'premise: the host has the ring, in its place', 20000);
		const hostRing = await onHost(A.page, ringId);
		h.check(hostRing?.triangles > 0 && hostRing.triangles < 2500, '6. on the host the ring has ' + hostRing?.triangles + ' triangles (under 2,500)');
		h.check(Math.abs((hostRing?.middle?.[1] ?? 0) - 1.6) < 0.02 && Math.abs((hostRing?.middle?.[2] ?? 0) - 3) < 0.02, '6. … and its middle is the ring\'s centre: ' + short(hostRing?.middle));
		const bad = await ask('create_tube', { ring: { shape: 'star', size: 1 } });
		h.check(/ring\.shape/.test(String(bad.error)), '6. an unknown ring shape is refused with the shapes: ' + short(bad.error));

		console.log('\n=== 7. convert_to_mesh {name} ===');
		const conv = await ask('convert_to_mesh', { objects: [bId, cId], name: 'EnhMesh' });
		const meshId = conv.uuid ?? conv.created?.[0]?.uuid;
		h.check(typeof meshId === 'string' && !conv.error, '7. convert_to_mesh answers the new mesh: ' + short(conv));
		await h.eventually(() => onHost(A.page, meshId), (o) => !!o, 'premise: the host has the mesh', 20000);
		const hostMesh = await onHost(A.page, meshId);
		h.check(hostMesh?.name === 'EnhMesh' && hostMesh.parametric === false, '7. on the host it is named as asked and is a plain mesh: ' + short(hostMesh));

		console.log('\n=== 8. four rows that fail the same way ===');
		const failed = await ask('create_objects', { objects: [1, 2, 3, 4].map((i) => ({ kind: 'primitive', primitive: 'Bx', name: 'EnhBad' + i })) });
		const errs = (failed.created ?? []).map((/** @type {any} */ r) => r.error);
		h.check(errs.length === 4 && typeof errs[0] === 'string' && errs[0] !== 'same as item 0', '8. four rows, the first with the reason: ' + short(errs[0]));
		h.check(
			errs.slice(1).every((/** @type {any} */ e) => e === 'same as item 0' || (typeof e === 'string' && e.length < 24)),
			'8. the other three do not repeat it: ' + short(errs.slice(1)) + ' (' + bytes(failed) + ' B)'
		);

		console.log('\n=== 9. a shot\'s camera in millimetres ===');
		const shot = await call(B.client, 'screenshot', {});
		const cam = json(shot).camera ?? {};
		const nums = [...(cam.position ?? []), ...(cam.target ?? []), cam.fov, cam.zoom];
		h.check(Array.isArray(cam.position) && cam.position.length === 3 && shot.content.some((/** @type {any} */ c) => c.type === 'image'), '9. screenshot answers a picture and its camera: ' + short({ position: cam.position, target: cam.target }));
		h.check(nums.every((n) => typeof n === 'number' && !/e|\.\d{4,}/.test(String(n))), '9. every camera number has at most 3 decimals: ' + short(nums));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
