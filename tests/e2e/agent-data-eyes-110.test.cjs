// Roadmap 110 (110-data-eyes): AI eyes, data first, END TO END through the agent package: a REAL MCP stdio client
// spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and what the answers say is checked against what the
// HOST page (a second peer) holds. The requests are the parity scout's own for this lane's rows (mac-ai-parity-scout,
// top-15 rows 4, 5, 12, 15): each question the scout answered with a picture or by reading every face back is ONE
// data call here, done in one try, no workaround.
//   1  the listing: probe {relate, measure}, edit_mesh {summary}, screenshot {shading, projection, dims, selection,
//      only}, create_objects kind measurement; no tool says "screenshot after each change"
//   2  request 4, "align these five lamps along that wall" (row 5): ONE update_objects, whose `changed` says what moved
//      from where to where, then ONE probe {relate: [lamps…, wall]}: in front of it, a straight row, evenly spaced,
//      parallel to it, all the same gap. The scout's first try (a row on world X behind the wall) reads as wrong
//   3  request 3, "trace … as a flat shape" (rows 5, 15): the scout's own call (-90 into a radian field) answers
//      `changed` with the box it fills, probe {relate: [shape, "ground"]} says tilted and through the ground; after
//      the fix it says on the ground, lying flat
//   4  request 7, "three loop cuts around the arm" (row 4): edit_mesh {summary: true} after the scout's first cut
//      says no ring around x; after three plane cuts it says three closed loops around x at -0.25, 0, 0.25
//   5  requests 1 / 2, "10 cm taller" (rows 12, 15): the edit's `changed` says taller by 0.1 m, probe {measure}
//      bottom to top says 1.1, create_objects kind measurement leaves the dimension line on the host
//   6  row 15: undo_last {preview} carries what it would take back; a boolean's answer says what it did to the size
//   7  the picture fallbacks answer a picture AND their numbers (dims, projection, shading, only, selection)
// Run: e2e-slot --dev <tree> 8058 -- node tests/e2e/agent-data-eyes-110.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** what the HOST holds for one object: its position, its world box, its triangles, a measurement's points
 * @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		o.updateWorldMatrix(true, true);
		const min = [Infinity, Infinity, Infinity];
		const max = [-Infinity, -Infinity, -Infinity];
		let triangles = 0;
		o.traverse((/** @type {any} */ m) => {
			const pos = m.isMesh ? m.geometry?.attributes?.position : null;
			if (!pos) return;
			triangles += (m.geometry.index ? m.geometry.index.count : pos.count) / 3;
			for (let i = 0; i < pos.count; i++) {
				const e = m.matrixWorld.elements;
				const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
				const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
				for (let a = 0; a < 3; a++) {
					min[a] = Math.min(min[a], p[a]);
					max[a] = Math.max(max[a], p[a]);
				}
			}
		});
		return { name: o.name, position: o.position.toArray().map(r), min: min.map(r), max: max.map(r), triangles, measure: o.userData?.measure?.points ?? null, slots: Array.isArray(o.material) ? o.material.length : 1 };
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
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps = 0.002) => typeof a === 'number' && Math.abs(a - b) <= eps;

// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-data-eyes-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	/** how many tool calls each request took (the report says the calls) @type {Record<string, string[]>} */
	const calls = {};
	const ask = async (/** @type {string} */ request, /** @type {string} */ name, /** @type {any} */ args) => {
		(calls[request] ??= []).push(name);
		return json(await call(B.client, name, args));
	};
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);

		console.log('\n=== 1. the listing ===');
		const tools = (await B.client.listTools()).tools;
		const tool = (/** @type {string} */ n) => tools.find((t) => t.name === n);
		const hostProbe = await A.page.evaluate(() => {
			const t = window.__tp.test.v1.aiTools.getAiTools().find((x) => (x.function || x).name === 'probe');
			return JSON.stringify((t.function || t).parameters);
		});
		h.check(JSON.stringify(tool('probe')?.inputSchema) === hostProbe, '1. probe schema = the host registry, verbatim');
		h.check(['relate', 'measure'].every((k) => tool('probe')?.inputSchema?.properties?.[k]?.type === 'array') && /relate: \[a, b\]/.test(tool('probe')?.description ?? ''), '1. probe lists relate and measure, and its text says what they answer');
		h.check(tool('edit_mesh')?.inputSchema?.properties?.summary?.type === 'boolean' && /summary: true/.test(tool('edit_mesh')?.description ?? ''), '1. edit_mesh lists summary');
		h.check(['shading', 'projection', 'dims', 'selection', 'only'].every((k) => tool('screenshot')?.inputSchema?.properties?.[k]), '1. screenshot lists shading, projection, dims, selection, only');
		h.check((tool('create_objects')?.inputSchema?.properties?.objects?.items?.properties?.kind?.enum ?? []).includes('measurement'), '1. create_objects lists kind measurement');
		h.check(tools.length > 20 && tools.every((t) => !/screenshot after each change/i.test(t.description ?? '')), '1. no tool says to take a screenshot after each change');
		// the local bridge lists its own screenshot text; the GUIDANCE lines are appended for the connector (catalog.js
		// withGuidance -> catalog.json), so the data-first line is read where it is listed
		const listed = JSON.parse(require('fs').readFileSync(path.join(agentDir, 'catalog.json'), 'utf8'));
		const listedShot = listed.tools.find((/** @type {any} */ t) => t.name === 'screenshot');
		h.check(/answer's `changed`/.test(listedShot?.description ?? '') && /answer's `changed`/.test(listed.instructions ?? ''), '1. the connector\'s screenshot text and instructions (catalog.json) carry the data-first line, naming changed');
		h.check(String(listedShot?.description ?? '').startsWith(tool('screenshot')?.description ?? '?'), '1. … and the bridge\'s own screenshot text is that text\'s start (one source)');

		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		console.log('\n=== 2. request 4: "align these five lamps along that wall" ===');
		const TURN = 0.5236;
		const lampSpecs = [[-1, 2.5], [0.6, 3.1], [1.9, 1.7], [-2.2, 3.4], [2.8, 2.9]].map(([x, z], i) => ({ kind: 'primitive', primitive: 'Cylinder', params: [0.15, 0.15, 1.5], name: 'Lamp ' + (i + 1), position: [x, 0.75, z] }));
		const seed = json(await call(B.client, 'create_objects', { verbose: true, objects: [{ kind: 'primitive', primitive: 'Box', params: [6, 2.5, 0.2], name: 'Wall', position: [0, 1.25, 0], rotation: [0, TURN, 0] }, ...lampSpecs] }));
		const [wallId, ...lampIds] = (seed.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!wallId && lampIds.length === 5 && lampIds.every(Boolean), 'premise: a 6 m wall turned 30 degrees and five lamps were made');
		h.check(seed.changed?.added === 6 && seed.changed?.objects?.length === 6 && seed.changed.objects.every((/** @type {any} */ o) => o.what[0] === 'added' && o.bounds?.after), '2. create_objects answers changed: 6 added, each with the box it fills: ' + short(seed.changed?.say));
		// the scout's arithmetic (n35): along the wall, half its depth + the lamp's radius + 2 cm off its front
		const alongDir = [Math.cos(TURN), -Math.sin(TURN)];
		const normal = [Math.sin(TURN), Math.cos(TURN)];
		const spots = [-2.4, -1.2, 0, 1.2, 2.4].map((s) => [s * alongDir[0] + 0.27 * normal[0], 0.75, s * alongDir[1] + 0.27 * normal[1]]);
		const moved = await ask('request 4', 'update_objects', { verbose: true, updates: lampIds.map((uuid, i) => ({ uuid, position: spots[i] })) });
		h.check(moved.changed?.objects?.length === 5 && moved.changed.objects.every((/** @type {any} */ o, /** @type {number} */ i) => same(o.what, ['moved']) && near(o.position?.after?.[0], spots[i][0]) && near(o.position?.after?.[2], spots[i][2]) && Array.isArray(o.position?.before)), '2. update_objects answers changed: five moved, each from where to where: ' + short(moved.changed?.say).slice(0, 140));
		const row = await ask('request 4', 'probe', { relate: [...lampIds, wallId] });
		h.check(row.count === 5 && row.summary?.relation === 'in front of', '2. ONE probe {relate}: each lamp is in front of the wall: ' + short(row.summary?.say));
		h.check(row.summary?.straight === true && row.summary?.even === true && same(row.summary?.spacing, [1.2, 1.2, 1.2, 1.2]), '2. … a straight row, evenly spaced 1.2 m apart (spacing ' + short(row.summary?.spacing) + ', off ' + row.summary?.off + ')');
		h.check(row.summary?.angleToB === 0 && row.summary?.sameGap === true && near(row.summary?.gapToB?.[0], 0.02), '2. … parallel to the wall, every lamp 2 cm off it (gapToB ' + short(row.summary?.gapToB) + ')');
		await h.eventually(() => onHost(A.page, lampIds[4]), (o) => !!o && near(o.position[0], spots[4][0]) && near(o.position[2], spots[4][2]), '2. the host has the lamps where the answer says', 20000);
		h.check(calls['request 4'].join() === 'update_objects,probe', '2. request 4 took 2 calls, no picture: ' + calls['request 4'].join(', '));
		// the scout's first try: a row on world X, behind the wall
		await call(B.client, 'update_objects', { updates: lampIds.map((uuid, i) => ({ uuid, position: [-2.4 + i * 1.2, 0.75, -2.6] })) });
		const wrong = json(await call(B.client, 'probe', { relate: [...lampIds, wallId] }));
		h.check(wrong.summary?.angleToB === 30 && wrong.summary?.sameGap === false && wrong.items?.every((/** @type {any} */ i) => i.relation.includes('behind')), '2. the wrong row reads as wrong in the numbers: behind the wall, 30 degrees to it: ' + short(wrong.summary?.say));

		console.log('\n=== 3. request 3: "… as a flat shape" ===');
		const outline = [[-2, -1], [0.5, -1], [0.5, -1.5], [2, 0], [0.5, 1.5], [0.5, 1], [-2, 1]];
		const traced = await ask('request 3', 'create_vector', { verbose: true, kind: 'path', vertices: outline, closed: true, name: 'Trace', position: [-8, 0, 0], rotation: [-90, 0, 0] });
		const traceId = traced.changed?.objects?.[0]?.uuid;
		const box0 = traced.changed?.objects?.[0]?.bounds?.after;
		h.check(!!traceId && traced.changed?.added === 1 && box0 && box0.min[1] < -0.3 && box0.max[1] > 0.3, '3. create_vector answers changed with the box the shape fills: it runs through the ground (y ' + box0?.min?.[1] + ' to ' + box0?.max?.[1] + '), not flat');
		const tilted = await ask('request 3', 'probe', { relate: [traceId, 'ground'] });
		h.check(same(tilted.relation, ['sunk into']) && tilted.a?.lies === 'tilted' && tilted.a?.tiltDeg > 20, '3. probe {relate: [shape, "ground"]} says it: ' + short(tilted.say));
		const fixed = await ask('request 3', 'update_objects', { verbose: true, updates: [{ uuid: traceId, rotation: [-1.5708, 0, 0] }] });
		h.check(fixed.changed?.objects?.[0]?.what?.includes('turned') && fixed.changed.objects[0].turnedDeg > 20, '3. the fix answers changed: turned ' + fixed.changed?.objects?.[0]?.turnedDeg + ' deg: ' + short(fixed.changed?.say).slice(0, 120));
		const flat = await ask('request 3', 'probe', { relate: [traceId, 'ground'] });
		h.check(same(flat.relation, ['on']) && flat.a?.lies === 'flat' && flat.a?.tiltDeg === 0, '3. … and now: ' + short(flat.say));
		await h.eventually(() => onHost(A.page, traceId), (o) => !!o && Math.abs(o.min[1]) < 0.01 && Math.abs(o.max[1]) < 0.01, '3. on the host the shape lies in the ground plane', 20000);

		console.log('\n=== 4. request 7: "three loop cuts around the arm" ===');
		const armMade = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 0.2, 0.2], name: 'Arm', position: [8, 1, 0] }] }));
		const armId = armMade.created?.[0]?.uuid;
		const plain = await ask('request 7', 'edit_mesh', { object: armId, summary: true });
		h.check(plain.count === 6 && same(plain.items, []) && same(plain.summary?.counts, { faces: 6, triangles: 12, vertices: 8, edges: 12 }) && plain.summary?.closedLoops === 0 && plain.summary?.closed === true, '4. edit_mesh {summary: true} on the plain arm: ' + short(plain.summary?.say));
		h.check(JSON.stringify(plain).length < 2600, '4. the summary is narrow: ' + JSON.stringify(plain).length + ' characters, no face or vertex list');
		// the scout's first cut (n65): accepted, and wrong; its shot showed nothing
		const cut1 = await ask('request 7', 'edit_mesh', { verbose: true, object: armId, select: { normal: 'top' }, ops: [{ op: 'loop_cut', cuts: 3 }] });
		const after1 = await ask('request 7', 'edit_mesh', { object: armId, summary: true });
		const ringsX = (/** @type {any} */ s) => (s?.loops ?? []).filter((/** @type {any} */ l) => l.around === 'x' && l.edges === 4).map((/** @type {any} */ l) => l.at).sort((/** @type {number} */ a, /** @type {number} */ b) => a - b);
		h.check(cut1.updated?.[0]?.ok === true && !same(ringsX(after1.summary), [-0.25, 0, 0.25]), '4. after the scout\'s first loop cut ONE summary says the rings are not there: ' + short(after1.summary?.say).slice(0, 220));
		h.check(typeof cut1.changed?.say === 'string' && cut1.changed?.objects?.[0]?.what?.includes('reshaped'), '4. … and the cut\'s own answer carries changed: ' + short(cut1.changed?.say));
		await ask('request 7', 'undo_last', {});
		const cut2 = await ask('request 7', 'edit_mesh', { object: armId, ops: [-0.25, 0, 0.25].map((x) => ({ op: 'bisect', select: { all: true }, point: [x, 0, 0], normal: [1, 0, 0] })) });
		const after2 = await ask('request 7', 'edit_mesh', { object: armId, summary: true });
		h.check(cut2.updated?.[0]?.ok === true && same(ringsX(after2.summary), [-0.25, 0, 0.25]) && after2.summary?.closed === true && after2.summary?.loose?.vertices === 0, '4. after three plane cuts the summary says three closed loops around x at -0.25, 0, 0.25, closed, no loose vertex: ' + short(after2.summary?.say).slice(0, 200));
		h.check(same(after2.summary?.counts, { faces: 18, triangles: 36, vertices: 20, edges: 36 }), '4. … 18 faces, 20 vertices (the scout read these out of the full lists): ' + short(after2.summary?.counts));
		await h.eventually(() => onHost(A.page, armId), (o) => o?.triangles === 36, '4. the host has the cut arm (36 triangles)', 20000);

		console.log('\n=== 5. requests 1 and 2: "10 cm taller" ===');
		const boxMade = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Chair', position: [0, 0.5, 8] }] }));
		const boxId = boxMade.created?.[0]?.uuid;
		const before = await ask('taller', 'probe', { measure: [boxId + ':bottom', boxId + ':top'] });
		h.check(before.distance === 1 && same(before.b?.point, [0, 1, 8]), '5. probe {measure: ["uuid:bottom", "uuid:top"]} = 1 m: ' + short(before.say));
		const taller = await ask('taller', 'edit_mesh', { verbose: true, object: boxId, select: { normal: 'top' }, ops: [{ op: 'move', distance: 0.1 }] });
		h.check(same(taller.changed?.objects?.[0]?.size, { before: [1, 1, 1], after: [1, 1.1, 1] }) && /taller by 0\.1 m/.test(taller.changed?.say ?? ''), '5. the edit\'s own answer says it: ' + short(taller.changed?.say));
		h.check(same(taller.changed?.bounds, { before: { min: [-0.5, 0, 7.5], max: [0.5, 1, 8.5] }, after: { min: [-0.5, 0, 7.5], max: [0.5, 1.1, 8.5] } }), '5. changed.bounds before and after (world): ' + short(taller.changed?.bounds));
		const after = await ask('taller', 'probe', { measure: [boxId + ':bottom', boxId + ':top'] });
		h.check(after.distance === 1.1, '5. measured again: 1.1 m');
		const dim = await ask('taller', 'create_objects', { objects: [{ kind: 'measurement', points: [boxId + ':bottom', boxId + ':top'] }] });
		const dimId = dim.created?.[0]?.uuid;
		h.check(!!dimId && /1\.1/.test(String(dim.created?.[0]?.measurement)), '5. create_objects kind measurement leaves a dimension line: ' + short(dim.created?.[0]));
		await h.eventually(() => onHost(A.page, dimId), (o) => Array.isArray(o?.measure) && o.measure.length === 2, '5. the host has the measurement (two points)', 20000);
		const kept = await onHost(A.page, dimId);
		h.check(!!kept && near(Math.abs(kept.measure[1][1] - kept.measure[0][1]), 1.1), '5. … 1.1 m apart on the host: ' + short(kept?.measure));

		console.log('\n=== 6. what changed: undo_last {preview}, a boolean ===');
		const preview = json(await call(B.client, 'undo_last', { preview: true }));
		h.check(preview.preview === true && preview.changed?.preview === true && /^if undone: /.test(preview.changed?.say ?? '') && preview.changed?.removed === 1, '6. undo_last {preview} carries what it would take back: ' + short(preview.changed?.say));
		h.check(!!(await onHost(A.page, dimId)), '6. … and changed nothing (the measurement is still on the host)');
		const slabs = json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [2, 0.4, 2], name: 'Slab', position: [8, 0.2, 8] }, { kind: 'primitive', primitive: 'Box', params: [0.6, 1, 4], name: 'Cutter', position: [8, 0.2, 8] }] }));
		const [slabId, cutterId] = (slabs.created ?? []).map((/** @type {any} */ c) => c.uuid);
		const cut = json(await call(B.client, 'boolean_objects', { verbose: true, object: slabId, cutter: cutterId, op: 'subtract' }));
		const slab = cut.changed?.objects?.find((/** @type {any} */ o) => o.uuid === slabId);
		h.check(!!slab && slab.what.includes('reshaped') && slab.counts?.after?.triangles !== slab.counts?.before?.triangles && same(slab.bounds?.after, slab.bounds?.before), '6. boolean_objects answers changed: the slab reshaped, counts before and after, same box: ' + short(cut.changed?.say).slice(0, 160));
		// Q9: the cut faces wear the cutter's material (two default boxes differ in colour, so the slab gains a slot)
		h.check(/^cut faces wear the cutter's material: 1 material slot added \(2 in all\)$/.test(cut.note ?? ''), '6. … and says the cut faces wear the cutter\'s material: ' + short(cut.note));
		await h.eventually(() => onHost(A.page, slabId), (o) => o?.slots === 2, '6. … the host has the slab with 2 material slots', 20000);

		console.log('\n=== 7. picture fallbacks ===');
		const shotCall = await call(B.client, 'screenshot', { view: 'focus', uuid: boxId, shading: 'wireframe', projection: 'ortho', dims: true, only: true, selection: true, size: 480 });
		const image = shotCall.content.find((/** @type {any} */ c) => c.type === 'image');
		// the camera facts are the text part that is JSON (a note, when there is one, is plain words)
		const shot = shotCall.content.filter((/** @type {any} */ c) => c.type === 'text').map((/** @type {any} */ c) => { try { return JSON.parse(c.text); } catch { return null; } }).find((/** @type {any} */ v) => v?.camera) ?? {};
		h.check(!!image && image.data.length > 2000, '7. screenshot {shading, projection, dims, selection, only} answers a picture (' + (image?.data?.length ?? 0) + ' base64 characters)' + (image ? '' : ': ' + short(shotCall.content?.map((/** @type {any} */ c) => c.text).join(' '))));
		h.check(shot.camera?.shading === 'wireframe' && shot.camera?.projection === 'ortho' && shot.camera?.orthoHeight > 0 && same(shot.camera?.only, [boxId]), '7. … and says how it was drawn: ' + short({ shading: shot.camera?.shading, projection: shot.camera?.projection, only: shot.camera?.only }));
		h.check(shot.camera?.dims?.width === 1 && shot.camera?.dims?.height === 1.1 && shot.camera?.dims?.depth === 1, '7. dims are answered as numbers too: ' + short(shot.camera?.dims));
		h.check(shot.camera?.selection !== undefined, '7. selection is answered as data: ' + short(shot.camera?.selection));
		const badShot = await call(B.client, 'screenshot', { view: 'iso', shading: 'xray' });
		h.check(/shading is "shaded" \(default\) or "wireframe"/.test(String(json(badShot).error)), '7. a wrong shading is refused with what to send: ' + short(json(badShot).error));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
