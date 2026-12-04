// 110-defects — the scout's defects (section 7) and the trace spike's two, END TO END through the agent package: a REAL
// MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and each result is read back on the
// HOST page. Each section is the scout's own request shape, done in one try:
//   a  create_vector closed path: no stroke by default          b  set_geometry params.fill on a vector shape
//   1  edit_mesh select.mode "edges" is refused                 2  boolean_objects on two vector shapes = a Shape op
//   3  create_flow_nodes edges-only wires two existing nodes    5  a degree-sized radians rotation is said
//   6  a camera's lookAt aims its view at the target            7  frame words of an empty camera frame
//   8  check_shapes {} = the scene, no camera marker            9  wait_for_edit is not answered by the agent's own edit
//   10 edit_mesh on a cylinder says it is faceted; op shading {smooth: true} rounds it
// A/B: run it against a built v1.88.1 (scripts/serve-build.cjs) too: the rows it fixes are red there.
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-defects-110.test.cjs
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
		g.updateMatrixWorld(true);
		const gp = o.userData?.geometryParams;
		const dir = o.getWorldDirection(new o.position.constructor());
		return {
			name: o.name,
			gtype: gp?.gtype ?? null,
			params: gp?.params ? JSON.parse(JSON.stringify({ fill: gp.params.fill, stroke: gp.params.stroke, strokeWidth: gp.params.strokeWidth, fillType: gp.params.fillType })) : null,
			shading: o.userData?.shading ?? null,
			world: o.getWorldPosition(new o.position.constructor()).toArray(),
			plusZ: dir.toArray()
		};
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
const texts = (r) => (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const json = (r) => {
	try {
		return JSON.parse((r.content || []).find((c) => c.type === 'text').text);
	} catch {
		return { raw: texts(r) };
	}
};
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const idOf = (r) => r?.uuid ?? r?.created?.[0]?.uuid ?? r?.uuids?.[0];

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-defects-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** one section: a throw is one FAIL row, the rest still run @param {string} name @param {() => Promise<void>} fn */
async function section(name, fn) {
	console.log('\n=== ' + name + ' ===');
	try {
		await fn();
	} catch (e) {
		h.check(false, name + ' threw: ' + String(e?.message ?? e).slice(0, 200));
	}
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const ground = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Ground', position: [0, -0.05, 0], params: [30, 0.1, 30] }] })));
		const target = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Target', position: [0, 0.5, 0] }] })));
		h.check(!!ground && !!target, 'premise: Ground and Target made');

		// 9 first: the call before it is the agent's own create
		await section('9. wait_for_edit right after the agent\'s own edit', async () => {
			idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [3, 0.5, 0] }] })));
			const t0 = Date.now();
			const w = json(await call(B.client, 'wait_for_edit', { timeout_ms: 4000 }));
			h.check(w.timedOut === true && Date.now() - t0 >= 3500, '9. nobody else edited: it waits and times out (was answered at once with its own edit): ' + short(w));
		});

		await section('a. create_vector closed path', async () => {
			const r = json(await call(B.client, 'create_vector', { kind: 'path', vertices: [[0, 0], [1, 0], [1, 1], [0, 1]], closed: true, position: [-3, 1, 0], rotation: [0, 0, 0], name: 'Traced' }));
			await h.eventually(() => onHost(A.page, r.uuid), (x) => !!x?.params, 'a. premise: the host has the traced shape', 20000);
			const o = await onHost(A.page, r.uuid);
			h.check(o?.params?.strokeWidth === 0 && o.params.fillType === 'solid', 'a. a closed path fills with NO stroke by default (was 0.03 m): ' + short(o?.params));
		});

		let rect1 = null;
		await section('b. set_geometry params.fill on a vector shape', async () => {
			rect1 = json(await call(B.client, 'create_vector', { kind: 'rect', width: 1, height: 1, position: [6, 1, 0], rotation: [0, 0, 0], fill: '#3366ff', name: 'Left' })).uuid;
			const r = json(await call(B.client, 'set_geometry', { updates: [{ uuid: rect1, params: { fill: '#ff2200', stroke: '#000000', strokeWidth: 0.02 } }] }));
			h.check(!r.error && !(r.updated ?? r.results ?? []).some?.((x) => x.errors), 'b. set_geometry takes fill / stroke as the hint says (was refused): ' + short(r));
			await h.eventually(() => onHost(A.page, rect1), (x) => x?.params?.fill === '#ff2200' && x.params.stroke === '#000000', 'b. the host draws it #ff2200 with a #000000 stroke', 20000);
		});

		await section('2. boolean_objects on two vector shapes', async () => {
			const right = json(await call(B.client, 'create_vector', { kind: 'ellipse', width: 1, height: 1, position: [6.5, 1, 0], rotation: [0, 0, 0], fill: '#22aa44', name: 'Right' })).uuid;
			const r = json(await call(B.client, 'boolean_objects', { object: rect1, cutter: right, op: 'union' }));
			h.check(!r.error && !r.updated?.[0]?.openEdges, '2. accepted with no open edges: ' + short(r));
			const o = await onHost(A.page, rect1);
			h.check(o?.gtype === 'Vector' && o.params?.fill === '#ff2200' && o.params?.strokeWidth === 0.02, '2. still a vector shape WITH its fill and stroke (was a mesh boolean: fill lost, open edges): ' + short(o));
			h.check((await onHost(A.page, right)) === null, '2. the cutter is merged in (gone)');
		});

		await section('1. edit_mesh select.mode "edges"', async () => {
			const box = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Bar', position: [-6, 0.1, 0], params: [1, 0.2, 0.2] }] })));
			const r = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', normal: 'up' }, ops: [{ op: 'extrude', distance: 0.1 }] }));
			// 110-int: #783 (mesh words) made edges a real mode, so the defect (edges silently ran as FACES) is gone either way: the
			// answer names the modes (before #783) or answers as an EDGE op (after: a box edge has faces on both sides)
			h.check(/select\.mode: faces or vertices|an edge extrudes from a BORDER/.test(String(r.error ?? '')), '1. refused, naming the modes or answering as edges (never ran as faces): ' + short(r));
		});

		await section('3. create_flow_nodes: wire two existing nodes', async () => {
			const made = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ ref: 'b', type: 'hudbutton', data: { element: 'start' } }, { ref: 'c', type: 'counter' }] }));
			const [b, c] = (made.created ?? []).map((x) => x.id);
			h.check(!!b && !!c, '3. premise: two nodes made: ' + short(made));
			const r = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', edges: [{ from: b, to: c }] }));
			h.check(r.edges === 1 && !r.error, '3. an edges-only call wires them (was "no nodes provided"): ' + short(r));
		});

		await section('5. a degree-sized value in a radians field', async () => {
			const r = json(await call(B.client, 'update_objects', { updates: [{ uuid: target, rotation: [0, -90, 0] }] }));
			// 110-int: #806 row 13b answers a past-a-full-turn rotation with a refusal that offers rotationDeg (shapeBatchCore)
			h.check(/RADIANS|radians[^"]*rotationDeg/.test(JSON.stringify(r)), '5. the answer says it is radians and how to send degrees: ' + short(r));
			json(await call(B.client, 'update_objects', { updates: [{ uuid: target, rotation: [0, 0, 0] }] }));
		});

		await section('6 + 7. a camera aimed with lookAt; frame words', async () => {
			const cam = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'camera', name: 'Shot', position: [0, 1.6, 4], lookAt: target }] })));
			await h.eventually(() => onHost(A.page, cam), (x) => !!x, '6. premise: the host has the camera', 20000);
			const o = await onHost(A.page, cam);
			const to = [0 - o.world[0], 0.5 - o.world[1], 0 - o.world[2]];
			const dot = -(o.plusZ[0] * to[0] + o.plusZ[1] * to[1] + o.plusZ[2] * to[2]);
			h.check(dot > 0, '6. the camera LOOKS at Target (its -Z toward it; was its back): dot ' + dot.toFixed(2));
			const shot = texts(await call(B.client, 'screenshot', { view: 'camera', uuid: cam }));
			h.check(/In the picture:[^.]*Target/.test(shot), '6. screenshot {view: camera} has Target in the picture: ' + (shot.match(/In the picture[^.]*\.|Nothing of the scene[^.]*\./)?.[0] ?? shot.slice(0, 120)));
			// 7: the same camera tilted to look at the sky (+70 deg up): nothing of the scene is in it
			json(await call(B.client, 'update_objects', { updates: [{ uuid: cam, rotation: [1.2, 0, 0] }] }));
			const sky = texts(await call(B.client, 'screenshot', { view: 'camera', uuid: cam }));
			console.log('   7. the camera answer: ' + (sky.match(/\{"camera".*/)?.[0] ?? '').slice(0, 900));
			h.check(!/Ground \(|Shot \(/.test(sky), '7. a camera looking at the sky over the ground: the frame words name neither Ground nor the camera itself (was "Ground (100 %)"): ' + (sky.match(/In the picture[^.]*\.|Nothing of the scene[^.]*\./)?.[0] ?? sky.slice(0, 120)));
		});

		await section('8. check_shapes {}', async () => {
			const r = json(await call(B.client, 'check_shapes', {}));
			h.check(r.scope === 'scene', '8. the default scope is the scene (was the agent page\'s own selection): ' + r.scope);
			h.check(!/"Shot"/.test(JSON.stringify([r.floating, r.inside, r.open])), '8. the camera marker is not in the lists: ' + short(r.words));
		});

		await section('10. edit_mesh on a cylinder, then shading', async () => {
			const cyl = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Cylinder', name: 'Head', position: [-3, 0.5, -3] }] })));
			const e = json(await call(B.client, 'edit_mesh', { object: cyl, select: { normal: 'up' }, ops: [{ op: 'extrude', distance: 0.2 }] }));
			h.check(/shading/.test(String(e.note ?? '')), '10. the edit says the round part draws faceted and how to round it: ' + short(e.note ?? e));
			const s = json(await call(B.client, 'edit_mesh', { object: cyl, ops: [{ op: 'shading', smooth: true }] }));
			h.check(!s.error, '10. edit_mesh op shading {smooth: true} runs (no tool set it before): ' + short(s));
			await h.eventually(() => onHost(A.page, cyl), (x) => x?.shading === 'smooth', '10. the host has it smooth-shaded', 20000);
		});
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
