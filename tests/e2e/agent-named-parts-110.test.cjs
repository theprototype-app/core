// Roadmap 110 (110-named-parts): a NAMED PART (faces saved on the mesh under a name) END TO END through the agent
// package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is
// read back on the HOST page (a second peer), where the part has to be true too (it replicates with the mesh).
// The requests are the scout's (11.1, "make the nose longer" needs no picture once the nose is named), one call each:
//   1  edit_mesh is listed with name / forget / parts and select.part, schema verbatim from the host's registry
//   2  "name the front face of this box nose": edit_mesh {name: "nose", select: {normal: "front"}}; the summary lists
//      it (1 face, 1 m2); the HOST holds the part on its copy of the mesh
//   3  edit ELSEWHERE (subdivide the back, inset the top): the nose is untouched (1 face), on the host too
//   4  "make the nose longer": edit_mesh {select: {part: "nose"}, ops: [inset, extrude 0.3]}: the nose grows to the 9
//      faces made from it and reaches z 0.8, on the host too; `changed` says so without a picture
//   5  a call that fails half way changes nothing (the part neither); undo_last takes request 4 back whole, part too
//   6  {parts: "suggest"} on a fresh box: six regions named by facing, nothing saved
//   7  a boolean cut through the nose (an edit that does not carry parts) SAYS so: partsLost ["nose"]
//   8  {forget}: the part is gone on the host as well
//   9  (110-named-parts-2) the PERSON's Edit Mesh tools carry parts: on the host, extrude then inset the crate's named
//      "lid" with the toolbox's own operators (commitFaceOp); the lid grows to the faces made from it (cap, walls,
//      ring), nothing is said lost, on the host AND in the agent's summary; the agent then edits the person-grown
//      part by name (select {part: "lid"}, move), one call; undo on the host brings the 2-triangle lid back
// Run: e2e-slot --dev <tree> 8098 -- node tests/e2e/agent-named-parts-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one mesh's parts: names, triangles per part, and each part's local z range
 * @param {any} page @param {string} uuid */
const partsOnHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o?.geometry) return null;
		const pos = o.geometry.attributes.position;
		const index = o.geometry.index;
		const count = (index ? index.count : pos.count) / 3;
		const p = o.geometry.userData?.__parts ?? null;
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		const out = { triangles: count, names: p?.names ?? null, lost: !!p?.lost, parts: /** @type {any} */ ({}) };
		if (p && !p.lost && p.bits?.length === count)
			p.names.forEach((/** @type {string} */ name, /** @type {number} */ i) => {
				let n = 0;
				let lo = Infinity;
				let hi = -Infinity;
				for (let t = 0; t < count; t++)
					if (p.bits[t] & (1 << i)) {
						n++;
						for (let c = 0; c < 3; c++) {
							const z = pos.getZ(index ? index.getX(t * 3 + c) : t * 3 + c);
							lo = Math.min(lo, z);
							hi = Math.max(hi, z);
						}
					}
				out.parts[name] = { tris: n, z: [r(lo), r(hi)] };
			});
		return out;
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
	console.error('SCRIPT FAILED: agent-named-parts-110 passed its ' + CAP_MS / 60000 + ' min cap');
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
		const props = tool?.inputSchema?.properties ?? {};
		h.check(!!props.name && !!props.forget && same(props.parts?.enum, ['suggest']) && !!props.select?.properties?.part, '1. edit_mesh takes name, forget, parts: "suggest" and select.part');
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
					{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Head', position: [0, 0.5, 0] },
					{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Crate', position: [3, 0.5, 0] },
					{ kind: 'primitive', primitive: 'Box', params: [0.2, 0.2, 2], name: 'Drill', position: [0, 0.5, 0.6] }
				]
			})
		);
		const [headId, crateId, drillId] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!headId && !!crateId && !!drillId, 'premise: two 1 m boxes and a drill were made: ' + short(made).slice(0, 120));
		await h.eventually(() => partsOnHost(A.page, headId), (o) => o?.triangles === 12, 'premise: the host has the head, 12 triangles', 20000);

		console.log('\n=== 2. "name the front face of this box nose" ===');
		const r2 = json(await call(B.client, 'edit_mesh', { verbose: true, object: headId, name: 'nose', select: { normal: 'front' } }));
		const nose2 = (r2.parts ?? []).find((/** @type {any} */ p) => p.name === 'nose');
		h.check(r2.ok === true && nose2?.faces === 1 && nose2.triangles === 2 && nose2.area === 1, '2. one call, in one try: the part "nose" = 1 face, 2 triangles, 1 m2: ' + short(r2.error ?? r2.parts));
		h.check(same(r2.changed?.counts?.before, r2.changed?.counts?.after), '2. changed: the mesh itself did not change');
		const sum = json(await call(B.client, 'edit_mesh', { object: headId, ops: [] }));
		h.check(same((sum.parts ?? []).map((/** @type {any} */ p) => [p.name, p.faces]), [['nose', 1]]), '2. the mesh summary (ops: []) lists the part: ' + short(sum.parts));
		await h.eventually(() => partsOnHost(A.page, headId), (o) => o?.parts?.nose?.tris === 2 && same(o.parts.nose.z, [0.5, 0.5]), '2. the HOST holds the part on its copy: 2 triangles at z 0.5', 20000);

		console.log('\n=== 3. edit elsewhere: subdivide the back, inset the top ===');
		const r3 = json(await call(B.client, 'edit_mesh', { object: headId, ops: [{ op: 'subdivide', select: { normal: 'back' } }, { op: 'inset', amount: 0.2, select: { normal: 'top' } }] }));
		const nose3 = (r3.updated?.[0]?.parts ?? []).find((/** @type {any} */ p) => p.name === 'nose');
		h.check(r3.updated?.[0]?.ok === true && nose3?.faces === 1 && nose3.triangles === 2, '3. the nose untouched: 1 face (the mesh grew to ' + r3.updated?.[0]?.faces + ' faces): ' + short(r3.error ?? nose3));
		await h.eventually(() => partsOnHost(A.page, headId), (o) => o?.triangles > 12 && o?.parts?.nose?.tris === 2, '3. on the host too: more triangles, the nose still 2', 20000);

		console.log('\n=== 4. "make the nose longer" ===');
		const r4 = json(await call(B.client, 'edit_mesh', { verbose: true, object: headId, select: { part: 'nose' }, ops: [{ op: 'inset', amount: 0.1 }, { op: 'extrude', distance: 0.3 }] }));
		const nose4 = (r4.updated?.[0]?.parts ?? []).find((/** @type {any} */ p) => p.name === 'nose');
		h.check(r4.updated?.[0]?.ok === true && nose4?.faces === 9, '4. one call, in one try: the nose = the 9 faces made from it (inset ring, four walls, cap): ' + short(r4.error ?? nose4));
		h.check(nose4?.bounds?.min?.[2] === 0.5 && nose4?.bounds?.max?.[2] === 0.8, '4. it reaches from z 0.5 to 0.8: ' + short(nose4?.bounds));
		h.check(r4.changed?.bounds?.after?.max?.[2] === 0.8 && r4.changed?.bounds?.before?.max?.[2] === 0.5, '4. changed.bounds (world) says the mesh is 30 cm longer in z, no picture: ' + short(r4.changed?.bounds));
		await h.eventually(() => partsOnHost(A.page, headId), (o) => o?.parts?.nose && same(o.parts.nose.z, [0.5, 0.8]), '4. on the host: the nose reaches z 0.8', 20000);
		const host4 = await partsOnHost(A.page, headId);

		console.log('\n=== 5. a call that fails half way; undo ===');
		const bad = json(await call(B.client, 'edit_mesh', { object: headId, select: { part: 'nose' }, ops: [{ op: 'extrude', distance: 0.2 }, { op: 'bridge' }] }));
		h.check(!!(bad.error ?? bad.updated?.[0]?.error), '5. the second op cannot run: ' + short(bad.error ?? bad.updated?.[0]?.error));
		await new Promise((r) => setTimeout(r, 1500));
		h.check(same(await partsOnHost(A.page, headId), host4), '5. all taken back on the host, the part as it was');
		const undone = json(await call(B.client, 'undo_last'));
		await h.eventually(() => partsOnHost(A.page, headId), (o) => o?.parts?.nose?.tris === 2 && same(o.parts.nose.z, [0.5, 0.5]), '5. undo_last takes request 4 back whole on the host, the part too: ' + short(undone).slice(0, 80), 20000);
		const unknown = json(await call(B.client, 'edit_mesh', { object: headId, select: { part: 'ear' }, ops: [] }));
		h.check(/no part "ear" \(it has "nose"\)/.test(String(unknown.error)), '5. a part that does not exist is said, with the ones that do: ' + short(unknown.error));

		console.log('\n=== 6. the app guesses the parts ===');
		const r6 = json(await call(B.client, 'edit_mesh', { object: crateId, parts: 'suggest' }));
		h.check(r6.by === 'creases' && same((r6.suggested ?? []).map((/** @type {any} */ p) => p.name).sort(), ['back', 'bottom', 'front', 'left', 'right', 'top']), '6. six regions named by facing: ' + short(r6.suggested?.map((/** @type {any} */ p) => p.name)));
		const crate = await partsOnHost(A.page, crateId);
		h.check(crate && crate.names === null, '6. nothing saved (the host has no parts on the crate)');

		console.log('\n=== 7. a boolean cut through the nose says the part was lost ===');
		await call(B.client, 'edit_mesh', { object: headId, select: { part: 'nose' }, ops: [{ op: 'extrude', distance: 0.3 }] });
		const cut = json(await call(B.client, 'boolean_objects', { object: headId, cutter: drillId, op: 'subtract' }));
		const after = json(await call(B.client, 'edit_mesh', { object: headId, ops: [] }));
		const lostOrKept = (after.parts ?? []).some((/** @type {any} */ p) => p.name === 'nose') || same(after.partsLost, ['nose']);
		h.check(!cut.error && lostOrKept, '7. after the cut the nose is either still there or SAID lost (partsLost): ' + short({ cut: cut.error ?? 'ok', parts: after.parts, lost: after.partsLost }));
		console.log('   7. the boolean ' + (same(after.partsLost, ['nose']) ? 'does not carry parts: said lost' : 'kept the part'));

		console.log('\n=== 8. forget ===');
		await call(B.client, 'edit_mesh', { object: crateId, name: 'lid', select: { normal: 'top' } });
		await h.eventually(() => partsOnHost(A.page, crateId), (o) => o?.parts?.lid?.tris === 2, '8. premise: the host has the lid', 20000);
		const gone = json(await call(B.client, 'edit_mesh', { object: crateId, forget: 'lid' }));
		h.check(gone.ok === true && gone.parts === undefined, '8. {forget: "lid"} in one call: ' + short(gone.error ?? gone.note));
		await h.eventually(() => partsOnHost(A.page, crateId), (o) => o && same(o.names, []), '8. the host forgot it too', 20000);

		console.log('\n=== 9. the person extrudes and insets a named part with Edit Mesh: the part grows with it ===');
		await call(B.client, 'edit_mesh', { object: crateId, name: 'lid', select: { normal: 'top' } });
		await h.eventually(() => partsOnHost(A.page, crateId), (o) => o?.parts?.lid?.tris === 2, '9. premise: the host has the lid', 20000);
		const person = await A.page.evaluate((u) => {
			const s = window.__tp.test.v1;
			const fe = s.faceEdit;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			const geo = () => g.getObjectByProperty('uuid', u).geometry;
			const lidTris = () => {
				const p = geo().userData.__parts;
				const i = p.names.indexOf('lid');
				return p.bits.map((/** @type {number} */ b, /** @type {number} */ t) => (b & (1 << i) ? t : -1)).filter((/** @type {number} */ t) => t >= 0);
			};
			fe.exitFaceEdit?.();
			fe.enterFaceEdit(u);
			fe.setFaceSubmode?.('faces');
			const store = fe.faceEditSelectedTris;
			store.set(lidTris());
			const extruded = fe.commitFaceOp('extrude', 0.25);
			const afterExtrude = lidTris().length;
			store.set(lidTris().slice(0, 2)); // the cap (its indices survive the op)
			const inset = fe.commitFaceOp('inset', 0.2);
			const out = { extruded, afterExtrude, inset, afterInset: lidTris().length, lost: !!geo().userData.__parts.lost, folded: geo().groups.some((/** @type {any} */ gr) => gr.materialIndex >= 1024) };
			fe.exitFaceEdit();
			s.editSession.sealEditHistorySession(); // the Done path
			s.lockControl.letGoOf([u]); // ...and the person lets go of the crate (Edit Mesh keeps it locked until then)
			return out;
		}, crateId);
		h.check(person.extruded === true && person.afterExtrude === 10, '9. the person\'s extrude: the lid = cap + four walls (10 triangles): ' + short(person));
		h.check(person.inset === true && person.afterInset === 18, '9. the person\'s inset of the cap: the lid = inner cap + ring + walls (18 triangles): ' + short(person));
		h.check(person.lost === false && person.folded === false, '9. nothing said lost, no folded slot left on the mesh');
		// the agent sees the unlock a moment after Done (the lock message has to reach it)
		/** @type {any} */ let seen = null;
		for (let i = 0; i < 20 && !seen?.parts; i++) {
			seen = json(await call(B.client, 'edit_mesh', { object: crateId, ops: [] }));
			if (!seen?.parts) await new Promise((r) => setTimeout(r, 1000));
		}
		const lid9 = (seen.parts ?? []).find((/** @type {any} */ p) => p.name === 'lid');
		h.check(lid9?.triangles === 18 && seen.partsLost === undefined, '9. the agent sees the grown lid (it replicated with the mesh): ' + short(seen.parts ?? seen.partsLost));
		const moved = json(await call(B.client, 'edit_mesh', { object: crateId, ops: [{ op: 'move', distance: 0.1, select: { part: 'lid', normal: 'top' } }] }));
		const lidMoved = (moved.updated?.[0]?.parts ?? []).find((/** @type {any} */ p) => p.name === 'lid');
		h.check(moved.updated?.[0]?.ok === true && lidMoved?.triangles === 18 && lidMoved?.bounds?.max?.[1] > lid9?.bounds?.max?.[1], '9. AI: the agent edits the person-grown part by name in one call: ' + short(moved.error ?? lidMoved));
		await h.eventually(() => partsOnHost(A.page, crateId), (o) => o?.parts?.lid?.tris === 18 && !o.lost, '9. the host holds the 18-triangle lid after the agent\'s move', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
	process.exit(2); // finish exits; reaching here means it hung
});
