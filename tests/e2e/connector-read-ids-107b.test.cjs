// 107b-int-3 — A READ SCOPE NAMES ONLY THE PERSON, EVERYWHERE. A look-only connection (session:read) acts as the
// person and is told about the others only as a COUNT: no other person's peer id (the host's included) may appear
// anywhere in the serialised reply of ANY tool a read scope may call.
//
//   A hosts, B (the person, connector connected) and C join A. C selects, moves and chats so the session holds
//   other people's ids in every place they can live (presence, selection, edits, chat, logs). Every read-scope tool
//   is called with scope 'read' and its whole reply is scanned for A's and C's ids (any case); a hit prints its JSON
//   path. The same calls with scope 'edit' are the positive control: there the ids DO appear (the scan can see them).
//   READ_IDS_RECORD=1 = record only (no checks; for a run against an older build, with READ_IDS_CALLS = a JSON list of
//   [tool, args] when that build has no readScopeCalls on its debug hooks).
//
// Run: APP_URL='https://theprototype.app:5890/' npm run e2e -- connector-read-ids-107b
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const RECORD = process.env.READ_IDS_RECORD === '1';

/** every path in `v` whose string (or key) holds one of `ids` @param {any} v @param {string[]} ids */
function idPaths(v, ids, at = '$', out = []) {
	const low = ids.map((x) => x.toLowerCase());
	const hit = (/** @type {string} */ s) => low.some((x) => s.toLowerCase().includes(x));
	if (typeof v === 'string') {
		if (hit(v)) out.push(at + ' = ' + JSON.stringify(v.length > 120 ? v.slice(0, 120) + '...' : v));
	} else if (Array.isArray(v)) v.forEach((x, i) => idPaths(x, ids, at + '[' + i + ']', out));
	else if (v && typeof v === 'object')
		for (const [k, x] of Object.entries(v)) {
			if (hit(k)) out.push(at + ' has key ' + JSON.stringify(k));
			// an image's bytes are not text a person's id can hide in
			if (typeof x === 'string' && /^(data:image|[A-Za-z0-9+/]{2000,})/.test(x)) continue;
			idPaths(x, ids, at + '.' + k, out);
		}
	return out;
}

// the calls come from the catalog (dispatcher.readScopeCalls: READ_TOOLS + one call per personToolReads branch), so a
// read tool added later is scanned with nobody remembering; a few get arguments that make them answer
const ARGS = { screenshot: { size: 64 }, wait_for_edit: { timeout_ms: 1500 }, search_assets: { query: 'box' } };

const peerIdOf = (peer) => peer.page.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p?.peer?.id ?? null; });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const C = await h.setupPage(browser, 'C');
	await B.page.evaluate(() => {
		window.__tp.test.v1.toastsInDrawerOnly.set(true);
		window.__tp.test.v1.aiAssistantHidden.set('');
	});
	await h.connect(B, A);
	await h.connect(C, A);
	const [aId, bId, cId] = await Promise.all([A, B, C].map(peerIdOf));
	h.check(!!aId && !!bId && !!cId && new Set([aId, bId, cId]).size === 3, `three peers in A's session (${aId}, ${bId}, ${cId})`);

	// C leaves its id in every place one can live: an object it made and selected, a move, a chat line
	await A.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 1 1 1'));
	await C.page.waitForTimeout(2500);
	await C.page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create Sphere 0.5');
		let g; s.objectsGroup.subscribe((v) => (g = v))();
		const mesh = g.children.filter((c) => c.isMesh).pop();
		window.__tp.test.v1.objectActions?.applySelectionSet?.([mesh]);
	});
	await C.page.evaluate(() => window.__tp.test.v1.chat?.sendChat?.('hello from C')).catch(() => {});

	const relay = await fakeRelay(B.page);
	await installProvider(B.page);
	await B.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(B), (p) => p === 'connected', 'B connected to Claude', 15000);
	await B.page.waitForTimeout(2000);

	if (!process.env.READ_IDS_CALLS) await h.eventually(() => B.page.evaluate(() => typeof window.__tp?.test?.v1?.connectorDispatcher?.readScopeCalls === 'function'), (x) => x === true, 'the read-scope call list is on the debug hooks', 30000);
	const CALLS = (process.env.READ_IDS_CALLS ? JSON.parse(process.env.READ_IDS_CALLS) : await B.page.evaluate(() => window.__tp.test.v1.connectorDispatcher.readScopeCalls())).map(([t, a]) => [t, Object.keys(a).length ? a : ARGS[t] ?? {}]);
	h.check(CALLS.length >= 30 && CALLS.some(([t]) => t === 'status') && CALLS.some(([t]) => t === 'logs'), `the catalog lists ${CALLS.length} read-scope calls (status and logs among them)`);
	const others = [aId, cId];
	let k = 0;
	const ask = async (tool, args, scope) => {
		const id = 'r' + k++;
		relay.call(id, tool, args, scope);
		if (tool === 'wait_for_edit') setTimeout(() => C.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 0.3 0.3 0.3')).catch(() => {}), 200);
		return relay.answer(id, waitFor(tool));
	};
	// the wait is per call and the failure names the tool and its wait (claude:9): search_assets reads the packs CDN and
	// the CC0 lists, which a remote slot answers in tens of seconds; the dispatcher runs calls in order, so a call that
	// is still out when the walk moves on also costs the NEXT call its answer. A missing answer stays a failure.
	const WAIT_MS = { search_assets: 150000 };
	const waitFor = (/** @type {string} */ tool) => WAIT_MS[tool] ?? 30000;
	/** @type {[string, number][]} */
	const took = [];
	/** @type {string[]} */
	const scanned = [];
	let editSaw = 0;
	for (const [tool, args] of CALLS) {
		const label = tool + (args.action ? ':' + args.action : args.do ? ':' + args.do : args.state ? ':' + args.state : '');
		const t0 = Date.now();
		const r = await ask(tool, args, 'read');
		took.push([label, Date.now() - t0]);
		const kind = r?.type === 'result' ? 'result' : r?.error?.code ?? `no answer in ${waitFor(tool) / 1000} s`;
		const hits = idPaths(r, others);
		scanned.push(label + '(' + kind + ')');
		if (RECORD) console.log(`RECORD ${label} [${kind}] ${hits.length ? hits.join(' | ') : 'no other id'}`);
		else h.check(hits.length === 0, `read ${label} [${kind}]: no other person's id anywhere in the reply${hits.length ? ' -- ' + hits.slice(0, 4).join(' | ') : ''}`);
		// positive control: the same call with edit access, where the others may be named
		const e = await ask(tool, args, 'edit');
		if (idPaths(e, others).length) editSaw++;
	}
	console.log('  scanned (read scope): ' + scanned.join(' '));
	// a call nobody answered was not scanned (a loaded slot: 30 s without a reply): the walk counts answers only
	const silent = scanned.filter((x) => /\(no answer in \d+ s\)$/.test(x));
	console.log('   REPORT slowest read-scope answers: ' + took.sort((x, y) => y[1] - x[1]).slice(0, 3).map(([l, ms]) => `${l} ${(ms / 1000).toFixed(1)} s`).join(', '));
	if (!RECORD) h.check(silent.length === 0, `every read-scope call was answered (${silent.length} without an answer${silent.length ? ': ' + silent.join(' ') : ''})`);
	// the ERROR path (claude:9): a read-scope call that really FAILS with another person's id in its message. These
	// tools quote the `object` / `sequence` they were given in their failure ('no object "<id>"'). The premise is the
	// tool's OWN failure text, read from the tab's executor: the edit-scope answer cannot be it, since every error
	// frame, with edit access too, has left through scrubErrorText since 107-int (the roster's ids and names), which is
	// why the first form of this row (the id in the edit-scope message) could never hold.
	const rawFail = (tool, args) => B.page.evaluate(([t, a]) => window.__tp.test.v1.aiTools.executeAiTool(t, a).then((r) => String(r?.error ?? ''), (e) => 'threw: ' + String(e?.message ?? e)), [tool, args]);
	let errPremise = 0;
	for (const [tool, args] of [['inspect_runtime', { object: cId }], ['list_clips', { object: cId }], ['list_sequences', { sequence: cId }], ['rig', { action: 'list', object: cId }], ['animate_parts', { action: 'joints', object: aId }]]) {
		const who = args.object ?? args.sequence;
		const raw = await rawFail(tool, args);
		if (!raw.toLowerCase().includes(who.toLowerCase())) {
			console.log(`  (no premise for ${tool}: its own failure does not quote the id: ${raw.slice(0, 100)})`);
			continue;
		}
		errPremise++;
		const r = await ask(tool, args, 'read');
		const hits = idPaths(r, others);
		const message = String(r?.error?.message ?? '');
		if (RECORD) console.log(`RECORD error ${tool} [${r?.error?.code ?? r?.type}] ${hits.length ? hits.join(' | ') : 'no other id'}`);
		else {
			h.check(r?.type === 'error' && hits.length === 0, `read ${tool} that fails: its error names nobody (${r?.error?.code}: ${message.slice(0, 120)})`);
			// the same failure, with the id replaced (not some other refusal that never held it)
			h.check(/another person/.test(message), `read ${tool} that fails: it is the tool's own failure, the id replaced (own text: ${raw.replace(new RegExp(who, 'gi'), '<id>').slice(0, 80)})`);
		}
		const e = await ask(tool, args, 'edit');
		console.log(`   REPORT error ${tool} with edit access [${e?.error?.code ?? e?.type}]: ${idPaths(e, others).length} id hit(s) (error frames are scrubbed for every scope since 107-int)`);
	}
	if (!RECORD) h.check(errPremise >= 3, `error-path premise: ${errPremise} read tool(s) really fail with another person's id in their own message`);
	// the scan can see an id when one is there (status / where_are_users / list_scene name the others with edit access)
	h.check(editSaw >= 2, `positive control: with edit access the same scan finds the others' ids in ${editSaw} replies`);
	h.check(scanned.length === CALLS.length, `${CALLS.length} read-scope calls scanned`);
	await h.finish(browser);
});
