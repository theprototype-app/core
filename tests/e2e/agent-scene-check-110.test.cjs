// Roadmap 110 (110-scene-check): "look at the scene and fix what looks wrong", END TO END through the agent
// package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the host approves, and what the
// answers say is checked against what the HOST page holds. The request is the parity scout's own (section 9,
// scenario 7), on its courtyard: ground, wall, chest, a fountain (here a GROUP of three parts), a tree, two lamps,
// with a light, a tour camera up high and a text label, and the five faults the person planted. The scout found 2
// of 5 in four calls and fixed them knowing what they were; here it is ONE check, ONE update_objects, ONE check.
//   1  the listing: check_shapes lists rank / limit / from and says what rank does; the connector's
//      edit_shape {action: "check"} carries rank too (catalog.json)
//   2  the clean courtyard reads clean: the camera, the light and the text are not judged, the fountain is one thing
//   3  the request: check_shapes {rank: true} finds the five, worst first, each with its OWN fix (one update_objects,
//      one row, its own object)
//   3a one thing asked about (110-scene-check-2): ONE finding's fix alone moves only that object, the other four
//      remain, and one undo_last puts it back
//   3b fix everything: update_objects with the answer's fixAll applies all five; the host holds the repaired scene;
//      a second check finds nothing
//   4  the fix was ONE undo step: undo_last puts the five faults back and the check finds them again
//   5  the answer is narrow: limit 2 = two items, more, next; from = the next page
//   6  scope: a part's uuid judges its whole group; check_shapes {} (no rank) answers as before
// Run: e2e-slot --dev <tree> 8112 -- node tests/e2e/agent-scene-check-110.test.cjs
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** the HOST's world box of one object (every mesh vertex) @param {any} page @param {string} uuid */
const boxOnHost = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000 || 0;
		o.updateWorldMatrix(true, true);
		const min = [Infinity, Infinity, Infinity];
		const max = [-Infinity, -Infinity, -Infinity];
		o.traverse((/** @type {any} */ m) => {
			const pos = m.isMesh ? m.geometry?.attributes?.position : null;
			if (!pos) return;
			const e = m.matrixWorld.elements;
			for (let i = 0; i < pos.count; i++) {
				const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
				const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]];
				for (let a = 0; a < 3; a++) (min[a] = Math.min(min[a], p[a])), (max[a] = Math.max(max[a], p[a]));
			}
		});
		return { min: min.map(r), max: max.map(r), size: max.map((v, k) => r(v - min[k])) };
	}, uuid);

/** the PERSON builds on the host (the scout's seed went through the host's own tool runner) @param {any} page @param {any[]} objects */
const personMakes = (page, objects) =>
	page.evaluate(async (list) => {
		const r = await window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: list });
		return (r.created ?? []).map((/** @type {any} */ c) => c.uuid);
	}, objects);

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
const near = (a, b, eps = 0.01) => typeof a === 'number' && Math.abs(a - b) <= eps;

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-scene-check-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

const box = (name, position, params, extra = {}) => ({ kind: 'primitive', primitive: 'Box', name, position, params, ...extra });
const FAULTS = [
	box('Crate floating', [-1, 1.4, -3], [0.6, 0.6, 0.6]),
	box('Crate sunk', [0.5, 0.05, -3], [0.6, 0.6, 0.6]),
	box('Crate in wall', [2, 0.3, -5.75], [0.6, 0.6, 0.6]),
	{ kind: 'primitive', primitive: 'Sphere', name: 'Apple giant', position: [-6, 1.5, -4], params: [1.5] },
	box('Bench tiny', [5, 0.01, 3], [0.06, 0.02, 0.02])
];

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);

		console.log('\n=== 1. the listing ===');
		const tools = (await B.client.listTools()).tools;
		const cs = tools.find((t) => t.name === 'check_shapes');
		h.check(cs?.inputSchema?.properties?.rank?.type === 'boolean' && ['limit', 'from'].every((k) => cs.inputSchema.properties[k]?.type === 'number'), '1. check_shapes lists rank, limit and from');
		h.check(/rank: true = what looks wrong in the whole scene, worst first/.test(cs?.description ?? ''), '1. … and its text says what rank does');
		h.check(/Prefer single fixes when the person asked about one thing, fixAll when they said fix everything/.test(cs?.description ?? ''), '1. … and when to take one finding\'s fix or the fixAll bundle');
		const listed = JSON.parse(fs.readFileSync(path.join(agentDir, 'catalog.json'), 'utf8'));
		const es = listed.connector.tools.find((/** @type {any} */ t) => t.name === 'edit_shape');
		h.check(!!es?.inputSchema?.properties?.check?.properties?.rank, '1. the connector\'s edit_shape {action: "check"} carries rank (catalog.json)');

		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 2. the clean courtyard ===');
		const [groundId, wallId] = await personMakes(A.page, [
			box('Ground', [0, -0.05, 0], [16, 0.1, 16]),
			box('Wall', [0, 1.25, -6], [10, 2.5, 0.2]),
			box('Chest', [-3, 0.3, -2], [1, 0.6, 0.6]),
			box('Lid', [-3, 0.65, -2], [1, 0.1, 0.6]),
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Tree trunk', position: [-4, 0.75, 3], params: [0.15, 0.2, 1.5] },
			{ kind: 'primitive', primitive: 'Cone', name: 'Tree crown', position: [-4, 2.4, 3], params: [1, 2] },
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Lamp 1', position: [4.5, 0.75, -5.5], params: [0.12, 0.18, 1.5] },
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Lamp 2', position: [-4.5, 0.75, -5.5], params: [0.12, 0.18, 1.5] },
			{ kind: 'light', light: 'point', name: 'Lamp light', position: [4.5, 1.7, -5.3], intensity: 3 },
			{ kind: 'camera', name: 'Tour cam', position: [16, 9, 19], lookAt: [0, 0, 0] },
			{ kind: 'group', name: 'Fountain', position: [0, 0, 0] }
		]);
		const fountainId = (await A.page.evaluate(() => {
			/** @type {any} */ let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return g.children.find((/** @type {any} */ o) => o.name === 'Fountain')?.uuid;
		}));
		const [, , ballId] = await personMakes(A.page, [
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Fountain base', position: [2, 0.25, 1], params: [1.2, 1.3, 0.5], parentUuid: fountainId },
			{ kind: 'primitive', primitive: 'Cylinder', name: 'Fountain column', position: [2, 1, 1], params: [0.15, 0.2, 1.2], parentUuid: fountainId },
			{ kind: 'primitive', primitive: 'Sphere', name: 'Fountain ball', position: [2, 1.75, 1], params: [0.3], parentUuid: fountainId }
		]);
		const text = json(await call(B.client, 'create_text', { text: 'Lamp 1', position: [4.5, 2.1, -5.5], size: 0.25 }));
		h.check(!!groundId && !!wallId && !!fountainId && !!ballId && !text.error, 'premise: the courtyard is built (a fountain group of 3 parts, a light, a camera, a text): ' + short(text.error ?? null));
		const clean = json(await call(B.client, 'check_shapes', { rank: true }));
		h.check(clean.scope === 'scene' && clean.count === 0 && Array.isArray(clean.items) && clean.items.length === 0, '2. check_shapes {rank} on the clean courtyard: nothing looks wrong: ' + short(clean.summary));
		h.check(/^9 things checked/.test(clean.summary) && /3 not judged/.test(clean.summary), '2. … 9 things judged (the fountain is ONE), the light, the camera and the text not judged: ' + short(clean.summary));

		console.log('\n=== 3. the request: look at the scene and fix what looks wrong ===');
		const faultIds = await personMakes(A.page, FAULTS);
		h.check(faultIds.length === 5, 'premise: the person planted the five faults');
		const byName = Object.fromEntries(FAULTS.map((f, i) => [f.name, faultIds[i]]));
		const r1 = json(await call(B.client, 'check_shapes', { rank: true }));
		const got = (r1.items ?? []).map((/** @type {any} */ f) => f.name + ':' + f.kind).sort();
		h.check(r1.count === 5 && got.join() === 'Apple giant:off-scale,Bench tiny:off-scale,Crate floating:floating,Crate in wall:intersecting,Crate sunk:sunk', '3. ONE check finds the five planted faults and nothing else: ' + short(got));
		const scores = (r1.items ?? []).map((/** @type {any} */ f) => f.score);
		h.check(scores.length === 5 && scores.every((s, i) => i === 0 || scores[i - 1] >= s) && r1.items.every((/** @type {any} */ f) => ['high', 'medium', 'low'].includes(f.severity) && f.fix?.say), '3. … ranked worst first, each with a severity and a repair: ' + short(r1.items?.map((/** @type {any} */ f) => f.severity + ' ' + f.name)));
		const it = (/** @type {string} */ n) => r1.items?.find((/** @type {any} */ f) => f.name === n);
		h.check(it('Crate sunk')?.into === '"Ground"' && near(it('Crate sunk')?.depth, 0.25), '3. the crate sunk 25 cm into the Ground SLAB (an object, not y 0): ' + short(it('Crate sunk')?.say));
		h.check(it('Crate in wall')?.withName === 'Wall' && near(it('Crate in wall')?.depth, 0.15), '3. the crate a quarter inside the wall (its centre outside it): ' + short(it('Crate in wall')?.say));
		h.check(near(it('Apple giant')?.target, 0.08) && near(it('Bench tiny')?.target, 1.6), '3. the apple and the bench against their named real sizes: ' + short([it('Apple giant')?.say, it('Bench tiny')?.say]));
		h.check(r1.items?.length === 5 && r1.items.every((/** @type {any} */ f) => f.fix?.tool === 'update_objects' && f.fix.args?.updates?.length === 1 && f.fix.args.updates[0].uuid === f.uuid), '3. each finding carries its OWN fix: one update_objects with one row, its own object: ' + short(r1.items?.map((/** @type {any} */ f) => f.name + ' ' + Object.keys(f.fix?.args?.updates?.[0] ?? {}).join('+'))));

		console.log('\n=== 3a. the person asked about one thing: take ONE finding\'s fix alone ===');
		const allIds = [...faultIds, groundId, wallId];
		const before = Object.fromEntries(await Promise.all(allIds.map(async (u) => [u, await boxOnHost(A.page, u)])));
		const one = it('Crate floating');
		const single = json(await call(B.client, 'update_objects', one.fix.args));
		h.check((single.updated ?? []).length === 1 && single.updated[0].ok, '3a. update_objects with that one finding\'s fix, as it stands: 1 ok: ' + short(single.changed?.say));
		const after = Object.fromEntries(await Promise.all(allIds.map(async (u) => [u, await boxOnHost(A.page, u)])));
		const moved = allIds.filter((u) => ['min', 'max'].some((m) => [0, 1, 2].some((k) => !near(before[u]?.[m]?.[k], after[u]?.[m]?.[k], 0.0005))));
		h.check(moved.length === 1 && moved[0] === byName['Crate floating'] && near(after[moved[0]]?.min[1], 0), '3a. on the host: only the floating crate changed, and it stands on the ground: ' + short(moved.map((u) => FAULTS[faultIds.indexOf(u)]?.name ?? u)));
		const rOne = json(await call(B.client, 'check_shapes', { rank: true }));
		h.check(rOne.count === 4 && !rOne.items.some((/** @type {any} */ f) => f.name === 'Crate floating'), '3a. a check: the other four are still there: ' + short(rOne.summary));
		const undoOne = json(await call(B.client, 'undo_last', {}));
		const rBack = json(await call(B.client, 'check_shapes', { rank: true }));
		// the undo runs on the agent's page and reaches the host over the wire: read the host until it lands (5 s)
		const wasAt = before[byName['Crate floating']];
		const backHome = (/** @type {any} */ b) => [0, 1, 2].every((k) => near(b?.min[k], wasAt?.min[k], 0.001));
		let back = await boxOnHost(A.page, byName['Crate floating']);
		for (let t = 0; t < 25 && !backHome(back); t++) {
			await new Promise((r) => setTimeout(r, 200));
			back = await boxOnHost(A.page, byName['Crate floating']);
		}
		console.log('     3a. host box after undo ' + short(back?.min) + ' was ' + short(wasAt?.min));
		h.check(!undoOne.error && backHome(back) && rBack.count === 5, '3a. ONE undo step puts the crate back where it floated, and the five are found again: ' + short(rBack.summary));

		console.log('\n=== 3b. the person said fix everything: the bundle ===');
		h.check(r1.fixAll?.tool === 'update_objects' && r1.fixAll.args?.updates?.length === 5 && !r1.fix, '3b. the answer also carries fixAll, ONE update_objects for all five: ' + short(r1.fixAll?.say));
		const applied = json(await call(B.client, 'update_objects', r1.fixAll.args));
		h.check((applied.updated ?? []).length === 5 && applied.updated.every((/** @type {any} */ u) => u.ok) && !!applied.changed?.say, '3b. update_objects with fixAll, as it stands: 5 ok, changed: ' + short(applied.changed?.say));
		// the bundle reaches the host over the wire: wait (10 s) until the floating crate has landed there, then read all
		for (let t = 0; t < 50; t++) {
			const b = await boxOnHost(A.page, byName['Crate floating']);
			if (near(b?.min[1], 0)) { console.log('     3b. floating crate landed on the host after ' + t * 200 + ' ms'); break; }
			if (t === 49) console.log('     3b. floating crate NOT landed on the host after 10 s: ' + short(b?.min));
			await new Promise((r) => setTimeout(r, 200));
		}
		const hb = Object.fromEntries(await Promise.all(Object.entries(byName).map(async ([n, u]) => [n, await boxOnHost(A.page, u)])));
		const wall = await boxOnHost(A.page, wallId);
		h.check(near(hb['Crate floating']?.min[1], 0) && near(hb['Crate sunk']?.min[1], 0), '3. on the host: both crates now stand on the ground: ' + short([hb['Crate floating']?.min, hb['Crate sunk']?.min]));
		h.check(hb['Crate in wall']?.min[2] >= wall.max[2] - 0.001, '3. on the host: the crate is clear of the wall (' + hb['Crate in wall']?.min[2] + ' >= ' + wall.max[2] + ')');
		h.check(near(Math.max(...hb['Apple giant'].size), 0.08, 0.005) && near(hb['Apple giant'].min[1], 0, 0.005), '3. on the host: the apple is 8 cm and still on the ground: ' + short(hb['Apple giant']));
		h.check(near(Math.max(...hb['Bench tiny'].size), 1.6, 0.01) && near(hb['Bench tiny'].min[1], 0, 0.005), '3. on the host: the bench is 1.6 m and still on the ground: ' + short(hb['Bench tiny']));
		const r2 = json(await call(B.client, 'check_shapes', { rank: true }));
		h.check(r2.count === 0 && !r2.fixAll, '3. a second check: nothing looks wrong: ' + short(r2.summary));

		console.log('\n=== 4. the fix was one undo step ===');
		const undo = json(await call(B.client, 'undo_last', {}));
		h.check(!undo.error, '4. undo_last: ' + short(undo).slice(0, 160));
		const r3 = json(await call(B.client, 'check_shapes', { rank: true }));
		h.check(r3.count === 5, '4. … and the five are back in one step: ' + short(r3.summary));

		console.log('\n=== 5. narrow ===');
		const p1 = json(await call(B.client, 'check_shapes', { rank: true, limit: 2 }));
		h.check(p1.count === 5 && p1.items.length === 2 && p1.more === 3 && p1.next === 2 && p1.fixAll.args.updates.length === 2, '5. limit 2: two items, more 3, next 2, a fixAll for the page: ' + short({ n: p1.items.length, more: p1.more, next: p1.next }));
		const p2 = json(await call(B.client, 'check_shapes', { rank: true, limit: 2, from: p1.next }));
		h.check(p2.items.length === 2 && p2.items[0].uuid !== p1.items[0].uuid && p2.next === 4, '5. from: the next page: ' + short(p2.items.map((/** @type {any} */ f) => f.name)));

		console.log('\n=== 6. scope ===');
		const g = json(await call(B.client, 'check_shapes', { rank: true, uuids: [ballId, byName['Crate in wall']] }));
		h.check(g.scope === 'given' && /of 2 things/.test(g.summary) && g.count === 1 && g.items[0].name === 'Crate in wall', '6. a part (the fountain ball) judges its whole group, which is fine; the crate is still in the wall: ' + short(g.summary));
		const old = json(await call(B.client, 'check_shapes', { uuids: [byName['Crate floating']] }));
		h.check(old.scope === 'given' && Array.isArray(old.floating) && typeof old.words === 'string' && old.count === undefined, '6. check_shapes without rank answers as before (floating, words): ' + short(old.words));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
