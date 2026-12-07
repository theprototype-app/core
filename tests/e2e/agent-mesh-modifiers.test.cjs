// modifier-stack (1.96): MIRROR / BEVEL / SOLIDIFY through the agent package (AI: Free tier, no new tool name): a REAL
// MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, results are read on the HOST page.
//   1  edit_mesh whole op modifier {type: bevel}: the host (a peer of the agent) stores the stack and draws 44
//      triangles over a 12-triangle box; the answer and the summary read the stack back
//   2  {at} replaces an entry's values, a second type appends, {at, remove} takes one off
//   3  one call = one undo step; refusals with words (bad type, at past the end, nothing to apply)
//   4  {apply: true} makes the result the mesh (44 triangles, stack empty) on the host
//   5  solidify + mirror in one call with apply on a plane-like box; subdivision apply is refused over a stack
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-mesh-modifiers.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** the host's stored stack, its mesh and what it draws over it @param {any} page @param {string} uuid */
const onHost = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		/** @type {any} */ let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const view = s.subdivProp.subdivViewNow();
		const st = view?.viewState().find((e) => e.uuid === u) ?? null;
		const surface = view?.surfaceOf(u) ?? null;
		return {
			stack: o.userData.modifiers ?? null,
			subdiv: o.userData.subdiv ?? null,
			tris: (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3,
			drawn: surface && st?.drawn ? surface.geometry.attributes.position.count / 3 : 0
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
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const idOf = (r) => r?.uuid ?? r?.created?.[0]?.uuid ?? r?.uuids?.[0];
const errorOf = (r) => String(r?.error ?? r?.updated?.[0]?.error ?? r?.raw ?? '');

const CAP_MS = 15 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-mesh-modifiers passed its ' + CAP_MS / 60000 + ' min cap');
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
		const edit = async (ops, extra = {}) => json(await call(B.client, 'edit_mesh', { object: box, ops, ...extra }));
		const depth = () => A.page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((v) => (n = v.length))(); return n; });

		await section('1. a bevel modifier', async () => {
			const r = await edit([{ op: 'modifier', type: 'bevel', width: 0.1 }]);
			const o0 = r.updated?.[0]?.ops?.[0];
			h.check(!r.error && o0?.op === 'modifier' && o0.stack?.length === 1 && o0.stack[0].type === 'bevel' && o0.stack[0].width === 0.1 && o0.triangles === 44, '1. op modifier {type: bevel, width: 0.1} answers the stack and the 44 triangles it draws: ' + short(o0 ?? r));
			h.check(r.updated?.[0]?.triangles === 12 && r.updated[0].modifiers?.length === 1, '1. the mesh stays the box (12 triangles), the answer carries the stack: ' + short(r.updated?.[0]));
			await h.eventually(() => onHost(A.page, box), (x) => x?.stack?.[0]?.type === 'bevel' && x.tris === 12 && x.drawn === 44, '1. the host (a peer) stores the stack and draws 44 triangles over the 12-triangle box', 30000);
			const sum = json(await call(B.client, 'edit_mesh', { object: box, summary: true }));
			h.check(sum.modifiers?.[0]?.type === 'bevel', '1. the summary reads the stack back: ' + short(sum.modifiers ?? sum));
		});
		await section('2. replace, append, remove', async () => {
			const r = await edit([{ op: 'modifier', type: 'bevel', at: 1, segments: 2, from: 'all' }]);
			const s0 = r.updated?.[0]?.ops?.[0]?.stack;
			h.check(s0?.length === 1 && s0[0].segments === 2 && s0[0].limit === 'none' && s0[0].width === 0.1, '2. {at: 1} changes the entry in place and keeps its other values: ' + short(s0 ?? r));
			const d0 = await depth();
			const r2 = await edit([{ op: 'modifier', type: 'solidify', distance: 0.1, amount: 1 }, { op: 'modifier', type: 'mirror', axis: 'z', clip: true }]);
			const s2 = r2.updated?.[0]?.ops?.[1]?.stack;
			h.check(s2?.length === 3 && s2[1].type === 'solidify' && s2[1].thickness === 0.1 && s2[1].offset === 1 && s2[2].type === 'mirror' && s2[2].axis === 'z' && s2[2].clip === true, '2. two more types append in order: ' + short(s2 ?? r2));
			await h.eventually(() => onHost(A.page, box), (x) => x?.stack?.length === 3, '2. the host stores three entries', 20000);
			h.check((await depth()) === d0 + 1, '3. one call with two modifier ops is ONE undo step on the host');
			await A.page.evaluate(() => window.__tp.test.v1.history.undo());
			await h.eventually(() => onHost(A.page, box), (x) => x?.stack?.length === 1, '3. one undo takes both entries back', 20000);
			await A.page.evaluate(() => window.__tp.test.v1.history.redo());
			await h.eventually(() => onHost(A.page, box), (x) => x?.stack?.length === 3, '3. redo brings them back', 20000);
			const r3 = await edit([{ op: 'modifier', at: 2, remove: true }, { op: 'modifier', at: 2, remove: true }]);
			const s3 = r3.updated?.[0]?.ops?.[1]?.stack;
			h.check(s3?.length === 1 && s3[0].type === 'bevel', '2. {at, remove} twice leaves the bevel alone: ' + short(s3 ?? r3));
			const r4 = await edit([{ op: 'modifier', type: 'bevel', at: 1, segments: 1, from: 'angle' }]);
			h.check(r4.updated?.[0]?.ops?.[0]?.triangles === 44, '2. back to one segment by angle: 44 triangles: ' + short(r4.updated?.[0]?.ops ?? r4));
		});
		await section('3. refusals', async () => {
			const before = await onHost(A.page, box);
			const bad = await edit([{ op: 'modifier', type: 'twist' }]);
			h.check(/type is "mirror", "bevel" or "solidify"/.test(errorOf(bad)), '3. an unknown type is refused in words: ' + short(errorOf(bad)));
			const past = await edit([{ op: 'modifier', type: 'mirror', at: 4 }]);
			h.check(/past the end/.test(errorOf(past)), '3. at past the end is refused in words: ' + short(errorOf(past)));
			const wide = await edit([{ op: 'modifier', type: 'bevel', width: -1 }]);
			h.check(/width above 0/.test(errorOf(wide)), '3. a negative width is refused in words: ' + short(errorOf(wide)));
			const after = await onHost(A.page, box);
			h.check(JSON.stringify(after.stack) === JSON.stringify(before.stack) && after.tris === 12, '3. nothing changed on the host');
		});
		await section('4. apply', async () => {
			const r = await edit([{ op: 'modifier', apply: true }]);
			const o0 = r.updated?.[0]?.ops?.[0];
			h.check(!r.error && o0?.applied === 1 && o0.stack?.length === 0 && r.updated[0].triangles === 44 && !r.updated[0].modifiers, '4. {apply: true} makes the result the mesh: 44 triangles, stack empty: ' + short(r.updated?.[0] ?? r));
			await h.eventually(() => onHost(A.page, box), (x) => x && !x.stack && x.tris === 44 && x.drawn === 0, '4. the host holds the 44-triangle mesh, no stack, nothing drawn over it', 30000);
			const none = await edit([{ op: 'modifier', apply: true }]);
			h.check(/nothing to apply/.test(errorOf(none)), '4. a second apply is refused in words: ' + short(errorOf(none)));
		});
		await section('5. add and apply in one call; subdivision over a stack', async () => {
			const slab = idOf(json(await call(B.client, 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Slab', position: [3, 0.5, 0] }] })));
			h.check(!!slab, '5. premise: a second box is made');
			const r = json(await call(B.client, 'edit_mesh', { object: slab, ops: [{ op: 'modifier', type: 'mirror', axis: 'x', clip: true }, { op: 'modifier', type: 'solidify', distance: 0.1, apply: true }] }));
			const o1 = r.updated?.[0]?.ops?.[1];
			h.check(!r.error && o1?.applied === 2 && o1.stack?.length === 0 && r.updated[0].triangles === 40, '5. mirror (clip) + solidify applied in one call: 20 * 2 = 40 triangles: ' + short(r.updated?.[0] ?? r));
			await h.eventually(() => onHost(A.page, slab), (x) => x && !x.stack && x.tris === 40, '5. the host holds the 40-triangle mesh', 30000);
			const r2 = json(await call(B.client, 'edit_mesh', { object: slab, ops: [{ op: 'modifier', type: 'bevel', width: 0.05 }, { op: 'subdivision', levels: 1 }] }));
			h.check(!r2.error && r2.updated?.[0]?.subdivision?.levels === 1 && r2.updated[0].modifiers?.length === 1, '5. a bevel modifier and a subdivision live together: ' + short(r2.updated?.[0] ?? r2));
			const r3 = json(await call(B.client, 'edit_mesh', { object: slab, ops: [{ op: 'subdivision', apply: true }] }));
			h.check(/apply the modifiers first/.test(errorOf(r3)), '5. subdivision apply over a stack is refused in words: ' + short(errorOf(r3)));
		});
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
		try {
			if (B.transport.pid) process.kill(B.transport.pid);
		} catch {}
	}
	await h.finish(browser);
});
