// Roadmap 107b R1 (lane 107b-perf) — Performance by tool in the person's OWN tab, through a real connector tab against
// the fake relay (one page: a recording is a fact about one device, nothing is sent).
//   1. the tab advertises perf_recording; a read grant may read (status) but not start a recording
//   2. start "Before boxes" (detailed, 3 s, wait): the reading in words — fps, frame time judged by THIS device's
//      limits (a desktop), stalls; the person saw a line with Stop while it ran, and it is gone after
//   3. 40 more boxes, then start "After boxes" (10 s) without wait: the line with Stop, status says you started it, it stops
//      itself; the Profiler's own list holds both names
//   4. PROOF (R1): a reload — both named recordings are still there, and compare answers with the two of them
//   5. keep "After boxes" = a .tpprof file in the Library root, kind perf, share "no" (never shared by itself)
//   6. a recording the person started by hand: the tool never starts over it; stop says it was the person's
//   7. Quality: hold asks on the person's screen (110: the one preferences question), This time holds the level, restore releases it; low the
//      same; nothing in Settings was opened
//   8. status.sceneBudget carries fps, memory and stalls
//   9. 107b-int-3 (claude:9's rows): an app's recording is at most 30 s; at most 6 in 10 minutes; none while the tab is
//      hidden; and across the whole suite no perflive message left the tab for a recording an app started (every
//      PeerConnection send is watched; the person's own recording in 6 is still announced, start + stop: the control)
// Run: APP_URL='https://theprototype.app:7405/' npm run e2e -- connector-perf-107b
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	const connect = async () => {
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		await installProvider(page);
		// after a reload the tab may pair again by itself; else the person's own Connect
		const t0 = Date.now();
		while (Date.now() - t0 < 4000 && (await connectorPhase(A)) !== 'connected') await page.waitForTimeout(250);
		if ((await connectorPhase(A)) !== 'connected') {
			const btn = page.locator('#connect-claude-button');
			await btn.waitFor({ state: 'visible', timeout: 30000 });
			await btn.click();
		}
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 20000);
	};
	// 9 (watched from the start): every send of the app's PeerConnection, by message type, re-armed after the reload
	const spyPeerSends = () =>
		page.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__perfSends = w.__perfSends ?? [];
			let pc;
			w.__tp.test.v1.peers.subscribe((/** @type {any} */ v) => (pc = v))();
			if (!pc || pc.__perfSpy) return !!pc;
			pc.__perfSpy = true;
			for (const m of ['broadcast', 'send', 'sendTo']) {
				const orig = pc[m]?.bind(pc);
				if (!orig) continue;
				pc[m] = (/** @type {any[]} */ ...a) => {
					for (const x of a) if (x && typeof x === 'object' && typeof x.type === 'string') w.__perfSends.push(x.type);
					return orig(...a);
				};
			}
			return true;
		});
	const perfliveSent = async () => page.evaluate(() => (/** @type {any} */ (window).__perfSends ?? []).filter((t) => t === 'perflive').length);
	let perflive = 0;
	h.check(await spyPeerSends(), "premise: the app's PeerConnection is watched");
	await connect();
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'r' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 360);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const toasts = () =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return t.map((e) => (typeof e === 'string' ? { text: e } : { id: e.id, text: e.text, actions: (e.actions ?? []).map((a) => a.label) }));
		});
	const line = async () => (await toasts()).find((t) => t.id === 'perf-record-line') ?? null;
	const listNames = () => page.evaluate(async () => (await window.__tp.test.v1.perf.listRecordings()).map((r) => r.name));
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return 'none';
	};
	// a clean device: no recordings from an earlier run of this profile
	await page.evaluate(async () => {
		const p = window.__tp.test.v1.perf;
		for (const r of await p.listRecordings()) await p.deleteRecording(r.id);
	});

	// ---- 1 ----------------------------------------------------------------------------------------------------
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('perf_recording'), '1. the connector tab answers perf_recording');
	const st0 = await call('perf_recording', { do: 'status' }, 'read');
	h.check(st0?.type === 'result' && st0.result?.recording === null, '1. status answers under a read grant: ' + short(st0));
	const ro = await call('perf_recording', { do: 'start' }, 'read');
	h.check(ro?.type === 'error' || !!ro?.result?.error, '1. a read grant cannot start a recording: ' + short(ro));
	h.check((await listNames()).length === 0, '1. and nothing was recorded');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	const sawLine = (async () => {
		for (let i = 0; i < 40; i++) {
			const l = await line();
			if (l) return l;
			await page.waitForTimeout(150);
		}
		return null;
	})();
	const before = await call('perf_recording', { do: 'start', mode: 'detailed', seconds: 3, name: 'Before boxes', wait: 20 }, 'edit', 60000);
	const b = before?.result ?? {};
	const seen = await sawLine;
	h.check(!!seen && /is recording 3 s of this device's frames/.test(seen.text) && seen.actions?.includes('Stop'), '2. the person saw a line with Stop while it recorded: ' + short(seen));
	h.check(b.started === true && b.finished === true && b.recording?.name === 'Before boxes', '2. start {wait} answered with the reading: ' + short(b));
	const w = b.recording ?? {};
	h.check(w.frames > 0 && typeof w.frame?.p95Ms === 'number' && typeof w.frame?.fps === 'number', '2. fps and frame time in the reading: ' + short(w.frame));
	h.check(w.recordedOn === 'a desktop' && w.frame?.limits?.for === 'a desktop', '2. judged by the limits of the device it was recorded on (a desktop)');
	h.check(typeof w.stalls?.count === 'number' && typeof w.say === 'string' && /^Before boxes: /.test(w.say), '2. stalls and a sentence: ' + w.say);
	h.check(!(await line()), '2. the line is gone once the recording ended');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	const boxes = Array.from({ length: 40 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Crate ' + i, position: [(i % 8) * 1.2 - 4, 0.5, Math.floor(i / 8) * 1.2 - 3] }));
	const made = await call('create_objects', { objects: boxes });
	h.check((made?.result?.created ?? []).length === 40, '3. premise: 40 more boxes (' + short(made?.result?.created?.length) + ')');
	// 10 s: at a headless page's few frames a second each call takes a while, and status must land inside the run
	const after = await call('perf_recording', { do: 'start', mode: 'detailed', seconds: 10, name: 'After boxes' });
	h.check(after?.result?.started === true && after.result.seconds === 10, '3. start without wait: ' + short(after));
	const l3 = await line();
	h.check(!!l3 && l3.actions?.includes('Stop'), '3. the line with Stop is up: ' + short(l3));
	const st3 = await call('perf_recording', { do: 'status' }, 'read');
	h.check(st3?.result?.recording?.startedBy === 'you', '3. status: it runs and you started it: ' + short(st3?.result?.recording));
	await h.eventually(async () => (await call('perf_recording', { do: 'status' }, 'read'))?.result?.recording, (r) => r === null, '3. it stops itself after its 10 s', 40000);
	await h.eventually(listNames, (n) => n.includes('Before boxes') && n.includes('After boxes'), '3. the Profiler keeps both names', 10000);

	// ---- 4 PROOF: a named recording survives a reload and compares with a second one ----------------------------
	perflive += await perfliveSent();
	await h.freshReload(A);
	await h.answerRestore(A, 'dismiss', 15000);
	await connect();
	h.check(await spyPeerSends(), "4. premise: the reloaded tab's PeerConnection is watched again");
	await h.eventually(listNames, (n) => n.includes('Before boxes') && n.includes('After boxes'), '4. after a reload both named recordings are still on this device', 15000);
	const rd = await call('perf_recording', { do: 'read', recording: 'before boxes' }, 'read');
	h.check(rd?.result?.name === 'Before boxes' && rd.result.frames > 0, '4. read finds it by name, any case: ' + short(rd?.result?.say));
	const cmp = await call('perf_recording', { do: 'compare', a: 'Before boxes', b: 'After boxes' }, 'read');
	const c = cmp?.result ?? {};
	h.check(c.a === 'Before boxes' && c.b === 'After boxes' && ['faster', 'slower', 'about the same'].includes(c.overall), '4. compare names both, A the baseline: ' + short({ a: c.a, b: c.b, overall: c.overall }));
	h.check(Array.isArray(c.rows) && c.rows.length === 9 && c.rows.some((r) => r.name === 'FPS (median)'), '4. the Profiler\'s Compare rows: ' + short(c.rows?.map((r) => r.name)));
	h.check(/"After boxes" is (faster|slower|about the same) than "Before boxes"/.test(c.say ?? ''), '4. in words: ' + c.say);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	const kept = await call('perf_recording', { do: 'keep', recording: 'After boxes' });
	h.check(kept?.result?.kept === true && kept.result.file === 'After boxes.tpprof' && kept.result.shared === false, '5. keep: ' + short(kept?.result));
	const item = await page.evaluate(() => {
		let l = [];
		window.__tp.test.v1.explorer.explorerItems.subscribe((v) => (l = v))();
		const i = l.find((x) => x.name === 'After boxes.tpprof');
		return i ? { kind: i.kind, share: i.share ?? null, folderId: i.folderId ?? null } : null;
	});
	h.check(item?.kind === 'perf' && item.share === 'no' && item.folderId === null, '5. a .tpprof in the Library root, kind perf, share "no": ' + short(item));
	const fromFile = await page.evaluate(async () => {
		const ex = window.__tp.test.v1.explorer;
		let l = [];
		ex.explorerItems.subscribe((v) => (l = v))();
		const i = l.find((x) => x.name === 'After boxes.tpprof');
		const blob = await ex.itemBlob(i.id);
		return blob?.size ?? 0;
	});
	h.check(fromFile > 0, '5. the file holds the bytes (' + fromFile + ' B)');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	const beforeHand = await perfliveSent();
	await page.evaluate(() => window.__tp.test.v1.perf.startRecording({ mode: 'light', name: 'Mine by hand' }));
	const over = await call('perf_recording', { do: 'start' });
	h.check(/the person is recording/.test(err(over)), '6. the tool never starts over the person\'s own recording: ' + short(over));
	const stopped = await call('perf_recording', { do: 'stop' });
	h.check(stopped?.result?.stopped === true && stopped.result.startedBy === 'person', '6. stop says it was the person\'s: ' + short(stopped?.result));
	// the person's OWN recording is announced to the session as it always was (start + stop `state`): the positive control
	// that the watch sees perflive at all; only an app's recordings stay in the tab (row 9)
	let handSent = 0;
	for (const t0 = Date.now(); Date.now() - t0 < 5000 && handSent < 2; await page.waitForTimeout(100)) handSent = (await perfliveSent()) - beforeHand;
	h.check(handSent === 2, '6. ...exactly its start and its stop (' + handSent + ')');

	// ---- 7 ----------------------------------------------------------------------------------------------------
	const pinned = () => page.evaluate(() => { let v; window.__tp.test.v1.qualityGovernor.qualityState.subscribe((x) => (v = x))(); return !!v?.pinned; });
	h.check(!(await pinned()), '7. premise: Quality is not held');
	const ask = await call('set_quality', { level: 'hold' });
	h.check(ask?.result?.needsConfirm === true && typeof ask.result.confirmId === 'string', '7. hold asks first: ' + short(ask?.result));
	// 110 (110-settings-ask): quality is one of this device's preferences, so the card is the ONE preferences question
	// (once per app: This time / No here, plus Always for a trusted app), not set_quality's own Allow / Keep card
	const card = (await toasts()).find((t) => /^Let Claude change this device's preferences \(quality, controls, gizmo and layout\)\? First: hold this device's quality/.test(t.text));
	h.check(!!card && card.actions.includes('This time') && card.actions.includes('No') && !card.actions.includes('Allow'), '7. the preferences question on the person\'s screen: ' + short(card));
	h.check(!(await pinned()), '7. nothing held before the answer');
	h.check((await answerAsk('This time')) === 'clicked', '7. the person presses This time');
	const held = await call('set_quality', { confirmId: ask?.result?.confirmId, wait: 10 });
	h.check(held?.result?.held === true && (await pinned()), '7. Quality is held: ' + short(held?.result));
	const back = await call('set_quality', { level: 'restore' });
	h.check(back?.result?.restored === true && !(await pinned()), '7. restore releases the hold');
	const presetNow = () => page.evaluate(() => { let v; window.__tp.test.v1.qualityGovernor.qualityPreset.subscribe((x) => (v = x))(); return v; });
	const presetWas = await presetNow();
	const low = await call('set_quality', { level: 'low' });
	h.check(!low?.result?.needsConfirm && low?.result?.updated?.[0]?.ok === true && (await presetNow()) === 'low', '7. low rides the same answer: no second question, applied (' + short(low?.result) + ')');
	const back7 = await call('set_quality', { level: 'restore' });
	h.check(back7?.result?.restored === true && (await presetNow()) === presetWas, '7. restore puts the preset back (' + presetWas + ')');
	h.check(!(await page.locator('#settings-main').first().isVisible().catch(() => false)), '7. no Settings page opened');

	// ---- 8 ----------------------------------------------------------------------------------------------------
	const status = await call('status', {}, 'read');
	const sb = status?.result?.sceneBudget ?? {};
	h.check(typeof sb.fps === 'number' && sb.fps > 0, '8. status.sceneBudget.fps: ' + sb.fps);
	h.check(typeof sb.memory?.jsHeapMB === 'number' || typeof sb.memory?.geometries === 'number', '8. memory: ' + short(sb.memory));
	h.check(typeof sb.stalls === 'object' && (typeof sb.stalls.slowFrames === 'number' || typeof sb.stalls.longTasksPerMin === 'number'), '8. stalls: ' + short(sb.stalls));

	// ---- 9 ----------------------------------------------------------------------------------------------------
	const long = await call('perf_recording', { do: 'start', mode: 'detailed', seconds: 500, name: 'Long ask' });
	h.check(long?.result?.started === true && long.result.seconds === 30, '9. an app asks 500 s and gets 30 s at most: ' + short(long?.result));
	await call('perf_recording', { do: 'stop' });
	const light = await call('perf_recording', { do: 'start', mode: 'light', name: 'Light ask' });
	h.check(light?.result?.started === true && light.result.seconds === 30, '9. a light one stops itself at 30 s too (never until stop): ' + short(light?.result));
	await call('perf_recording', { do: 'stop' });
	// since the reload this tab's tool started 2 (the two above; row 6 was refused): 4 more go, the next is refused
	const more = [];
	for (let k = 0; k < 5; k++) {
		const r = await call('perf_recording', { do: 'start', mode: 'light', name: 'Rate ' + k });
		more.push(r?.result?.started === true ? 'started' : err(r));
		if (r?.result?.started) await call('perf_recording', { do: 'stop' });
	}
	h.check(more.slice(0, 4).every((m) => m === 'started') && /at most 6 recordings in 10 minutes/.test(more[4]), '9. at most 6 in 10 minutes: ' + short(more));
	await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
	const hid = await call('perf_recording', { do: 'start', mode: 'light', name: 'Hidden' });
	await page.evaluate(() => delete (/** @type {any} */ (document)).visibilityState);
	h.check(/in the background/.test(err(hid)) && !(await listNames()).includes('Hidden'), '9. never in a hidden tab: ' + short(hid));
	perflive += (await perfliveSent()) - handSent;
	h.check(perflive === 0, '9. no perflive message left the tab for any recording an app started, in the whole suite (' + perflive + ')');

	await h.finish(browser);
});
