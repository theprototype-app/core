// mesh-undo-agents (Qwen4 council risk) — TWO AGENTS FLOOD ONE 100,000-TRIANGLE MESH, through the agent package: a host
// page (the person) approves two REAL MCP bridges (`tools/agent/src/cli.js mcp <link>`). Each agent is its own page with
// its own undo history (50 steps, 256 MiB: about 16 edits of this mesh), so its flood can only ever cost its own steps.
//   1  premise: the heavy mesh reaches the host and both agents; one mesh each besides; the person's own undo steps
//   2  the flood: both agents edit the shared mesh back to back at the same time (and their own mesh now and then);
//      every call answers (an edit or a refusal in words); once an agent's history is full its answers say how many
//      of its steps are left; the person's steps are untouched; host and agents end on the same mesh
//   3  undo_last still answers right: each agent takes back its own-mesh edit; taking back a shared-mesh edit the
//      other agent edited after is refused in words (or done), never silent; the history list is inside 50 steps
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot -- node tests/e2e/agent-mesh-undo-budget.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const cli = path.join(agentDir, 'src/cli.js');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const FLOOD = Number(process.env.UNDO_FLOOD || 20);
const MIB = 1024 * 1024;

async function startMcp(link, clientName) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', link, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: clientName, version: 'e2e' });
	transport.stderr.on('data', () => {});
	await client.connect(transport);
	return { client, transport, name: clientName };
}
const call = (B, name, args = {}) => B.client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
const json = (r) => {
	try {
		return JSON.parse((r.content || []).find((c) => c.type === 'text').text);
	} catch {
		return { raw: (r.content || []).map((c) => c.text ?? '').join('\n') };
	}
};
const short = (v, n = 260) => String(JSON.stringify(v ?? null)).slice(0, n);
const idOf = (r) => r?.uuid ?? r?.created?.[0]?.uuid ?? r?.uuids?.[0];
async function waitJoined(B, ms = 120000) {
	const t0 = Date.now();
	let st = null;
	while (Date.now() - t0 < ms) {
		st = json(await call(B, 'status'));
		if (st?.joined && !st.loading) return st;
		await new Promise((r) => setTimeout(r, 1000));
	}
	return st;
}

const CAP_MS = 30 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-mesh-undo-budget passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const page = A.page;
	const link = BASE + '/#' + A.id;
	/** the host's copy of one mesh: triangles and a sum over its positions */
	const onHost = (uuid) =>
		page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', u);
			if (!o) return null;
			const p = o.geometry.attributes.position;
			let sum = 0;
			for (let i = 0; i < p.array.length; i++) sum += p.array[i] * ((i % 7) + 1);
			return { tris: (o.geometry.index ? o.geometry.index.count : p.count) / 3, sum: Math.round(sum * 100) / 100, name: o.name };
		}, uuid);
	const hostStack = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			let list = [];
			s.history.undoStack.subscribe((v) => (list = v))();
			return { n: list.length, you: list.filter((e) => e.by === 'you').length, bytes: s.meshBudget.historyBytes(list) };
		});
	const cdp = await page.context().newCDPSession(page);
	const arrays = async () => {
		await cdp.send('HeapProfiler.collectGarbage');
		await page.waitForTimeout(300);
		await cdp.send('HeapProfiler.collectGarbage');
		return Number((await cdp.send('Runtime.getHeapUsage')).backingStorageSize ?? 0);
	};
	/** an agent's own reading of a mesh, as facts */
	const facts = async (B, uuid) => {
		const r = json(await call(B, 'edit_mesh', { object: uuid, summary: true }));
		const s = r.summary ?? r.updated?.[0]?.summary ?? r;
		return { triangles: s?.triangles ?? s?.counts?.triangles ?? null, size: s?.size ?? null, area: s?.area ?? null, raw: s && s.triangles === undefined && s.counts === undefined ? short(r, 200) : undefined };
	};

	const B1 = await startMcp(link, 'claude-code');
	await h.approveButton(page).click({ timeout: 120000 });
	const s1 = await waitJoined(B1);
	const B2 = await startMcp(link, 'voice-agent');
	await h.approveButton(page).click({ timeout: 120000 });
	const s2 = await waitJoined(B2);
	try {
		h.check(s1?.joined === true && s2?.joined === true, 'premise: both agents joined');
		if (!(s1?.joined && s2?.joined)) throw new Error('an agent never joined');
		const all = { mode: 'faces', all: true };

		// ---- 1 ------------------------------------------------------------------------------------------------
		console.log('\n=== 1. premise ===');
		const heavy = idOf(json(await call(B1, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Heavy', position: [0, 0.5, 0] }] })));
		// 6 quads + 4 + 4 (the top extruded twice) = 14 quads, each into four six times = 57,344 quads = 114,688 triangles
		const bad = (r) => r.error ?? r.updated?.find?.((u) => u.ok === false)?.errors?.[0] ?? null;
		let built = json(await call(B1, 'edit_mesh', { object: heavy, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] }));
		if (!bad(built)) built = json(await call(B1, 'edit_mesh', { object: heavy, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] }));
		for (let i = 0; i < 6 && !bad(built); i++) built = json(await call(B1, 'edit_mesh', { object: heavy, select: all, ops: [{ op: 'subdivide' }] }));
		built = { error: bad(built) };
		h.check(!built.error, 'premise: agent 1 builds the heavy mesh (' + short(built.error ?? 'ok') + ')');
		await h.eventually(() => onHost(heavy), (x) => x?.tris >= 100000, 'premise: the host holds Heavy with at least 100,000 triangles', 120000);
		const heavyTris = (await onHost(heavy))?.tris;
		let f2 = null;
		for (let i = 0; i < 60 && f2?.triangles !== heavyTris; i++) {
			f2 = await facts(B2, heavy);
			if (f2.triangles !== heavyTris) await new Promise((r) => setTimeout(r, 2000));
		}
		h.check(f2?.triangles === heavyTris, `premise: agent 2 holds the same ${heavyTris} triangles (${short(f2)})`);
		const own1 = idOf(json(await call(B1, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Own 1', position: [4, 0.5, 0] }] })));
		const own2 = idOf(json(await call(B2, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Own 2', position: [-4, 0.5, 0] }] })));
		h.check(!!own1 && !!own2, 'premise: one mesh each besides');
		// the person's own steps, in their own tab
		const chair = await page.evaluate(() => window.__tp.test.v1.history.undoStack.set([]));
		void chair;
		await h.eventually(() => onHost(own2), (x) => !!x, 'premise: the host has Own 2', 20000);
		for (const name of ['Mine A', 'Mine B', 'Mine C']) await page.evaluate(([u, n]) => window.__tp.test.v1.objectActions.renameObject(u, n), [own2, name]);
		const p0 = await hostStack();
		h.check(p0.you === 3 && p0.n === 3, `premise: the person has 3 undo steps of their own (${short(p0)})`);
		const arrays0 = await arrays();

		// ---- 2 ------------------------------------------------------------------------------------------------
		console.log('\n=== 2. the flood ===');
		/** @param {any} B @param {string} own @param {number} sign */
		const flood = async (B, own, sign) => {
			const out = { ok: 0, refused: 0, silent: 0, ms: 0, firstNote: /** @type {any} */ (null), lastNote: /** @type {any} */ (null), words: /** @type {string[]} */ ([]) };
			const t0 = Date.now();
			for (let i = 0; i < FLOOD; i++) {
				const r = json(await call(B, 'edit_mesh', { object: heavy, select: all, ops: [{ op: 'move', distance: sign * (i % 2 ? -0.002 : 0.002) }] }));
				const bad = r.error ?? r.updated?.[0]?.errors?.[0] ?? (r.updated?.[0]?.ok === false ? 'not ok' : null);
				if (!bad) out.ok++;
				else if (typeof bad === 'string' && bad.length > 8) (out.refused++, out.words.length < 3 && out.words.push(bad.slice(0, 140)));
				else out.silent++;
				if (r.undo) (out.firstNote ??= { at: i + 1, ...r.undo }), (out.lastNote = { at: i + 1, ...r.undo });
				if (i % 5 === 4) await call(B, 'edit_mesh', { object: own, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'move', distance: 0.01 }] });
			}
			out.ms = Date.now() - t0;
			return out;
		};
		const [r1, r2] = await Promise.all([flood(B1, own1, 1), flood(B2, own2, -1)]);
		console.log('    agent 1: ' + short(r1, 500));
		console.log('    agent 2: ' + short(r2, 500));
		console.log(`    ${FLOOD} edits each: ${Math.round(r1.ms / FLOOD)} ms and ${Math.round(r2.ms / FLOOD)} ms a call`);
		h.check(r1.silent === 0 && r2.silent === 0, `2. every call answered: an edit or a refusal in words (${r1.ok}+${r1.refused} of ${FLOOD}, ${r2.ok}+${r2.refused} of ${FLOOD})`);
		h.check(r1.ok + r2.ok >= FLOOD, `2. the flood went through (${r1.ok} + ${r2.ok} edits)`);
		for (const [i, r] of [[1, r1], [2, r2]])
			h.check(r.ok <= 16 || (r.firstNote && r.firstNote.left >= 1 && r.firstNote.dropped >= 1), `2. agent ${i}: with its history full the answer says how many of its steps are left (${r.ok} edits; ${short(r.firstNote)} ... ${short(r.lastNote)})`);
		const p1 = await hostStack();
		h.check(p1.you === 3 && p1.n === 3, `2. the person's 3 undo steps are untouched, and nothing was added to their history (${short(p1)})`);
		// the last edits settle everywhere, then the three copies agree
		let hostNow = null;
		let a1 = null;
		let a2 = null;
		for (let i = 0; i < 30; i++) {
			await new Promise((r) => setTimeout(r, 2000));
			a1 = await facts(B1, heavy);
			a2 = await facts(B2, heavy);
			hostNow = await onHost(heavy);
			if (JSON.stringify(a1) === JSON.stringify(a2) && hostNow?.tris === a1.triangles) break;
		}
		h.check(JSON.stringify(a1) === JSON.stringify(a2) && hostNow?.tris === a1?.triangles, `2. both agents and the host end on the same mesh (${short(a1, 160)} / ${short(a2, 160)} / host ${hostNow?.tris})`);
		const arrays1 = await arrays();
		console.log(`    the host tab's array memory: ${(arrays0 / MIB).toFixed(0)} MiB before, ${(arrays1 / MIB).toFixed(0)} MiB after (+${((arrays1 - arrays0) / MIB).toFixed(0)} MiB for ${r1.ok + r2.ok} peer edits)`);
		h.check(arrays1 - arrays0 < 96 * MIB, `2. the person's tab keeps none of the agents' steps (+${((arrays1 - arrays0) / MIB).toFixed(0)} MiB)`);

		// ---- 3 ------------------------------------------------------------------------------------------------
		console.log('\n=== 3. undo_last answers right ===');
		for (const [i, B, own] of [[1, B1, own1], [2, B2, own2]]) {
			const hist = json(await call(B, 'undo_last', { history: true }));
			const rows = hist.undo ?? [];
			console.log(`    agent ${i} history: ${rows.length} steps (${short(rows[0], 160)})`);
			h.check(rows.length >= 2 && rows.length <= 50, `3. agent ${i}: its history list holds its steps, inside 50 (${rows.length})`);
			const before = await onHost(own);
			const u = json(await call(B, 'undo_last', {}));
			h.check(!u.error && u.undone?.length === 1 && /edit_mesh/.test(u.undone[0].tool), `3. agent ${i}: undo_last takes back its newest call, the edit of its own mesh (${short(u, 200)})`);
			await h.eventually(() => onHost(own), (x) => x && before && x.sum !== before.sum, `3. agent ${i}: the host sees its own mesh go back`, 20000);
			const shared = json(await call(B, 'undo_last', {}));
			const said = shared.undone?.length === 1 || (typeof shared.error === 'string' && shared.error.length > 20);
			h.check(said, `3. agent ${i}: taking back its newest edit of the shared mesh is done or refused in words (${short(shared, 240)})`);
			const many = json(await call(B, 'undo_last', { count: 40 }));
			const saidMany = Array.isArray(many.undone) && (many.undone.length > 0 ? many.undone.length <= 17 : typeof (many.error ?? many.note) === 'string');
			h.check(saidMany, `3. agent ${i}: asked for 40, it answers with what it could take back or why not (${many.undone?.length} undone; ${short(many.note ?? many.error, 200)})`);
		}
		const p2 = await hostStack();
		h.check(p2.you === 3, `3. none of it touched the person's own steps (${short(p2)})`);
		await page.evaluate(() => window.__tp.test.v1.history.undo());
		await h.eventually(() => onHost(own2), (x) => x?.name === 'Mine B', "3. the person's Undo takes back their own rename", 8000);
	} finally {
		for (const B of [B1, B2]) {
			await bounded(B.client.close().catch(() => {}), 10000);
			try {
				if (B.transport.pid) process.kill(B.transport.pid);
			} catch {}
		}
	}
	await h.finish(browser);
});
