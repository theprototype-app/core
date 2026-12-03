// list-scene-repeat (roadmap 110, GAP 5): local agents re-read the whole scene after every step. END TO END through the
// agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and each answer
// is checked against what the HOST page (a second peer) holds. One call per request:
//   1  the listing: list_scene lists `since`
//   2  a plain list_scene answers a since token
//   3  create_objects, then list_scene {since}: only the two new rows (as the host has them), nothing else
//   4  nothing done, list_scene {since}: 'nothing changed since that read'
//   5  a move and a delete, then list_scene {since}: the moved row whole, the deleted one by uuid and name
//   6  a token that is not one of this caller's reads: the whole scene with a note (never an error); since + a filter: an error
//   7  the same plain read twice with nothing between: the second answer says so (`repeat`), it is not refused
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-list-since.test.cjs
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
		return { name: o.name, position: o.position.toArray().map(r) };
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
const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-list-since passed its ' + CAP_MS / 60000 + ' min cap');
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

		console.log('\n=== 1. the listing ===');
		const tools = (await B.client.listTools()).tools;
		const ls = tools.find((t) => t.name === 'list_scene');
		h.check(ls?.inputSchema?.properties?.since?.type === 'string', '1. list_scene lists since (a string): ' + short(ls?.inputSchema?.properties?.since));

		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 2. a plain read answers a since token ===');
		const first = await ask('list_scene', {});
		h.check(Array.isArray(first.objects) && typeof first.since === 'string' && first.since.length > 0, '2. plain list_scene answers objects and a since token: ' + short({ n: first.objects?.length, since: first.since }));
		const before = (first.objects ?? []).length;

		console.log('\n=== 3. create, then {since}: only the new rows ===');
		const made = await ask('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'SinceA', position: [2, 0.5, 0] },
				{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'SinceB', position: [-2, 0.5, 0] }
			]
		});
		const [aId, bId] = (made.created ?? []).map((/** @type {any} */ c) => c.uuid);
		h.check(!!aId && !!bId, 'premise: two boxes made: ' + short(made.created));
		await h.eventually(() => onHost(A.page, bId), (o) => !!o, 'premise: the host has them', 20000);
		const d1 = await ask('list_scene', { since: first.since });
		const added = (d1.added ?? []).map((/** @type {any} */ o) => o.uuid).sort();
		h.check(same(added, [aId, bId].sort()) && !d1.changed && !d1.removed && !d1.objects, '3. list_scene {since} answers the two new rows only (no changed, no removed, no whole list): ' + short(d1));
		const hostA = await onHost(A.page, aId);
		const rowA = d1.added?.find((/** @type {any} */ o) => o.uuid === aId);
		h.check(rowA?.name === hostA?.name && same(rowA?.position, hostA?.position), '3. … each row as the host has it: ' + short({ row: rowA, host: hostA }));
		h.check(d1.count === before + 2 && typeof d1.since === 'string' && d1.since !== first.since, '3. … with the scene count (' + (before + 2) + ') and a new since: ' + short({ count: d1.count, since: d1.since }));

		console.log('\n=== 4. nothing done, {since}: unchanged ===');
		const d2 = await ask('list_scene', { since: d1.since });
		h.check(/nothing changed since that read/.test(String(d2.unchanged)) && !d2.added && !d2.objects && d2.count === before + 2, '4. list_scene {since} with nothing done says nothing changed: ' + short(d2));

		console.log('\n=== 5. a move and a delete, then {since} ===');
		const moved = await ask('update_objects', { updates: [{ uuid: aId, position: [3, 0.5, 1] }] });
		h.check(moved.changed?.objects?.some((/** @type {any} */ o) => o.uuid === aId) || !moved.error, 'premise: the move answered: ' + short(moved.changed ?? moved));
		const gone = await ask('delete_objects', { uuids: [bId] });
		h.check(!gone.error, 'premise: the delete answered: ' + short(gone));
		await h.eventually(() => onHost(A.page, bId), (o) => o === null, 'premise: the host no longer has SinceB', 20000);
		await h.eventually(() => onHost(A.page, aId), (o) => near(o?.position?.[0], 3), 'premise: the host has SinceA at x 3', 20000);
		const d3 = await ask('list_scene', { since: d2.since });
		const rowMoved = d3.changed?.find((/** @type {any} */ o) => o.uuid === aId);
		h.check(d3.changed?.length === 1 && !!rowMoved && near(rowMoved.position?.[0], 3) && !d3.added, '5. the moved box comes back whole in changed, at the host\'s x 3: ' + short(d3.changed));
		h.check(same(d3.removed, [{ uuid: bId, name: 'SinceB' }]) && d3.count === before + 1, '5. … the deleted one by uuid and name, the count one less: ' + short({ removed: d3.removed, count: d3.count }));

		console.log('\n=== 6. a token that is not one of mine, since + a filter ===');
		const foreign = await ask('list_scene', { since: 'not-a-read' });
		h.check(!foreign.error && /is not one of your last \d+ reads: this is the whole scene/.test(String(foreign.note)) && foreign.objects?.length === before + 1 && typeof foreign.since === 'string', '6. an unknown since answers the whole scene with a note, not an error: ' + short({ note: foreign.note, n: foreign.objects?.length }));
		const filtered = await ask('list_scene', { since: foreign.since, brief: true });
		h.check(/since goes with the plain list_scene only/.test(String(filtered.error)), '6. since + a filter is refused with what to send: ' + short(filtered));

		console.log('\n=== 7. the same plain read twice ===');
		const r1 = await ask('list_scene', {});
		const r2 = await ask('list_scene', {});
		h.check(!r1.repeat && /same answer as your identical read 1 call ago/.test(String(r2.repeat)), '7. the second identical read says it reads the same as 1 call ago: ' + short(r2.repeat));
		h.check(same(r2.objects, r1.objects) && r2.since === r1.since, '7. … and still answers the whole scene (never refused)');
		await ask('update_objects', { updates: [{ uuid: aId, position: [4, 0.5, 1] }] });
		await h.eventually(() => onHost(A.page, aId), (o) => near(o?.position?.[0], 4), 'premise: the host has SinceA at x 4', 20000);
		const r3 = await ask('list_scene', {});
		h.check(!r3.repeat && r3.objects?.find((/** @type {any} */ o) => o.uuid === aId)?.position?.[0] === 4, '7. after an edit the same read carries no repeat note: ' + short(r3.repeat ?? null));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
