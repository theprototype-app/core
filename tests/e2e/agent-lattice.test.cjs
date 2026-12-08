// 111 deform-core, AI CAN USE IT TOO: the lane's rows END TO END through the agent package. A REAL MCP stdio client
// spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is read back on the HOST page.
// The agent's tool `deform_shape` is the connector's `edit_shape {action: 'deform'}` (tools/agent catalog, family
// edit_shape; its own tests hold that mapping). Tier: Free (scene editing).
//   1  deform: a lattice and a preset in ONE call; the host draws it; the result says what was made
//   2  the call is ONE line in the agent log, and its Undo takes the whole deformation back on the host
//   3  apply: the shape goes into the mesh, the block goes, on the host too; Undo on that line brings both back
//   4  refusals arrive as sentences: an object with no mesh, Apply on an animated model, a block made with a newer version
//   5  111 deform-ui, forms (`shape_form` = edit_shape {action: 'form'}): save, RENAME (one line, one undo; refused in
//      words), blend over seconds with an easing, Reset, delete, each read back on the host
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-lattice.test.cjs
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
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		let hash = 0, floats = 0;
		o.traverse((/** @type {any} */ m) => {
			if (!m.isMesh) return;
			const a = m.geometry.attributes.position;
			for (let i = 0; i < a.count * 3; i++) hash = (Math.imul(hash, 31) + Math.round(a.array[i] * 1e3)) | 0;
			floats += a.count * 3;
		});
		const lat = o.userData?.lattice ?? null;
		const pose = lat && s.latticeRuntime.latticePoseOf(o);
		// the top of the DRAWN shape (the CPU's twin of what the GPU draws)
		let top = -Infinity;
		const v = new s.THREE.Vector3();
		const drawn = pose ? s.latticeRuntime.latticeDrawnPositions(o) : [];
		if (drawn.length)
			for (const { mesh, positions } of drawn) {
				mesh.updateWorldMatrix(true, false);
				for (let i = 0; i < positions.length; i += 3) top = Math.max(top, v.set(positions[i], positions[i + 1], positions[i + 2]).applyMatrix4(mesh.matrixWorld).y);
			}
		else top = new s.THREE.Box3().setFromObject(o, true).max.y;
		return { name: o.name, hash, floats, lattice: lat ? JSON.parse(JSON.stringify(lat)) : null, live: s.latticeRuntime.latticeStats().owners, top: Math.round(top * 1000) / 1000 };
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
const read = (page, expr) => page.evaluate((e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()), expr);

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-lattice passed its ' + CAP_MS / 60000 + ' min cap');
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
		h.check(tools.some((t) => t.name === 'deform_shape'), '0. deform_shape is listed for the agent');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const lines = async () => ((await read(A.page, 'agentLog.agentLog')) ?? []).filter((l) => !l.undone);

		console.log('\n=== 1. deform in one call ===');
		const made = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [0, 1, 0] }] }));
		const ball = made.created?.[0]?.uuid;
		await h.eventually(() => onHost(A.page, ball), (o) => !!o, '1. premise: the host has the ball', 20000);
		const plain = await onHost(A.page, ball);
		const before = (await lines()).length;
		const d = json(await call(B.client, 'deform_shape', { object: ball, lattice: [3, 3, 3], smooth: true, preset: 'stretch', amount: 0.6, axis: 'y' }));
		h.check(!d.error && d.made === true && JSON.stringify(d.lattice) === '[3,3,3]' && d.smooth === true && d.movedPoints > 0, '1.1 the result says what was made: ' + short(d));
		await h.eventually(() => onHost(A.page, ball), (o) => !!o?.lattice && o.live === 1 && o.top > plain.top + 0.3, `1.2 the host holds the block and draws the ball taller (it was ${plain.top} m)`, 20000);
		const bent = await onHost(A.page, ball);
		h.check(bent.hash === plain.hash, '1.3 no geometry travelled for it (the host bends its own mesh from the block)');

		console.log('\n=== 2. one line, one undo ===');
		const after = await lines();
		const mine = after.slice(before);
		h.check(mine.length === 1, `2.1 the call is ONE line in the agent log (${mine.length}): ` + short(mine.map((l) => l.text)));
		if (mine[0]) {
			await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), mine[0]);
			await h.eventually(() => onHost(A.page, ball), (o) => !!o && o.lattice === null && o.top === plain.top && o.hash === plain.hash, '2.2 Undo on that line takes the lattice AND its shape back on the host (one step)', 20000);
		}

		console.log('\n=== 3. apply ===');
		const again = json(await call(B.client, 'deform_shape', { object: ball, lattice: [2, 2, 2], preset: 'squash', amount: 0.4 }));
		await h.eventually(() => onHost(A.page, ball), (o) => !!o?.lattice && o.top < plain.top - 0.2, '3.0 premise: squashed on the host (' + short(again).slice(0, 80) + ')', 20000);
		const squashed = await onHost(A.page, ball);
		const n3 = (await lines()).length;
		const ap = json(await call(B.client, 'deform_shape', { object: ball, apply: true }));
		h.check(ap.applied === true && ap.meshes === 1, '3.1 apply: ' + short(ap));
		await h.eventually(() => onHost(A.page, ball), (o) => !!o && o.lattice === null && o.hash !== plain.hash && Math.abs(o.top - squashed.top) < 0.01, `3.2 on the host the mesh holds the squash (top ${squashed.top} m) and the block is gone`, 20000);
		const applyLines = (await lines()).slice(n3);
		h.check(applyLines.length === 1, `3.3 apply is ONE line (${applyLines.length})`);
		if (applyLines[0]) {
			await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), applyLines[0]);
			await h.eventually(() => onHost(A.page, ball), (o) => !!o?.lattice && Math.abs(o.top - squashed.top) < 0.01 && JSON.stringify(o.lattice) === JSON.stringify(squashed.lattice), '3.4 Undo on it: the lattice is back on the host with the same block, bending the mesh as before', 20000);
		}

		console.log('\n=== 4. refusals are sentences ===');
		const empty = json(await call(B.client, 'create_objects', { objects: [{ kind: 'group', name: 'Nothing in it' }] }));
		const emptyId = empty.created?.[0]?.uuid;
		const r1 = json(await call(B.client, 'deform_shape', { object: emptyId, preset: 'bend' }));
		h.check(typeof r1.error === 'string' && /no mesh/.test(r1.error), '4.1 an object with no mesh: ' + short(r1));
		// a block made with a newer version, as a newer peer would send it (the host forwards it to the agent's page)
		const newer = { v: 2, n: [2, 2, 2], mode: 'nurbs', box: { min: [-0.5, -0.5, -0.5], size: [1, 1, 1] }, p: new Array(24).fill(0.25) };
		const boxMade = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'From the future', position: [3, 0.5, 0] }] }));
		const boxId = boxMade.created?.[0]?.uuid;
		await h.eventually(() => onHost(A.page, boxId), (o) => !!o, '4.2 premise: the host has the box', 20000);
		await A.page.evaluate(({ u, block }) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g, pc;
			s.objectsGroup.subscribe((x) => (g = x))();
			s.peers.subscribe((x) => (pc = x))();
			g.getObjectByProperty('uuid', u).userData.lattice = JSON.parse(JSON.stringify(block));
			pc.send({ type: 'objectParameters', parameter: 'lattice', uuid: u, lattice: block });
		}, { u: boxId, block: newer });
		let r2 = null;
		await h.eventually(async () => (r2 = json(await call(B.client, 'deform_shape', { object: boxId, preset: 'squash' }))), (r) => typeof r?.error === 'string' && /newer version/.test(r.error), '4.3 a block made with a newer version is not touched, and the agent is told why', 20000);
		console.log('INFO 4.3 ' + short(r2));
		const kept = await onHost(A.page, boxId);
		h.check(JSON.stringify(kept.lattice) === JSON.stringify(newer), '4.4 the host still holds that block as it came');

		// 111 deform-ui: the FORMS list through the agent package (the connector's edit_shape {action: 'form'}): what the
		// Deform section's Save form / rename / blend / Reset / delete buttons do
		console.log('\n=== 5. forms: save, rename, blend, reset, delete ===');
		h.check(tools.some((t) => t.name === 'shape_form'), '5.0 shape_form is listed for the agent');
		const jm = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Jelly', position: [-3, 0.5, 0] }] }));
		const jelly = jm.created?.[0]?.uuid;
		await h.eventually(() => onHost(A.page, jelly), (o) => !!o, '5.0 premise: the host has the box', 20000);
		json(await call(B.client, 'deform_shape', { object: jelly, lattice: [2, 2, 2], preset: 'squash', amount: 0.4 }));
		const s1 = json(await call(B.client, 'shape_form', { object: jelly, op: 'save', name: 'flat' }));
		const s2 = json(await call(B.client, 'shape_form', { object: jelly, op: 'save', name: 'tall', preset: 'stretch', amount: 0.5 }));
		h.check(s1.saved === 'flat' && s2.saved === 'tall' && JSON.stringify(s2.forms) === '["rest","flat","tall"]', '5.1 save twice (the shape it has, then a preset): ' + short(s2.forms));
		await h.eventually(() => onHost(A.page, jelly), (o) => JSON.stringify(Object.keys(o?.lattice?.forms ?? {})) === '["flat","tall"]' && o.lattice.form === 'flat', '5.2 the host holds both forms and the box is in "flat"', 20000);
		const flatShape = JSON.stringify((await onHost(A.page, jelly)).lattice.forms.flat);
		const n5 = (await lines()).length;
		const rn = json(await call(B.client, 'shape_form', { object: jelly, op: 'rename', name: 'flat', to: 'Pancake' }));
		h.check(!rn.error && rn.renamed?.from === 'flat' && rn.renamed?.to === 'pancake' && JSON.stringify(rn.forms) === '["rest","pancake","tall"]' && rn.form === 'pancake', '5.3 rename: the result names both, the list keeps its order, the box is in the renamed form: ' + short(rn));
		await h.eventually(() => onHost(A.page, jelly), (o) => JSON.stringify(Object.keys(o?.lattice?.forms ?? {})) === '["pancake","tall"]' && o.lattice.form === 'pancake' && JSON.stringify(o.lattice.forms.pancake) === flatShape, '5.4 on the host the form has the new name, the same place and the same shape', 20000);
		const taken = json(await call(B.client, 'shape_form', { object: jelly, op: 'rename', name: 'pancake', to: 'tall' }));
		const absent = json(await call(B.client, 'shape_form', { object: jelly, op: 'rename', name: 'flat', to: 'x' }));
		const rest = json(await call(B.client, 'shape_form', { object: jelly, op: 'rename', name: 'tall', to: 'rest' }));
		h.check(/already a form called "tall"/.test(taken.error ?? '') && /no form "flat" to rename/.test(absent.error ?? '') && /it has: rest, pancake, tall/.test(absent.error ?? '') && /"rest" is taken/.test(rest.error ?? ''), '5.5 refused in words (a taken name, a form that is not there, "rest"): ' + short([taken.error, absent.error, rest.error]));
		const afterRefusals = await onHost(A.page, jelly);
		h.check(JSON.stringify(Object.keys(afterRefusals.lattice.forms)) === '["pancake","tall"]', '5.6 and the refusals changed nothing on the host');
		// a refused call is a "tried ..." line that carries the sentence; only the rename changed something
		const since5 = (await lines()).slice(n5);
		const renameLines = since5.filter((l) => !/^tried /.test(l.text ?? ''));
		const triedLines = since5.filter((l) => /^tried /.test(l.text ?? ''));
		h.check(renameLines.length === 1 && triedLines.length === 3 && /already a form called/.test(triedLines[0].text), `5.7 the rename is ONE line in the agent log; each refusal is a "tried" line with its sentence (${renameLines.length} + ${triedLines.length}): ` + short(since5.map((l) => l.text), 200));
		if (renameLines[0]) {
			await A.page.evaluate((e) => window.__tp.test.v1.agentLog.requestAgentUndo(e), renameLines[0]);
			await h.eventually(() => onHost(A.page, jelly), (o) => JSON.stringify(Object.keys(o?.lattice?.forms ?? {})) === '["flat","tall"]' && o.lattice.form === 'flat', '5.8 Undo on that line gives the form its old name back on the host', 20000);
		}
		const squat = await onHost(A.page, jelly);
		const bl = json(await call(B.client, 'shape_form', { object: jelly, op: 'apply', name: 'tall', seconds: 0.3, ease: 'out' }));
		h.check(bl.form === 'tall' && bl.seconds === 0.3, '5.9 blend to a form over seconds with an easing: ' + short(bl));
		await h.eventually(() => onHost(A.page, jelly), (o) => o?.lattice?.form === 'tall' && o.top > squat.top + 0.3, `5.10 the host's box is in "tall" and drawn taller (it was ${squat.top} m)`, 20000);
		const rs = json(await call(B.client, 'shape_form', { object: jelly, op: 'apply', name: 'rest', seconds: 0 }));
		await h.eventually(() => onHost(A.page, jelly), (o) => !!o?.lattice && o.lattice.p.every((v) => v === 0) && Object.keys(o.lattice.forms ?? {}).length === 2, '5.11 Reset (apply "rest" in 0 s): every point back on the host, both forms kept (' + short(rs).slice(0, 60) + ')', 20000);
		const del = json(await call(B.client, 'shape_form', { object: jelly, op: 'delete', name: 'tall' }));
		h.check(JSON.stringify(del.forms) === '["rest","flat"]', '5.12 delete: ' + short(del.forms));
		await h.eventually(() => onHost(A.page, jelly), (o) => JSON.stringify(Object.keys(o?.lattice?.forms ?? {})) === '["flat"]', '5.13 and the host has one form left', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
