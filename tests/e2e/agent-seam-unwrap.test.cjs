// fw-mesh-features stage 4 — SEAM UNWRAP and the AUTOMATIC UNWRAP of AI-built meshes, END TO END through the agent
// package (AI: Free tier, no new tool name): a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the
// host approves, results are read on the HOST page.
//   1  edit_mesh derive_marks + mark {seam} on the box's 12 edges, then uv_unwrap method seams: 6 islands, the host
//      draws 6 squares                       2  uv_unwrap seams on a box with no seams: refused with the words
//   3  create_mesh without uvs: unwrapped (answer + host coordinates); unwrap: false and the host's Settings > AI
//      "Unwrap new meshes" off leave it unwrapped (counterfactuals)
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-seam-unwrap.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** the host's uv facts on one object: islands by shared uv points, and whether any coordinate is not 0 */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const val = o.geometry.userData.__edges?.val ?? [];
		const seams = [...val].filter((v) => v & 256).length;
		const uv = o.geometry.attributes.uv;
		if (!uv) return { seams, islands: 0, mapped: false };
		const idx = o.geometry.index;
		const corners = idx ? idx.count : uv.count;
		const at = (k) => (idx ? idx.getX(k) : k);
		const parent = Array.from({ length: corners / 3 }, (_, i) => i);
		const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
		const owner = new Map();
		let mapped = false;
		for (let k = 0; k < corners; k++) {
			const p = Math.round(uv.getX(at(k)) * 1e4) + ':' + Math.round(uv.getY(at(k)) * 1e4);
			if (uv.getX(at(k)) !== 0 || uv.getY(at(k)) !== 0) mapped = true;
			const t = Math.floor(k / 3);
			if (owner.has(p)) parent[find(t)] = find(owner.get(p));
			else owner.set(p, t);
		}
		const roots = new Set();
		for (let t = 0; t < corners / 3; t++) roots.add(find(t));
		return { seams, islands: roots.size, mapped };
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
	console.error('SCRIPT FAILED: agent-seam-unwrap passed its ' + CAP_MS / 60000 + ' min cap');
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

		await section('1. seams on the 12 edges, then uv_unwrap method seams', async () => {
			const d = json(await call(B.client, 'edit_mesh', { object: box, ops: [{ op: 'derive_marks', from: 'angle', angle: 30 }] }));
			h.check(!d.error, '1. derive_marks {from: angle} marks the 12 box edges sharp: ' + short(d.updated?.[0]?.ops ?? d));
			const m = json(await call(B.client, 'edit_mesh', { object: box, select: { mode: 'edges', marked: 'sharp' }, ops: [{ op: 'mark', seam: true }] }));
			h.check(!m.error, '1. select {marked: sharp} + mark {seam: true} runs: ' + short(m.updated?.[0] ?? m));
			await h.eventually(() => onHost(A.page, box), (x) => x?.seams === 12, '1. the host stores 12 seams', 20000);
			const r = json(await call(B.client, 'uv_unwrap', { objects: [box], method: 'seams' }));
			const u = r.updated?.[0];
			h.check(!r.error && u?.islands?.length === 6 && u.islands.every((i) => i.unwrapped && i.flipped === 0), '1. uv_unwrap {method: seams} answers 6 unwrapped islands, none folded: ' + short(u ?? r));
			await h.eventually(() => onHost(A.page, box), (x) => x?.islands === 6 && x.seams === 12, '1. the host draws 6 uv islands and keeps the seams', 20000);
		});
		await section('2. no seams: words, not a mess', async () => {
			const plain = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Plain', position: [3, 0.5, 0] }] })));
			const before = await onHost(A.page, plain);
			const r = json(await call(B.client, 'uv_unwrap', { objects: [plain], method: 'seams' }));
			h.check(!!r.error && /is closed: mark seams that cut it open/.test(r.error), '2. uv_unwrap seams on a seamless box is refused with the words: ' + short(r));
			const after = await onHost(A.page, plain);
			h.check(after?.islands === before?.islands, '2. its coordinates are untouched (' + before?.islands + ' -> ' + after?.islands + ' islands)');
		});
		await section('3. create_mesh without uvs is unwrapped (and the two ways to say no)', async () => {
			// a closed cube from raw data: 8 corners, 6 quads, no uvs
			const vertices = [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]];
			const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]];
			const r = json(await call(B.client, 'create_mesh', { vertices, faces, name: 'Raw', position: [-3, 1, 0] }));
			const c = r.created?.[0];
			h.check(!r.error && c?.unwrapped?.islands === 6, '3. create_mesh answers unwrapped: 6 islands (its sharp edges): ' + short(c ?? r));
			await h.eventually(() => onHost(A.page, c?.uuid), (x) => x?.mapped === true && x.islands === 6, '3. the host has texture coordinates on it, 6 islands', 20000);
			const no = json(await call(B.client, 'create_mesh', { vertices, faces, name: 'RawNo', position: [-3, 3, 0], unwrap: false }));
			h.check(!no.error && !no.created?.[0]?.unwrapped, '3. unwrap: false leaves it without (counterfactual): ' + short(no.created?.[0] ?? no));
			await A.page.evaluate(() => window.__tp.test.v1.aiProviders.setAiAutoUnwrap(false));
			const stored = await A.page.evaluate(() => localStorage.getItem('aiAutoUnwrap'));
			h.check(stored === 'false', '3. premise: the host stored "Unwrap new meshes" off (' + stored + ')');
			// ruling (r8, option c): the setting is the app's own assistant's; a connected AI says no per call (unwrap:false)
			const off = json(await call(B.client, 'create_mesh', { vertices, faces, name: 'RawOff', position: [-3, 5, 0] }));
			h.check(!off.error && off.created?.[0]?.unwrapped?.islands === 6, '3. a connected AI still unwraps with the host setting off (it asks per call): ' + short(off.created?.[0] ?? off));
			const exec = (a) => A.page.evaluate((x) => window.__tp.test.v1.aiTools.executeAiTool('create_mesh', x), a);
			const inOff = await exec({ vertices, faces, name: 'InAppOff', position: [3, 5, 0] });
			h.check(!inOff?.error && inOff?.created?.[0] && !inOff.created[0].unwrapped, '3. the in-app assistant with "Unwrap new meshes" off leaves it without: ' + short(inOff?.created?.[0] ?? inOff));
			await A.page.evaluate(() => window.__tp.test.v1.aiProviders.setAiAutoUnwrap(true));
			const inOn = await exec({ vertices, faces, name: 'InAppOn', position: [5, 5, 0] });
			h.check(!inOn?.error && inOn?.created?.[0]?.unwrapped?.islands === 6, '3. counterfactual: setting on, the in-app assistant unwraps (6 islands): ' + short(inOn?.created?.[0] ?? inOn));
		});
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
