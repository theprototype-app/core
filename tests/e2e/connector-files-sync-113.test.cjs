// 113 rows 1-4 (owner, 4 Dec: "concurrent file writes lose text") through a real connector tab, against the fake relay.
// The owner's case: two agents share Notes/agent-chat.md as a message channel. Voice writes lines [11, 11] (its message,
// header + body) while Code adds its reply AT THE SAME TIME; on 1.92 the body of Voice's message vanished.
//   1. read answers a version; both agents read the same one.
//   2. AT ONCE: write lines [11, 11] {ifVersion} + append: both land, Voice's body is kept, the reply comes after it.
//   3. the 1.92 way (Code writes by line numbers from its old read) with ifVersion = refused with the text now + version,
//      nothing written; without ifVersion it still writes (the old call is not broken).
//   4. two appends at once keep both, in order.
//   5. wait_for_edit {path} wakes on the other agent's append: path, version (= that append's), by.
//   6. coercion: files read {from: "20"}, list_scene {brief: "true"} run as meant and say coerced; "yes" names the form.
// Run: e2e-slot --dev <tree> 7252 -- node tests/e2e/connector-files-sync-113.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const send = (tool, args = {}, scope = 'edit') => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, scope);
		return id;
	};
	const answer = (id, timeout = 60000) => relay.answer(id, timeout);
	const call = (tool, args, scope) => answer(send(tool, args, scope));
	const files = (args) => call('files', args);
	const short = (x) => String(JSON.stringify(x) ?? x).slice(0, 300);
	const PATH = 'Notes/agent-chat.md';
	const text = async () => (await files({ action: 'read', path: PATH }))?.result?.text?.replace(/^ *\d+\| /gm, '');

	const start = Array.from({ length: 11 }, (_, i) => (i < 10 ? '[1] line ' + (i + 1) : '')).join('\n');
	const made = await files({ action: 'create', path: PATH, text: start });
	h.check(made?.result?.created === 'file', `the shared notes file is made (${short(made)})`);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	const [voiceRead, codeRead] = await Promise.all([files({ action: 'read', path: PATH }), files({ action: 'read', path: PATH })]);
	const v1 = voiceRead?.result?.version;
	h.check(typeof v1 === 'string' && /^[0-9a-f]{12}$/.test(v1) && codeRead?.result?.version === v1, `read answers a version, the same for both agents (${short(voiceRead?.result?.version)})`);

	// ---- 2: the owner's case ------------------------------------------------------------------------------------
	const voiceMsg = '[2] Voice: header\nthe body of message two';
	const codeMsg = '[3] Code: reply';
	const wId = send('files', { action: 'write', path: PATH, lines: [11, 11], text: voiceMsg, ifVersion: v1 });
	const aId = send('files', { action: 'append', path: PATH, text: codeMsg });
	const [w, a] = await Promise.all([answer(wId), answer(aId)]);
	h.check(w?.result?.written === true && /^[0-9a-f]{12}$/.test(w.result.version ?? ''), `Voice's write lands and answers a version (${short(w)})`);
	h.check(a?.result?.appended === true && a.result.lines?.from === 13 && /^[0-9a-f]{12}$/.test(a.result.version ?? ''), `Code's append lands at the end, lines 13.. (${short(a)})`);
	const both = await text();
	h.check(both?.includes('the body of message two') && both.includes('[2] Voice: header'), `Voice's message is whole, body kept (${short(both?.split('\n').slice(9))})`);
	h.check(both?.endsWith('the body of message two\n[3] Code: reply'), 'the reply comes after it, nothing lost');

	// ---- 3: the 1.92 way, from the old read ----------------------------------------------------------------------
	const stale = await files({ action: 'write', path: PATH, lines: [11, 11], text: '[3] Code: reply (from my old read)', ifVersion: v1 });
	h.check(stale?.result?.written === false && stale.result.conflict === true && stale.result.version === a?.result?.version && stale.result.yours === v1, `a write from an old read is refused with the version now (${short(stale)})`);
	h.check(/the body of message two/.test(stale?.result?.text ?? '') && /changed since your read/.test(stale?.result?.note ?? ''), 'the refusal hands back the text as it is now');
	h.check((await text()) === both, 'and nothing was written');
	const fresh = await files({ action: 'write', path: PATH, lines: [14, 14], text: '[3] Code: reply, edited', ifVersion: stale?.result?.version });
	h.check(fresh?.result?.written === true, `writing again with the version it handed back works (${short(fresh)})`);
	const old = await files({ action: 'write', path: PATH, lines: [14, 14], text: '[3] Code: reply' });
	h.check(old?.result?.written === true, 'a write without ifVersion still writes (the 1.92 call keeps working)');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	const [p1, p2] = await Promise.all([answer(send('files', { action: 'append', path: PATH, text: '[4] Voice: one' })), answer(send('files', { action: 'append', path: PATH, text: '[5] Code: two' }))]);
	const after = await text();
	h.check(p1?.result?.appended && p2?.result?.appended && after?.endsWith('[3] Code: reply\n[4] Voice: one\n[5] Code: two'), `two appends at once keep both, in order (${short(after?.split('\n').slice(-3))})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	const waitId = send('wait_for_edit', { path: PATH, timeout_ms: 30000 }, 'read');
	await page.waitForTimeout(400);
	const woke = await answer(send('files', { action: 'append', path: PATH, text: '[6] Code: are you there?' }));
	const waited = await answer(waitId, 35000);
	h.check(waited?.result?.changed === true && waited.result.path === PATH && waited.result.version === woke?.result?.version, `wait_for_edit {path} wakes on the other agent's append with its version (${short(waited)})`);
	h.check(typeof waited?.result?.by === 'string' && waited.result.by.length > 0 && !/person/.test(waited.result.by), `and names who changed it (${waited?.result?.by})`);
	const quiet = await call('wait_for_edit', { path: PATH, timeout_ms: 1500 }, 'read');
	h.check(quiet?.result?.changed === false && quiet.result.timedOut === true, `no change = timedOut (${short(quiet)})`);
	const missing = await call('wait_for_edit', { path: 'Notes/nobody.md', timeout_ms: 1000 }, 'read');
	h.check(missing?.error && /nobody\.md|no file/i.test(missing.error.message ?? ''), `a path that is not a file says so (${short(missing)})`);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	const r20 = await files({ action: 'read', path: PATH, from: '2' });
	h.check(r20?.result?.lines?.from === 2 && (r20.result.coerced ?? []).join() === 'from: "2" -> 2', `files read {from: "2"} reads from line 2 and says coerced (${short(r20?.result?.coerced)})`);
	const brief = await call('list_scene', { brief: 'true' }, 'read');
	h.check(!brief?.error && (brief?.result?.coerced ?? []).join() === 'brief: "true" -> true', `list_scene {brief: "true"} runs, coerced (${short(brief?.result?.coerced ?? brief)})`);
	const yes = await call('list_scene', { brief: 'yes' }, 'read');
	h.check(/expected boolean, got string "yes": write true or false/.test(yes?.error?.message ?? ''), `"yes" is refused naming true or false (${short(yes)})`);
	const px = await files({ action: 'read', path: PATH, from: '20px' });
	h.check(/expected number, got string "20px": write the number alone/.test(px?.error?.message ?? ''), `"20px" is refused naming the number form (${short(px)})`);

	await h.finish(browser);
});
