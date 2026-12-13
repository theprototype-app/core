// mesh-undo-agents (Qwen4 council risk) — THE UNDO BUDGET WITH SEVERAL ACTORS IN ONE TAB, through a real connector tab
// (the fake relay, two apps connected: Claude g_1 and Claude Code g_2, calls named as the agent package's connector
// listing names them). One tab = one undo stack: the person's steps and every connected app's steps share 50 steps and
// 256 MiB. An app that floods a 100,000-triangle mesh (about 16 MB a step) must only ever push out ITS OWN old steps.
//   1  premise: the heavy mesh, what one step holds
//   2  the flood: Claude edits the heavy mesh 30 times back to back; the person's steps and Claude Code's steps stay,
//      the stack stays inside the budget, the answer says how many of its steps are left once one was dropped; the
//      tab's array memory (CDP Runtime.getHeapUsage backingStorageSize, after a collection) grows by no more than the
//      budget: a dropped step is really let go (the agent log's lines do not keep it)
//   3  history still answers right: Claude Code takes back its own step; Claude takes back its newest; asked for
//      more than it has left, it says how many could be undone; the person's Ctrl+Z still reaches their steps
//   4  the count: 60 cheap steps from one app leave the person's steps and the other app's on the stack
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot -- node tests/e2e/connector-mesh-undo-budget.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.resolve(__dirname, '../../tools/agent');
const FLOOD = Number(process.env.UNDO_FLOOD || 30);
const MIB = 1024 * 1024;

const CAP_MS = 20 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: connector-mesh-undo-budget passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [
			{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] },
			{ id: 'g_2', client: 'Claude Code', app: 'Claude Code', scopes: ['session:read', 'session:edit'] }
		]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const CLAUDE = 'g_1';
	const CODE = 'g_2';
	/** the steps' `by`: the app's name as the tab labels a connector call */
	const CLAUDE_BY = 'Claude (connector)';
	const CODE_BY = 'Claude Code (connector)';
	/** a call as the agent package's connector listing names it */
	const call = async (name, args = {}, grant = CLAUDE, timeout = 120000) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		if (r && r.error) return { error: { message: r.error } };
		if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
		const id = 'u' + ++seq;
		relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', grant);
		return relay.answer(id, timeout);
	};
	/** edit_mesh as the connector lists it: edit_shape {action: "mesh"} */
	const mesh = (args, grant = CLAUDE, timeout = 240000) => call('edit_shape', { action: 'mesh', ...args }, grant, timeout);
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? r?.result?.updated?.find?.((u) => u.ok === false)?.errors?.[0] ?? (r ? '' : 'no answer'));
	const res = (r) => r?.result ?? {};
	/** the tab's undo stack as facts */
	const stack = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			let list = [];
			s.history.undoStack.subscribe((v) => (list = v))();
			const rows = list.map((e) => ({ id: e.id, kind: e.kind ?? 'transform', by: e.by, label: e.label ?? '', bytes: s.meshBudget.entryBytes(e) }));
			/** @type {any} */ const mem = /** @type {any} */ (performance).memory;
			return { rows, n: rows.length, bytes: s.meshBudget.historyBytes(list), budget: s.meshBudget.HISTORY_BYTES, heap: mem ? mem.usedJSHeapSize : 0 };
		});
	const cdp = await page.context().newCDPSession(page);
	/** the bytes this tab's ArrayBuffers hold, after a collection */
	const arrays = async () => {
		await cdp.send('HeapProfiler.collectGarbage');
		await page.waitForTimeout(300);
		await cdp.send('HeapProfiler.collectGarbage');
		return Number((await cdp.send('Runtime.getHeapUsage')).backingStorageSize ?? 0);
	};
	/** what the agent log's lines hold that is on neither stack (null: this build has no such hook) */
	const strays = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			if (!s.agentLogRecorder?.heldSteps) return null;
			let list = [];
			s.history.undoStack.subscribe((v) => (list = v))();
			const on = new Set([...list, ...s.history.redoSteps()]);
			const gone = s.agentLogRecorder.heldSteps().filter((e) => !on.has(e));
			return { n: gone.length, bytes: s.meshBudget.historyBytes(gone) };
		});
	const byCount = (s) => {
		/** @type {Record<string, number>} */ const out = {};
		for (const r of s.rows) out[r.by] = (out[r.by] ?? 0) + 1;
		return out;
	};
	const tris = (uuid) =>
		page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', u);
			return o ? (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3 : -1;
		}, uuid);
	const nameOf = (uuid) =>
		page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return g?.getObjectByProperty('uuid', u)?.name ?? null;
		}, uuid);
	const make = async (name, x, grant) => res(await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 0] }] }, grant))?.created?.[0]?.uuid;
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
	});

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. premise: the heavy mesh ===');
	const heavy = await make('Heavy', 0, CLAUDE);
	h.check(typeof heavy === 'string', 'premise: Claude makes the box Heavy');
	// 6 quads + 4 + 4 (the top extruded twice) = 14 quads, each into four six times = 57,344 quads = 114,688 triangles
	const all = { mode: 'faces', all: true };
	let built = await mesh({ object: heavy, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] });
	if (!err(built)) built = await mesh({ object: heavy, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] });
	for (let i = 0; i < 6 && !err(built); i++) built = await mesh({ object: heavy, select: all, ops: [{ op: 'subdivide' }] });
	const heavyTris = await tris(heavy);
	h.check(!err(built) && heavyTris >= 100000, `premise: Heavy has at least 100,000 triangles (${heavyTris}; ${err(built)})`);
	// a clean start: the build's own steps are not the subject
	await page.evaluate(() => window.__tp.test.v1.history.undoStack.set([]));
	const mine2 = await make('Lamp', 4, CODE);
	const e1 = await mesh({ object: mine2, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.3 }] }, CODE);
	const e2 = await mesh({ object: mine2, select: { mode: 'faces', normal: 'top' }, ops: [{ op: 'extrude', distance: 0.2 }] }, CODE);
	h.check(!err(e1) && !err(e2) && (await tris(mine2)) > 12, `premise: Claude Code makes Lamp and extrudes its top twice (${await tris(mine2)} triangles)`);
	const chair = await make('Chair', -4, CLAUDE);
	await page.evaluate(() => window.__tp.test.v1.history.undoStack.update((s) => s.slice(0, -1))); // the Chair's create is not a subject either
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Stool'), chair);
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Bench'), chair);
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Sofa'), chair);
	const s0 = await stack();
	const c0 = byCount(s0);
	console.log('    before the flood: ' + short({ n: s0.n, by: c0, MiB: +(s0.bytes / MIB).toFixed(1) }));
	h.check(c0.you === 3 && c0[CODE_BY] === 3, `premise: 3 steps by the person, 3 by Claude Code (${short(c0)})`);

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. the flood ===');
	const arrays0 = await arrays();
	const stray0 = await strays();
	let peakBytes = s0.bytes;
	let peakHeap = s0.heap;
	let stepBytes = 0;
	let firstLoss = null;
	let saidLeft = null;
	let floodErrors = 0;
	const t0 = Date.now();
	for (let i = 0; i < FLOOD; i++) {
		const r = await mesh({ object: heavy, select: all, ops: [{ op: 'move', distance: i % 2 ? -0.002 : 0.002 }] }, CLAUDE, 240000);
		if (err(r)) floodErrors++;
		if (saidLeft === null && res(r).undo) saidLeft = { at: i + 1, undo: res(r).undo };
		const s = await stack();
		peakBytes = Math.max(peakBytes, s.bytes);
		peakHeap = Math.max(peakHeap, s.heap);
		stepBytes = Math.max(stepBytes, s.rows[s.rows.length - 1]?.bytes ?? 0);
		const c = byCount(s);
		if (!firstLoss && ((c.you ?? 0) < 3 || (c[CODE_BY] ?? 0) < 3)) firstLoss = { at: i + 1, by: c };
	}
	const ms = Date.now() - t0;
	const s1 = await stack();
	const c1 = byCount(s1);
	console.log(`    ${FLOOD} edits in ${ms} ms (${Math.round(ms / FLOOD)} ms each), one step holds ${(stepBytes / MIB).toFixed(1)} MiB; peak ${(peakBytes / MIB).toFixed(1)} MiB of ${(s1.budget / MIB).toFixed(0)}; JS heap peak ${(peakHeap / MIB).toFixed(0)} MiB`);
	console.log('    after the flood: ' + short({ n: s1.n, by: c1, MiB: +(s1.bytes / MIB).toFixed(1), firstLoss }));
	const arrays1 = await arrays();
	const grew = arrays1 - arrays0;
	const stray = await strays();
	console.log(`    array memory: ${(arrays0 / MIB).toFixed(0)} MiB before the flood, ${(arrays1 / MIB).toFixed(0)} MiB after (+${(grew / MIB).toFixed(0)} MiB; the stack holds ${((s1.bytes - s0.bytes) / MIB).toFixed(0)} MiB more); steps the log's lines hold off the stack: ${short(stray)}`);
	h.check(floodErrors === 0, `2. every flood edit ran (${floodErrors} errors)`);
	h.check(grew <= s1.budget + 48 * MIB, `2. the tab's array memory grew by no more than the budget (+${(grew / MIB).toFixed(0)} MiB for a flood of ${((stepBytes * FLOOD) / MIB).toFixed(0)} MiB): a dropped step is let go`);
	h.check(stray !== null && stray.bytes <= (stray0?.bytes ?? 0), `2. the agent log's lines hold none of the steps the flood pushed off the stack (${short(stray0)} before, ${short(stray)} after)`);
	h.check(stepBytes * FLOOD > s1.budget, `2. premise: the flood is bigger than the budget (${FLOOD} x ${(stepBytes / MIB).toFixed(1)} MiB)`);
	h.check(peakBytes <= s1.budget, `2. the stack never held more than the budget (peak ${(peakBytes / MIB).toFixed(1)} MiB)`);
	h.check(c1.you === 3, `2. the person's 3 steps are still on the stack (${c1.you ?? 0}; first loss ${short(firstLoss)})`);
	h.check(c1[CODE_BY] === 3, `2. Claude Code's 3 steps are still on the stack (${c1[CODE_BY] ?? 0})`);
	h.check((c1[CLAUDE_BY] ?? 0) >= 2 && (c1[CLAUDE_BY] ?? 0) < FLOOD, `2. Claude keeps its newest steps, its oldest were dropped (${c1[CLAUDE_BY] ?? 0} of ${FLOOD})`);
	h.check(saidLeft !== null && saidLeft.undo?.left >= 1 && saidLeft.undo?.dropped >= 1, `2. the answer says it once a step was dropped: how many of its steps are left (${short(saidLeft)})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. history answers right ===');
	const lampBefore = await tris(mine2);
	const u2 = await call('history', { action: 'undo' }, CODE);
	h.check(!err(u2) && res(u2).undone?.length === 1 && (await tris(mine2)) < lampBefore, `3. Claude Code takes back its own newest step, the Lamp's second extrude (${short(res(u2)).slice(0, 160)}; ${err(u2)})`);
	const u1 = await call('history', { action: 'undo' }, CLAUDE, 240000);
	h.check(!err(u1) && res(u1).undone?.length === 1, `3. Claude takes back its newest edit of Heavy (${short(res(u1)).slice(0, 160)}; ${err(u1)})`);
	const left = byCount(await stack())[CLAUDE_BY] ?? 0;
	const uMany = await call('history', { action: 'undo', count: 20 }, CLAUDE, 240000);
	const took = res(uMany).undone?.length ?? 0;
	h.check(!err(uMany) && left < 20 && took === left && /Only \d+ of yours/.test(String(res(uMany).note ?? '')), `3. asked for 20, Claude takes back the ${left} it has left and says so (${took}; ${short(res(uMany).note ?? err(uMany))})`);
	const uNone = await call('history', { action: 'undo' }, CLAUDE);
	h.check(/nothing of yours left/i.test(String(res(uNone).note ?? '')) && !(res(uNone).undone?.length > 0), `3. then there is nothing of Claude's left to undo, said in words (${short(res(uNone))})`);
	const sAfter = byCount(await stack());
	h.check(sAfter.you === 3 && sAfter[CODE_BY] === 2, `3. none of that touched the person's steps or Claude Code's other steps (${short(sAfter)})`);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => nameOf(chair), (n) => n === 'Bench', "3. the person's Undo still takes back their own rename (Sofa -> Bench)", 8000);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the count: 60 cheap steps from one app ===');
	let made = 0;
	for (let i = 0; i < 60; i++) if (await make('Peg ' + i, 8 + (i % 10), CLAUDE)) made++;
	h.check(made === 60, `4. premise: Claude makes 60 pegs, one call each (${made})`);
	const s4 = await stack();
	const c4 = byCount(s4);
	console.log('    after 60 calls: ' + short({ n: s4.n, by: c4 }));
	h.check(s4.n <= 50, `4. the stack holds at most 50 steps (${s4.n})`);
	h.check(c4.you === 2 && c4[CODE_BY] === 2, `4. the person's 2 steps and Claude Code's 2 are still there (${short(c4)})`);

	await h.finish(browser);
});
