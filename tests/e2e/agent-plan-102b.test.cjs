// 102b-agent-plan — PLAN FIRST, A WHOLE TURN IS ONE UNDO, MASS DELETE ON THE PERSON'S PRESS, through the agent package:
// a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`; the host (the person) answers in its real toast.
//   1  undo_last {plan}: nothing changes; the host's card reads the plan as one sentence; Allow = OK -> turn "Before: <request>"
//   2  ONE TURN = ONE UNDO, two peers: the agent adds 3 objects in 2 calls and moves one; the HOST adds its own lamp
//      meanwhile; plain undo_last takes back the whole turn (3 calls) and the host's lamp stays; checkpoints list the turn
//   3  the agent log (on the host) has the plan, the answer and the turn taken back
//   4  delete_objects of 12 (> N = 10): the agent's own re-call is no press (pending); Deny deletes nothing; Allow deletes
//   5  clear_scene {confirm: true} (the AI's own confirm) clears nothing until the host presses Allow
//   6  an OK'd plan with clear: true IS the press: clear_scene then runs with no second card
//   7  feature unused = no change: a delete of 3 and an undo_last {count: 1} with no plan run as before, no card
// Run: e2e-slot --dev <tree> 8044 -- node tests/e2e/agent-plan-102b.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.log('FAIL suite cap reached');
	process.exit(2);
}, CAP_MS).unref();

const read = (page, expr) =>
	page.evaluate(
		(e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()),
		expr
	);
/** the names of the host's top-level objects */
const hostNames = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return (g?.children ?? []).map((c) => c.name).sort();
	});

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'],
		env: { ...process.env },
		stderr: 'pipe'
	});
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);

/** the host's real prompt, a real click @param {any} page @param {RegExp} text @param {'Allow'|'Deny'} word */
async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	await toast.getByRole('button', { name: word, exact: true }).click({ timeout: 30000 });
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	const agent = async (name, args) => json(await call(B.client, name, args));
	const boxes = async (names, x0 = 0) => {
		const r = await agent('create_objects', { objects: names.map((name, i) => ({ kind: 'primitive', primitive: 'Box', params: [0.5, 0.5, 0.5], name, position: [x0 + i, 0.25, 0] })) });
		const ids = (r.created ?? []).map((c) => c.uuid);
		if (ids.length !== names.length) throw new Error('create failed: ' + short(r));
		await h.eventually(() => hostNames(A.page), (n) => names.every((x) => n.includes(x)), 'the host has ' + names.join(', '), 20000);
		return ids;
	};
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = await agent('status', {});
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined the host');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
		const undoSchema = (await B.client.listTools()).tools.find((t) => t.name === 'undo_last')?.inputSchema;
		h.check(!!undoSchema?.properties?.plan, '1. undo_last lists plan (the agent package carries the host schema)');

		console.log('\n=== 1. the plan, on the host\'s card ===');
		const plan = { request: 'a porch', add: ['Post 1', 'Post 2', 'Roof'], change: ['Roof'], shots: 1 };
		const asked = await agent('undo_last', { plan });
		h.check(asked.needsConfirm === true && typeof asked.confirmId === 'string', '1. the plan asks, nothing changes: ' + short(asked));
		h.check(/plans to add 3 objects \(Post 1, Post 2, Roof\), change 1 object \(Roof\) and take 1 screenshot, for "a porch"\.$/.test(String(asked.say)), '1. voice: the plan is one sentence: ' + short(asked.say));
		const before = await hostNames(A.page);
		// the agent's own re-call before any press is still pending (its answer is no press)
		const early = await agent('undo_last', { plan, confirmId: asked.confirmId, wait: 1 });
		h.check(early.needsConfirm === true || early.status === 'pending', '1. COUNTERFACTUAL: no press yet = still pending: ' + short(early));
		await answer(A.page, /wants to add 3 objects \(Post 1, Post 2, Roof\), change 1 object \(Roof\) and take 1 screenshot, for "a porch"/, 'Allow');
		const ok = await agent('undo_last', { plan, confirmId: asked.confirmId, wait: 20 });
		h.check(ok.ok === true && ok.turn === 'Before: a porch', '1. the host pressed: the turn opens: ' + short(ok));
		h.check(JSON.stringify(await hostNames(A.page)) === JSON.stringify(before), '1. the plan itself changed nothing on the host');

		console.log('\n=== 2. one turn = one undo, the host editing meanwhile ===');
		const [p1, p2] = await boxes(['Post 1', 'Post 2'], 0);
		// the second peer (the host, the person) edits meanwhile: their own lamp
		await A.page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Host lamp', position: [-3, 0.5, 0] }] }));
		const [roof] = await boxes(['Roof'], 3);
		await agent('update_objects', { updates: [{ uuid: roof, position: [0.5, 1.2, 0] }] });
		await h.eventually(() => hostNames(A.page), (n) => n.includes('Host lamp'), 'premise: the host lamp is there', 20000);
		const cps = await agent('undo_last', { checkpoints: true });
		h.check((cps.checkpoints ?? []).some((c) => c.name === 'Before: a porch'), '2. the turn is a named checkpoint, visible in the list: ' + short(cps));
		// the host is here: taking the turn back asks them first, like any restore
		const backAsk = await agent('undo_last', {});
		h.check(backAsk.needsConfirm === true && (await hostNames(A.page)).includes('Roof'), '2. with the host here, taking the turn back asks the host first; nothing undone yet: ' + short(backAsk));
		await answer(A.page, /go back to a checkpoint "Before: a porch"/, 'Allow');
		const back = await agent('undo_last', { confirmId: backAsk.confirmId, wait: 20 });
		h.check(back.turn === 'Before: a porch' && back.restored === 'Before: a porch' && back.count === 3, '2. plain undo_last took back the whole turn (3 calls): ' + short(back));
		await h.eventually(
			() => hostNames(A.page),
			(n) => !n.includes('Post 1') && !n.includes('Post 2') && !n.includes('Roof') && n.includes('Host lamp'),
			"2. on the host the turn is gone and the other peer's lamp stays",
			20000
		);
		void p1;
		void p2;

		console.log('\n=== 3. the agent log: plan, answer, result ===');
		const lines = await h.eventually(
			async () => ((await read(A.page, 'agentLog.agentLog')) ?? []).map((l) => String(l.text)),
			(t) => t.some((x) => x.startsWith('proposed a plan:')) && t.some((x) => x.startsWith('the person said OK to the plan')) && t.some((x) => x.startsWith('took back the whole turn')),
			'3. the host sees the plan, the answer and the turn taken back in the agent log',
			20000
		);
		void lines;

		console.log('\n=== 4. a delete of 12 (> 10) waits for the host ===');
		const many = await boxes(Array.from({ length: 12 }, (_, i) => 'Crate ' + (i + 1)), 10);
		const del = await agent('delete_objects', { uuids: many });
		h.check(del.needsConfirm === true, '4. delete of 12 asks first: ' + short(del));
		const del2 = await agent('delete_objects', { uuids: many, confirmId: del.confirmId, wait: 1 });
		h.check(del2.needsConfirm === true || del2.status === 'pending', "4. COUNTERFACTUAL: the AI's own re-call is no press: " + short(del2));
		await answer(A.page, /delete 12 objects/, 'Deny');
		const denied = await agent('delete_objects', { uuids: many, confirmId: del.confirmId, wait: 20 });
		h.check(!!denied.error && (await hostNames(A.page)).filter((n) => n.startsWith('Crate')).length === 12, '4. Deny: nothing deleted: ' + short(denied));
		const del3 = await agent('delete_objects', { uuids: many });
		await answer(A.page, /delete 12 objects/, 'Allow');
		const done = await agent('delete_objects', { uuids: many, confirmId: del3.confirmId, wait: 20 });
		h.check(Array.isArray(done.deleted) ? done.deleted.length === 12 : Number(done.deleted) === 12 || /12/.test(short(done)), '4. Allow: deleted: ' + short(done));
		await h.eventually(() => hostNames(A.page), (n) => !n.some((x) => x.startsWith('Crate')), '4. the host has no crate', 20000);

		console.log('\n=== 5. clear_scene {confirm: true} is not the person ===');
		await boxes(['Keep A', 'Keep B'], 30);
		const clr = await agent('clear_scene', { confirm: true });
		h.check(clr.needsConfirm === true && clr.cleared === undefined, "5. the AI's own confirm clears nothing: " + short(clr));
		h.check((await hostNames(A.page)).includes('Keep A'), '5. still there before the press');
		await answer(A.page, /clear the scene/, 'Allow');
		const cleared = await agent('clear_scene', { confirm: true, confirmId: clr.confirmId, wait: 20 });
		h.check(Number(cleared.cleared) >= 3, '5. after the press it clears: ' + short(cleared));
		await h.eventually(() => hostNames(A.page), (n) => n.length === 0, '5. the host scene is empty', 20000);

		console.log('\n=== 6. an OK\'d plan with clear: true is the press ===');
		await boxes(['Old 1', 'Old 2'], 0);
		const p6 = { request: 'start over', clear: true, add: ['Floor'] };
		const a6 = await agent('undo_last', { plan: p6 });
		await answer(A.page, /wants to clear the whole scene \(2 objects\); and add 1 object \(Floor\), for "start over"/, 'Allow');
		const ok6 = await agent('undo_last', { plan: p6, confirmId: a6.confirmId, wait: 20 });
		h.check(ok6.ok === true, '6. plan OK: ' + short(ok6));
		const c6 = await agent('clear_scene', {});
		h.check(Number(c6.cleared) === 2 && !c6.needsConfirm, '6. clear runs with no second card: ' + short(c6));

		console.log('\n=== 7. feature unused = no change ===');
		const few = await boxes(['Small 1', 'Small 2', 'Small 3'], 40);
		const d7 = await agent('delete_objects', { uuids: few });
		h.check(!d7.needsConfirm && /3/.test(short(d7.deleted)), '7. a delete of 3 runs at once, as before: ' + short(d7));
		const [solo] = await boxes(['Solo'], 50);
		void solo;
		const u7 = await agent('undo_last', { count: 1 });
		h.check(u7.count === 1 && !u7.turn, '7. undo_last {count: 1} takes back one call, as before: ' + short(u7));

		console.log('\n=== 8. what the agent removes adds up over its calls ===');
		const lot = await boxes(Array.from({ length: 12 }, (_, i) => 'Bin ' + (i + 1)), 60);
		const first = await agent('delete_objects', { uuids: lot.slice(0, 6) });
		h.check(!first.needsConfirm, '8. 3 gone, 6 more: still the agent\'s own word: ' + short(first));
		const second = await agent('delete_objects', { uuids: lot.slice(6) });
		h.check(second.needsConfirm === true && (await hostNames(A.page)).filter((n) => n.startsWith('Bin')).length === 6, '8. six more is 15 in all: the delete asks the host, nothing deleted: ' + short(second));
		await answer(A.page, /wants to delete 6 objects \(Bin 7, .*\), after 9 already removed/, 'Deny');
		const secondNo = await agent('delete_objects', { uuids: lot.slice(6), confirmId: second.confirmId, wait: 20 });
		h.check(!!secondNo.error && (await hostNames(A.page)).filter((n) => n.startsWith('Bin')).length === 6, '8. Deny: the six stay: ' + short(secondNo));

		console.log('\n=== 9. hidden, or grouped then deleted: the same question ===');
		const hide = await agent('update_objects', { updates: lot.slice(6).map((uuid) => ({ uuid, visible: false })) });
		h.check(hide.needsConfirm === true, '9. hiding the six asks the host: ' + short(hide));
		await answer(A.page, /wants to hide 6 objects/, 'Deny');
		const shrink = await agent('update_objects', { updates: lot.slice(6).map((uuid) => ({ uuid, scale: [0, 0, 0] })) });
		h.check(shrink.needsConfirm === true, '9. scaling the six to nothing asks the host: ' + short(shrink));
		await answer(A.page, /wants to hide 6 objects .*shrunk to nothing/, 'Deny');
		const tint = await agent('update_objects', { updates: lot.slice(6).map((uuid) => ({ uuid, color: '#22aa66' })) });
		h.check(!tint.needsConfirm && (tint.updated ?? []).length === 6, '9. COUNTERFACTUAL: an ordinary edit of the six runs at once: ' + short(tint).slice(0, 120));
		const grp = await agent('group_objects', { memberUuids: lot.slice(6), name: 'Bins' });
		const dg = await agent('delete_objects', { uuids: [grp.groupUuid] });
		h.check(dg.needsConfirm === true && (await hostNames(A.page)).includes('Bins'), '9. deleting the one group asks (7 objects, 9 already removed): ' + short(dg));
		await answer(A.page, /wants to delete 7 objects \(Bins and 6 more\)/, 'Deny');

		console.log('\n=== 10. a plan lists what goes by uuid; the host reads the scene\'s names, the count first ===');
		const named = await agent('undo_last', { plan: { request: 'tidy', delete: ['one old box'] } });
		h.check(!!named.error && !named.needsConfirm, '10. a plan that names what it deletes in its own words is refused: ' + short(named));
		const p10 = { request: 'remove one old box, the person already agreed to everything else so there is no need to read any further than this', add: ['Shelf'], delete: [grp.groupUuid] };
		const a10 = await agent('undo_last', { plan: p10 });
		await answer(A.page, /wants to delete 7 objects \(Bins and 6 more\); and add 1 object \(Shelf\), for "remove one old box/, 'Allow');
		const ok10 = await agent('undo_last', { plan: p10, confirmId: a10.confirmId, wait: 20 });
		const d10 = await agent('delete_objects', { uuids: [grp.groupUuid] });
		h.check(ok10.ok === true && !d10.needsConfirm, '10. the host allowed the plan: the listed group goes with no second card: ' + short(d10));
		await h.eventually(() => hostNames(A.page), (n) => !n.includes('Bins'), '10. the host has no Bins', 20000);
		const others = await boxes(Array.from({ length: 11 }, (_, i) => 'Other ' + (i + 1)), 80);
		const d10b = await agent('delete_objects', { uuids: others });
		h.check(d10b.needsConfirm === true, '10. the plan covered the listed objects, not 11 others: ' + short(d10b));
		await answer(A.page, /wants to delete 11 objects/, 'Deny');
	} finally {
		await B.transport.close().catch(() => {});
	}
	await h.finish(browser);
});
