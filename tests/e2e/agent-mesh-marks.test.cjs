// fw-mesh-features stage 3 — EDGE MARKS and REPAIR, END TO END through the agent package (AI: Free tier, no new tool
// name): a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, results are read on the
// HOST page.
//   1  edit_mesh edges op crease {amount}            2  edges op mark {sharp, seam} (and clearing; refusal words)
//   3  whole op derive_marks {from: angle, angle}    4  whole op repair: "nothing to repair" on a clean box; on a
//                                                       host-broken box it welds + flips and reports health clean
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-marks.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** surface points of the object's drawn subdivision where the corners meeting there do not share one normal; -1 = no
 * surface drawn @param {any} page @param {string} uuid */
const splitPoints = (page, uuid) =>
	page.evaluate((u) => {
		const geo = window.__tp.test.v1.subdivProp.subdivViewNow()?.surfaceOf(u)?.geometry;
		if (!geo) return -1;
		const P = geo.attributes.position.array;
		const N = geo.attributes.normal.array;
		const at = new Map();
		for (let i = 0; i < P.length; i += 3) {
			const k = `${P[i].toFixed(5)},${P[i + 1].toFixed(5)},${P[i + 2].toFixed(5)}`;
			if (!at.has(k)) at.set(k, new Set());
			at.get(k).add(`${N[i].toFixed(4)},${N[i + 1].toFixed(4)},${N[i + 2].toFixed(4)}`);
		}
		return [...at.values()].filter((s) => s.size > 1).length;
	}, uuid);

/** the host's stored marks on one object + its health in a fresh read @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const val = o.geometry.userData.__edges?.val ?? [];
		let creased = 0;
		let sharp = 0;
		let seams = 0;
		for (const v of val) {
			if (v & 255) creased++;
			if (v & 512) sharp++;
			if (v & 256) seams++;
		}
		return { creased, sharp, seams, tris: o.geometry.attributes.position.count / 3 };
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
	console.error('SCRIPT FAILED: agent-mesh-marks passed its ' + CAP_MS / 60000 + ' min cap');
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
		const box = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] }] })));
		h.check(!!box, 'premise: the box is made');

		await section('1. crease the top edges', async () => {
			const r = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'crease', amount: 1 }] }));
			h.check(!r.error && r.updated?.[0]?.ok, '1. edit_mesh op crease {amount: 1} on the top edges runs: ' + short(r));
			await h.eventually(() => onHost(A.page, box), (x) => x?.creased === 4, '1. the host stores 4 creased edges', 20000);
		});
		await section('2. mark sharp + seam, then clear the seam', async () => {
			// lane mesh-followups: with the live subdivision on, a sharp mark the AI sets is a line of split normals
			await A.page.evaluate(async (u) => {
				const sp = window.__tp.test.v1.subdivProp;
				(await sp.loadSubdivView()).setPreviewDropForTest(0);
				sp.setSubdivision(u, { levels: 2 });
			}, box);
			await h.eventually(() => splitPoints(A.page, box), (n) => n === 0, '2. premise: the creased, unmarked box draws a level-2 surface with no split normals (counterfactual)', 20000);
			const r = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'mark', sharp: true, seam: true }] }));
			h.check(!r.error, '2. op mark {sharp, seam} runs: ' + short(r));
			await h.eventually(() => onHost(A.page, box), (x) => x?.sharp === 4 && x.seams === 4 && x.creased === 4, '2. the host stores 4 sharp + 4 seams, the creases kept', 20000);
			await h.eventually(() => splitPoints(A.page, box), (n) => n === 16, '2. the subdivided surface splits its normals along the 4 sharp edges (16 points at level 2)', 20000);
			await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.setSubdivision(u, null), box);
			const c = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'mark', seam: false }] }));
			h.check(!c.error, '2. op mark {seam: false} runs: ' + short(c));
			await h.eventually(() => onHost(A.page, box), (x) => x?.seams === 0 && x.sharp === 4, '2. the seams are cleared, sharp kept', 20000);
			const bad = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'mark' }] }));
			h.check(!!bad.error && /sharp/.test(bad.error), '2. op mark with nothing to mark is refused with the words: ' + short(bad));
		});
		await section('2b. select {marked}', async () => {
			const r = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', marked: 'crease' }, ops: [] }));
			h.check(!r.error && JSON.stringify(r).includes('"count":4'), '2b. select {mode: edges, marked: crease} picks the 4 creased edges: ' + short(r.picked ?? r));
		});
		await section('3. derive_marks from angle', async () => {
			const r = json(await call(B.client, 'edit_mesh', { object: box, ops: [{ op: 'derive_marks', from: 'angle', angle: 30 }] }));
			h.check(!r.error && /\b8 edges marked sharp/.test(String(r.updated?.[0]?.ops?.[0]?.note ?? '')), '3. derive_marks {from: angle} marks the 8 box edges not yet sharp (4 already were): ' + short(r.updated?.[0]?.ops ?? r));
			await h.eventually(() => onHost(A.page, box), (x) => x?.sharp === 12, '3. the host stores 12 sharp', 20000);
		});
		await section('4. repair', async () => {
			const clean = json(await call(B.client, 'edit_mesh', { object: box, ops: [{ op: 'repair' }] }));
			h.check(!!clean.error && /Nothing to repair/i.test(clean.error), '4. repair on a clean box says there is nothing to repair: ' + short(clean));
			const crate = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Broken', position: [3, 0.5, 0] }] })));
			// the HOST breaks it (a committed, synced edit): one corner nudged 3e-4, the first two triangles turned inside out
			const broke = await A.page.evaluate((u) => {
				const s = window.__tp.test.v1;
				const fe = s.faceEdit;
				/** @type {any} */ let g;
				s.objectsGroup.subscribe((x) => (g = x))();
				const o = g.getObjectByProperty('uuid', u);
				const tris = fe.readTriangles(o.geometry);
				const before = fe.trisToPositions(tris);
				const next = tris.map((t) => t.map((v) => v.clone()));
				next[0][0].x += 3e-4;
				for (const t of [0, 1]) [next[t][1], next[t][2]] = [next[t][2], next[t][1]];
				return !!fe.commitMeshGeoSnapshot(u, before, fe.trisToPositions(next));
			}, crate);
			h.check(broke, '4. premise: the host broke the second box');
			await new Promise((r) => setTimeout(r, 1500));
			const r = json(await call(B.client, 'edit_mesh', { object: crate, ops: [{ op: 'repair' }] }));
			const rep = r.updated?.[0]?.ops?.[0]?.report;
			h.check(!r.error && rep?.welded > 0 && rep.flipped > 0 && rep.health?.clean === true, '4. repair welds, flips and answers a clean health report: ' + short(rep ?? r));
		});
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
